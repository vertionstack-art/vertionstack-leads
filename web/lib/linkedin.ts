/**
 * Prospecção pelo LinkedIn (03/12/2026, playbook comercial da Vertion).
 *
 * O que a ferramenta faz: acha o decisor (o sócio que a Receita Federal
 * registra), monta a busca dele no LinkedIn, escreve o convite e as
 * mensagens e organiza as etapas. O que ela NÃO faz: clicar, mandar convite
 * ou mensagem no LinkedIn. Os termos do LinkedIn proíbem automação e a
 * punição é restringir a conta (a Meta fez isso com o portfólio da Vertion
 * em 26/11 por "automação que imita humano"). Quem clica e cola é o Lucas.
 *
 * O LinkedIn é canal, não origem: o lead continua sendo a empresa; cada
 * pessoa abordada é um linkedin_contatos (migração 0042).
 */

import { db } from './sql';
import { daLinha, atualizarLead, type Lead } from './db';
import { perguntarJson, cabecaLigada } from './cabeca';
import { treinoDoRobo } from './robo';
import { nomeParaAgenda } from './evolution';
import { registrarEvento } from './eventos';

/** o LinkedIn grátis aceita por volta de 100 convites por semana; passar disso trava a conta por dias */
export const CONVITES_POR_SEMANA = 100;
export const CONVITES_POR_DIA = 20;
/** o convite tem limite de 300 caracteres no LinkedIn; a folga cobre o nome */
export const TAMANHO_CONVITE = 280;
/** dias até o follow-up depois da mensagem, e no máximo quantos */
export const ESPERA_FOLLOWUP_DIAS = 4;
export const MAX_FOLLOWUPS = 2;
/** convite sem aceite há tantos dias pode ser encerrado */
export const CONVITE_EXPIRA_DIAS = 21;

export type Etapa = 'achar' | 'pronto' | 'convite' | 'conectado' | 'mensagem' | 'conversando' | 'sem_resposta' | 'descartado';
export type Escrita = 'convite' | 'mensagem' | 'followup';

export interface Contato {
  id: number;
  leadId: string;
  nome: string;
  cargo: string | null;
  perfilUrl: string | null;
  etapa: Etapa;
  etapaEm: string;
  followups: number;
  empresa: string;
  categoria: string | null;
  cidade: string | null;
  /** o que mandou por último (para lembrar na tela) */
  ultimoTexto: string | null;
  /** já passou o tempo para o próximo passo (follow-up, encerrar convite) */
  vencido: boolean;
  /** a busca de pessoas do LinkedIn com o nome e a empresa */
  busca: string;
}

// ------------------------------------------------------------ nomes e links

const MINUSCULAS = ['de', 'da', 'do', 'das', 'dos', 'e'];

/** "JOAO DA SILVA" → "Joao da Silva" */
export function titulo(t: string): string {
  return t
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((p, i) => (i > 0 && MINUSCULAS.includes(p) ? p : p.charAt(0).toUpperCase() + p.slice(1)))
    .join(' ');
}

/** sócio que é empresa (holding, LTDA...) não tem perfil pessoal para convidar */
export function ehPessoa(nome: string): boolean {
  const n = ` ${nome.toUpperCase()} `;
  if (/\d/.test(nome)) return false;
  return !/ (LTDA|S\/A|S\.A\.?|SA|EIRELI|ME|EPP|HOLDING|PARTICIPACOES|PARTICIPAÇÕES|EMPREENDIMENTOS|INVESTIMENTOS|ADMINISTRADORA|COOPERATIVA|ASSOCIACAO|FUNDO|BANCO|CONSTRUTORA|COMERCIO|COMÉRCIO|SERVICOS|SERVIÇOS) /.test(n);
}

export const primeiroNome = (nome: string) => titulo(nome).split(' ')[0] || nome;

