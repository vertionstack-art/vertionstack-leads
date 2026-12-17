import { NextResponse } from 'next/server';
import { buscarLead } from '@/lib/db';
import { exigirSessao, origemConfere, recusarOrigem } from '@/lib/auth';
import { estourou } from '@/lib/limite';
import { podeUsarConversa } from '@/lib/conversa-contexto';
import { ESTAGIOS, SERVICOS } from '@/lib/comercial';
import { TAREFAS, TONS, gerarCopiloto, sortearVariacao, type Tarefa, type Tom } from '@/lib/copiloto';
import { entradaDoCopiloto, fichaDoLead } from '@/lib/copiloto-dados';
import { LIMITE_POR_DIA, copilotoSemCota, pedidosHoje, registrarUso } from '@/lib/robo';
import { ErroIa, FALTA_CABECA, cabecaLigada } from '@/lib/cabeca';
import { geminiLigado } from '@/lib/gemini';

import { aberturasRecentes } from '@/lib/fila';
import { FOLLOWUP_PULADO, followupsRecentes } from '@/lib/followup';
import { registrarEvento } from '@/lib/eventos';
import { atualizarMemoria } from '@/lib/memoria-comercial';
import { RECEITA_TELEFONE_PENDENTE } from '@/lib/filosofia-comercial';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

type Ctx = { params: Promise<{ id: string }> };

async function abrir(ctx: Ctx) {
  const s = await exigirSessao();
  if (s.erro) return { erro: s.erro } as const;
  if (!podeUsarConversa(s.sessao.email)) return { erro: NextResponse.json({ ok: false, erro: 'Não encontrado.' }, { status: 404 }) } as const;
  const { id } = await ctx.params;
  const lead = await buscarLead(s.sessao.contaId, decodeURIComponent(id).slice(0, 300));
  if (!lead) return { erro: NextResponse.json({ ok: false, erro: 'Lead não encontrado.' }, { status: 404 }) } as const;
  return { sessao: s.sessao, lead } as const;
}

/** a ficha comercial do lead (o que a IA sabe), para mostrar antes de gerar */
export async function GET(_req: Request, ctx: Ctx) {
  const a = await abrir(ctx);
  if ('erro' in a) return a.erro;
  const f = await fichaDoLead(a.sessao.contaId, a.lead);
  return NextResponse.json({
    ok: true,
    estagio: { id: f.ficha.estagio, ...ESTAGIOS[f.ficha.estagio] },
    fatos: f.ficha.fatos,
    oportunidades: f.ficha.oportunidades.map((o) => ({ ...o, nome: SERVICOS[o.servico].split(':')[0] })),
    naoSabemos: f.ficha.naoSabemos,
    followUp: f.ficha.followUp,
  });
}

/**
 * O copiloto comercial: { tarefa, tom?, pedido?, anteriores?, variacaoAnterior? }.
 * Só escreve: o texto vai para o editor e quem envia é você.
 */
