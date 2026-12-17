/**
 * O robô de vendas do WhatsApp (só a conta da Vertion).
 *
 * Regras combinadas com o dono:
 * - A primeira mensagem é sempre dele, com o clique. O robô só responde a
 *   quem respondeu, e só em conversa que ele começou pela ferramenta.
 * - Nunca inventa preço, desconto, prazo, resultado ou promessa. Valor só o
 *   da proposta que ele montou; prévia e proposta só as que existem.
 * - Quando precisa dele (prévia que ainda não existe, negociação, marcar a
 *   chamada, áudio, algo que não sabe), responde algo curto, abre um aviso e
 *   espera. Ele entrega pelo "Entregar ao robô" e a conversa segue.
 * - Se ele responde por conta própria, o robô pausa naquela conversa.
 * - Se perguntam se é robô, diz a verdade. Se o cliente pede para parar, para.
 * - Espera o cliente terminar de digitar (uns 25 s sem mensagem nova), mais
 *   um intervalo que varia, marca como lida e responde em balões curtos com
 *   "digitando...". Só no horário definido no treino (padrão 8h às 21h); o
 *   que chega fora disso é respondido às 9h (cron).
 *
 * O que ele sabe e o jeito de escrever vêm do treino (lib/robo-config); as
 * instruções e a conferência da resposta ficam em lib/robo-cerebro.
 */

import { db } from './sql';
import { buscarLead, atualizarLead, type Lead } from './db';
import { registrarEvento } from './eventos';
import { registrarMensagem, mensagensDaConversa } from './conversa';
import { dadosDoLead } from './conversa-contexto';
import { enviarTexto, evolutionLigada, marcarComoLida, variantesDoNumero, whatsappSimulado } from './evolution';
import { numeroWhatsapp } from './telefone';
import { valores, type CfgProposta } from './financeiro';
import { rotuloDoInteresse } from './interesses';
import { ErroIa, cabecaLigada } from './cabeca';
import { comApresentacao, conferirMensagens, decidir, EXPLICA_BARRADO, linksPermitidos, montarInstrucoes, montarPedido, type Decisao, type FalaParaIa, type LeadParaIa } from './robo-cerebro';
import { ROBO_HORA_FIM, ROBO_HORA_INICIO, VERSAO_COMERCIAL } from './filosofia-comercial';
import { modelosGroq } from './groq';
import { atualizarMemoria, eventosDoLead, memoriaDoLead, memoriaEmTexto, registrarEventoComercial } from './memoria-comercial';
import { invalidarNumero, pediuParaNaoReceber } from './entrada';
import { normalizarConfig, numerosParaAvisar, type ConfigRobo } from './robo-config';
import type { Aguardando, AvisoRobo, EstadoRobo } from './robo-tipos';
import { ehAutomatica, segundosDepois } from './automatica';
import { fichaDoLead } from './copiloto-dados';
import { fichaEmTexto } from './comercial';
import { numerosInventados } from './copiloto';

/** quanto esperar o cliente terminar de digitar antes de responder */
const ESPERA_MS = 25_000;
/** respostas do robô por conversa, por dia: passou disso é conversa estranha, chama a pessoa */
const MAX_POR_CONVERSA = 30;
/** pedidos à IA do robô por dia na conta inteira (o Gemini grátis tem limite diário) */
const MAX_POR_DIA = Number(process.env.ROBO_MAX_DIA) || 200;

export { ROTULO_AGUARDANDO } from './robo-tipos';
export type { Aguardando, EstadoRobo, AvisoRobo } from './robo-tipos';

const sql = () => db();

function hojeEmBrasilia(): string {
  return new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
}

/**
 * O horário em que o robô responde: o do treino, mas nunca fora das 8h às
 * 21h de Brasília (reformulação comercial 15/12; o treino estava até 24h).
 */
export function dentroDoHorario(cfg: ConfigRobo, agora = agoraDoRobo()): boolean {
  const h = new Date(agora - 3 * 3600 * 1000).getUTCHours();
  return h >= Math.max(cfg.horaInicio, ROBO_HORA_INICIO) && h < Math.min(cfg.horaFim, ROBO_HORA_FIM);
}

const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** o relógio do robô; nos testes com o WhatsApp simulado, ROBO_AGORA_MS fixa a hora */
function agoraDoRobo(): number {
  const fixo = Number(process.env.ROBO_AGORA_MS);
  return whatsappSimulado() && Number.isFinite(fixo) && fixo > 0 ? fixo : Date.now();
}

// ------------------------------------------------------------------ estado

export async function roboAtivoNaConta(conta: string): Promise<boolean> {
  const [r] = await sql()`select robo_ativo from contas where id = ${conta}`;
  return Boolean(r?.robo_ativo);
}

export async function ligarRoboNaConta(conta: string, ativo: boolean): Promise<void> {
  await sql()`update contas set robo_ativo = ${ativo} where id = ${conta}`;
}

export async function estadoDoRobo(conta: string, lead: string): Promise<EstadoRobo> {
  const [r] = await sql()`
    select c.robo_ativo, rc.ligado, rc.aguardando, rc.aguardando_motivo, rc.aguardando_desde, rc.pausado_motivo,
      case when rc.respostas_dia = ${hojeEmBrasilia()}::date then rc.respostas_no_dia else 0 end as hoje,
      l.origem
    from contas c
    left join robo_conversas rc on rc.conta_id = c.id and rc.lead_id = ${lead}
    left join leads l on l.conta_id = c.id and l.id = ${lead}
    where c.id = ${conta}
  `;
  return {
    ativoNaConta: Boolean(r?.robo_ativo),
    pronto: cabecaLigada() && evolutionLigada(),
    ligado: Boolean(r?.ligado),
    aguardando: (r?.aguardando as Aguardando) || null,
    aguardandoMotivo: (r?.aguardando_motivo as string) || null,
    aguardandoDesde: r?.aguardando_desde ? new Date(r.aguardando_desde).toISOString() : null,
    pausadoMotivo: (r?.pausado_motivo as string) || null,
    respostasHoje: Number(r?.hoje) || 0,
    chamouPrimeiro: r?.origem === 'whatsapp',
  };
}

