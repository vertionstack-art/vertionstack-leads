/**
 * A fila de e-mails do exterior, do lado do banco: quem ainda pode receber
 * o primeiro e-mail e o que já foi escrito, aprovado ou enviado.
 */

import { buscarLead, type Lead } from './db';
import { db } from './sql';
import { ehEstrangeiro } from './pais';
import { temperaturaDoLead, type Nivel } from './temperatura';
import { DIAS_FOLLOWUP, demoValida, enviadosHoje, estaBloqueado, escreverEmail, fusoDoLead, gmailLigado, MARCA_DEMO, nomeCurto, proximaJanela, tetoPorDia, textoFollowup } from './email-frio';
import { tamanhoDigital, NOME_DO_PORTE } from './redes';
import { comPreco, lerValor, moedaValida, type Moeda } from './preco-email';
import { enviarUm } from './email-frio-envio';
import { quandoValido, type QuandoEnviar } from './quando-enviar';

export interface CandidatoEmail {
  id: string;
  nome: string;
  cidade: string | null;
  categoria: string | null;
  email: string;
  nivel: Nivel;
  pontos: number;
  porte: string;
  avaliacoes: number | null;
  nota: number | null;
  siteNota: number | null;
  temConcorrente: boolean;
  temPrevia: boolean;
}

export interface EmailNaFila {
  id: string;
  leadId: string;
  nome: string;
  cidade: string | null;
  para: string;
  assunto: string;
  corpo: string;
  status: 'rascunho' | 'aprovado' | 'enviando' | 'enviado' | 'erro' | 'cancelado';
  fuso: string;
  /** quando sai (só para os aprovados): a hora marcada, ou quando abre a janela de lá */
  saiEm: string | null;
  /** true quando você marcou a hora (agora, 5 min, de 5 em 5...); false = horário comercial de lá */
  horaMarcada: boolean;
  enviadoEm: string | null;
  erro: string | null;
  /** a resposta que chegou (lib/email-respostas) */
  respostaTipo: string | null;
  respostaResumo: string | null;
  respondidoEm: string | null;
  /** para abrir a conversa no Gmail */
  respostaMessageId: string | null;
  /** 0 = primeiro e-mail; 1 e 2 = follow-ups (mesma conversa) */
  etapa: number;
  /** qual modelo do primeiro e-mail saiu (direta, competitiva, sem_site) */
  variante: string | null;
  /** o site de demonstração feito para a empresa (vai no lugar do [DEMO]) */
  demoUrl: string | null;
  /** o valor do site que o Lucas digitou (entra numa frase depois da demo) */
  preco: number | null;
  moeda: Moeda | null;
}

