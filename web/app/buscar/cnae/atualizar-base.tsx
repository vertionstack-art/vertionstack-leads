'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';

/**
 * Painel "Base da Receita": mostra o mês em uso, o mês mais novo que a
 * Receita publicou e o botão que dispara a atualização no PC
 * (C:\cnpj-leads\atualizar-mes.ps1). Enquanto roda, mostra o log ao vivo.
 */

interface Estado {
  rodando: boolean;
  mesNaReceita: string | null;
  log: { quando: string; linhas: string[] } | null;
}

const mesBr = (m: string | null) => {
  if (!m) return '—';
  const [a, n] = m.split('-');
  return `${['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'][Number(n) - 1]}/${a}`;
};

export default function AtualizarBase({ mesAtual }: { mesAtual: string | null }) {
  const [estado, setEstado] = useState<Estado | null>(null);
  const [verLog, setVerLog] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [pedindo, setPedindo] = useState(false);

  const ler = useCallback(async () => {
    const j = await fetch('/api/cnae/atualizar')
      .then((r) => r.json())
      .catch(() => null);
    if (j?.ok) setEstado(j);
  }, []);

  useEffect(() => {
    const primeira = setTimeout(ler, 0);
    // enquanto roda, acompanha a cada 5 s; parado, só a cada minuto
    const t = setInterval(ler, estado?.rodando ? 5000 : 60_000);
    return () => {
      clearTimeout(primeira);
      clearInterval(t);
    };
  }, [ler, estado?.rodando]);

  async function atualizar() {
    setPedindo(true);
    setErro(null);
    const r = await fetch('/api/cnae/atualizar', { method: 'POST' });
    const j = await r.json().catch(() => ({ ok: false, erro: 'Falhou.' }));
    setPedindo(false);
    if (!j.ok) setErro(j.erro || 'Não consegui iniciar.');
    setVerLog(true);
    setTimeout(ler, 2500);
  }

  const novo = estado?.mesNaReceita && mesAtual && estado.mesNaReceita > mesAtual;
  const rodando = Boolean(estado?.rodando);
  const linhas = estado?.log?.linhas || [];

  return (
    <section className="rounded-[24px] bg-white p-5 ring-1 ring-inset ring-zinc-200 md:p-6">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-[12px] font-bold uppercase tracking-wide text-zinc-500">Base da Receita</h2>
          <p className="mt-1 text-[14px]">
            Em uso: <b>{mesBr(mesAtual)}</b>
            {estado?.mesNaReceita && (
              <>
                {' '}
                · Mais nova na Receita: <b className={novo ? 'text-roxo-700' : ''}>{mesBr(estado.mesNaReceita)}</b>
                {novo ? ' (tem atualização)' : ' (você está em dia)'}
              </>
            )}
          </p>
          <p className="mt-0.5 text-[12.5px] text-zinc-500">Atualiza sozinha todo dia 15 de madrugada. A busca continua funcionando enquanto a base nova carrega.</p>
        </div>
        <button
          type="button"
          onClick={atualizar}
          disabled={rodando || pedindo}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-tinta px-5 text-[13.5px] font-bold text-white hover:bg-tinta-70 disabled:bg-zinc-300"
        >
          {rodando || pedindo ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <RefreshCw aria-hidden className="h-4 w-4" />}
          {rodando ? 'Atualizando…' : 'Atualizar base'}
        </button>
      </div>
      {erro && <p className="mt-3 text-[13px] font-semibold text-red-700">{erro}</p>}
      {(rodando || verLog) && linhas.length > 0 && (
        <pre aria-live="polite" className="mt-4 max-h-72 overflow-auto whitespace-pre-wrap rounded-[16px] bg-tinta p-4 font-mono text-[12px] leading-relaxed text-zinc-100">
          {linhas.join('\n')}
        </pre>
      )}
      {!rodando && !verLog && linhas.length > 0 && (
        <button type="button" onClick={() => setVerLog(true)} className="mt-2 text-[12.5px] font-semibold text-zinc-600 underline">
          Ver o registro da última atualização
        </button>
      )}
    </section>
  );
}
