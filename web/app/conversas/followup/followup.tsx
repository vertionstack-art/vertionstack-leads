'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Check, ExternalLink, Loader2, Play, Square } from 'lucide-react';
import type { ItemFollowup } from '@/lib/followup';

/**
 * A tela do follow-up (03/12/2026). Todos os leads da lista vêm marcados;
 * "Iniciar follow-up" passa um por um: a IA escreve (com um jeito diferente
 * de cada vez e a dor do ramo), o servidor confere se não ficou parecido com
 * outro follow-up recente e manda. Entre um envio e outro, espera de 1 a 3
 * minutos sorteada, e uma pausa de 10 a 25 min a cada 5 a 7 envios (tarefa de
 * 04/12: no máximo 10 por hora). Quando o servidor pede para esperar (um
 * envio por vez, teto da hora), espera e tenta de novo o mesmo texto. Roda
 * neste navegador: fechar a aba para o follow-up.
 */

type Estado = 'espera' | 'escrevendo' | 'enviando' | 'enviado' | 'pulado' | 'erro';

interface Linha {
  estado: Estado;
  texto?: string;
  motivo?: string;
}

class ErroChamada extends Error {
  constructor(msg: string, public status: number, public liberaEm: string | null = null) {
    super(msg);
  }
}

async function chamar(url: string, body: unknown) {
  let r: Response;
  try {
    r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new ErroChamada('Sem conexão com o servidor.', 0);
  }
  const j = await r.json().catch(() => ({ ok: false }));
  if (!j.ok) throw new ErroChamada(j.erro || 'Não deu certo.', r.status, typeof j.liberaEm === 'string' ? j.liberaEm : null);
  return j;
}

const base = (id: string) => `/api/conversa/${encodeURIComponent(id)}`;
const sorteio = (min: number, max: number) => min + Math.random() * (max - min);
/** quantos ms faltam até `iso` (no mínimo meio segundo) */
const msAte = (iso: string) => Math.max(500, new Date(iso).getTime() - Date.now());
const ORDEM = ['1º', '2º', '3º'];

/** espera `ms`, avisando o fim previsto (e null no fim); sai antes se deveParar() */
async function aguardar(ms: number, aviso: (ate: number | null) => void, deveParar: () => boolean) {
  const ate = Date.now() + ms;
  aviso(ate);
  while (Date.now() < ate && !deveParar()) await new Promise((r) => setTimeout(r, Math.min(250, Math.max(1, ate - Date.now()))));
  aviso(null);
}

function quando(iso: string) {
  const d = new Date(iso);
  const dias = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86_400_000);
  return dias === 1 ? 'ontem' : `há ${dias} dias`;
}

