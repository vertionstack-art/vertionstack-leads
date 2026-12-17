'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Check, ExternalLink, Loader2, RotateCcw, Send, Sparkles, X } from 'lucide-react';
import { CLASSE_NIVEL, type Nivel } from '@/lib/temperatura';
import { ROTULO_TOM, TONS, type RespostaCopiloto, type Tom } from '@/lib/copiloto-tipos';
import type { ItemFila } from '@/lib/fila';
import { partesDaMensagem } from '@/lib/partes';

/**
 * A fila em três tempos: você marca os leads, clica em "Gerar abordagens"
 * (a IA escreve uma por uma, no ritmo que o plano grátis aguenta) e depois
 * vai clicando em "Enviar" em cada cartão. Nada sai sozinho: cada envio é um
 * clique seu, e o teto de primeiras mensagens do dia vale no servidor.
 *
 * O que foi marcado e os textos ficam guardados neste navegador, para não
 * perder o trabalho se a página recarregar.
 */

const ROTULO_NIVEL: Record<Nivel, string> = { quente: 'Quente', morno: 'Morno', frio: 'Frio' };
const GUARDA = 'vl-fila-v2';

type Estado = 'espera' | 'gerando' | 'pronto' | 'erro' | 'enviando' | 'enviada' | 'descartada';

interface Rascunho {
  estado: Estado;
  texto: string;
  erro: string | null;
  resposta: RespostaCopiloto | null;
  avisos: string[];
  variacao: string | null;
  anteriores: string[];
  /** nome com que o lead foi salvo na agenda do celular ao enviar (null = não salvou) */
  contato?: string | null;
  /** id da abertura da biblioteca (lib/aberturas) usada neste texto */
  abertura?: number | null;
}

const NOVO: Rascunho = { estado: 'espera', texto: '', erro: null, resposta: null, avisos: [], variacao: null, anteriores: [] };

/** erro com o código HTTP da resposta (0 = nem chegou ao servidor) */
class ErroChamada extends Error {
  constructor(msg: string, public status: number, public dados: Record<string, unknown> = {}) {
    super(msg);
  }
}

