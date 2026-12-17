/**
 * Follow-up de quem não respondeu (pedido do Lucas, 03/12/2026).
 *
 * Reformulação comercial (15/12/2026): "retomada", no máximo duas, em D+2
 * e D+5 contados do CONTATO INICIAL (antes a 2ª contava da 1ª e caía em
 * D+7). A 1ª traz uma ideia útil; a 2ª encerra com educação. Sem nada útil
 * a acrescentar, a retomada é pulada. A primeira resposta humana cancela a
 * sequência; data combinada (lembrete ou memória comercial) suspende.
 * Lead da Receita fica de fora enquanto a pendência dos telefones existir.
 *
 * Proteções do número:
 *   - no máximo 2 retomadas por lead (abordagem + 2, depois para);
 *   - a 2ª espera pelo menos 2 dias depois da 1ª, se a 1ª saiu atrasada;
 *   - no máximo 20 por dia e 10 por hora na conta (servidor);
 *   - a qualquer hora desde 17/12/2026 (lib/fila, FOLLOWUP_SEM_HORARIO);
 *   - texto parecido demais com outro recente é barrado (servidor).
 */

import { db } from './sql';
import { daLinha } from './db';
import { numeroWhatsapp } from './telefone';
import { ehAutomatica, segundosDepois } from './automatica';
import { RECEITA_TELEFONE_PENDENTE } from './filosofia-comercial';

export const MAX_FOLLOWUPS = 2;
/** começo da nota que a rota do copiloto grava quando a IA decide pular a retomada (economia de IA, 17/12/2026) */
export const FOLLOWUP_PULADO = 'Follow-up pulado pela IA:';
/** dias que o lead fica fora da lista depois que a IA decidiu pular */
export const DIAS_FORA_DEPOIS_DE_PULAR = 3;
/** D+2 e D+5: dias desde o CONTATO INICIAL para a 1ª e a 2ª retomada */
export const ESPERA_DIAS = [2, 5];
/** se a 1ª saiu atrasada, a 2ª espera pelo menos isto depois dela (para não coincidir) */
export const MINIMO_ENTRE_RETOMADAS = 2;
export const LIMITE_FOLLOWUPS_POR_DIA = 20;
/** e no máximo 10 por hora (o teto da conta, lib/guarda-envio, vale por cima) */
export const LIMITE_FOLLOWUPS_POR_HORA = 10;
/** mensagens nossas com menos de 3 minutos entre si são o mesmo envio (a abordagem sai em 2 ou 3 balões) */
const MESMO_ENVIO_MS = 3 * 60_000;

export interface ItemFollowup {
  id: string;
  nome: string;
  ramo: string | null;
  cidade: string | null;
  fonte: 'google' | 'receita';
  /** quantos follow-ups já foram (0 = vai ser o primeiro) */
  feitos: number;
  /** quando saiu a nossa última mensagem (ISO) */
  ultimaEm: string;
  /** o texto da nossa última mensagem, para a tela mostrar */
  ultimaTexto: string;
}

/** a data (AAAA-MM-DD) no horário de Brasília */
function diaBr(d: Date): string {
  return d.toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
}

function diasEntre(deIso: string, ate = new Date()): number {
  const a = new Date(diaBr(new Date(deIso)) + 'T00:00:00Z').getTime();
  const b = new Date(diaBr(ate) + 'T00:00:00Z').getTime();
  return Math.round((b - a) / 86_400_000);
}

export async function followupsHoje(conta: string): Promise<number> {
  const [r] = await db()`
    select count(*)::int as n from conversa_mensagens
    where conta_id = ${conta} and autor = 'eu' and passo = 'followup'
      and (criado_em at time zone 'America/Sao_Paulo')::date = (now() at time zone 'America/Sao_Paulo')::date`;
  return Number(r?.n || 0);
}

/** follow-ups na última hora (teto de LIMITE_FOLLOWUPS_POR_HORA), e quando a vaga mais velha libera */
export async function followupsNaHora(conta: string): Promise<{ n: number; liberaEm: string | null }> {
  const r = await db()`
    select criado_em from conversa_mensagens
    where conta_id = ${conta} and autor = 'eu' and passo = 'followup' and criado_em > now() - interval '1 hour'
    order by criado_em`;
  return { n: r.length, liberaEm: r.length ? new Date(new Date(r[0].criado_em as string).getTime() + 3600_000).toISOString() : null };
}