/** o botão "Robô nesta conversa"; ligar de novo limpa a pausa */
export async function ligarRoboNaConversa(conta: string, lead: string, ligado: boolean): Promise<void> {
  await sql()`
    insert into robo_conversas (conta_id, lead_id, ligado) values (${conta}, ${lead}, ${ligado})
    on conflict (conta_id, lead_id) do update set ligado = excluded.ligado,
      pausado_motivo = case when excluded.ligado then null else 'desligado por você' end,
      atualizado_em = now()
  `;
}

/**
 * A pessoa mandou uma mensagem por conta própria (pelo botão da ferramenta
 * ou pelo celular). Na primeira mensagem da conversa o robô fica de prontidão
 * (se estiver ligado na conta); depois que ele já falou, a pessoa assumiu e
 * o robô pausa naquela conversa.
 */
export async function aoMandarPorContaPropria(conta: string, lead: string): Promise<void> {
  const [linha] = await sql()`
    select ligado, processando_ate > now() as ocupado from robo_conversas where conta_id = ${conta} and lead_id = ${lead}
  `;
  if (!linha) {
    await sql()`
      insert into robo_conversas (conta_id, lead_id, ligado)
      select ${conta}, ${lead}, robo_ativo from contas where id = ${conta}
      on conflict do nothing
    `;
    return;
  }
  // a mensagem que o próprio robô acabou de mandar também volta pelo webhook: não conta
  if (!linha.ligado || linha.ocupado) return;
  const [falou] = await sql()`select 1 as x from conversa_mensagens where conta_id = ${conta} and lead_id = ${lead} and robo limit 1`;
  if (!falou) return;
  await sql()`
    update robo_conversas set ligado = false, pausado_motivo = 'você respondeu', atualizado_em = now()
    where conta_id = ${conta} and lead_id = ${lead}
  `;
}

// ------------------------------------------------------------------ avisos

export async function avisosAbertos(conta: string): Promise<AvisoRobo[]> {
  const r = await sql()`
    select a.id, a.lead_id, a.tipo, a.texto, a.criado_em, l.name
    from robo_avisos a join leads l on l.conta_id = a.conta_id and l.id = a.lead_id
    where a.conta_id = ${conta} and a.resolvido_em is null
    order by a.criado_em desc
    limit 50
  `;
  return r.map((x) => ({
    id: Number(x.id),
    leadId: x.lead_id as string,
    nome: x.name as string,
    tipo: x.tipo as string,
    texto: x.texto as string,
    em: new Date(x.criado_em).toISOString(),
  }));
}

/**
 * Abre o aviso no painel e manda para o WhatsApp do sócio. Devolve se o
 * repasse deu certo: o aviso gravado E (havendo números para avisar) pelo
 * menos um WhatsApp enviado. Só com isso o robô confirma ao cliente que
 * passou para o Lucas (documento, prioridade 3 e teste 13).
 */
async function avisar(conta: string, lead: string, tipo: string, texto: string): Promise<boolean> {
  try {
    // um aviso aberto por conversa: o novo substitui o anterior
    await sql()`update robo_avisos set resolvido_em = now() where conta_id = ${conta} and lead_id = ${lead} and resolvido_em is null`;
    await sql()`insert into robo_avisos (conta_id, lead_id, tipo, texto) values (${conta}, ${lead}, ${tipo}, ${texto.slice(0, 300)})`;
  } catch (e) {
    console.error('[robo] aviso no painel', e instanceof Error ? e.message : e);
    return false;
  }
  const zap = await avisarNoWhatsapp(conta, lead, tipo, texto).catch((e) => {
    console.error('[robo] aviso no WhatsApp', e instanceof Error ? e.message : e);
    return { tentou: 1, enviados: 0 };
  });
  return zap.tentou === 0 || zap.enviados > 0;
}

const SITE = (process.env.SITE_URL || process.env.NEXT_PUBLIC_SITE_URL || 'https://leads.vertionstack.com').replace(/\/$/, '');

const CHAMADA_DO_AVISO: Record<string, string> = {
  previa: 'quer ver a prévia do site',
  proposta: 'quer receber a proposta',
  preco: 'quer negociar o valor',
  humano: 'precisa de alguém da equipe',
  encerrou: 'pediu para NÃO receber mais mensagens',
  encerrado: 'teve a conversa encerrada pelo robô (sem recusa)',
  revisar: 'precisa que você revise a conversa',
  numero_errado: 'disse que o número não é da empresa',
};

/**
 * O mesmo aviso do painel, mandado pelo WhatsApp da Vertion para os números
 * de "Avisar também no WhatsApp" (treino do robô): o sócio fica sabendo sem
 * estar no PC. Falhar aqui nunca atrapalha a conversa com o cliente.
 */
export async function avisarNoWhatsapp(conta: string, lead: string, tipo: string, texto: string): Promise<{ tentou: number; enviados: number }> {
  if (!evolutionLigada()) return { tentou: 0, enviados: 0 };
  const [c] = await sql()`select robo_config from contas where id = ${conta}`;
  const numeros = numerosParaAvisar(normalizarConfig(c?.robo_config));
  if (!numeros.length) return { tentou: 0, enviados: 0 };
  const [l] = await sql()`select name, city, whatsapp, phone, telefone_tipo from leads where conta_id = ${conta} and id = ${lead}`;
  const nome = String(l?.name || 'Um lead');
  // link direto para o chat do lead no WhatsApp (pedido do Lucas, 01/12): o sócio clica e já fala com ele
  const zap = l ? (l.whatsapp as string | null) || (l.telefone_tipo === 'fixo' ? null : numeroWhatsapp(l.phone as string | null)) : null;
  const msg = [
    `🔔 *Vertion Leads*`,
    `*${nome}*${l?.city ? ` (${l.city})` : ''} ${CHAMADA_DO_AVISO[tipo] || 'precisa de você'}.`,
    texto ? `\n${texto.replace(/\s+/g, ' ').trim().slice(0, 300)}` : '',
    zap ? `\nChamar no WhatsApp: https://wa.me/${zap.replace(/\D/g, '')}` : '',
    `${zap ? '' : '\n'}Abrir a conversa na ferramenta: ${SITE}/conversa/${encodeURIComponent(lead)}`,
  ].filter(Boolean).join('\n');
  let enviados = 0;
  for (const n of numeros) {
    try {
      await enviarTexto(n, msg);
      enviados++;
    } catch (e) {
      console.error('[robo] aviso para', n.slice(-4), e instanceof Error ? e.message : e);
    }
  }
  return { tentou: numeros.length, enviados };
}

