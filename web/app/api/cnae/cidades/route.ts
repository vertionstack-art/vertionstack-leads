import { NextResponse } from 'next/server';
import { exigirSessao } from '@/lib/auth';
import { BaseIndisponivel, cidadesDaUf } from '@/lib/cnae-base';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET ?uf=RJ → as cidades da UF que têm empresa ativa com contato */
export async function GET(req: Request) {
  const s = await exigirSessao();
  if (s.erro) return s.erro;
  const uf = (new URL(req.url).searchParams.get('uf') || '').toUpperCase();
  try {
    return NextResponse.json({ ok: true, cidades: await cidadesDaUf(uf) });
  } catch (e) {
    if (e instanceof BaseIndisponivel) return NextResponse.json({ ok: false, erro: e.message }, { status: 503 });
    console.error('[cnae/cidades]', e);
    return NextResponse.json({ ok: false, erro: 'Falha ao listar as cidades.' }, { status: 500 });
  }
}