/** os textos dos últimos follow-ups enviados: o servidor barra um novo parecido demais com eles */
export async function followupsRecentes(conta: string, n = 20): Promise<string[]> {
  const r = await db()`
    select texto from conversa_mensagens
    where conta_id = ${conta} and autor = 'eu' and passo = 'followup'
    order by criado_em desc limit ${n}`;
  return r.map((x) => String(x.texto));
}

export async function leadsParaFollowup(conta: string): Promise<ItemFollowup[]> {
  // todas as mensagens das conversas que nós começamos e que ainda estão abertas
  const msgs = await db()`
    select m.lead_id, m.autor, m.texto, m.passo, m.criado_em
      from conversa_mensagens m
      join leads l on l.conta_id = m.conta_id and l.id = m.lead_id
     where m.conta_id = ${conta}
       and l.status in ('novo', 'contatado') and not l.so_proposta
       and (l.lembrete_em is null or l.lembrete_em < now())
       and not exists (select 1 from lead_eventos e where e.conta_id = l.conta_id and e.lead_id = l.id and e.tipo = 'nota'
                        and e.detalhe like ${FOLLOWUP_PULADO + '%'} and e.criado_em > now() - make_interval(days => ${DIAS_FORA_DEPOIS_DE_PULAR}))
       and not exists (select 1 from lead_comercial c where c.conta_id = l.conta_id and c.lead_id = l.id and coalesce(c.campos->>'data_combinada', '') <> '')
       and (${!RECEITA_TELEFONE_PENDENTE} or coalesce(l.origem, '') not in ('cnae', 'cnpj'))
     order by m.lead_id, m.criado_em, m.id`;
  const porLead = new Map<string, { autor: string; texto: string; passo: string | null; em: string }[]>();
  for (const m of msgs) {
    const id = String(m.lead_id);
    if (!porLead.has(id)) porLead.set(id, []);
    porLead.get(id)!.push({ autor: String(m.autor), texto: String(m.texto), passo: (m.passo as string) || null, em: new Date(m.criado_em).toISOString() });
  }

  const candidatos: { id: string; feitos: number; ultimaEm: string; ultimaTexto: string }[] = [];
  for (const [id, lista] of porLead) {
    if (!lista.length || lista[0].autor !== 'eu') continue; // quem nos chamou primeiro não é follow-up
    let nossaAnterior: string | null = null;
    let respondeu = false;
    for (const m of lista) {
      if (m.autor === 'eu') nossaAnterior = m.em;
      else if (!ehAutomatica(m.texto, segundosDepois(m.em, nossaAnterior))) {
        respondeu = true;
        break;
      }
    }
    if (respondeu) continue;
    const nossas = lista.filter((m) => m.autor === 'eu');
    const feitos = nossas.filter((m) => m.passo === 'followup').length;
    if (feitos >= MAX_FOLLOWUPS) continue;
    const ultima = nossas[nossas.length - 1];
    // D+2 e D+5 contados do contato inicial; a 2ª não coincide com uma 1ª atrasada
    if (diasEntre(nossas[0].em) < ESPERA_DIAS[feitos]) continue;
    if (feitos > 0 && diasEntre(ultima.em) < MINIMO_ENTRE_RETOMADAS) continue;
    // o texto do último envio inteiro (os balões que saíram juntos)
    const blocos: string[] = [];
    for (let i = nossas.length - 1; i >= 0; i--) {
      blocos.unshift(nossas[i].texto);
      if (i > 0 && new Date(nossas[i].em).getTime() - new Date(nossas[i - 1].em).getTime() > MESMO_ENVIO_MS) break;
    }
    candidatos.push({ id, feitos, ultimaEm: ultima.em, ultimaTexto: blocos.join('\n') });
  }
  if (!candidatos.length) return [];

  const linhas = await db()`select * from leads where conta_id = ${conta} and id = any(${candidatos.map((c) => c.id)})`;
  const leads = new Map(linhas.map((r) => [String(r.id), daLinha(r)]));
  return candidatos
    .map((c) => {
      const l = leads.get(c.id);
      if (!l || !(l.whatsapp || (l.telefoneTipo !== 'fixo' && numeroWhatsapp(l.phone)))) return null;
      return {
        id: c.id,
        nome: l.name,
        ramo: l.category,
        cidade: l.city,
        fonte: (l.origem === 'cnae' || l.origem === 'cnpj' ? 'receita' : 'google') as ItemFollowup['fonte'],
        feitos: c.feitos,
        ultimaEm: c.ultimaEm,
        ultimaTexto: c.ultimaTexto.slice(0, 400),
      };
    })
    .filter((x): x is ItemFollowup => Boolean(x))
    // o mais recente primeiro: o limite do dia vai para quem ainda lembra da nossa mensagem
    .sort((a, b) => b.ultimaEm.localeCompare(a.ultimaEm));
}

