import { NextResponse } from 'next/server';
import { buscarLead } from '@/lib/db';
import { exigirSessao, origemConfere, recusarOrigem } from '@/lib/auth';
import { estourou } from '@/lib/limite';
import type { Receita } from '@/lib/maps-do-cnpj';
import { acharNoMapsPeloNavegador, ErroMaps, juntarDoMaps } from '@/lib/maps-navegador';
import type { ComercioGoogle } from '@/lib/google-places';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

type Ctx = { params: Promise<{ id: string }> };

/**
 * "Achar no Google Maps" da ficha de um lead da Receita (lib/maps-navegador):
 * - acao "procurar": pesquisa no Maps pelo Chrome do PC (não usa a API do
 *   Google) e devolve as fichas lidas com o que bateu com a Receita;
 * - acao "juntar": o Lucas confirmou que é a empresa; os dados do Google
 *   entram no lead.
 */

function receitaDe(v: unknown): Receita | null {
  try {
    const r = typeof v === 'string' ? JSON.parse(v) : v;
    return r && typeof r === 'object' && (r as Receita).cnpj ? (r as Receita) : null;
  } catch {
    return null;
  }
}

const texto = (v: unknown, max: number) => {
  const s = typeof v === 'string' ? v.trim() : '';
  return s ? s.slice(0, max) : null;
};
const numero = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const link = (v: unknown) => {
  const s = texto(v, 900);
  return s && /^https:\/\/(www\.)?google\.[a-z.]+\/maps\//i.test(s) ? s : null;
};
const site = (v: unknown) => {
  const s = texto(v, 500);
  return s && /^https?:\/\//i.test(s) ? s : null;
};

/** o comércio que voltou da tela, só com campos do tamanho e formato esperados */
function comercioDe(v: unknown): ComercioGoogle | null {
  if (!v || typeof v !== 'object') return null;
  const c = v as Record<string, unknown>;
  const nome = texto(c.nome, 250);
  if (!nome) return null;
  const nota = numero(c.nota);
  return {
    id: texto(c.id, 300) || '',
    nome,
    endereco: texto(c.endereco, 300),
    telefone: texto(c.telefone, 40),
    site: site(c.site),
    nota: nota !== null && nota >= 0 && nota <= 5 ? nota : null,
    avaliacoes: numero(c.avaliacoes),
    mapsUrl: link(c.mapsUrl),
    lat: numero(c.lat),
    lng: numero(c.lng),
    tipo: texto(c.tipo, 120),
    fotos: 0,
    horario: texto(c.horario, 200),
  };
}

export async function POST(req: Request, ctx: Ctx) {
  if (!origemConfere(req)) return recusarOrigem();
  const s = await exigirSessao();
  if (s.erro) return s.erro;
  const { id: cru } = await ctx.params;
  const id = decodeURIComponent(cru).slice(0, 300);
  const corpo = (await req.json().catch(() => ({}))) as { acao?: string; comercio?: unknown };

  const lead = await buscarLead(s.sessao.contaId, id);
  if (!lead) return NextResponse.json({ ok: false, erro: 'Lead não encontrado.' }, { status: 404 });
  const receita = receitaDe(lead.cnpj);
  if (!receita) return NextResponse.json({ ok: false, erro: 'Este lead não tem os dados da Receita para pesquisar.' }, { status: 400 });

  if (corpo.acao === 'procurar') {
    // uma pessoa clicando: 20 pesquisas a cada 10 minutos é folga de sobra e segura o Google longe
    if (await estourou('maps-navegador:' + s.sessao.userId, 20, 600)) {
      return NextResponse.json({ ok: false, erro: 'Muitas pesquisas seguidas. Espere alguns minutos.' }, { status: 429 });
    }
    try {
      const r = await acharNoMapsPeloNavegador(receita, lead.phone);
      return NextResponse.json({ ok: true, ...r });
    } catch (e) {
      const msg = e instanceof ErroMaps ? e.message : 'A pesquisa no Google Maps falhou. Tente de novo.';
      return NextResponse.json({ ok: false, erro: msg }, { status: 502 });
    }
  }

  if (corpo.acao === 'juntar') {
    const c = comercioDe(corpo.comercio);
    if (!c) return NextResponse.json({ ok: false, erro: 'Os dados do Google vieram incompletos.' }, { status: 400 });
    const r = await juntarDoMaps(s.sessao.contaId, lead, receita, c, s.sessao.nome);
    if (!r) return NextResponse.json({ ok: false, erro: 'Não consegui salvar.' }, { status: 500 });
    return NextResponse.json({ ok: true, ...r });
  }

  return NextResponse.json({ ok: false, erro: 'Ação desconhecida.' }, { status: 400 });
}