/** "Resolvi eu mesmo": o robô para de esperar e volta a responder */
export async function resolverEspera(conta: string, lead: string): Promise<void> {
  await sql()`
    update robo_conversas set aguardando = null, aguardando_motivo = null, aguardando_desde = null, atualizado_em = now()
    where conta_id = ${conta} and lead_id = ${lead}
  `;
  await sql()`update robo_avisos set resolvido_em = now() where conta_id = ${conta} and lead_id = ${lead} and resolvido_em is null`;
}

// ------------------------------------------------------------------ o que ele sabe

export interface Treino {
  cfg: ConfigRobo;
  empresa: string;
  oferta: string;
}

/** o que o dono ensinou, com o nome da empresa e o que ela vende (Meu perfil) */
export async function treinoDoRobo(conta: string): Promise<Treino> {
  const [c] = await sql()`select robo_config, empresa_nome, oferta, oferta_texto from contas where id = ${conta}`;
  return {
    cfg: normalizarConfig(c?.robo_config),
    empresa: (c?.empresa_nome as string) || 'Vertion Stack',
    oferta: (c?.oferta_texto as string) || (c?.oferta as string) || 'sites',
  };
}

export async function salvarTreino(conta: string, cfg: ConfigRobo): Promise<void> {
  await sql()`update contas set robo_config = ${sql().json(JSON.parse(JSON.stringify(cfg)))} where id = ${conta}`;
  // quem recebe os avisos é da equipe: nunca vira lead nem recebe resposta do robô se escrever para o número da Vertion
  for (const n of numerosParaAvisar(cfg)) {
    for (const f of variantesDoNumero(n)) {
      await sql()`insert into zap_ignorados (conta_id, numero) values (${conta}, ${f}) on conflict do nothing`;
    }
  }
}

/** mensagens que o dono escreveu de verdade pela ferramenta: o robô copia o jeito */
export async function escritaDoDono(conta: string): Promise<string[]> {
  const r = await sql()`
    select distinct on (texto) texto, criado_em from conversa_mensagens
    where conta_id = ${conta} and autor = 'eu' and not robo and length(texto) between 15 and 400
    order by texto, criado_em desc
    limit 200
  `;
  return r
    .sort((a, b) => new Date(b.criado_em).getTime() - new Date(a.criado_em).getTime())
    // 6 bastam para pegar o jeito; mais que isso estoura o limite por minuto da IA grátis
    .slice(0, 6)
    .map((x) => String(x.texto).replace(/\s+/g, ' '));
}

function siteDaFerramenta(): string {
  return (process.env.SITE_URL || 'https://leads.vertionstack.com').replace(/\/$/, '');
}

interface Contexto {
  lead: Lead;
  /** o maior id de mensagem desta conversa quando o contexto foi montado (para descartar rascunho velho) */
  ultimoId: number;
  primeiraIntervencao: boolean;
  instrucoes: string;
  pedido: string;
  /** a conversa como foi para a IA (com as respostas automáticas marcadas) */
  conversa: FalaParaIa[];
  links: string[];
  ultimoClienteId: number;
  /** ids do WhatsApp das mensagens do cliente ainda sem resposta, para marcar como lidas */
  naoLidas: string[];
  ultimoAutor: 'eu' | 'cliente' | null;
}

async function montarContexto(conta: string, leadId: string, entrega: string | null, treino: Treino): Promise<Contexto | null> {
  const lead = await buscarLead(conta, leadId);
  if (!lead) return null;
  const d = await dadosDoLead(conta, treino.cfg.nome, lead, siteDaFerramenta());
  const v = valores(lead.proposta as CfgProposta | null);
  // o histórico inteiro: as 40 últimas por extenso, as anteriores resumidas (todas as IAs veem a conversa toda)
  const todas = await mensagensDaConversa(conta, leadId);
  const mensagens = todas.slice(-40);
  const antigas = todas.slice(0, -40);
  const resumoAnterior = antigas.length
    ? antigas
        .slice(-40)
        .map((m) => `${m.autor === 'cliente' ? 'CONTATO' : m.robo ? 'ASSISTENTE' : 'LUCAS'}: ${m.texto.replace(/\s+/g, ' ').slice(0, 110)}`)
        .join('\n')
    : null;
  const memoria = memoriaEmTexto(await memoriaDoLead(conta, leadId), await eventosDoLead(conta, leadId));
  const ultimoCliente = [...mensagens].reverse().find((m) => m.autor === 'cliente');
  // a ficha comercial (estágio, fatos do site, oportunidades); sem ela o robô segue como antes
  const ficha = await fichaDoLead(conta, lead).then((f) => fichaEmTexto(f.ficha)).catch(() => null);
  const [respondido] = await sql()`select respondido_ate from robo_conversas where conta_id = ${conta} and lead_id = ${leadId}`;
  const naoLidas = await sql()`
    select externo_id from conversa_mensagens
    where conta_id = ${conta} and lead_id = ${leadId} and autor = 'cliente' and externo_id is not null and id > ${Number(respondido?.respondido_ate) || 0}
  `;

  void v;
  const origem =
    lead.origem === 'whatsapp' ? 'chamou_primeiro' : lead.origem === 'cnae' || lead.origem === 'cnpj' ? 'receita' : lead.origem === 'manual' ? 'manual' : 'google';
  const paraIa: LeadParaIa = {
    tipo: lead.tipo,
    nome: lead.name,
    ramo: lead.category,
    cidade: lead.city,
    origem,
    iniciadoPor: todas[0]?.autor === 'cliente' || lead.origem === 'whatsapp' ? 'cliente' : 'lucas',
    primeiraIntervencaoDoRobo: !todas.some((m) => m.robo),
    avaliacoes: d.avaliacoes,
    interesse: lead.interesse.map(rotuloDoInteresse),
    ideia: lead.ideia,
    previa: d.previa,
    proposta: d.proposta,
    ficha,
    memoria,
    resumoAnterior,
  };
  const chamouPrimeiro = lead.origem === 'whatsapp';
  // resposta automática do WhatsApp Business (boas-vindas, menu, ausência): o robô não responde o conteúdo
  let nossaAnterior: string | null = null;
  const conversa = mensagens.map((m) => {
    // quem chamou primeiro escreveu antes de nós: isso é gente, não mensagem programada
    const automatica = m.autor === 'cliente' && !(chamouPrimeiro && !nossaAnterior) && ehAutomatica(m.texto, segundosDepois(m.em, nossaAnterior));
    if (m.autor === 'eu') nossaAnterior = m.em;
    return {
      autor: m.autor,
      texto: m.texto,
      automatica,
      robo: m.robo,
      em: new Date(m.em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }),
    };
  });

  return {
    lead,
    ultimoId: todas.length ? todas[todas.length - 1].id : 0,
    primeiraIntervencao: paraIa.primeiraIntervencaoDoRobo,
    instrucoes: montarInstrucoes(treino.cfg, treino.empresa, treino.oferta, await escritaDoDono(conta)),
    pedido: montarPedido(paraIa, conversa, entrega),
    conversa,
    links: linksPermitidos(paraIa, treino.cfg, entrega),
    ultimoClienteId: ultimoCliente?.id || 0,
    naoLidas: naoLidas.map((x) => x.externo_id as string),
    ultimoAutor: mensagens.length ? mensagens[mensagens.length - 1].autor : null,
  };
}