// ------------------------------------------------------------ o que a IA escreve

/**
 * O que o cliente DESTE ramo quer mais: "pacientes" para clínica, "alunos"
 * para academia... É a palavra da dor no follow-up ("faz sentido não ter
 * mais pacientes chegando?").
 */
export function oQueEleQuerMais(ramo: string | null): string {
  const r = (ramo || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (/clinic|medic|odonto|dentis|fisioter|psicolog|nutri|fonoaud|ambulator|hospital|saude|geriatr|terapia/.test(r)) return 'pacientes';
  if (/veterin|pet|animais/.test(r)) return 'tutores trazendo os pets';
  if (/academia|condicionamento|pilates|crossfit|danca|ensino|escola|curso|idioma|aula|treinamento|formacao de condutores/.test(r)) return 'alunos';
  if (/restaurante|lanchonete|bar|pizzaria|alimentacao|bufe|buffet|padaria|confeitaria|acai/.test(r)) return 'pedidos e mesas cheias';
  if (/imobili|imoveis|corretag/.test(r)) return 'gente procurando imóvel com você';
  if (/advoca|juridic/.test(r)) return 'clientes chegando com caso para resolver';
  if (/contab/.test(r)) return 'empresas querendo contratar o escritório';
  if (/cabeleir|beleza|estetic|barbear|manicure|unha|maquiag|depila/.test(r)) return 'agenda cheia';
  if (/hotel|pousada|hosped|alojamento/.test(r)) return 'reservas';
  if (/construc|reforma|engenharia|arquitet|obra|instalac|eletric|hidraul/.test(r)) return 'pedidos de orçamento';
  if (/oficina|mecanic|automot|veicul/.test(r)) return 'carros na oficina';
  return 'clientes';
}

/**
 * Os jeitos de follow-up. Todos diretos ("X1"): lembram que mandamos
 * mensagem e batem na dor (mais clientes), sem prometer número e sem ofender.
 * Um por lead, sem repetir no mesmo lote.
 */
export const JEITOS_FOLLOWUP: { id: string; texto: string; so?: 'ultimo' }[] = [
  { id: 'dor-direta', texto: 'lembre em meia frase que mandou mensagem {quando} e pergunte direto, provocando: não faz sentido pra ele ter mais {mais} chegando todo mês?' },
  { id: 'nao-quer', texto: 'lembre que mandou mensagem {quando} e pergunte de forma direta e provocativa se ele não quer mais {mais} ("você não quer mais {mais}?"), sem rodeio' },
  { id: 'sim-ou-nao', texto: 'lembre que mandou mensagem {quando} e faça uma pergunta de sim ou não, curta e direta: ele quer ou não quer mais {mais}?' },
  { id: 'concorrente', texto: 'diga que o cliente que procura hoje no celular acaba fechando com quem aparece primeiro, e pergunte se ele quer ser esse cara (sem citar concorrente pelo nome)' },
  { id: 'dinheiro-na-mesa', texto: 'diga de forma direta que tem gente procurando o serviço dele agora e indo para outro lugar, e pergunte se ele topa conversar 5 minutos sobre isso' },
  { id: 'pessoa-certa', texto: 'lembre que mandou mensagem {quando} e pergunte se está falando com quem decide a parte de trazer {mais}; se não for, peça o contato de quem é' },
  { id: 'exemplo', texto: 'ofereça mostrar, sem compromisso, como ficaria uma página para a empresa dele trazer mais {mais}, e pergunte se pode mandar' },
  { id: 'provocacao', texto: 'faça uma provocação leve e respeitosa: pergunte se hoje ele está satisfeito com a quantidade de {mais} ou se dá para melhorar' },
  { id: 'tempo', texto: 'diga que é rapidinho, que não quer tomar o tempo dele, e pergunte se faz sentido ter mais {mais} sem depender só de indicação' },
  { id: 'ultimo', texto: 'é o ÚLTIMO contato: diga que não vai mais insistir, deixe a porta aberta de forma simpática e pergunte, uma última vez, se ele quer mais {mais}', so: 'ultimo' },
];

/** como dizer quando foi a nossa última mensagem, pelo calendário: "ontem", "esses dias", "semana passada"... */
export function quandoFoi(dias: number | null): string {
  if (dias === null) return 'antes';
  if (dias <= 1) return 'ontem';
  if (dias <= 4) return 'esses dias';
  if (dias <= 12) return 'semana passada';
  if (dias <= 45) return 'umas semanas atrás';
  return 'um tempo atrás';
}

/*
 * Como COMEÇAR o follow-up (pedido do Lucas, 03/12: "não pode ficar
 * repetitivo esse 'Te mandei mensagem'"). Metade lembra da mensagem anterior
 * de jeitos diferentes, metade nem cita: vai direto ao ponto. Um por lead,
 * sem repetir na rodada. {quando} vira "ontem", "semana passada"...
 */
export const COMECOS_FOLLOWUP: { id: string; texto: string }[] = [
  { id: 'te-chamei', texto: 'Te chamei {quando}' },
  { id: 'voltando', texto: 'Voltando aqui' },
  { id: 'retomando', texto: 'Retomando o que te falei {quando}' },
  { id: 'cabeca', texto: 'Fiquei com a sua empresa na cabeça' },
  { id: 'lembrei', texto: 'Lembrei de vocês hoje' },
  { id: 'direto', texto: 'Vou ser direto' },
  { id: 'pergunta-so', texto: 'Uma pergunta só' },
  { id: 'rapidinho', texto: 'Rapidinho' },
  { id: 'sem-enrolar', texto: 'Sem enrolação' },
  { id: 'rotina', texto: 'Sei que a rotina aí é corrida' },
  { id: 'pensei', texto: 'Pensei mais no negócio de vocês' },
  { id: 'opa', texto: 'Opa, tudo certo por aí?' },
  { id: 'insisto', texto: 'Insisto porque acho que vale a pena' },
  { id: 'sincero', texto: 'Sendo bem sincero' },
  { id: 'nome', texto: 'começar pelo nome da empresa dele, escrito normal (sem CAIXA ALTA, sem LTDA), seguido de vírgula' },
  { id: 'ainda-sobre', texto: 'Ainda sobre aquela mensagem de {quando}' },
  { id: 'pergunta-seca', texto: 'começar direto pela pergunta, sem nenhuma introdução' },
  { id: 'cliente', texto: 'Hoje em dia o cliente procura tudo no celular' },
  { id: 'curiosidade', texto: 'Fiquei curioso' },
  { id: 'trocando-ideia', texto: 'Trocando uma ideia rápida' },
];

/** as primeiras palavras de um texto, sem acento e pontuação: "Te chamei ontem, ..." → "te chamei ontem" */
export function comecoDe(texto: string, n = 3): string {
  return texto
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, n)
    .join(' ');
}

