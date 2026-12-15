import { registrarEventoComercial } from '@/lib/memoria-comercial';
import { RECEITA_TELEFONE_PENDENTE } from '@/lib/filosofia-comercial';
import { NextResponse } from 'next/server';
import { atualizarLead, buscarLead } from '@/lib/db';
import { exigirSessao, origemConfere, recusarOrigem } from '@/lib/auth';
import { estourou } from '@/lib/limite';
import { registrarEvento } from '@/lib/eventos';
import { db } from '@/lib/sql';
import { numeroWhatsapp } from '@/lib/telefone';
import { podeUsarConversa } from '@/lib/conversa-contexto';
import { origemIaValida, passosFeitos, registrarMensagem, type MensagemConversa } from '@/lib/conversa';
import { partesDaMensagem, tempoDigitando } from '@/lib/partes';
import { enviarTexto, ErroEvolution, nomeParaAgenda, salvarContato } from '@/lib/evolution';
import { aoMandarPorContaPropria } from '@/lib/robo';
import { PARECENCA_MAX, aberturasRecentes, cotaDeHoje, parecenca, primeirasHoje, proximaPrimeiraEm, semConversa } from '@/lib/fila';
import { LIMITE_FOLLOWUPS_POR_DIA, LIMITE_FOLLOWUPS_POR_HORA, comecoDe, followupsHoje, followupsNaHora, followupsRecentes } from '@/lib/followup';
import { conferirEnvio, estaRespondendo, liberar, type TipoEnvio } from '@/lib/guarda-envio';
import { variantesDoNumero } from '@/lib/evolution';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

/** contas que estão no meio do envio de uma conversa nova (o servidor é um processo só) */
const abrindo = new Set<string>();

/**
 * Envia a mensagem pelo WhatsApp da Vertion, porque a pessoa clicou em
 * "Enviar". Não existe envio programado: cada chamada é um clique. A
 * primeira mensagem para um lead sai em até 3 partes (lib/partes).
 * { texto, passo? }
 */
