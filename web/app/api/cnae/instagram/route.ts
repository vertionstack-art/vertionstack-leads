import { NextResponse } from 'next/server';
import { exigirSessao, origemConfere, recusarOrigem } from '@/lib/auth';
import { BaseIndisponivel, empresasPorCnpj } from '@/lib/cnae-base';
import { procurarInstagrams } from '@/lib/instagram-receita';
import { lerConferidos } from '@/lib/zap-conferido';
import { db } from '@/lib/sql';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * POST { cnpjs: string[] (até 25) } → o Instagram de cada empresa, quando
 * achou (pelo site ou pelo WhatsApp Business), e se o número é Business.
 * Quem já é lead e estava sem Instagram ganha o que foi achado. Não achar
 * não muda nada no lead.
 */
export async function POST(req: Request) {
  if (!origemConfere(req)) return recusarOrigem();
  const s = await exigirSessao();
  if (s.erro) return s.erro;
  const corpo = (await req.json().catch(() => ({}))) as { cnpjs?: unknown };
  const cnpjs = [...new Set((Array.isArray(corpo.cnpjs) ? corpo.cnpjs : []).map((c) => String(c).replace(/\D/g, '')).filter((c) => c.length === 14))].slice(0, 25);
  if (!cnpjs.length) return NextResponse.json({ ok: false, erro: 'Nenhuma empresa para procurar.' }, { status: 400 });
  try {
    const empresas = await empresasPorCnpj(cnpjs);
    const conferidos = await lerConferidos(empresas.map((e) => e.whatsapp).filter(Boolean) as string[]);
    const zap = new Map([...conferidos].map(([n, c]) => [n, c.tem]));
    const { achados, faltaram } = await procurarInstagrams(empresas, zap);
    // lead que já existe e está sem Instagram ganha o achado
    for (const [cnpj, a] of achados) {
      if (!a.instagram) continue;
      await db()`update leads set instagram = ${a.instagram}, updated_at = now()
                 where conta_id = ${s.sessao.contaId} and (id = ${'cnpj:' + cnpj} or cnpj->>'cnpj' = ${cnpj}) and instagram is null`;
    }
    return NextResponse.json({ ok: true, achados: Object.fromEntries(achados), faltaram });
  } catch (e) {
    if (e instanceof BaseIndisponivel) return NextResponse.json({ ok: false, erro: e.message }, { status: 503 });
    console.error('[cnae/instagram]', e);
    return NextResponse.json({ ok: false, erro: 'A procura falhou. Tente de novo.' }, { status: 500 });
  }
}
