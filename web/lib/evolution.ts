/**
 * O WhatsApp da Vertion ligado à ferramenta pela Evolution API (v2), que roda
 * num servidor próprio sempre ligado (a Vercel não segura uma conexão aberta).
 *
 * Regra combinada com o dono: a primeira mensagem para um lead sai sempre
 * pelo clique dele. Nada aqui envia em fila, em massa ou em horário marcado.
 * Depois que o lead responde, o robô de vendas (lib/robo) pode continuar a
 * conversa, se estiver ligado. As respostas dos leads chegam pelo webhook
 * (app/api/whatsapp/webhook) e entram na conversa guiada.
 *
 * Variáveis na Vercel (só servidor):
 *   EVOLUTION_URL               endereço do servidor da Evolution (https://...)
 *   EVOLUTION_API_KEY           a chave global (AUTHENTICATION_API_KEY do servidor)
 *   EVOLUTION_INSTANCIA         nome da conexão, ex.: vertion
 *   EVOLUTION_SEGREDO_WEBHOOK   texto aleatório longo que o webhook confere
 *
 * Rotas e formatos conferidos no código da Evolution API 2.3.7.
 */

import { timingSafeEqual } from 'node:crypto';

export function evolutionLigada(): boolean {
  if (whatsappSimulado()) return true;
  return Boolean(process.env.EVOLUTION_URL && process.env.EVOLUTION_API_KEY && process.env.EVOLUTION_INSTANCIA);
}

/*
 * Simulador para os testes de aceitação (15/12/2026): com
 * WHATSAPP_SIMULADO=1 e fora da produção, nada sai para o WhatsApp. Cada
 * chamada fica anotada em globalThis.__whatsappSimulado para o teste
 * conferir. WHATSAPP_SIMULADO_FALHA=<número> faz o envio para aquele número
 * falhar (testa o aviso que não chega).
 */
export interface ChamadaSimulada {
  metodo: string;
  caminho: string;
  corpo: unknown;
}

export function whatsappSimulado(): boolean {
  return process.env.WHATSAPP_SIMULADO === '1' && process.env.NODE_ENV !== 'production';
}

export function saidaSimulada(): ChamadaSimulada[] {
  const g = globalThis as unknown as { __whatsappSimulado?: ChamadaSimulada[] };
  return (g.__whatsappSimulado ||= []);
}

function simular<T>(metodo: string, caminho: string, corpo: unknown): T {
  const lista = saidaSimulada();
  const numero = String((corpo as { number?: string } | null)?.number || '');
  const falha = (process.env.WHATSAPP_SIMULADO_FALHA || '').replace(/\D/g, '');
  if (falha && numero && numero.endsWith(falha)) throw new ErroEvolution('Falha simulada no envio.', 502);
  lista.push({ metodo, caminho, corpo });
  // ganchos do teste: reagir a um envio (ex.: o contato responde entre os balões) e a queda do número
  const g = globalThis as unknown as { __aoEnviarSimulado?: (c: ChamadaSimulada) => void; __instanciaSimulada?: unknown[] };
  if (g.__aoEnviarSimulado && caminho.includes('/message/sendText')) g.__aoEnviarSimulado({ metodo, caminho, corpo });
  if (caminho.includes('/instance/fetchInstances')) return (g.__instanciaSimulada || []) as unknown as T;
  if (caminho.includes('/chat/whatsappNumbers')) return [] as unknown as T;
  return { key: { id: `sim-${lista.length}` } } as unknown as T;
}

function base(): string {
  return (process.env.EVOLUTION_URL || '').replace(/\/$/, '');
}

function instancia(): string {
  return encodeURIComponent(process.env.EVOLUTION_INSTANCIA || 'vertion');
}

export class ErroEvolution extends Error {
  constructor(msg: string, public status: number) {
    super(msg);
  }
}