export function sortearJeitoFollowup(o: { ramo: string | null; numero: number; evitar?: string[]; dias?: number | null }): { id: string; texto: string } {
  const ultimo = o.numero >= MAX_FOLLOWUPS;
  // o id que volta para a tela é "jeito|começo": o lote evita os dois
  const evitar = (o.evitar || []).flatMap((x) => x.split('|'));
  const lista = JEITOS_FOLLOWUP.filter((j) => (ultimo ? j.so === 'ultimo' : !j.so));
  const livres = lista.filter((j) => !evitar.includes(j.id));
  const j = (livres.length ? livres : lista)[Math.floor(Math.random() * (livres.length || lista.length))];
  const comecosLivres = COMECOS_FOLLOWUP.filter((c) => !evitar.includes(c.id));
  const c = (comecosLivres.length ? comecosLivres : COMECOS_FOLLOWUP)[Math.floor(Math.random() * (comecosLivres.length || COMECOS_FOLLOWUP.length))];
  const quando = quandoFoi(o.dias ?? null);
  const comeco = c.texto.replace(/\{quando\}/g, quando);
  const instrucaoComeco = /^começar /.test(comeco)
    ? `COMO COMEÇAR desta vez: ${comeco}.`
    : `COMO COMEÇAR desta vez: no espírito de "${comeco}" (pode ajustar as palavras).`;
  return {
    id: `${j.id}|${c.id}`,
    texto:
      `${instrucaoComeco} Proibido começar com "Te mandei mensagem" ou "Te mandei uma mensagem"${c.id === 'te-chamei' ? '' : ' ou "Te chamei"'}. ` +
      `O QUE DIZER: ${j.texto.replace(/\{mais\}/g, oQueEleQuerMais(o.ramo)).replace(/\{quando\}/g, quando).replace(/^lembre (em meia frase )?que mandou mensagem [^ ]+( [^ ]+)? e /, '')}. ` +
      `A nossa última mensagem foi ${quando}: se citar quando foi, use exatamente esse tempo (nunca "ontem" se não foi ontem)`,
  };
}