/** só endereço de perfil pessoal: linkedin.com/in/slug, devolvido sempre no mesmo formato */
export function normalizarPerfil(url: string): string | null {
  const m = String(url || '').trim().match(/^(?:https?:\/\/)?(?:[a-z]{2,3}\.|www\.)?linkedin\.com\/in\/([^/?#\s]+)/i);
  if (!m) return null;
  const slug = decodeURIComponent(m[1]).replace(/[^\p{L}\p{N}_-]/gu, '');
  return slug ? `https://www.linkedin.com/in/${encodeURIComponent(slug)}/` : null;
}

/** a busca de pessoas do LinkedIn já com o nome e a empresa (abre na aba do Lucas, logado) */
export function linkBusca(nome: string, empresa: string): string {
  const palavras = `${titulo(nome)} ${empresa}`.replace(/\s+/g, ' ').trim();
  return `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(palavras)}`;
}

/** o objeto cnpj às vezes foi gravado como texto JSON: devolve sempre o objeto */
const CNPJ_JSON = `case jsonb_typeof(l.cnpj) when 'string' then (l.cnpj #>> '{}')::jsonb else l.cnpj end`;

function sociosDe(lead: Lead): string[] {
  const c = (typeof lead.cnpj === 'string' ? JSON.parse(lead.cnpj) : lead.cnpj) as { socios?: { nome?: string }[] } | null;
  return (c?.socios || []).map((s) => String(s?.nome || '').trim()).filter((n) => n && ehPessoa(n));
}

// ------------------------------------------------------------ trazer decisores

/** os ramos (categoria) dos leads que ainda têm sócio sem contato no LinkedIn, com a contagem */
export async function categoriasComDecisor(conta: string): Promise<{ categoria: string; empresas: number }[]> {
  const linhas = await db().unsafe(
    `select coalesce(nullif(l.category, ''), 'Sem categoria') as categoria, count(*)::int as empresas
       from leads l
      where l.conta_id = $1 and l.cnpj is not null and l.status not in ('descartado', 'fechado') and not l.so_proposta
        and jsonb_array_length(coalesce((${CNPJ_JSON}) -> 'socios', '[]'::jsonb)) > 0
        and not exists (select 1 from linkedin_contatos c where c.conta_id = l.conta_id and c.lead_id = l.id)
      group by 1 order by 2 desc`,
    [conta],
  );
  return linhas.map((r) => ({ categoria: String(r.categoria), empresas: Number(r.empresas) }));
}

/**
 * Cria um contato (etapa "achar") para cada sócio pessoa física das empresas
 * escolhidas: pelas categorias marcadas (vazio = todas) ou pelos CNPJs que a
 * busca por CNAE acabou de cadastrar.
 */
export async function trazerDecisores(conta: string, o: { categorias?: string[]; cnpjs?: string[]; max?: number }): Promise<{ empresas: number; contatos: number }> {
  const cats = (o.categorias || []).filter(Boolean).slice(0, 50);
  const cnpjs = (o.cnpjs || []).map((c) => c.replace(/\D/g, '')).filter((c) => c.length === 14).slice(0, 200);
  const linhas = await db().unsafe(
    `select l.* from leads l
      where l.conta_id = $1 and l.cnpj is not null and l.status not in ('descartado', 'fechado') and not l.so_proposta
        and not exists (select 1 from linkedin_contatos c where c.conta_id = l.conta_id and c.lead_id = l.id)
        and ($2::text[] = '{}' or coalesce(nullif(l.category, ''), 'Sem categoria') = any($2::text[]))
        and ($3::text[] = '{}' or l.id = any(select 'cnpj:' || x from unnest($3::text[]) x) or (${CNPJ_JSON}) ->> 'cnpj' = any($3::text[]))
      order by l.updated_at desc
      limit $4`,
    [conta, cats, cnpjs, Math.min(o.max ?? 150, 300)],
  );
  let empresas = 0;
  let contatos = 0;
  for (const r of linhas) {
    const lead = daLinha(r);
    const socios = sociosDe(lead);
    if (!socios.length) continue;
    empresas++;
    for (const s of socios.slice(0, 3)) {
      const x = await db()`
        insert into linkedin_contatos (conta_id, lead_id, nome, cargo)
        values (${conta}, ${lead.id}, ${titulo(s)}, 'Sócio')
        on conflict (conta_id, lead_id, nome) do nothing
        returning id`;
      contatos += x.length;
    }
  }
  return { empresas, contatos };
}

/** um decisor achado à mão (de qualquer lead, ou de uma empresa nova que você achou no LinkedIn) */
export async function adicionarContato(conta: string, o: { leadId: string; nome: string; cargo: string | null; perfil: string | null }): Promise<number> {
  const [r] = await db()`
    insert into linkedin_contatos (conta_id, lead_id, nome, cargo, perfil_url, etapa)
    values (${conta}, ${o.leadId}, ${titulo(o.nome)}, ${o.cargo}, ${o.perfil}, ${o.perfil ? 'pronto' : 'achar'})
    on conflict (conta_id, lead_id, nome) do update set
      cargo = coalesce(excluded.cargo, linkedin_contatos.cargo),
      perfil_url = coalesce(excluded.perfil_url, linkedin_contatos.perfil_url),
      etapa = case when linkedin_contatos.etapa = 'achar' and excluded.perfil_url is not null then 'pronto' else linkedin_contatos.etapa end
    returning id`;
  return Number(r.id);
}

// ------------------------------------------------------------ listar

export async function listarContatos(conta: string): Promise<Contato[]> {
  const linhas = await db()`
    select c.*, l.name as empresa, l.category, l.city,
      (select texto from linkedin_acoes a where a.contato_id = c.id and a.texto is not null order by a.criado_em desc limit 1) as ultimo_texto
    from linkedin_contatos c
    join leads l on l.conta_id = c.conta_id and l.id = c.lead_id
    where c.conta_id = ${conta} and c.etapa not in ('descartado')
    order by c.etapa_em desc
    limit 2000`;
  const agora = Date.now();
  return linhas.map((r) => {
    const etapa = r.etapa as Etapa;
    const dias = (agora - new Date(r.etapa_em as string).getTime()) / 86400_000;
    const followups = Number(r.followups || 0);
    const vencido =
      (etapa === 'convite' && dias >= CONVITE_EXPIRA_DIAS) ||
      (etapa === 'mensagem' && dias >= ESPERA_FOLLOWUP_DIAS);
    return {
      id: Number(r.id),
      leadId: String(r.lead_id),
      nome: String(r.nome),
      cargo: r.cargo ? String(r.cargo) : null,
      perfilUrl: r.perfil_url ? String(r.perfil_url) : null,
      etapa,
      etapaEm: new Date(r.etapa_em as string).toISOString(),
      followups,
      empresa: nomeParaAgenda(String(r.empresa || '')),
      categoria: r.category ? String(r.category) : null,
      cidade: r.city ? String(r.city) : null,
      ultimoTexto: r.ultimo_texto ? String(r.ultimo_texto) : null,
      vencido,
      busca: linkBusca(String(r.nome), nomeParaAgenda(String(r.empresa || ''))),
    };
  });
}

export async function convitesFeitos(conta: string): Promise<{ hoje: number; semana: number }> {
  const [r] = await db()`
    select count(*) filter (where (criado_em at time zone 'America/Sao_Paulo')::date = (now() at time zone 'America/Sao_Paulo')::date)::int as hoje,
           count(*) filter (where criado_em > now() - interval '7 days')::int as semana
    from linkedin_acoes where conta_id = ${conta} and tipo = 'convite'`;
  return { hoje: Number(r?.hoje || 0), semana: Number(r?.semana || 0) };
}

// ------------------------------------------------------------ andar de etapa

/** o que cada clique faz: a etapa nova e a ação que fica registrada */
const PASSOS: Record<string, { de: Etapa[]; para: Etapa; acao: string | null }> = {
  perfil: { de: ['achar', 'pronto'], para: 'pronto', acao: null },
  convite: { de: ['pronto'], para: 'convite', acao: 'convite' },
  aceitou: { de: ['convite'], para: 'conectado', acao: 'aceitou' },
  mensagem: { de: ['conectado'], para: 'mensagem', acao: 'mensagem' },
  followup: { de: ['mensagem'], para: 'mensagem', acao: 'followup' },
  respondeu: { de: ['convite', 'conectado', 'mensagem'], para: 'conversando', acao: 'respondeu' },
  encerrar: { de: ['convite', 'mensagem', 'conectado'], para: 'sem_resposta', acao: 'encerrou' },
  descartar: { de: ['achar', 'pronto', 'convite', 'conectado', 'mensagem', 'sem_resposta'], para: 'descartado', acao: null },
  voltar: { de: ['sem_resposta', 'descartado'], para: 'pronto', acao: null },
};
export type Passo = keyof typeof PASSOS;
export const PASSOS_VALIDOS = Object.keys(PASSOS) as Passo[];

export class ErroLinkedin extends Error {
  constructor(msg: string, public status = 400) {
    super(msg);
  }
}

export async function andar(conta: string, id: number, passo: Passo, o: { texto?: string | null; perfil?: string | null; quem?: string | null }): Promise<void> {
  const p = PASSOS[passo];
  const [c] = await db()`select * from linkedin_contatos where conta_id = ${conta} and id = ${id}`;
  if (!c) throw new ErroLinkedin('Contato não encontrado.', 404);
  if (!p.de.includes(c.etapa as Etapa)) throw new ErroLinkedin('Esse passo não vale para a etapa atual. Recarregue a página.', 409);

  if (passo === 'perfil') {
    const url = normalizarPerfil(o.perfil || '');
    if (!url) throw new ErroLinkedin('Cole o endereço do perfil pessoal (linkedin.com/in/...).');
    const [dono] = await db()`select id from linkedin_contatos where conta_id = ${conta} and perfil_url = ${url} and id <> ${id}`;
    if (dono) throw new ErroLinkedin('Esse perfil já está em outro contato.', 409);
    await db()`update linkedin_contatos set perfil_url = ${url}, etapa = 'pronto', etapa_em = now() where id = ${id}`;
    return;
  }
  if (passo === 'convite') {
    const f = await convitesFeitos(conta);
    if (f.semana >= CONVITES_POR_SEMANA) throw new ErroLinkedin(`Já foram ${CONVITES_POR_SEMANA} convites nos últimos 7 dias. Passar disso faz o LinkedIn travar os convites da conta.`, 429);
    if (f.hoje >= CONVITES_POR_DIA) throw new ErroLinkedin(`Já foram ${CONVITES_POR_DIA} convites hoje. Amanhã libera de novo.`, 429);
  }
  if (passo === 'followup' && Number(c.followups) >= MAX_FOLLOWUPS) throw new ErroLinkedin(`Já foram ${MAX_FOLLOWUPS} follow-ups para essa pessoa. Encerre o contato.`, 409);

  const texto = o.texto ? String(o.texto).trim().slice(0, 3000) : null;
  await db()`
    update linkedin_contatos set
      etapa = ${p.para}, etapa_em = now(),
      followups = case when ${passo} = 'followup' then followups + 1 when ${passo} = 'voltar' then 0 else followups end
    where id = ${id}`;
  if (p.acao) await db()`insert into linkedin_acoes (conta_id, contato_id, tipo, texto) values (${conta}, ${id}, ${p.acao}, ${texto})`;

  // o lead (a empresa) acompanha: primeiro contato vira "contatado"; resposta vira "negociando"
  const leadId = String(c.lead_id);
  const [l] = await db()`select status from leads where conta_id = ${conta} and id = ${leadId}`;
  if (passo === 'convite' && l?.status === 'novo') await atualizarLead(conta, leadId, { status: 'contatado' }, o.quem ?? null);
  if (passo === 'respondeu' && l && ['novo', 'contatado'].includes(String(l.status))) await atualizarLead(conta, leadId, { status: 'negociando' }, o.quem ?? null);
  const evento: Partial<Record<Passo, string>> = {
    convite: `LinkedIn: convite enviado para ${c.nome}`,
    aceitou: `LinkedIn: ${c.nome} aceitou o convite`,
    mensagem: `LinkedIn: mensagem enviada para ${c.nome}`,
    followup: `LinkedIn: follow-up enviado para ${c.nome}`,
    respondeu: `LinkedIn: ${c.nome} respondeu`,
    encerrar: `LinkedIn: contato com ${c.nome} encerrado sem resposta`,
  };
  if (evento[passo]) await registrarEvento(conta, leadId, 'nota', evento[passo]!, o.quem ?? null);
}

// ------------------------------------------------------------ escrever

const QUE_FAZER: Record<Escrita, string> = {
  convite:
    `NOTA DO CONVITE de conexão do LinkedIn, para um dono/sócio de empresa que não conhece a Vertion. No máximo ${TAMANHO_CONVITE} caracteres. ` +
    'Cumprimente pelo primeiro nome, diga em meia frase quem você é, cite a empresa dele e o ramo (fato da ficha), e diga por que quer se conectar ' +
    '(acompanha empresas do ramo dele, trabalha com presença digital de empresas assim). NÃO venda, NÃO ofereça site, NÃO fale de preço, NÃO mande link, NÃO faça pergunta difícil. ' +
    'Termine de forma leve ("Vamos nos conectar?", "Seria bom ter você na minha rede").',
  mensagem:
    'PRIMEIRA MENSAGEM depois que a pessoa aceitou o convite. Agradeça a conexão em poucas palavras, traga UMA observação verdadeira sobre a presença digital da empresa ' +
    '(use só o que está nos fatos: sem site, site fora do ar, só rede social, site fraco; se não houver fato, pergunte como os clientes chegam hoje) ' +
    'e termine pedindo licença para compartilhar uma ideia ("Posso te mostrar uma ideia rápida?"). Sem preço, sem link, sem textão: 2 a 4 frases.',
  followup:
    'FOLLOW-UP de LinkedIn para quem aceitou a conexão mas não respondeu a mensagem. Retome em meia frase, sem cobrança e sem pressão ' +
    '(nada de "não sei se viu", "insisto", "só passando"), traga um ponto útil sobre o ramo dele e termine com uma pergunta simples. 1 a 3 frases. ' +
    'Se for o último follow-up, diga com gentileza que não vai mais insistir e deixe a porta aberta.',
};

const ESQUEMA = {
  type: 'object',
  properties: { mensagem: { type: 'string', description: 'O texto pronto para colar no LinkedIn.' } },
  required: ['mensagem'],
};

/** quando a IA falha, um texto de modelo (variado) para não travar o trabalho */
function modelo(tipo: Escrita, v: { nome: string; empresa: string; ramo: string; eu: string; minha: string; ultimo: boolean }): string {
  const s = <T,>(l: T[]) => l[Math.floor(Math.random() * l.length)];
  if (tipo === 'convite') {
    return s([
      `Olá, ${v.nome}! Sou ${v.eu}, da ${v.minha}. Acompanho empresas de ${v.ramo} e conheci a ${v.empresa}. Vamos nos conectar?`,
      `${v.nome}, tudo bem? Trabalho com presença digital de empresas de ${v.ramo} e vi a ${v.empresa}. Seria bom ter você na minha rede.`,
      `Oi, ${v.nome}! Aqui é ${v.eu}, da ${v.minha}. Pesquisando empresas de ${v.ramo} cheguei na ${v.empresa}. Posso te adicionar?`,
    ]).slice(0, TAMANHO_CONVITE);
  }
  if (tipo === 'mensagem') {
    return s([
      `Obrigado pela conexão, ${v.nome}! Dei uma olhada em como a ${v.empresa} aparece na internet e tive uma ideia. Posso te mostrar rapidinho?`,
      `${v.nome}, valeu por aceitar! Hoje os clientes da ${v.empresa} chegam mais por indicação ou pela internet? Tenho uma ideia sobre isso.`,
    ]);
  }
  return v.ultimo
    ? `${v.nome}, não vou mais insistir por aqui. Se um dia fizer sentido melhorar a presença online da ${v.empresa}, é só me chamar. Sucesso!`
    : s([
        `${v.nome}, retomando rapidinho: quem procura ${v.ramo} costuma pesquisar antes de chamar. Quer ver como a ${v.empresa} poderia aparecer?`,
        `Oi, ${v.nome}! Ficou uma ideia guardada aqui para a ${v.empresa}. Posso te mandar?`,
      ]);
}

export async function escrever(conta: string, id: number, tipo: Escrita): Promise<{ texto: string; daIa: boolean; aviso: string | null }> {
  const [c] = await db()`select * from linkedin_contatos where conta_id = ${conta} and id = ${id}`;
  if (!c) throw new ErroLinkedin('Contato não encontrado.', 404);
  const [r] = await db()`select * from leads where conta_id = ${conta} and id = ${c.lead_id}`;
  if (!r) throw new ErroLinkedin('A empresa desse contato não existe mais.', 404);
  const lead = daLinha(r);
  const t = await treinoDoRobo(conta);
  const eu = t.cfg.nome || 'Lucas';
  const minha = t.empresa || 'Vertion Stack';
  const empresa = nomeParaAgenda(lead.name);
  const ramo = (lead.category || 'o seu ramo').toLowerCase();
  const ultimo = tipo === 'followup' && Number(c.followups) + 1 >= MAX_FOLLOWUPS;
  const nome = primeiroNome(String(c.nome));

  // os últimos textos do mesmo tipo, para a IA não repetir o esqueleto
  const usados = (await db()`
    select a.texto from linkedin_acoes a
    where a.conta_id = ${conta} and a.tipo = ${tipo} and a.texto is not null
    order by a.criado_em desc limit 8`).map((x) => String(x.texto));

  const dados = (typeof lead.cnpj === 'string' ? JSON.parse(lead.cnpj) : lead.cnpj) as { anosDeMercado?: number | null } | null;
  const fatos = [
    `Pessoa: ${c.nome}${c.cargo ? ` (${c.cargo})` : ''}. Use só o primeiro nome: ${nome}.`,
    `Empresa: ${empresa}. Ramo: ${lead.category || 'não informado'}. Cidade: ${lead.city || 'não informada'}.`,
    dados?.anosDeMercado != null ? `Tempo de empresa: ${dados.anosDeMercado === 0 ? 'menos de 1 ano' : `${dados.anosDeMercado} anos`}.` : null,
    lead.websiteKind === 'none' || !lead.website ? 'Não achamos site próprio da empresa.' : null,
    lead.websiteKind === 'social' ? 'O que aparece como site é só uma rede social.' : null,
    lead.siteStatus && lead.siteStatus !== 'ok' && lead.website ? `O site cadastrado tem problema: ${lead.siteDetalhe || lead.siteStatus}.` : null,
    lead.siteNota != null && lead.siteNota < 6 ? `O site existe, mas é fraco (nota ${lead.siteNota} de 10).` : null,
    lead.instagram ? 'Tem Instagram.' : null,
  ].filter(Boolean);

  const v = { nome, empresa, ramo, eu, minha, ultimo };
  if (!cabecaLigada()) return { texto: modelo(tipo, v), daIa: false, aviso: 'A IA está desligada: saiu um texto de modelo. Ajuste antes de colar.' };
  try {
    const instrucoes =
      `Você escreve mensagens de LinkedIn para ${eu}, da ${minha} (sites, landing pages e automações para empresas). ` +
      'Português do Brasil, tom profissional e humano, frases curtas, como gente escreve no LinkedIn. ' +
      'Nunca invente fato, número, cliente, resultado ou elogio: use só os FATOS. Proibido: travessão, CAIXA ALTA, mais de 1 emoji, promessa de resultado, preço, link. ' +
      `TAREFA: ${QUE_FAZER[tipo]}${ultimo ? ' ESTE É O ÚLTIMO FOLLOW-UP.' : ''}`;
    const pedido =
      `FATOS:\n${fatos.join('\n')}\n\n` +
      (usados.length ? `NÃO repita o começo nem a estrutura destes textos já enviados:\n${usados.map((u) => `- ${u.slice(0, 300)}`).join('\n')}\n\n` : '') +
      'Devolva só o texto em "mensagem".';
    const resp = await perguntarJson<{ mensagem: string }>(instrucoes, pedido, ESQUEMA);
    let texto = String(resp.dados?.mensagem || '').replace(/\s*[—–]\s*/g, ', ').trim();
    if (!texto) throw new Error('vazio');
    let aviso: string | null = null;
    if (tipo === 'convite' && texto.length > TAMANHO_CONVITE) {
      texto = texto.slice(0, TAMANHO_CONVITE).replace(/\s+\S*$/, '');
      aviso = `O convite foi cortado em ${TAMANHO_CONVITE} caracteres (limite do LinkedIn). Confira o fim antes de colar.`;
    }
    return { texto, daIa: true, aviso };
  } catch (e) {
    console.error('[linkedin] escrever', e instanceof Error ? e.message : e);
    return { texto: modelo(tipo, v), daIa: false, aviso: 'A IA não respondeu agora: saiu um texto de modelo. Ajuste antes de colar.' };
  }
}

// ------------------------------------------------------------ placar

export async function placarLinkedin(conta: string, desde: Date | null): Promise<{ convites: number; aceitos: number; mensagens: number; responderam: number }> {
  const [r] = await db()`
    select
      count(distinct contato_id) filter (where tipo = 'convite')::int as convites,
      count(distinct contato_id) filter (where tipo = 'aceitou')::int as aceitos,
      count(distinct contato_id) filter (where tipo = 'mensagem')::int as mensagens,
      count(distinct contato_id) filter (where tipo = 'respondeu')::int as responderam
    from linkedin_acoes
    where conta_id = ${conta} and (${desde}::timestamptz is null or criado_em >= ${desde}::timestamptz)`;
  return { convites: Number(r?.convites || 0), aceitos: Number(r?.aceitos || 0), mensagens: Number(r?.mensagens || 0), responderam: Number(r?.responderam || 0) };
}
