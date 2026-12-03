import { NextResponse } from 'next/server';
import { exigirSessao, origemConfere, recusarOrigem } from '@/lib/auth';
import { evolutionLigada } from '@/lib/evolution';
import { conferirNumeros } from '@/lib/zap-conferido';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * POST { numeros: string[] } (55 + DDD + número) → quais têm WhatsApp.
 * Só pergunta, não manda nada. O que já foi conferido vem guardado; os
 * novos vão ao WhatsApp (até 50 por vez, 400 por dia).
 */
export async function POST(req: Request) {
  if (!origemConfere(req)) return recusarOrigem();
  const s = await exigirSessao();
  if (s.erro) return s.erro;
  if (!evolutionLigada()) return NextResponse.json({ ok: false, erro: 'O WhatsApp não está ligado.' }, { status: 503 });
  const corpo = (await req.json().catch(() => ({}))) as { numeros?: unknown };
  const numeros = (Array.isArray(corpo.numeros) ? corpo.numeros : []).map((n) => String(n)).slice(0, 200);
  if (!numeros.length) return NextResponse.json({ ok: false, erro: 'Nenhum número para conferir.' }, { status: 400 });
  try {
    const r = await conferirNumeros(numeros);
    return NextResponse.json({ ok: true, conferidos: Object.fromEntries(r.resultado), faltaram: r.faltaram, restamHoje: r.restamHoje });
  } catch (e) {
    console.error('[cnae/conferir]', e);
    return NextResponse.json({ ok: false, erro: 'O WhatsApp não respondeu agora. Tente de novo em instantes.' }, { status: 502 });
  }
}
