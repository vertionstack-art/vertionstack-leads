/**
 * O e-mail para os leads do exterior: escrever, montar e mandar.
 *
 * O primeiro e-mail (3 modelos, pelos templates do Lucas de 03/12) e até 2
 * follow-ups na mesma conversa (lib/email-frio-fila). A IA escreve em inglês
 * a partir do que a busca achou (o problema real do site, as avaliações, o
 * vizinho com site bom). O Lucas lê, ajusta e aprova; quem decide o envio é
 * ele, nunca a IA.
 *
 * O envio sai pelo Gmail dele (vertionstack@gmail.com, com senha de app) e
 * respeita três coisas:
 *  - horário comercial de lá: das 9h às 11h30 no fuso do lead, de segunda a
 *    sexta. E-mail que chega às 3 da manhã fica soterrado;
 *  - teto por dia (EMAIL_TETO_DIA, padrão 20): Gmail novo que dispara muito
 *    de uma vez vai para o spam e pode ser bloqueado;
 *  - a lei de e-mail frio (CAN-SPAM nos EUA, PECR/GDPR no Reino Unido e na
 *    Irlanda, Spam Act na Austrália): quem envia, endereço postal e um jeito
 *    de não receber mais, que vale para sempre (emails_bloqueados).
 */

import { createHmac } from 'node:crypto';
import nodemailer from 'nodemailer';
import type { Lead } from './db';
import { db } from './sql';
import { diagnostico, reputacao } from './prompt-gringa';
import { assinaturaHtml, assinaturaTexto, ASSINATURA } from './assinatura-email';
import { perguntarJson } from './cabeca';
import { NOME_DA_REDE, type Rede } from './redes';

export const REMETENTE_NOME = 'Lucas Teles';
export const ENDERECO_POSTAL = 'Rio de Janeiro - RJ, Rocinha, CEP 22451-450, Brazil';
const SITE = (process.env.NEXT_PUBLIC_SITE_URL || 'https://leads.vertionstack.com').replace(/\/$/, '');

export const gmailLigado = () => Boolean(process.env.GMAIL_USUARIO && process.env.GMAIL_SENHA_APP);
export const FALTA_GMAIL = 'Falta ligar o Gmail na Vercel (GMAIL_USUARIO e GMAIL_SENHA_APP).';

export function tetoPorDia(): number {
  const n = Number(process.env.EMAIL_TETO_DIA);
  return Number.isFinite(n) && n > 0 ? Math.min(100, Math.floor(n)) : 20;
}

// ------------------------------------------------------------------ fuso e janela

/**
 * O fuso do lead pelo país (o telefone) e pela longitude. Aproximado de
 * propósito: errar meia hora não importa numa janela de duas horas e meia.
 */
export function fusoDoLead(lead: Pick<Lead, 'phone' | 'lat' | 'lng' | 'city'>): string {
  const d = (lead.phone || '').replace(/\D/g, '');
  const lng = lead.lng ?? null;
  const lat = lead.lat ?? null;
  const cidade = (lead.city || '').toUpperCase();
  if (d.startsWith('44')) return 'Europe/London';
  if (d.startsWith('353')) return 'Europe/Dublin';
  if (d.startsWith('64')) return 'Pacific/Auckland';
  if (d.startsWith('61')) {
    if (lng !== null && lng < 129) return 'Australia/Perth';
    if (lng !== null && lng < 141) return 'Australia/Adelaide';
    if (/QLD/.test(cidade) || (lat !== null && lat > -29 && lng !== null && lng >= 141)) return 'Australia/Brisbane';
    return 'Australia/Sydney';
  }
  if (d.startsWith('1')) {
    // Canadá e EUA dividem o +1: a longitude decide o fuso
    if (lng === null) return 'America/New_York';
    if (lng >= -67) return 'America/Halifax';
    if (lng >= -87.5) return 'America/New_York';
    if (lng >= -101.5) return 'America/Chicago';
    if (/,\s*AZ\b/.test(cidade)) return 'America/Phoenix';
    if (lng >= -114.5) return 'America/Denver';
    return 'America/Los_Angeles';
  }
  return 'America/New_York';
}

