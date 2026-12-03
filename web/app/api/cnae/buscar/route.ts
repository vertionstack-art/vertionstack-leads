import { NextResponse } from 'next/server';
import { exigirSessao, origemConfere, recusarOrigem } from '@/lib/auth';
import { BaseIndisponivel, buscarEmpresas, type FiltrosCnae } from '@/lib/cnae-base';
import { lerConferidos } from '@/lib/zap-conferido';
import { lerInstagrams } from '@/lib/instagram-receita';
import { db } from '@/lib/sql';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST { filtros, esconderLeads? } → empresas da base da Receita, da mais
 * provável de atender o dono para a menos.
 *
 * - esconderLeads: tira da busca quem já é lead da conta (pelo CNPJ);
 * - cada empresa vem com `zap`: true/false quando o WhatsApp já foi
 *   conferido (tabela zap_conferidos), null quando ainda não;
 * - quem já é lead pelo mesmo WhatsApp (ex.: veio do Google) vem marcado.
 */
export async function POST(req: Request) {
  if (!origemConfere(req)) return recusarOrigem();
  const s = await exigirSessao();
  if (s.erro) return s.erro;
  const corpo = (await req.json().catch(() => ({}))) as { filtros?: FiltrosCnae; esconderLeads?: boolean };
  const f = corpo.filtros;
  if (!f || !Array.isArray(f.cnaes) || !f.cnaes.length) return NextResponse.json({ ok: false, erro: 'Escolha pelo menos um ramo (CNAE).' }, { status: 400 });
  const contaId = s.sessao.contaId;
  try {
    const t = Date.now();
    let esconder: string[] = [];
    if (corpo.esconderLeads !== false) {
      const l = await db()`
        select coalesce(cnpj->>'cnpj', substr(id, 6)) as c from leads
         where conta_id = ${contaId} and (id like 'cnpj:%' or cnpj->>'cnpj' is not null)`;
      esconder = l.map((x) => String(x.c || '').replace(/\D/g, '')).filter((c) => c.length === 14);
    }
    const r = await buscarEmpresas({ ...f, esconder });
    const cnpjs = r.empresas.map((e) => e.cnpj);
    const zaps = r.empresas.map((e) => e.whatsapp).filter(Boolean) as string[];
    const ja = cnpjs.length
      ? await db()`
          select id, cnpj->>'cnpj' as cnpj, whatsapp from leads
           where conta_id = ${contaId}
             and (id = any(${cnpjs.map((c) => 'cnpj:' + c)}) or cnpj->>'cnpj' = any(${cnpjs}) or whatsapp = any(${zaps.length ? zaps : ['-']}))`
      : [];
    const jaCnpj = new Set<string>();
    for (const l of ja) {
      if (typeof l.id === 'string' && l.id.startsWith('cnpj:')) jaCnpj.add(l.id.slice(5));
      if (l.cnpj) jaCnpj.add(String(l.cnpj));
    }
    const jaZap = new Set(ja.map((l) => l.whatsapp).filter(Boolean));
    const conferidos = await lerConferidos(zaps);
    const instagrams = await lerInstagrams(cnpjs);
    return NextResponse.json({
      ok: true,
      total: r.total,
      comCelular: r.comCelular,
      escondidos: esconder.length,
      ms: Date.now() - t,
      empresas: r.empresas.map((e) => ({
        ...e,
        jaLead: jaCnpj.has(e.cnpj) || (e.whatsapp ? jaZap.has(e.whatsapp) : false),
        zap: e.whatsapp && conferidos.has(e.whatsapp) ? conferidos.get(e.whatsapp)!.tem : null,
        // null = ainda não procurado; { instagram: null } = procurado e não achado
        ig: instagrams.get(e.cnpj) ?? null,
      })),
    });
  } catch (e) {
    if (e instanceof BaseIndisponivel) return NextResponse.json({ ok: false, erro: e.message }, { status: 503 });
    console.error('[cnae/buscar]', e);
    return NextResponse.json({ ok: false, erro: 'A busca falhou. Tente de novo.' }, { status: 500 });
  }
}