/** leads do exterior com e-mail que ainda não ganharam e-mail (o mais quente primeiro) */
export async function candidatosEmail(conta: string): Promise<CandidatoEmail[]> {
  const linhas = await db()`
    select l.id from leads l
    where l.conta_id = ${conta}
      and l.email is not null
      and l.status = 'novo'
      and l.phone like '+%' and l.phone not like '+55%'
      and not exists (select 1 from emails_frios e where e.conta_id = l.conta_id and e.lead_id = l.id and e.status <> 'cancelado')
      and not exists (select 1 from emails_bloqueados b where b.email = lower(l.email))
    order by l.updated_at desc
    limit 150
  `;
  const leads = (await Promise.all(linhas.map((r) => buscarLead(conta, r.id as string)))).filter((l): l is Lead => Boolean(l && ehEstrangeiro(l)));
  return leads
    .map((l) => {
      const t = temperaturaDoLead(l);
      return {
        id: l.id,
        nome: l.name,
        cidade: l.city,
        categoria: l.category,
        email: l.email!,
        nivel: t.nivel,
        pontos: t.pontos,
        porte: NOME_DO_PORTE[tamanhoDigital(l).porte],
        avaliacoes: l.reviews,
        nota: l.rating,
        siteNota: l.siteNota,
        temConcorrente: Boolean(l.concorrente),
        temPrevia: Boolean(l.previaUrl),
      };
    })
    .sort((a, b) => b.pontos - a.pontos);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function daLinha(r: Record<string, any>): EmailNaFila {
  return {
    id: r.id,
    leadId: r.lead_id,
    nome: r.nome,
    cidade: r.city ?? null,
    para: r.para,
    assunto: r.assunto,
    corpo: r.corpo,
    status: r.status,
    fuso: r.fuso,
    saiEm: r.status !== 'aprovado' ? null : r.enviar_em ? new Date(r.enviar_em).toISOString() : proximaJanela(r.fuso).toISOString(),
    horaMarcada: Boolean(r.enviar_em),
    enviadoEm: r.enviado_em ? new Date(r.enviado_em).toISOString() : null,
    erro: r.erro ?? null,
    respostaTipo: r.resposta_tipo ?? null,
    respostaResumo: r.resposta_resumo ?? null,
    respondidoEm: r.respondido_em ? new Date(r.respondido_em).toISOString() : null,
    respostaMessageId: r.resposta_mid ?? null,
    etapa: Number(r.etapa || 0),
    variante: r.variante ?? null,
    demoUrl: r.demo_url ?? null,
    preco: r.preco === null || r.preco === undefined ? null : Number(r.preco),
    moeda: moedaValida(r.moeda),
  };
}

export async function emailsDaConta(conta: string): Promise<EmailNaFila[]> {
  const linhas = await db()`
    select e.*, l.name as nome, l.city,
      (select x.message_id from emails_respostas x where x.email_frio_id = e.id and x.tipo <> 'automatica' order by x.recebida_em desc limit 1) as resposta_mid
    from emails_frios e
    join leads l on l.conta_id = e.conta_id and l.id = e.lead_id
    where e.conta_id = ${conta} and e.status <> 'cancelado'
    order by e.respondido_em desc nulls last, e.criado_em desc
    limit 300
  `;
  return linhas.map(daLinha);
}

export async function umEmail(conta: string, id: string): Promise<EmailNaFila | null> {
  const [r] = await db()`
    select e.*, l.name as nome, l.city,
      (select x.message_id from emails_respostas x where x.email_frio_id = e.id and x.tipo <> 'automatica' order by x.recebida_em desc limit 1) as resposta_mid
    from emails_frios e
    join leads l on l.conta_id = e.conta_id and l.id = e.lead_id
    where e.conta_id = ${conta} and e.id = ${id}
  `;
  return r ? daLinha(r) : null;
}

/** escreve (ou reescreve) o e-mail de um lead e guarda como rascunho */
export async function gerarEmail(conta: string, leadId: string): Promise<EmailNaFila> {
  const lead = await buscarLead(conta, leadId);
  if (!lead) throw new Error('Lead não encontrado.');
  if (!ehEstrangeiro(lead)) throw new Error('Este lead é do Brasil: o contato aqui é pelo WhatsApp.');
  if (!lead.email) throw new Error('Este lead ainda não tem e-mail. Adicione no cartão dele.');
  if (await estaBloqueado(lead.email)) throw new Error('Esse e-mail pediu para não receber mais mensagens.');
  const [ja] = await db()`select status, preco, moeda from emails_frios where conta_id = ${conta} and lead_id = ${leadId} and etapa = 0`;
  if (ja && ['enviando', 'enviado'].includes(ja.status)) throw new Error('Este lead já recebeu o e-mail.');

  const e = await escreverEmail(lead);
  // o valor que você já digitou volta no texto novo, no mesmo lugar
  if (ja?.preco && moedaValida(ja.moeda)) e.corpo = comPreco(e.corpo, Number(ja.preco), ja.moeda);
  const [r] = await db()`
    insert into emails_frios (conta_id, lead_id, para, assunto, corpo, status, fuso, modelo, demo_url, etapa, variante)
    values (${conta}, ${leadId}, ${lead.email}, ${e.assunto}, ${e.corpo}, 'rascunho', ${fusoDoLead(lead)}, ${e.modelo}, ${demoValida(lead.previaUrl)}, 0, ${e.variante})
    on conflict (conta_id, lead_id, etapa) do update set variante = excluded.variante,
      para = excluded.para, assunto = excluded.assunto, corpo = excluded.corpo, status = 'rascunho',
      fuso = excluded.fuso, modelo = excluded.modelo, criado_em = now(), aprovado_em = null, erro = null,
      -- escrever outro texto não apaga o link da demo que você já colou
      demo_url = coalesce(emails_frios.demo_url, excluded.demo_url)
    returning id
  `;
  return (await umEmail(conta, r.id))!;
}

export interface MudancaEmail {
  acao?: string;
  /** só no aprovar (e no reaprovar de quem já está na fila) */
  quando?: unknown;
  assunto?: unknown;
  corpo?: unknown;
  demo?: unknown;
  preco?: unknown;
  moeda?: unknown;
}

/**
 * Mexer num e-mail antes de ele sair: salvar o texto, aprovar (entra na fila
 * de envio), voltar para rascunho ou pedir outro texto. Usado pela tela do
 * site e pelo painel do PC (aba LANDING), com as mesmas regras.
 */
export async function mexerNoEmail(conta: string, id: string, c: MudancaEmail): Promise<{ ok: true; email: EmailNaFila } | { ok: false; erro: string; status: number }> {
  const atual = await umEmail(conta, id);
  if (!atual) return { ok: false, erro: 'E-mail não encontrado.', status: 404 };
  if (['enviando', 'enviado'].includes(atual.status)) return { ok: false, erro: 'Este e-mail já saiu.', status: 409 };

  const assunto = c.assunto === undefined ? null : String(c.assunto).replace(/[\r\n]+/g, ' ').trim().slice(0, 120);
  const corpo = c.corpo === undefined ? null : String(c.corpo).replace(/\r/g, '').trim().slice(0, 4000);
  if (assunto !== null && assunto.length < 2) return { ok: false, erro: 'Escreva o assunto.', status: 400 };
  if (corpo !== null && corpo.length < 40) return { ok: false, erro: 'O texto ficou curto demais.', status: 400 };
  // o link da demo: vazio apaga, preenchido tem de ser um endereço https completo
  let demo: string | null | undefined = undefined;
  if (c.demo !== undefined) {
    demo = String(c.demo ?? '').trim() ? demoValida(c.demo) : null;
    if (String(c.demo ?? '').trim() && !demo) return { ok: false, erro: 'O link da demo precisa ser um endereço completo, começando com https://', status: 400 };
  }
  // o valor do site: vazio apaga; a frase no texto quem põe é a tela
  const preco = c.preco === undefined ? undefined : lerValor(c.preco);
  const moeda = moedaValida(c.moeda);
  if (assunto !== null || corpo !== null || demo !== undefined || preco !== undefined) {
    await db()`
      update emails_frios set
        assunto = coalesce(${assunto}, assunto),
        corpo = coalesce(${corpo}, corpo),
        demo_url = case when ${demo !== undefined} then ${demo ?? null} else demo_url end,
        preco = case when ${preco !== undefined} then ${preco ?? null}::numeric else preco end,
        moeda = case when ${preco !== undefined} then ${preco ? moeda : null} else moeda end
      where conta_id = ${conta} and id = ${id}
    `;
  }

  if (c.acao === 'aprovar') {
    // regra do Lucas: todo e-mail leva a demo
    const [e] = await db()`select corpo, assunto, demo_url, lead_id from emails_frios where conta_id = ${conta} and id = ${id}`;
    if (!demoValida(e?.demo_url)) return { ok: false, erro: 'Cole o link da demo antes de aprovar: todo e-mail leva a demo.', status: 400 };
    // reformulação comercial (15/12): variável pendente não sai, e a demo de outro lead não serve
    const pendente = `${e.assunto || ''}\n${e.corpo || ''}`.match(/\{[a-z_]+\}|\[(?!DEMO\]|ATE\])[^\]\n]{1,60}\]/i);
    if (pendente) return { ok: false, erro: `Troque "${pendente[0]}" antes de aprovar: variável sem preencher não sai.`, status: 400 };
    const [outro] = await db()`
      select 1 as x from emails_frios where conta_id = ${conta} and demo_url = ${e.demo_url} and lead_id <> ${e.lead_id} limit 1`;
    if (outro) return { ok: false, erro: 'Este link de demo já foi usado no e-mail de outra empresa. Cada e-mail leva a demo do próprio lead.', status: 400 };
    if (!String(e.corpo).includes(MARCA_DEMO) && !String(e.corpo).includes(String(e.demo_url))) {
      return { ok: false, erro: `Escreva ${MARCA_DEMO} no texto, no lugar onde o link da demo deve aparecer.`, status: 400 };
    }
    const quando: QuandoEnviar = quandoValido(c.quando) ? c.quando : 'janela';
    // espaçado: 5 ou 10 min depois do último que já está marcado na fila (o primeiro sai já)
    const passo = quando === '5em5' ? 5 : quando === '10em10' ? 10 : 0;
    await db()`
      update emails_frios set status = 'aprovado', aprovado_em = coalesce(case when status = 'aprovado' then aprovado_em end, now()), erro = null,
        enviar_em = case
          when ${quando} = 'janela' then null
          when ${quando} = 'agora' then now()
          when ${quando} = '5min' then now() + interval '5 minutes'
          else greatest(now(), coalesce((
            select max(x.enviar_em) + make_interval(mins => ${passo}) from emails_frios x
            where x.conta_id = ${conta} and x.id <> ${id} and x.status in ('aprovado', 'enviando') and x.enviar_em is not null
          ), now()))
        end
      where conta_id = ${conta} and id = ${id} and status in ('rascunho', 'erro', 'aprovado')`;
    if (quando === 'agora') {
      // manda daqui mesmo, sem esperar o próximo minuto; o teto do dia vale igual
      if (!gmailLigado()) return { ok: false, erro: 'O Gmail ainda não está ligado na Vercel. O e-mail ficou aprovado.', status: 400 };
      const hoje = await enviadosHoje();
      if (hoje >= tetoPorDia()) return { ok: false, erro: `Já saíram ${hoje} e-mails hoje (o teto é ${tetoPorDia()}). Este ficou aprovado e sai assim que virar o dia.`, status: 400 };
      const r = await enviarUm(id);
      if (!r.ok && !r.pulado) return { ok: false, erro: `Não consegui mandar: ${r.erro}`, status: 400 };
    }
  } else if (c.acao === 'voltar') {
    await db()`update emails_frios set status = 'rascunho', aprovado_em = null where conta_id = ${conta} and id = ${id} and status in ('aprovado', 'erro')`;
  } else if (c.acao === 'regerar') {
    if (atual.etapa > 0) {
      // follow-up: outra versão do modelo, sem IA
      const [l] = await db()`select name from leads where conta_id = ${conta} and id = ${atual.leadId}`;
      await db()`update emails_frios set corpo = ${textoFollowup(atual.etapa as 1 | 2, nomeCurto(String(l?.name || atual.nome)))}, status = 'rascunho' where conta_id = ${conta} and id = ${id}`;
      return { ok: true, email: (await umEmail(conta, id))! };
    }
    return { ok: true, email: await gerarEmail(conta, atual.leadId) };
  }
  return { ok: true, email: (await umEmail(conta, id))! };
}