const JANELA = { inicio: 9 * 60, fim: 11 * 60 + 30 }; // minutos do dia, hora de lá

function horaLocal(fuso: string, quando = new Date()): { minutos: number; diaSemana: number } {
  const partes = new Intl.DateTimeFormat('en-US', { timeZone: fuso, hour: 'numeric', minute: 'numeric', weekday: 'short', hour12: false }).formatToParts(quando);
  const h = Number(partes.find((p) => p.type === 'hour')?.value || 0) % 24;
  const m = Number(partes.find((p) => p.type === 'minute')?.value || 0);
  const dia = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(partes.find((p) => p.type === 'weekday')?.value || '');
  return { minutos: h * 60 + m, diaSemana: dia };
}

/** agora é horário comercial no fuso do lead? */
export function dentroDaJanela(fuso: string, quando = new Date()): boolean {
  const { minutos, diaSemana } = horaLocal(fuso, quando);
  return diaSemana >= 1 && diaSemana <= 5 && minutos >= JANELA.inicio && minutos < JANELA.fim;
}

/** quando abre a próxima janela de envio, para mostrar na fila ("sai ter 9h em Austin") */
export function proximaJanela(fuso: string, agora = new Date()): Date {
  if (dentroDaJanela(fuso, agora)) return agora;
  // anda de 15 em 15 minutos até cair na janela (no máximo uma semana)
  const t = new Date(Math.ceil(agora.getTime() / 900_000) * 900_000);
  for (let i = 0; i < 7 * 96; i++) {
    if (dentroDaJanela(fuso, t)) return t;
    t.setTime(t.getTime() + 900_000);
  }
  return t;
}

// ------------------------------------------------------------------ escrever

const PROBLEMA_EM_INGLES: Record<string, string> = {
  sem_contato_direto: 'there is no clickable email or chat on the site',
  sem_whatsapp: 'there is no quick way to message them from the site',
  sem_telefone: 'the phone number is not tap-to-call on a phone',
  sem_contato: 'there is no contact form, booking or quote request',
  celular: 'the site does not adapt to phone screens',
  sem_https: 'browsers flag the site as "Not secure"',
  sem_descricao: 'it shows up on Google without a description of what they do',
  pouco_conteudo: 'there is very little information about their services',
  ano_antigo: 'the footer still shows an old year, which makes the business look inactive',
};

function fatos(lead: Lead): string {
  const d = diagnostico(lead);
  const problemas = (lead.siteAvaliacao?.problemas || []).map((p) => PROBLEMA_EM_INGLES[p.codigo]).filter(Boolean);
  const redes = Object.keys(lead.redes || {}).map((r) => NOME_DA_REDE[r as Rede] || r);
  const c = lead.concorrente;
  return [
    `- Business name: ${lead.name}`,
    lead.category ? `- Type of business: ${lead.category}` : null,
    lead.city ? `- City: ${lead.city}` : null,
    `- Reputation on Google: ${reputacao(lead)}`,
    `- What I found: ${d.situacao}`,
    problemas.length ? `- Specific problems I checked on their site myself: ${problemas.join('; ')}.` : null,
    `- Be careful: ${d.cuidado}`,
    redes.length ? `- They are active on: ${redes.join(', ')} (so they care about how they look online).` : null,
    c
      ? `- A competitor in the same area and same line of business, ${c.nome}, has a modern website (${c.site}) that I rated ${c.nota}/10. You may mention this competitor by name, factually, once, without attacking anyone.`
      : null,
    '- I ALREADY BUILT THEM A FREE DEMO WEBSITE, made for this business before we ever spoke. It is live. Write the token [DEMO] alone on its own line where the link goes; it is replaced by the real link when the email is sent.',
  ]
    .filter(Boolean)
    .join('\n');
}