async function chamar(url: string, body: unknown, metodo: 'POST' | 'PATCH' = 'POST') {
  let r: Response;
  try {
    r = await fetch(url, { method: metodo, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new ErroChamada('Sem conexão com o servidor. Confira a internet e tente de novo.', 0);
  }
  const j = await r.json().catch(() => ({ ok: false }));
  if (!j.ok) throw new ErroChamada(j.erro || 'Não deu certo. Tente de novo.', r.status, j);
  return j;
}

/*
 * Falha que não é culpa do lead: o limite do dia, envios seguidos demais,
 * texto vazio ou com [colchetes], texto parecido demais com outro já enviado (409), WhatsApp desconectado ou sem internet.
 * Nesses casos o lead continua na fila. Qualquer outra falha no envio
 * (número recusado pelo WhatsApp, erro no meio do envio, servidor que caiu)
 * descarta o lead: ele sai da fila e não volta mais (pedido do Lucas, 26/11).
 */
const falhaGeral = (e: unknown) => {
  const st = e instanceof ErroChamada ? e.status : 0;
  return st === 0 || st === 400 || st === 401 || st === 403 || st === 404 || st === 409 || st === 429 || st === 503;
};

const base = (id: string) => `/api/conversa/${encodeURIComponent(id)}`;

function lerGuardado(validos: Set<string>): { marcados: string[]; rascunhos: Record<string, Rascunho> } {
  try {
    const j = JSON.parse(localStorage.getItem(GUARDA) || '{}') as { marcados?: string[]; textos?: Record<string, string> };
    const marcados = (j.marcados || []).filter((id) => validos.has(id));
    const rascunhos: Record<string, Rascunho> = {};
    for (const id of marcados) {
      const t = j.textos?.[id];
      rascunhos[id] = t ? { ...NOVO, estado: 'pronto', texto: t } : { ...NOVO };
    }
    return { marcados, rascunhos };
  } catch {
    return { marcados: [], rascunhos: {} };
  }
}

export default function Fila({
  itens,
  enviadasHoje,
  liberaEmInicial,
  limite,
  semana,
  foraDaJanela,
  whatsappLigado,
  iaLigada,
}: {
  itens: ItemFila[];
  enviadasHoje: number;
  /** quando o servidor libera a próxima conversa nova (ISO), ou null */
  liberaEmInicial: string | null;
  limite: number;
  /** semana de uso do número na rampa (1 a 4); abaixo de 4 a tela avisa o aquecimento */
  semana: number;
  /** fora de seg a sex, 9h às 18h: nada sai, a fila nem começa */
  foraDaJanela: boolean;
  whatsappLigado: boolean;
  iaLigada: boolean;
}) {
  const porId = useMemo(() => new Map(itens.map((i) => [i.id, i])), [itens]);
  const [marcados, setMarcados] = useState<string[]>([]);
  const [rascunhos, setRascunhos] = useState<Record<string, Rascunho>>({});
  const [hoje, setHoje] = useState(enviadasHoje);
  const [tom, setTom] = useState<Tom>('padrao');
  const [ideia, setIdeia] = useState('');
  const [gerandoLote, setGerandoLote] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  // intervalo entre conversas novas (lib/fila): o botão Enviar espera a contagem
  const [liberaEm, setLiberaEm] = useState<number>(() => (liberaEmInicial ? new Date(liberaEmInicial).getTime() : 0));
  const [agora, setAgora] = useState(() => Date.now());
  const faltam = Math.max(0, Math.ceil((liberaEm - agora) / 1000));
  useEffect(() => {
    if (liberaEm <= Date.now()) return;
    const t = setInterval(() => setAgora(Date.now()), 1000);
    return () => clearInterval(t);
  }, [liberaEm]);
  const parar = useRef(false);
  const pararAuto = useRef(false);
  const [automatico, setAutomatico] = useState(false);
  const [comPausa, setComPausa] = useState(true);
  const [passo, setPasso] = useState<string | null>(null);
  const [espera, setEspera] = useState<{ ate: number; motivo: string } | null>(null);
  const [relatorio, setRelatorio] = useState<string[]>([]);
  // contagem da espera da fila automática, com décimos
  const [relogio, setRelogio] = useState(() => Date.now());
  useEffect(() => {
    if (!espera) return;
    const t = setInterval(() => setRelogio(Date.now()), 100);
    return () => clearInterval(t);
  }, [espera]);
  const carregou = useRef(false);

  // volta o que estava marcado e escrito antes de recarregar a página
  useEffect(() => {
    const g = lerGuardado(new Set(itens.map((i) => i.id)));
    carregou.current = true;
    if (!g.marcados.length) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- leitura única do navegador ao abrir
    setMarcados(g.marcados);
    setRascunhos(g.rascunhos);
  }, [itens]);

  // guarda a seleção e os textos (só os que ainda não foram enviados)
  useEffect(() => {
    if (!carregou.current) return;
    try {
      const pendentes = marcados.filter((id) => rascunhos[id]?.estado !== 'enviada' && rascunhos[id]?.estado !== 'descartada');
      const textos: Record<string, string> = {};
      for (const id of pendentes) if (rascunhos[id]?.texto) textos[id] = rascunhos[id].texto;
      localStorage.setItem(GUARDA, JSON.stringify({ marcados: pendentes, textos }));
    } catch {
      // navegador sem armazenamento: segue sem guardar
    }
  }, [marcados, rascunhos]);

  const restam = Math.max(0, limite - hoje);
  const bloqueio = !whatsappLigado
    ? 'O WhatsApp da Vertion não está conectado. Conecte em Conversas → Conectar WhatsApp.'
    : foraDaJanela
      ? 'Fora do horário de envio. A fila envia das 9h às 18h (horário de Brasília).'
      : restam === 0
      ? `Você já abriu ${limite} conversas hoje. Esse é o limite para proteger o número; amanhã libera de novo.`
      : null;

  const mudar = (id: string, p: Partial<Rascunho>) => setRascunhos((r) => ({ ...r, [id]: { ...NOVO, ...r[id], ...p } }));
  const ativos = marcados.filter((id) => rascunhos[id]?.estado !== 'enviada' && rascunhos[id]?.estado !== 'descartada');
  const enviados = marcados.filter((id) => rascunhos[id]?.estado === 'enviada');
  const descartados = marcados.filter((id) => rascunhos[id]?.estado === 'descartada');
  const disponiveis = itens.filter((i) => !marcados.includes(i.id));
  const semTexto = ativos.filter((id) => !rascunhos[id]?.texto && rascunhos[id]?.estado !== 'gerando');
  const prontos = ativos.filter((id) => rascunhos[id]?.estado === 'pronto' && rascunhos[id]?.texto.trim());

  // ------------------------------------------------------------ seleção
  function alternar(id: string) {
    setAviso(null);
    if (marcados.includes(id)) {
      setMarcados((m) => m.filter((x) => x !== id));
      return;
    }
    if (ativos.length >= restam) {
      setAviso(`Hoje cabem só mais ${restam} ${restam === 1 ? 'primeira mensagem' : 'primeiras mensagens'}.`);
      return;
    }
    setMarcados((m) => [...m, id]);
    setRascunhos((r) => (r[id] ? r : { ...r, [id]: { ...NOVO } }));
  }

  function marcarMaisQuentes(n: number) {
    setAviso(null);
    const vagas = Math.max(0, restam - ativos.length);
    const novos = disponiveis.slice(0, Math.min(n, vagas)).map((i) => i.id);
    if (!novos.length) {
      setAviso(vagas ? 'Não há mais leads na fila.' : `Hoje cabem só mais ${restam} primeiras mensagens.`);
      return;
    }
    setMarcados((m) => [...m, ...novos]);
    setRascunhos((r) => {
      const c = { ...r };
      for (const id of novos) c[id] ??= { ...NOVO };
      return c;
    });
  }

  function tirar(id: string) {
    setMarcados((m) => m.filter((x) => x !== id));
  }

  // ------------------------------------------------------------ IA
  /*
   * O lote ajuda a IA a não repetir: vão junto os textos e os jeitos de
   * começar (variação) já usados nos OUTROS cartões. Quando a geração é em
   * sequência, quem chama passa o lote atualizado (o estado do React ainda
   * não mudou entre uma chamada e outra).
   */
  function loteAtual(exceto: string) {
    const outros = marcados.filter((x) => x !== exceto).map((x) => rascunhos[x]).filter(Boolean);
    return {
      textos: outros.map((r) => r.texto.trim()).filter(Boolean),
      variacoes: outros.map((r) => r.variacao).filter((v): v is string => Boolean(v)),
      aberturas: outros.map((r) => r.abertura).filter((v): v is number => typeof v === 'number'),
    };
  }

  async function gerarUma(id: string, outra: boolean, lote = loteAtual(id)): Promise<{ texto: string; variacao: string | null; abertura: number | null; acao: string; motivo: string } | null> {
    const atual = rascunhos[id] || NOVO;
    mudar(id, { estado: 'gerando', erro: null });
    try {
      const j = await chamar(`${base(id)}/copiloto`, {
        tarefa: 'abordagem',
        tom,
        pedido: ideia.trim(),
        anteriores: outra ? atual.anteriores : [],
        variacaoAnterior: outra ? atual.variacao : null,
        lote: lote.textos,
        variacoesLote: lote.variacoes,
        aberturasLote: lote.aberturas,
      });
      const r: RespostaCopiloto = j.resposta;
      mudar(id, {
        estado: 'pronto',
        texto: r.mensagem || '',
        resposta: r,
        avisos: j.avisos || [],
        variacao: j.variacao?.id || null,
        abertura: typeof j.abertura?.id === 'number' ? j.abertura.id : null,
        anteriores: [...(outra ? atual.anteriores : []), r.mensagem].filter(Boolean).slice(-6),
      });
      if (typeof j.abertura?.id === 'number') lote.aberturas.push(j.abertura.id);
      return { texto: r.mensagem || '', variacao: j.variacao?.id || null, abertura: typeof j.abertura?.id === 'number' ? j.abertura.id : null, acao: r.acao, motivo: r.leitura || r.por_que || '' };
    } catch (e) {
      mudar(id, { estado: 'erro', erro: (e as Error).message });
      return null;
    }
  }

  /** uma de cada vez: o plano grátis da IA aguenta poucas por minuto */
  async function gerarTodas() {
    if (!iaLigada || gerandoLote) return;
    const fila = [...semTexto];
    if (!fila.length) return;
    setGerandoLote(true);
    parar.current = false;
    const lote = loteAtual('');
    for (const id of fila) {
      if (parar.current) break;
      const feito = await gerarUma(id, false, lote);
      if (feito?.texto) lote.textos.push(feito.texto);
      if (feito?.variacao) lote.variacoes.push(feito.variacao);
    }
    setGerandoLote(false);
  }

  // ------------------------------------------------------------ envio
  type Resultado =
    | { tipo: 'ok' }
    | { tipo: 'parecida'; msg: string }
    | { tipo: 'esperar'; ate: number; msg: string }
    | { tipo: 'parar'; msg: string }
    | { tipo: 'descartada'; msg: string };

  /** manda o texto para o lead e diz o que aconteceu; quem chama decide o resto */
  /** "ab-<abertura>+<jeito>": qual abertura (lib/aberturas) e qual jeito saíram, para o Placar comparar */
  // comercial 1.0 (15/12): sem biblioteca de aberturas; a marca guarda a variante A/B da pergunta
  const marcaDa = (abertura: number | null | undefined, variacao: string | null | undefined) =>
    typeof abertura === 'number' ? `ab-${abertura}+${variacao || 'livre'}` : `ab-v2+${variacao || 'livre'}`;

  async function mandar(id: string, t: string, temIa: boolean, marca: string | null = null): Promise<Resultado> {
    mudar(id, { estado: 'enviando', erro: null });
    try {
      const j = await chamar(`${base(id)}/enviar`, { texto: t, passo: 'primeira', origemIa: temIa ? 'copiloto:abordagem' : null, ideia: temIa ? marca : null });
      setHoje((h) => h + 1);
      mudar(id, { estado: 'enviada', texto: typeof j.texto === 'string' ? j.texto : t, contato: typeof j.contatoSalvo === 'string' ? j.contatoSalvo : null });
      if (j.liberaEm) {
        setLiberaEm(new Date(j.liberaEm).getTime());
        setAgora(Date.now());
      }
      return { tipo: 'ok' };
    } catch (e) {
      const msg = (e as Error).message;
      const st = e instanceof ErroChamada ? e.status : 0;
      if (e instanceof ErroChamada && typeof e.dados.liberaEm === 'string') {
        const ate = new Date(e.dados.liberaEm).getTime();
        setLiberaEm(ate);
        setAgora(Date.now());
        mudar(id, { estado: 'pronto', erro: null });
        return { tipo: 'esperar', ate, msg };
      }
      if (st === 409) {
        mudar(id, { estado: 'pronto', erro: msg });
        return { tipo: 'parecida', msg };
      }
      // o envio anterior ainda está saindo: tenta de novo em instantes
      if (st === 429 && /anterior/i.test(msg)) {
        mudar(id, { estado: 'pronto', erro: null });
        return { tipo: 'esperar', ate: Date.now() + 3000, msg };
      }
      if (falhaGeral(e)) {
        mudar(id, { estado: 'pronto', erro: msg });
        if (/limite/i.test(msg)) setHoje(limite);
        return { tipo: 'parar', msg };
      }
      // não foi: o lead sai da fila de vez (status "descartado")
      try {
        await chamar(`/api/leads/${encodeURIComponent(id)}`, { status: 'descartado' }, 'PATCH');
        await chamar(`/api/leads/${encodeURIComponent(id)}`, { motivoPerda: 'sem_whatsapp' }, 'PATCH').catch(() => null);
        mudar(id, { estado: 'descartada', erro: msg });
      } catch {
        mudar(id, { estado: 'pronto', erro: `${msg} Também não consegui descartar o lead; tente de novo.` });
      }
      return { tipo: 'descartada', msg };
    }
  }

  /** o botão Enviar de cada cartão (modo manual) */
  async function enviar(id: string) {
    const r = rascunhos[id];
    const lead = porId.get(id);
    if (!r || !lead || bloqueio || faltam > 0 || automatico || r.estado === 'enviando') return;
    const t = r.texto.trim();
    if (!t) return;
    await mandar(id, t, Boolean(r.resposta), marcaDa(r.abertura, r.variacao));
  }

  // ------------------------------------------------------------ fila automática
  /*
   * "Iniciar fila" (pedido do Lucas, 02/12): para cada marcado, gera a
   * abordagem (se ainda não tem), envia e espera um tempo sorteado de 60 a
   * 180 s, com milésimos, antes do próximo. A cada 5 a 7 envios faz uma pausa
   * maior (10 a 25 min), se a opção estiver ligada (tarefa de 04/12, depois do
   * aparelho removido em 03/12).
   * Quando o servidor pede para esperar, a espera ganha uns segundos sorteados
   * a mais: chegar sempre no segundo exato da liberação é ritmo de robô. Mensagem parecida
   * demais com uma enviada (409 do servidor): avisa, gera outra e tenta de
   * novo, até 3 vezes. Roda neste navegador: fechar a aba para a fila.
   */
  const sorteio = (min: number, max: number) => min + Math.random() * (max - min);

  async function esperar(ms: number, motivo: string) {
    const ate = Date.now() + ms;
    setEspera({ ate, motivo });
    while (Date.now() < ate && !pararAuto.current) {
      await new Promise((r) => setTimeout(r, Math.min(250, Math.max(1, ate - Date.now()))));
    }
    setEspera(null);
  }

  async function iniciarFila() {
    if (automatico || bloqueio || !iaLigada) return;
    pararAuto.current = false;
    setAutomatico(true);
    setRelatorio([]);
    const anota = (linha: string) => setRelatorio((r) => [...r.slice(-40), linha]);
    const lote = loteAtual('');
    const pendentes = [...ativos];
    let feitas = hoje;
    let desdePausa = 0;
    let proximaPausa = Math.round(sorteio(5, 7));
    for (let k = 0; k < pendentes.length; k++) {
      const id = pendentes[k];
      if (pararAuto.current) break;
      if (feitas >= limite) {
        anota(`Chegou ao limite de ${limite} conversas de hoje. Parei.`);
        break;
      }
      const nome = porId.get(id)?.nome || 'lead';
      const texto = (rascunhos[id]?.texto || '').trim();
      const temIa = Boolean(rascunhos[id]?.resposta);
      const marca = marcaDa(rascunhos[id]?.abertura, rascunhos[id]?.variacao);
      let fim: Resultado | null = null;
      /*
       * Reformulação comercial (15/12): a fila só envia a abordagem que você
       * já viu na tela (gerada e revisada). Sem texto, ou com a IA dizendo
       * que falta fato verificado, o lead fica para você.
       */
      if (!texto) {
        anota(`${nome}: ainda sem abordagem revisada. Gere e revise antes. Pulei.`);
        continue;
      }
      if (rascunhos[id]?.resposta && rascunhos[id]?.resposta?.acao !== 'escrever') {
        anota(`${nome}: a IA sugeriu não mandar (${rascunhos[id]?.resposta?.precisa_confirmar || rascunhos[id]?.resposta?.leitura || 'sem fato verificado'}). Pulei.`);
        continue;
      }
      while (!pararAuto.current) {
        setPasso(`Enviando para ${nome}…`);
        const r = await mandar(id, texto, temIa, marca);
        if (r.tipo === 'esperar') {
          await esperar(Math.max(500, r.ate - Date.now()) + sorteio(5_000, 25_000), 'o intervalo mínimo do servidor');
          continue;
        }
        fim = r;
        break;
      }
      setPasso(null);
      if (!fim) continue;
      if (fim.tipo === 'ok') {
        feitas++;
        desdePausa++;
        lote.textos.push(texto);
        anota(`✓ ${nome}`);
      } else if (fim.tipo === 'parecida') {
        mudar(id, { estado: 'pronto', erro: 'Ficou parecida com uma mensagem já enviada. Revise (sem disfarçar com sinônimos) ou gere outra.' });
        anota(`${nome}: ficou parecida com uma mensagem já enviada. Segurei para você revisar.`);
      } else if (fim.tipo === 'descartada') {
        anota(`${nome}: não foi (${fim.msg}). Lead descartado.`);
      } else {
        anota(`Parei: ${fim.msg}`);
        break;
      }
      // a espera antes do próximo (não espera depois do último)
      const restaAlguem = k + 1 < pendentes.length && feitas < limite;
      if (!restaAlguem || pararAuto.current) continue;
      if (fim.tipo === 'ok' && comPausa && desdePausa >= proximaPausa) {
        desdePausa = 0;
        proximaPausa = Math.round(sorteio(5, 7));
        await esperar(sorteio(600_000, 1_500_000), 'pausa maior, como gente faz');
      } else {
        await esperar(fim.tipo === 'ok' ? sorteio(60_000, 180_000) : sorteio(3_000, 8_000), 'antes da próxima');
      }
    }
    setPasso(null);
    setEspera(null);
    setAutomatico(false);
    anota(pararAuto.current ? 'Fila parada por você.' : 'Fila terminada.');
  }

  const pct = Math.min(100, Math.round((hoje / limite) * 100));

  return (
    <div className="mt-8 space-y-5">
      {/* placar do dia */}
      <section className="rounded-[24px] bg-ceu p-5">
        <p className="flex items-baseline gap-2">
          <span className="text-[34px] font-extrabold leading-none tracking-[-0.03em] tabular-nums">{hoje}</span>
          <span className="text-[14px] font-bold text-zinc-700">
            {limite >= 9999 ? 'conversas abertas hoje (sem limite por dia)' : `de ${limite} conversas abertas hoje`}{semana < 4 ? ` · semana ${semana} de aquecimento do número` : ''}
          </span>
        </p>
        <span className="mt-3 block h-2.5 overflow-hidden rounded-full bg-white/70">
          <span className="block h-full rounded-full bg-tinta transition-[width] duration-300" style={{ width: `${pct}%` }} />
        </span>
        <p className="mt-2 text-[12.5px] font-semibold text-zinc-700">
          {ativos.length} {ativos.length === 1 ? 'marcado' : 'marcados'} · {prontos.length} {prontos.length === 1 ? 'pronto' : 'prontos'} para enviar
          {enviados.length > 0 && ` · ${enviados.length} ${enviados.length === 1 ? 'enviado' : 'enviados'} agora`}
        </p>
      </section>

      {bloqueio && (
        <p role="alert" className="flex items-start gap-2 rounded-[18px] bg-manteiga px-4 py-3 text-[13px] font-semibold text-amber-950">
          <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0" /> {bloqueio}
        </p>
      )}
      {!bloqueio && !automatico && faltam > 0 && (
        <p aria-live="polite" className="flex items-start gap-2 rounded-[18px] bg-white px-4 py-3 text-[13px] font-semibold text-zinc-700 ring-1 ring-inset ring-zinc-200">
          <Loader2 aria-hidden className="mt-0.5 h-4 w-4 shrink-0 animate-spin" />
          Próxima conversa liberada em {faltam} s. Mandar várias no mesmo segundo é o que o WhatsApp bloqueia como spam.
        </p>
      )}
      {(automatico || relatorio.length > 0) && (
        <section aria-live="polite" className="rounded-[24px] bg-lavanda p-4 md:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="flex items-center gap-2 text-[15px] font-extrabold">
              {automatico ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <Check aria-hidden className="h-4 w-4" />}
              {automatico ? 'Fila automática rodando' : 'Fila automática'}
            </p>
            {automatico && (
              <button
                type="button"
                onClick={() => (pararAuto.current = true)}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-full bg-white px-4 text-[13px] font-extrabold ring-1 ring-inset ring-zinc-300 transition-colors hover:bg-zinc-100"
              >
                <X aria-hidden className="h-4 w-4" /> Parar
              </button>
            )}
          </div>
          {passo && <p className="mt-2 text-[13.5px] font-bold text-zinc-800">{passo}</p>}
          {espera && (
            <p className="mt-2 text-[13.5px] font-bold text-zinc-800">
              Próximo envio em <span className="tabular-nums">{Math.max(0, (espera.ate - relogio) / 1000).toFixed(1).replace('.', ',')} s</span>
              <span className="font-semibold text-zinc-600"> ({espera.motivo})</span>
            </p>
          )}
          {automatico && <p className="mt-1 text-[12px] font-semibold text-zinc-600">Deixe esta aba aberta: fechar ou recarregar a página para a fila.</p>}
          {relatorio.length > 0 && (
            <ul className="mt-3 max-h-48 space-y-0.5 overflow-auto rounded-[14px] bg-white/70 px-3 py-2 text-[12.5px] font-semibold text-zinc-700">
              {relatorio.map((l, i) => (
                <li key={i}>{l}</li>
              ))}
            </ul>
          )}
        </section>
      )}
      {aviso && <p role="status" className="text-[13px] font-bold text-amber-900">{aviso}</p>}

      {/* 1. os marcados: gerar e enviar */}
      {ativos.length > 0 && (
        <section className="rounded-[24px] bg-white p-4 ring-1 ring-inset ring-zinc-200 md:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-[17px] font-extrabold">Para enviar</h2>
            <div className="flex flex-wrap items-center gap-2">
            {iaLigada && (
              <button
                type="button"
                onClick={automatico ? () => (pararAuto.current = true) : iniciarFila}
                disabled={!automatico && (Boolean(bloqueio) || gerandoLote || !ativos.length)}
                className="inline-flex min-h-[46px] items-center gap-2 rounded-full bg-roxo-700 px-5 text-[14px] font-extrabold text-white transition-colors hover:bg-roxo-800 disabled:opacity-40"
              >
                {automatico ? <X aria-hidden className="h-4 w-4" /> : <Send aria-hidden className="h-4 w-4" />}
                {automatico ? 'Parar fila' : `Iniciar fila (${ativos.length})`}
              </button>
            )}
            {iaLigada && (
              <button
                type="button"
                onClick={gerandoLote ? () => (parar.current = true) : gerarTodas}
                disabled={automatico || (!gerandoLote && !semTexto.length)}
                className="inline-flex min-h-[46px] items-center gap-2 rounded-full bg-tinta px-5 text-[14px] font-extrabold text-white transition-colors hover:bg-tinta-70 disabled:opacity-40"
              >
                {gerandoLote ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <Sparkles aria-hidden className="h-4 w-4" />}
                {gerandoLote
                  ? `Gerando… (parar)`
                  : semTexto.length
                    ? `Gerar ${semTexto.length === 1 ? 'abordagem' : `${semTexto.length} abordagens`}`
                    : 'Todas geradas'}
              </button>
            )}
            </div>
          </div>
          {iaLigada && (
            <label className="mt-2 flex items-center gap-2 text-[12.5px] font-semibold text-zinc-700">
              <input type="checkbox" checked={comPausa} onChange={(e) => setComPausa(e.target.checked)} disabled={automatico} className="h-4 w-4 accent-current" />
              Na fila automática, fazer uma pausa maior (10 a 25 min) a cada 5 a 7 envios
            </label>
          )}
          {iaLigada && !automatico && (
            <p className="mt-1 text-[12px] font-semibold text-zinc-500">
              Primeiro gere e revise a abordagem de cada marcado (cada cartão mostra o fato, a fonte e a hipótese). &quot;Iniciar fila&quot; envia só as abordagens já revisadas, uma por vez, com espera de 1 a 3 minutos (sorteada). Envia a qualquer hora, todos os dias. Dá para parar a qualquer momento.
            </p>
          )}

          {/* tom e ideia valem para as próximas que a IA escrever */}
          {iaLigada && (
            <div className="mt-3 rounded-[18px] bg-lavanda p-3">
              <div className="flex flex-wrap gap-1.5">
                {TONS.map((t) => (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={tom === t}
                    onClick={() => setTom(t)}
                    className={`min-h-[34px] rounded-full px-3 text-[12px] font-bold transition-colors ${tom === t ? 'bg-tinta text-white' : 'bg-white/70 hover:bg-white'}`}
                  >
                    {ROTULO_TOM[t]}
                  </button>
                ))}
              </div>
              <input
                value={ideia}
                onChange={(e) => setIdeia(e.target.value)}
                placeholder="Ideia para a IA (opcional), vale para todas: ex. fale do Instagram parado"
                aria-label="Ideia para a IA"
                className="mt-2 min-h-[42px] w-full rounded-full bg-white px-4 text-[13px] outline-none focus:ring-2 focus:ring-roxo-200"
              />
              {gerandoLote && <p className="mt-2 text-[12px] font-semibold text-zinc-700">A IA grátis escreve algumas por minuto. Pode ir enviando as que ficarem prontas.</p>}
            </div>
          )}

          <ul className="mt-4 grid gap-3">
            {ativos.map((id) => {
              const l = porId.get(id);
              const r = rascunhos[id] || NOVO;
              if (!l) return null;
              const ocupado = r.estado === 'gerando' || r.estado === 'enviando';
              return (
                <li key={id} className="rounded-[20px] bg-zinc-50 p-4 ring-1 ring-inset ring-zinc-200">
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-[15.5px] font-extrabold">{l.nome}</span>
                        <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-bold ring-1 ring-inset ${CLASSE_NIVEL[l.temperatura]}`}>{ROTULO_NIVEL[l.temperatura]}</span>
                      </p>
                      <p className="mt-0.5 truncate text-[12.5px] text-zinc-500">{[l.ramo, l.cidade].filter(Boolean).join(' · ') || '—'}</p>
                    </div>
                    <Link
                      href={`/conversa/${encodeURIComponent(id)}`}
                      target="_blank"
                      aria-label={`Ver ficha de ${l.nome}`}
                      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white ring-1 ring-inset ring-zinc-200 transition-colors hover:bg-zinc-100"
                    >
                      <ExternalLink aria-hidden className="h-3.5 w-3.5" />
                    </Link>
                    <button
                      type="button"
                      onClick={() => tirar(id)}
                      disabled={ocupado}
                      aria-label={`Tirar ${l.nome} da lista`}
                      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white ring-1 ring-inset ring-zinc-200 transition-colors hover:bg-zinc-100 disabled:opacity-40"
                    >
                      <X aria-hidden className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="relative mt-3">
                    <textarea
                      value={r.texto}
                      onChange={(e) => mudar(id, { texto: e.target.value, estado: e.target.value.trim() ? 'pronto' : 'espera' })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                          e.preventDefault();
                          enviar(id);
                        }
                      }}
                      rows={4}
                      disabled={ocupado}
                      aria-label={`Mensagem para ${l.nome}`}
                      placeholder={iaLigada ? 'Clique em "Gerar" ou escreva a mensagem…' : 'Escreva a mensagem…'}
                      className="w-full resize-y rounded-[16px] bg-white px-4 py-3 text-[14.5px] leading-relaxed outline-none ring-1 ring-inset ring-zinc-200 focus:ring-2 focus:ring-roxo-200 disabled:opacity-60"
                    />
                    {r.estado === 'gerando' && (
                      <span className="absolute inset-0 flex items-center justify-center gap-2 rounded-[16px] bg-white/70 text-[13px] font-bold text-zinc-600">
                        <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> A IA está escrevendo…
                      </span>
                    )}
                  </div>

                  {r.texto.trim() && (
                    <p className="mt-1.5 text-[11.5px] font-semibold text-zinc-500">
                      {(() => {
                        const n = partesDaMensagem(r.texto).length;
                        return n > 1 ? `Vai em ${n} mensagens, com "digitando…" entre elas. Cada linha em branco separa uma mensagem.` : 'Vai em 1 mensagem. Deixe uma linha em branco para separar em até 3.';
                      })()}
                    </p>
                  )}
                  {r.erro && <p role="alert" className="mt-2 text-[12.5px] font-semibold text-red-700">{r.erro}</p>}
                  {r.resposta && r.resposta.acao !== 'escrever' && (
                    <p className="mt-2 flex items-start gap-1.5 text-[12.5px] font-semibold text-amber-900">
                      <AlertTriangle aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" /> A IA sugere não mandar agora: {r.resposta.leitura || r.resposta.por_que}
                    </p>
                  )}
                  {r.resposta && (r.resposta.fato_usado || r.resposta.hipotese || r.resposta.por_que) && (
                    <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 rounded-[12px] bg-zinc-50 px-3 py-2 text-[11.5px] leading-snug text-zinc-700">
                      {r.resposta.fato_usado && (<><dt className="font-bold">Fato</dt><dd>{r.resposta.fato_usado}</dd></>)}
                      {r.resposta.fonte && (<><dt className="font-bold">Fonte</dt><dd>{r.resposta.fonte}</dd></>)}
                      {r.resposta.hipotese && (<><dt className="font-bold">Hipótese</dt><dd>{r.resposta.hipotese} <span className="text-zinc-500">(não é dita ao lead)</span></dd></>)}
                      {r.resposta.por_que && (<><dt className="font-bold">Por que esta pergunta</dt><dd>{r.resposta.por_que}</dd></>)}
                    </dl>
                  )}
                  {r.resposta?.precisa_confirmar && (
                    <p className="mt-2 flex items-start gap-1.5 text-[12.5px] font-semibold text-amber-900">
                      <AlertTriangle aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" /> Confirme antes: {r.resposta.precisa_confirmar}
                    </p>
                  )}
                  {r.avisos.map((a) => (
                    <p key={a} className="mt-1 text-[12.5px] font-semibold text-amber-900">{a}</p>
                  ))}

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => enviar(id)}
                      disabled={ocupado || automatico || !r.texto.trim() || Boolean(bloqueio) || faltam > 0}
                      className="inline-flex min-h-[46px] items-center gap-2 rounded-full bg-tinta px-6 text-[14.5px] font-extrabold text-white transition-colors hover:bg-tinta-70 disabled:opacity-40"
                    >
                      {r.estado === 'enviando' ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <Send aria-hidden className="h-4 w-4" />}
                      {faltam > 0 ? `Aguarde ${Math.floor(faltam / 60)}:${String(faltam % 60).padStart(2, '0')}` : 'Enviar'}
                    </button>
                    {iaLigada && (
                      <button
                        type="button"
                        onClick={() => gerarUma(id, Boolean(r.texto))}
                        disabled={ocupado || gerandoLote || automatico}
                        className="inline-flex min-h-[46px] items-center gap-1.5 rounded-full bg-white px-4 text-[13px] font-bold ring-1 ring-inset ring-zinc-200 transition-colors hover:bg-zinc-100 disabled:opacity-40"
                      >
                        {r.texto ? <RotateCcw aria-hidden className="h-4 w-4" /> : <Sparkles aria-hidden className="h-4 w-4" />}
                        {r.texto ? 'Outra abordagem' : 'Gerar'}
                      </button>
                    )}
                    <span className="ml-auto hidden text-[11.5px] font-semibold text-zinc-500 sm:inline">Ctrl + Enter envia</span>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* enviados nesta rodada */}
      {enviados.length > 0 && (
        <section className="rounded-[24px] bg-menta/60 px-5 py-4">
          <p className="text-[13px] font-extrabold text-emerald-950">Enviados agora</p>
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {enviados.map((id) => (
              <li key={id} className="inline-flex items-center gap-1.5 rounded-full bg-white/80 px-3 py-1.5 text-[12.5px] font-bold text-emerald-950">
                <Check aria-hidden className="h-3.5 w-3.5" /> {porId.get(id)?.nome}
                <span className="font-semibold text-emerald-800/80">
                  {rascunhos[id]?.contato ? `· salvo na agenda como “${rascunhos[id]?.contato}”` : '· não salvou na agenda'}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[12px] font-semibold text-emerald-900">Quem responder cai direto no robô.</p>
        </section>
      )}

      {/* não foram enviadas: descartados, não voltam para a fila */}
      {descartados.length > 0 && (
        <section className="rounded-[24px] bg-zinc-100 px-5 py-4">
          <p className="text-[13px] font-extrabold text-zinc-800">Não enviadas, descartadas</p>
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {descartados.map((id) => (
              <li key={id} title={rascunhos[id]?.erro || undefined} className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-[12.5px] font-bold text-zinc-700">
                <X aria-hidden className="h-3.5 w-3.5" /> {porId.get(id)?.nome}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[12px] font-semibold text-zinc-600">A mensagem não saiu, então o lead foi para Descartado e não aparece mais aqui.</p>
        </section>
      )}

      {/* 2. a fila: marcar quem vai receber */}
      {!itens.length ? (
        <div className="rounded-[24px] bg-zinc-50 px-6 py-12 text-center ring-1 ring-inset ring-zinc-200">
          <p className="text-[15px] font-extrabold">A fila está vazia</p>
          <p className="mt-1 text-[13px] text-zinc-600">Todo lead com celular já recebeu a primeira mensagem. Busque mais em Buscar leads.</p>
        </div>
      ) : (
        <section className="rounded-[24px] ring-1 ring-inset ring-zinc-200">
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-4">
            <div>
              <h2 className="text-[15px] font-extrabold">Escolha quem vai receber</h2>
              <p className="text-[12.5px] text-zinc-500">
                {disponiveis.length} na fila, o mais quente primeiro · hoje cabem mais {Math.max(0, restam - ativos.length)}
              </p>
            </div>
            <div className="flex gap-2">
              {[5, 10].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => marcarMaisQuentes(n)}
                  disabled={!disponiveis.length || ativos.length >= restam}
                  className="inline-flex min-h-[38px] items-center rounded-full bg-zinc-100 px-3.5 text-[12.5px] font-bold transition-colors hover:bg-zinc-200 disabled:opacity-40"
                >
                  Marcar {n} mais quentes
                </button>
              ))}
            </div>
          </div>
          <ul className="mt-3 divide-y divide-zinc-200">
            {disponiveis.map((l) => (
              <li key={l.id}>
                <label className="flex cursor-pointer items-center gap-3 px-5 py-3 transition-colors hover:bg-zinc-50">
                  <input
                    type="checkbox"
                    checked={false}
                    onChange={() => alternar(l.id)}
                    className="h-5 w-5 shrink-0 cursor-pointer rounded accent-[#0b0b0f]"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-extrabold">{l.nome}</span>
                    <span className="block truncate text-[12px] text-zinc-500">
                      {[l.ramo, l.cidade].filter(Boolean).join(' · ') || '—'}
                      {l.motivos[0] ? ` · ${l.motivos[0]}` : ''}
                    </span>
                  </span>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-bold ring-1 ring-inset ${CLASSE_NIVEL[l.temperatura]}`}>{ROTULO_NIVEL[l.temperatura]}</span>
                </label>
              </li>
            ))}
            {!disponiveis.length && <li className="px-5 py-6 text-center text-[13px] text-zinc-500">Todos os leads da fila já estão marcados.</li>}
          </ul>
        </section>
      )}
    </div>
  );
}