// ------------------------------------------------------------------ responder

async function travar(conta: string, lead: string): Promise<boolean> {
  const r = await sql()`
    update robo_conversas set processando_ate = now() + interval '150 seconds'
    where conta_id = ${conta} and lead_id = ${lead} and (processando_ate is null or processando_ate < now())
    returning lead_id
  `;
  return r.length > 0;
}

async function destravar(conta: string, lead: string): Promise<void> {
  await sql()`update robo_conversas set processando_ate = null where conta_id = ${conta} and lead_id = ${lead}`;
}

/** pedidos à IA do robô hoje (conversas de verdade e testes); o Claude da conversa guiada fica de fora */
export async function pedidosHoje(conta: string): Promise<number> {
  const [r] = await sql()`
    select count(*)::int as n from uso_ia
    where conta_id = ${conta} and modelo not like 'claude%'
      and (criado_em at time zone 'America/Sao_Paulo')::date = (now() at time zone 'America/Sao_Paulo')::date
  `;
  return (r?.n as number) || 0;
}

export const LIMITE_POR_DIA = MAX_POR_DIA;

/**
 * Reserva do robô na cota grátis do Groq (200 mil tokens por modelo em 24 h).
 * Em 17/12/2026 o follow-up gastou tudo e o robô ficou sem responder clientes:
 * a fila e o follow-up param quando o uso das últimas 24 h chega perto do teto,
 * e o resto fica só para o robô.
 */
export const COTA_GROQ_POR_MODELO = 200_000;
export const RESERVA_DO_ROBO = 150_000;
export async function copilotoSemCota(): Promise<boolean> {
  const [r] = await sql()`select coalesce(sum(entrada + saida), 0)::bigint as t from uso_ia where modelo like 'groq:%' and criado_em > now() - interval '24 hours'`;
  const teto = modelosGroq().length * COTA_GROQ_POR_MODELO - RESERVA_DO_ROBO;
  return Number(r?.t || 0) >= teto;
}

export type Resultado =
  | { feito: 'respondeu' | 'chamou' | 'encerrou' | 'nada'; mensagem: string | null }
  | { feito: 'pulou'; motivo: string }
  | { feito: 'erro'; motivo: string };

/**
 * O webhook chama isto depois que o cliente mandou mensagem (com `gatilho`, o
 * id da mensagem, para esperar ele terminar de digitar); o cron e o botão
 * "Responder agora" chamam sem gatilho.
 */
export async function responderSePrecisar(conta: string, leadId: string, gatilho?: number, forcar = false): Promise<Resultado> {
  if (gatilho) {
    await dormir(ESPERA_MS);
    const [ultimo] = await sql()`
      select max(id)::bigint as id from conversa_mensagens where conta_id = ${conta} and lead_id = ${leadId} and autor = 'cliente'
    `;
    // chegou mensagem mais nova: quem responde é o webhook dela
    if (Number(ultimo?.id) !== gatilho) return { feito: 'pulou', motivo: 'chegou mensagem mais nova' };
  }

  const [estado] = await sql()`
    select c.robo_ativo, rc.ligado, rc.aguardando, rc.respondido_ate,
      case when rc.respostas_dia = ${hojeEmBrasilia()}::date then rc.respostas_no_dia else 0 end as hoje
    from contas c join robo_conversas rc on rc.conta_id = c.id and rc.lead_id = ${leadId}
    where c.id = ${conta}
  `;
  if (!estado?.robo_ativo || !estado.ligado) return { feito: 'pulou', motivo: 'robô desligado' };
  if (estado.aguardando && !forcar) return { feito: 'pulou', motivo: 'esperando você' };
  if (!cabecaLigada() || !evolutionLigada()) return { feito: 'pulou', motivo: 'falta configurar' };
  const treino = await treinoDoRobo(conta);
  if (!forcar && !dentroDoHorario(treino.cfg)) return { feito: 'pulou', motivo: 'fora do horário' };

  // gente não responde sempre no mesmo segundo: mais um intervalo que varia
  if (gatilho) await dormir(4000 + Math.random() * 14000);

  // outra resposta em andamento: espera até meio minuto ela terminar
  let travado = await travar(conta, leadId);
  for (let i = 0; !travado && i < 6; i++) {
    await dormir(5000);
    travado = await travar(conta, leadId);
  }
  if (!travado) return { feito: 'pulou', motivo: 'ocupado' };

  try {
    const ctx = await montarContexto(conta, leadId, null, treino);
    if (!ctx) return { feito: 'pulou', motivo: 'lead não existe' };
    if (ctx.ultimoAutor !== 'cliente') return { feito: 'pulou', motivo: 'última mensagem não é do cliente' };
    if (ctx.ultimoClienteId <= Number(estado.respondido_ate)) return { feito: 'pulou', motivo: 'já respondido' };
    // resposta automática de empresa não é conversa: silêncio, sem gastar IA e sem contar como resposta humana (teste 07)
    if (ctx.conversa[ctx.conversa.length - 1]?.automatica) {
      await marcarRespondido(conta, leadId, ctx.ultimoClienteId, false);
      return { feito: 'nada', mensagem: null };
    }

    if (Number(estado.hoje) >= MAX_POR_CONVERSA) {
      await pararParaVoce(conta, leadId, ctx.ultimoClienteId, 'humano', 'Conversa longa hoje: o robô parou de responder para você assumir.');
      return { feito: 'chamou', mensagem: null };
    }
    if ((await pedidosHoje(conta)) >= MAX_POR_DIA) {
      await pararParaVoce(conta, leadId, ctx.ultimoClienteId, 'humano', 'O robô chegou ao limite de respostas de hoje. Responda você.');
      return { feito: 'chamou', mensagem: null };
    }

    return await decidirEEnviar(conta, ctx, null);
  } catch (e) {
    console.error('[robo]', e);
    return { feito: 'erro', motivo: e instanceof Error ? e.message : 'falha' };
  } finally {
    await destravar(conta, leadId);
  }
}

