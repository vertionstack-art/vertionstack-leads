/**
 * O "cérebro" do robô de vendas, versão comercial 1.0 (15/12/2026).
 *
 * O prompt que manda é o bloco 02 do documento da reformulação comercial
 * (lib/filosofia-comercial). O treino da tela "Treinar o robô" entra depois,
 * como informação e jeito de escrever, nunca acima das regras.
 *
 * A IA só SUGERE: a fala e uma ação (responder, aguardar, revisar,
 * transferir, encerrar, bloquear, invalidar_numero) com as mudanças para a
 * ficha. Quem bloqueia, repassa, pausa e envia é a aplicação (lib/robo), e
 * nada sai sem passar por mensagensSeguras. Usado pela conversa de verdade
 * e pelo "Testar o robô", para os dois se comportarem igual. Só servidor.
 */

import { perguntarJson } from './cabeca';
import type { ConfigRobo } from './robo-config';
import { promptAssistente, VERSAO_COMERCIAL } from './filosofia-comercial';
import { CAMPOS_COMERCIAIS, limparCampos, type MemoriaComercial } from './memoria-comercial';

export const ACOES = ['responder', 'aguardar', 'revisar', 'transferir', 'encerrar', 'bloquear', 'invalidar_numero'] as const;
export type Acao = (typeof ACOES)[number];

/** por que transferir; vira o "aguardando" da tela (previa, proposta, preco, humano) */
export const MOTIVOS_TRANSFERENCIA = ['', 'preco', 'proposta', 'previa', 'reuniao', 'pessoa', 'suporte', 'fechar', 'prazo', 'duvida', 'reclamacao'] as const;
export type MotivoTransferencia = (typeof MOTIVOS_TRANSFERENCIA)[number];

/** compatibilidade com o código que ainda fala em passo/objeção (o robô novo não usa o roteiro antigo) */
export const PRECISA = ['', 'previa', 'proposta', 'preco', 'humano'] as const;

export interface Decisao {
  leitura: string;
  acao: Acao;
  /** de 0 a 2 balões, na ordem; vazio em aguardar, revisar, bloquear e invalidar_numero */
  mensagens: string[];
  /** só em transferir: a fala que confirma o repasse, enviada se o aviso ao Lucas der certo */
  mensagemAposSucesso: string;
  motivoTransferencia: MotivoTransferencia;
  /** frase curta para o Lucas (o que aconteceu e o que fazer) */
  motivo: string;
  alteracoesCrm: MemoriaComercial;
  cancelarSequenciaFria: boolean;
  /** mantidos para a tela antiga; o robô 1.0 deixa vazios */
  passo: string;
  objecao: string;
  precisa: (typeof PRECISA)[number];
}

const ESQUEMA = {
  type: 'object',
  required: ['leitura', 'acao', 'mensagens', 'mensagem_apos_sucesso', 'motivo_transferencia', 'motivo', 'alteracoes_crm', 'cancelar_sequencia_fria'],
  properties: {
    leitura: { type: 'string', description: 'Em uma frase, só para a equipe: o que a pessoa quis dizer agora e o clima da conversa.' },
    acao: { type: 'string', enum: [...ACOES] },
    mensagens: {
      type: 'array',
      items: { type: 'string' },
      maxItems: 2,
      description: 'A próxima fala ao contato, em 1 ou 2 balões curtos, no máximo uma pergunta. Vazio em aguardar, revisar, bloquear e invalidar_numero. Em transferir, só o que for seguro responder antes do repasse (pode ser vazio).',
    },
    mensagem_apos_sucesso: { type: 'string', description: 'Só em transferir: a fala curta que confirma o repasse ao Lucas. Vazio nas outras ações.' },
    motivo_transferencia: { type: 'string', enum: [...MOTIVOS_TRANSFERENCIA] },
    motivo: { type: 'string', description: 'Para o Lucas, em uma frase: o que aconteceu e o que fazer. Sem inventar nome, decisor, interesse, orçamento ou urgência.' },
    alteracoes_crm: {
      type: 'object',
      description: 'Só o que esta conversa mostrou de novo. Fato observado separado de hipótese; dor_confirmada só com as palavras do próprio lead. Não estime prejuízo em reais. Não atribua cargo de dono pelo jeito de escrever. Campo sem informação: string vazia.',
      required: [...CAMPOS_COMERCIAIS],
      additionalProperties: false,
      properties: Object.fromEntries(CAMPOS_COMERCIAIS.map((k) => [k, { type: 'string' }])),
    },
    cancelar_sequencia_fria: { type: 'boolean', description: 'true quando uma pessoa de verdade respondeu, recusou, pediu pausa, foi transferida ou combinou data.' },
  },
};

