/**
 * Quanto duas primeiras mensagens se parecem, sem contar o que é igual por
 * regra. Desde a reformulação comercial 1.0 (15/12/2026) toda abordagem
 * começa com o cumprimento e "Aqui é o Lucas, da Vertion Stack." — isso é
 * obrigatório, então não pode contar como repetição. Antes de 16/12 contava,
 * e a fila segurava quase todas as mensagens como "parecida".
 */

const CUMPRIMENTO_OU_APRESENTACAO =
  /^\s*(oi+e?|ol[aá]|opa|e ?a[ií]|eae|fala|bom dia|boa tarde|boa noite|tudo (bem|certo|bom|joia|tranquilo)|como vai|beleza|aqui (é|e) |sou (o|a) |me chamo|meu nome)/i;

/** o miolo da mensagem: sem o balão do cumprimento e sem as frases curtas de oi e de apresentação */
export function nucleoDaMensagem(t: string): string {
  const blocos = t.split(/\n[ \t]*\n+/);
  let c = (blocos.length > 1 ? blocos.slice(1) : blocos).join(' ').trim();
  for (let i = 0; i < 4; i++) {
    const frase = c.match(/^[^.!?]*[.!?]+\s*/)?.[0];
    if (!frase || frase.length > 90 || !CUMPRIMENTO_OU_APRESENTACAO.test(frase)) break;
    c = c.slice(frase.length);
  }
  return c.trim() || t;
}

/** quanto dois textos se parecem (0 a 1), por trincas de palavras do miolo; ignora acento e pontuação */
export function parecenca(a: string, b: string): number {
  const trincas = (t: string) => {
    const p = nucleoDaMensagem(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean);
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

/** acima disso a mensagem é parecida demais com outra (o WhatsApp lê como disparo) */
export const PARECENCA_MAX = 0.45;
