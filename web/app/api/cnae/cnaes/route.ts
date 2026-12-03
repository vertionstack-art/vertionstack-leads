import { NextResponse } from 'next/server';
import { exigirSessao } from '@/lib/auth';
import { BaseIndisponivel, infoDaBase, procurarCnae } from '@/lib/cnae-base';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET ?q=clinica → CNAEs que combinam, com quantas empresas ativas cada um tem */
export async function GET(req: Request) {
  const s = await exigirSessao();
  if (s.erro) return s.erro;
  const q = new URL(req.url).searchParams.get('q') || '';
  try {
    if (!q.trim()) return NextResponse.json({ ok: true, cnaes: [], base: await infoDaBase() });
    return NextResponse.json({ ok: true, cnaes: await procurarCnae(q.slice(0, 80)) });
  } catch (e) {
    if (e instanceof BaseIndisponivel) return NextResponse.json({ ok: false, erro: e.message }, { status: 503 });
    console.error('[cnae/cnaes]', e);
    return NextResponse.json({ ok: false, erro: 'Falha ao procurar o CNAE.' }, { status: 500 });
  }
}