export async function POST(req: Request, ctx: Ctx) {
  if (!origemConfere(req)) return recusarOrigem();
  const s = await exigirSessao();
  if (s.erro) return s.erro;
  if (!podeUsarConversa(s.sessao.email)) return NextResponse.json({ ok: false, erro: 'Não encontrado.' }, { status: 404 });
  // ritmo de quem clica, não de robô
  if (await estourou('enviar-zap:' + s.sessao.userId, 12, 60)) {
    return NextResponse.json({ ok: false, erro: 'Muitos envios seguidos. Espere um minuto.' }, { status: 429 });
  }
  const { contaId, nome: quem } = s.sessao;
  const { id } = await ctx.params;
  const idLead = decodeURIComponent(id).slice(0, 300);
  const lead = await buscarLead(contaId, idLead);
  if (!lead) return NextResponse.json({ ok: false, erro: 'Lead não encontrado.' }, { status: 404 });

  const corpo = (await req.json().catch(() => ({}))) as { texto?: string; passo?: string; origemIa?: string; ideia?: string };
  const texto = String(corpo.texto || '').trim().slice(0, 2000);
  if (!texto) return NextResponse.json({ ok: false, erro: 'A mensagem está vazia.' }, { status: 400 });
  if (/\[[^\]]+\]/.test(texto)) {
    return NextResponse.json({ ok: false, erro: 'Troque o que está [entre colchetes] antes de enviar.' }, { status: 400 });
  }
  const numero = lead.whatsapp || (lead.telefoneTipo === 'fixo' ? null : numeroWhatsapp(lead.phone));
  if (!numero) return NextResponse.json({ ok: false, erro: 'Este lead não tem celular com WhatsApp.' }, { status: 400 });

  // quem pediu para parar (lib/opt-out) ou foi ignorado não recebe mais nada, de nenhuma frente
  const [bloqueado] = await db()`select 1 as x from zap_ignorados where conta_id = ${contaId} and numero = any(${variantesDoNumero(numero)}) limit 1`;
  if (bloqueado) {
    return NextResponse.json({ ok: false, erro: 'Este número pediu para não receber mais mensagens (ou foi marcado para ignorar). Nada mais sai para ele.' }, { status: 403 });
  }

  // primeira mensagem para quem nunca falou com você: teto por dia (com a rampa do número), valendo aqui no servidor
  const primeira = await semConversa(contaId, idLead);
  if (primeira) {
    const { cota, semana } = await cotaDeHoje(contaId);
    if ((await primeirasHoje(contaId)) >= cota) {
      return NextResponse.json(
        { ok: false, erro: `Você já abriu ${cota} conversas hoje${semana < 4 ? ` (semana ${semana} de aquecimento do número)` : ''}. Esse é o limite para proteger o número; amanhã libera de novo.` },
        { status: 429 },
      );
    }
  }
  /*
   * O porteiro de todo envio (lib/guarda-envio): um por vez, 20 por hora,
   * 50 por dia, só em horário comercial e nada repetido entre leads. Responder
   * quem está conversando com você fica de fora.
   */
  const passoPedido = corpo.passo ? String(corpo.passo).slice(0, 40) : null;
  const tipo: TipoEnvio = primeira
    ? 'primeira'
    : passoPedido === 'followup'
      ? 'followup'
      : (await estaRespondendo(contaId, idLead))
        ? 'resposta'
        : 'cobranca';
  if (tipo === 'followup') {
    const h = await followupsNaHora(contaId);
    if (h.n >= LIMITE_FOLLOWUPS_POR_HORA) {
      return NextResponse.json(
        { ok: false, erro: `Já saíram ${LIMITE_FOLLOWUPS_POR_HORA} follow-ups na última hora. Esse é o teto por hora.`, liberaEm: h.liberaEm },
        { status: 429 },
      );
    }
  }
  /*
   * Reformulação comercial (15/12): o texto sai como foi revisado. Antes o
   * 1º balão era trocado por outro cumprimento para não parecer repetido;
   * o documento proíbe disfarçar repetição. Repetido ou parecido demais é
   * barrado abaixo e volta para revisão.
   */
  const textoFinal = texto;
  // lead da Receita não recebe abordagem fria nem retomada enquanto a pendência dos telefones existir (teste 01)
  if (RECEITA_TELEFONE_PENDENTE && tipo !== 'resposta' && (lead.origem === 'cnae' || lead.origem === 'cnpj')) {
    return NextResponse.json(
      { ok: false, erro: 'Lead da Receita: o telefone pode estar com um dígito faltando (achado de 04/12). A abordagem pelo WhatsApp está parada até isso ser resolvido.' },
      { status: 403 },
    );
  }
  const barrado = await conferirEnvio({ conta: contaId, lead: idLead, texto: textoFinal, tipo });
  if (barrado) return NextResponse.json({ ok: false, erro: barrado.erro, liberaEm: barrado.liberaEm ?? null }, { status: barrado.status });
  try {
  if (primeira) {
    // uma conversa nova por vez, e com intervalo entre elas (lib/fila)
    if (abrindo.has(contaId)) {
      return NextResponse.json({ ok: false, erro: 'Ainda estou enviando a conversa anterior. Espere ela terminar.' }, { status: 429 });
    }
    const libera = await proximaPrimeiraEm(contaId);
    if (libera) {
      const s = Math.ceil((libera.getTime() - Date.now()) / 1000);
      return NextResponse.json(
        { ok: false, erro: `Espere ${s} segundos para abrir a próxima conversa. O intervalo protege o número de bloqueio.`, liberaEm: libera.toISOString() },
        { status: 429 },
      );
    }
    abrindo.add(contaId);
  }
  try {
    return await mandar(numero, lead);
  } finally {
    if (primeira) abrindo.delete(contaId);
  }
  } finally {
    if (tipo !== 'resposta') liberar(contaId);
  }

  async function mandar(numero: string, lead: NonNullable<Awaited<ReturnType<typeof buscarLead>>>) {

  /*
   * A primeira mensagem sai picada (lib/partes): cada bloco separado por
   * linha em branco vira uma mensagem, com "digitando..." antes. Continua
   * sendo um clique seu e conta como uma conversa aberta no teto do dia.
   * Depois da primeira, o texto vai inteiro, do jeito que foi escrito.
   */
  const final = textoFinal;
  const partes = primeira ? partesDaMensagem(final) : [final];
  if (primeira) {
    // texto quase igual ao de uma conversa aberta há pouco é o que o WhatsApp lê como disparo em massa
    const maior = Math.max(0, ...(await aberturasRecentes(contaId, 15)).map((t) => parecenca(final, t)));
    if (maior > PARECENCA_MAX) {
      return NextResponse.json(
        { ok: false, erro: `Esta mensagem está ${Math.round(maior * 100)}% parecida com uma que você mandou há pouco para outro lead. Clique em "Outra abordagem" ou mude o texto: mensagem repetida é o que faz o WhatsApp bloquear o número.` },
        { status: 409 },
      );
    }
  }
  const passo = corpo.passo ? String(corpo.passo).slice(0, 40) : null;
  // follow-up (lib/followup): teto por dia e nada de texto quase igual a outro follow-up recente
  if (passo === 'followup' && !primeira) {
    if ((await followupsHoje(contaId)) >= LIMITE_FOLLOWUPS_POR_DIA) {
      return NextResponse.json({ ok: false, erro: `Já saíram ${LIMITE_FOLLOWUPS_POR_DIA} follow-ups hoje. Esse é o limite para proteger o número; amanhã libera de novo.` }, { status: 429 });
    }
    const recentes = await followupsRecentes(contaId, 20);
    // as 3 primeiras palavras iguais às de um dos 10 últimos follow-ups: começo repetido
    const comeco = comecoDe(final);
    if (comeco && recentes.slice(0, 10).some((t) => comecoDe(t) === comeco)) {
      return NextResponse.json({ ok: false, erro: `Este follow-up começa igual a outro enviado há pouco ("${comeco}…"). Gere outro.` }, { status: 409 });
    }
    const maior = Math.max(0, ...recentes.map((t) => parecenca(final, t)));
    if (maior > PARECENCA_MAX) {
      return NextResponse.json({ ok: false, erro: `Este follow-up ficou ${Math.round(maior * 100)}% parecido com outro enviado há pouco. Gere outro.` }, { status: 409 });
    }
  }
  const origem = origemIaValida(corpo.origemIa);
  /*
   * Primeira mensagem: antes de mandar, o número vai para a agenda do celular
   * com o nome do lead (pedido do Lucas, 29/11). Se a agenda falhar, a
   * mensagem sai do mesmo jeito e a resposta avisa.
   */
  let contatoSalvo: string | null = null;
  if (primeira) {
    try {
      await salvarContato(numero, lead.name);
      contatoSalvo = nomeParaAgenda(lead.name);
      await new Promise((r) => setTimeout(r, 800));
    } catch (e) {
      console.error('[enviar] não salvou o contato', e instanceof Error ? e.message : e);
    }
  }
  const gravadas: MensagemConversa[] = [];
  // se o contato responder entre os balões, o resto não sai e a resposta dele é lida primeiro (teste 29)
  const [antes] = await db()`select coalesce(max(id), 0)::bigint as id from conversa_mensagens where conta_id = ${contaId} and lead_id = ${idLead}`;
  for (let i = 0; i < partes.length; i++) {
    if (i > 0) {
      const [respondeu] = await db()`select 1 as x from conversa_mensagens where conta_id = ${contaId} and lead_id = ${idLead} and autor = 'cliente' and id > ${Number(antes?.id || 0)} limit 1`;
      if (respondeu) break;
    }
    let enviado;
    try {
      enviado = await enviarTexto(numero, partes[i], partes.length > 1 ? tempoDigitando(partes[i], i) : 0);
    } catch (e) {
      if (i === 0) {
        const status = e instanceof ErroEvolution ? e.status : 502;
        return NextResponse.json({ ok: false, erro: e instanceof Error ? e.message : 'Não consegui enviar.' }, { status });
      }
      // parte do meio falhou: o que já saiu fica registrado, e a pessoa sabe o que faltou
      await aoMandarPorContaPropria(contaId, idLead);
      return NextResponse.json(
        { ok: false, erro: `Saíram ${i} de ${partes.length} mensagens; a parte ${i + 1} não foi. Mande o resto pela conversa.`, mensagens: gravadas },
        { status: 502 },
      );
    }
    const m = await registrarMensagem(contaId, idLead, 'eu', partes[i], i === 0 ? passo : null, enviado.id, false, origem);
    if (typeof m === 'object') gravadas.push(m);
    // follow-up: qual ideia da biblioteca saiu (lib/followup-ideias), para não repetir
    const ideia = typeof corpo.ideia === 'string' && /^[a-z0-9-]{1,30}\+[a-z0-9-]{1,30}$/.test(corpo.ideia) ? corpo.ideia : null;
    if (i === 0 && ideia && typeof m === 'object') await db()`update conversa_mensagens set ideia = ${ideia} where id = ${m.id}`;
  }
  const m = gravadas[gravadas.length - 1] ?? null;
  // a prévia ou a proposta saiu de verdade nesta mensagem: evento com data para o Placar (nunca por clique)
  if (gravadas.length) {
    const tudo = partes.slice(0, gravadas.length).join(' ');
    if (/\/p\/[^\s]+/.test(tudo)) await registrarEventoComercial(contaId, idLead, 'proposta_enviada', null, 'whatsapp', `proposta:${gravadas[0].id}`).catch(() => false);
    if (/\/s\/[^\s]+/.test(tudo)) await registrarEventoComercial(contaId, idLead, 'previa_enviada', null, 'whatsapp', `previa:${gravadas[0].id}`).catch(() => false);
  }
  await registrarEvento(contaId, idLead, 'whatsapp', `WhatsApp enviado pela ferramenta: “${final.replace(/\s+/g, ' ').slice(0, 160)}${final.length > 160 ? '…' : ''}”`, quem);
  await db()`update leads set contatado_em = coalesce(contatado_em, now()) where conta_id = ${contaId} and id = ${idLead}`;
  // primeira mensagem: o robô fica de prontidão; depois de ele já ter falado, você assumiu e ele pausa
  await aoMandarPorContaPropria(contaId, idLead);
  if (lead.status === 'novo') await atualizarLead(contaId, idLead, { status: 'contatado' }, quem);

  return NextResponse.json({
    ok: true,
    mensagem: m,
    mensagens: gravadas,
    passos: await passosFeitos(contaId, idLead),
    texto: final,
    contatoSalvo,
    liberaEm: primeira ? ((await proximaPrimeiraEm(contaId))?.toISOString() ?? null) : null,
  });
  }
}