export default function FollowUp({
  itens,
  enviadosHoje,
  limite,
  whatsappLigado,
  iaLigada,
  foraDaJanela,
}: {
  itens: ItemFollowup[];
  enviadosHoje: number;
  limite: number;
  whatsappLigado: boolean;
  iaLigada: boolean;
  /** fora de seg a sex, 9h às 18h: o follow-up nem começa */
  foraDaJanela: boolean;
}) {
  const [fonte, setFonte] = useState<'todos' | 'google' | 'receita'>('todos');
  const [desmarcados, setDesmarcados] = useState<Set<string>>(new Set());
  const [linhas, setLinhas] = useState<Record<string, Linha>>({});
  const [hoje, setHoje] = useState(enviadosHoje);
  const [rodando, setRodando] = useState(false);
  const [passo, setPasso] = useState<string | null>(null);
  const [espera, setEspera] = useState<{ ate: number; motivo: string } | null>(null);
  const [relogio, setRelogio] = useState(() => Date.now());
  const [relatorio, setRelatorio] = useState<string[]>([]);
  const parar = useRef(false);

  useEffect(() => {
    if (!espera) return;
    const t = setInterval(() => setRelogio(Date.now()), 100);
    return () => clearInterval(t);
  }, [espera]);

  const visiveis = itens.filter((i) => fonte === 'todos' || i.fonte === fonte);
  const marcados = visiveis.filter((i) => !desmarcados.has(i.id) && !['enviado', 'pulado'].includes(linhas[i.id]?.estado || ''));
  const restam = Math.max(0, limite - hoje);
  const bloqueio = !whatsappLigado
    ? 'O WhatsApp não está conectado. Conecte em Conversas → Conectar WhatsApp.'
    : foraDaJanela
      ? 'Fora do horário de envio. O follow-up sai das 9h às 18h, em dia útil (horário de Brasília).'
      : !iaLigada
      ? 'A IA está desligada agora.'
      : restam === 0
        ? `Já saíram ${limite} follow-ups hoje. Amanhã libera de novo.`
        : null;

  const mudar = (id: string, l: Linha) => setLinhas((x) => ({ ...x, [id]: l }));
  const anota = (t: string) => setRelatorio((r) => [...r.slice(-60), t]);

  async function esperar(ms: number, motivo: string) {
    await aguardar(ms, (ate) => setEspera(ate ? { ate, motivo } : null), () => parar.current);
  }

  /**
   * Manda um follow-up já escrito. 'ok' = foi; 'esperou' = o servidor pediu
   * para esperar (um envio por vez, teto da hora) e a espera já passou: tenta
   * de novo; 'outro' = parecido demais (409), escrever outro; 'falhou' = desiste deste.
   */
  async function mandarUm(item: ItemFollowup, texto: string, ideia: string | null): Promise<'ok' | 'esperou' | 'outro' | 'falhou'> {
    mudar(item.id, { estado: 'enviando', texto });
    setPasso(`Enviando para ${item.nome}…`);
    try {
      await chamar(`${base(item.id)}/enviar`, { texto, passo: 'followup', origemIa: 'copiloto:followup', ideia });
      mudar(item.id, { estado: 'enviado', texto });
      setHoje((h) => h + 1);
      anota(`✓ ${item.nome}`);
      return 'ok';
    } catch (e) {
      const st = e instanceof ErroChamada ? e.status : 0;
      const msg = (e as Error).message;
      if (st === 429 && e instanceof ErroChamada && e.liberaEm) {
        const ms = msAte(e.liberaEm);
        anota(`${item.nome}: ${msg} Esperando.`);
        // uns segundos sorteados a mais: chegar no segundo exato da liberação é ritmo de robô
        await esperar(ms + sorteio(5_000, 25_000), 'o servidor pediu para esperar');
        return parar.current ? 'falhou' : 'esperou';
      }
      if (st === 409) {
        anota(`${item.nome}: ${msg} Escrevendo outro…`);
        return 'outro';
      }
      mudar(item.id, { estado: 'erro', texto, motivo: msg });
      if (st === 429 || st === 503 || st === 0 || st === 403) {
        anota(st === 403 ? `${item.nome}: ${msg}` : `Parei: ${msg}`);
        if (st !== 403) parar.current = true;
        return 'falhou';
      }
      anota(`${item.nome}: não foi (${msg}).`);
      return 'falhou';
    }
  }

  async function iniciar() {
    if (rodando || bloqueio) return;
    parar.current = false;
    setRodando(true);
    setRelatorio([]);
    const fila = [...marcados];
    const loteTextos: string[] = [];
    const loteJeitos: string[] = [];
    let feitos = hoje;
    let desdePausa = 0;
    let proximaPausa = Math.round(sorteio(5, 7));

    for (let k = 0; k < fila.length; k++) {
      if (parar.current) break;
      if (feitos >= limite) {
        anota(`Chegou ao limite de ${limite} follow-ups de hoje. Parei.`);
        break;
      }
      const item = fila[k];
      let tentativas = 0;
      let enviado = false;
      /** texto já escrito que o servidor mandou esperar: na volta, tenta o mesmo, sem gastar IA */
      let pronto: { texto: string; ideia: string | null } | null = null;
      while (!parar.current) {
        if (pronto) {
          const p: { texto: string; ideia: string | null } = pronto;
          pronto = null;
          const r = await mandarUm(item, p.texto, p.ideia);
          if (r === 'ok') { enviado = true; loteTextos.push(p.texto); break; }
          if (r === 'esperou') { pronto = p; continue; }
          if (r === 'outro' && tentativas < 3) { tentativas++; continue; }
          break;
        }
        // 1. a IA escreve
        mudar(item.id, { estado: 'escrevendo' });
        setPasso(`Escrevendo o follow-up para ${item.nome}…`);
        let texto = '';
        let ideia: string | null = null;
        try {
          const pedido = { tarefa: 'followup', followupNumero: item.feitos + 1, lote: loteTextos, variacoesLote: loteJeitos };
          let j;
          try {
            j = await chamar(`${base(item.id)}/copiloto`, pedido);
          } catch (e) {
            // IA no limite ou fora do ar: manda a mensagem da biblioteca como está
            if (e instanceof ErroChamada && (e.status === 429 || e.status >= 500)) {
              anota(`${item.nome}: a IA não respondeu, usei a mensagem da biblioteca.`);
              j = await chamar(`${base(item.id)}/copiloto`, { ...pedido, soBase: true });
            } else throw e;
          }
          if (j.resposta?.acao !== 'escrever' || !String(j.resposta?.mensagem || '').trim()) {
            mudar(item.id, { estado: 'pulado', motivo: j.resposta?.leitura || j.resposta?.por_que || 'A IA achou melhor não mandar agora.' });
            anota(`${item.nome}: a IA achou melhor não mandar (${j.resposta?.leitura || 'sem motivo'}). Pulei.`);
            break;
          }
          texto = String(j.resposta.mensagem).trim();
          ideia = j.variacao?.id || null;
          if (ideia) loteJeitos.push(ideia);
        } catch (e) {
          mudar(item.id, { estado: 'erro', motivo: (e as Error).message });
          anota(`${item.nome}: a IA não conseguiu escrever (${(e as Error).message}). Pulei.`);
          break;
        }
        // 2. manda
        const r = await mandarUm(item, texto, ideia);
        if (r === 'ok') { enviado = true; loteTextos.push(texto); break; }
        if (r === 'esperou') { pronto = { texto, ideia }; continue; }
        if (r === 'outro' && tentativas < 3) { tentativas++; continue; }
        break;
      }
      if (enviado) feitos++;
      setPasso(null);
      // a espera antes do próximo: 1 a 3 min, e uma pausa de 10 a 25 min a cada 5 a 7 envios
      if (parar.current || k + 1 >= fila.length) continue;
      if (enviado) {
        desdePausa++;
        if (desdePausa >= proximaPausa) {
          desdePausa = 0;
          proximaPausa = Math.round(sorteio(5, 7));
          await esperar(sorteio(600_000, 1_500_000), 'pausa maior, como gente faz');
        } else {
          await esperar(sorteio(60_000, 180_000), 'antes do próximo');
        }
      } else {
        await esperar(sorteio(3_000, 8_000), 'antes do próximo');
      }
    }
    setPasso(null);
    setEspera(null);
    setRodando(false);
    anota(parar.current ? 'Follow-up parado.' : 'Follow-up terminado.');
  }

  const contagem = { todos: itens.length, google: itens.filter((i) => i.fonte === 'google').length, receita: itens.filter((i) => i.fonte === 'receita').length };
  const faltam = espera ? Math.max(0, (espera.ate - relogio) / 1000) : 0;

  return (
    <div className="mt-8 space-y-5">
      <section className="rounded-[24px] bg-manteiga p-5">
        <p className="flex items-baseline gap-2">
          <span className="text-[34px] font-extrabold leading-none tracking-[-0.03em] tabular-nums">{hoje}</span>
          <span className="text-[14px] font-bold text-zinc-700">de {limite} follow-ups hoje</span>
        </p>
        <p className="mt-2 text-[13px] text-zinc-700">
          Entra quem recebeu mensagem sua num dia anterior e <b>nunca respondeu</b> (resposta automática do WhatsApp Business não conta). Espera entre os follow-ups de cada lead: 1 dia, depois 2, depois 4. Depois do 3º, o lead sai daqui.
        </p>
      </section>

      <section className="rounded-[24px] bg-white p-5 ring-1 ring-inset ring-zinc-200 md:p-6">
        <div className="flex flex-wrap items-center gap-2">
          <nav aria-label="Origem dos leads" className="inline-flex gap-1.5 rounded-full bg-zinc-100 p-1.5">
            {(
              [
                ['todos', 'Todos'],
                ['google', 'Google Maps'],
                ['receita', 'Receita (CNAE)'],
              ] as const
            ).map(([f, r]) => (
              <button
                key={f}
                type="button"
                disabled={rodando}
                onClick={() => setFonte(f)}
                aria-pressed={fonte === f}
                className={`inline-flex min-h-[38px] items-center gap-2 rounded-full px-4 text-[13px] font-extrabold transition-colors ${fonte === f ? 'bg-tinta text-white' : 'text-zinc-600 hover:text-tinta'}`}
              >
                {r} <span className={`tabular-nums text-[12px] ${fonte === f ? 'text-white/70' : 'text-zinc-400'}`}>{contagem[f]}</span>
              </button>
            ))}
          </nav>
          <button
            type="button"
            onClick={rodando ? () => (parar.current = true) : iniciar}
            disabled={!rodando && (!marcados.length || Boolean(bloqueio))}
            className={`ml-auto inline-flex min-h-[46px] items-center gap-2 rounded-full px-6 text-[14px] font-bold text-white transition-colors disabled:bg-zinc-300 ${rodando ? 'bg-red-700 hover:bg-red-800' : 'bg-roxo-700 hover:bg-roxo-800'}`}
          >
            {rodando ? <Square aria-hidden className="h-4 w-4" /> : <Play aria-hidden className="h-4 w-4" />}
            {rodando ? 'Parar' : `Iniciar follow-up (${Math.min(marcados.length, restam)})`}
          </button>
        </div>
        {bloqueio && <p className="mt-3 rounded-[14px] bg-rosa px-4 py-2.5 text-[13px] font-semibold text-red-950">{bloqueio}</p>}

        {(rodando || relatorio.length > 0) && (
          <div className="mt-4 rounded-[16px] bg-tinta p-4 text-[12.5px] text-zinc-100" aria-live="polite">
            {passo && (
              <p className="flex items-center gap-2 font-semibold">
                <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> {passo}
              </p>
            )}
            {espera && (
              <p className="font-semibold">
                Esperando {faltam.toFixed(1)} s ({espera.motivo})
              </p>
            )}
            <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap font-mono text-[12px] text-zinc-300">{relatorio.join('\n')}</pre>
          </div>
        )}

        {!visiveis.length ? (
          <p className="mt-5 text-[13.5px] text-zinc-600">Ninguém precisa de follow-up agora. Quem recebeu mensagem hoje entra aqui a partir de amanhã.</p>
        ) : (
          <ul className="mt-5 space-y-2">
            {visiveis.map((i) => {
              const l = linhas[i.id];
              const marcado = !desmarcados.has(i.id);
              return (
                <li key={i.id} className={`rounded-[18px] p-4 ring-1 ring-inset ${l?.estado === 'enviado' ? 'bg-menta ring-emerald-200' : 'bg-white ring-zinc-200'}`}>
                  <div className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      checked={marcado}
                      disabled={rodando || l?.estado === 'enviado'}
                      onChange={() =>
                        setDesmarcados((d) => {
                          const n = new Set(d);
                          if (n.has(i.id)) n.delete(i.id);
                          else n.add(i.id);
                          return n;
                        })
                      }
                      aria-label={`Incluir ${i.nome}`}
                      className="mt-1 h-5 w-5 shrink-0 accent-roxo-700"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="text-[15px] font-extrabold">{i.nome}</span>
                        <span className="rounded-full bg-manteiga px-2 py-0.5 text-[11.5px] font-bold text-amber-900">{ORDEM[i.feitos]} follow-up</span>
                        <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[11.5px] font-bold text-zinc-600">{i.fonte === 'receita' ? 'Receita' : 'Google'}</span>
                        <Link href={`/conversa/${encodeURIComponent(i.id)}`} className="inline-flex items-center gap-1 text-[12px] font-semibold text-zinc-500 hover:text-tinta">
                          conversa <ExternalLink aria-hidden className="h-3 w-3" />
                        </Link>
                      </div>
                      <p className="mt-0.5 text-[12.5px] text-zinc-500">
                        {[i.ramo, i.cidade].filter(Boolean).join(' · ')} · última mensagem {quando(i.ultimaEm)}
                      </p>
                      <p className="mt-2 line-clamp-2 text-[12.5px] italic text-zinc-500">“{i.ultimaTexto}”</p>
                      {l?.texto && (
                        <p className="mt-2 rounded-[12px] bg-white/70 px-3 py-2 text-[13.5px] ring-1 ring-inset ring-zinc-200">
                          {l.estado === 'enviado' && <Check aria-hidden className="mr-1 inline h-4 w-4 text-emerald-700" />}
                          {l.texto}
                        </p>
                      )}
                      {l && ['escrevendo', 'enviando'].includes(l.estado) && (
                        <p className="mt-2 inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-zinc-600">
                          <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" /> {l.estado === 'escrevendo' ? 'escrevendo…' : 'enviando…'}
                        </p>
                      )}
                      {l?.motivo && <p className={`mt-1.5 text-[12.5px] font-semibold ${l.estado === 'erro' ? 'text-red-700' : 'text-zinc-500'}`}>{l.motivo}</p>}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
