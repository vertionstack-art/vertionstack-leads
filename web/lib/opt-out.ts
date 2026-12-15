/**
 * Quem pede para parar, para (04/12/2026). Denúncia é o que mais derruba
 * número no WhatsApp, e quem já pediu para não receber é quem mais denuncia
 * se receber de novo. Por isso o pedido é reconhecido sozinho no webhook, e o
 * número vai para zap_ignorados na hora: nada mais sai para ele (nem fila,
 * nem follow-up, nem robô, nem envio à mão pela ferramenta).
 *
 * A regra é apertada de propósito: "para" é preposição ("é para amanhã") e
 * "pare" aparece em "parece". Só vale quando a frase é o pedido.
 * Roda no navegador e no servidor (sem banco aqui).
 */

const PEDIDOS: RegExp[] = [
  // a mensagem inteira é o pedido: "Pare", "Parar!", "stop", "sair"
  /^(pare|parar|para|stop|sair|chega)[\s.!]*$/,
  // "pode parar", "por favor pare", "favor parar"
  /\b(pode|por favor|favor|pfv|pf)\s+(parar|pare)\b/,
  /\b(pare|parar)\s+(por favor|pfv|pf|obrigad)/,
  // "para de me mandar", "pare de mandar mensagem", "parem de me chamar"
  /\bpar(a|e|em|ar)\s+de\s+(me\s+)?(mandar|enviar|chamar|encher|perturbar|incomodar|ligar)\b/,
  // "não quero mais", "não quero receber"
  /\bnao quero (mais )?(receber|mensage|contato|propaganda|oferta)/,
  /\bnao quero mais\s*(nada|isso|saber)?[\s.!]*$/,
  /\b(sem interesse|nao tenho interesse|nao temos interesse)\b/,
  // "me tira da lista", "me remove", "remover meu número", "tira meu número"
  /\b(me\s+)?(tira|tire|retira|retire|remove|remova|remover|exclui|exclua|excluir|apaga|apague)\s+(daqui|da lista|dessa lista|desta lista|meu numero|o meu numero|meu contato|o meu contato)\b/,
  /\bme\s+(tira|tire|remove|remova|exclui|exclua)\b/,
  /\bdescadastr/,
  // "não me chame mais", "não me mande mais nada"
  /\bnao me (chame|chama|mande|manda|envie|procure|procura|ligue|liga|perturbe|incomode)\s+mais\b/,
  /\bnao (me )?(mande|manda|envie|envia)\s+mais\s+(mensage|nada)/,
];

function normalizar(t: string): string {
  return t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9 .!?]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function pediuParaParar(texto: string): boolean {
  const t = normalizar(String(texto || ''));
  if (!t || t.length > 400) return false;
  return PEDIDOS.some((r) => r.test(t));
}

/**
 * Número errado (15/12/2026, reformulação comercial): a pessoa diz que o
 * número não é da empresa. O contato é invalidado na hora, sem pedir outro
 * telefone e sem nova mensagem. Também é apertado de propósito: "errei o
 * número do pedido" não é isto.
 */
const NUMERO_ERRADO: RegExp[] = [
  /\b(numero|telefone|contato|whats(app)?|zap)\s+(errado|equivocado)\b/,
  /\b(esse|este|aqui|o)\s+(numero|telefone|whats(app)?|contato)\s+nao\s+(e|eh|pertence)\s+(d[aoe]|mais d[aoe])\b/,
  /\bnao\s+(e|eh)\s+(aqui|daqui)\b.{0,40}\b(empresa|clinica|loja|escritorio|consultorio|restaurante|numero|casa|particular)\b/,
  /\bnao\s+(conheco|conhecemos|sei que empresa)\b.{0,30}\b(empresa|essa|esse|isso)\b/,
  /^(foi\s+)?engano[\s.!]*$/,
  /\b(mensagem|numero)\s+(foi\s+)?(por\s+)?engano\b/,
  /\b(voce|vc|voces|vcs)\s+(errou|erraram)\s+(o\s+)?numero\b/,
  /\bwrong number\b/,
];

export function disseNumeroErrado(texto: string): boolean {
  const t = normalizar(String(texto || ''));
  if (!t || t.length > 300) return false;
  return NUMERO_ERRADO.some((r) => r.test(t));
}
