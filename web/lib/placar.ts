/**
 * O Placar de vendas (03/12/2026, playbook comercial da Vertion): mostra o
 * que funciona, com o denominador sempre à vista.
 *
 * - Conta PESSOAS (leads), nunca mensagens: 3 balões para o mesmo lead são
 *   1 abordagem, e 2 respostas do mesmo lead são 1 "respondeu".
 * - Resposta automática do WhatsApp Business (lib/automatica) não conta como
 *   resposta: o "Olá! Obrigado por entrar em contato" não é interesse.
 * - O período vale pela data da PRIMEIRA mensagem: o lead abordado em
 *   novembro que fechou em dezembro aparece no período de novembro (coorte).
 * - Taxa com denominador zero é null (a tela mostra "sem dados").
 *
 * Só WhatsApp. O e-mail do exterior entra numa linha à parte.
 */

import { db } from './sql';
import { ehAutomatica, segundosDepois } from './automatica';
import { ramoDaCategoria, RAMOS } from './catalogo';
import { ABERTURAS } from './aberturas';
import { VARIACOES } from './copiloto';
import { ARGUMENTOS, ULTIMOS } from './followup-ideias';
import { MOTIVOS_PERDA, rotuloMotivo } from './perda';
import { placarLinkedin } from './linkedin';

/** abaixo disso a taxa aparece com o aviso de "poucos dados" */
export const AMOSTRA_MINIMA = 20;

export interface Linha {
  chave: string;
  rotulo: string;
  /** quantos receberam (leads, ou mensagens no caso do follow-up) */
  base: number;
  responderam: number;
  fecharam: number;
  /** responderam / base; null sem base */
  taxa: number | null;
}

export interface Etapa {
  chave: string;
  rotulo: string;
  explica: string;
  quantos: number;
  /** quantos / etapa anterior; null na primeira ou sem anterior */
  daAnterior: number | null;
}

export interface Perdido {
  id: string;
  nome: string;
  quando: string;
  motivo: string | null;
}

/** reformulação comercial (15/12): um indicador do documento, com o denominador à vista */
export interface Indicador {
  chave: string;
  rotulo: string;
  explica: string;
  quantos: number;
  base: number;
  /** quantos / base; null sem base ("sem dados") */
  taxa: number | null;
  principal?: boolean;
}

export interface Comercial {
  indicadores: Indicador[];
  /** recusas, contatos errados, transferências, falhas de transferência */
  contagens: { chave: string; rotulo: string; quantos: number }[];
  /** mediana, em minutos, entre o robô transferir e o Lucas responder */
  tempoAteAssumir: number | null;
  /** quem chamou primeiro (entrada espontânea), fora do funil de prospecção */
  entrada: { leads: number; responderam: number; propostas: number; fecharam: number };
}

export interface Placar {
  dias: number | null;
  /** indicadores da reformulação comercial 1.0 */
  comercial: Comercial;
  desde: string | null;
  funil: Etapa[];
  /** em minutos, a mediana do tempo até a primeira resposta de verdade */
  tempoResposta: number | null;
  automaticas: number;
  porFonte: Linha[];
  porRamo: Linha[];
  /** leads do Google, pela faixa de avaliações (para decidir o mínimo e o máximo da busca) */
  porAvaliacoes: Linha[];
  porEstilo: Linha[];
  porJeito: Linha[];
  /** quantas primeiras mensagens já saíram com a marca da abertura (o Placar só sabe destas) */
  comMarca: number;
  followupNumero: Linha[];
  followupEstrategia: Linha[];
  followupsEnviados: number;
  motivos: { id: string; rotulo: string; quantos: number; dica: string }[];
  semMotivo: Perdido[];
  perdidos: number;
  email: { enviados: number; responderam: number; interessados: number };
  /** pessoas no LinkedIn: convidadas, que aceitaram, que receberam mensagem e que responderam */
  linkedin: { convites: number; aceitos: number; mensagens: number; responderam: number };
}

const taxa = (a: number, b: number) => (b > 0 ? a / b : null);

const ESTILOS: Record<string, string> = {
  chamando_a_empresa: 'Chamando pelo nome da empresa',
  direto_com_motivo_leve: 'Direto, com o motivo leve',
  classico: 'Clássico',
  curtinho: 'Curtinho',
  regional_carioca_leve: 'Carioca leve',
  confirma_contato: 'Confirma se é o contato certo',
  descontraido: 'Descontraído',
  educado_formal: 'Educado e formal',
  saudacao_primeiro: 'Saudação primeiro',
};

