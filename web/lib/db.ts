/**
 * Camada de dados dos leads.
 *
 * Toda função recebe a conta como primeiro argumento e toda consulta filtra
 * por ela. Não existe caminho que leia ou grave lead sem conta: é isso que
 * impede alguém de ver o lead de outra pessoa trocando o id na URL — o id
 * sozinho não acha nada fora da própria conta.
 *
 * A conta vem sempre da sessão (ou da chave da extensão) resolvida no
 * servidor, nunca de algo que o navegador mande.
 */

import { classifyWebsite, type WebsiteKind } from './classify';
import type { SiteStatus } from './verificar-site';
import type { AvaliacaoSite } from './nota-site';
import { temperaturaDoLead, type Nivel } from './temperatura';
import { db, json, temBanco } from './sql';
import { numeroWhatsapp, tipoDoTelefone, type TipoTelefone } from './telefone';
import { registrarEvento, rotuloDoStatus } from './eventos';
import { emailValido } from './email-lead';
import type { Redes } from './redes';

export { temBanco };

export type Status = 'novo' | 'contatado' | 'negociando' | 'fechado' | 'descartado';

/** negócio do mesmo nicho e cidade, com site bom, achado na mesma página da busca */
export interface Concorrente {
  nome: string;
  site: string;
  nota: number;
  avaliacoes: number | null;
}

