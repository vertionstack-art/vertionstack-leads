/**
 * O porteiro de todo envio pelo WhatsApp da Vertion (04/12/2026, depois do
 * aparelho removido em 03/12: 86 mensagens para 59 pessoas em 2 horas, com
 * fila, follow-up e cobrança à mão rodando ao mesmo tempo).
 *
 * As regras de ouro valem para o TOTAL da conta, somando as três frentes:
 *   - um envio por vez: 45 a 90 s (sorteado) entre um e o próximo;
 *   - cobrança à mão: no mínimo 90 s desde o último envio;
 *   - 20 envios por hora e 50 por dia;
 *   - só das 9h às 18h de Brasília (todo dia, desde 05/12);
 *   - o mesmo texto (ou o mesmo começo) nunca vai para dois leads no mesmo dia.
 *
 * O que conta como "envio" sai do próprio histórico (conversa_mensagens), e
 * não de um contador à parte: assim entra também o que foi mandado pelo
 * celular, e os balões de uma mesma mensagem contam uma vez só.
 *
 * Fica de fora a RESPOSTA a quem está conversando: quando a última mensagem
 * da conversa é do lead (e não é resposta automática do WhatsApp Business),
 * responder não é disparo, e travar isso atrasaria venda. Mensagem que chega
 * do lead também não conta em teto nenhum.
 */

import { db } from './sql';
import { ehAutomatica, segundosDepois } from './automatica';
import { dentroDaJanela, FILA_SEM_HORARIO, FOLLOWUP_SEM_HORARIO, parecenca, PARECENCA_MAX } from './fila';
import { nucleoDaMensagem } from './parecenca';

export const TRAVA_MIN_S = 45;
export const TRAVA_MAX_S = 90;
export const COBRANCA_MIN_S = 90;
export const TETO_POR_HORA = 20;
/** sem teto diário desde 17/12/2026 (pedido do Lucas); era 50. O teto por hora continua */
export const TETO_POR_DIA = 9999;
/** os primeiros caracteres (normalizados) que não podem repetir entre dois leads */
export const COMECO_CARACTERES = 40;

export type TipoEnvio = 'primeira' | 'followup' | 'cobranca' | 'resposta';

export interface Barrado {
  status: 409 | 429;
  erro: string;
  /** quando pode tentar de novo (só nas esperas) */
  liberaEm?: string;
}

/**
 * Sorteio que dá sempre o mesmo número para a mesma semente: a espera depois
 * de um envio é sorteada uma vez só, e não muda a cada vez que a tela pergunta.
 */
export function sorteioFixo(semente: number, min: number, max: number): number {
  let x = Math.floor(Math.abs(semente)) % 2147483647 || 1;
  x = (x * 16807) % 2147483647;
  x = (x * 16807) % 2147483647;
  return min + ((x - 1) / 2147483646) * (max - min);
}

/** texto sem acento, sem pontuação e sem bom dia/boa tarde/boa noite: dois textos "iguais" ficam iguais aqui */
export function normalizar(t: string): string {
  return t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\b(bom dia|boa tarde|boa noite)\b/g, ' ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// o começo do miolo: o cumprimento e o "Aqui é o Lucas, da Vertion Stack." são iguais por regra (16/12/2026)
export const comecoNormalizado = (t: string) => normalizar(nucleoDaMensagem(t)).slice(0, COMECO_CARACTERES);

interface EnvioFrio {
  lead: string;
  em: Date;
  /** o envio inteiro: os balões que saíram juntos, separados por linha em branco */
  texto: string;
}

/**
 * Os envios "frios" das últimas 30 horas: mensagem nossa para quem não estava
 * falando com a gente (a anterior da conversa é nossa, ou não há anterior, ou
 * a anterior é resposta automática). Balões a menos de 60 s um do outro, para
 * o mesmo lead, são o mesmo envio.
 */
async function enviosFrios(conta: string): Promise<EnvioFrio[]> {
  const linhas = await db()`
    select lead_id, autor, texto, criado_em
    from conversa_mensagens
    where conta_id = ${conta} and criado_em > now() - interval '30 hours'
    order by lead_id, criado_em, id
  `;
  const envios: EnvioFrio[] = [];
  let leadAnt = '';
  let autorAnt: string | null = null;
  let emAnt: Date | null = null;
  let nossaAnt: Date | null = null;
  let atual: EnvioFrio | null = null;
  for (const r of linhas) {
    const lead = String(r.lead_id);
    if (lead !== leadAnt) {
      leadAnt = lead;
      autorAnt = null;
      emAnt = null;
      nossaAnt = null;
      atual = null;
    }
    const em = new Date(r.criado_em as string);
    const texto = String(r.texto || '');
    if (r.autor === 'eu') {
      const mesmaRajada = autorAnt === 'eu' && emAnt !== null && em.getTime() - emAnt.getTime() < 60_000;
      if (mesmaRajada) {
        // balão seguinte do mesmo envio (de um envio frio, junta; de uma resposta, ignora)
        if (atual) atual.texto += '\n\n' + texto;
      } else if (autorAnt === null || autorAnt === 'eu' || autorAnt === 'auto') {
        atual = { lead, em, texto };
        envios.push(atual);
      } else atual = null;
      nossaAnt = em;
      autorAnt = 'eu';
    } else {
      // resposta automática não "abre" a conversa: o próximo envio continua frio
      const seg = segundosDepois(em.toISOString(), nossaAnt ? nossaAnt.toISOString() : null);
      autorAnt = ehAutomatica(texto, seg) ? 'auto' : 'cliente';
      atual = null;
    }
    emAnt = em;
  }
  return envios.sort((a, b) => b.em.getTime() - a.em.getTime());
}

/** a última mensagem da conversa é do lead (de verdade)? Então mandar agora é responder */
export async function estaRespondendo(conta: string, lead: string): Promise<boolean> {
  const ult = await db()`
    select autor, texto, criado_em from conversa_mensagens
    where conta_id = ${conta} and lead_id = ${lead}
    order by criado_em desc, id desc limit 2
  `;
  if (!ult.length || ult[0].autor === 'eu') return false;
  const nossa = ult[1]?.autor === 'eu' ? new Date(ult[1].criado_em as string).toISOString() : null;
  return !ehAutomatica(String(ult[0].texto || ''), segundosDepois(new Date(ult[0].criado_em as string).toISOString(), nossa));
}

const hojeEmBrasilia = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });

/** envios em andamento (um processo só): dois cliques ao mesmo tempo não passam juntos */
const enviando = new Set<string>();

/**
 * Confere tudo antes de mandar. Devolve null quando pode, ou o motivo.
 * Quem pode mandar deve chamar `liberar` no fim (dá certo ou não).
 */
export async function conferirEnvio(o: { conta: string; lead: string; texto: string; tipo: TipoEnvio; agora?: Date }): Promise<Barrado | null> {
  if (o.tipo === 'resposta') return null;
  const semHorario = (o.tipo === 'primeira' && FILA_SEM_HORARIO) || (o.tipo === 'followup' && FOLLOWUP_SEM_HORARIO);
  if (!semHorario && !dentroDaJanela(o.agora)) {
    return { status: 429, erro: 'Fora do horário de envio. As cobranças saem das 9h às 18h (horário de Brasília). Responder quem te chamou continua liberado.' };
  }
  if (enviando.has(o.conta)) return { status: 429, erro: 'Outro envio está saindo agora. Um por vez.', liberaEm: new Date(Date.now() + 15_000).toISOString() };

  const envios = await enviosFrios(o.conta);
  const agora = Date.now();

  // 1. um envio por vez, de qualquer frente
  const ultimo = envios[0];
  if (ultimo) {
    const minimo = Math.max(sorteioFixo(ultimo.em.getTime(), TRAVA_MIN_S, TRAVA_MAX_S), o.tipo === 'cobranca' ? COBRANCA_MIN_S : 0);
    const libera = ultimo.em.getTime() + minimo * 1000;
    if (libera > agora) {
      const s = Math.ceil((libera - agora) / 1000);
      return {
        status: 429,
        erro: `Espere ${s} segundos: o último envio saiu há pouco. Um envio por vez protege o número${o.tipo === 'cobranca' ? ' (cobrança à mão: no mínimo 90 s)' : ''}.`,
        liberaEm: new Date(libera).toISOString(),
      };
    }
  }

  // 2. tetos da conta: 20 por hora e 50 por dia
  const naHora = envios.filter((e) => agora - e.em.getTime() < 3600_000);
  if (naHora.length >= TETO_POR_HORA) {
    const libera = naHora[naHora.length - 1].em.getTime() + 3600_000;
    return {
      status: 429,
      erro: `Já saíram ${TETO_POR_HORA} envios na última hora (somando fila, follow-up e cobranças). Esse é o teto para proteger o número.`,
      liberaEm: new Date(libera).toISOString(),
    };
  }
  const hoje = hojeEmBrasilia(new Date());
  const doDia = envios.filter((e) => hojeEmBrasilia(e.em) === hoje);
  if (doDia.length >= TETO_POR_DIA) {
    return { status: 429, erro: `Já saíram ${TETO_POR_DIA} envios hoje (somando fila, follow-up e cobranças). Amanhã libera de novo.` };
  }

  // 3. nada repetido entre leads: o mesmo texto, o mesmo começo ou parecido demais
  const outros = envios.filter((e) => e.lead !== o.lead);
  const deHoje = outros.filter((e) => hojeEmBrasilia(e.em) === hoje);
  const t = normalizar(o.texto);
  if (t && deHoje.some((e) => normalizar(e.texto) === t)) {
    return { status: 409, erro: 'Este texto já foi para outro lead hoje. Mesmo texto para várias empresas é o que o WhatsApp lê como disparo. Escreva de outro jeito.' };
  }
  const comeco = comecoNormalizado(o.texto);
  if (comeco.length >= 20 && [...deHoje, ...outros.slice(0, 15)].some((e) => comecoNormalizado(e.texto) === comeco)) {
    return { status: 409, erro: `Esta mensagem começa igual a outra enviada há pouco ("${comeco}…"). Gere outra abertura ou mude o começo.` };
  }
  const maior = Math.max(0, ...deHoje.map((e) => parecenca(o.texto, e.texto)));
  if (maior > PARECENCA_MAX) {
    return { status: 409, erro: `Esta mensagem está ${Math.round(maior * 100)}% parecida com uma enviada hoje para outro lead. Escreva de outro jeito.` };
  }

  enviando.add(o.conta);
  return null;
}

export function liberar(conta: string): void {
  enviando.delete(conta);
}

/** para a tela: quantos envios frios a conta fez hoje e na última hora */
export async function enviosDaConta(conta: string): Promise<{ hoje: number; hora: number }> {
  const envios = await enviosFrios(conta);
  const hoje = hojeEmBrasilia(new Date());
  return {
    hoje: envios.filter((e) => hojeEmBrasilia(e.em) === hoje).length,
    hora: envios.filter((e) => Date.now() - e.em.getTime() < 3600_000).length,
  };
}