// ------------------------------------------------------------------ follow-ups

export interface FollowupDevido {
  leadId: string;
  nome: string;
  etapa: 1 | 2;
  /** o e-mail anterior dessa conversa (o follow-up responde a ele) */
  anteriorId: string;
}

/**
 * Quem está na hora do follow-up (templates do Lucas, 03/12):
 * - o 1º, 3 dias depois do primeiro e-mail; o 2º (último), 6 dias depois do
 *   primeiro e pelo menos 2 depois do 1º;
 * - só se ninguém respondeu nada na conversa (nem automática de "não existe"),
 *   o endereço não pediu para sair e o lead não foi movido (negociando,
 *   fechado, descartado).
 */
export async function followupsDevidos(conta: string): Promise<FollowupDevido[]> {
  const linhas = await db()`
    select e.lead_id, l.name, max(e.etapa)::int as feita,
      max(e.enviado_em) filter (where e.etapa = 0) as primeiro,
      max(e.enviado_em) filter (where e.etapa = 1) as segundo,
      (array_agg(e.id order by e.etapa desc))[1] as ultimo_id
    from emails_frios e
    join leads l on l.conta_id = e.conta_id and l.id = e.lead_id
    where e.conta_id = ${conta} and e.status <> 'cancelado'
      and l.status in ('novo', 'contatado')
      and not exists (select 1 from emails_bloqueados b where b.email = lower(e.para))
    group by e.lead_id, l.name
    having bool_and(e.respondido_em is null)
       and bool_and(e.status = 'enviado')
       and max(e.etapa) < 2
  `;
  const agora = Date.now();
  const dias = (d: unknown) => (d ? (agora - new Date(d as string).getTime()) / 86400_000 : -1);
  const devidos: FollowupDevido[] = [];
  for (const r of linhas) {
    const feita = Number(r.feita);
    // conversa velha (mais de 14 dias) não ganha follow-up: "só retomando" um mês depois soa estranho
    if (dias(r.primeiro) > 14) continue;
    if (feita === 0 && dias(r.primeiro) >= DIAS_FOLLOWUP[1]) devidos.push({ leadId: String(r.lead_id), nome: String(r.name), etapa: 1, anteriorId: String(r.ultimo_id) });
    else if (feita === 1 && dias(r.primeiro) >= DIAS_FOLLOWUP[2] && dias(r.segundo) >= 2) devidos.push({ leadId: String(r.lead_id), nome: String(r.name), etapa: 2, anteriorId: String(r.ultimo_id) });
  }
  return devidos;
}

/** escreve os follow-ups devidos como rascunho: você lê e aprova como os outros */
export async function gerarFollowups(conta: string): Promise<number> {
  let n = 0;
  for (const d of await followupsDevidos(conta)) {
    const [ant] = await db()`select para, assunto, fuso, demo_url from emails_frios where conta_id = ${conta} and id = ${d.anteriorId}`;
    if (!ant || (await estaBloqueado(String(ant.para)))) continue;
    const assunto = /^re:/i.test(String(ant.assunto)) ? String(ant.assunto) : `Re: ${ant.assunto}`;
    const r = await db()`
      insert into emails_frios (conta_id, lead_id, para, assunto, corpo, status, fuso, modelo, demo_url, etapa, anterior_id)
      values (${conta}, ${d.leadId}, ${ant.para}, ${assunto.slice(0, 120)}, ${textoFollowup(d.etapa, nomeCurto(d.nome))}, 'rascunho', ${ant.fuso}, 'modelo', ${ant.demo_url}, ${d.etapa}, ${d.anteriorId})
      on conflict (conta_id, lead_id, etapa) do nothing
      returning id`;
    n += r.length;
  }
  return n;
}
