import { NextResponse } from 'next/server';
import { exigirSessao, origemConfere, recusarOrigem } from '@/lib/auth';
import { atualizando, iniciarAtualizacao, mesMaisNovoNaReceita, ultimoLog } from '@/lib/cnae-atualizacao';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET → andamento da atualização da base da Receita (não abre o banco) */
export async function GET() {
  const s = await exigirSessao();
  if (s.erro) return s.erro;
  return NextResponse.json({ ok: true, rodando: atualizando(), mesNaReceita: await mesMaisNovoNaReceita(), log: ultimoLog() });
}

/** POST → dispara o C:\cnpj-leads\atualizar-mes.ps1 em segundo plano */
export async function POST(req: Request) {
  if (!origemConfere(req)) return recusarOrigem();
  const s = await exigirSessao();
  if (s.erro) return s.erro;
  const r = iniciarAtualizacao();
  if (!r.ok) return NextResponse.json(r, { status: 409 });
  return NextResponse.json({ ok: true });
}
