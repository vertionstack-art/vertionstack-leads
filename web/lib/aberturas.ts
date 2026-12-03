/**
 * A biblioteca de aberturas da primeira mensagem (02/12/2026): 951 pares de
 * "balão 1" (o cumprimento) e "apresentação" (o começo do balão 2), gerados
 * por outra IA a partir de mockup/BRIEFING-BIBLIOTECA-ABORDAGENS.md e
 * conferidos aqui (saíram os 49 que usavam {cidade} ou {ramo}, porque a
 * cidade da base às vezes vem como "Brasil").
 *
 * A IA do copiloto escreve só o resto do balão 2 (a pesquisa sobre a empresa
 * e a pergunta). Cada lead recebe uma abertura sorteada que não repete o
 * esqueleto de nenhuma das últimas enviadas, nem as do mesmo lote.
 *
 * Marcadores: {saudacao} {empresa} {eu} {minha_empresa}.
 */

import lista from './aberturas.json';
import { saudacao } from './roteiro';
import { ehCumprimento } from './cumprimento';

export interface Abertura {
  id: number;
  estilo: string;
  formalidade: 'descontraido' | 'equilibrado' | 'formal';
  balao1: string;
  apresentacao: string;
}

export const ABERTURAS = lista as Abertura[];

/** o texto sem marcador, sem hora, sem acento e sem pontuação: duas aberturas com o mesmo esqueleto são "a mesma" */
export function esqueleto(t: string, nomes: string[] = []): string {
  let s = t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  for (const n of nomes) {
    const k = n.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
    if (k.length >= 3) s = s.split(k).join(' ');
  }
  return s
    .replace(/\{[a-z_]+\}/g, ' ')
    .replace(/\b(bom dia|boa tarde|boa noite)\b/g, ' ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** troca os marcadores; o bom dia/boa tarde/boa noite fica maiúsculo no começo de frase e minúsculo no meio */
export function preencher(t: string, v: { empresa: string; eu: string; minhaEmpresa: string }, agora = new Date()): string {
  const h = saudacao(agora);
  return t
    .replace(/\{saudacao\}/g, (_m, pos: number, s: string) => (pos === 0 || /[.!?]\s*$/.test(s.slice(0, pos)) ? h : h.toLowerCase()))
    .replace(/\{empresa\}/g, v.empresa)
    .replace(/\{eu\}/g, v.eu)
    .replace(/\{minha_empresa\}/g, v.minhaEmpresa)
    .replace(/\s+([!?.,])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Sorteia uma abertura que não repete:
 * - o id de nenhuma do mesmo lote (`evitarIds`);
 * - o esqueleto do balão 1 nem o da apresentação das últimas enviadas
 *   (`enviadas`: o 1º e o 2º balão de cada uma, com o nome do lead daquela
 *   conversa, para tirar o nome antes de comparar).
 * A formalidade puxa para o jeito do dono: "formal" só sai se ele escreve formal.
 */
export function sortearAbertura(o: {
  evitarIds?: number[];
  enviadas?: { balao1: string; balao2: string; nome: string }[];
  formalidade?: 'descontraido' | 'equilibrado' | 'formal';
  /** o que os marcadores {eu} e {minha_empresa} viraram ("Lucas", "Vertion Stack"), para tirar das enviadas antes de comparar */
  meus?: string[];
}): Abertura {
  const ids = new Set(o.evitarIds || []);
  const b1 = new Set<string>();
  const b2: string[] = [];
  for (const e of o.enviadas || []) {
    const tirar = [e.nome, ...(o.meus || [])];
    b1.add(esqueleto(e.balao1, tirar));
    b2.push(esqueleto(e.balao2, tirar));
  }
  // a apresentação é o começo do 2º balão: repetida = algum 2º balão enviado começa com ela
  const apUsada = (a: Abertura) => {
    const k = esqueleto(a.apresentacao);
    return k.length > 0 && b2.some((s) => s.startsWith(k));
  };
  const aceitas = o.formalidade === 'formal' ? ['formal', 'equilibrado'] : o.formalidade === 'equilibrado' ? ['equilibrado', 'descontraido', 'formal'] : ['descontraido', 'equilibrado'];
  const boas = ABERTURAS.filter((a) => aceitas.includes(a.formalidade) && !ids.has(a.id) && !b1.has(esqueleto(a.balao1)) && !apUsada(a));
  const fonte = boas.length ? boas : ABERTURAS.filter((a) => !ids.has(a.id));
  return fonte[Math.floor(Math.random() * fonte.length)] || ABERTURAS[0];
}

const escapar = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Junta a abertura da biblioteca com o que a IA escreveu: tira o cumprimento
 * e a apresentação que a IA tenha feito mesmo assim, e devolve
 * "balão 1" + linha em branco + "apresentação + continuação".
 */
export function montarComAbertura(a: { balao1: string; apresentacao: string }, textoIa: string, meus: string[]): string {
  const blocos = textoIa.replace(/\r\n/g, '\n').split(/\n[ \t]*\n+/).map((b) => b.trim()).filter(Boolean);
  while (blocos.length > 1 && ehCumprimento(blocos[0])) blocos.shift();
  const quem = new RegExp(`(aqui é|aqui e|sou o|sou a|me chamo|meu nome|quem fala|${meus.filter(Boolean).map(escapar).join('|')})`, 'i');
  const frases = blocos.join(' ').split(/(?<=[.!?])\s+/);
  // só as 2 primeiras frases podem ser a apresentação repetida
  const corpo = frases.filter((f, i) => !(i < 2 && quem.test(f) && f.length < 140)).join(' ').trim();
  const ap = /[.!?]$/.test(a.apresentacao) ? a.apresentacao : `${a.apresentacao}.`;
  const resto = corpo ? corpo.charAt(0).toUpperCase() + corpo.slice(1) : '';
  return `${a.balao1}\n\n${ap}${resto ? ` ${resto}` : ''}`;
}

/*
 * O meio da mensagem também varia: um jeito de mostrar que pesquisou e um
 * tipo de pergunta final, sorteados por lead. No teste de 02/12 a IA
 * escreveu "Vi que a X tem 4,7 de nota no Google com N avaliações. Como é que
 * a maioria dos clientes…" nos 5 leads: o começo variava e o meio virou o
 * novo texto repetido. São modelos de jeito, não frases para copiar.
 */
export const JEITOS_DE_PESQUISA = [
  'conte que estava pesquisando o ramo deles na região e caiu no perfil da empresa no Google',
  'diga que deu uma lida nas avaliações deles no Google e cite a nota e quantas são',
  'diga que passou pelo Google Maps e reparou em algo concreto da ficha (horário, fotos, site, avaliações)',
  'comente o que os clientes elogiam, só se a ficha tiver isso; senão, cite a nota',
  'diga que entrou no site deles e conte UMA coisa que viu (se a ficha disser como o site está)',
  'diga que o nome da empresa apareceu numa busca sua no Google e que foi conferir',
  'cite o tempo de mercado ou algo que a empresa destaca, se estiver na ficha',
  'comece pelo número de avaliações (é o que chama atenção) e depois a nota',
  'diga que reparou que eles são bem avaliados e que isso chamou sua atenção',
  'conte que viu a empresa no Google e que procurou o site para conhecer melhor',
  'diga que estava olhando negócios do ramo deles e a empresa se destacou por um fato real da ficha',
  'mencione um detalhe do perfil (fotos, horário, categoria) que mostra que você olhou de verdade',
  'seja curto: meia frase dizendo onde achou e um fato, sem elogio',
  'diga que ficou curioso com a empresa depois de ver o perfil no Google, citando um fato',
  'fale como cliente que procurou o serviço na região e encontrou eles, citando um fato',
  'diga que deu uma olhada geral na presença deles na internet e cite o fato mais forte da ficha',
];

/**
 * Lead que veio da Receita (busca por CNAE ou lista de CNPJ): ninguém olhou o
 * Google dele, então nada de "vi suas avaliações". A pesquisa mostrada é o
 * que a Receita conta: tempo de empresa, bairro, ramo, sócio.
 */
export const JEITOS_DE_PESQUISA_RECEITA = [
  'conte que estava procurando empresas do ramo deles na cidade e o nome deles apareceu',
  'cite há quanto tempo a empresa existe (está nas notas) de um jeito natural, sem número exato de dias',
  'se a empresa abriu há pouco tempo (notas), parabenize de forma curta pelo começo',
  'cite o bairro onde ficam (está nas notas) como motivo de ter chegado até eles',
  'diga que está falando com empresas do ramo deles na região e quis conhecer a deles',
  'se as notas tiverem o nome de um sócio, pergunte de forma leve se está falando com ele (só o primeiro nome)',
  'seja curto: meia frase dizendo que conheceu a empresa procurando o ramo deles na região',
  'fale como alguém da região que reparou na empresa e quis entender como trabalham',
];

export const PERGUNTAS_FINAIS = [
  'como os clientes costumam chegar até eles hoje',
  'se a maior parte dos pedidos vem pelo WhatsApp, telefone ou outro canal',
  'como funciona para o cliente marcar ou reservar',
  'como o cliente pede orçamento hoje',
  'quem cuida da parte de divulgação e internet aí',
  'se eles já pensaram em ter um site próprio (ou melhorar o que têm)',
  'se muita gente chega pelo Google ou é mais indicação',
  'se esse é o melhor número para falar sobre a presença deles na internet',
  'o que o cliente mais pergunta antes de fechar com eles',
  'se eles atendem muita gente nova ou é mais cliente antigo',
  'como está a procura nesta época do ano',
  'se posso mandar uma ideia rápida que pensei para eles',
  'se o pessoal costuma achar fácil o contato deles na internet',
  'se eles mesmos respondem o WhatsApp ou tem alguém só para isso',
  'qual serviço ou produto eles mais querem vender hoje',
  'se faz sentido eu mostrar como poderia ficar uma página para eles',
];

export function sortearMeio(origem?: string | null): { pesquisa: string; pergunta: string } {
  const s = <T,>(l: T[]) => l[Math.floor(Math.random() * l.length)];
  const daReceita = origem === 'cnae' || origem === 'cnpj';
  return { pesquisa: s(daReceita ? JEITOS_DE_PESQUISA_RECEITA : JEITOS_DE_PESQUISA), pergunta: s(PERGUNTAS_FINAIS) };
}