/** "Entregar ao robô": o que a pessoa preparou (link da prévia, valor, resposta) vira mensagem natural */
export async function entregarAoRobo(conta: string, leadId: string, entrega: string, quem: string): Promise<Resultado> {
  if (!cabecaLigada() || !evolutionLigada()) return { feito: 'erro', motivo: 'Falta configurar a IA do robô ou o WhatsApp.' };
  await sql()`
    insert into robo_conversas (conta_id, lead_id, ligado) values (${conta}, ${leadId}, true)
    on conflict (conta_id, lead_id) do update set ligado = true, pausado_motivo = null
  `;
  if (!(await travar(conta, leadId))) return { feito: 'erro', motivo: 'O robô está respondendo agora. Tente de novo em alguns segundos.' };
  try {
    const ctx = await montarContexto(conta, leadId, entrega, await treinoDoRobo(conta));
    if (!ctx) return { feito: 'erro', motivo: 'Lead não encontrado.' };
    await resolverEspera(conta, leadId);
    const r = await decidirEEnviar(conta, ctx, entrega);
    if (r.feito === 'respondeu') await registrarEvento(conta, leadId, 'nota', 'Você entregou ao robô e ele mandou ao cliente', quem);
    return r;
  } catch (e) {
    console.error('[robo]', e);
    return { feito: 'erro', motivo: e instanceof Error ? e.message : 'falha' };
  } finally {
    await destravar(conta, leadId);
  }
}

/** grava o uso no medidor (a IA do PC e o Gemini grátis não custam nada, mas contam para o limite do dia) */
export async function registrarUso(
  conta: string,
  leadId: string,
  r: { modelo: string; entrada: number; saida: number; ms?: number },
  tarefa: string | null = null,
): Promise<void> {
  await sql()`
    insert into uso_ia (conta_id, lead_id, modelo, entrada, saida, cache_lida, cache_gravada, custo_usd, tarefa, ms)
    values (${conta}, ${leadId}, ${r.modelo}, ${r.entrada}, ${r.saida}, 0, 0, 0, ${tarefa}, ${r.ms ?? null})
  `;
}

/** depois que a IA respondeu: ainda vale mandar? (mensagem nova, alguém assumiu, robô pausado) */
async function aindaVale(conta: string, leadId: string, ctx: Contexto, entrega: boolean): Promise<string | null> {
  const [ult] = await sql()`select max(id)::bigint as id from conversa_mensagens where conta_id = ${conta} and lead_id = ${leadId}`;
  if (Number(ult?.id || 0) > ctx.ultimoId) return 'chegou mensagem nova enquanto o robô escrevia';
  const [rc] = await sql()`select ligado, aguardando from robo_conversas where conta_id = ${conta} and lead_id = ${leadId}`;
  if (!rc?.ligado) return 'o robô foi pausado nesta conversa';
  if (rc.aguardando && !entrega) return 'a conversa está com você';
  const [bloq] = await sql()`
    select 1 as x from zap_ignorados z join leads l on l.conta_id = z.conta_id and l.id = ${leadId}
    where z.conta_id = ${conta} and z.numero in (regexp_replace(coalesce(l.whatsapp, ''), '[^0-9]', '', 'g'), regexp_replace(coalesce(l.phone, ''), '[^0-9]', '', 'g'))
    limit 1
  `;
  if (bloq) return 'o número está bloqueado';
  return null;
}

/** manda os balões um por um; se o contato responder no meio, o resto não sai (teste 29) */
async function mandarBaloes(conta: string, leadId: string, numero: string, baloes: string[], ultimoId: number): Promise<string[]> {
  const enviados: string[] = [];
  for (const [i, texto] of baloes.entries()) {
    // compara com o id de ANTES do primeiro balão: o id das nossas mensagens não conta (bug achado no teste 29)
    if (i > 0) {
      const [novo] = await sql()`select 1 as x from conversa_mensagens where conta_id = ${conta} and lead_id = ${leadId} and autor = 'cliente' and id > ${ultimoId} limit 1`;
      if (novo) break;
    }
    // "digitando..." proporcional ao tamanho; o segundo balão vem logo depois, como quem continua digitando
    const digitando = Math.min(7000, (i === 0 ? 1500 : 900) + texto.length * 45 + Math.random() * 800);
    const enviado = await enviarTexto(numero, texto, digitando);
    await registrarMensagem(conta, leadId, 'eu', texto, null, enviado.id, true);
    enviados.push(texto);
  }
  return enviados;
}

/** grava na memória comercial o que a IA entendeu, e os eventos do funil que isso gera */
async function guardarEntendimento(conta: string, leadId: string, d: Decisao, chave: string): Promise<void> {
  const antes = await memoriaDoLead(conta, leadId);
  const depois = await atualizarMemoria(conta, leadId, d.alteracoesCrm, 'robo');
  if (depois.dor_confirmada && depois.dor_confirmada !== antes.dor_confirmada) {
    await registrarEventoComercial(conta, leadId, 'problema_confirmado', depois.dor_confirmada, 'robo', `dor:${chave}`);
  }
  if (depois.data_combinada && depois.data_combinada !== antes.data_combinada) {
    await registrarEventoComercial(conta, leadId, 'data_combinada', depois.data_combinada, 'robo', `data:${chave}`);
  }
}

