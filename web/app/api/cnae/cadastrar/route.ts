import { NextResponse } from 'next/server';
import { atualizarLead, normalizarLead, salvarLeads } from '@/lib/db';
import { exigirSessao, origemConfere, recusarOrigem } from '@/lib/auth';
import { estourou } from '@/lib/limite';
import { BaseIndisponivel, empresasPorCnpj, type EmpresaCnae } from '@/lib/cnae-base';
import { anosDesde, classificar, formatarCnpj, type DadosCnpj } from '@/lib/cnpj';
import { evolutionLigada, nomeParaAgenda, variantesDoNumero } from '@/lib/evolution';
import { conferirNumeros, lerConferidos } from '@/lib/zap-conferido';
import { lerInstagrams } from '@/lib/instagram-receita';
import { numeroWhatsapp } from '@/lib/telefone';
import { db } from '@/lib/sql';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * Cadastra como lead as empresas escolhidas na busca por CNAE (02/12/2026).
 *
 * { cnpjs: string[] (até 50), conferirWhatsapp?: boolean }
 *
 * O servidor relê cada empresa da base (não confia no que a tela mandou).
 * Com conferirWhatsapp, pergunta ao WhatsApp quais celulares têm conta
 * antes de gravar: a Receita guarda muito celular com 8 dígitos, e só o
 * WhatsApp sabe se é com ou sem o 9. Celular sem WhatsApp entra como lead,
 * mas fora da Fila de abordagem.
 */

type Resultado = 'novo' | 'repetido' | 'sem_whatsapp' | 'sem_telefone' | 'nao_achado' | 'ignorado';

/** "RIO DE JANEIRO" → "Rio de Janeiro" */
function titulo(t: string | null): string | null {
  if (!t) return null;
  return t
    .toLowerCase()
    .split(' ')
    .map((p, i) => (i > 0 && ['de', 'da', 'do', 'das', 'dos', 'e'].includes(p) ? p : p.charAt(0).toUpperCase() + p.slice(1)))
    .join(' ');
}

function dataBr(iso: string | null): string | null {
  if (!iso) return null;
  const [a, m, d] = iso.slice(0, 10).split('-');
  return d && m && a ? `${d}/${m}/${a}` : null;
}

function paraDadosCnpj(e: EmpresaCnae): DadosCnpj {
  const porteTexto = e.porte === 'Microempresa' ? 'MICRO EMPRESA' : e.porte === 'Pequeno porte' ? 'EMPRESA DE PEQUENO PORTE' : e.porte === 'Demais' ? 'DEMAIS' : null;
  const { porte, formalizacao } = classificar(porteTexto, e.capital, e.mei, e.simples);
  return {
    cnpj: e.cnpj,
    razaoSocial: e.razao,
    nomeFantasia: e.fantasia,
    aberturaEm: e.inicio,
    anosDeMercado: anosDesde(e.inicio),
    situacao: 'ATIVA',
    irregular: false,
    capitalSocial: e.capital,
    municipio: e.cidade,
    uf: e.uf,
    atividade: e.cnaeDescricao,
    porteSugerido: porte,
    formalizacaoSugerida: formalizacao,
    fonte: 'receita-local',
    telefones: [e.telefone1, e.telefone2].filter(Boolean) as string[],
    email: e.email,
    endereco: [e.endereco, e.bairro, e.cidade && e.uf ? `${e.cidade}/${e.uf}` : null].filter(Boolean).join(', ') || null,
    cep: e.cep,
    mei: e.mei,
    socios: e.socios.map((nome) => ({ nome, qualificacao: null })),
  };
}

