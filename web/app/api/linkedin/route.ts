import { NextResponse } from 'next/server';
import { exigirSessao, origemConfere, recusarOrigem } from '@/lib/auth';
import { estourou } from '@/lib/limite';
import { db } from '@/lib/sql';
import { buscarLead, idsNovos, normalizarLead, salvarLeads } from '@/lib/db';
import { registrarEvento } from '@/lib/eventos';
import {
  ErroLinkedin,
  PASSOS_VALIDOS,
  adicionarContato,
  andar,
  escrever,
  normalizarPerfil,
  trazerDecisores,
  type Escrita,
  type Passo,
} from '@/lib/linkedin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Tudo da prospecção pelo LinkedIn (lib/linkedin) passa por aqui:
 * { acao: 'trazer', categorias?, cnpjs? }       decisores dos leads com sócio
 * { acao: 'novo', leadId?, empresa?, cidade?, nome, cargo?, perfil? }
 * { acao: 'escrever', id, tipo }                 convite, mensagem ou follow-up
 * { acao: 'andar', id, passo, texto?, perfil? }  você marcou o que fez no LinkedIn
 * Nada aqui fala com o LinkedIn: só organiza o que você faz lá.
 */
export async function POST(req: Request) {
  if (!origemConfere(req)) return recusarOrigem();
  const s = await exigirSessao();
  if (s.erro) return s.erro;
  const { contaId, nome: quem } = s.sessao;
  if (await estourou('linkedin:' + contaId, 120, 60)) {
    return NextResponse.json({ ok: false, erro: 'Muitas ações seguidas. Espere um minuto.' }, { status: 429 });
  }
  const c = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const texto = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
  const lista = (v: unknown) => (Array.isArray(v) ? v.map((x) => String(x)).filter(Boolean) : []);

  try {
    switch (c.acao) {
      case 'trazer': {
        const r = await trazerDecisores(contaId, { categorias: lista(c.categorias), cnpjs: lista(c.cnpjs) });
        return NextResponse.json({ ok: true, ...r });
      }

      case 'novo': {
        const nome = texto(c.nome, 120);
        if (!nome) return NextResponse.json({ ok: false, erro: 'Escreva o nome da pessoa.' }, { status: 400 });
        const perfilBruto = texto(c.perfil, 500);
        const perfil = perfilBruto ? normalizarPerfil(perfilBruto) : null;
        if (perfilBruto && !perfil) return NextResponse.json({ ok: false, erro: 'Cole o endereço do perfil pessoal (linkedin.com/in/...).' }, { status: 400 });
        let leadId = texto(c.leadId, 300);
        if (leadId && !(await buscarLead(contaId, leadId))) return NextResponse.json({ ok: false, erro: 'Empresa não encontrada.' }, { status: 404 });
        if (!leadId) {
          // empresa que você achou direto no LinkedIn: vira lead com origem "linkedin"
          const empresa = texto(c.empresa, 250);
          if (!empresa) return NextResponse.json({ ok: false, erro: 'Escreva o nome da empresa.' }, { status: 400 });
          const cidade = texto(c.cidade, 120);
          const lead = normalizarLead(
            { placeKey: `linkedin:${empresa.toLowerCase()}|${(cidade || '').toLowerCase()}`, name: empresa, city: cidade, category: texto(c.categoria, 120), searchTerm: 'linkedin' },
            quem,
            'linkedin',
          );
          if (!lead) return NextResponse.json({ ok: false, erro: 'Não consegui ler a empresa.' }, { status: 400 });
          if ((await idsNovos(contaId, [lead.id])).length) {
            await salvarLeads(contaId, [lead]);
            await registrarEvento(contaId, lead.id, 'nota', 'Cadastrado pelo LinkedIn', quem);
          }
          leadId = lead.id;
        }
        const id = await adicionarContato(contaId, { leadId, nome, cargo: texto(c.cargo, 120), perfil });
        return NextResponse.json({ ok: true, id });
      }

      case 'escrever': {
        const tipo = String(c.tipo) as Escrita;
        if (!['convite', 'mensagem', 'followup'].includes(tipo)) return NextResponse.json({ ok: false, erro: 'Tipo inválido.' }, { status: 400 });
        if (await estourou('linkedin-ia:' + contaId, 30, 60)) {
          return NextResponse.json({ ok: false, erro: 'Muitos textos seguidos. Espere um minuto.' }, { status: 429 });
        }
        const r = await escrever(contaId, Number(c.id), tipo);
        return NextResponse.json({ ok: true, ...r });
      }

      case 'andar': {
        const passo = String(c.passo) as Passo;
        if (!PASSOS_VALIDOS.includes(passo)) return NextResponse.json({ ok: false, erro: 'Passo inválido.' }, { status: 400 });
        await andar(contaId, Number(c.id), passo, { texto: texto(c.texto, 3000), perfil: texto(c.perfil, 500), quem });
        return NextResponse.json({ ok: true });
      }

      default:
        return NextResponse.json({ ok: false, erro: 'Ação desconhecida.' }, { status: 400 });
    }
  } catch (e) {
    if (e instanceof ErroLinkedin) return NextResponse.json({ ok: false, erro: e.message }, { status: e.status });
    // perfil repetido (índice único) e afins
    if (e instanceof Error && /linkedin_contatos_perfil/.test(e.message)) {
      return NextResponse.json({ ok: false, erro: 'Esse perfil já está em outro contato.' }, { status: 409 });
    }
    console.error('[linkedin]', e);
    return NextResponse.json({ ok: false, erro: 'Não deu certo agora. Tente de novo.' }, { status: 500 });
  }
}

/** lista de empresas para "Adicionar decisor": busca pelo nome */
export async function GET(req: Request) {
  const s = await exigirSessao();
  if (s.erro) return s.erro;
  const q = (new URL(req.url).searchParams.get('q') || '').trim().slice(0, 80);
  if (q.length < 2) return NextResponse.json({ ok: true, empresas: [] });
  const r = await db()`
    select id, name, city, category from leads
    where conta_id = ${s.sessao.contaId} and not so_proposta and name ilike ${'%' + q.replace(/[%_]/g, '') + '%'}
    order by updated_at desc limit 12`;
  return NextResponse.json({ ok: true, empresas: r.map((x) => ({ id: String(x.id), nome: String(x.name), cidade: x.city, categoria: x.category })) });
}