const FALA_SEM_CONFIRMACAO = 'Deixa eu ver isso direitinho e já te falo por aqui.';
const FALA_PROCESSO_FUNCIONA = 'Que bom que está funcionando bem. Obrigado por me explicar, bom trabalho por aí!';
const FALA_RETORNO_ANOTADO = 'Combinado, fica anotado aqui. Obrigado!';

/**
 * Quando "aguardar" é legítimo diante de uma mensagem de gente: só cumprimento
 * solto, agradecimento, "ok" ou "vou ver e te falo". Qualquer outra coisa
 * (resposta à nossa pergunta, pergunta para nós) pede resposta.
 * Medido em 16/12/2026: "Vc quer agendar um horário" (Beth) e "O pessoal
 * marcar aqui ou pelo site" (Innova) receberam "aguardar".
 */
/** a pessoa achou que somos cliente ("quer agendar um horário?"): responder "sim" é mentira (caso Beth, 16/12) */
const ACHOU_QUE_E_CLIENTE = /\b(quer|queria|deseja|gostaria\s+de|vai)\s+(agendar|marcar|reservar|fazer)\b|\bqual\s+(procedimento|servi[çc]o|tratamento|hor[áa]rio)\b|\bpara\s+quando\b/i;
const DISSE_SIM = /^\s*(sim|quero|isso|claro|pode\s+ser|gostaria)\b/i;

/** corta a fala na primeira pergunta de verdade ("Oi, beleza?" no começo não conta e sai) */
function umaPerguntaSo(msgs: string[]): string[] {
  const saida: string[] = [];
  for (const m of msgs) {
    const t = m.replace(/^\s*((oi|ol[áa]|opa)[,!\s]*)?(tudo bem|tudo certo|beleza|td bem|como vai)\s*\?\s*/i, '').trim();
    if (!t) continue;
    const i = t.indexOf('?');
    if (i >= 0) { saida.push(t.slice(0, i + 1).trim()); break; }
    saida.push(t);
  }
  return saida;
}

function esperarFazSentido(t: string): boolean {
  const s = t.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (!s || s.length < 3) return true;
  if (/^(oi+e?|ola|opa|bom dia|boa tarde|boa noite|tudo bem|tudo certo|eae|e ai)[\s!.,?]*((tudo bem|tudo certo|boa tarde|bom dia|boa noite)[\s!.,?]*)?$/.test(s)) return true;
  return /^(ok+|okay|certo|beleza|blz|show|obrigad\w*|valeu|vlw|tranquilo|perfeito|combinado|entendi)\b|vou (ver|verificar|falar|conversar|pensar|analisar|passar)|te (aviso|falo|retorno|chamo)|depois (eu )?(te )?(falo|vejo|chamo|retorno)|agora nao (posso|da)|estou (ocupad|dirigindo|em atendimento)/.test(s);
}

