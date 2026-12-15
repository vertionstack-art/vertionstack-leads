/**
 * Achar no Google Maps a empresa de um lead da Receita (busca por CNAE ou
 * lista de CNPJ), para ele ganhar avaliações, nota, site, fotos e horário
 * como os leads da busca do Google (pedido do Lucas, 04/12/2026).
 *
 * Não é busca de nicho: é uma pergunta com o nome e o endereço da empresa
 * ("A&S Engenharia, Av. de Santa Cruz 11806, Rio de Janeiro"). Gasta 1
 * chamada da mesma cota grátis da busca (lib/google-places).
 *
 * O cuidado todo está em não colar a ficha de outro comércio no lead: o
 * Google sempre devolve alguma coisa, até o prédio onde a empresa tem sala.
 * Só junta quando um sinal forte bate (telefone, ou CEP com nome parecido,
 * ou nome bem parecido na mesma cidade).
 */

import { buscarPagina, type ComercioGoogle } from './google-places';

export interface Receita {
  cnpj?: string;
  razaoSocial?: string | null;
  nomeFantasia?: string | null;
  municipio?: string | null;
  uf?: string | null;
  endereco?: string | null;
  cep?: string | null;
  telefones?: string[];
}

export interface Achado {
  comercio: ComercioGoogle;
  /** o que bateu entre a Receita e o Google */
  por: string;
}

const sem = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** palavras que não identificam a empresa (forma jurídica, ramo genérico) */
const VAZIAS = new Set(
  (
    'ltda me epp eireli sa s/a sociedade individual de advocacia advogados advogado associados associado escritorio ' +
    'servicos servico comercio e da do das dos em com para construcao construcoes construtora engenharia empreendimentos ' +
    'incorporacoes incorporadora reformas reforma edificacoes obras civil civis projetos consultoria cia companhia unipessoal limitada'
  ).split(' '),
);

export function palavras(nome: string): string[] {
  return sem(nome)
    .replace(/[^a-z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter((p) => p.length >= 2 && !VAZIAS.has(p));
}

/** quanto do nome da Receita aparece no nome do Google (0 a 1) */
export function parecenca(receita: string, google: string): number {
  const a = palavras(receita);
  if (!a.length) return 0;
  const b = new Set(palavras(google));
  return a.filter((p) => b.has(p)).length / a.length;
}

const ultimos8 = (t: string | null | undefined) => (t || '').replace(/\D/g, '').slice(-8);

/*
 * A Receita guarda só 8 dígitos depois do DDD. Quem cadastrou um celular de
 * 9 dígitos perdeu o último: o "(47) 9923-1834" da Receita é o
 * "(47) 99231-8344" do Google (medido em 04/12). Por isso o telefone do
 * Google é comparado pelos 8 últimos e também pelos 8 primeiros.
 */
function formasDoFone(t: string | null | undefined): string[] {
  const d = (t || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
  const local = d.slice(2);
  return local.length === 9 ? [local.slice(1), local.slice(0, 8)] : local.length === 8 ? [local] : [];
}

/** "RUA 901, 400, SALA 401, CENTRO, BALNEARIO CAMBORIU/SC" → rua e número */
function ruaENumero(endereco: string | null | undefined): { rua: string; numero: string | null } {
  const partes = (endereco || '').split(',').map((x) => x.trim());
  const numero = partes[1] && /^\d+/.test(partes[1]) ? partes[1].match(/^\d+/)![0] : null;
  return { rua: partes[0] || '', numero };
}

export function nomeDaEmpresa(r: Receita): string {
  return (r.nomeFantasia || r.razaoSocial || '').trim();
}

export function perguntaDe(r: Receita): string {
  const { rua, numero } = ruaENumero(r.endereco);
  const cidade = [r.municipio, r.uf].filter(Boolean).join(' ');
  return [nomeDaEmpresa(r), [rua, numero].filter(Boolean).join(' '), cidade].filter(Boolean).join(', ');
}

/** confere se o comércio do Google é a empresa da Receita; devolve o motivo ou null */
export function conferir(r: Receita, telefoneDoLead: string | null, c: ComercioGoogle): string | null {
  const fones = [...(r.telefones || []), telefoneDoLead].map(ultimos8).filter((x) => x.length === 8);
  const formasGoogle = formasDoFone(c.telefone);
  const nome = Math.max(parecenca(r.nomeFantasia || '', c.nome), parecenca(r.razaoSocial || '', c.nome));
  const end = sem(c.endereco || '');
  const cep = (r.cep || '').replace(/\D/g, '');
  const mesmoCep = cep.length === 8 && end.replace(/\D/g, '').includes(cep);
  const { numero } = ruaENumero(r.endereco);
  const mesmoNumero = Boolean(numero && new RegExp(`\\b${numero}\\b`).test(end));
  const mesmaCidade = Boolean(r.municipio && end.includes(sem(r.municipio)));

  if (formasGoogle.some((f) => fones.includes(f))) return 'mesmo telefone';
  // mesmo número da rua com metade do nome; só o CEP (rua inteira) pede nome mais parecido.
  // Medido em 15/12: "Vidal de Negreiros Reforma" x bar "Seu Vidal" no mesmo CEP, outro número.
  if ((mesmoNumero && nome >= 0.5) || (mesmoCep && nome >= 0.66)) return 'mesmo endereço e nome';
  if (mesmaCidade) {
    // nome de pessoa ou de empresa com 2+ palavras próprias: 2 de 3 batendo basta ("Danúbia Andersen Advocacia")
    const proprias = Math.max(palavras(r.nomeFantasia || '').length, palavras(r.razaoSocial || '').length);
    if (proprias >= 2 && nome >= 0.66) return 'nome igual na mesma cidade';
    // uma palavra só, mas rara e comprida ("Martarello"); sobrenome curto e comum ("Neves", "Amorim") não basta
    const unica = palavras(nomeDaEmpresa(r));
    if (proprias === 1 && unica.length === 1 && unica[0].length >= 7 && nome === 1) return 'nome igual na mesma cidade';
  }
  return null;
}

/** pergunta ao Google e devolve o comércio que confere (ou null). Quem chama conta a chamada. */
export async function acharNoMaps(r: Receita, telefoneDoLead: string | null): Promise<{ achado: Achado | null; vistos: number; pergunta: string }> {
  const pergunta = perguntaDe(r);
  const { comercios } = await buscarPagina(pergunta, null, 'BR');
  for (const c of comercios.slice(0, 10)) {
    const por = conferir(r, telefoneDoLead, c);
    if (por) return { achado: { comercio: c, por }, vistos: comercios.length, pergunta };
  }
  return { achado: null, vistos: comercios.length, pergunta };
}
