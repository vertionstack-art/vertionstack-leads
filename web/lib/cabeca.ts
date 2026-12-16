/**
 * A "cabeça" do robô de vendas e do copiloto: qual IA responde.
 *
 * Com o Groq configurado (lib/groq), ele é a primeira opção, e o Gemini
 * (lib/gemini) entra só quando os modelos do Groq estão no limite ou fora
 * do ar. A IA do PC (lib/ia-local) só é usada quando não há Groq: a placa
 * de vídeo do PC travou com a IA rodando (23/10/2026), então ela não entra
 * nem como reserva. O resto do sistema não sabe qual respondeu.
 *
 * Desde 15/12/2026 (decisão do Lucas): na faixa grátis o Google pode usar o
 * que recebe para melhorar os produtos dele, então o Gemini NÃO vê conversa
 * de cliente. Com o Groq configurado, ele só é chamado quando quem pergunta
 * pede (gemini: 'primeiro'), e isso só acontece na primeira abordagem do
 * copiloto, que é escrita só com dados públicos (ficha do Google, site,
 * Instagram, CNPJ). Se o Gemini falhar, o Groq responde.
 */

import { ErroGemini, geminiLigado, perguntarJson as perguntarGemini, type RespostaGemini } from './gemini';
import { iaLocalLigada, perguntarJsonLocal } from './ia-local';
import { groqLigado, perguntarJsonGroq } from './groq';

export { ErroGemini as ErroIa };

export function cabecaLigada(): boolean {
  return groqLigado() || iaLocalLigada() || geminiLigado();
}

export const FALTA_CABECA = 'Falta configurar a IA do robô na Vercel (GROQ_API_KEY, ou GEMINI_API_KEY).';

export interface OpcoesCabeca {
  /** 'primeiro' = tenta o Gemini antes do Groq. Só para texto feito de dados públicos, sem conversa de cliente. */
  gemini?: 'primeiro';
}

export async function perguntarJson<T>(instrucoes: string, pedido: string, esquema: Record<string, unknown>, opcoes: OpcoesCabeca = {}): Promise<RespostaGemini<T>> {
  if (groqLigado()) {
    if (opcoes.gemini === 'primeiro' && geminiLigado()) {
      try {
        return await perguntarGemini<T>(instrucoes, pedido, esquema);
      } catch (e) {
        console.error('[cabeca] Gemini falhou, o Groq responde:', (e as Error)?.message);
      }
    }
    // sem reserva no Gemini: o que chega aqui pode ter conversa de cliente
    return perguntarJsonGroq<T>(instrucoes, pedido, esquema);
  }
  return iaLocalLigada() ? perguntarJsonLocal<T>(instrucoes, pedido, esquema) : perguntarGemini<T>(instrucoes, pedido, esquema);
}
