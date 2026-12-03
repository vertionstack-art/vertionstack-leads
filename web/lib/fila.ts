/**
 * A fila de abordagem: os leads que ainda não receberam nenhuma mensagem,
 * um atrás do outro, para você revisar e mandar com um clique cada.
 *
 * Não existe envio sozinho. O teto de primeiras mensagens por dia vale no
 * servidor (rota /enviar), não só na tela: protege o número de denúncia em
 * massa, que é o que derruba conta no WhatsApp.
 */

import { db } from './sql';
import { daLinha } from './db';
import { numeroWhatsapp } from './telefone';
import { temperaturaDoLead, type Nivel } from './temperatura';

/** baixou de 40 para 25 depois do bloqueio de 24 h do WhatsApp em 27/11 */
export const LIMITE_PRIMEIRAS_POR_DIA = 25;

/**
 * Intervalo mínimo entre uma conversa nova e a próxima, valendo no servidor.
 * Era de 70 a 160 s (depois do bloqueio de 27/11); em 02/12 o Lucas pediu
 * menos. Agora o servidor só barra rajada (menos de 15 s) e quem sorteia a
 * espera de verdade, de 15 a 60 s com milésimos, é a fila automática
 * (app/conversas/fila/fila.tsx).
 */
export const INTERVALO_MIN_S = 15;

/**
 * As últimas primeiras mensagens que esta conta mandou, cada uma inteira (os
 * balões da abertura juntos, separados por linha em branco), da mais nova para
 * a mais velha. Servem para a IA não repetir e para a trava de parecida demais.
 */
export async function aberturasRecentes(conta: string, quantas = 12): Promise<string[]> {
  const linhas = await db()`
    with primeiras as (
      select lead_id, min(criado_em) as inicio from conversa_mensagens
      where conta_id = ${conta}
      group by lead_id
    ), donos as (
      select p.lead_id, p.inicio from primeiras p
      where exists (select 1 from conversa_mensagens m where m.conta_id = ${conta} and m.lead_id = p.lead_id and m.criado_em = p.inicio and m.autor = 'eu')
      order by p.inicio desc
      limit ${quantas}
    )
    select d.lead_id, d.inicio, string_agg(m.texto, E'\n\n' order by m.criado_em, m.id) as texto
    from donos d
    join conversa_mensagens m on m.conta_id = ${conta} and m.lead_id = d.lead_id and m.autor = 'eu'
      and m.criado_em between d.inicio and d.inicio + interval '2 minutes'
    group by d.lead_id, d.inicio
    order by d.inicio desc
  `;
  return linhas.map((r) => String(r.texto || ''));
}

/** as últimas primeiras mensagens, balão por balão, com o nome do lead (para a biblioteca de aberturas não repetir) */
export async function primeirasEnviadas(conta: string, quantas = 40): Promise<{ balao1: string; balao2: string; nome: string }[]> {
  const linhas = await db()`
    with primeiras as (
      select lead_id, min(criado_em) as inicio from conversa_mensagens
      where conta_id = ${conta}
      group by lead_id
    ), donos as (
      select p.lead_id, p.inicio from primeiras p
      where exists (select 1 from conversa_mensagens m where m.conta_id = ${conta} and m.lead_id = p.lead_id and m.criado_em = p.inicio and m.autor = 'eu')
      order by p.inicio desc
      limit ${quantas}
    )
    select d.inicio, l.name as nome, array_agg(m.texto order by m.criado_em, m.id) as baloes
    from donos d
    join conversa_mensagens m on m.conta_id = ${conta} and m.lead_id = d.lead_id and m.autor = 'eu'
      and m.criado_em between d.inicio and d.inicio + interval '2 minutes'
    left join leads l on l.conta_id = ${conta} and l.id = d.lead_id
    group by d.lead_id, d.inicio, l.name
    order by d.inicio desc
  `;
  return linhas.map((r) => {
    const b = (r.baloes as string[]) || [];
    return { balao1: b[0] || '', balao2: b[1] || '', nome: String(r.nome || '') };
  });
}

