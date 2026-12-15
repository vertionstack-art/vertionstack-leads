/**
 * A primeira mensagem do WhatsApp, já escrita a partir do que a ferramenta
 * sabe do comércio: o problema do site (ou a falta dele), as avaliações e a
 * prévia, quando existe. É um ponto de partida — a pessoa revisa e edita
 * antes de abrir o WhatsApp, e o envio é sempre ela que faz (nada sai
 * sozinho; ver o projeto WhatsApp Vertion).
 *
 * Roda no navegador e no servidor: não importa nada do banco.
 */

import { saudacao } from './roteiro';

export interface DadosMensagem {
  nome: string;
  category: string | null;
  city: string | null;
  websiteKind: string;
  website: string | null;
  siteStatus: string | null;
  rating: number | null;
  reviews: number | null;
  instagram: string | null;
  previaUrl: string | null;
  /** para qual oferta o lead foi achado (lib/ofertas); ausente = sites */
  oferta?: string;
  fotosGoogle?: number | null;
  semAnuncio?: boolean | null;
  /** nota do site no ar (lib/nota-site), com os problemas achados */
  siteAvaliacao?: { problemas?: { frase: string; curto?: string }[] } | null;
}

export interface Remetente {
  /** primeiro nome de quem manda */
  nome: string;
  /** "o" ou "a" antes do nome ("Aqui é o Lucas"), escolhido em Meu perfil; vazio = sem artigo */
  artigo?: string;
  empresa: string | null;
  /** o que a pessoa vende (lib/ofertas) e, em "outro", a frase dela */
  oferta?: string;
  ofertaTexto?: string | null;
}

const TRABALHO: Record<string, string> = {
  sites: 'trabalho com criação de sites',
  social: 'cuido de redes sociais de comércios aqui da região',
  trafego: 'trabalho com tráfego pago e anúncios',
  design: 'trabalho com design e identidade visual',
  empresas: 'atendo empresas aqui da região',
};

const MARKETPLACES: [RegExp, string][] = [
  [/ifood/i, 'iFood'],
  [/rappi/i, 'Rappi'],
  [/doctoralia/i, 'Doctoralia'],
  [/booksy/i, 'Booksy'],
  [/trinks/i, 'Trinks'],
  [/vivareal|zapimoveis|olx|imovelweb/i, 'portal de imóveis'],
  [/booking|airbnb|tripadvisor/i, 'Booking'],
  [/mercadolivre|shopee|elo7/i, 'marketplace'],
];

function plataforma(site: string | null): string {
  for (const [re, nome] of MARKETPLACES) if (site && re.test(site)) return nome;
  return 'aplicativo de terceiros';
}

const primeiroNome = (s: string) => {
  const p = s.trim().split(/\s+/)[0] || '';
  return p.charAt(0).toUpperCase() + p.slice(1);
};

/** "o Lucas", "a Ana" ou só "Lucas", como a pessoa escolheu em Meu perfil */
export function eu(r: Remetente): string {
  const nome = primeiroNome(r.nome || '') || 'eu';
  return r.artigo === 'o' || r.artigo === 'a' ? `${r.artigo} ${nome}` : nome;
}

/**
 * Escolhe uma variação pelo nome do comércio: cada lead recebe um jeito
 * diferente de começar, mas o mesmo lead vê sempre o mesmo texto (não muda
 * a cada vez que a tela abre).
 */
function escolher<T>(semente: string, opcoes: T[]): T {
  let h = 0;
  for (const c of semente) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return opcoes[h % opcoes.length];
}

/** a 1ª mensagem: um cumprimento solto, variado de lead para lead, mais o bom dia/boa tarde/boa noite da hora */
const ABERTURAS = ['Oi, tudo bem?', 'Oie, tudo bem?', 'Opa, tudo bem?', 'Eae, tudo certo?', 'Opa, beleza?', 'Oi, tudo certo?', 'Olá, tudo bem?', 'Oie! Tudo certo?', 'Eae, beleza?', 'Opa, tudo certo?'];

/** "4,8 estrelas e 412 avaliações no Google" quando vale a pena citar */
function reputacao(d: DadosMensagem): string | null {
  if (!d.rating || !d.reviews || d.reviews < 20 || d.rating < 4.2) return null;
  return `${d.rating.toFixed(1).replace('.', ',')} estrelas e ${d.reviews} avaliações no Google`;
}

