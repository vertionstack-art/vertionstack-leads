'use client';

import { useRef, useState } from 'react';
import { Building2, Check, Loader2, MessageCircle, X } from 'lucide-react';

/**
 * Importar uma lista de CNPJs (02/12/2026). Cole os números (de qualquer
 * jeito: com ou sem pontos, um por linha, separados por vírgula, uma coluna
 * copiada do Excel) ou escolha um arquivo .csv/.txt. A ferramenta consulta
 * um de cada vez na Receita (BrasilAPI), com intervalo de 1,5 a 3 s, porque
 * a BrasilAPI pede uso "de pessoa real", e cria o lead com o contato que vier.
 */

type Resultado = 'novo' | 'atualizado' | 'repetido' | 'baixada' | 'sem_contato' | 'erro';

interface Linha {
  cnpj: string;
  resultado: Resultado;
  nome?: string;
  telefone?: string | null;
  whatsapp?: string | null;
  socio?: string | null;
  atividade?: string | null;
  erro?: string;
}

const ROTULO: Record<Resultado, string> = {
  novo: 'Novo lead',
  atualizado: 'Já era lead, completei',
  repetido: 'Já estava na lista',
  baixada: 'Empresa baixada/inativa, não entrou',
  sem_contato: 'Entrou, mas sem telefone',
  erro: 'Não consegui consultar',
};

/** acha CNPJs em qualquer texto: 14 dígitos, com ou sem máscara */
function extrairCnpjs(texto: string): string[] {
  const achados = texto.match(/\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}/g) || [];
  return [...new Set(achados.map((c) => c.replace(/\D/g, '')).filter((c) => c.length === 14))];
}

