'use client';

import { useState } from 'react';
import { X } from 'lucide-react';
import { MOTIVOS_PERDA } from '@/lib/perda';

/**
 * "Por que perdeu?" (03/12/2026): abre quando um lead vira Perdido/Descartado,
 * no painel ou no CRM. Um clique salva; "Pular" deixa sem motivo (o Placar
 * mostra os sem motivo para marcar depois). Salva sozinho, pela rota do lead.
 */
export default function MotivoPerda({
  leadId,
  nome,
  aoFechar,
  aoSalvar,
}: {
  leadId: string;
  nome: string;
  aoFechar: () => void;
  aoSalvar?: (motivo: string) => void;
}) {
  const [salvando, setSalvando] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  async function escolher(id: string) {
    setSalvando(id);
    setErro(null);
    try {
      const r = await fetch('/api/leads/' + encodeURIComponent(leadId), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ motivoPerda: id }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.ok === false) throw new Error(j.erro || 'Não consegui salvar o motivo.');
      aoSalvar?.(id);
      aoFechar();
    } catch (e) {
      setErro((e as Error).message);
      setSalvando(null);
    }
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-tinta/40 p-4" onClick={aoFechar}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="motivo-perda-titulo"
        className="w-full max-w-md overflow-hidden rounded-[24px] bg-white shadow-[0_24px_60px_rgba(11,11,15,0.25)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-zinc-200 px-6 py-4">
          <div>
            <h2 id="motivo-perda-titulo" className="text-[15px] font-semibold leading-tight tracking-tight">
              Por que perdeu?
            </h2>
            <p className="mt-0.5 text-[12px] text-zinc-500">
              {nome}. Isso entra no Placar e mostra qual objeção mais derruba venda.
            </p>
          </div>
          <button
            type="button"
            onClick={aoFechar}
            aria-label="Fechar"
            className="shrink-0 rounded-full px-2 py-1 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-700"
          >
            <X aria-hidden className="h-4 w-4" />
          </button>
        </div>
        <div className="grid gap-1.5 p-4">
          {MOTIVOS_PERDA.map((m) => (
            <button
              key={m.id}
              type="button"
              disabled={salvando !== null}
              onClick={() => escolher(m.id)}
              className="min-h-[42px] rounded-[14px] border border-zinc-200 px-4 text-left text-[13px] font-semibold transition hover:border-tinta hover:bg-zinc-50 disabled:opacity-50"
            >
              {salvando === m.id ? 'Salvando…' : m.rotulo}
            </button>
          ))}
          {erro && <p className="px-1 pt-1 text-[12px] font-semibold text-red-600">{erro}</p>}
          <button type="button" onClick={aoFechar} className="mt-1 min-h-[40px] text-[12px] font-bold text-zinc-500 hover:text-tinta">
            Pular (marco depois no Placar)
          </button>
        </div>
      </div>
    </div>
  );
}