const ESTRATEGIAS: Record<string, string> = {
  dor: 'Dor (cliente que não chega)',
  concorrencia: 'Concorrência',
  indicacao: 'Além da indicação',
  horario: 'Fora do horário',
  confianca: 'Confiança',
  facilidade: 'Facilidade',
  qualificacao: 'Cliente qualificado',
  'pessoa-certa': 'Pessoa certa',
  valor: 'Valor',
  provocacao: 'Provocação',
  rapido: 'Rápido de fazer',
  rotina: 'Rotina corrida',
  resultado: 'Resultado',
  ultimo: 'Despedida (último)',
};

const estiloDe = new Map(ABERTURAS.map((a) => [a.id, a.estilo]));
const estrategiaDe = new Map([...ARGUMENTOS, ...ULTIMOS].map((a) => [a.id, a.estrategia]));
const jeitoDe = new Map(VARIACOES.map((v) => [v.id, v.rotulo]));

function fonteDe(origem: string | null): { chave: string; rotulo: string } {
  if (origem === 'cnae' || origem === 'cnpj') return { chave: 'receita', rotulo: 'Receita (CNAE)' };
  if (origem === 'whatsapp') return { chave: 'whatsapp', rotulo: 'Chegou pelo WhatsApp' };
  if (origem === 'manual') return { chave: 'manual', rotulo: 'Cadastro manual' };
  return { chave: 'google', rotulo: 'Google Maps' };
}

/** soma uma linha num agrupamento */
function somar(m: Map<string, Linha>, chave: string, rotulo: string, respondeu: boolean, fechou: boolean) {
  const l = m.get(chave) || { chave, rotulo, base: 0, responderam: 0, fecharam: 0, taxa: null };
  l.base++;
  if (respondeu) l.responderam++;
  if (fechou) l.fecharam++;
  m.set(chave, l);
}

const fechar = (m: Map<string, Linha>, ordem: 'base' | 'chave' = 'base') =>
  [...m.values()]
    .map((l) => ({ ...l, taxa: taxa(l.responderam, l.base) }))
    .sort((a, b) => (ordem === 'chave' ? a.chave.localeCompare(b.chave) : b.base - a.base));

/** as `n` maiores linhas; o resto vira uma linha "Demais ramos" */
function juntarCauda(l: Linha[], n: number): Linha[] {
  if (l.length <= n) return l;
  const resto = l.slice(n - 1);
  const soma = resto.reduce((a, x) => ({ base: a.base + x.base, responderam: a.responderam + x.responderam, fecharam: a.fecharam + x.fecharam }), { base: 0, responderam: 0, fecharam: 0 });
  return [...l.slice(0, n - 1), { chave: 'demais', rotulo: `Demais ramos (${resto.length})`, ...soma, taxa: taxa(soma.responderam, soma.base) }];
}

interface Msg {
  lead_id: string;
  autor: string;
  passo: string | null;
  criado_em: Date;
  ideia: string | null;
  texto: string;
}

