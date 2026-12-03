import { NextResponse } from 'next/server';
import { atualizarLead, normalizarLead, salvarLeads } from '@/lib/db';
import { exigirSessao, origemConfere, recusarOrigem } from '@/lib/auth';
import { estourou } from '@/lib/limite';
import { consultarCnpj, formatarCnpj, limparCnpj } from '@/lib/cnpj';
import { numeroWhatsapp, tipoDoTelefone } from '@/lib/telefone';
import { nomeParaAgenda } from '@/lib/evolution';
import { db } from '@/lib/sql';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Cadastra um lead a partir de um CNPJ (pedido do Lucas, 02/12/2026: ele
 * manda listas de CNPJ e a ferramenta cria os leads com o contato que a
 * Receita tem). Um CNPJ por chamada: a tela /importar vai mandando um de
 * cada vez, com intervalo, porque a BrasilAPI pede uso "de pessoa real".
 *
 * { cnpj } → { ok, resultado: 'novo' | 'atualizado' | 'repetido' | 'baixada' | 'sem_contato', lead? }
 */
export async function POST(req: Request) {
  if (!origemConfere(req)) return recusarOrigem();
  const s = await exigirSessao();
  if (s.erro) return s.erro;
  const { contaId, nome: quem } = s.sessao;
  if (await estourou('cnpj-lote:' + contaId, 40, 60)) {
    return NextResponse.json({ ok: false, erro: 'Consultas demais em pouco tempo. Espere um minuto.' }, { status: 429 });
  }
  const corpo = (await req.json().catch(() => ({}))) as { cnpj?: string };
  const c = limparCnpj(corpo.cnpj || '');

  // o mesmo CNPJ já está na conta: não consulta de novo
  const [ja] = await db()`select id, name from leads where conta_id = ${contaId} and (id = ${'cnpj:' + c} or cnpj->>'cnpj' = ${c}) limit 1`;
  if (ja) return NextResponse.json({ ok: true, resultado: 'repetido', lead: { id: ja.id, nome: ja.name } });

  const r = await consultarCnpj(c);
  if (!r.ok) return NextResponse.json({ ok: false, erro: r.erro }, { status: 422 });
  const d = r.dados;

  const nomeLead = nomeParaAgenda(d.nomeFantasia || d.razaoSocial || formatarCnpj(c));
  const telefones = d.telefones || [];
  // celular primeiro: é o que vira WhatsApp
  const celular = telefones.find((t) => tipoDoTelefone(t) === 'celular') || null;
  const telefone = celular || telefones[0] || null;
  const resumo = {
    cnpj: formatarCnpj(c),
    nome: nomeLead,
    razaoSocial: d.razaoSocial,
    situacao: d.situacao,
    telefone,
    whatsapp: celular ? numeroWhatsapp(celular) : null,
    email: d.email || null,
    cidade: d.municipio ? `${d.municipio}${d.uf ? `, ${d.uf}` : ''}` : null,
    atividade: d.atividade,
    socio: d.socios?.[0]?.nome || null,
  };

  // empresa baixada, suspensa ou inapta não compra nada: nem entra
  if (d.irregular) return NextResponse.json({ ok: true, resultado: 'baixada', lead: resumo });

  // o mesmo celular já é de um lead da conta (ex.: veio do Google): só junta os dados da Receita
  if (resumo.whatsapp) {
    const [mesmo] = await db()`select id, name from leads where conta_id = ${contaId} and whatsapp = ${resumo.whatsapp} limit 1`;
    if (mesmo) {
      await atualizarLead(contaId, mesmo.id as string, { cnpj: d }, quem);
      return NextResponse.json({ ok: true, resultado: 'atualizado', lead: { ...resumo, id: mesmo.id, nome: mesmo.name } });
    }
  }

  const lead = normalizarLead(
    {
      name: nomeLead,
      placeKey: 'cnpj:' + c,
      category: d.atividade,
      searchTerm: 'cnpj',
      city: resumo.cidade,
      phone: telefone,
      address: d.endereco,
      email: d.email,
      notes: [
        `Importado por CNPJ (${formatarCnpj(c)}).`,
        d.razaoSocial && d.razaoSocial !== nomeLead ? `Razão social: ${d.razaoSocial}.` : null,
        d.socios?.length ? `Sócios: ${d.socios.map((x) => x.nome).join(', ')}.` : null,
        telefones.length > 1 ? `Outros telefones: ${telefones.filter((t) => t !== telefone).join(', ')}.` : null,
      ]
        .filter(Boolean)
        .join(' '),
    },
    quem,
    'cnpj',
  );
  if (!lead) return NextResponse.json({ ok: false, erro: 'A Receita não devolveu nome para este CNPJ.' }, { status: 422 });

  try {
    const g = await salvarLeads(contaId, [lead]);
    await atualizarLead(contaId, lead.id, { cnpj: d }, quem);
    return NextResponse.json({
      ok: true,
      resultado: !telefone ? 'sem_contato' : g.novos ? 'novo' : 'atualizado',
      lead: { ...resumo, id: lead.id },
    });
  } catch (e) {
    console.error('[leads/cnpj]', e);
    return NextResponse.json({ ok: false, erro: 'Falha ao gravar. Tente de novo.' }, { status: 500 });
  }
}