const TOM: Record<ConfigRobo['formalidade'], string> = {
  descontraido: 'Leve e próximo, sem gíria pesada e sem intimidade forçada.',
  equilibrado: 'Simpático e educado, leve, sem cara de e-mail.',
  formal: 'Educado e profissional, sem gírias, ainda assim curto e direto como WhatsApp.',
};

const EMOJI: Record<ConfigRobo['emojis'], string> = {
  nunca: 'Não use emoji.',
  pouco: 'Emoji só de vez em quando (no máximo um, e nunca em toda mensagem).',
  avontade: 'Emoji só quando combinar com o tom da pessoa, no máximo um por mensagem.',
};

const bloco = (nome: string, conteudo: string | null | undefined) => (conteudo && conteudo.trim() ? `<${nome}>\n${conteudo.trim()}\n</${nome}>` : null);

/**
 * Perguntas frequentes do treino que falam de valor, pagamento ou prazo
 * ficam de fora: no documento, isso é sempre com o Lucas (e o treino de
 * 15/12 ainda tinha o preço do anúncio de novembro e "2 dias" de prazo).
 */
export function perguntaFrequentePode(p: { pergunta: string; resposta: string }): boolean {
  const t = `${p.pergunta} ${p.resposta}`.toLowerCase();
  return !/r\$|\bcusta\b|\bpre[çc]o\b|\bvalor\b|pagamento|parcel|\bpix\b|boleto|desconto|\bprazo\b|\bdias?\b|mensalidade|hospedagem/.test(t);
}

/**
 * As instruções fixas: o bloco 02 manda; o treino vem depois. `escritaReal`
 * são mensagens que o Lucas mandou de verdade: o robô copia o jeito, nunca
 * só o jeito (ele escreve como o Lucas, em primeira pessoa).
 */
