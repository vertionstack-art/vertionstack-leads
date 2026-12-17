/**
 * A fila de abordagem: os leads que ainda não receberam nenhuma mensagem,
 * um atrás do outro, para você revisar e mandar com um clique cada.
 *
 * Não existe envio sozinho. O teto de primeiras mensagens por dia vale no
 * servidor (rota /enviar), não só na tela: protege o número de denúncia em
 * massa, que é o que derruba conta no WhatsApp.
 */

import { RECEITA_TELEFONE_PENDENTE } from './filosofia-comercial';
import { db } from './sql';
import { daLinha } from './db';
import { numeroWhatsapp } from './telefone';
import { temperaturaDoLead, type Nivel } from './temperatura';
import { datasDaInstancia, variantesDoNumero } from './evolution';
import { sorteioFixo } from './guarda-envio';

/**
 * Teto de conversas novas por dia, na semana 4 em diante da rampa
 * (cotaDeHoje). Era 40, foi a 25 depois do bloqueio de 27/11 e a 20 depois do
 * aparelho removido em 03/12. Por cima dele ainda vale o teto da conta
 * inteira (50 envios por dia somando tudo, lib/guarda-envio).
 */
// 17/12/2026: o Lucas pediu para tirar o teto diário ("quero iniciar mais"). 9999 = sem teto na prática;
// o ritmo continua pelo intervalo e pelo teto por hora (lib/guarda-envio). Para voltar, ponha 20.
export const LIMITE_PRIMEIRAS_POR_DIA = 9999;

/** a rampa de aquecimento do número: semana 1, 2, 3 e da 4 em diante */
export const RAMPA_POR_SEMANA = [5, 10, 15, LIMITE_PRIMEIRAS_POR_DIA];
/** false = sem aquecimento: o teto do dia é LIMITE_PRIMEIRAS_POR_DIA desde já (16/12/2026) */
export const RAMPA_LIGADA = false;

/**
 * Intervalo entre uma conversa nova e a próxima: sorteado entre 60 e 180 s,
 * nunca fixo. O servidor barra antes do sorteado (proximaPrimeiraEm) e a fila
 * automática sorteia a própria espera na mesma faixa (app/conversas/fila).
 */
export const INTERVALO_MIN_S = 60;
export const INTERVALO_MAX_S = 180;

/** uma espera qualquer entre INTERVALO_MIN_S e INTERVALO_MAX_S, com milissegundos */
export function sortearIntervaloMs(): number {
  return Math.round(INTERVALO_MIN_S * 1000 + Math.random() * (INTERVALO_MAX_S - INTERVALO_MIN_S) * 1000);
}

/**
 * Hora de mandar: todo dia, das 9h às 18h de Brasília. Mensagem de vendedor
 * de madrugada ou à noite é a que mais vira denúncia. Até 05/12/2026 era só
 * de segunda a sexta; o Lucas liberou sábado e domingo ("não tem problema
 * enviar final de semana").
 */
/**
 * Fila (primeira abordagem) sem horário: liberada em 17/12/2026 a pedido do Lucas
 * ("pode remover essa restrição"). Follow-up e cobranças continuam das 9h às 18h.
 * Para voltar a janela na fila, é só pôr false.
 */
export const FILA_SEM_HORARIO = true;
/** follow-up também a qualquer hora (pedido do Lucas, 17/12/2026); cobranças seguem 9h-18h */
export const FOLLOWUP_SEM_HORARIO = true;

export function dentroDaJanela(agora = new Date()): boolean {
  const partes = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', hour: 'numeric', hourCycle: 'h23' }).formatToParts(agora);
  const hora = Number(partes.find((p) => p.type === 'hour')?.value);
  return hora >= 9 && hora < 18;
}

/**
 * O teto de conversas novas de hoje, pela rampa: conta as semanas desde que
 * o número começou a ser usado aqui. Se o WhatsApp derrubou a conexão (queda
 * 401, como em 03/12), a rampa recomeça da queda: o número volta devagar.
 * Sem dado da Evolution, vale a data de criação da conta.
 */
export async function cotaDeHoje(conta: string): Promise<{ cota: number; semana: number; desde: string | null }> {
  // rampa desligada em 16/12/2026 a pedido do Lucas ("a fila está limitada a 10 por dia, pode tirar esse limite"):
  // vale direto o teto cheio. Para religar, é só apagar esta linha.
  if (!RAMPA_LIGADA) return { cota: LIMITE_PRIMEIRAS_POR_DIA, semana: RAMPA_POR_SEMANA.length, desde: null };
  const inst = await datasDaInstancia();
  let inicio: Date | null = null;
  if (inst?.caiuEm && inst.motivoQueda === 401) inicio = inst.caiuEm;
  else if (inst?.criadaEm) inicio = inst.criadaEm;
  else {
    const [c] = await db()`select criada_em from contas where id = ${conta}`;
    inicio = c?.criada_em ? new Date(c.criada_em as string) : null;
  }
  if (!inicio) return { cota: LIMITE_PRIMEIRAS_POR_DIA, semana: RAMPA_POR_SEMANA.length, desde: null };
  const semana = Math.max(0, Math.floor((Date.now() - inicio.getTime()) / (7 * 86400_000)));
  return { cota: RAMPA_POR_SEMANA[Math.min(semana, RAMPA_POR_SEMANA.length - 1)], semana: semana + 1, desde: inicio.toISOString() };
}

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

// o cálculo mora em lib/parecenca (sem o cumprimento e a apresentação obrigatórios)
export { parecenca, PARECENCA_MAX } from './parecenca';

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
  // sorteado uma vez por envio (a semente é a hora dele): a espera não muda a cada pergunta da tela
  const ultima = new Date(r.criado_em as string).getTime();
  const em = new Date(ultima + sorteioFixo(ultima + 7, INTERVALO_MIN_S, INTERVALO_MAX_S) * 1000);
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

/** quem ainda não foi chamado e tem celular, o mais quente primeiro; número que pediu para parar nunca entra */
export async function leadsDaFila(conta: string, max = 300): Promise<ItemFila[]> {
  const linhas = await db()`
    select l.* from leads l
    where l.conta_id = ${conta} and l.status = 'novo' and not l.so_proposta
      and not exists (select 1 from conversa_mensagens m where m.conta_id = l.conta_id and m.lead_id = l.id)
      -- lead da Receita ficava fora enquanto RECEITA_TELEFONE_PENDENTE era true; voltou para a fila em 15/12 a pedido do Lucas
      and (${!RECEITA_TELEFONE_PENDENTE} or coalesce(l.origem, '') not in ('cnae', 'cnpj'))
    order by l.updated_at desc
    limit 1000
  `;
  const ignorados = new Set((await db()`select numero from zap_ignorados where conta_id = ${conta}`).map((x) => String(x.numero)));
  return linhas
    .map((r) => daLinha(r))
    .filter((l) => {
      const n = l.whatsapp || (l.telefoneTipo !== 'fixo' ? numeroWhatsapp(l.phone) : null);
      return Boolean(n) && !variantesDoNumero(String(n)).some((v) => ignorados.has(v));
    })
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