const INSTRUCOES = `You write ONE short cold email for Lucas from Vertion Stack, a small studio that builds websites for local businesses (delivered in 3 to 7 business days, fixed scope in writing), to a local business. Short and specific: people read the first two lines on a phone.

PHILOSOPHY (Vertion commercial rules, 15/12/2026): one verified, real business reference (something actually observed in the facts), one concrete idea, one simple question. Not having a website or having an old one is NOT proof that they lose money: never say or imply they are losing customers, calls or revenue. No pressure, no fake urgency, no persuasion tricks.

THE DEMO is already built for them and live. It is the concrete idea.
- Say it as something already done ("I built a concept for [business]", "I created one"), never as an offer ("I could build you one").
- Never ask permission to show it: the link is already in the email.
- Call it a demo or concept, so nobody mistakes it for the finished site, and say in a few words that every text, color, photo and section can change.
- Say in one line what the demo already shows (mobile friendly, tap to call, their services and location, a booking or quote button), only what fits this business.

You will get a MODEL to follow (one of three, chosen from the facts). Keep its structure and its directness, write it in your own words for THIS business, never copy it word for word.

Hard rules:
- Invent NOTHING. No statistics, no clients, no case studies, no prices, no deadlines other than "3 to 7 business days". Use the review count and rating only if they are in the facts and the facts say they are good. A good rating does not prove sales volume.
- No promises of more customers, calls, rankings or revenue. Talk about what the demo makes easier (calling, finding the service area, requesting a quote), as a possibility.
- "I compared websites" or anything about competitors ONLY if a competitor is in the facts, and then name it factually once, without attacking anyone.
- Never state anything about their internal numbers (calls, sales, revenue): you do not know them.
- No price (Lucas adds it after the demo). No mention of how long the demo stays up (that line is added automatically).
- Plain hyphens and commas. No em dashes or en dashes, no exclamation marks, no emoji, no fake "Re:" in the subject, no corporate words.
- Native, plain American English (British spelling if the city is in the UK, Ireland, Australia or New Zealand). Short sentences.
- Subject: under 8 words, sentence case, with the business name, following the model's subject idea. Vary the wording.
- Body: 60 to 110 words (not counting [DEMO]), plain text, short paragraphs separated by a blank line. Start with "Hi" plus the business name or "there" (you do not know the owner's name). Write [DEMO] alone on its own line where the link goes. End with one short question about how their team handles the calls or requests the demo is built around (e.g. "Would you keep one number for all services or route calls by location?"), then exactly "Best,\\nLucas". No signature, address or unsubscribe line: they are added automatically.

Return JSON: {"assunto": "...", "corpo": "..."}.`;

/** os 3 modelos do primeiro e-mail (templates do Lucas, 03/12), escolhidos pelos fatos do lead */
export type Variante = 'direta' | 'competitiva' | 'sem_site';

/*
 * Os três modelos do documento da reformulação comercial (15/12/2026):
 * cada um só vale com o fato que o sustenta. "Competitiva" só com comparação
 * verificada (concorrente nos fatos); "direta" com caminho de contato longo
 * ou problema medido no site; "sem site" com o que o perfil do lead mostra.
 */
const MODELOS: Record<Variante, string> = {
  direta:
    'MODEL "direct" (use only the verified problem in the facts). Example of the spirit, NOT to copy: Subject "A shorter path to calling {business}". ' +
    '"I\'m Lucas at Vertion Stack. On my phone, I had to open several pages to find the number for {business}. I made a free preview with a call button beside each service so visitors can reach your team while reading about the work they need. You can see it here: [DEMO] Would you keep one number for all services or route calls by location?"',
  competitiva:
    'MODEL "competitive" (only because a competitor is in the facts; name it factually once, never attack). Example of the spirit, NOT to copy: Subject "Helping homeowners compare repair options". ' +
    '"While looking at AC repair companies in {city}, I noticed a nearby provider lists repairs and maintenance separately. I wondered if customers calling {business} might find that distinction helpful too. I made a preview using your public service information: [DEMO] It gives each service a short explanation and a direct call button. Would that match the way your team handles repair inquiries today?"',
  sem_site:
    'MODEL "no website" (they have only a listing or social profile; mention photos or services only if they are in the facts). Example of the spirit, NOT to copy: Subject "A quicker way to request pool service". ' +
    '"I\'m Lucas from Vertion Stack. I found {business} through your local listing and saw the pool maintenance photos. I put together a free preview showing how a homeowner could check your service area and call about weekly service from the same page. Here\'s the preview: [DEMO] Would it help your team if callers knew which neighborhoods you cover before picking up the phone?"',
};

