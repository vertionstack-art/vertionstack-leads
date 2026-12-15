'use client';

import { useState } from 'react';
import { Check, ExternalLink, MapPin, X } from 'lucide-react';

/**
 * Botão "Achar no Google Maps" dos leads da Receita (busca por CNAE ou lista
 * de CNPJ). O servidor pesquisa no Maps pelo Chrome do PC, sem gastar a API
 * do Google (lib/maps-navegador), e mostra lado a lado o que a Receita diz e
 * o que o Google mostra. Nada entra no lead sem o Lucas clicar em "Juntar".
 */

interface Comercio {
  id: string;
  nome: string;
  endereco: string | null;
  telefone: string | null;
  site: string | null;
  nota: number | null;
  avaliacoes: number | null;
  mapsUrl: string | null;
  tipo: string | null;
}

interface Candidato {
  comercio: Comercio;
  por: string | null;
}

interface Receita {
  razaoSocial?: string | null;
  nomeFantasia?: string | null;
  telefones?: string[];
  endereco?: string | null;
  municipio?: string | null;
  uf?: string | null;
}

function ler(v: unknown): Receita | null {
  try {
    const r = typeof v === 'string' ? JSON.parse(v) : v;
    return r && typeof r === 'object' ? (r as Receita) : null;
  } catch {
    return null;
  }
}

const titulo = (s: string) => s.toLowerCase().replace(/(^|\s)\p{L}/gu, (m) => m.toUpperCase());

function Comparacao({ receita, c }: { receita: Receita | null; c: Comercio }) {
  const linhas: [string, string | null, string | null][] = [
    ['Nome', receita ? titulo(receita.nomeFantasia || receita.razaoSocial || '') || null : null, c.nome],
    ['Endereço', receita?.endereco ? titulo(receita.endereco) : null, c.endereco],
    ['Telefone', receita?.telefones?.length ? receita.telefones.join(' · ') : null, c.telefone],
    ['Site', null, c.site],
    ['Google', null, c.nota !== null ? `nota ${String(c.nota).replace('.', ',')}${c.avaliacoes ? ` · ${c.avaliacoes} avaliações` : ''}` : 'sem avaliações'],
    ['Ramo no Google', null, c.tipo],
  ];
  return (
    <table className="mt-2 w-full border-separate border-spacing-y-1 text-[12px]">
      <thead>
        <tr className="text-left text-[11px] uppercase tracking-wide text-zinc-500">
          <th className="w-[92px] font-bold" />
          <th className="pr-2 font-bold">Receita</th>
          <th className="font-bold">Google Maps</th>
        </tr>
      </thead>
      <tbody>
        {linhas
          .filter(([, a, b]) => a || b)
          .map(([rotulo, a, b]) => (
            <tr key={rotulo} className="align-top">
              <td className="pr-2 font-bold text-tinta">{rotulo}</td>
              <td className="pr-2 text-zinc-600">{a || '—'}</td>
              <td className="break-words text-tinta">{b || '—'}</td>
            </tr>
          ))}
      </tbody>
    </table>
  );
}