// ------------------------------------------------------------ a biblioteca (lib/followup-ideias)

export interface IdeiaFollowup {
  /** "começo+argumento", gravado em conversa_mensagens.ideia */
  id: string;
  /** a mensagem montada, já com o ramo, a empresa e o tempo certo */
  base: string;
  /** a instrução para a IA adaptar a base */
  instrucao: string;
}

const sortear = <T,>(l: T[]): T => l[Math.floor(Math.random() * l.length)];

/**
 * Sorteia a ideia do follow-up: o argumento nunca repete para o mesmo lead e
 * fica fora dos usados nos últimos 60 follow-ups da conta e na rodada
 * (lote); o começo fica fora dos 8 últimos e da rodada. O 3º follow-up usa
 * os argumentos de último contato.
 */
export async function sortearIdeiaFollowup(o: {
  conta: string;
  leadId: string;
  empresa: string;
  ramo: string | null;
  numero: number;
  dias: number | null;
  lote?: string[];
}): Promise<IdeiaFollowup> {
  const { ARGUMENTOS, ULTIMOS, COMECOS, COMECOS_DE_COBRANCA, perfilDoRamo } = await import('./followup-ideias');
  const doLead = await db()`select ideia from conversa_mensagens where conta_id = ${o.conta} and lead_id = ${o.leadId} and passo = 'followup' and ideia is not null`;
  const recentes = await db()`select ideia from conversa_mensagens where conta_id = ${o.conta} and passo = 'followup' and ideia is not null order by criado_em desc limit 60`;
  const partes = (l: readonly Record<string, unknown>[]) => l.map((x) => String(x.ideia).split('+'));
  const argDoLead = new Set(partes(doLead).map((x) => x[1]));
  const lote = (o.lote || []).map((x) => x.split('+'));
  const argEvitar = new Set([...argDoLead, ...partes(recentes).map((x) => x[1]), ...lote.map((x) => x[1])]);
  const comEvitar = new Set([...partes(recentes).slice(0, 8).map((x) => x[0]), ...lote.map((x) => x[0])]);

  const lista = o.numero >= MAX_FOLLOWUPS ? ULTIMOS : ARGUMENTOS;
  const livres = lista.filter((a) => !argEvitar.has(a.id));
  // se tudo já foi usado há pouco, vale qualquer um que este lead ainda não recebeu
  const arg = sortear(livres.length ? livres : lista.filter((a) => !argDoLead.has(a.id)).length ? lista.filter((a) => !argDoLead.has(a.id)) : lista);
  // o nome da empresa não aparece duas vezes; começo de cobrança ("insisto", "não desisti"...) só no último contato
  const combina = (c: { id: string; texto: string }) =>
    !(c.texto.includes('{empresa}') && arg.texto.includes('{empresa}')) &&
    (arg.etapa === 'ultimo' || !COMECOS_DE_COBRANCA.includes(c.id));
  const possiveis = COMECOS.filter(combina);
  const comecosLivres = possiveis.filter((c) => !comEvitar.has(c.id));
  const com = sortear(comecosLivres.length ? comecosLivres : possiveis);

  const r = perfilDoRamo(o.ramo);
  const quando = quandoFoi(o.dias);
  const preencher = (t: string) =>
    t
      .replace(/\{empresa\}/g, o.empresa)
      .replace(/\{mais\}/g, r.mais)
      .replace(/\{cliente\}/g, r.cliente)
      .replace(/\{acao\}/g, r.acao)
      .replace(/\{quando\}/g, quando);
  const base = [preencher(com.texto), preencher(arg.texto)].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  return {
    id: `${com.id}+${arg.id}`,
    base,
    instrucao:
      `MENSAGEM BASE, da biblioteca da Vertion (estratégia: ${arg.estrategia}): «${base}». ` +
      'Mande essa mensagem quase igual: mantenha o começo, a força e a pergunta final. Só ajuste palavras se precisar para soar natural para ESTE lead ' +
      '(se a ficha tiver um fato real que encaixe em meia frase, pode usar). Não acrescente promessa, número, desculpa nem "só passando". No máximo 3 frases. ' +
      `A nossa última mensagem foi ${quando}: se citar quando foi, use exatamente esse tempo`,
  };
}
