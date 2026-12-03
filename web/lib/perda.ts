/**
 * Motivo de perda (03/12/2026, playbook comercial da Vertion): quando o lead
 * vira "descartado", a tela pergunta o porquê. Em um mês o Placar mostra
 * qual objeção mais derruba venda, e é essa que vale treinar.
 *
 * A lista é curta de propósito: com 15 opções ninguém escolhe, marca "outro".
 * Roda no navegador e no servidor (sem banco aqui).
 */

export interface MotivoPerda {
  id: string;
  rotulo: string;
  /** o que fazer com isso, para o Placar */
  dica: string;
}

export const MOTIVOS_PERDA: MotivoPerda[] = [
  { id: 'sumiu', rotulo: 'Sumiu / parou de responder', dica: 'Conversa que esfria: o próximo passo não ficou claro. Termine cada mensagem com uma pergunta fácil.' },
  { id: 'sem_interesse', rotulo: 'Disse que não tem interesse', dica: 'Veja em que mensagem o "não" veio: na primeira é a abertura, depois da proposta é o valor ou a confiança.' },
  { id: 'caro', rotulo: 'Achou caro', dica: 'Antes do preço, mostre a prévia e o que está incluso. Ofereça a versão mais enxuta antes de dar desconto.' },
  { id: 'ja_tem_site', rotulo: 'Já tem site', dica: 'Confira antes de abordar (Conferir sites). Se o site é fraco, o argumento é a melhoria, não "fazer um site".' },
  { id: 'ja_tem_fornecedor', rotulo: 'Já tem quem faça', dica: 'Normal. Fique à disposição para uma demanda complementar (landing, automação).' },
  { id: 'agora_nao', rotulo: 'Agora não / sem dinheiro agora', dica: 'Marque um lembrete com a data que ele disser, em vez de perder o lead.' },
  { id: 'nao_decide', rotulo: 'Não falei com quem decide', dica: 'A conversa morreu na recepção. Peça a melhor forma de mostrar ao dono, sem pedir "o responsável".' },
  { id: 'sem_whatsapp', rotulo: 'Número errado / sem WhatsApp', dica: 'Problema de dado, não de venda. Use o Conferir WhatsApp antes de abordar.' },
  { id: 'fora_do_perfil', rotulo: 'Fora do perfil', dica: 'Empresa grande, fechada ou que não combina com o que a Vertion vende. Ajuste o filtro da busca.' },
  { id: 'outro', rotulo: 'Outro motivo', dica: 'Se aparecer muito, vale criar um motivo próprio.' },
];

export const MOTIVO_IDS = new Set(MOTIVOS_PERDA.map((m) => m.id));

export function rotuloMotivo(id: string | null | undefined): string {
  if (!id) return 'Sem motivo marcado';
  return MOTIVOS_PERDA.find((m) => m.id === id)?.rotulo || id;
}