export default function AcharNoMaps({ leadId, cnpj, aoJuntar }: { leadId: string; cnpj: unknown; aoJuntar: () => void }) {
  const receita = ler(cnpj);
  const [estado, setEstado] = useState<'parado' | 'procurando' | 'resultado' | 'juntando' | 'pronto'>('parado');
  const [erro, setErro] = useState<string | null>(null);
  const [candidatos, setCandidatos] = useState<Candidato[]>([]);
  const [aviso, setAviso] = useState<string | null>(null);

  async function chamar(corpo: object) {
    const r = await fetch(`/api/leads/${encodeURIComponent(leadId)}/maps`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(corpo),
    });
    const j = await r.json().catch(() => ({ ok: false, erro: 'Resposta inválida do servidor.' }));
    if (!j.ok) throw new Error(j.erro || 'Algo deu errado.');
    return j;
  }

  async function procurar() {
    setErro(null);
    setEstado('procurando');
    try {
      const j = await chamar({ acao: 'procurar' });
      setCandidatos(j.candidatos || []);
      setEstado('resultado');
    } catch (e) {
      setErro((e as Error).message);
      setEstado('parado');
    }
  }

  async function juntar(c: Comercio) {
    setErro(null);
    setEstado('juntando');
    try {
      const j = await chamar({ acao: 'juntar', comercio: c });
      setAviso(
        j.trocouTelefone
          ? 'Dados do Google juntados ao lead, com o telefone completo do Google.'
          : 'Dados do Google juntados ao lead. O telefone da Receita foi mantido.',
      );
      setEstado('pronto');
      aoJuntar();
    } catch (e) {
      setErro((e as Error).message);
      setEstado('resultado');
    }
  }

  const achado = candidatos.find((c) => c.por);
  const outros = candidatos.filter((c) => c !== achado);

  return (
    <div className="mt-2 rounded-2xl border border-zinc-200 px-3.5 py-2.5 text-[12.5px]">
      {estado === 'parado' && (
        <button
          type="button"
          onClick={procurar}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-tinta px-3.5 text-[12.5px] font-bold text-white hover:bg-tinta-70"
        >
          <MapPin aria-hidden className="h-3.5 w-3.5" /> Achar no Google Maps
        </button>
      )}
      {estado === 'parado' && !erro && (
        <p className="mt-1.5 text-[11.5px] text-zinc-500">Procura a empresa no Maps pelo nome e endereço da Receita. Não gasta a cota da busca.</p>
      )}
      {estado === 'procurando' && (
        <p role="status" className="font-semibold text-tinta">
          Procurando no Google Maps… pode levar até meio minuto.
        </p>
      )}
      {erro && (
        <p role="alert" className="mt-1.5 font-semibold text-red-700">
          {erro}
        </p>
      )}

      {(estado === 'resultado' || estado === 'juntando') && (
        <div>
          {achado ? (
            <div>
              <p className="flex items-center gap-1.5 font-bold text-tinta">
                <Check aria-hidden className="h-4 w-4 text-green-700" /> Achei a empresa no Google Maps
              </p>
              <p className="text-[11.5px] text-zinc-600">Bateu: {achado.por}. Confira antes de juntar.</p>
              <Comparacao receita={receita} c={achado.comercio} />
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={estado === 'juntando'}
                  onClick={() => juntar(achado.comercio)}
                  className="min-h-[36px] rounded-full bg-tinta px-3.5 text-[12.5px] font-bold text-white hover:bg-tinta-70 disabled:opacity-60"
                >
                  {estado === 'juntando' ? 'Juntando…' : 'É ela: juntar ao lead'}
                </button>
                {achado.comercio.mapsUrl && (
                  <a href={achado.comercio.mapsUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-bold text-roxo-700 hover:underline">
                    Ver no Maps <ExternalLink aria-hidden className="h-3 w-3" />
                  </a>
                )}
              </div>
            </div>
          ) : (
            <p className="flex items-center gap-1.5 font-bold text-tinta">
              <X aria-hidden className="h-4 w-4 text-zinc-500" />
              {candidatos.length ? 'Não achei com certeza. Os mais parecidos que o Google mostrou:' : 'Não achei esta empresa no Google Maps.'}
            </p>
          )}

          {outros.length > 0 && (
            <details className="mt-2" open={!achado}>
              <summary className="cursor-pointer font-bold text-zinc-600">
                {achado ? `Outros que apareceram (${outros.length})` : `Ver os ${outros.length} resultados`}
              </summary>
              {outros.map((c) => (
                <div key={c.comercio.id} className="mt-2 rounded-xl bg-zinc-50 px-3 py-2">
                  <p className="font-bold text-tinta">{c.comercio.nome}</p>
                  <Comparacao receita={receita} c={c.comercio} />
                  <div className="mt-1 flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      disabled={estado === 'juntando'}
                      onClick={() => juntar(c.comercio)}
                      className="font-bold text-tinta underline-offset-2 hover:underline disabled:opacity-60"
                    >
                      É esta: juntar ao lead
                    </button>
                    {c.comercio.mapsUrl && (
                      <a href={c.comercio.mapsUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-bold text-roxo-700 hover:underline">
                        Ver no Maps <ExternalLink aria-hidden className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                </div>
              ))}
            </details>
          )}
          <button type="button" onClick={() => setEstado('parado')} className="mt-2 text-[11.5px] font-bold text-zinc-500 hover:text-tinta">
            Fechar
          </button>
        </div>
      )}

      {estado === 'pronto' && aviso && (
        <p role="status" className="flex items-center gap-1.5 font-semibold text-green-800">
          <Check aria-hidden className="h-4 w-4" /> {aviso}
        </p>
      )}
    </div>
  );
}