/** qual modelo cabe: sem site próprio > concorrente com site melhor > direto */
export function varianteDoLead(lead: Lead): Variante {
  const semSite = !lead.website || ['none', 'social', 'marketplace'].includes(String(lead.websiteKind || ''));
  if (semSite) return 'sem_site';
  if (lead.concorrente) return 'competitiva';
  return 'direta';
}

// ------------------------------------------------------------------ a reserva da demo

/**
 * A urgência VERDADEIRA (03/12): a demo não sai do ar (vai para o portfólio
 * do Lucas), então o e-mail não diz que ela some. Diz que fica reservada
 * para a empresa até uma data, e depois vai para o portfólio. [ATE] vira a
 * data no envio: 7 dias depois do primeiro e-mail, na data de lá.
 */
export const MARCA_ATE = '[ATE]';
export const DIAS_DE_RESERVA = 7;
const INICIO_RESERVA = 'The demo is reserved for';

/** "Joe's Plumbing | Best plumber in Austin" → "Joe's Plumbing": o nome do Maps vem com propaganda */
export function nomeCurto(nome: string): string {
  return nome.split(/\s+[|•·]\s+|\s+-\s+|\s+–\s+/)[0].trim().slice(0, 60) || nome;
}

export function fraseReserva(empresa: string): string {
  return `${INICIO_RESERVA} ${empresa} until ${MARCA_ATE}. After that it goes into my portfolio.`;
}

/**
 * Põe a frase da reserva logo antes da pergunta final (ou troca a que já
 * está). O prazo de entrega é a outra metade do template: se a IA esqueceu,
 * ele entra na mesma frase.
 */
export function comReserva(corpo: string, empresa: string): string {
  const p = corpo.split(/\n{2,}/).filter((x) => !x.includes(INICIO_RESERVA));
  const fecho = p.findIndex((x) => /^best,/i.test(x.trim()));
  const pos = Math.max(0, (fecho === -1 ? p.length : fecho) - 1);
  const temPrazo = /business days/i.test(p.join(' '));
  p.splice(pos, 0, (temPrazo ? '' : `${INICIO_PRAZO} ready in 3 to 7 business days. `) + fraseReserva(empresa));
  return p.join('\n\n');
}
const INICIO_PRAZO = 'The final site is';

/** a data da reserva escrita do jeito de lá ("Friday, December 12" / "Friday 12 December") */
export function dataDaReserva(primeiroEnvio: Date, fuso: string): string {
  const d = new Date(primeiroEnvio.getTime() + DIAS_DE_RESERVA * 86400_000);
  const britanico = /^(Europe|Australia|Pacific)\//.test(fuso);
  return new Intl.DateTimeFormat(britanico ? 'en-GB' : 'en-US', { timeZone: fuso, weekday: 'long', day: 'numeric', month: 'long' }).format(d).replace(/^(\w+) (\d+)/, '$1 $2');
}

export const comData = (corpo: string, data: string) => corpo.split(MARCA_ATE).join(data);

// ------------------------------------------------------------------ follow-ups

/**
 * Os follow-ups (templates do Lucas): curtos, na mesma conversa (Re: de
 * verdade, com In-Reply-To), sem pressão inventada. Não passam pela IA: são
 * duas linhas, e variar entre algumas versões basta.
 * 1º: 3 dias depois do primeiro. 2º (último): 6 dias depois, quando a
 * reserva acaba no dia seguinte, e por isso a data dela é verdade.
 */
export const DIAS_FOLLOWUP: Record<1 | 2, number> = { 1: 3, 2: 6 };