export async function POST(req: Request, ctx: Ctx) {
  if (!origemConfere(req)) return recusarOrigem();
  const a = await abrir(ctx);
  if ('erro' in a) return a.erro;
  const { contaId, nome, artigo, userId } = a.sessao;
  if (!cabecaLigada()) return NextResponse.json({ ok: false, erro: FALTA_CABECA }, { status: 503 });
  if (await estourou('copiloto:' + userId, 20, 60)) {
    return NextResponse.json({ ok: false, erro: 'Muitos pedidos seguidos. Espere um minuto.' }, { status: 429 });
  }
  if ((await pedidosHoje(contaId)) >= LIMITE_POR_DIA) {
    return NextResponse.json({ ok: false, erro: 'A IA chegou ao limite de pedidos de hoje.' }, { status: 429 });
  }

  const corpo = (await req.json().catch(() => ({}))) as { tarefa?: unknown; tom?: unknown; pedido?: unknown; anteriores?: unknown; variacaoAnterior?: unknown; lote?: unknown; variacoesLote?: unknown; aberturasLote?: unknown; followupNumero?: unknown; soBase?: unknown };
  const tarefa: Tarefa = TAREFAS.includes(corpo.tarefa as Tarefa) ? (corpo.tarefa as Tarefa) : 'resposta';
  const tom: Tom = TONS.includes(corpo.tom as Tom) ? (corpo.tom as Tom) : 'padrao';
  const pedido = String(corpo.pedido ?? '').trim().slice(0, 500);
  const lista = (v: unknown, n: number, max: number) => (Array.isArray(v) ? v : []).map((x) => String(x ?? '').slice(0, max)).filter(Boolean).slice(-n);
  const proprias = lista(corpo.anteriores, 6, 600);
  /*
   * Abordagem: cada lead com um jeito diferente. A IA recebe o que já foi
   * escrito para os outros leads do mesmo lote e as últimas primeiras
   * mensagens enviadas, e o ângulo é sorteado fora dos que o lote já usou.
   */
  // o lote (textos dos outros leads da mesma rodada) vale para a abordagem e para o follow-up
  const lote = tarefa === 'abordagem' || tarefa === 'followup' ? lista(corpo.lote, 8, 600) : [];
  const enviadas = tarefa === 'abordagem' ? (await aberturasRecentes(contaId, 6)).map((t) => t.slice(0, 600)) : [];
  // follow-up: os últimos enviados (para outros leads) entram como "já usados", para não começar igual
  const followEnviados = tarefa === 'followup' ? (await followupsRecentes(contaId, 5)).map((t) => t.slice(0, 600)) : [];
  const anteriores = [...enviadas.slice(0, 3), ...followEnviados, ...lote, ...proprias].slice(-8);
  const evitar = [typeof corpo.variacaoAnterior === 'string' ? corpo.variacaoAnterior : null, ...lista(corpo.variacoesLote, 20, 40)];
  /*
   * Retomada (reformulação 15/12): no máximo duas, D+2 (uma ideia útil) e
   * D+5 (encerramento educado). A biblioteca antiga de argumentos de
   * follow-up (lib/followup-ideias) e o envio "só da biblioteca, sem IA"
   * saíram: o documento proíbe oferta genérica como reserva.
   */
  const numeroFollowup = Math.max(1, Math.min(2, Number(corpo.followupNumero) || 1));
  if (corpo.soBase === true) {
    return NextResponse.json({ ok: false, erro: 'Sem IA agora: a retomada fica para depois (não sai mensagem genérica).' }, { status: 503 });
  }
  // a abordagem fria não sai para lead da Receita enquanto a pendência dos telefones existir
  if ((tarefa === 'abordagem' || tarefa === 'followup') && RECEITA_TELEFONE_PENDENTE && (a.lead.origem === 'cnae' || a.lead.origem === 'cnpj')) {
    return NextResponse.json({
      ok: true,
      tarefa,
      resposta: {
        acao: 'confirmar_com_voce', mensagem: '', alternativa: '', assunto: '', leitura: 'Lead da Receita.', objetivo: '', estrategia: '',
        por_que: 'Lead da Receita: o telefone pode estar com um dígito faltando (achado de 04/12). Abordagem fria pelo WhatsApp está parada até isso ser resolvido.',
        proximo_passo: '', precisa_confirmar: 'Confirmar o telefone da empresa por outra fonte (Google Maps, site) antes de qualquer abordagem.',
      },
      avisos: [],
    });
  }
  const variacao =
    tarefa === 'abordagem' && !pedido
      ? sortearVariacao(evitar)
      : tarefa === 'followup' && !pedido
        ? numeroFollowup === 1
          ? { id: 'retomada-d2', rotulo: 'Retomada D+2 (ideia útil)', texto: 'esta é a 1ª retomada (D+2): uma ideia útil ligada ao fato da primeira mensagem, com uma pergunta. Se não houver nada útil, acao "aguardar".' }
          : { id: 'retomada-d5', rotulo: 'Retomada D+5 (encerramento)', texto: 'esta é a 2ª e última retomada (D+5): encerre com educação, deixando a ideia à disposição, sem pergunta e sem pressão.' }
        : null;

  const site = (process.env.SITE_URL || new URL(req.url).origin).replace(/\/$/, '');
  try {
    const entrada = await entradaDoCopiloto(contaId, a.lead, { tarefa, tom, pedido, anteriores, variacao: variacao?.texto || null, nome, artigo, site });
    // reserva do robô no Groq: a primeira abordagem vai ao Gemini (se ligado) e não entra na conta
    const vaiAoGemini = geminiLigado() && tarefa === 'abordagem' && !entrada.conversa.length && !entrada.resumoAnterior;
    if (!vaiAoGemini && (await copilotoSemCota())) {
      return NextResponse.json({ ok: false, erro: 'A cota grátis da IA de hoje está quase no fim: o resto fica reservado para o robô responder os clientes. A fila e o follow-up voltam quando a cota liberar (ela vai liberando ao longo das próximas horas).' }, { status: 429 });
    }
    const r = await gerarCopiloto(entrada);
    if (r.uso) await registrarUso(contaId, a.lead.id, r.uso, `copiloto:${tarefa}`);
    // a IA decidiu não mandar retomada: fica anotado e o lead sai da lista do follow-up por 3 dias (não gasta IA de novo à toa)
    if (tarefa === 'followup' && (r.resposta.acao !== 'escrever' || !String(r.resposta.mensagem || '').trim())) {
      await registrarEvento(contaId, a.lead.id, 'nota', `${FOLLOWUP_PULADO} ${String(r.resposta.leitura || r.resposta.por_que || '').slice(0, 300)}`, 'IA');
    }
    // o que a leitura da conversa mostrou vai para a memória comercial (o robô e as outras IAs leem)
    if (r.resposta.alteracoes_crm && Object.keys(r.resposta.alteracoes_crm).length && entrada.conversa.length) {
      await atualizarMemoria(contaId, a.lead.id, r.resposta.alteracoes_crm, 'copiloto').catch(() => undefined);
    }
    return NextResponse.json({
      ok: true,
      tarefa,
      resposta: r.resposta,
      avisos: r.avisos,
      estagio: { id: entrada.ficha.estagio, rotulo: ESTAGIOS[entrada.ficha.estagio].rotulo },
      variacao: variacao ? { id: variacao.id, rotulo: variacao.rotulo } : null,
      abertura: null,
    });
  } catch (e) {
    const erro = e instanceof ErroIa ? e.message : 'A IA não respondeu agora. Tente de novo.';
    if (!(e instanceof ErroIa)) console.error('[copiloto]', e);
    return NextResponse.json({ ok: false, erro }, { status: 502 });
  }
}