export function mensagemPronta(d: DadosMensagem, r: Remetente): string {
  const quem = eu(r);
  const oferta = d.oferta && d.oferta !== 'sites' ? d.oferta : r.oferta && r.oferta !== 'sites' && !d.oferta ? r.oferta : 'sites';
  const trabalho = oferta === 'outro' ? (r.ofertaTexto ? `trabalho com ${r.ofertaTexto.replace(/^(eu )?(vendo|faço|trabalho com)\s+/i, '').replace(/[.!]+$/, '')}` : '') : TRABALHO[oferta] || TRABALHO.sites;
  // a primeira mensagem sai em duas (lib/partes): o cumprimento, depois a apresentação com a abordagem
  const apresentacao = r.empresa
    ? escolher(d.nome + 'ap', [`Aqui é ${quem}, do time ${r.empresa}.`, `Sou ${quem}, da ${r.empresa}.`, `Aqui é ${quem}, da ${r.empresa}.`])
    : trabalho
      ? `Aqui é ${quem}, ${trabalho}.`
      : `Aqui é ${quem}.`;
  const abertura = `${escolher(d.nome, ABERTURAS)} ${saudacao()}!`;
  if (oferta !== 'sites') return mensagemDaOferta(oferta, d, `${abertura}\n\n${apresentacao}`, trabalho);
  const tarefa = tarefaDoRamo(d.category);

  /*
   * Reformulação comercial (15/12/2026): um fato observado e uma pergunta
   * simples sobre a rotina. Nada de "quem pesquisa vai para o concorrente",
   * "trazer mais cliente", elogio ou prévia na abertura. A falta de site não
   * é prova de perda: vira pergunta sobre onde o cliente encontra o caminho.
   * Sem fato (lead só com nome e telefone, como os da Receita), o texto
   * traz [colchetes]: o envio recusa colchete, então nada sai sem o fato real.
   */
  let gancho: string;
  switch (d.siteStatus) {
    case 'fora_do_ar':
    case 'nao_encontrado':
      gancho = `Hoje tentei abrir o link que aparece no Google da ${d.nome} e aqui deu erro. Vocês estão usando outro endereço?`;
      break;
    case 'certificado_vencido':
      gancho = `Abri o link da ${d.nome} no Google e o navegador mostrou um aviso de "site não seguro" antes de entrar. Vocês já tinham visto isso?`;
      break;
    case 'em_construcao':
      gancho = `Abri o site da ${d.nome} e a página está vazia, como em construção. Vocês estão usando outro endereço?`;
      break;
    case 'sem_https':
      gancho = `Vi que o site da ${d.nome} aparece como "não seguro" na barra do navegador. Vocês já tinham reparado?`;
      break;
    case 'virou_social':
      gancho = `Vi que o link do site da ${d.nome} no Google abre a rede social. Quem quer ${tarefa} encontra o caminho por lá ou costuma pedir aqui?`;
      break;
    case 'encurtador':
      gancho = `Vi que o site da ${d.nome} no Google é um link encurtado. Quem quer ${tarefa} chega no lugar certo por ali?`;
      break;
    default:
      if (d.websiteKind === 'social') {
        gancho = `Vi que a ${d.nome} atende pelo Instagram. Quem quer ${tarefa} costuma achar o caminho por lá ou pede aqui?`;
      } else if (d.websiteKind === 'marketplace') {
        gancho = `Vi que a ${d.nome} recebe pedidos pelo ${plataforma(d.website)}. Vocês também recebem pedidos diretos aqui pelo WhatsApp?`;
      } else if (d.websiteKind === 'weak') {
        gancho = `Vi o site da ${d.nome}. Quem quer ${tarefa} consegue fazer isso por lá ou costuma chamar aqui?`;
      } else if (d.websiteKind === 'site' && d.siteAvaliacao?.problemas?.length) {
        // o problema medido, dito como observação, e uma pergunta (nunca "deixar ele trazendo mais cliente")
        gancho = `Abri o site da ${d.nome} e reparei que ${d.siteAvaliacao.problemas[0].frase}. Vocês já receberam algum comentário sobre isso?`;
      } else if (d.websiteKind === 'site') {
        // site no ar sem problema medido: a aparência não sustenta crítica, a pergunta é sobre o uso
        gancho = `Vi o site da ${d.nome}. Quando alguém quer ${tarefa}, costuma fazer por lá ou chama aqui?`;
      } else if (d.rating === null && d.reviews === null && !d.instagram) {
        // pouca informação: não inventar pesquisa
        gancho = `[Um fato que você conferiu sobre a ${d.nome}]. [Uma pergunta simples sobre a rotina deles]?`;
      } else {
        gancho = `Encontrei o perfil da ${d.nome} no Google e não localizei um site com os serviços. Quem quer ${tarefa} costuma pedir as informações aqui?`;
      }
  }

  return `${abertura}\n\n${apresentacao} ${gancho}`;
}