export default function ImportarCnpjs() {
  const [texto, setTexto] = useState('');
  const [linhas, setLinhas] = useState<Linha[]>([]);
  const [rodando, setRodando] = useState(false);
  const parar = useRef(false);
  const arquivo = useRef<HTMLInputElement>(null);
  const cnpjs = extrairCnpjs(texto);

  async function lerArquivo(f: File | undefined) {
    if (!f) return;
    setTexto(await f.text());
  }

  async function importar() {
    if (!cnpjs.length || rodando) return;
    parar.current = false;
    setRodando(true);
    setLinhas([]);
    for (let i = 0; i < cnpjs.length; i++) {
      if (parar.current) break;
      const cnpj = cnpjs[i];
      let linha: Linha;
      try {
        const r = await fetch('/api/leads/cnpj', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cnpj }) });
        const j = await r.json().catch(() => ({ ok: false }));
        if (r.status === 429) {
          // limite de consultas por minuto: espera e tenta o mesmo de novo
          await new Promise((x) => setTimeout(x, 30_000));
          i--;
          continue;
        }
        linha = j.ok
          ? { cnpj, resultado: j.resultado, nome: j.lead?.nome, telefone: j.lead?.telefone, whatsapp: j.lead?.whatsapp, socio: j.lead?.socio, atividade: j.lead?.atividade }
          : { cnpj, resultado: 'erro', erro: j.erro || 'Falhou.' };
      } catch {
        linha = { cnpj, resultado: 'erro', erro: 'Sem conexão.' };
      }
      setLinhas((l) => [...l, linha]);
      // quem já estava na lista não consultou a Receita: não precisa esperar
      if (linha.resultado !== 'repetido' && i < cnpjs.length - 1) await new Promise((x) => setTimeout(x, 1500 + Math.random() * 1500));
    }
    setRodando(false);
  }

  const conta = (r: Resultado) => linhas.filter((l) => l.resultado === r).length;
  const comZap = linhas.filter((l) => l.whatsapp && (l.resultado === 'novo' || l.resultado === 'atualizado')).length;

  return (
    <section className="mt-9 rounded-[24px] border border-zinc-200 p-6">
      <h2 className="flex items-center gap-2 text-[17px] font-extrabold">
        <Building2 aria-hidden className="h-5 w-5" /> Importar lista de CNPJ
      </h2>
      <p className="mt-1 text-[13px] leading-relaxed text-zinc-600">
        Cole os CNPJs (com ou sem pontos, um por linha ou copiados de uma coluna do Excel) ou escolha um arquivo. A ferramenta consulta cada um na Receita Federal e cria o lead com
        nome, telefone, e-mail, endereço, ramo e sócios. Empresa baixada ou inativa fica de fora.
      </p>

      <textarea
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        disabled={rodando}
        rows={5}
        placeholder={'12.345.678/0001-95\n98765432000110\n…'}
        aria-label="Lista de CNPJs"
        className="mt-4 w-full resize-y rounded-[16px] bg-zinc-50 px-4 py-3 font-mono text-[13px] outline-none ring-1 ring-inset ring-zinc-200 focus:ring-2 focus:ring-roxo-200 disabled:opacity-60"
      />
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input ref={arquivo} type="file" accept=".csv,.txt,text/csv,text/plain" className="sr-only" onChange={(e) => lerArquivo(e.target.files?.[0])} />
        <button
          type="button"
          onClick={() => arquivo.current?.click()}
          disabled={rodando}
          className="inline-flex min-h-[44px] items-center rounded-full bg-white px-5 text-[13.5px] font-bold ring-1 ring-inset ring-zinc-200 hover:bg-zinc-100 disabled:opacity-40"
        >
          Escolher arquivo
        </button>
        <button
          type="button"
          onClick={rodando ? () => (parar.current = true) : importar}
          disabled={!rodando && !cnpjs.length}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-tinta px-6 text-[13.5px] font-bold text-white transition-colors hover:bg-tinta-70 disabled:bg-zinc-300"
        >
          {rodando ? <X aria-hidden className="h-4 w-4" /> : <Building2 aria-hidden className="h-4 w-4" />}
          {rodando ? `Parar (${linhas.length} de ${cnpjs.length})` : cnpjs.length ? `Importar ${cnpjs.length} CNPJ${cnpjs.length === 1 ? '' : 's'}` : 'Cole os CNPJs acima'}
        </button>
        {rodando && (
          <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-zinc-600">
            <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> um a cada 2 a 3 segundos
          </span>
        )}
      </div>

      {linhas.length > 0 && (
        <div className="mt-5">
          <p className="text-[13px] font-semibold text-zinc-700" aria-live="polite">
            <b className="tabular-nums">{conta('novo')}</b> novos · {conta('atualizado')} completados · {conta('repetido')} já estavam · {conta('sem_contato')} sem telefone ·{' '}
            {conta('baixada')} inativas · {conta('erro')} com erro · <b className="tabular-nums">{comZap}</b> com WhatsApp (vão para a Fila de abordagem)
          </p>
          <ul className="mt-3 max-h-80 space-y-1 overflow-auto rounded-[16px] bg-zinc-50 p-2 text-[12.5px]">
            {linhas.map((l) => (
              <li key={l.cnpj} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 rounded-[12px] bg-white px-3 py-2 ring-1 ring-inset ring-zinc-100">
                <span className="font-mono text-zinc-500">{l.cnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')}</span>
                <span className="font-bold">{l.nome || '—'}</span>
                {l.whatsapp ? (
                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-800">
                    <MessageCircle aria-hidden className="h-3.5 w-3.5" /> {l.telefone}
                  </span>
                ) : (
                  l.telefone && <span className="text-zinc-600">{l.telefone} (fixo)</span>
                )}
                {l.socio && <span className="text-zinc-500">sócio: {l.socio}</span>}
                <span className={`ml-auto font-semibold ${l.resultado === 'novo' ? 'text-emerald-800' : l.resultado === 'erro' || l.resultado === 'baixada' ? 'text-red-700' : 'text-zinc-600'}`}>
                  {l.resultado === 'novo' && <Check aria-hidden className="mr-1 inline h-3.5 w-3.5" />}
                  {l.erro || ROTULO[l.resultado]}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