/** quanto dois textos se parecem (0 a 1), por trincas de palavras; ignora o cumprimento, acento e pontuação */
export function parecenca(a: string, b: string): number {
  const trincas = (t: string) => {
    const blocos = t.split(/\n[ \t]*\n+/);
    const corpo = (blocos.length > 1 ? blocos.slice(1) : blocos).join(' ');
    const p = corpo.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean);
    const s = new Set<string>();
    for (let i = 0; i + 2 < p.length; i++) s.add(`${p[i]} ${p[i + 1]} ${p[i + 2]}`);
    return s;
  };
  const x = trincas(a);
  const y = trincas(b);
  if (x.size < 4 || y.size < 4) return 0;
  let comum = 0;
  for (const t of x) if (y.has(t)) comum++;
  return comum / Math.min(x.size, y.size);
}

/** acima disso a mensagem é considerada cópia de uma enviada há pouco */
export const PARECENCA_MAX = 0.45;

/** quando a próxima conversa nova pode sair (null = já pode) */
export async function proximaPrimeiraEm(conta: string): Promise<Date | null> {
  const [r] = await db()`
    select lead_id, criado_em from (
      select distinct on (lead_id) lead_id, autor, criado_em
      from conversa_mensagens where conta_id = ${conta}
      order by lead_id, criado_em, id
    ) p
    where p.autor = 'eu'
    order by p.criado_em desc
    limit 1
  `;
  if (!r) return null;
  const em = new Date(new Date(r.criado_em as string).getTime() + INTERVALO_MIN_S * 1000);
  return em.getTime() > Date.now() ? em : null;
}

/** quantas conversas você abriu hoje (dia de Brasília): a primeira fala do lead foi sua e foi hoje */
export async function primeirasHoje(conta: string): Promise<number> {
  const [r] = await db()`
    select count(*)::int as n from (
      select distinct on (lead_id) lead_id, autor, criado_em
      from conversa_mensagens where conta_id = ${conta}
      order by lead_id, criado_em, id
    ) p
    where p.autor = 'eu'
      and (p.criado_em at time zone 'America/Sao_Paulo')::date = (now() at time zone 'America/Sao_Paulo')::date
  `;
  return r.n as number;
}

/** o lead ainda não tem nenhuma mensagem: a próxima é a primeira */
export async function semConversa(conta: string, lead: string): Promise<boolean> {
  const [r] = await db()`select exists(select 1 from conversa_mensagens where conta_id = ${conta} and lead_id = ${lead}) as tem`;
  return !r.tem;
}

export interface ItemFila {
  id: string;
  nome: string;
  ramo: string | null;
  cidade: string | null;
  temperatura: Nivel;
  pontos: number;
  motivos: string[];
  /** de onde veio: Google Maps (e cadastro manual) ou base da Receita (busca por CNAE / lista de CNPJ) */
  fonte: 'google' | 'receita';
}

/** quem ainda não foi chamado e tem celular, o mais quente primeiro */
export async function leadsDaFila(conta: string, max = 300): Promise<ItemFila[]> {
  const linhas = await db()`
    select l.* from leads l
    where l.conta_id = ${conta} and l.status = 'novo' and not l.so_proposta
      and not exists (select 1 from conversa_mensagens m where m.conta_id = l.conta_id and m.lead_id = l.id)
    order by l.updated_at desc
    limit 1000
  `;
  return linhas
    .map((r) => daLinha(r))
    .filter((l) => Boolean(l.whatsapp || (l.telefoneTipo !== 'fixo' && numeroWhatsapp(l.phone))))
    .map((l) => {
      const t = temperaturaDoLead(l);
      return {
        id: l.id,
        nome: l.name,
        ramo: l.category,
        cidade: l.city,
        temperatura: t.nivel,
        pontos: t.pontos,
        motivos: t.motivos.slice(0, 3),
        fonte: (l.origem === 'cnae' || l.origem === 'cnpj' ? 'receita' : 'google') as ItemFila['fonte'],
      };
    })
    .sort((a, b) => b.pontos - a.pontos)
    .slice(0, max);
}