async function decidirEEnviar(conta: string, ctx: Contexto, entrega: string | null): Promise<Resultado> {
  const leadId = ctx.lead.id;
  const chave = `${leadId}:${ctx.ultimoId}`;
  let d: Decisao;
  try {
    const inicio = Date.now();
    let r = await decidir(ctx.instrucoes, ctx.pedido, Boolean(entrega));
    d = r.decisao;
    await registrarUso(conta, leadId, { ...r, ms: Date.now() - inicio }, `robo ${VERSAO_COMERCIAL.split(' ')[0]}`);
    /*
     * Mensagem de gente (não da resposta automática) que pede continuação não fica sem resposta
     * (regra 10). Medido em 16/12/2026: Beth e Innova receberam "aguardar". A IA decide de novo,
     * avisada; se insistir, vale a 2ª decisão.
     */
    const ultimaGente = [...ctx.conversa].reverse().find((f) => f.autor === 'cliente' && !f.automatica);
    if (d.acao === 'aguardar' && ultimaGente && !esperarFazSentido(ultimaGente.texto) && ctx.conversa[ctx.conversa.length - 1] === ultimaGente) {
      r = await decidir(
        ctx.instrucoes,
        `${ctx.pedido}\n\nATENÇÃO: a última mensagem ("${ultimaGente.texto.slice(0, 200)}") foi escrita por uma pessoa e pede continuação (responde a nossa pergunta ou pergunta algo). Se ela achou que somos cliente ("quer agendar?"), não diga "sim": esclareça que não é para agendar. "aguardar" só serve para resposta automática ou para "vou ver e te falo". Responda: reconheça o que ela disse em poucas palavras e faça UMA pergunta simples que avance (regra 10); se for algo que precisa de confirmação (preço, prévia, proposta, agenda), transfira com a mensagem de transferência. Escreva como o Lucas, em primeira pessoa.`,
        Boolean(entrega),
      );
      d = r.decisao;
      await registrarUso(conta, leadId, { ...r, ms: Date.now() - inicio }, `robo ${VERSAO_COMERCIAL.split(' ')[0]} (2a)`);
    }
    // perguntaram se queremos agendar e a IA disse "sim": decide de novo, avisada (regra 10)
    if (ultimaGente && ACHOU_QUE_E_CLIENTE.test(ultimaGente.texto) && d.mensagens.length && DISSE_SIM.test(d.mensagens[0])) {
      r = await decidir(
        ctx.instrucoes,
        `${ctx.pedido}\n\nATENÇÃO: a pessoa perguntou "${ultimaGente.texto.slice(0, 200)}" achando que somos cliente. NÃO responda "sim": a gente não quer agendar nem contratar o serviço dela. Esclareça com naturalidade (ex.: "Na verdade não é pra agendar 🙂 Eu ajudo empresas com site e atendimento.") e faça UMA pergunta sobre a rotina. Escreva como o Lucas, em primeira pessoa.`,
        Boolean(entrega),
      );
      d = r.decisao;
      await registrarUso(conta, leadId, { ...r, ms: Date.now() - inicio }, `robo ${VERSAO_COMERCIAL.split(' ')[0]} (sim)`);
      if (d.mensagens.length && DISSE_SIM.test(d.mensagens[0])) {
        await pararParaVoce(conta, leadId, ctx.ultimoClienteId, 'humano', `Perguntaram "${ultimaGente.texto.slice(0, 120)}" e o robô insistia em responder "sim". Responda você.`);
        return { feito: 'pulou', motivo: 'resposta "sim" a quem achou que somos cliente' };
      }
    }
  } catch (e) {
    // a cabeça já tenta a IA reserva; se as duas falham, vai para revisão (nunca uma oferta genérica)
    const motivo = e instanceof ErroIa ? e.message : 'A IA falhou.';
    // cota da IA no fim: não desiste. A vigia tenta de novo a cada 5 min; só passa para você depois de 2 h
    if (e instanceof ErroIa && e.tipo === 'limite') {
      const [m] = await sql()`select criado_em from conversa_mensagens where id = ${ctx.ultimoClienteId}`;
      const idadeMin = m?.criado_em ? (Date.now() - new Date(m.criado_em as string).getTime()) / 60_000 : 0;
      if (idadeMin < 120) return { feito: 'erro', motivo: `${motivo} Tento de novo em 5 minutos.` };
    }
    await pararParaVoce(conta, leadId, ctx.ultimoClienteId, 'humano', `O robô não conseguiu responder: ${motivo} Responda você ou clique em "Responder agora".`);
    return { feito: 'erro', motivo };
  }

  // a IA demorou: se chegou mensagem nova, alguém assumiu ou o número foi bloqueado, o rascunho vai fora (teste 14)
  const velho = await aindaVale(conta, leadId, ctx, Boolean(entrega));
  if (velho) return { feito: 'pulou', motivo: `rascunho descartado: ${velho}` };

  await guardarEntendimento(conta, leadId, d, chave).catch((e) => console.error('[robo] memória', e));

  // ações sem mensagem, que valem mesmo sem número de WhatsApp
  if (d.acao === 'bloquear') {
    await pediuParaNaoReceber(conta, leadId);
    await registrarEventoComercial(conta, leadId, 'recusa', d.motivo || d.leitura, 'robo', `recusa:${chave}`);
    await marcarRespondido(conta, leadId, ctx.ultimoClienteId, false);
    return { feito: 'encerrou', mensagem: null };
  }
  if (d.acao === 'invalidar_numero') {
    await invalidarNumero(conta, leadId, 'Robô');
    await registrarEventoComercial(conta, leadId, 'numero_errado', d.motivo || d.leitura, 'robo', `numero:${chave}`);
    await marcarRespondido(conta, leadId, ctx.ultimoClienteId, false);
    return { feito: 'encerrou', mensagem: null };
  }
  if (d.acao === 'aguardar') {
    await marcarRespondido(conta, leadId, ctx.ultimoClienteId, false);
    return { feito: 'nada', mensagem: null };
  }
  if (d.acao === 'revisar') {
    await registrarEventoComercial(conta, leadId, 'revisao', d.motivo || d.leitura, 'robo', `revisao:${chave}`);
    await pararParaVoce(conta, leadId, ctx.ultimoClienteId, 'humano', `Revisar: ${d.motivo || d.leitura}`.slice(0, 300));
    return { feito: 'chamou', mensagem: null };
  }

  const numero = ctx.lead.whatsapp || (ctx.lead.telefoneTipo === 'fixo' ? null : numeroWhatsapp(ctx.lead.phone));
  if (!numero) return { feito: 'erro', motivo: 'O lead não tem celular.' };
  // os dois tiques azuis antes de responder, como gente; se falhar, segue
  await marcarComoLida(numero, ctx.naoLidas).catch(() => undefined);

  /** confere os balões (links, promessa, identidade, uma pergunta, apresentação na primeira fala) */
  const conferir = (msgs: string[], primeira: boolean) => {
    let r = conferirMensagens(primeira ? comApresentacao(msgs) : msgs, ctx.links, { primeiraIntervencao: primeira });
    // mais de uma pergunta (o modelo reserva faz muito): fica só a primeira, em vez de parar a conversa
    if (!r.ok && r.motivo === 'perguntas') {
      const so = umaPerguntaSo(msgs);
      if (so.length) r = conferirMensagens(primeira ? comApresentacao(so) : so, ctx.links, { primeiraIntervencao: primeira });
    }
    if (!r.ok) return { ok: false as const, motivo: EXPLICA_BARRADO[r.motivo] };
    // número que não está em lugar nenhum dos dados (ex.: somou entrada com mensalidade)
    const inventados = numerosInventados(r.baloes.join(' '), `${ctx.instrucoes} ${ctx.pedido}`);
    if (inventados.length) return { ok: false as const, motivo: `citava ${inventados.join(', ')}, que não está nos dados` };
    return { ok: true as const, baloes: r.baloes };
  };

  if (d.acao === 'transferir') {
    const tipo = (d.precisa || 'humano') as Aguardando;
    const motivoTexto = (d.motivo || d.leitura || 'O contato precisa de você.').slice(0, 300);
    // 1) o que for seguro responder antes (opcional)
    let ditos: string[] = [];
    if (d.mensagens.length) {
      const antes = conferir(d.mensagens, ctx.primeiraIntervencao);
      if (antes.ok) ditos = await mandarBaloes(conta, leadId, numero, antes.baloes, ctx.ultimoId);
    }
    // 2) o repasse de verdade: aviso no painel + WhatsApp do sócio, e o robô pausa (só volta com você)
    await sql()`
      update robo_conversas set aguardando = ${tipo}, aguardando_motivo = ${motivoTexto}, aguardando_desde = now()
      where conta_id = ${conta} and lead_id = ${leadId}
    `;
    await atualizarMemoria(conta, leadId, { motivo_transferencia: d.motivoTransferencia || 'duvida', proxima_acao: d.alteracoesCrm.proxima_acao || motivoTexto }, 'robo').catch(() => undefined);
    const deuCerto = await avisar(conta, leadId, tipo, motivoTexto);
    await registrarEventoComercial(conta, leadId, deuCerto ? 'transferencia' : 'transferencia_falhou', `${d.motivoTransferencia}: ${motivoTexto}`, 'robo', `transf:${chave}`);
    if (d.motivoTransferencia === 'previa') await registrarEventoComercial(conta, leadId, 'previa_solicitada', motivoTexto, 'robo', `previa:${chave}`);
    // 3) só confirma o repasse se ele deu certo (teste 13); sem confirmação, a frase neutra do documento
    const primeiraAinda = ctx.primeiraIntervencao && !ditos.length;
    let fala: string[] = [];
    if (deuCerto && d.mensagemAposSucesso) {
      const c = conferir([d.mensagemAposSucesso], primeiraAinda);
      if (c.ok) fala = c.baloes;
    }
    if (!fala.length && !ditos.length) {
      fala = [FALA_SEM_CONFIRMACAO];
    }
    const enviados = fala.length ? await mandarBaloes(conta, leadId, numero, fala, ctx.ultimoId) : [];
    const tudo = [...ditos, ...enviados].join(' ');
    if (tudo) await registrarEvento(conta, leadId, 'whatsapp', `Robô respondeu: “${tudo.replace(/\s+/g, ' ').slice(0, 160)}”`, 'Robô');
    await marcarRespondido(conta, leadId, ctx.ultimoClienteId, Boolean(tudo));
    if (ctx.lead.status === 'contatado') await atualizarLead(conta, leadId, { status: 'negociando' }, 'Robô');
    return { feito: 'chamou', mensagem: tudo || null };
  }

  // responder ou encerrar
  const ok = conferir(d.mensagens, ctx.primeiraIntervencao);
  if (!ok.ok) {
    if (d.acao === 'encerrar' && !d.mensagens.length) {
      // encerrar sem recusa pede um agradecimento curto (caso 4 do documento); a frase é do próprio documento
      const fim = conferir([d.alteracoesCrm.data_combinada ? FALA_RETORNO_ANOTADO : FALA_PROCESSO_FUNCIONA], ctx.primeiraIntervencao);
      const enviados = fim.ok ? await mandarBaloes(conta, leadId, numero, fim.baloes, ctx.ultimoId) : [];
      await sql()`update robo_conversas set ligado = false, pausado_motivo = 'conversa encerrada' where conta_id = ${conta} and lead_id = ${leadId}`;
      await marcarRespondido(conta, leadId, ctx.ultimoClienteId, enviados.length > 0);
      return { feito: 'encerrou', mensagem: enviados.join(' ') || null };
    }
    await registrarEventoComercial(conta, leadId, 'revisao', `resposta barrada: ${ok.motivo}`, 'robo', `barrada:${chave}`);
    await pararParaVoce(conta, leadId, ctx.ultimoClienteId, 'humano', `O robô não mandou a resposta porque ela ${ok.motivo}. Rascunho: "${d.mensagens.join(' ').slice(0, 160)}"`);
    return { feito: 'chamou', mensagem: null };
  }

  const enviados = await mandarBaloes(conta, leadId, numero, ok.baloes, ctx.ultimoId);
  const tudo = enviados.join(' ');
  await registrarEvento(conta, leadId, 'whatsapp', `Robô respondeu: “${tudo.replace(/\s+/g, ' ').slice(0, 160)}”`, 'Robô');
  await marcarRespondido(conta, leadId, ctx.ultimoClienteId, true);
  // prévia ou proposta que saiu de verdade (o link estava na mensagem): evento com data para o Placar
  if (/\/s\/[^\s]+/.test(tudo)) await registrarEventoComercial(conta, leadId, 'previa_enviada', null, 'robo', `previa:${chave}`);
  if (/\/p\/[^\s]+/.test(tudo)) await registrarEventoComercial(conta, leadId, 'proposta_enviada', null, 'robo', `proposta:${chave}`);

  if (d.acao === 'encerrar') {
    // encerrar não é perda nem recusa: o robô se despede e sai da conversa (o Lucas decide o status)
    await sql()`update robo_conversas set ligado = false, pausado_motivo = 'conversa encerrada' where conta_id = ${conta} and lead_id = ${leadId}`;
    await avisar(conta, leadId, 'encerrado', d.motivo || 'O robô encerrou a conversa com educação.');
    return { feito: 'encerrou', mensagem: tudo };
  }
  return { feito: 'respondeu', mensagem: tudo };
}