async function chamar<T>(metodo: 'GET' | 'POST' | 'DELETE', caminho: string, corpo?: unknown): Promise<T> {
  if (whatsappSimulado()) return simular<T>(metodo, caminho, corpo);
  if (!evolutionLigada()) throw new ErroEvolution('O WhatsApp ainda não foi ligado (falta configurar a Evolution API na Vercel).', 503);
  let r: Response;
  try {
    r = await fetch(base() + caminho, {
      method: metodo,
      headers: { apikey: process.env.EVOLUTION_API_KEY || '', ...(corpo ? { 'Content-Type': 'application/json' } : {}) },
      body: corpo ? JSON.stringify(corpo) : undefined,
      signal: AbortSignal.timeout(20_000),
      cache: 'no-store',
    });
  } catch {
    throw new ErroEvolution('O servidor do WhatsApp não respondeu. Ele está ligado?', 502);
  }
  const texto = await r.text();
  let j: unknown = null;
  try {
    j = texto ? JSON.parse(texto) : null;
  } catch {
    // resposta que não é JSON: fica o texto no erro abaixo
  }
  if (!r.ok) {
    const msg = (j as { response?: { message?: unknown }; message?: unknown } | null)?.response?.message ?? (j as { message?: unknown } | null)?.message ?? texto;
    console.error('[evolution]', metodo, caminho, r.status, String(msg).slice(0, 300));
    if (r.status === 401 || r.status === 403) throw new ErroEvolution('A chave da Evolution API foi recusada. Confira EVOLUTION_API_KEY.', 503);
    // o túnel (ngrok) responde 502/503/504 quando o Docker do PC está fechado
    if (r.status >= 502 && r.status <= 504) {
      throw new ErroEvolution('O WhatsApp do seu PC está desligado. Confira se o PC está ligado e o Docker Desktop aberto, espere 1 minuto e tente de novo.', 503);
    }
    throw new ErroEvolution('O WhatsApp recusou o pedido. Tente de novo.', 502);
  }
  return j as T;
}

// ------------------------------------------------------------- conexão

export type EstadoWhatsapp = 'open' | 'connecting' | 'close' | 'inexistente' | 'desligado';

export async function estadoDoWhatsapp(): Promise<EstadoWhatsapp> {
  if (!evolutionLigada()) return 'desligado';
  try {
    const j = await chamar<{ instance?: { state?: string } }>('GET', `/instance/connectionState/${instancia()}`);
    const s = j?.instance?.state;
    return s === 'open' || s === 'connecting' || s === 'close' ? s : 'close';
  } catch (e) {
    if (e instanceof ErroEvolution && e.status === 502) return 'inexistente';
    throw e;
  }
}

/**
 * Quando a conexão nasceu e quando caiu por último (a rampa de aquecimento,
 * lib/fila cotaDeHoje). null se a Evolution não responder: aí vale a cota cheia.
 */
export async function datasDaInstancia(): Promise<{ criadaEm: Date | null; caiuEm: Date | null; motivoQueda: number | null } | null> {
  if (!evolutionLigada()) return null;
  try {
    const j = await chamar<{ name?: string; createdAt?: string; disconnectionAt?: string; disconnectionReasonCode?: number }[]>(
      'GET',
      `/instance/fetchInstances?instanceName=${encodeURIComponent(instancia())}`,
    );
    const i = (Array.isArray(j) ? j : []).find((x) => x?.name === instancia()) || (Array.isArray(j) ? j[0] : null);
    if (!i) return null;
    const data = (s?: string) => (s && !Number.isNaN(Date.parse(s)) ? new Date(s) : null);
    return { criadaEm: data(i.createdAt), caiuEm: data(i.disconnectionAt), motivoQueda: typeof i.disconnectionReasonCode === 'number' ? i.disconnectionReasonCode : null };
  } catch {
    return null;
  }
}

