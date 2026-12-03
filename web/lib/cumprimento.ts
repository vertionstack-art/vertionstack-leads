/**
 * O "oi" da primeira mensagem. O WhatsApp derruba por 24 horas o número que
 * manda o mesmo texto para muita gente que não tem o contato salvo (aconteceu
 * em 27/11: 45 de 48 primeiras mensagens começavam com "Opa, tudo bem? Boa
 * noite!"). Por isso o cumprimento sai de um banco com centenas de
 * combinações, e nunca repete um que a conta usou nas últimas conversas.
 *
 * Roda só no servidor (lê o banco).
 */

import { db } from './sql';
import { saudacao } from './roteiro';

const ABRE = ['Oi', 'Oie', 'Olá', 'Opa', 'Eae', 'Oii', 'Fala', 'Ei', 'E aí', 'Opa opa'];
/*
 * "tudo bem?" era o esqueleto de quase toda abertura (04/12/2026). Agora ele
 * é 1 pergunta entre 14, e metade dos formatos nem tem pergunta: só o
 * cumprimento, ou cumprimento + um pedido de licença. Medido: em 1000
 * sorteios, "tudo bem" aparece em menos de 10%.
 */
const PERGUNTA = [
  'tudo bem?',
  'tudo certo?',
  'beleza?',
  'tudo tranquilo?',
  'como vai?',
  'tudo bom?',
  'tudo joia?',
  'tudo certo por aí?',
  'como vão as coisas?',
  'tudo em ordem?',
  'como está?',
  'como anda o movimento?',
  'como está a semana?',
  'como estão as coisas por aí?',
];
/** um complemento curto depois do cumprimento, sem dizer ainda quem é nem o que vende */
const CONTEXTO = [
  'Uma pergunta rápida',
  'Posso te fazer uma pergunta?',
  'Tem um minutinho?',
  'Rapidinho aqui',
  'Queria falar com vocês',
  'Te chamo rapidinho',
  'Posso tomar um minuto seu?',
];
const VOCATIVO = ['pessoal', 'gente'];

const sorteio = <T,>(l: T[]) => l[Math.floor(Math.random() * l.length)];
const maiuscula = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Um cumprimento qualquer, com ou sem o bom dia/boa tarde/boa noite, em
 * formatos diferentes: só o cumprimento, cumprimento + pergunta, ou
 * cumprimento + um pedido de licença.
 */
export function montar(): string {
  const a = sorteio(ABRE);
  const p = sorteio(PERGUNTA);
  const c = sorteio(CONTEXTO);
  const h = saudacao();
  switch (Math.floor(Math.random() * 13)) {
    case 7:
      return `${a}, ${h.toLowerCase()}!`; // Oi, boa tarde!
    case 8:
      return `${h}!`; // Boa tarde!
    case 9:
      return `${h}, ${sorteio(VOCATIVO)}!`; // Boa tarde, pessoal!
    case 10:
      return `${a}, ${h.toLowerCase()}! ${c}`; // Olá, boa tarde! Uma pergunta rápida
    case 11:
      return `${h}! ${c}`; // Boa tarde! Tem um minutinho?
    case 12:
      return `${a}! ${c}`; // Opa! Posso te fazer uma pergunta?
    case 0:
      return `${a}, ${p} ${h}!`; // Opa, tudo bem? Boa noite!
    case 1:
      return `${h}! ${maiuscula(p)}`; // Boa noite! Tudo bem?
    case 2:
      return `${h}, ${p}`; // Boa noite, tudo bem?
    case 3:
      return `${a}! ${h}, ${p}`; // Oi! Boa noite, tudo bem?
    case 4:
      return `${a}, ${h.toLowerCase()}! ${maiuscula(p)}`; // Olá, boa noite! Tudo bem?
    case 5:
      return `${a}, ${p}`; // Oie, tudo certo?
    default:
      return `${a}! ${maiuscula(p)}`; // Eae! Beleza?
  }
}

/** o "esqueleto" do cumprimento, sem hora e sem pontuação: "opa tudo bem" */
export function chaveDoCumprimento(t: string): string {
  return t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\b(bom dia|boa tarde|boa noite)\b/g, ' ')
    .replace(/[^a-z ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** o bloco parece só um cumprimento (e não a apresentação ou a abordagem)? */
export function ehCumprimento(t: string): boolean {
  const s = t.trim();
  if (!s || s.length > 70 || s.includes('\n')) return false;
  // \b não entende acento ("olá," falharia), por isso o (?![a-zà-ú])
  if (/(^|[^a-zà-ú])(aqui é|sou o|sou a|me chamo|meu nome|site|vertion)(?![a-zà-ú])/i.test(s)) return false;
  return /^(oi+e?|olá|ola|opa|eae|e a[ií]|eai|fala|ei|bom dia|boa tarde|boa noite|tudo)(?![a-zà-ú])/i.test(s);
}

/** os cumprimentos que esta conta usou nas últimas primeiras mensagens (o 1º balão de cada conversa) */
export async function cumprimentosRecentes(conta: string, quantos = 25): Promise<string[]> {
  const linhas = await db()`
    select texto from (
      select distinct on (lead_id) lead_id, autor, texto, criado_em
      from conversa_mensagens where conta_id = ${conta}
      order by lead_id, criado_em, id
    ) p
    where p.autor = 'eu'
    order by p.criado_em desc
    limit ${quantos}
  `;
  return linhas.map((r) => String(r.texto || ''));
}

/** um cumprimento novo, que não repete o esqueleto de nenhum dos usados */
export function cumprimentoNovo(usados: string[]): string {
  const proibidas = new Set(usados.map(chaveDoCumprimento));
  for (let i = 0; i < 60; i++) {
    const c = montar();
    if (!proibidas.has(chaveDoCumprimento(c))) return c;
  }
  return montar();
}

/** troca o bom dia/boa tarde/boa noite que estiver no texto pelo da hora de agora */
export function acertarHora(t: string): string {
  const h = saudacao();
  return t.replace(/\b(bom dia|boa tarde|boa noite)(?![a-zà-ú])/gi, (m) => (m[0] === m[0].toUpperCase() ? h : h.toLowerCase()));
}

/**
 * Se o 1º balão da mensagem é só um cumprimento, troca por um que esta conta
 * ainda não usou recentemente. O resto do texto fica como está.
 */
export function trocarCumprimento(texto: string, usados: string[], sempre = false): string {
  const blocos = texto.replace(/\r\n/g, '\n').split(/(\n[ \t]*\n+)/);
  if (!ehCumprimento(blocos[0] || '')) return acertarHora(texto);
  // `usados` pode trazer mensagens inteiras: o que conta é o 1º balão de cada uma
  const primeiros = usados.map((u) => u.replace(/\r\n/g, '\n').split(/\n[ \t]*\n+/)[0] || '');
  const proibidas = new Set(primeiros.map(chaveDoCumprimento));
  blocos[0] = sempre || proibidas.has(chaveDoCumprimento(blocos[0])) ? cumprimentoNovo(primeiros) : acertarHora(blocos[0]);
  return blocos.join('');
}
