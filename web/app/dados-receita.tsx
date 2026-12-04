'use client';

import { Building2 } from 'lucide-react';

/**
 * O que a Receita diz da empresa (leads da busca por CNAE, da lista de CNPJ
 * ou de quem teve o CNPJ consultado na proposta). Só leitura: esses dados
 * vêm do cadastro público e não se editam aqui. Aparece na ficha do lead e
 * no "Editar lead" (pedido do Lucas, 04/12/2026: "era para aparecer").
 */

interface Receita {
  cnpj?: string;
  razaoSocial?: string | null;
  nomeFantasia?: string | null;
  aberturaEm?: string | null;
  anosDeMercado?: number | null;
  situacao?: string | null;
  capitalSocial?: number | null;
  atividade?: string | null;
  porteSugerido?: string | null;
  mei?: boolean;
  telefones?: string[];
  email?: string | null;
  endereco?: string | null;
  cep?: string | null;
  socios?: { nome: string; qualificacao: string | null }[];
}

/** aceita o objeto ou o texto JSON (os leads da busca por CNAE guardam assim) */
function ler(v: unknown): Receita | null {
  if (!v) return null;
  if (typeof v === 'string') {
    try {
      return ler(JSON.parse(v));
    } catch {
      return null;
    }
  }
  return typeof v === 'object' ? (v as Receita) : null;
}

const formatarCnpj = (c: string) => c.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
const reais = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const dataBr = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/');
const titulo = (s: string) => s.toLowerCase().replace(/(^|\s)\p{L}/gu, (m) => m.toUpperCase());

const PORTE: Record<string, string> = { micro: 'Microempresa', pequena: 'Pequena empresa', media: 'Média empresa', grande: 'Grande empresa' };

export default function DadosReceita({ cnpj, aberto = false }: { cnpj: unknown; aberto?: boolean }) {
  const r = ler(cnpj);
  if (!r || !r.cnpj) return null;

  const tempo =
    r.anosDeMercado === null || r.anosDeMercado === undefined
      ? null
      : r.anosDeMercado === 0
        ? 'menos de 1 ano'
        : `${r.anosDeMercado} ${r.anosDeMercado === 1 ? 'ano' : 'anos'}`;
  const porte = r.mei ? 'MEI' : r.porteSugerido ? PORTE[r.porteSugerido] || null : null;

  const linhas: [string, string | null][] = [
    ['CNPJ', formatarCnpj(r.cnpj)],
    ['Razão social', r.razaoSocial || null],
    ['Nome fantasia', r.nomeFantasia || null],
    ['Situação', r.situacao ? titulo(r.situacao) : null],
    ['Aberta em', r.aberturaEm ? `${dataBr(r.aberturaEm)}${tempo ? ` (${tempo})` : ''}` : tempo],
    ['Porte', porte],
    ['Capital social', r.capitalSocial ? reais(r.capitalSocial) : null],
    ['Atividade', r.atividade || null],
    ['Telefones', r.telefones?.length ? r.telefones.join(' · ') : null],
    ['E-mail', r.email ? r.email.toLowerCase() : null],
    ['Endereço', r.endereco ? `${titulo(r.endereco)}${r.cep ? ` · CEP ${r.cep.replace(/^(\d{5})(\d{3})$/, '$1-$2')}` : ''}` : null],
  ];

  return (
    <details open={aberto} className="mt-2 rounded-2xl bg-ceu/70 px-3.5 py-2.5 text-[12.5px]">
      <summary className="flex cursor-pointer items-center gap-1.5 font-bold text-tinta">
        <Building2 aria-hidden className="h-3.5 w-3.5" /> Dados da Receita (CNPJ)
      </summary>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 leading-snug">
        {linhas
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="font-semibold text-zinc-600">{k}</dt>
              <dd className="min-w-0 break-words text-tinta">{v}</dd>
            </div>
          ))}
        {r.socios?.length ? (
          <div className="contents">
            <dt className="font-semibold text-zinc-600">Sócios</dt>
            <dd className="min-w-0 text-tinta">
              {r.socios.map((s) => titulo(s.nome) + (s.qualificacao ? ` (${s.qualificacao.toLowerCase()})` : '')).join(' · ')}
            </dd>
          </div>
        ) : null}
      </dl>
    </details>
  );
}
