/**
 * Mandar um e-mail aprovado, de fato. Usado pela rodada do cron e pelo
 * "Enviar agora" da tela: as mesmas travas nos dois caminhos.
 *
 * Quando sai: por padrão, no horário comercial de lá (enviar_em vazio). O
 * Lucas pode escolher outro jeito ao aprovar (lib/email-frio-fila,
 * QUANDO_ENVIAR): agora, daqui a 5 minutos, ou espaçado de 5 em 5 / 10 em
 * 10 minutos. Aí enviar_em guarda a hora marcada, e quem dispara na hora
 * certa é o pg_cron do Supabase (migração 0037), que chama a rota do cron
 * a cada minuto só quando há algum e-mail vencido.
 */

import { db } from './sql';
import { atualizarLead, buscarLead } from './db';
import { registrarEvento } from './eventos';
import { comData, comDemo, dataDaReserva, demoValida, estaBloqueado, mandarPeloGmail } from './email-frio';

export type ResultadoEnvio = { ok: true } | { ok: false; erro: string; loginRecusado?: boolean; pulado?: boolean };

export async function enviarUm(id: string): Promise<ResultadoEnvio> {
  // trava a linha: se duas rodadas se cruzarem, só uma manda
  const [e] = await db()`update emails_frios set status = 'enviando' where id = ${id} and status = 'aprovado' returning id, conta_id, lead_id, para, assunto, corpo, demo_url, etapa, fuso`;
  if (!e) return { ok: false, erro: 'Esse e-mail já saiu ou não está aprovado.', pulado: true };
  const etapa = Number(e.etapa || 0);
  // follow-up: só se ninguém respondeu nada nessa conversa (nem "não quero") até agora
  if (etapa > 0) {
    const [resp] = await db()`select 1 as x from emails_frios where conta_id = ${e.conta_id} and lead_id = ${e.lead_id} and respondido_em is not null limit 1`;
    if (resp) {
      await db()`update emails_frios set status = 'cancelado', erro = 'O lead respondeu antes do follow-up sair' where id = ${id}`;
      return { ok: false, erro: 'O lead já respondeu: o follow-up foi cancelado.', pulado: true };
    }
  }
  if (await estaBloqueado(e.para as string)) {
    await db()`update emails_frios set status = 'cancelado', erro = 'Pediu para não receber' where id = ${id}`;
    return { ok: false, erro: 'Esse endereço pediu para não receber mais.' };
  }
  const demo = demoValida(e.demo_url);
  if (!demo) {
    await db()`update emails_frios set status = 'rascunho', erro = 'Falta o link da demo. Cole o link e aprove de novo.' where id = ${id}`;
    return { ok: false, erro: 'Falta o link da demo.' };
  }
  try {
    // a reserva conta do primeiro e-mail da conversa; o follow-up responde ao último que saiu
    const [primeiro] = await db()`select enviado_em from emails_frios where conta_id = ${e.conta_id} and lead_id = ${e.lead_id} and etapa = 0 and enviado_em is not null`;
    const [anterior] = etapa > 0
      ? await db()`select message_id from emails_frios where conta_id = ${e.conta_id} and lead_id = ${e.lead_id} and etapa < ${etapa} and message_id is not null order by etapa desc limit 1`
      : [];
    // o último follow-up nunca cita data passada: se ele sair tarde, a reserva é estendida (por 2 dias a partir de agora)
    let base = primeiro?.enviado_em ? new Date(primeiro.enviado_em) : new Date();
    if (etapa === 2) base = new Date(Math.max(base.getTime(), Date.now() - 5 * 86400_000));
    const data = dataDaReserva(base, String(e.fuso || 'America/New_York'));
    const corpo = comData(comDemo(e.corpo as string, demo), data);
    const messageId = await mandarPeloGmail(e.para as string, e.assunto as string, corpo, anterior?.message_id ? String(anterior.message_id) : null);
    await db()`update emails_frios set status = 'enviado', enviado_em = now(), message_id = ${messageId}, erro = null where id = ${id}`;
    const conta = e.conta_id as string;
    const leadId = e.lead_id as string;
    await registrarEvento(conta, leadId, 'email', `${etapa ? `${etapa}º follow-up` : 'E-mail'} enviado: “${String(e.assunto).slice(0, 120)}”`, null);
    await db()`update leads set contatado_em = coalesce(contatado_em, now()) where conta_id = ${conta} and id = ${leadId}`;
    const lead = await buscarLead(conta, leadId);
    if (lead?.status === 'novo') await atualizarLead(conta, leadId, { status: 'contatado' }, null);
    return { ok: true };
  } catch (x) {
    const msg = x instanceof Error ? x.message : String(x);
    const login = /Invalid login|Username and Password not accepted|535|534/i.test(msg);
    await db()`update emails_frios set status = ${login ? 'aprovado' : 'erro'}, erro = ${login ? 'O Gmail recusou a senha de app. Confira GMAIL_SENHA_APP na Vercel.' : msg.slice(0, 300)} where id = ${id}`;
    return { ok: false, erro: msg.slice(0, 200), loginRecusado: login };
  }
}
