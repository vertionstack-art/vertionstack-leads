import { NextResponse } from 'next/server';
import { exigirSessao, origemConfere, recusarOrigem } from '@/lib/auth';
import { estourou } from '@/lib/limite';
import { podeUsarConversa } from '@/lib/conversa-contexto';
import { normalizarConfig } from '@/lib/robo-config';
import { comApresentacao, conferirMensagens, decidir, EXPLICA_BARRADO, linksPermitidos, montarInstrucoes, montarPedido, type FalaParaIa, type LeadParaIa } from '@/lib/robo-cerebro';
import { escritaDoDono, LIMITE_POR_DIA, pedidosHoje, registrarUso, treinoDoRobo } from '@/lib/robo';
import { ErroIa, FALTA_CABECA, cabecaLigada } from '@/lib/cabeca';
import { ehAutomatica } from '@/lib/automatica';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * "Testar o robô": você faz o papel do cliente e vê o que ele responderia,
 * com o treino que está na tela (mesmo antes de salvar). Nada vai para o
 * WhatsApp. { config, lead, conversa: [{ autor, texto }] }
 */
export async function POST(req: Request) {
  if (!origemConfere(req)) return recusarOrigem();
  const s = await exigirSessao();
  if (s.erro) return s.erro;
  if (!podeUsarConversa(s.sessao.email)) return NextResponse.json({ ok: false }, { status: 404 });
  if (!cabecaLigada()) return NextResponse.json({ ok: false, erro: FALTA_CABECA }, { status: 503 });
  if (await estourou('robo-teste:' + s.sessao.userId, 20, 60)) {
    return NextResponse.json({ ok: false, erro: 'Muitos testes seguidos. Espere um minuto.' }, { status: 429 });
  }
  const conta = s.sessao.contaId;
  if ((await pedidosHoje(conta)) >= LIMITE_POR_DIA) {
    return NextResponse.json({ ok: false, erro: 'O robô chegou ao limite de respostas de hoje.' }, { status: 429 });
  }

  const corpo = (await req.json().catch(() => ({}))) as {
    config?: unknown;
    lead?: { tipo?: string; nome?: string; ramo?: string; cidade?: string; previa?: boolean; proposta?: boolean };
    conversa?: { autor?: string; texto?: string }[];
  };
  const salvo = await treinoDoRobo(conta);
  const cfg = corpo.config ? normalizarConfig(corpo.config) : salvo.cfg;
  const l = corpo.lead || {};
  const site = (process.env.SITE_URL || 'https://leads.vertionstack.com').replace(/\/$/, '');
  const lead: LeadParaIa = {
    tipo: l.tipo === 'pessoa' ? 'pessoa' : 'comercio',
    nome: String(l.nome || 'Barbearia do Zé').slice(0, 120),
    ramo: String(l.ramo || '').slice(0, 80) || null,
    cidade: String(l.cidade || '').slice(0, 80) || null,
    origem: 'google',
    iniciadoPor: 'lucas',
    primeiraIntervencaoDoRobo: true,
    avaliacoes: null,
    interesse: [],
    ideia: null,
    previa: l.previa ? `${site}/s/exemplo/previa-de-teste` : null,
    proposta: l.proposta ? `${site}/p/exemplo/proposta-de-teste` : null,
    // ficha de teste: um fato verificado de exemplo, para o robô ter de onde partir
    ficha: l.tipo === 'pessoa' ? null : '<ficha_comercial>\nFato verificado (exemplo do teste): o link do perfil no Google abre o Instagram.\n</ficha_comercial>',
  };
  const conversa: FalaParaIa[] = (Array.isArray(corpo.conversa) ? corpo.conversa : [])
    .slice(-30)
    .map((m) => {
      const autor = m?.autor === 'cliente' ? ('cliente' as const) : ('eu' as const);
      const texto = String(m?.texto || '').slice(0, 2500);
      // no teste não há horário: reconhece a automática só pelo texto (cole a boas-vindas do cliente para testar)
      // no teste, o que é "eu" é o próprio robô (assistente)
      return { autor, texto, automatica: autor === 'cliente' && ehAutomatica(texto, null), robo: autor === 'eu' };
    })
    .filter((m) => m.texto.trim());
  lead.primeiraIntervencaoDoRobo = !conversa.some((m) => m.autor === 'eu');
  if (!conversa.length || conversa[conversa.length - 1].autor !== 'cliente') {
    return NextResponse.json({ ok: false, erro: 'Escreva a mensagem do cliente para o robô responder.' }, { status: 400 });
  }

  try {
    // resposta automática de empresa: o robô fica calado, como na conversa de verdade
    if (conversa[conversa.length - 1].automatica) {
      return NextResponse.json({ ok: true, decisao: { acao: 'aguardar', mensagens: [], leitura: 'Resposta automática de empresa: o robô não responde.', motivo: '' }, bloqueada: false });
    }
    const r = await decidir(montarInstrucoes(cfg, salvo.empresa, salvo.oferta, await escritaDoDono(conta)), montarPedido(lead, conversa, null), false);
    await registrarUso(conta, 'teste', r);
    const fala = r.decisao.acao === 'transferir' ? [...r.decisao.mensagens, r.decisao.mensagemAposSucesso].filter(Boolean) : r.decisao.mensagens;
    const prontas = lead.primeiraIntervencaoDoRobo ? comApresentacao(fala.slice(0, 2)) : fala.slice(0, 2);
    const c = prontas.length ? conferirMensagens(prontas, linksPermitidos(lead, cfg, null), { primeiraIntervencao: lead.primeiraIntervencaoDoRobo }) : null;
    return NextResponse.json({ ok: true, decisao: { ...r.decisao, mensagens: prontas }, bloqueada: c ? !c.ok : false, porque: c && !c.ok ? EXPLICA_BARRADO[c.motivo] : null });
  } catch (e) {
    const erro = e instanceof ErroIa ? e.message : 'A IA não respondeu agora.';
    return NextResponse.json({ ok: false, erro }, { status: 502 });
  }
}