export interface Lead {
  id: string;
  name: string;
  category: string | null;
  searchTerm: string | null;
  city: string | null;
  phone: string | null;
  address: string | null;
  website: string | null;
  websiteKind: WebsiteKind;
  websiteLabel: string | null;
  isLead: boolean;
  rating: number | null;
  reviews: number | null;
  mapsUrl: string | null;
  lat: number | null;
  lng: number | null;
  hours: string | null;
  /** fotos no perfil do Google; null quando o lead não veio da busca do Google */
  fotosGoogle: number | null;
  /** para qual oferta ("o que você vende", lib/ofertas) o lead foi achado */
  oferta: string;
  /** o site não tem pixel/tag de anúncio; null quando não foi conferido */
  semAnuncio: boolean | null;
  status: Status;
  notes: string | null;
  /** resultado da verificação do site; null enquanto ninguém verificou */
  siteStatus: SiteStatus | null;
  siteDetalhe: string | null;
  siteVerificadoEm: string | null;
  /** nota de 0 a 10 do site que está no ar (lib/nota-site); null quando não foi medido */
  siteNota: number | null;
  siteAvaliacao: AvaliacaoSite | null;
  /** no exterior: o melhor vizinho com site bom achado na mesma busca (para o e-mail citar) */
  concorrente: Concorrente | null;
  /** links que a empresa publica no site (Instagram, Facebook, Yelp...) */
  redes: Redes | null;
  /** quem rodou a extensão que trouxe este comércio */
  coletadoPor: string | null;
  /** quem mexeu no status por último — é quem está cuidando do lead */
  responsavel: string | null;
  /** perfil do Instagram, separado do site: muitos comércios têm um e não o outro */
  instagram: string | null;
  /** e-mail do comércio (achado no site, digitado ou importado) */
  email: string | null;
  /** o número para abrir no WhatsApp (55 + DDD + número) e de onde ele veio */
  whatsapp: string | null;
  whatsappFonte: 'link' | 'celular' | null;
  /** o telefone do Maps é celular ou fixo */
  telefoneTipo: TipoTelefone | null;
  /** de onde veio: 'maps' pela extensão, 'manual' cadastrado à mão */
  origem: string;
  /** um comércio ou uma pessoa que quer um projeto */
  tipo: 'comercio' | 'pessoa';
  /** o que ele quer (ids de lib/interesses) */
  interesse: string[];
  /** a ideia que ele contou, para a reunião */
  ideia: string | null;
  /** por que o lead foi perdido (lib/perda), só quando o status é "descartado" */
  motivoPerda: string | null;
  /** proposta feita sem cadastrar cliente: não aparece na lista de leads */
  soProposta: boolean;
  /**
   * Endereço do site de prévia publicado para este comércio.
   * Fica no lead, e não dentro da proposta, porque a prévia é usada antes
   * de existir proposta — é ela que abre a conversa.
   */
  previaUrl: string | null;
  /**
   * Dados da Receita Federal, quando o CNPJ foi consultado.
   *
   * Não vem do Maps: é preenchido à mão quando o número aparece no rodapé
   * do site, na nota ou na conversa. Guarda o retorno inteiro porque o que
   * interessa varia — tempo de mercado na abordagem, porte e regime no
   * preço, situação cadastral para não perder tempo com empresa baixada.
   */
  cnpj: unknown | null;
  /**
   * O que você preencheu à mão sobre o comércio para a prévia sair boa.
   *
   * O Maps entrega nome, telefone e endereço; o que faz a landing parecer
   * feita para aquele negócio — cor da marca, o que destacar, os serviços
   * reais, referências visuais — não vem de lugar nenhum e precisa ser
   * digitado uma vez.
   */
  briefing: unknown | null;
  /** quando a mensagem saiu de verdade; null enquanto não saiu */
  contatadoEm: string | null;
  /** a simulação de proposta montada para este lead */
  proposta: unknown | null;
  /** o cliente abriu o link público da proposta: a primeira vez, a última e quantas vezes */
  propostaPrimeiraEm: string | null;
  propostaAbertaEm: string | null;
  propostaAberturas: number;
  /** "ligar dia 12": quando lembrar de voltar a este lead, e o quê */
  lembreteEm: string | null;
  lembreteTexto: string | null;
  /**
   * Caminho público da proposta. Não existe no banco: a rota calcula na
   * hora, porque o token depende de um segredo que só o servidor tem.
   */
  linkProposta?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Filtros {
  busca?: string;
  kinds?: WebsiteKind[];
  status?: Status[];
  city?: string;
  category?: string;
  somenteLeads?: boolean;
  comTelefone?: boolean;
  /** só os que a verificação mostrou que não estão de pé */
  siteQuebrado?: boolean;
  /** quem está cuidando: um nome, ou 'ninguem' para os sem dono */
  responsavel?: string;
  /** níveis de temperatura a mostrar; vazio ou ausente mostra todos */
  temperatura?: Nivel[];
  /**
   * brasil = leads do Google Maps e cadastro manual; receita = os que vieram
   * da base da Receita (busca por CNAE ou lista de CNPJ, 02/12/2026);
   * exterior = telefone com código de outro país. Ausente mostra todos.
   */
  origem?: 'brasil' | 'receita' | 'exterior';
  /** só quem já tem e-mail, ou só quem ainda não tem */
  email?: 'com' | 'sem';
  limit?: number;
  offset?: number;
  ordem?: 'recentes' | 'nome' | 'avaliacoes' | 'temperatura';
}

// ------------------------------------------------------------ util

function normalizarId(bruto: string): string {
  return bruto.trim().toLowerCase().slice(0, 300);
}

/** limpa e reclassifica o que chegou da extensão — nunca confiar no cliente */
export function normalizarLead(
  cru: Record<string, unknown>,
  coletadoPor?: string | null,
  origem: string = 'maps',
): Lead | null {
  const nome = String(cru.name || '').trim();
  if (!nome) return null;

  const chave = String(cru.placeKey || cru.id || `${nome}|${cru.address || ''}`);
  const veredito = classifyWebsite(typeof cru.website === 'string' ? cru.website : null);
  const agora = new Date().toISOString();

  const num = (v: unknown): number | null => {
    const n = typeof v === 'number' ? v : parseFloat(String(v));
    return Number.isFinite(n) ? n : null;
  };
  const texto = (v: unknown, max = 500): string | null => {
    const s = v === null || v === undefined ? '' : String(v).trim();
    return s ? s.slice(0, max) : null;
  };
  // só endereço http(s): um "javascript:..." no campo do Maps viraria link clicável no painel
  const link = (v: unknown, max = 900): string | null => {
    const s = texto(v, max);
    return s && /^https?:\/\//i.test(s) ? s : null;
  };

  const phone = texto(cru.phone, 40);
  const telefoneTipo = tipoDoTelefone(phone);
  // WhatsApp achado num link da própria empresa vale mais que o celular do Maps
  const doLink = typeof cru.whatsapp === 'string' ? numeroWhatsapp(cru.whatsapp) : null;
  const doCelular = telefoneTipo === 'celular' ? numeroWhatsapp(phone) : null;

  return {
    id: normalizarId(chave),
    name: nome.slice(0, 250),
    category: texto(cru.category, 120),
    searchTerm: texto(cru.searchTerm, 120),
    city: texto(cru.city, 120),
    phone,
    address: texto(cru.address, 300),
    website: veredito.url,
    websiteKind: veredito.kind,
    websiteLabel: veredito.label,
    isLead: veredito.isLead,
    rating: num(cru.rating),
    reviews: num(cru.reviews),
    mapsUrl: link(cru.mapsUrl),
    lat: num(cru.lat),
    lng: num(cru.lng),
    hours: texto(cru.hours, 200),
    fotosGoogle: typeof cru.fotos === 'number' ? cru.fotos : null,
    oferta: typeof cru.oferta === 'string' ? cru.oferta : 'sites',
    semAnuncio: null,
    status: 'novo',
    // anotação só vem do cadastro manual e da planilha; numa coleta repetida o update não mexe nela
    notes: texto(cru.notes, 2000),
    instagram: link(cru.instagram, 300),
    email: emailValido(cru.email),
    whatsapp: doLink || doCelular,
    whatsappFonte: doLink ? 'link' : doCelular ? 'celular' : null,
    telefoneTipo,
    origem,
    previaUrl: link(cru.previaUrl, 500),
    tipo: cru.tipo === 'pessoa' ? 'pessoa' : 'comercio',
    interesse: [],
    ideia: null,
    motivoPerda: null,
    soProposta: false,
    cnpj: null,
    briefing: null,
    contatadoEm: null,
    siteStatus: null,
    siteDetalhe: null,
    siteVerificadoEm: null,
    siteNota: null,
    siteAvaliacao: null,
    concorrente: null,
    redes: null,
    coletadoPor: coletadoPor || null,
    responsavel: null,
    proposta: null,
    propostaPrimeiraEm: null,
    propostaAbertaEm: null,
    propostaAberturas: 0,
    lembreteEm: null,
    lembreteTexto: null,
    createdAt: agora,
    updatedAt: agora,
  };
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function daLinha(r: any): Lead {
  return {
    id: r.id,
    name: r.name,
    category: r.category,
    searchTerm: r.search_term,
    city: r.city,
    phone: r.phone,
    address: r.address,
    website: r.website,
    websiteKind: r.website_kind,
    websiteLabel: r.website_label,
    isLead: r.is_lead,
    rating: r.rating === null ? null : Number(r.rating),
    reviews: r.reviews === null ? null : Number(r.reviews),
    mapsUrl: r.maps_url,
    lat: r.lat === null ? null : Number(r.lat),
    lng: r.lng === null ? null : Number(r.lng),
    hours: r.hours,
    fotosGoogle: r.fotos_google === null || r.fotos_google === undefined ? null : Number(r.fotos_google),
    oferta: r.oferta || 'sites',
    semAnuncio: r.sem_anuncio ?? null,
    status: r.status,
    notes: r.notes,
    siteStatus: r.site_status,
    siteDetalhe: r.site_detalhe,
    siteVerificadoEm: r.site_verificado_em ? new Date(r.site_verificado_em).toISOString() : null,
    siteNota: r.site_nota === null || r.site_nota === undefined ? null : Number(r.site_nota),
    siteAvaliacao: json<AvaliacaoSite>(r.site_avaliacao),
    concorrente: json<Concorrente>(r.concorrente),
    redes: json<Redes>(r.redes),
    instagram: r.instagram,
    email: r.email ?? null,
    whatsapp: r.whatsapp ?? null,
    whatsappFonte: r.whatsapp_fonte ?? null,
    telefoneTipo: r.telefone_tipo ?? null,
    origem: r.origem || 'maps',
    tipo: r.tipo === 'pessoa' ? 'pessoa' : 'comercio',
    interesse: Array.isArray(r.interesse) ? r.interesse : [],
    ideia: r.ideia ?? null,
    motivoPerda: r.motivo_perda ?? null,
    soProposta: Boolean(r.so_proposta),
    previaUrl: r.previa_url,
    cnpj: json(r.cnpj),
    briefing: json(r.briefing),
    contatadoEm: r.contatado_em ? new Date(r.contatado_em).toISOString() : null,
    coletadoPor: r.coletado_por,
    responsavel: r.responsavel,
    proposta: json(r.proposta),
    propostaPrimeiraEm: r.proposta_primeira_em ? new Date(r.proposta_primeira_em).toISOString() : null,
    propostaAbertaEm: r.proposta_aberta_em ? new Date(r.proposta_aberta_em).toISOString() : null,
    propostaAberturas: Number(r.proposta_aberturas) || 0,
    lembreteEm: r.lembrete_em ? new Date(r.lembrete_em).toISOString() : null,
    lembreteTexto: r.lembrete_texto ?? null,
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
  };
}

// ---------------------------------------------------------- escrita

export interface ResultadoGravacao {
  recebidos: number;
  novos: number;
  atualizados: number;
  /** comércios novos que ficaram de fora porque a cota da semana acabou */
  barradosPelaCota: number;
}

/** quais destes ids a conta ainda não tem */
export async function idsNovos(conta: string, ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const existentes = await db()`select id from leads where conta_id = ${conta} and id = any(${ids}::text[])`;
  const tem = new Set(existentes.map((r) => r.id as string));
  return ids.filter((id) => !tem.has(id));
}

/**
 * Grava o lote. Um comércio já conhecido tem os dados do Maps atualizados,
 * mas o status e as anotações que você escreveu ficam intactos — senão uma
 * nova varredura apagaria seu trabalho de prospecção.
 *
 * `permitidosNovos` é quantos comércios novos a cota deixa entrar; os que
 * passarem disso são descartados aqui (atualizar um já conhecido não gasta
 * cota). `undefined` significa sem limite.
 */
export async function salvarLeads(conta: string, leads: Lead[], permitidosNovos?: number): Promise<ResultadoGravacao> {
  if (!leads.length) return { recebidos: 0, novos: 0, atualizados: 0, barradosPelaCota: 0 };

  const novosIds = new Set(await idsNovos(conta, leads.map((l) => l.id)));
  let vagas = permitidosNovos ?? Infinity;
  let barrados = 0;
  const aceitos: Lead[] = [];
  for (const l of leads) {
    if (novosIds.has(l.id)) {
      if (vagas <= 0) {
        barrados++;
        continue;
      }
      vagas--;
    }
    aceitos.push(l);
  }

  const sql = db();
  for (const l of aceitos) {
    await sql`
      insert into leads (
        conta_id, id, name, category, search_term, city, phone, address, website,
        website_kind, website_label, is_lead, rating, reviews, maps_url,
        lat, lng, hours, status, coletado_por, instagram, origem, notes,
        whatsapp, whatsapp_fonte, telefone_tipo, email, fotos_google,
        site_status, site_detalhe, site_verificado_em, site_nota, site_avaliacao, concorrente, redes, oferta, sem_anuncio, updated_at
      ) values (
        ${conta}, ${l.id}, ${l.name}, ${l.category}, ${l.searchTerm}, ${l.city}, ${l.phone},
        ${l.address}, ${l.website}, ${l.websiteKind}, ${l.websiteLabel}, ${l.isLead},
        ${l.rating}, ${l.reviews}, ${l.mapsUrl}, ${l.lat}, ${l.lng}, ${l.hours},
        'novo', ${l.coletadoPor}, ${l.instagram}, ${l.origem}, ${l.notes},
        ${l.whatsapp}, ${l.whatsappFonte}, ${l.telefoneTipo}, ${l.email}, ${l.fotosGoogle},
        ${l.siteStatus}, ${l.siteDetalhe}, ${l.siteVerificadoEm}, ${l.siteNota}, ${l.siteAvaliacao ? JSON.stringify(l.siteAvaliacao) : null}::jsonb, ${l.concorrente ? JSON.stringify(l.concorrente) : null}::jsonb, ${l.redes ? JSON.stringify(l.redes) : null}::jsonb, ${l.oferta}, ${l.semAnuncio}, now()
      )
      on conflict (conta_id, id) do update set
        name          = excluded.name,
        category      = coalesce(excluded.category, leads.category),
        search_term   = coalesce(excluded.search_term, leads.search_term),
        city          = coalesce(excluded.city, leads.city),
        phone         = coalesce(excluded.phone, leads.phone),
        address       = coalesce(excluded.address, leads.address),
        website       = excluded.website,
        website_kind  = excluded.website_kind,
        website_label = excluded.website_label,
        is_lead       = excluded.is_lead,
        rating        = coalesce(excluded.rating, leads.rating),
        reviews       = coalesce(excluded.reviews, leads.reviews),
        maps_url      = coalesce(excluded.maps_url, leads.maps_url),
        lat           = coalesce(excluded.lat, leads.lat),
        lng           = coalesce(excluded.lng, leads.lng),
        hours         = coalesce(excluded.hours, leads.hours),
        coletado_por  = coalesce(leads.coletado_por, excluded.coletado_por),
        instagram     = coalesce(excluded.instagram, leads.instagram),
        -- o WhatsApp de link nunca é rebaixado para o "provável" de uma coleta nova
        whatsapp       = case when leads.whatsapp_fonte = 'link' and excluded.whatsapp_fonte is distinct from 'link'
                              then leads.whatsapp else coalesce(excluded.whatsapp, leads.whatsapp) end,
        whatsapp_fonte = case when leads.whatsapp_fonte = 'link' and excluded.whatsapp_fonte is distinct from 'link'
                              then leads.whatsapp_fonte else coalesce(excluded.whatsapp_fonte, leads.whatsapp_fonte) end,
        telefone_tipo  = coalesce(excluded.telefone_tipo, leads.telefone_tipo),
        -- o e-mail que a pessoa corrigiu à mão não é trocado por um achado depois
        email          = coalesce(leads.email, excluded.email),
        fotos_google   = coalesce(excluded.fotos_google, leads.fotos_google),
        sem_anuncio    = coalesce(excluded.sem_anuncio, leads.sem_anuncio),
        site_status        = coalesce(excluded.site_status, leads.site_status),
        site_nota          = coalesce(excluded.site_nota, leads.site_nota),
        site_avaliacao     = coalesce(excluded.site_avaliacao, leads.site_avaliacao),
        concorrente        = coalesce(excluded.concorrente, leads.concorrente),
        redes              = coalesce(excluded.redes, leads.redes),
        site_detalhe       = coalesce(excluded.site_detalhe, leads.site_detalhe),
        site_verificado_em = coalesce(excluded.site_verificado_em, leads.site_verificado_em),
        updated_at    = now()
    `;
  }

  const novos = aceitos.filter((l) => novosIds.has(l.id)).length;
  return { recebidos: leads.length, novos, atualizados: aceitos.length - novos, barradosPelaCota: barrados };
}

/**
 * Mexer no status ou na anotação marca a pessoa como responsável pelo lead.
 * É assim que quem divide a conta sabe quem já pegou quem, sem precisar
 * combinar nada — e sem ligar duas vezes para o mesmo comércio.
 *
 * Voltar um lead para "novo" solta o responsável: ele fica livre de novo.
 */
export async function atualizarLead(
  conta: string,
  id: string,
  patch: { status?: Status; notes?: string | null; proposta?: unknown; previaUrl?: string | null; cnpj?: unknown; briefing?: unknown; email?: string | null; motivoPerda?: string | null },
  quem?: string | null,
): Promise<Lead | null> {
  const soltar = patch.status === 'novo';
  const [antes] = await db()`select status, notes, proposta, previa_url from leads where conta_id = ${conta} and id = ${id}`;
  const linhas = await db()`
    update leads set
      status      = coalesce(${patch.status ?? null}, status),
      notes       = case when ${patch.notes !== undefined} then ${patch.notes ?? null} else notes end,
      proposta    = case when ${patch.proposta !== undefined}
                         then ${patch.proposta === null || patch.proposta === undefined ? null : JSON.stringify(patch.proposta)}::jsonb
                         else proposta end,
      previa_url  = case when ${patch.previaUrl !== undefined}
                         then ${patch.previaUrl ?? null} else previa_url end,
      cnpj        = case when ${patch.cnpj !== undefined}
                         then ${patch.cnpj === null || patch.cnpj === undefined ? null : JSON.stringify(patch.cnpj)}::jsonb
                         else cnpj end,
      email       = case when ${patch.email !== undefined} then ${patch.email ?? null} else email end,
      motivo_perda = case when ${patch.motivoPerda !== undefined} then ${patch.motivoPerda ?? null} else motivo_perda end,
      briefing    = case when ${patch.briefing !== undefined}
                         then ${patch.briefing === null || patch.briefing === undefined ? null : JSON.stringify(patch.briefing)}::jsonb
                         else briefing end,
      responsavel = case
                      when ${soltar} then null
                      else coalesce(${quem ?? null}, responsavel)
                    end,
      updated_at  = now()
    where conta_id = ${conta} and id = ${id}
    returning *
  `;
  if (!linhas.length) return null;
  if (patch.status) await acompanharNoFunil(conta, id, patch.status);
  const depois = daLinha(linhas[0]);
  if (antes) await anotarMudancas(conta, id, antes, depois, patch, quem ?? null);
  return depois;
}

/** o que mudou vira linha no histórico da ficha (lib/eventos) */
async function anotarMudancas(
  conta: string,
  id: string,
  antes: Record<string, any>,
  depois: Lead,
  patch: { status?: Status; notes?: string | null; proposta?: unknown; previaUrl?: string | null },
  quem: string | null,
): Promise<void> {
  if (patch.status && antes.status !== depois.status) {
    await registrarEvento(conta, id, 'status', `${rotuloDoStatus(antes.status)} → ${rotuloDoStatus(depois.status)}`, quem);
  }
  if (patch.notes !== undefined && (antes.notes || '') !== (depois.notes || '')) {
    await registrarEvento(conta, id, 'nota', depois.notes ? `Anotação: “${depois.notes.slice(0, 160)}”` : 'Anotação apagada', quem);
  }
  if (patch.proposta !== undefined && patch.proposta) {
    const velha = (antes.proposta && typeof antes.proposta === 'object' ? antes.proposta : null) as Record<string, unknown> | null;
    const nova = depois.proposta as Record<string, unknown> | null;
    if (nova?.fechado && !velha?.fechado) await registrarEvento(conta, id, 'proposta_fechada', 'Cliente fechou a proposta', quem);
    else if (!velha) await registrarEvento(conta, id, 'proposta', 'Proposta montada', quem);
    else if (JSON.stringify(velha) !== JSON.stringify(nova)) await registrarEvento(conta, id, 'proposta', 'Proposta atualizada', quem);
  }
  if (patch.previaUrl !== undefined && patch.previaUrl && patch.previaUrl !== antes.previa_url) {
    await registrarEvento(conta, id, 'previa', 'Prévia do site publicada', quem);
  }
}

/**
 * Mudou o status pelo painel (ou fechou pela proposta): o card do CRM vai
 * junto, para a primeira etapa do mesmo funil que corresponde ao novo status.
 * Lead que ainda não está em funil nenhum entra no primeiro funil da conta
 * assim que sai de "novo" — é o que mantém o CRM cheio sem trabalho dobrado.
 * Se o funil não tem etapa para aquele status, o card fica onde está.
 */
async function acompanharNoFunil(conta: string, id: string, status: Status): Promise<void> {
  await db()`
    with atual as (
      select l.etapa_id, e.funil_id, e.situacao
      from leads l left join etapas e on e.id = l.etapa_id
      where l.conta_id = ${conta} and l.id = ${id}
    ),
    funil as (
      select coalesce(
        (select funil_id from atual),
        case when ${status} <> 'novo' then (select id from funis where conta_id = ${conta} order by posicao, criado_em limit 1) end
      ) as id
    ),
    destino as (
      select e.id from etapas e, funil f
      where e.funil_id = f.id and e.conta_id = ${conta} and e.situacao = ${status}
      order by e.posicao limit 1
    )
    update leads set etapa_id = (select id from destino), etapa_em = now(),
      etapa_ordem = extract(epoch from now())
    where conta_id = ${conta} and id = ${id} and not so_proposta
      and exists (select 1 from destino)
      and coalesce((select situacao from atual), '') <> ${status}
  `;
}

/**
 * O cliente abriu o link da proposta. Aberturas seguidas contam uma vez a
 * cada 30 minutos — recarregar a página ou voltar a ela logo depois não é
 * "abriu de novo". A data da última abertura sempre atualiza.
 */
export async function marcarPropostaAberta(conta: string, id: string): Promise<void> {
  const r = await db()`
    update leads set
      proposta_aberturas = proposta_aberturas + case
        when proposta_aberta_em is null or proposta_aberta_em < now() - interval '30 minutes' then 1 else 0 end,
      proposta_primeira_em = coalesce(proposta_primeira_em, now()),
      proposta_aberta_em = now()
    where conta_id = ${conta} and id = ${id}
    returning proposta_aberturas, (proposta_aberta_em = proposta_primeira_em) as primeira
  `;
  // no histórico, uma linha por abertura que contou (não a cada recarregar)
  if (r.length) {
    const n = Number(r[0].proposta_aberturas) || 0;
    const [ult] = await db()`select detalhe from lead_eventos where conta_id = ${conta} and lead_id = ${id} and tipo = 'proposta_aberta' order by id desc limit 1`;
    const texto = n <= 1 ? 'Cliente abriu a proposta' : `Cliente abriu a proposta de novo (${n}ª vez)`;
    if (!ult || ult.detalhe !== texto) await registrarEvento(conta, id, 'proposta_aberta', texto, null);
  }
}

/**
 * Guarda o resultado da verificação do site.
 *
 * Quando a checagem mostra que o site não está de pé, o comércio volta a
 * ser oportunidade (is_lead), porque na prática ele está sem site — mesmo
 * tendo um endereço cadastrado no Google.
 */
export async function marcarVerificacao(
  conta: string,
  id: string,
  v: { status: string; detalhe: string; viraLead: boolean },
): Promise<void> {
  await db()`
    update leads set
      site_status        = ${v.status},
      site_detalhe       = ${v.detalhe},
      site_verificado_em = now(),
      is_lead            = case when ${v.viraLead} then true else is_lead end,
      updated_at         = now()
    where conta_id = ${conta} and id = ${id}
  `;
}

/** os leads que têm site cadastrado e ainda não foram verificados */
export async function paraVerificar(conta: string, limite: number): Promise<Lead[]> {
  const linhas = await db()`
    select * from leads
    where conta_id = ${conta} and website is not null and website <> '' and site_status is null
    order by created_at desc
    limit ${limite}
  `;
  return linhas.map(daLinha);
}

/** quantos ainda faltam verificar */
export async function faltamVerificar(conta: string): Promise<number> {
  const r = await db()`
    select count(*)::int as n from leads
    where conta_id = ${conta} and website is not null and website <> '' and site_status is null
  `;
  return r[0].n as number;
}

/** um lead só — usado pela página pública da proposta, que já resolveu a conta pelo token */
export async function buscarLead(conta: string, id: string): Promise<Lead | null> {
  const linhas = await db()`select * from leads where conta_id = ${conta} and id = ${id} limit 1`;
  return linhas.length ? daLinha(linhas[0]) : null;
}

/** o que dá para corrigir à mão num lead (tela "Editar lead") */
export interface EdicaoLead {
  name: string;
  category: string;
  phone: string;
  /** WhatsApp de verdade, quando é diferente do telefone (ou o telefone é fixo) */
  whatsapp: string;
  email: string;
  city: string;
  address: string;
  website: string;
  instagram: string;
  mapsUrl: string;
  tipo: 'comercio' | 'pessoa';
  interesse: string[];
  ideia: string;
}

const ROTULO_CAMPO: Record<string, string> = {
  name: 'nome', category: 'ramo', phone: 'telefone', whatsapp: 'WhatsApp', email: 'e-mail', city: 'cidade',
  address: 'endereço', website: 'site', instagram: 'Instagram', mapsUrl: 'link do Maps', tipo: 'tipo', interesse: 'o que ele quer', ideia: 'ideia',
};

/**
 * Corrige os dados de um lead. O que depende deles é recalculado do mesmo
 * jeito que na busca: WhatsApp (o digitado vale mais que o telefone; sem ele,
 * o celular vira WhatsApp), tipo de telefone e o tipo de site. Site trocado
 * apaga a verificação antiga, que era do endereço anterior. O id não muda
 * (conversas, propostas e histórico continuam ligados). Fica no histórico o
 * que mudou e quem mudou.
 */
export async function editarLead(conta: string, id: string, e: EdicaoLead, quem: string | null): Promise<Lead | null> {
  const antes = await buscarLead(conta, id);
  if (!antes) return null;
  const novo = normalizarLead(
    { placeKey: id, name: e.name, category: e.category, phone: e.phone, whatsapp: e.whatsapp, email: e.email, city: e.city, address: e.address, website: e.website, instagram: e.instagram, mapsUrl: e.mapsUrl },
    quem,
    antes.origem,
  );
  if (!novo) return null;

  const siteMudou = (novo.website || null) !== (antes.website || null);
  const interesse = Array.isArray(e.interesse) ? e.interesse : [];
  const ideia = e.ideia.trim() ? e.ideia.trim().slice(0, 3000) : null;
  await db()`
    update leads set
      name = ${novo.name}, category = ${novo.category}, phone = ${novo.phone},
      whatsapp = ${novo.whatsapp}, whatsapp_fonte = ${novo.whatsappFonte}, telefone_tipo = ${novo.telefoneTipo},
      email = ${novo.email}, city = ${novo.city}, address = ${novo.address},
      website = ${novo.website}, website_kind = ${novo.websiteKind}, website_label = ${novo.websiteLabel}, is_lead = ${novo.isLead},
      instagram = ${novo.instagram}, maps_url = ${novo.mapsUrl},
      tipo = ${e.tipo === 'pessoa' ? 'pessoa' : 'comercio'}, interesse = ${interesse}, ideia = ${ideia},
      site_status = case when ${siteMudou} then null else site_status end,
      site_detalhe = case when ${siteMudou} then null else site_detalhe end,
      site_verificado_em = case when ${siteMudou} then null else site_verificado_em end,
      updated_at = now()
    where conta_id = ${conta} and id = ${id}
  `;
  const depois = await buscarLead(conta, id);
  if (!depois) return null;

  const mudou = (Object.keys(ROTULO_CAMPO) as (keyof typeof ROTULO_CAMPO)[]).filter((k) => {
    const a = (antes as unknown as Record<string, unknown>)[k];
    const b = (depois as unknown as Record<string, unknown>)[k];
    return JSON.stringify(a ?? null) !== JSON.stringify(b ?? null);
  });
  if (mudou.length) {
    const detalhe = mudou.includes('whatsapp') && depois.whatsapp ? ` (WhatsApp agora ${depois.whatsapp})` : '';
    await registrarEvento(conta, id, 'nota', `Dados editados: ${mudou.map((k) => ROTULO_CAMPO[k]).join(', ')}${detalhe}`, quem);
  }
  return depois;
}

export async function apagarLead(conta: string, id: string): Promise<boolean> {
  const r = await db()`delete from leads where conta_id = ${conta} and id = ${id} returning id`;
  return r.length > 0;
}

/**
 * Apaga exatamente os leads que um conjunto de filtros seleciona.
 *
 * Existe em vez de um "apagar tudo" seco porque limpar a base inteira
 * raramente é o que se quer: o caso comum é varrer os frios, ou os de uma
 * cidade que não compensou. Sem filtro nenhum, isto é o apagar tudo.
 *
 * Recebe os ids já resolvidos pela mesma função que monta a lista na tela,
 * então o que some é o que estava à vista — e não um conjunto diferente
 * porque a consulta de apagar interpretou o filtro de outro jeito.
 */
export async function apagarPorFiltro(conta: string, f: Filtros): Promise<number> {
  const alvos = await todosOsLeads(conta, { ...f, limit: 2000, offset: 0 });
  const ids = alvos.map((l) => l.id);
  if (!ids.length) return 0;
  const r = await db()`delete from leads where conta_id = ${conta} and id = any(${ids}::text[]) returning id`;
  return r.length;
}

// ---------------------------------------------------------- leitura

export interface PaginaDeLeads {
  leads: Lead[];
  total: number;
  resumo: Record<string, number>;
  cidades: string[];
  categorias: string[];
  /** quantos leads há em cada aba (Brasil e Exterior), sem os outros filtros */
  origens: { brasil: number; receita: number; exterior: number };
}

export async function listarLeads(conta: string, f: Filtros): Promise<PaginaDeLeads> {
  const sql = db();
  const limit = Math.min(f.limit ?? 200, 2000);
  const offset = f.offset ?? 0;

  // filtros opcionais com o truque do "parâmetro nulo desliga a condição"
  const kinds = f.kinds?.length ? f.kinds : null;
  const statusList = f.status?.length ? f.status : null;
  const busca = f.busca ? `%${f.busca}%` : null;
  const city = f.city ? `%${f.city}%` : null;
  const category = f.category ? `%${f.category}%` : null;
  const ordem = f.ordem || 'recentes';

  /*
   * Temperatura não é coluna: é regra em TypeScript, e traduzi-la para SQL
   * criaria uma segunda cópia que sai do lugar na primeira vez que os pesos
   * mudarem. Então nesse modo a consulta traz o conjunto filtrado inteiro,
   * a nota é calculada aqui e a página é recortada depois. O teto de 5.000
   * existe para uma base grande não virar uma varredura silenciosa.
   */
  const porTemperatura = ordem === 'temperatura' || Boolean(f.temperatura?.length);
  const limitSql = porTemperatura ? 5000 : limit;
  const offsetSql = porTemperatura ? 0 : offset;

  /*
   * Exterior é quem tem telefone com código de outro país: é a mesma prova
   * que lib/pais usa para tratar o lead como estrangeiro, só que em SQL.
   */
  const ehExterior = sql`(coalesce(phone, '') like '+%' and coalesce(phone, '') not like '+55%')`;
  const ehReceita = sql`(coalesce(origem, '') in ('cnae', 'cnpj'))`;
  const daOrigem =
    f.origem === 'exterior'
      ? sql`and ${ehExterior}`
      : f.origem === 'receita'
        ? sql`and not ${ehExterior} and ${ehReceita}`
        : f.origem === 'brasil'
          ? sql`and not ${ehExterior} and not ${ehReceita}`
          : sql``;

  const onde = sql`
    conta_id = ${conta} and not so_proposta ${daOrigem}
      and (${f.email ?? null}::text is null or (${f.email === 'com'}) = (email is not null))
      and (${kinds}::text[] is null or website_kind = any(${kinds}::text[]))
      and (${statusList}::text[] is null or status = any(${statusList}::text[]))
      and (${f.somenteLeads ? true : null}::boolean is null or is_lead = true)
      and (${f.comTelefone ? true : null}::boolean is null or (phone is not null and phone <> ''))
      and (${f.siteQuebrado ? true : null}::boolean is null or site_status = any(${SITE_QUEBRADO}::text[]))
      and (${f.responsavel ?? null}::text is null
           or (${f.responsavel === 'ninguem'} and responsavel is null)
           or responsavel = ${f.responsavel ?? null})
      and (${city}::text is null or city ilike ${city})
      and (${category}::text is null or category ilike ${category})
      and (${busca}::text is null or name ilike ${busca} or address ilike ${busca}
           or phone ilike ${busca} or category ilike ${busca} or city ilike ${busca})
  `;

  const [linhas, totalRow, porTipo, porStatus, oportunidades, porPessoa, quebrados, cidades, categorias, paraTemperatura, porOrigem, porEmail] =
    await Promise.all([
      sql`
        select * from leads where ${onde}
        order by
          case when ${ordem} = 'nome' then name end asc,
          case when ${ordem} = 'avaliacoes' then reviews end desc nulls last,
          created_at desc
        limit ${limitSql} offset ${offsetSql}
      `,
      sql`select count(*)::int as n from leads where ${onde}`,
      sql`select website_kind, count(*)::int as n from leads where conta_id = ${conta} ${daOrigem} and not so_proposta group by website_kind`,
      sql`select status, count(*)::int as n from leads where conta_id = ${conta} ${daOrigem} and not so_proposta group by status`,
      // "oportunidade" segue o is_lead, que a verificação de site também altera:
      // um comércio cujo site caiu volta para a lista mesmo tendo endereço cadastrado
      sql`select count(*)::int as n from leads where conta_id = ${conta} ${daOrigem} and not so_proposta and is_lead = true`,
      sql`select coalesce(responsavel, 'ninguem') as quem, count(*)::int as n from leads where conta_id = ${conta} ${daOrigem} and not so_proposta group by 1`,
      sql`select count(*)::int as n from leads where conta_id = ${conta} ${daOrigem} and not so_proposta and site_status = any(${SITE_QUEBRADO}::text[])`,
      sql`select distinct city from leads where conta_id = ${conta} ${daOrigem} and city is not null order by city limit 200`,
      sql`select distinct category from leads where conta_id = ${conta} ${daOrigem} and category is not null order by category limit 300`,
      /*
       * Contagem por temperatura para os botões de filtro mostrarem número.
       * Não dá para agregar em SQL porque a nota é regra em TypeScript, então
       * vem o lead inteiro, para a conta ser a mesma do filtro (antes vinham só
       * algumas colunas e o contador dizia "6 frios" num filtro que achava 0).
       */
      sql`select * from leads where conta_id = ${conta} ${daOrigem} and not so_proposta limit 5000`,
      sql`select ${ehExterior} as exterior, ${ehReceita} as receita, count(*)::int as n from leads where conta_id = ${conta} and not so_proposta group by 1, 2`,
      sql`select (email is not null) as tem, count(*)::int as n from leads where conta_id = ${conta} ${daOrigem} and not so_proposta group by 1`,
    ]);

  const resumo: Record<string, number> = { total: 0 };
  for (const r of porTipo) {
    resumo[r.website_kind] = r.n;
    resumo.total += r.n;
  }
  for (const r of porStatus) resumo['status_' + r.status] = r.n;
  resumo.oportunidades = oportunidades[0].n;
  for (const r of porPessoa) resumo['de_' + r.quem] = r.n;
  resumo.site_quebrado = quebrados[0].n;
  resumo.com_email = porEmail.find((r) => r.tem)?.n ?? 0;
  resumo.sem_email = porEmail.find((r) => !r.tem)?.n ?? 0;

  // a mesma conta do filtro, com o lead inteiro: contador e filtro nunca discordam
  for (const r of paraTemperatura) {
    const nivel = temperaturaDoLead(daLinha(r)).nivel;
    resumo['temp_' + nivel] = (resumo['temp_' + nivel] || 0) + 1;
  }

  let mapeados = linhas.map(daLinha);

  /*
   * Quando a temperatura entra — como filtro ou como ordenação —, o total
   * da paginação precisa ser o do conjunto já filtrado, senão o rodapé diz
   * "200 leads" numa lista de doze quentes.
   */
  let totalReal: number | null = null;
  if (f.temperatura?.length) {
    mapeados = mapeados.filter((l) => f.temperatura!.includes(temperaturaDoLead(l).nivel));
    totalReal = mapeados.length;
  }

  const pagina =
    ordem === 'temperatura'
      ? [...mapeados]
          .sort((a, b) => temperaturaDoLead(b).pontos - temperaturaDoLead(a).pontos)
          .slice(offset, offset + limit)
      : porTemperatura
        ? mapeados.slice(offset, offset + limit)
        : mapeados;

  return {
    leads: pagina,
    total: totalReal ?? totalRow[0].n,
    resumo,
    cidades: cidades.map((r) => r.city as string),
    categorias: categorias.map((r) => r.category as string),
    origens: {
      brasil: porOrigem.filter((r) => !r.exterior && !r.receita).reduce((s, r) => s + Number(r.n), 0),
      receita: porOrigem.filter((r) => !r.exterior && r.receita).reduce((s, r) => s + Number(r.n), 0),
      exterior: porOrigem.filter((r) => r.exterior).reduce((s, r) => s + Number(r.n), 0),
    },
  };
}

const SITE_QUEBRADO = ['fora_do_ar', 'nao_encontrado', 'em_construcao', 'virou_social', 'encurtador', 'certificado_vencido', 'sem_https'];

export async function todosOsLeads(conta: string, f: Filtros): Promise<Lead[]> {
  const p = await listarLeads(conta, { ...f, limit: 2000, offset: 0 });
  return p.leads;
}