export async function montarPlacar(conta: string, dias: number | null): Promise<Placar> {
  const desde = dias ? new Date(Date.now() - dias * 86400_000) : null;

  // os leads cuja PRIMEIRA mensagem nossa caiu no período, e todas as mensagens deles
  const msgs = (await db()`
    with primeira as (
      select lead_id, min(criado_em) as t0
      from conversa_mensagens
      where conta_id = ${conta} and autor = 'eu'
      group by lead_id
    )
    select m.lead_id, m.autor, m.passo, m.criado_em, m.ideia, left(m.texto, 400) as texto
    from conversa_mensagens m
    join primeira p on p.lead_id = m.lead_id
    where m.conta_id = ${conta} and (${desde}::timestamptz is null or p.t0 >= ${desde}::timestamptz)
    order by m.lead_id, m.criado_em
  `) as unknown as Msg[];

  const porLead = new Map<string, Msg[]>();
  for (const m of msgs) {
    const l = porLead.get(m.lead_id) || [];
    l.push(m);
    porLead.set(m.lead_id, l);
  }
  const ids = [...porLead.keys()];
  const leads = ids.length
    ? await db()`
        select id, category, origem, status, proposta, proposta_primeira_em, reviews
        from leads where conta_id = ${conta} and id = any(${ids})
      `
    : [];
  const leadDe = new Map(leads.map((l) => [String(l.id), l]));

  const fontes = new Map<string, Linha>();
  const ramos = new Map<string, Linha>();
  const faixas = new Map<string, Linha>();
  const estilos = new Map<string, Linha>();
  const jeitos = new Map<string, Linha>();
  const fuNumero = new Map<string, Linha>();
  const fuEstrategia = new Map<string, Linha>();
  const tempos: number[] = [];
  let abordados = 0, responderam = 0, conversaram = 0, propostas = 0, fecharam = 0, automaticas = 0, comMarca = 0, followupsEnviados = 0;

  // quem chamou primeiro (entrada espontânea) não entra no funil de prospecção (documento, seção 11)
  const entrada = { leads: 0, responderam: 0, propostas: 0, fecharam: 0 };
  const prospectados: string[] = [];
  for (const [id, lista] of porLead) {
    const lead = leadDe.get(id);
    if (!lead) continue; // lead apagado
    if (String(lead.origem) === 'whatsapp' || lista[0]?.autor !== 'eu') {
      entrada.leads++;
      if (lista.some((m) => m.autor === 'cliente')) entrada.responderam++;
      if (lead.proposta_primeira_em || lead.proposta) entrada.propostas++;
      if (String(lead.status) === 'fechado') entrada.fecharam++;
      continue;
    }
    prospectados.push(id);
    abordados++;
    const t0 = lista.find((m) => m.autor === 'eu')!.criado_em;

    // as respostas de verdade (sem as automáticas do WhatsApp Business)
    let ultimaNossa: Date | null = null;
    const reais: Date[] = [];
    for (const m of lista) {
      if (m.autor === 'eu') { ultimaNossa = m.criado_em; continue; }
      if (m.criado_em < t0) continue;
      const seg = segundosDepois(new Date(m.criado_em).toISOString(), ultimaNossa ? new Date(ultimaNossa).toISOString() : null);
      if (ehAutomatica(m.texto, seg)) { automaticas++; continue; }
      reais.push(m.criado_em);
    }
    const respondeu = reais.length > 0;
    const status = String(lead.status);
    const fechou = status === 'fechado';
    const conversou = reais.length >= 2 || status === 'negociando' || fechou;
    const proposta = Boolean(lead.proposta_primeira_em || lead.proposta) || fechou;
    if (respondeu) {
      responderam++;
      tempos.push((new Date(reais[0]).getTime() - new Date(t0).getTime()) / 60000);
    }
    if (conversou) conversaram++;
    if (proposta) propostas++;
    if (fechou) fecharam++;

    const f = fonteDe(lead.origem ? String(lead.origem) : null);
    somar(fontes, f.chave, f.rotulo, respondeu, fechou);
    // faixa de avaliações: só quem veio do Google (Receita e cadastro não têm avaliação)
    if (f.chave === 'google') {
      const n = Number(lead.reviews ?? 0);
      const [k, rot] = n < 16 ? ['1', 'Menos de 16'] : n < 50 ? ['2', '16 a 49'] : n < 150 ? ['3', '50 a 149'] : n < 350 ? ['4', '150 a 349'] : ['5', '350 ou mais'];
      somar(faixas, k, rot, respondeu, fechou);
    }
    // ramo do catálogo; fora dos 8 ramos, a própria categoria (engenharia, laudos...) para não virar tudo "Outros"
    const cat = lead.category ? String(lead.category).trim() : '';
    const ramo = ramoDaCategoria(cat || null);
    if (ramo) somar(ramos, ramo, RAMOS[ramo], respondeu, fechou);
    else if (cat) somar(ramos, 'cat:' + cat.toLowerCase(), cat.charAt(0).toUpperCase() + cat.slice(1), respondeu, fechou);
    else somar(ramos, 'outros', 'Sem categoria', respondeu, fechou);

    // a abertura: crédito só para a resposta que veio ANTES do 1º follow-up
    const fus = lista.filter((m) => m.autor === 'eu' && m.passo === 'followup');
    const antesDoFollowup = reais.some((t) => !fus.length || t < fus[0].criado_em);
    const marca = lista.find((m) => m.autor === 'eu' && m.ideia?.startsWith('ab-'))?.ideia || null;
    if (marca) {
      comMarca++;
      const [ab, jeito] = marca.slice(3).split('+');
      const estilo = ab === 'v2' ? 'comercial_1' : estiloDe.get(Number(ab)) || 'desconhecido';
      somar(estilos, estilo, estilo === 'comercial_1' ? 'Comercial 1.0 (fato + pergunta da rotina)' : ESTILOS[estilo] || estilo, antesDoFollowup, fechou);
      somar(jeitos, jeito, jeito === 'livre' ? 'Sem jeito sorteado' : jeitoDe.get(jeito) || jeito, antesDoFollowup, fechou);
    }

    // cada follow-up: trouxe resposta se uma resposta de verdade chegou antes da nossa próxima mensagem
    fus.forEach((fu, i) => {
      followupsEnviados++;
      const proxima = lista.find((m) => m.autor === 'eu' && m.criado_em > fu.criado_em)?.criado_em || null;
      const trouxe = reais.some((t) => t > fu.criado_em && (!proxima || t < proxima));
      somar(fuNumero, String(i + 1), `${i + 1}º follow-up`, trouxe, fechou);
      const arg = fu.ideia?.split('+')[1];
      const est = arg ? estrategiaDe.get(arg) || arg.replace(/-\d+$/, '') : 'sem-marca';
      somar(fuEstrategia, est, ESTRATEGIAS[est] || (est === 'sem-marca' ? 'Sem marca (escrito à mão)' : est), trouxe, fechou);
    });
  }

  const etapas: Omit<Etapa, 'daAnterior'>[] = [
    { chave: 'abordados', rotulo: 'Abordados', explica: 'Receberam a primeira mensagem', quantos: abordados },
    { chave: 'responderam', rotulo: 'Responderam', explica: 'Responderam de verdade (sem contar resposta automática)', quantos: responderam },
    { chave: 'conversaram', rotulo: 'Conversaram', explica: 'Duas respostas ou mais, ou estão em Negociando', quantos: conversaram },
    { chave: 'proposta', rotulo: 'Proposta', explica: 'Receberam proposta', quantos: propostas },
    { chave: 'fecharam', rotulo: 'Fecharam', explica: 'Viraram cliente', quantos: fecharam },
  ];
  const funil = etapas.map((e, i) => ({ ...e, daAnterior: i === 0 ? null : taxa(e.quantos, etapas[i - 1].quantos) }));

  // perdidos no período (pela data em que viraram Perdido)
  const perdidosRows = await db()`
    select id, name, perdido_em, motivo_perda from leads
    where conta_id = ${conta} and status = 'descartado' and not coalesce(so_proposta, false)
      and (${desde}::timestamptz is null or perdido_em >= ${desde}::timestamptz)
    order by perdido_em desc nulls last
  `;
  const contagem = new Map<string, number>();
  for (const p of perdidosRows) if (p.motivo_perda) contagem.set(String(p.motivo_perda), (contagem.get(String(p.motivo_perda)) || 0) + 1);
  const motivos = MOTIVOS_PERDA.filter((m) => contagem.has(m.id))
    .map((m) => ({ id: m.id, rotulo: m.rotulo, quantos: contagem.get(m.id)!, dica: m.dica }))
    .sort((a, b) => b.quantos - a.quantos);
  for (const [id, n] of contagem) if (!MOTIVOS_PERDA.some((m) => m.id === id)) motivos.push({ id, rotulo: rotuloMotivo(id), quantos: n, dica: '' });
  const semMotivo = perdidosRows
    .filter((p) => !p.motivo_perda)
    .slice(0, 40)
    .map((p) => ({ id: String(p.id), nome: String(p.name || 'Lead'), quando: p.perdido_em ? new Date(p.perdido_em).toISOString() : '', motivo: null }));

  const [email] = await db()`
    select count(distinct lead_id) filter (where enviado_em is not null and etapa = 0)::int as enviados,
           count(distinct lead_id) filter (where respondido_em is not null)::int as responderam,
           count(distinct lead_id) filter (where resposta_tipo in ('interessado', 'pergunta'))::int as interessados
    from emails_frios
    where conta_id = ${conta} and (${desde}::timestamptz is null or enviado_em >= ${desde}::timestamptz)
  `;

  tempos.sort((a, b) => a - b);

  // ---------------------------------------- indicadores da reformulação comercial (comercial_eventos)
  const ev = prospectados.length
    ? ((await db()`
        select tipo, count(distinct lead_id)::int as n from comercial_eventos
        where conta_id = ${conta} and lead_id = any(${prospectados})
        group by tipo
      `.catch(() => [])) as unknown as { tipo: string; n: number }[])
    : [];
  const nEv = (t: string) => Number(ev.find((x) => x.tipo === t)?.n || 0);
  const indicador = (chave: string, rotulo: string, explica: string, quantos: number, base: number, principal = false): Indicador => ({ chave, rotulo, explica, quantos, base, taxa: taxa(quantos, base), principal });
  const propostasEnviadas = nEv('proposta_enviada');
  const aceites = nEv('aceite');
  const assumir = (await db()`
    select extract(epoch from (
      select min(m.criado_em) from conversa_mensagens m
      where m.conta_id = e.conta_id and m.lead_id = e.lead_id and m.autor = 'eu' and not m.robo and m.criado_em > e.criado_em
    ) - e.criado_em) / 60 as minutos
    from comercial_eventos e
    where e.conta_id = ${conta} and e.tipo = 'transferencia' and (${desde}::timestamptz is null or e.criado_em >= ${desde}::timestamptz)
  `.catch(() => [])) as unknown as { minutos: number | null }[];
  const minutos = assumir.map((x) => Number(x.minutos)).filter((x) => Number.isFinite(x) && x >= 0).sort((a, c) => a - c);
  const comercial: Comercial = {
    indicadores: [
      indicador('abertura', 'Abertura', 'Respostas humanas / abordados', responderam, abordados),
      indicador('continuidade', 'Continuidade', 'Conversas / respostas humanas', conversaram, responderam),
      indicador('problema', 'Problema confirmado', 'O lead confirmou uma dificuldade / conversas', nEv('problema_confirmado'), conversaram),
      indicador('previa_pedida', 'Prévia pedida', 'Pediu para ver a ideia / conversas', nEv('previa_solicitada'), conversaram),
      indicador('previa_enviada', 'Prévia enviada', 'A prévia saiu de verdade / conversas', nEv('previa_enviada'), conversaram),
      indicador('propostas', 'Propostas / conversas', 'Proposta enviada de verdade (link na conversa) / conversas. O indicador principal desta mudança.', propostasEnviadas || propostas, conversaram, true),
      indicador('fechamento', 'Fechamentos / propostas', 'Fecharam / propostas', fecharam, propostasEnviadas || propostas),
      indicador('resultado', 'Fechamentos / abordados', 'O resultado final da prospecção', fecharam, abordados),
      indicador('aceite', 'Aceite online', 'Aceitaram pela página da proposta (nunca inferido por clique)', aceites, propostasEnviadas || propostas),
    ],
    contagens: [
      { chave: 'recusa', rotulo: 'Recusas (pediram para parar)', quantos: nEv('recusa') },
      { chave: 'numero_errado', rotulo: 'Contatos errados', quantos: nEv('numero_errado') },
      { chave: 'transferencia', rotulo: 'Transferências para o Lucas', quantos: nEv('transferencia') },
      { chave: 'transferencia_falhou', rotulo: 'Transferências que falharam', quantos: nEv('transferencia_falhou') },
      { chave: 'revisao', rotulo: 'Conversas que pediram revisão', quantos: nEv('revisao') },
    ],
    tempoAteAssumir: minutos.length ? Math.round(minutos[Math.floor(minutos.length / 2)]) : null,
    entrada,
  };
  return {
    dias,
    comercial,
    desde: desde ? desde.toISOString() : null,
    funil,
    tempoResposta: tempos.length ? Math.round(tempos[Math.floor(tempos.length / 2)]) : null,
    automaticas,
    porFonte: fechar(fontes),
    porRamo: juntarCauda(fechar(ramos), 12),
    porAvaliacoes: fechar(faixas, 'chave'),
    porEstilo: fechar(estilos),
    porJeito: fechar(jeitos),
    comMarca,
    followupNumero: fechar(fuNumero, 'chave'),
    followupEstrategia: fechar(fuEstrategia),
    followupsEnviados,
    motivos,
    semMotivo,
    perdidos: perdidosRows.length,
    email: { enviados: email?.enviados ?? 0, responderam: email?.responderam ?? 0, interessados: email?.interessados ?? 0 },
    linkedin: await placarLinkedin(conta, desde),
  };
}