/** cria a conexão se ainda não existe, liga o webhook e devolve o QR code para ler no celular */
export async function conectarWhatsapp(urlDoWebhook: string): Promise<{ estado: EstadoWhatsapp; qr: string | null; codigo: string | null }> {
  let estado = await estadoDoWhatsapp();
  if (estado === 'inexistente') {
    await chamar('POST', '/instance/create', {
      instanceName: decodeURIComponent(instancia()),
      integration: 'WHATSAPP-BAILEYS',
      qrcode: true,
    });
    estado = 'close';
  }
  await ligarWebhook(urlDoWebhook);
  if (estado === 'open') return { estado, qr: null, codigo: null };
  const j = await chamar<{ base64?: string; pairingCode?: string; qrcode?: { base64?: string; pairingCode?: string } }>(
    'GET',
    `/instance/connect/${instancia()}`,
  );
  const qr = j?.base64 || j?.qrcode?.base64 || null;
  return { estado: 'connecting', qr: qr && qr.startsWith('data:image/') ? qr : null, codigo: j?.pairingCode || j?.qrcode?.pairingCode || null };
}

export async function desconectarWhatsapp(): Promise<void> {
  await chamar('DELETE', `/instance/logout/${instancia()}`);
}

/** o webhook manda as mensagens novas para a ferramenta, com o segredo num cabeçalho */
async function ligarWebhook(url: string): Promise<void> {
  const segredo = process.env.EVOLUTION_SEGREDO_WEBHOOK;
  if (!segredo || segredo.length < 24) throw new ErroEvolution('Falta EVOLUTION_SEGREDO_WEBHOOK (um texto aleatório longo) na Vercel.', 503);
  await chamar('POST', `/webhook/set/${instancia()}`, {
    webhook: {
      enabled: true,
      url,
      headers: { 'x-vertion-segredo': segredo },
      byEvents: false,
      base64: false,
      events: ['MESSAGES_UPSERT', 'CONNECTION_UPDATE'],
    },
  });
}

export function segredoDoWebhookConfere(recebido: string | null): boolean {
  const certo = process.env.EVOLUTION_SEGREDO_WEBHOOK || '';
  if (!certo || !recebido) return false;
  const a = Buffer.from(certo);
  const b = Buffer.from(recebido);
  return a.length === b.length && timingSafeEqual(a, b);
}

// -------------------------------------------------------------- envio

/**
 * envia um texto: pelo clique da pessoa (api/conversa/[id]/enviar) ou pelo
 * robô de vendas, que só responde a quem respondeu (lib/robo). `digitando`
 * mostra "digitando..." por esse tempo (ms) antes de a mensagem chegar.
 */
export async function enviarTexto(numero: string, texto: string, digitando = 0): Promise<{ id: string | null }> {
  const j = await chamar<{ key?: { id?: string } }>('POST', `/message/sendText/${instancia()}`, {
    number: numero.replace(/\D/g, ''),
    text: texto,
    linkPreview: true,
    ...(digitando > 0 ? { delay: Math.round(digitando) } : {}),
  });
  return { id: j?.key?.id || null };
}

const MINUSCULAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'em', 'para', 'a', 'o', 'com']);

/**
 * O nome do lead do jeito que fica bonito na agenda: corta o que vem depois de
 * " - " ou " | " (o Google Maps junta serviço e cidade no nome) e tira o
 * CAIXA ALTA. "GJ ENGENHARIA DE PERÍCIAS - LAUDOS TÉCNICOS" vira
 * "GJ Engenharia de Perícias".
 */