/** a tarefa que o cliente desse ramo quer fazer, para a pergunta da rotina */
export function tarefaDoRamo(ramo: string | null): string {
  const r = (ramo || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (/clinic|medic|odonto|dentis|fisioter|psicolog|nutri|fonoaud|estetic|beleza|cabeleir|barbear|manicure|salao|academia|pilates|aula|escola|curso|pet|veterin/.test(r)) return 'marcar um horário';
  if (/restaurante|lanchonete|pizzaria|alimentacao|padaria|confeitaria|acai|bar\b|delivery/.test(r)) return 'ver o cardápio ou fazer um pedido';
  if (/hotel|pousada|hosped/.test(r)) return 'consultar uma diária';
  if (/imobili|imoveis|corretag/.test(r)) return 'agendar a visita a um imóvel';
  if (/advoca|juridic|contab/.test(r)) return 'falar sobre um assunto com a equipe';
  if (/construc|reforma|engenharia|arquitet|obra|instalac|eletric|hidraul|solar|climatiz|piscina|oficina|mecanic/.test(r)) return 'pedir um orçamento';
  return 'saber como funciona o atendimento';
}

/** a primeira mensagem para quem não vende site: o gancho é a dor daquela oferta */
function mensagemDaOferta(oferta: string, d: DadosMensagem, inicio: string, _trabalho: string): string {
  void _trabalho;
  const rep = reputacao(d);
  let gancho: string;
  let fecho: string;
  switch (oferta) {
    case 'social':
      gancho = rep
        ? `Vi a ${d.nome} no Google, com ${rep}, e não achei um Instagram de vocês. Muita gente procura no Instagram antes de ir.`
        : `Procurei a ${d.nome} no Instagram e não encontrei um perfil de vocês. Hoje muita gente escolhe onde ir pelo Instagram.`;
      fecho = 'Posso te mandar uma ideia de como seria o perfil de vocês, com os primeiros posts?';
      break;
    case 'trafego':
      gancho = d.semAnuncio
        ? `Entrei no site da ${d.nome} e não achei a marcação que mede quem chega por anúncio.`
        : `Vi a ${d.nome} no Google${rep ? `, com ${rep}` : ''}.`;
      fecho = 'Hoje vocês conseguem saber de onde vem quem chama aqui?';
      break;
    case 'design':
      gancho = (d.fotosGoogle ?? 0) < 3
        ? `Vi o perfil da ${d.nome} no Google e ele está quase sem foto. É a primeira coisa que o cliente vê antes de decidir.`
        : `Vi a ${d.nome} no Google e achei que a marca de vocês merece uma identidade à altura do trabalho${rep ? ` (${rep}!)` : ''}.`;
      fecho = 'Posso te mandar umas ideias de logo e de identidade para vocês?';
      break;
    case 'empresas':
      gancho = `Vi a ${d.nome} no Google${rep ? `, com ${rep}` : ''}, e imagino que a rotina de vocês seja corrida.`;
      fecho = 'Hoje os pedidos chegam por onde, e algum deles costuma ficar parado?';
      break;
    default:
      gancho = `Vi a ${d.nome} no Google${rep ? `, com ${rep}` : ''}.`;
      fecho = 'Como os clientes costumam chegar até vocês hoje?';
  }
  return `${inicio} ${gancho} ${fecho}`;
}

/** link do WhatsApp com o texto já preenchido */
export function linkComTexto(numero: string, texto: string): string {
  return `https://wa.me/${numero}?text=${encodeURIComponent(texto)}`;
}

// --------------------------------------------------- modelos salvos

/** os marcadores que um modelo pode usar, com o que cada um vira */
export const MARCADORES: { chave: string; rotulo: string }[] = [
  { chave: '{comercio}', rotulo: 'nome do comércio' },
  { chave: '{ramo}', rotulo: 'ramo' },
  { chave: '{cidade}', rotulo: 'cidade' },
  { chave: '{problema}', rotulo: 'o problema do site, em poucas palavras' },
  { chave: '{avaliacoes}', rotulo: 'nota e avaliações no Google' },
  { chave: '{previa}', rotulo: 'link da prévia' },
  { chave: '{meu_nome}', rotulo: 'seu nome' },
  { chave: '{eu}', rotulo: 'seu nome com "o" ou "a" (Meu perfil)' },
  { chave: '{empresa}', rotulo: 'sua empresa' },
];

/** "o site de vocês não está abrindo", "vocês só têm Instagram"... */
export function problemaCurto(d: DadosMensagem): string {
  switch (d.siteStatus) {
    case 'fora_do_ar':
    case 'nao_encontrado':
      return 'o site de vocês não está abrindo';
    case 'certificado_vencido':
      return 'o site de vocês aparece com aviso de "não seguro"';
    case 'em_construcao':
      return 'o site de vocês está vazio, em construção';
    case 'sem_https':
      return 'o site de vocês aparece como "não seguro"';
    case 'virou_social':
      return 'o link de site no Google leva para uma rede social';
    case 'encurtador':
      return 'o site de vocês no Google é só um link encurtado';
  }
  if (d.websiteKind === 'social') return 'vocês só têm rede social, sem site próprio';
  if (d.websiteKind === 'marketplace') return `vocês dependem do ${plataforma(d.website)}`;
  if (d.websiteKind === 'weak') return 'o site de vocês está num construtor gratuito';
  const p1 = d.siteAvaliacao?.problemas?.[0];
  if (d.websiteKind === 'site' && p1?.curto) return p1.curto;
  if (d.websiteKind === 'site') return 'o site de vocês pode ficar mais moderno e trazer mais clientes';
  return 'vocês ainda não têm site';
}

function valores(d: DadosMensagem, r: Remetente): Record<string, string> {
  return {
    '{comercio}': d.nome,
    '{ramo}': (d.category || '').toLowerCase(),
    '{cidade}': d.city || '',
    '{problema}': problemaCurto(d),
    '{avaliacoes}': d.rating && d.reviews ? `${d.rating.toFixed(1).replace('.', ',')} estrelas e ${d.reviews} avaliações` : '',
    '{previa}': d.previaUrl || '',
    '{meu_nome}': primeiroNome(r.nome || ''),
    '{eu}': eu(r),
    '{empresa}': r.empresa || '',
  };
}

/** troca os marcadores do modelo pelos dados deste lead */
export function aplicarModelo(modelo: string, d: DadosMensagem, r: Remetente): string {
  let t = modelo;
  for (const [k, v] of Object.entries(valores(d, r))) t = t.split(k).join(v);
  return t.replace(/[ \t]+\n/g, '\n').replace(/ {2,}/g, ' ').trim();
}

/**
 * Ao salvar como modelo, o que é deste lead vira marcador sozinho (o nome do
 * comércio vira {comercio}, a cidade {cidade}...), para servir em qualquer
 * outro lead sem a pessoa precisar saber de marcador.
 */
export function virarModelo(texto: string, d: DadosMensagem, r: Remetente): string {
  const v = valores(d, r);
  const trocas = (['{comercio}', '{previa}', '{avaliacoes}', '{problema}', '{empresa}', '{cidade}', '{eu}', '{meu_nome}', '{ramo}'] as const)
    .map((k) => [k, v[k]] as const)
    .filter(([, val]) => val && val.length >= 3)
    .sort((a, b) => b[1].length - a[1].length);
  let t = texto;
  for (const [k, val] of trocas) t = t.split(val).join(k);
  return t;
}