export async function POST(req: Request) {
  if (!origemConfere(req)) return recusarOrigem();
  const s = await exigirSessao();
  if (s.erro) return s.erro;
  const { contaId, nome: quem } = s.sessao;
  if (await estourou('cnae-cadastro:' + contaId, 20, 60)) {
    return NextResponse.json({ ok: false, erro: 'Muitos cadastros em pouco tempo. Espere um minuto.' }, { status: 429 });
  }
  const corpo = (await req.json().catch(() => ({}))) as { cnpjs?: unknown; conferirWhatsapp?: unknown };
  const pedidos = (Array.isArray(corpo.cnpjs) ? corpo.cnpjs : []).map((c) => String(c).replace(/\D/g, '')).filter((c) => c.length === 14);
  const unicos = [...new Set(pedidos)].slice(0, 50);
  if (!unicos.length) return NextResponse.json({ ok: false, erro: 'Marque pelo menos uma empresa.' }, { status: 400 });

  let empresas: EmpresaCnae[];
  try {
    empresas = await empresasPorCnpj(unicos);
  } catch (e) {
    if (e instanceof BaseIndisponivel) return NextResponse.json({ ok: false, erro: e.message }, { status: 503 });
    throw e;
  }
  const porCnpj = new Map(empresas.map((e) => [e.cnpj, e]));

  // quem já é lead da conta (pelo CNPJ ou pelo mesmo WhatsApp)
  const zaps = empresas.map((e) => e.whatsapp).filter(Boolean) as string[];
  const ja = await db()`
    select id, cnpj->>'cnpj' as cnpj, whatsapp from leads
     where conta_id = ${contaId}
       and (id = any(${unicos.map((c) => 'cnpj:' + c)}) or cnpj->>'cnpj' = any(${unicos}) or whatsapp = any(${zaps.length ? zaps : ['-']}))`;
  const jaCnpj = new Set<string>();
  for (const l of ja) {
    if (typeof l.id === 'string' && l.id.startsWith('cnpj:')) jaCnpj.add(l.id.slice(5));
    if (l.cnpj) jaCnpj.add(String(l.cnpj));
  }
  const jaZap = new Set(ja.map((l) => l.whatsapp).filter(Boolean) as string[]);

  // números que o Lucas marcou para nunca virar lead (amigos, família, quem pediu para sair)
  const todosZaps = empresas.map((e) => e.whatsapp).filter(Boolean) as string[];
  const variantes = [...new Set(todosZaps.flatMap((n) => variantesDoNumero(n)))];
  const ignorados = new Set(
    variantes.length ? (await db()`select numero from zap_ignorados where conta_id = ${contaId} and numero = any(${variantes})`).map((x) => String(x.numero)) : [],
  );
  const ignorado = (n: string | null) => Boolean(n) && variantesDoNumero(n!).some((v) => ignorados.has(v));

  // conferir no WhatsApp quais celulares têm conta (só dos que vão entrar). O que já foi
  // conferido vem guardado (zap_conferidos); só o resto é perguntado.
  let conferidos: Map<string, string | null> | null = null;
  let avisoConferencia: string | null = null;
  const aConferir = empresas.filter((e) => e.whatsapp && !jaCnpj.has(e.cnpj) && !jaZap.has(e.whatsapp) && !ignorado(e.whatsapp)).map((e) => e.whatsapp!) as string[];
  const paraMapa = (m: Map<string, { tem: boolean; real: string | null }>) => new Map([...m].map(([k, v]) => [k, v.tem ? v.real || k : null]));
  if (corpo.conferirWhatsapp !== false && aConferir.length) {
    if (!evolutionLigada()) avisoConferencia = 'O WhatsApp não está ligado: os celulares entraram sem conferir.';
    else {
      try {
        const r = await conferirNumeros(aConferir);
        conferidos = paraMapa(r.resultado);
        if (r.faltaram) avisoConferencia = `${r.faltaram} celular${r.faltaram === 1 ? '' : 'es'} entr${r.faltaram === 1 ? 'ou' : 'aram'} sem conferir: chegou o limite de conferências de hoje.`;
      } catch (e) {
        console.error('[cnae/cadastrar] conferir whatsapp', e);
        avisoConferencia = 'Não consegui conferir no WhatsApp agora: os celulares entraram sem conferir.';
      }
    }
  } else if (aConferir.length) {
    // sem conferir agora, mas o que já foi conferido antes vale
    conferidos = paraMapa(await lerConferidos(aConferir));
  }

  // o que o botão Procurar Instagram já achou (extra: sem Instagram o lead entra igual)
  const instagrams = await lerInstagrams(unicos);

  const resultados: { cnpj: string; nome: string; resultado: Resultado; whatsapp: string | null; leadId?: string }[] = [];
  const gravar: { lead: NonNullable<ReturnType<typeof normalizarLead>>; dados: DadosCnpj }[] = [];

  for (const c of unicos) {
    const e = porCnpj.get(c);
    if (!e) {
      resultados.push({ cnpj: c, nome: formatarCnpj(c), resultado: 'nao_achado', whatsapp: null });
      continue;
    }
    const nome = nomeParaAgenda(e.nome);
    if (jaCnpj.has(c) || (e.whatsapp && jaZap.has(e.whatsapp))) {
      resultados.push({ cnpj: c, nome, resultado: 'repetido', whatsapp: e.whatsapp });
      continue;
    }
    if (ignorado(e.whatsapp)) {
      resultados.push({ cnpj: c, nome, resultado: 'ignorado', whatsapp: null });
      continue;
    }

    const celular = e.tipo1 === 'celular' ? e.telefone1 : e.tipo2 === 'celular' ? e.telefone2 : null;
    const fixo = e.tipo1 === 'fixo' ? e.telefone1 : e.tipo2 === 'fixo' ? e.telefone2 : null;
    // o número que o WhatsApp confirmou (pode vir sem o 9, conta antiga); null = conferiu e não tem
    const confirmado = conferidos && e.whatsapp && conferidos.has(e.whatsapp) ? conferidos.get(e.whatsapp) ?? null : undefined;
    const semZap = Boolean(celular) && confirmado === null;
    const zap = semZap ? null : confirmado ? numeroWhatsapp(confirmado) || e.whatsapp : e.whatsapp;
    // celular sem WhatsApp não vai como telefone principal: senão a Fila tentaria mandar mensagem
    const telefone = semZap ? fixo : celular || fixo || e.telefone1;

    const anos = anosDesde(e.inicio);
    const notas = [
      `Achado na Receita Federal pelo ramo (CNAE ${e.cnae}${e.cnaeDescricao ? `, ${e.cnaeDescricao}` : ''}).`,
      e.inicio ? `Empresa aberta em ${dataBr(e.inicio)}${anos !== null ? ` (${anos === 0 ? 'menos de 1 ano' : anos === 1 ? '1 ano' : `${anos} anos`})` : ''}.` : null,
      e.bairro ? `Bairro: ${titulo(e.bairro)}.` : null,
      e.razao && nomeParaAgenda(e.razao) !== nome ? `Razão social: ${e.razao}.` : null,
      e.socios.length ? `Sócios: ${e.socios.map((x) => titulo(x)).join(', ')}.` : null,
      e.mei ? 'É MEI.' : e.porte ? `Porte: ${e.porte}.` : null,
      semZap ? `Celular ${celular} não tem WhatsApp (conferido).` : null,
      confirmado === undefined && celular ? 'WhatsApp não conferido.' : null,
      [e.telefone1, e.telefone2].filter((t) => t && t !== telefone && t !== celular).length
        ? `Outro telefone: ${[e.telefone1, e.telefone2].filter((t) => t && t !== telefone && t !== celular).join(', ')}.`
        : null,
      e.freq1 > 3 ? `O telefone 1 aparece em ${e.freq1} empresas (provável contador).` : null,
      instagrams.get(c)?.business ? `O WhatsApp é Business${instagrams.get(c)?.categoria ? ` (categoria: ${instagrams.get(c)?.categoria})` : ''}.` : null,
    ]
      .filter(Boolean)
      .join(' ');

    const lead = normalizarLead(
      {
        name: nome,
        placeKey: 'cnpj:' + c,
        category: e.cnaeDescricao,
        searchTerm: 'cnae:' + e.cnae,
        city: e.cidade ? `${titulo(e.cidade)}${e.uf ? `, ${e.uf}` : ''}` : null,
        phone: telefone,
        whatsapp: zap,
        address: [e.endereco ? titulo(e.endereco) : null, e.bairro ? titulo(e.bairro) : null, e.cep ? `CEP ${e.cep}` : null].filter(Boolean).join(', ') || null,
        email: e.email,
        instagram: instagrams.get(c)?.instagram || null,
        notes: notas,
      },
      quem,
      'cnae',
    );
    if (!lead) {
      resultados.push({ cnpj: c, nome, resultado: 'nao_achado', whatsapp: null });
      continue;
    }
    if (semZap) {
      lead.whatsapp = null;
      lead.whatsappFonte = null;
    } else if (zap) {
      lead.whatsappFonte = confirmado ? 'link' : 'celular';
    }
    gravar.push({ lead, dados: paraDadosCnpj(e) });
    resultados.push({ cnpj: c, nome, resultado: !telefone && !zap ? 'sem_telefone' : semZap ? 'sem_whatsapp' : 'novo', whatsapp: lead.whatsapp, leadId: lead.id });
  }

  try {
    if (gravar.length) {
      await salvarLeads(contaId, gravar.map((g) => g.lead));
      for (const g of gravar) await atualizarLead(contaId, g.lead.id, { cnpj: g.dados }, quem);
    }
  } catch (e) {
    console.error('[cnae/cadastrar]', e);
    return NextResponse.json({ ok: false, erro: 'Falha ao gravar os leads. Tente de novo.' }, { status: 500 });
  }

  return NextResponse.json({
    ok: true,
    resultados,
    aviso: avisoConferencia,
    novos: resultados.filter((r) => r.resultado === 'novo' || r.resultado === 'sem_whatsapp' || r.resultado === 'sem_telefone').length,
    paraFila: resultados.filter((r) => r.resultado === 'novo' && r.whatsapp).length,
  });
}