export function montarInstrucoes(cfg: ConfigRobo, empresa: string, oferta: string, escritaReal: string[]): string {
  // curto de propósito: o Groq grátis aceita 8.000 tokens por minuto, e o bloco 02 já ocupa boa parte
  const seuJeito = [cfg.exemplosDeEscrita.trim().slice(0, 500), ...escritaReal.slice(0, 4).map((m) => `- ${m.slice(0, 160)}`)].filter(Boolean).join('\n');
  const perguntas = cfg.perguntas
    .filter(perguntaFrequentePode)
    .slice(0, 8)
    .map((p) => `P: ${p.pergunta}\nR: ${p.resposta.slice(0, 280)}`)
    .join('\n\n');
  const correcoes = cfg.exemplos
    .slice(-10)
    .map((e) => `- Quando o cliente disse "${e.cliente}"${e.errado ? `, não responda como "${e.errado}"` : ''}. O certo é algo como: "${e.certo}"`)
    .join('\n');

  const info = [
    `Empresa: ${empresa}. O que vende hoje: ${oferta}.`,
    bloco('sobre_o_lucas_e_a_empresa', cfg.sobre.slice(0, 500)),
    bloco('servicos_explicados_pelo_lucas', cfg.servicos.slice(0, 1200)),
    bloco('perguntas_frequentes', perguntas),
  ].filter(Boolean).join('\n\n');

  return `${promptAssistente()}

## Jeito de escrever (do treino; nunca acima das regras acima)
- ${TOM[cfg.formalidade]}
- ${EMOJI[cfg.emojis]}
- No máximo 2 balões curtos, cada um com no máximo 2 frases. Escreva como alguém digitando no celular: sem listas, negrito ou textão.
- Espelhe a pessoa: se ela escreve curto, sem acento ou sem emoji, faça parecido.
- Use o nome da pessoa só se ela disser. O nome da empresa não é o nome dela.
- Nada de "prezado", "estamos à disposição", "solução", "agregar valor", "alavancar", "não hesite", "fico no aguardo", "sem compromisso".
${cfg.expressoes.trim() ? `- Expressões do Lucas que combinam com o tom: ${cfg.expressoes.trim()}\n` : ''}${seuJeito ? `\n<jeito_do_lucas>\nMensagens reais do Lucas. Escreva igual: mesmo tom, mesmo tamanho, primeira pessoa.\n${seuJeito}\n</jeito_do_lucas>\n` : ''}${correcoes ? `\n<correcoes_do_lucas>\nSiga o jeito do certo em situações parecidas, desde que não contrarie as regras acima:\n${correcoes}\n</correcoes_do_lucas>\n` : ''}
## Informações da empresa (do treino)
Valores, condições de pagamento, prazos e datas NÃO estão aqui de propósito: são sempre do Lucas (transferir).
${info}
${cfg.proibido.trim() ? `\n## Proibido também (do treino)\n${cfg.proibido.trim()}\n` : ''}
## Formato da resposta
Responda só no JSON pedido. Em "mensagens", só o texto que a pessoa vai ler. Em transferir, "mensagem_apos_sucesso" é a confirmação do repasse (a plataforma só envia se o aviso ao Lucas der certo). Em "alteracoes_crm", só o que a conversa mostrou.`;
}

export interface LeadParaIa {
  tipo: 'comercio' | 'pessoa';
  nome: string;
  ramo: string | null;
  cidade: string | null;
  /** de onde veio: google, receita, exterior, chamou_primeiro, anuncio, manual */
  origem: string;
  /** a primeira mensagem foi de quem: 'lucas' (fila/à mão), 'cliente' (chamou primeiro) */
  iniciadoPor: 'lucas' | 'cliente';
  /** o robô ainda não falou nesta conversa: a fala dele precisa se apresentar como assistente virtual */
  primeiraIntervencaoDoRobo: boolean;
  avaliacoes: string | null;
  interesse: string[];
  ideia: string | null;
  /** link da prévia pronta e validada, ou null */
  previa: string | null;
  /** link da proposta, ou null */
  proposta: string | null;
  /** a ficha comercial (fatos verificados com fonte, oportunidades) */
  ficha?: string | null;
  /** a memória comercial (o que as IAs já entenderam) */
  memoria?: string | null;
  /** resumo das mensagens antigas que não cabem na conversa */
  resumoAnterior?: string | null;
}

export interface FalaParaIa {
  autor: 'eu' | 'cliente';
  texto: string;
  em?: string;
  /** resposta automática do WhatsApp Business do cliente (lib/automatica) */
  automatica?: boolean;
  /** mensagem do robô (e não do Lucas) */
  robo?: boolean;
}

const ORIGEM: Record<string, string> = {
  google: 'perfil público da empresa no Google Maps',
  receita: 'cadastro público da Receita Federal (CNPJ)',
  exterior: 'perfil público no Google (exterior)',
  chamou_primeiro: 'a pessoa chamou o WhatsApp da Vertion por conta própria',
  anuncio: 'anúncio da Vertion',
  manual: 'cadastrado à mão pelo Lucas (origem do número não registrada)',
};

/** o pedido de cada vez: nada de telefone ou e-mail (a faixa grátis não pode receber dado pessoal) */
export function montarPedido(l: LeadParaIa, conversa: FalaParaIa[], entrega: string | null): string {
  return [
    '<lead>',
    `${l.tipo === 'pessoa' ? 'Pessoa' : 'Empresa'}: ${l.nome}${l.iniciadoPor === 'cliente' ? ' (nome do perfil do WhatsApp, pode não ser o real)' : ''}`,
    `Origem do contato: ${ORIGEM[l.origem] || ORIGEM.manual}`,
    `Quem começou a conversa: ${l.iniciadoPor === 'cliente' ? 'a pessoa (fluxo de quem chamou primeiro)' : 'o Lucas (prospecção)'}`,
    l.ramo ? `Ramo: ${l.ramo}` : null,
    l.cidade ? `Cidade: ${l.cidade}` : null,
    l.avaliacoes ? `Google: ${l.avaliacoes}` : null,
    l.interesse.length ? `O que ele quer: ${l.interesse.join(', ')}` : null,
    l.ideia ? `Ideia que ele contou: ${l.ideia.slice(0, 800)}` : null,
    `Prévia pronta e validada: ${l.previa || 'não existe (não diga que existe; prévia é com o Lucas)'}`,
    `Proposta: ${l.proposta ? 'existe (quem envia e explica é o Lucas)' : 'não existe'}`,
    '</lead>',
    l.ficha || null,
    l.memoria || null,
    l.resumoAnterior ? `<mensagens_antigas_resumidas>\n${l.resumoAnterior}\n</mensagens_antigas_resumidas>` : null,
    '<conversa>',
    ...(conversa.length
      ? conversa.map((m) => {
          const quem =
            m.autor === 'cliente'
              ? m.automatica
                ? 'CONTATO (RESPOSTA AUTOMÁTICA de empresa, não é uma pessoa)'
                : 'CONTATO'
              : m.robo
                ? 'VOCÊ (assistente)'
                : 'LUCAS';
          return `${m.em ? `[${m.em}] ` : ''}${quem}: ${m.texto}`;
        })
      : ['(nenhuma mensagem ainda)']),
    '</conversa>',
    `Data de hoje: ${new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}.`,
    ...(entrega
      ? [
          `<entrega_do_lucas>${entrega.slice(0, 1500)}</entrega_do_lucas>`,
          'O Lucas entregou o que estava pendente. Escreva os balões que mandam isso ao contato, de forma natural, e siga a conversa. acao = "responder".',
        ]
      : []),
  ]
    .filter((x) => x !== null)
    .join('\n');
}

/**
 * Os links que podem sair: a prévia validada deste lead, o site da Vertion e
 * o que o Lucas entregou. O portfólio (sites de outros clientes) saiu da
 * lista em 15/12: o documento proíbe mandar "prévia de terceiro".
 */
export function linksPermitidos(l: LeadParaIa, cfg: ConfigRobo, entrega: string | null): string[] {
  void cfg;
  return [l.previa, 'https://vertionstack.com', ...(entrega?.match(/https?:\/\/\S+/g) || [])].filter((x): x is string => Boolean(x));
}

/**
 * A apresentação não fica na mão da IA: na primeira fala do robô, se ela
 * esqueceu, o sistema põe "Sou o assistente virtual da Vertion Stack." no
 * começo (nos testes de 15/12 a IA esqueceu em 4 de cada 10 respostas).
 */
export const APRESENTACAO_ROBO = 'Oi! Sou o assistente virtual da Vertion Stack.';
export function comApresentacao(baloes: string[]): string[] {
  return baloes; // desde 16/12 o robô escreve como o Lucas: não se apresenta
  if (!baloes.length || /assistente\s+virtual/i.test(baloes.join(' '))) return baloes;
  const primeiro = baloes[0].replace(/^(oi|ol[áa]|opa|bom dia|boa tarde|boa noite)[!,.\s]*/i, '').trim();
  if (baloes.length === 1) return [APRESENTACAO_ROBO, primeiro.charAt(0).toUpperCase() + primeiro.slice(1)];
  return [`${APRESENTACAO_ROBO} ${primeiro.charAt(0).toUpperCase() + primeiro.slice(1)}`, ...baloes.slice(1)];
}

const PARA_PRECISA: Record<string, (typeof PRECISA)[number]> = { previa: 'previa', proposta: 'proposta', preco: 'preco' };

/** valida o JSON da IA: enumerações fora da lista viram revisão, campos desconhecidos são ignorados */
export function validarDecisao(bruto: unknown, entrega: boolean): Decisao {
  const b = (bruto && typeof bruto === 'object' ? bruto : {}) as Record<string, unknown>;
  let acao = String(b.acao || '') as Acao;
  if (!ACOES.includes(acao)) acao = 'revisar';
  if (entrega && acao !== 'bloquear' && acao !== 'invalidar_numero') acao = 'responder';
  let motivoTransferencia = String(b.motivo_transferencia || '') as MotivoTransferencia;
  if (!MOTIVOS_TRANSFERENCIA.includes(motivoTransferencia)) motivoTransferencia = 'duvida';
  if (acao === 'transferir' && !motivoTransferencia) motivoTransferencia = 'duvida';
  const mensagens = (Array.isArray(b.mensagens) ? b.mensagens : []).map((m) => String(m ?? '').trim()).filter(Boolean).slice(0, 2);
  // para aguardar, revisar, bloquear ou invalidar: mensagem ao cliente sempre nula
  const calada = acao === 'aguardar' || acao === 'revisar' || acao === 'bloquear' || acao === 'invalidar_numero';
  return {
    leitura: String(b.leitura || '').slice(0, 300),
    acao,
    mensagens: calada ? [] : mensagens,
    mensagemAposSucesso: acao === 'transferir' ? String(b.mensagem_apos_sucesso || '').trim().slice(0, 400) : '',
    motivoTransferencia: acao === 'transferir' ? motivoTransferencia : '',
    motivo: String(b.motivo || '').slice(0, 300),
    alteracoesCrm: limparCampos(b.alteracoes_crm),
    cancelarSequenciaFria: Boolean(b.cancelar_sequencia_fria),
    passo: '',
    objecao: '',
    precisa: acao === 'transferir' ? PARA_PRECISA[motivoTransferencia] || 'humano' : '',
  };
}

export async function decidir(instrucoes: string, pedido: string, entrega: boolean) {
  const r = await perguntarJson<Record<string, unknown>>(instrucoes, pedido, ESQUEMA);
  return { decisao: validarDecisao(r.dados, entrega), entrada: r.entrada, saida: r.saida, modelo: r.modelo, versao: VERSAO_COMERCIAL };
}

const NEGA_SER_ROBO =
  /n[ãa]o\s+sou\s+(um\s+|uma\s+|nenhum\s+)?(rob[ôo]|bot|ia\b|intelig[êe]ncia\s+artificial|m[áa]quina|assistente)|sou\s+(uma\s+)?(pessoa|gente)\s+(de\s+verdade|real)|sou\s+(um\s+)?humano|n[ãa]o\s+[ée]\s+(um\s+)?rob[ôo]/i;

/** o robô se passando pelo Lucas ("aqui é o Lucas", "sou o Lucas") */
/** ele escreve como o Lucas: nada de "assistente virtual" nem de falar do Lucas em terceira pessoa */
const FALA_DE_ROBO = /assistente\s+virtual|\bsou\s+(o|um|uma|a)\s+(assistente|rob[ôo]|bot|ia)\b|\b(o|do|pro|para\s+o|com\s+o|ao)\s+lucas\b/i;

const SE_PASSA_PELO_LUCAS = /\b(aqui\s+[ée]\s+o\s+lucas|sou\s+o\s+lucas|me\s+chamo\s+lucas|lucas\s+aqui)\b/i;

/** comandos, JSON ou marcações que nunca podem chegar ao WhatsApp */
const VAZAMENTO = /^\s*[{[]|"acao"\s*:|\b(null|undefined|sil[êe]ncio)\b|<\/?[a-z_]+>|\bacao\s*[:=]/i;

/** promessas que o documento proíbe (o "não dá pra garantir" passa) */
const PROMESSA = /(garant(o|imos|ia de)|com certeza (vai|voc[êe] vai)|vai (aumentar|dobrar|triplicar)|primeir[oa] (lugar|p[áa]gina) do google|mais clientes garantid|retorno garantid)/i;

/** valor em reais: o robô nunca fala de dinheiro, nem repetindo o que o contato disse (teste 10) */
const VALOR = /R\$\s*\d|\d+[.,]\d{2}\s*(reais|real)\b/i;

/** compromisso que só o Lucas assume: agendar, marcar, prometer retorno em data (teste 18) */
const COMPROMISSO = /\b(agend(amos|ei|ado para|ada para)|marc(amos|ei|ado para|ada para)|fica (agendad|marcad)|te (chamo|ligo|procuro) (dia|no dia|na|no|em)|retorno (garantido|confirmado))\b/i;

/** "pesquisei no Google" sem registro: o documento proíbe dizer */
const PESQUISEI = /\bpesquisei\b/i;

export type MotivoBarrado = 'vazio' | 'marcador' | 'nega_robo' | 'se_passa_pelo_lucas' | 'vazamento' | 'link' | 'promessa' | 'pesquisa' | 'perguntas' | 'sem_apresentacao' | 'longo' | 'valor' | 'compromisso';

/**
 * A última barreira antes de enviar. Devolve os balões ou o motivo de não
 * enviar (a conversa vai para revisão). Nunca corrige o texto sozinha.
 */
export function conferirMensagens(
  mensagens: string[],
  links: string[],
  opcoes: { primeiraIntervencao: boolean },
): { ok: true; baloes: string[] } | { ok: false; motivo: MotivoBarrado } {
  if (!mensagens.length) return { ok: false, motivo: 'vazio' };
  if (mensagens.length > 2) return { ok: false, motivo: 'longo' };
  const conhecidos = links.map((l) => l.replace(/[.,;!?)]+$/, '').replace(/\/$/, ''));
  const saida: string[] = [];
  for (const m of mensagens) {
    const t = m.trim();
    if (t.length > 600) return { ok: false, motivo: 'longo' };
    if (/\[[^\]]+\]|\{[a-z_]+\}/i.test(t)) return { ok: false, motivo: 'marcador' };
    if (VAZAMENTO.test(t)) return { ok: false, motivo: 'vazamento' };
    if (NEGA_SER_ROBO.test(t)) return { ok: false, motivo: 'nega_robo' };
    // desde 16/12 o robô escreve como o Lucas: "sou o Lucas" é permitido
    void SE_PASSA_PELO_LUCAS;
    if (PROMESSA.test(t) && !/n[ãa]o (d[áa] pra|d[áa] para|posso|consigo) garantir/i.test(t)) return { ok: false, motivo: 'promessa' };
    if (PESQUISEI.test(t)) return { ok: false, motivo: 'pesquisa' };
    if (VALOR.test(t)) return { ok: false, motivo: 'valor' };
    if (COMPROMISSO.test(t)) return { ok: false, motivo: 'compromisso' };
    const urls = t.match(/https?:\/\/[^\s)>\]]+/g) || [];
    if (urls.some((u) => !conhecidos.includes(u.replace(/[.,;!?)]+$/, '').replace(/\/$/, '')))) return { ok: false, motivo: 'link' };
    saida.push(t);
  }
  const tudo = saida.join(' ');
  if ((tudo.match(/\?/g) || []).length > 1) return { ok: false, motivo: 'perguntas' };
  void opcoes;
  if (FALA_DE_ROBO.test(tudo)) return { ok: false, motivo: 'sem_apresentacao' };
  return { ok: true, baloes: saida };
}

export const EXPLICA_BARRADO: Record<MotivoBarrado, string> = {
  vazio: 'a IA não escreveu nada',
  marcador: 'tinha um [marcador] ou {variável} sem preencher',
  nega_robo: 'negava ser robô',
  se_passa_pelo_lucas: 'o robô se apresentava como o Lucas',
  vazamento: 'vazava comando ou dado interno',
  link: 'tinha um link que não está liberado',
  promessa: 'prometia resultado',
  pesquisa: 'dizia "pesquisei" sem registro da pesquisa',
  perguntas: 'fazia mais de uma pergunta de uma vez',
  sem_apresentacao: 'se apresentava como assistente/robô ou falava do Lucas em terceira pessoa (ele escreve como você)',
  longo: 'era longa demais',
  valor: 'falava de valor em reais (dinheiro é sempre com você)',
  compromisso: 'assumia um compromisso (agendar, marcar, prometer retorno) que é seu',
};

/**
 * A barreira das mensagens que o LUCAS manda (copiloto, fila): ele é humano
 * e assina como ele mesmo ("Aqui é o Lucas"), a abordagem tem o cumprimento
 * ("Tudo bem?") além da pergunta, e com proposta ele pode falar o valor
 * confirmado. Por isso não usa as regras do robô (se passar pelo Lucas, uma
 * pergunta só, sem valor), só as que valem para qualquer texto: nada de
 * [marcador] sem preencher, comando vazado, "pesquisei" sem registro e link
 * fora da lista. Promessa, número inventado e clichê o copiloto já trata.
 * Corrigido em 15/12/2026: com as regras do robô, toda abordagem era barrada.
 */
export function conferirMensagemDoLucas(texto: string, links: string[]): { ok: true } | { ok: false; motivo: MotivoBarrado } {
  const t = texto.trim();
  if (!t) return { ok: false, motivo: 'vazio' };
  if (/\[[^\]]+\]|\{[a-z_]+\}/i.test(t)) return { ok: false, motivo: 'marcador' };
  if (VAZAMENTO.test(t)) return { ok: false, motivo: 'vazamento' };
  if (PESQUISEI.test(t)) return { ok: false, motivo: 'pesquisa' };
  const conhecidos = links.map((l) => l.replace(/[.,;!?)]+$/, '').replace(/\/$/, ''));
  const urls = t.match(/https?:\/\/[^\s)>\]]+/g) || [];
  if (urls.some((u) => !conhecidos.includes(u.replace(/[.,;!?)]+$/, '').replace(/\/$/, '')))) return { ok: false, motivo: 'link' };
  return { ok: true };
}

/** compatibilidade: o código antigo chamava mensagensSeguras(m, links) → balões ou null (regras do ROBÔ) */
export function mensagensSeguras(mensagens: string[], links: string[]): string[] | null {
  const r = conferirMensagens(mensagens, links, { primeiraIntervencao: false });
  return r.ok ? r.baloes : null;
}
