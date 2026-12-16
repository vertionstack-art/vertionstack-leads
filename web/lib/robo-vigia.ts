/**
 * A vigia do robô: de 5 em 5 minutos (e 90 s depois que o site sobe) procura
 * conversa com mensagem de cliente sem resposta e chama o robô.
 *
 * Por quê (16/12/2026): o site foi reiniciado 7 s depois de o robô começar a
 * responder a Innova Estética; a resposta morreu no meio e a mensagem só
 * seria vista de novo às 9h do dia seguinte (cron/avisos). Reinício, queda
 * do PC ou da IA não podem mais deixar cliente esperando o dia inteiro.
 *
 * Só pega mensagem com mais de 2 minutos (a resposta normal sai pelo webhook
 * em segundos; o cliente pode estar digitando mais) e respeita tudo que o
 * robô já respeita: horário, conversa ligada, "esperando você", trava.
 */

import { contaDaConversa } from './conversa';
import { responderPendentes } from './robo';

const INTERVALO_MS = 5 * 60_000;
const PRIMEIRA_MS = 90_000;

const g = globalThis as unknown as { __roboVigia?: boolean };

async function rodada() {
  try {
    const conta = await contaDaConversa();
    if (conta) {
      const n = await responderPendentes(conta, 5, 120);
      if (n) console.log(`[robo-vigia] ${n} conversa(s) respondida(s)`);
    }
  } catch (e) {
    console.error('[robo-vigia]', e);
  }
}

export function iniciarVigia() {
  if (g.__roboVigia) return;
  g.__roboVigia = true;
  setTimeout(() => {
    void rodada();
    setInterval(() => void rodada(), INTERVALO_MS).unref?.();
  }, PRIMEIRA_MS).unref?.();
}
