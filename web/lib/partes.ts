/**
 * A primeira mensagem vai picada, como gente escreve no WhatsApp: "Oi, tudo
 * bem?" numa, a apresentação na outra, o motivo e a pergunta na última. No
 * texto, cada parte fica separada por uma linha em branco.
 *
 * Roda no navegador (para mostrar "vai em 3 mensagens") e no servidor (para
 * mandar uma por uma).
 */

export const MAX_PARTES = 3;

/** separa pelas linhas em branco; o que passar de 3 partes junta na última */
export function partesDaMensagem(texto: string, max = MAX_PARTES): string[] {
  const partes = texto
    .replace(/\r\n/g, '\n')
    .split(/\n[ \t]*\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (partes.length <= max) return partes;
  return [...partes.slice(0, max - 1), partes.slice(max - 1).join('\n\n')];
}

const entre = (min: number, max: number) => min + Math.random() * (max - min);

/**
 * Quanto tempo o WhatsApp mostra "digitando..." antes de cada parte (ms),
 * sempre sorteado: ritmo fixo é assinatura de robô.
 * - 1º balão: 1,5 a 3 s;
 * - os outros: 60 a 90 ms por letra, ±20%, com teto sorteado entre 12 e 15 s,
 *   mais 2 a 6 s de "pensando" entre um balão e o seguinte (vai no mesmo
 *   delay do envio, antes do texto), tudo dentro do teto.
 */
export function tempoDigitando(parte: string, indice: number): number {
  if (indice === 0) return Math.round(entre(1500, 3000));
  const digitando = parte.length * entre(60, 90) * entre(0.8, 1.2);
  // o teto (12 a 15 s) vale para o total, já com a pausa entre balões
  return Math.round(Math.min(entre(12_000, 15_000), digitando + entre(2000, 6000)));
}
