import { NextResponse, after } from 'next/server';
import { estourou } from '@/lib/limite';
import { ipDaRequisicao } from '@/lib/acessos';
import { registrarEvento } from '@/lib/eventos';
import { contaDaConversa, leadPeloNumero, registrarMensagem } from '@/lib/conversa';
import { lerMensagemRecebida, segredoDoWebhookConfere, variantesDoNumero } from '@/lib/evolution';
import { aoMandarPorContaPropria, responderSePrecisar } from '@/lib/robo';
import { aquecerIaLocal } from '@/lib/ia-local';
import { invalidarNumero, leadDeQuemChamou, pediuParaNaoReceber } from '@/lib/entrada';
import { disseNumeroErrado, pediuParaParar } from '@/lib/opt-out';
import { registrarEventoComercial } from '@/lib/memoria-comercial';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// o robô espera o cliente terminar de digitar (25 s) e pensa antes de responder
export const maxDuration = 180;

/**
 * O servidor da Evolution API avisa aqui cada mensagem nova do WhatsApp da
 * Vertion. Só entra quem traz o segredo (cabeçalho x-vertion-segredo).
 *
 * A mensagem só é guardada quando o número é de um lead da conta. Número
 * desconhecido que chama primeiro (veio do Instagram, da landing page) vira
 * lead na hora se "Atender quem chamar primeiro" estiver ligado (lib/entrada);
 * sem isso, ou se o número foi marcado como ignorado, a conversa não fica
 * salva em lugar nenhum. Grupo nunca entra. As enviadas pelo próprio celular também entram (autor "eu"), e as
 * enviadas pela ferramenta não duplicam (mesmo id do WhatsApp).
 *
 * Mensagem nova do cliente acorda o robô de vendas (lib/robo), que responde
 * depois que a resposta do webhook já saiu. Mensagem sua pelo celular conta
 * como "você assumiu" e pausa o robô naquela conversa.
 */
export async function POST(req: Request) {
  if (!segredoDoWebhookConfere(req.headers.get('x-vertion-segredo'))) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  if (await estourou('zap-webhook:' + ipDaRequisicao(req), 600, 60)) {
    return NextResponse.json({ ok: false }, { status: 429 });
  }
  const evento = await req.json().catch(() => null);
  const msg = lerMensagemRecebida(evento);
  if (!msg) return NextResponse.json({ ok: true, ignorada: true });

  const conta = await contaDaConversa();
  if (!conta) return NextResponse.json({ ok: true, ignorada: true });
  const formas = variantesDoNumero(msg.numero);
  const lead = (await leadPeloNumero(conta, formas)) ?? (await leadDeQuemChamou(conta, msg, formas));
  if (!lead) return NextResponse.json({ ok: true, ignorada: true });

  const r = await registrarMensagem(conta, lead, msg.deMim ? 'eu' : 'cliente', msg.texto, null, msg.id);
  if (typeof r === 'object' && !msg.deMim) {
    await registrarEvento(conta, lead, 'whatsapp', `Respondeu no WhatsApp: “${msg.texto.replace(/\s+/g, ' ').slice(0, 160)}”`, msg.nome);
    // pediu para parar: nada mais sai para ele, e o robô nem responde (lib/opt-out)
    if (pediuParaParar(msg.texto)) {
      await pediuParaNaoReceber(conta, lead);
      await registrarEventoComercial(conta, lead, 'recusa', msg.texto.slice(0, 200), 'webhook', `recusa:${r.id}`).catch(() => false);
      return NextResponse.json({ ok: true, optOut: true });
    }
    // "esse número não é da clínica": invalida na hora, sem mensagem e sem pedir outro telefone (reformulação 15/12)
    if (disseNumeroErrado(msg.texto)) {
      await invalidarNumero(conta, lead);
      await registrarEventoComercial(conta, lead, 'numero_errado', msg.texto.slice(0, 200), 'webhook', `numero_errado:${r.id}`).catch(() => false);
      return NextResponse.json({ ok: true, numeroErrado: true });
    }
    const gatilho = r.id;
    // a IA do PC carrega na placa enquanto o robô espera o cliente terminar de digitar
    after(() => aquecerIaLocal());
    after(() =>
      responderSePrecisar(conta, lead, gatilho).then((x) => {
        if (x.feito === 'erro') console.error('[robo] webhook', x.motivo);
      }),
    );
  } else if (typeof r === 'object' && msg.deMim) {
    await aoMandarPorContaPropria(conta, lead);
  }
  return NextResponse.json({ ok: true });
}