async function marcarRespondido(conta: string, lead: string, ate: number, contou: boolean): Promise<void> {
  const hoje = hojeEmBrasilia();
  await sql()`
    update robo_conversas set
      respondido_ate = greatest(respondido_ate, ${ate}),
      respostas_no_dia = case when ${contou} then (case when respostas_dia = ${hoje}::date then respostas_no_dia else 0 end) + 1 else respostas_no_dia end,
      respostas_dia = case when ${contou} then ${hoje}::date else respostas_dia end,
      atualizado_em = now()
    where conta_id = ${conta} and lead_id = ${lead}
  `;
}

async function pararParaVoce(conta: string, lead: string, ate: number, tipo: Aguardando, texto: string): Promise<void> {
  await sql()`
    update robo_conversas set aguardando = ${tipo}, aguardando_motivo = ${texto.slice(0, 300)}, aguardando_desde = now(),
      respondido_ate = greatest(respondido_ate, ${ate})
    where conta_id = ${conta} and lead_id = ${lead}
  `;
  await avisar(conta, lead, tipo, texto);
}

// ------------------------------------------------------------------ cron

/** às 9h: responde o que chegou de madrugada, uma conversa por vez */
/** minIdadeS: só mensagem com pelo menos esse tempo (a vigia usa 120 s para não atropelar o webhook) */
export async function responderPendentes(conta: string, limite = 20, minIdadeS = 0): Promise<number> {
  if (!(await roboAtivoNaConta(conta))) return 0;
  const pendentes = await sql()`
    select rc.lead_id from robo_conversas rc
    where rc.conta_id = ${conta} and rc.ligado and rc.aguardando is null
      and exists (
        select 1 from conversa_mensagens m
        where m.conta_id = rc.conta_id and m.lead_id = rc.lead_id and m.autor = 'cliente' and m.id > rc.respondido_ate
          and m.id = (select max(id) from conversa_mensagens x where x.conta_id = rc.conta_id and x.lead_id = rc.lead_id)
          and m.criado_em < now() - make_interval(secs => ${minIdadeS})
      )
      -- outra resposta em andamento (trava de 150 s): deixa ela terminar
      and (rc.processando_ate is null or rc.processando_ate < now())
    limit ${limite}
  `;
  let n = 0;
  for (const p of pendentes) {
    const r = await responderSePrecisar(conta, p.lead_id as string);
    if (r.feito !== 'pulou' && r.feito !== 'erro') n++;
  }
  return n;
}

/** só para os testes de aceitação (scripts/teste-comercial.ts): partes internas do fluxo */
export const paraTeste = { aindaVale, mandarBaloes, montarContexto, treinoDoRobo };