export function textoFollowup(etapa: 1 | 2, empresa: string, saudacao = 'there'): string {
  const s = <T,>(l: T[]) => l[Math.floor(Math.random() * l.length)];
  // reformulação comercial (15/12): D+3 traz a demo de novo com uma pergunta sobre as ligações; D+6 fecha o ciclo, sem pressão
  if (etapa === 1) {
    return s([
      `Hi ${saudacao},\n\nHere's the preview again:\n${MARCA_DEMO}\n\nIs the call button pointing visitors to the right part of your team? Happy to adjust the example if useful.\n\nBest,\nLucas`,
      `Hi ${saudacao},\n\nSharing the preview for ${empresa} once more:\n${MARCA_DEMO}\n\nDoes the way it sends calls to your team match how you handle them today? Glad to adjust it.\n\nBest,\nLucas`,
    ]);
  }
  return s([
    `Hi ${saudacao},\n\nI'll leave the preview here for reference:\n${MARCA_DEMO}\n\nI'll close the loop on my side. Thanks for your time.\n\nBest,\nLucas`,
    `Hi ${saudacao},\n\nLeaving the preview for ${empresa} here in case it's useful later:\n${MARCA_DEMO}\n\nI'll close the loop on my side. Thanks for your time.\n\nBest,\nLucas`,
  ]);
}

// ------------------------------------------------------------------ a demo

/** o lugar do link da demo no texto; no envio vira o link de verdade */
export const MARCA_DEMO = '[DEMO]';

/** a IA às vezes esquece o [DEMO] ou cola numa frase: ele fica sempre sozinho numa linha */
export function garantirDemo(corpo: string): string {
  if (corpo.includes(MARCA_DEMO)) return corpo.replace(/[ \t]*\[DEMO\][ \t]*/g, '\n[DEMO]\n').replace(/\n{3,}/g, '\n\n').trim();
  const p = corpo.split(/\n{2,}/);
  // depois do segundo parágrafo (o problema e o custo), antes de quem escreve
  p.splice(Math.min(2, p.length - 1), 0, `I made a free preview for you:\n${MARCA_DEMO}\n\nEverything in it can change, from your own photos to services and hours.`);
  return p.join('\n\n');
}

