/**
 * A memória comercial do lead (migração 0044): o que todas as IAs sabem
 * dele, separado em fato observado, hipótese e dor confirmada, e os eventos
 * do funil novo com data. O robô e o copiloto escrevem aqui; a fila, o
 * follow-up, o LinkedIn, a prévia e a proposta leem. Assim uma IA continua
 * a conversa de onde a outra parou.
 *
 * Regras do documento: não estimar prejuízo em reais, não atribuir cargo
 * de dono pelo jeito de escrever, "não informado" só internamente, nunca
 * inferir aceite por clique.
 */

import { db } from './sql';

export const CAMPOS_COMERCIAIS = [
  'papel_declarado',
  'objetivo_do_negocio',
  'fato',
  'fonte_do_fato',
  'hipotese',
  'dor_confirmada',
  'processo_atual',
  'ferramenta_a_preservar',
  'resultado_desejado',
  'proxima_acao',
  'responsavel_acao',
  'data_combinada',
  'motivo_transferencia',
] as const;

export type CampoComercial = (typeof CAMPOS_COMERCIAIS)[number];
export type MemoriaComercial = Partial<Record<CampoComercial, string>>;

export const ROTULO_CAMPO: Record<CampoComercial, string> = {
  papel_declarado: 'Papel declarado',
  objetivo_do_negocio: 'Objetivo do negócio',
  fato: 'Fato observado',
  fonte_do_fato: 'Fonte do fato',
  hipotese: 'Hipótese (não confirmada)',
  dor_confirmada: 'Problema confirmado pelo lead',
  processo_atual: 'Processo atual',
  ferramenta_a_preservar: 'Ferramenta a preservar',
  resultado_desejado: 'Resultado desejado',
  proxima_acao: 'Próxima ação',
  responsavel_acao: 'Responsável pela ação',
  data_combinada: 'Data combinada',
  motivo_transferencia: 'Motivo da transferência',
};

export const TIPOS_EVENTO = [
  'problema_confirmado',
  'resumo_encaminhado',
  'previa_solicitada',
  'previa_enviada',
  'proposta_enviada',
  'aceite',
  'transferencia',
  'transferencia_falhou',
  'recusa',
  'numero_errado',
  'data_combinada',
  'revisao',
] as const;
export type TipoEvento = (typeof TIPOS_EVENTO)[number];

/** papéis aceitos (o documento proíbe adivinhar cargo: só o que a pessoa declarou) */
const PAPEIS = ['recepcao', 'vendas', 'gerencia', 'dono', 'socio', 'outro'];

/** limpa o que veio da IA: só campos conhecidos, texto curto, sem valor em reais */
export function limparCampos(bruto: unknown): MemoriaComercial {
  const b = (bruto && typeof bruto === 'object' ? bruto : {}) as Record<string, unknown>;
  const saida: MemoriaComercial = {};
  for (const k of CAMPOS_COMERCIAIS) {
    const v = b[k];
    if (v === null || v === undefined) continue;
    let t = String(v).replace(/\s+/g, ' ').trim().slice(0, 400);
    if (!t || /^(null|undefined|n[ãa]o informado|-)$/i.test(t)) continue;
    // prejuízo estimado em reais não entra (regra do documento)
    if ((k === 'hipotese' || k === 'dor_confirmada' || k === 'resultado_desejado') && /R\$\s*\d/.test(t)) t = t.replace(/R\$\s*[\d.,]+/g, '(valor não estimado)');
    if (k === 'papel_declarado') {
      const p = t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
      const achado = PAPEIS.find((x) => p.includes(x)) || (p.includes('recep') || p.includes('atend') ? 'recepcao' : p.includes('gerent') ? 'gerencia' : p.includes('propriet') ? 'dono' : null);
      if (!achado) continue;
      t = achado;
    }
    saida[k] = t;
  }
  return saida;
}

export async function memoriaDoLead(conta: string, lead: string): Promise<MemoriaComercial> {
  const [r] = await db()`select campos from lead_comercial where conta_id = ${conta} and lead_id = ${lead}`.catch(() => [] as never[]);
  return limparCampos(r?.campos);
}

/** junta o novo ao que já existe (o novo vence; campo ausente não apaga) */
export async function atualizarMemoria(conta: string, lead: string, novos: MemoriaComercial, quem: string): Promise<MemoriaComercial> {
  const limpo = limparCampos(novos);
  if (!Object.keys(limpo).length) return memoriaDoLead(conta, lead);
  const [r] = await db()`
    insert into lead_comercial (conta_id, lead_id, campos, atualizado_por)
    values (${conta}, ${lead}, ${db().json(limpo)}, ${quem})
    on conflict (conta_id, lead_id) do update set
      campos = lead_comercial.campos || excluded.campos,
      atualizado_por = excluded.atualizado_por,
      atualizado_em = now()
    returning campos
  `;
  return limparCampos(r?.campos);
}

/** grava um evento do funil; com `chave`, o mesmo evento nunca entra duas vezes */
export async function registrarEventoComercial(
  conta: string,
  lead: string,
  tipo: TipoEvento,
  detalhe: string | null,
  origem: string,
  chave: string | null = null,
): Promise<boolean> {
  const r = await db()`
    insert into comercial_eventos (conta_id, lead_id, tipo, detalhe, origem, chave)
    values (${conta}, ${lead}, ${tipo}, ${detalhe ? detalhe.slice(0, 500) : null}, ${origem}, ${chave})
    on conflict do nothing
    returning id
  `;
  return r.length > 0;
}

export async function eventosDoLead(conta: string, lead: string): Promise<{ tipo: string; detalhe: string | null; em: Date }[]> {
  const r = await db()`
    select tipo, detalhe, criado_em from comercial_eventos where conta_id = ${conta} and lead_id = ${lead} order by criado_em
  `.catch(() => [] as never[]);
  return r.map((x) => ({ tipo: x.tipo as string, detalhe: (x.detalhe as string) || null, em: new Date(x.criado_em) }));
}

/** a memória em texto para qualquer IA (vazio quando não há nada) */
export function memoriaEmTexto(m: MemoriaComercial, eventos: { tipo: string; detalhe: string | null; em: Date }[] = []): string | null {
  const linhas = CAMPOS_COMERCIAIS.filter((k) => m[k]).map((k) => `- ${ROTULO_CAMPO[k]}: ${m[k]}`);
  const ev = eventos.slice(-12).map((e) => `- ${e.em.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })} ${e.tipo.replace(/_/g, ' ')}${e.detalhe ? `: ${e.detalhe.slice(0, 160)}` : ''}`);
  if (!linhas.length && !ev.length) return null;
  return [
    '<memoria_comercial>',
    'O que já se sabe deste lead (escrito por quem conversou antes: Lucas, robô ou copiloto). Hipótese não é fato; só o "problema confirmado" foi dito pelo lead.',
    ...linhas,
    ...(ev.length ? ['Eventos:', ...ev] : []),
    '</memoria_comercial>',
  ].join('\n');
}
