'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { MOTIVOS_PERDA } from '@/lib/perda';
import type { Perdido } from '@/lib/placar';

/** os perdidos sem motivo, com a escolha ali mesmo: um clique e some da lista */
export default function SemMotivo({ itens }: { itens: Perdido[] }) {
  const router = useRouter();
  const [feitos, setFeitos] = useState<Set<string>>(new Set());
  const [erro, setErro] = useState<string | null>(null);
  const faltam = itens.filter((i) => !feitos.has(i.id));

  async function marcar(id: string, motivo: string) {
    if (!motivo) return;
    setErro(null);
    const r = await fetch('/api/leads/' + encodeURIComponent(id), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ motivoPerda: motivo }),
    });
    if (!r.ok) return setErro('Não consegui salvar. Tente de novo.');
    setFeitos((f) => new Set(f).add(id));
    router.refresh();
  }

  if (!faltam.length) return null;
  return (
    <div className="mt-5 rounded-[18px] bg-zinc-50 p-4">
      <h3 className="text-[13px] font-extrabold">Perdidos sem motivo ({faltam.length})</h3>
      <p className="mt-0.5 text-[12px] font-semibold text-zinc-500">Escolha o motivo de cada um. Quanto mais marcados, mais o Placar acerta.</p>
      {erro && <p className="mt-2 text-[12px] font-semibold text-red-600">{erro}</p>}
      <ul className="mt-3 grid gap-1.5">
        {faltam.map((i) => (
          <li key={i.id} className="flex flex-wrap items-center gap-2 rounded-[12px] bg-white px-3 py-2">
            <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{i.nome}</span>
            {i.quando && <span className="text-[11.5px] font-semibold text-zinc-400">{new Date(i.quando).toLocaleDateString('pt-BR')}</span>}
            <select
              aria-label={`Motivo de perda de ${i.nome}`}
              defaultValue=""
              onChange={(e) => marcar(i.id, e.target.value)}
              className="min-h-[34px] rounded-full border border-zinc-200 bg-white px-3 text-[12.5px] font-semibold"
            >
              <option value="" disabled>Escolher motivo…</option>
              {MOTIVOS_PERDA.map((m) => (
                <option key={m.id} value={m.id}>{m.rotulo}</option>
              ))}
            </select>
          </li>
        ))}
      </ul>
    </div>
  );
}