/** link de demo aceito: endereço web completo (https) */
export function demoValida(url: unknown): string | null {
  const u = String(url ?? '').trim();
  if (!/^https:\/\/[^\s<>"']+\.[^\s<>"']+$/i.test(u) || u.length > 300) return null;
  try {
    return new URL(u).href;
  } catch {
    return null;
  }
}

export function comDemo(corpo: string, demo: string): string {
  return corpo.split(MARCA_DEMO).join(demo);
}

export interface EmailEscrito {
  assunto: string;
  corpo: string;
  modelo: string;
  variante: Variante;
}

export async function escreverEmail(lead: Lead): Promise<EmailEscrito> {
  const variante = varianteDoLead(lead);
  const r = await perguntarJson<{ assunto: string; corpo: string }>(INSTRUCOES, `Facts about the business (all verified):\n${fatos(lead)}\n\n${MODELOS[variante]}\n\nWrite the email.`, {
    type: 'object',
    properties: { assunto: { type: 'string' }, corpo: { type: 'string' } },
    required: ['assunto', 'corpo'],
  });
  // travessão, hífen especial e aspas curvas denunciam texto de IA
  const limpar = (t: string) =>
    t
      .replace(/\s*[—–]\s*/g, ', ')
      .replace(/[‐‑‒]/g, '-')
      .replace(/[‘’]/g, "'")
      .replace(/[“”]/g, '"');
  const assunto = limpar(String(r.dados.assunto || '').replace(/[\r\n]+/g, ' ')).trim().slice(0, 120);
  let corpo = limpar(String(r.dados.corpo || '').replace(/\r/g, '')).replace(/\n{3,}/g, '\n\n').trim();
  // a IA às vezes esquece o fecho ou acrescenta assinatura: o fecho é sempre o mesmo
  corpo = corpo.replace(/\n+(best|regards|cheers|thanks|sincerely)[\s\S]*$/i, '').trim() + '\n\nBest,\nLucas';
  if (!assunto || corpo.length < 120) throw new Error('A IA devolveu um e-mail vazio. Tente gerar de novo.');
  corpo = comReserva(garantirDemo(corpo), nomeCurto(lead.name));
  return { assunto, corpo: corpo.slice(0, 4000), modelo: r.modelo, variante };
}

// ------------------------------------------------------------------ "não quero receber"

function segredo(): string {
  const s = process.env.EMAIL_SECRET || process.env.CRON_SECRET || process.env.SUPABASE_DB_URL;
  if (!s) throw new Error('EMAIL_SECRET não configurado');
  return s;
}

export function assinaturaDescadastro(email: string): string {
  return createHmac('sha256', segredo()).update('frio-sair:' + email.toLowerCase()).digest('hex').slice(0, 32);
}

export function linkDescadastro(email: string): string {
  return `${SITE}/api/email-frio/sair?e=${encodeURIComponent(email.toLowerCase())}&t=${assinaturaDescadastro(email)}`;
}

export async function estaBloqueado(email: string): Promise<boolean> {
  const [r] = await db()`select 1 from emails_bloqueados where email = ${email.toLowerCase()}`;
  return Boolean(r);
}

export async function bloquear(email: string, origem: string): Promise<void> {
  await db()`insert into emails_bloqueados (email, origem) values (${email.toLowerCase()}, ${origem}) on conflict (email) do nothing`;
  // o que estava na fila para esse endereço não sai mais
  await db()`update emails_frios set status = 'cancelado', erro = 'Pediu para não receber' where lower(para) = ${email.toLowerCase()} and status in ('rascunho', 'aprovado')`;
}

// ------------------------------------------------------------------ montar

const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** o corpo vira parágrafos simples: e-mail de pessoa, não de campanha */
function corpoEmHtml(corpo: string): string {
  return corpo
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.55;color:#12101B;">${esc(p).replace(/\n/g, '<br>').replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#7A16E0;">$1</a>')}</p>`)
    .join('\n');
}

export function montarEmail(para: string, assunto: string, corpo: string): { html: string; texto: string; sair: string } {
  const sair = linkDescadastro(para);
  const rodapeTexto = `${ASSINATURA.empresa} · ${ENDERECO_POSTAL}\nIf you'd rather not hear from me again, just reply "no thanks" or open: ${sair}`;
  const html = `<div style="max-width:600px;">
${corpoEmHtml(corpo)}
${assinaturaHtml()}
<p style="margin:22px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:1.5;color:#8a8597;">${esc(ASSINATURA.empresa)} &middot; ${esc(ENDERECO_POSTAL)}<br>If you'd rather not hear from me again, just reply "no thanks" or <a href="${sair}" style="color:#8a8597;">click here</a>.</p>
</div>`;
  const texto = `${corpo}\n\n${assinaturaTexto()}\n\n${rodapeTexto}`;
  return { html, texto, sair };
}

// ------------------------------------------------------------------ mandar

let transporte: nodemailer.Transporter | null = null;
function gmail(): nodemailer.Transporter {
  if (!transporte) {
    transporte = nodemailer.createTransport({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      auth: { user: process.env.GMAIL_USUARIO, pass: process.env.GMAIL_SENHA_APP },
    });
  }
  return transporte;
}

/** `respondeA`: o Message-ID do e-mail anterior da conversa (follow-up sai como resposta de verdade) */
export async function mandarPeloGmail(para: string, assunto: string, corpo: string, respondeA: string | null = null): Promise<string> {
  // trava final: e-mail com o [DEMO] ou o [ATE] sem trocar nunca sai
  if (corpo.includes(MARCA_DEMO)) throw new Error('Falta o link da demo neste e-mail.');
  if (corpo.includes(MARCA_ATE)) throw new Error('Falta a data da reserva neste e-mail.');
  const { html, texto, sair } = montarEmail(para, assunto, corpo);
  const r = await gmail().sendMail({
    from: { name: REMETENTE_NOME, address: process.env.GMAIL_USUARIO! },
    to: para,
    subject: assunto,
    text: texto,
    html,
    headers: {
      // o botão "cancelar inscrição" do próprio Gmail/Outlook usa estes dois
      'List-Unsubscribe': `<${sair}>, <mailto:${process.env.GMAIL_USUARIO}?subject=unsubscribe>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
    ...(respondeA ? { inReplyTo: respondeA, references: [respondeA] } : {}),
  });
  return r.messageId;
}

/** quantos e-mails frios já saíram hoje (dia de Brasília) */
export async function enviadosHoje(): Promise<number> {
  const [r] = await db()`
    select count(*)::int as n from emails_frios
    where status in ('enviado', 'enviando')
      and (enviado_em at time zone 'America/Sao_Paulo')::date = (now() at time zone 'America/Sao_Paulo')::date
  `;
  return r?.n ?? 0;
}
