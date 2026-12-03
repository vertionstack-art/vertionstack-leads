import { NextResponse } from 'next/server';
import { buscarLead } from '@/lib/db';
import { exigirSessao, origemConfere, recusarOrigem } from '@/lib/auth';
import { estourou } from '@/lib/limite';
import { podeUsarConversa } from '@/lib/conversa-contexto';
import { ESTAGIOS, SERVICOS } from '@/lib/comercial';
import { TAREFAS, TONS, gerarCopiloto, sortearVariacao, type Tarefa, type Tom } from '@/lib/copiloto';
import { entradaDoCopiloto, fichaDoLead } from '@/lib/copiloto-dados';
import { LIMITE_POR_DIA, pedidosHoje, registrarUso } from '@/lib/robo';
import { ErroIa, FALTA_CABECA, cabecaLigada } from '@/lib/cabeca';

import { cumprimentosRecentes, trocarCumprimento } from '@/lib/cumprimento';
import { aberturasRecentes, primeirasEnviadas } from '@/lib/fila';
import { montarComAbertura, preencher, sortearAbertura, sortearMeio, type Abertura } from '@/lib/aberturas';
import { followupsRecentes, sortearIdeiaFollowup } from '@/lib/followup';
import { db } from '@/lib/sql';
import { nomeParaAgenda } from '@/lib/evolution';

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
  // com a abertura da biblioteca, os jeitos que mandam "comece com…" ou "diga quem você é" brigam com ela
  if (tarefa === 'abordagem') evitar.push('duvida', 'curta');
  const aberturasLote = (Array.isArray(corpo.aberturasLote) ? corpo.aberturasLote : []).map(Number).filter(Number.isFinite).slice(-40);
  /*
   * Follow-up (lib/followup): o jeito é sorteado fora dos que o lote já usou,
   * com a palavra da dor do ramo ("pacientes", "alunos"...). O último
   * follow-up (o 3º) é sempre a despedida que deixa a porta aberta.
   */
  const numeroFollowup = Math.max(1, Math.min(3, Number(corpo.followupNumero) || 1));
  let diasDesdeNossa: number | null = null;
  if (tarefa === 'followup') {
    const [u] = await db()`select max(criado_em) as em from conversa_mensagens where conta_id = ${contaId} and lead_id = ${a.lead.id} and autor = 'eu'`;
    if (u?.em) {
      const dia = (d: Date) => new Date(d.toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }) + 'T00:00:00Z').getTime();
      diasDesdeNossa = Math.round((dia(new Date()) - dia(new Date(u.em))) / 86_400_000);
    }
  }
  // a ideia vem da biblioteca (lib/followup-ideias): começo + argumento, sem repetir para o lead nem na rodada
  const ideia =
    tarefa === 'followup' && !pedido
      ? await sortearIdeiaFollowup({
          conta: contaId,
          leadId: a.lead.id,
          empresa: nomeParaAgenda(a.lead.name),
          ramo: a.lead.category,
          numero: numeroFollowup,
          dias: diasDesdeNossa,
          lote: lista(corpo.variacoesLote, 40, 60),
        })
      : null;
  // sem IA (limite do dia, IA fora do ar): a base da biblioteca já é uma mensagem pronta
  if (ideia && corpo.soBase === true) {
    return NextResponse.json({
      ok: true,
      resposta: { acao: 'escrever', mensagem: ideia.base, leitura: '', objetivo: '', estrategia: '', por_que: 'Mensagem da biblioteca de follow-up, sem IA.' },
      variacao: { id: ideia.id, rotulo: ideia.id },
      avisos: ['Saiu da biblioteca, sem passar pela IA.'],
    });
  }
  const variacao = tarefa === 'abordagem' && !pedido
    ? sortearVariacao(evitar)
    : ideia
      ? { id: ideia.id, rotulo: ideia.id, texto: ideia.instrucao }
      : null;

  const site = (process.env.SITE_URL || new URL(req.url).origin).replace(/\/$/, '');
  try {
    const entrada = await entradaDoCopiloto(contaId, a.lead, { tarefa, tom, pedido, anteriores, variacao: variacao?.texto || null, nome, artigo, site });
    /*
     * Primeira mensagem: o cumprimento e a apresentação saem da biblioteca
     * (lib/aberturas), sem repetir as últimas enviadas nem as do lote; a IA
     * escreve só a pesquisa sobre a empresa e a pergunta.
     */
    let abertura: Abertura | null = null;
    let aberturaPronta: { balao1: string; apresentacao: string } | null = null;
    if (tarefa === 'abordagem' && entrada.conversa.length === 0) {
      const meus = [entrada.cfg.nome, entrada.empresa];
      const enviadasAntes = (await primeirasEnviadas(contaId, 40)).map((e) => ({ ...e, nome: nomeParaAgenda(e.nome) }));
      abertura = sortearAbertura({ evitarIds: aberturasLote, enviadas: enviadasAntes, formalidade: entrada.cfg.formalidade, meus });
      const valores = { empresa: nomeParaAgenda(a.lead.name), eu: entrada.cfg.nome, minhaEmpresa: entrada.empresa };
      aberturaPronta = { balao1: preencher(abertura.balao1, valores), apresentacao: preencher(abertura.apresentacao, valores) };
      entrada.aberturaPronta = { ...aberturaPronta, ...sortearMeio(a.lead.origem) };
    }
    const r = await gerarCopiloto(entrada);
    if (r.uso) await registrarUso(contaId, a.lead.id, r.uso, `copiloto:${tarefa}`);
    if (aberturaPronta && r.resposta) {
      const meus = [entrada.cfg.nome, entrada.empresa];
      if (r.resposta.mensagem) r.resposta.mensagem = montarComAbertura(aberturaPronta, r.resposta.mensagem, meus);
      if (r.resposta.alternativa) r.resposta.alternativa = montarComAbertura(aberturaPronta, r.resposta.alternativa, meus);
    } else if (tarefa === 'abordagem' && entrada.conversa.length === 0 && r.resposta) {
      // sem abertura (não deveria acontecer): o 1º balão sai do banco de cumprimentos (lib/cumprimento)
      const usados = await cumprimentosRecentes(contaId);
      if (r.resposta.mensagem) r.resposta.mensagem = trocarCumprimento(r.resposta.mensagem, [...usados, ...anteriores], true);
      if (r.resposta.alternativa) r.resposta.alternativa = trocarCumprimento(r.resposta.alternativa, [...usados, ...anteriores, r.resposta.mensagem], true);
    }
    return NextResponse.json({
      ok: true,
      tarefa,
      resposta: r.resposta,
      avisos: r.avisos,
      estagio: { id: entrada.ficha.estagio, rotulo: ESTAGIOS[entrada.ficha.estagio].rotulo },
      variacao: variacao ? { id: variacao.id, rotulo: variacao.rotulo } : null,
      abertura: abertura ? { id: abertura.id, estilo: abertura.estilo } : null,
    });
  } catch (e) {
    const erro = e instanceof ErroIa ? e.message : 'A IA não respondeu agora. Tente de novo.';
    if (!(e instanceof ErroIa)) console.error('[copiloto]', e);
    return NextResponse.json({ ok: false, erro }, { status: 502 });
  }
}
