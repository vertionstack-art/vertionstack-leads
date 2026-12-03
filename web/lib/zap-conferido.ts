/**
 * "Esse número tem WhatsApp?", com a resposta guardada (tabela zap_conferidos,
 * migração 0038). Usado pela busca por CNAE: o celular da Receita vem com 8
 * dígitos e pode nem ter WhatsApp.
 *
 * Cada número é perguntado ao WhatsApp uma vez só, e no máximo 400 números
 * novos por dia: pergunta em massa também chama atenção do WhatsApp (o Lucas
 * já tomou bloqueio de 24 h por disparo).
 */

import { quemTemWhatsapp } from './evolution';
import { db } from './sql';

export const LIMITE_POR_DIA = 400;
const POR_VEZ = 50;

export type Conferido = { tem: boolean; real: string | null };

export async function lerConferidos(numeros: string[]): Promise<Map<string, Conferido>> {
  const lista = [...new Set(numeros.map((n) => n.replace(/\D/g, '')).filter(Boolean))];
  if (!lista.length) return new Map();
  const r = await db()`select numero, tem, real from zap_conferidos where numero = any(${lista})`;
  return new Map(r.map((x) => [x.numero as string, { tem: Boolean(x.tem), real: (x.real as string) || null }]));
}

export async function conferidosHoje(): Promise<number> {
  const [r] = await db()`select count(*)::int as n from zap_conferidos where conferido_em > now() - interval '24 hours'`;
  return Number(r?.n || 0);
}

/**
 * Confere os números: o que já foi perguntado vem da tabela; o resto vai ao
 * WhatsApp (até 50 por vez e dentro do limite do dia). Devolve o mapa com o
 * que se sabe e quantos ficaram sem conferir por causa do limite.
 */
export async function conferirNumeros(numeros: string[]): Promise<{ resultado: Map<string, Conferido>; faltaram: number; restamHoje: number }> {
  const lista = [...new Set(numeros.map((n) => n.replace(/\D/g, '')).filter((n) => n.length >= 12))];
  const resultado = await lerConferidos(lista);
  const novos = lista.filter((n) => !resultado.has(n));
  const restam = Math.max(0, LIMITE_POR_DIA - (await conferidosHoje()));
  const agora = novos.slice(0, Math.min(POR_VEZ, restam));
  if (agora.length) {
    const r = await quemTemWhatsapp(agora);
    for (const n of agora) {
      const real = r.get(n) ?? null;
      const c: Conferido = { tem: Boolean(real), real };
      resultado.set(n, c);
      await db()`
        insert into zap_conferidos (numero, tem, real) values (${n}, ${c.tem}, ${c.real})
        on conflict (numero) do update set tem = excluded.tem, real = excluded.real, conferido_em = now()`;
    }
  }
  return { resultado, faltaram: novos.length - agora.length, restamHoje: Math.max(0, restam - agora.length) };
}