export function nomeParaAgenda(nome: string): string {
  let n = nome.replace(/\s+/g, ' ').trim();
  n = n.split(/\s+[-–—|•·]\s+/)[0].trim() || n;
  // "Palomina Wine Bar: Vinhos, Adega, Petiscos" → "Palomina Wine Bar"
  n = n.split(/\s*:\s+/)[0].trim() || n;
  // nome longo com lista depois da vírgula: fica o que vem antes ("Casa Tão Longe, Tão Perto" é curto e fica inteiro)
  if (n.length > 32 && n.includes(',')) n = n.split(',')[0].trim() || n;
  const letras = n.replace(/[^A-Za-zÀ-ÿ]/g, '');
  const maiusculas = letras.replace(/[^A-ZÀ-Þ]/g, '').length;
  if (letras.length > 3 && maiusculas / letras.length > 0.7) {
    n = n
      .toLowerCase()
      .split(' ')
      // palavra do meio tipo "de"/"da" fica minúscula; sigla sem vogal ("GJ", "QST") volta a ser maiúscula
      .map((p, i) => (i > 0 && MINUSCULAS.has(p) ? p : p.length <= 4 && /^[b-df-hj-np-tv-z]+$/.test(p) ? p.toUpperCase() : p.charAt(0).toUpperCase() + p.slice(1)))
      .join(' ');
  }
  return n.slice(0, 60).trim();
}

/**
 * Salva o número na agenda do celular conectado, com o nome do lead (rota
 * /chat/saveContact, acrescentada por nós na imagem da Evolution:
 * vertion-whatsapp/baileys-corrigido/patch-salvar-contato.js).
 */
export async function salvarContato(numero: string, nome: string): Promise<void> {
  await chamar('POST', `/chat/saveContact/${instancia()}`, { number: numero.replace(/\D/g, ''), name: nomeParaAgenda(nome) });
}

/**
 * Pergunta ao WhatsApp quais números têm conta (rota /chat/whatsappNumbers).
 * Não manda nada para ninguém. Devolve, para cada número pedido, o número
 * de verdade da conta (o WhatsApp corrige o "9" a mais ou a menos dos
 * celulares antigos) ou null quando não tem WhatsApp.
 *
 * Usado ao cadastrar leads da busca por CNAE, que vêm da Receita com
 * celular de 8 dígitos. Em lotes pequenos: consulta em massa também chama
 * atenção do WhatsApp.
 */
export async function quemTemWhatsapp(numeros: string[]): Promise<Map<string, string | null>> {
  const saida = new Map<string, string | null>();
  const lista = [...new Set(numeros.map((n) => n.replace(/\D/g, '')).filter(Boolean))];
  for (let i = 0; i < lista.length; i += 25) {
    const lote = lista.slice(i, i + 25);
    const r = await chamar<{ exists?: boolean; jid?: string; number?: string }[]>('POST', `/chat/whatsappNumbers/${instancia()}`, { numbers: lote });
    for (const n of lote) saida.set(n, null);
    for (const x of Array.isArray(r) ? r : []) {
      const pedido = String(x.number || '').replace(/\D/g, '');
      const real = String(x.jid || '').split('@')[0].replace(/\D/g, '');
      if (!pedido) continue;
      // o WhatsApp pode devolver o número sem o 9 (conta antiga): acha o pedido correspondente
      const chave = saida.has(pedido) ? pedido : lote.find((n) => n.slice(-8) === pedido.slice(-8)) || pedido;
      saida.set(chave, x.exists && real ? real : null);
    }
    if (i + 25 < lista.length) await new Promise((ok) => setTimeout(ok, 1500 + Math.random() * 1500));
  }
  return saida;
}

export interface PerfilComercial {
  /** o número é WhatsApp Business */
  business: boolean;
  categoria: string | null;
  descricao: string | null;
  email: string | null;
  sites: string[];
  endereco: string | null;
}

/**
 * O perfil comercial do WhatsApp Business de um número (rota
 * /chat/fetchBusinessProfile; não manda nada para ninguém). Quem usa o
 * WhatsApp Business às vezes preenche site, Instagram, e-mail e categoria.
 * Número de WhatsApp comum volta com business = false.
 */
export async function perfilComercial(numero: string): Promise<PerfilComercial> {
  const j = await chamar<{
    isBusiness?: boolean;
    category?: string;
    description?: string;
    email?: string;
    website?: string[] | string;
    address?: string;
  }>('POST', `/chat/fetchBusinessProfile/${instancia()}`, { number: numero.replace(/\D/g, '') });
  const sites = (Array.isArray(j?.website) ? j.website : j?.website ? [j.website] : []).map(String).filter(Boolean);
  return {
    business: Boolean(j?.isBusiness),
    categoria: j?.category || null,
    descricao: j?.description || null,
    email: j?.email || null,
    sites,
    endereco: j?.address || null,
  };
}

/** marca as mensagens do cliente como lidas (os dois tiques azuis), antes de o robô responder */
export async function marcarComoLida(numero: string, ids: string[]): Promise<void> {
  if (!ids.length) return;
  const remoteJid = numero.replace(/\D/g, '') + '@s.whatsapp.net';
  await chamar('POST', `/chat/markMessageAsRead/${instancia()}`, {
    readMessages: ids.slice(-10).map((id) => ({ id, fromMe: false, remoteJid })),
  });
}

// ------------------------------------------------------- mensagens recebidas

export interface MensagemRecebida {
  id: string;
  numero: string;
  deMim: boolean;
  texto: string;
  nome: string | null;
}

/** o que interessa do evento messages.upsert: só conversa individual com texto (ou legenda) */
export function lerMensagemRecebida(evento: unknown): MensagemRecebida | null {
  const e = evento as { event?: string; data?: Record<string, unknown> };
  if (!e || String(e.event || '').toLowerCase().replace(/_/g, '.') !== 'messages.upsert') return null;
  const d = (e.data || {}) as {
    key?: { id?: string; remoteJid?: string; remoteJidAlt?: string; fromMe?: boolean; senderPn?: string };
    pushName?: string;
    message?: Record<string, { text?: string; caption?: string } | string | undefined>;
  };
  const key = d.key || {};
  // o WhatsApp novo às vezes manda um "lid" no lugar do número; aí o número vem em remoteJidAlt/senderPn
  const jid = [key.remoteJid, key.remoteJidAlt, key.senderPn].find((j) => typeof j === 'string' && j.endsWith('@s.whatsapp.net'));
  if (!key.id || !jid) return null;
  const m = d.message || {};
  const texto =
    (typeof m.conversation === 'string' ? m.conversation : '') ||
    (m.extendedTextMessage as { text?: string } | undefined)?.text ||
    (m.imageMessage as { caption?: string } | undefined)?.caption ||
    (m.videoMessage as { caption?: string } | undefined)?.caption ||
    (m.documentMessage as { caption?: string } | undefined)?.caption ||
    (m.audioMessage ? '[áudio]' : '') ||
    (m.imageMessage ? '[imagem]' : '') ||
    (m.videoMessage ? '[vídeo]' : '') ||
    (m.documentMessage ? '[documento]' : '') ||
    (m.stickerMessage ? '[figurinha]' : '');
  if (!texto) return null;
  return {
    id: key.id,
    numero: jid.split('@')[0].replace(/\D/g, ''),
    deMim: Boolean(key.fromMe),
    texto: texto.slice(0, 2000),
    nome: typeof d.pushName === 'string' ? d.pushName.slice(0, 80) : null,
  };
}

/**
 * Formas do mesmo celular brasileiro: com e sem 55, com e sem o 9 depois do
 * DDD (o WhatsApp às vezes entrega o número antigo, sem o 9).
 */
export function variantesDoNumero(numero: string): string[] {
  let d = numero.replace(/\D/g, '');
  if (d.startsWith('55') && d.length >= 12) d = d.slice(2);
  const formas = new Set<string>();
  if (d.length === 11 && d[2] === '9') {
    formas.add(d);
    formas.add(d.slice(0, 2) + d.slice(3));
  } else if (d.length === 10) {
    formas.add(d);
    formas.add(d.slice(0, 2) + '9' + d.slice(2));
  } else if (d) {
    formas.add(d);
  }
  return [...formas].flatMap((x) => [x, '55' + x]);
}
