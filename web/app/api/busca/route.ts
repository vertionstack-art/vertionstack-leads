import { NextResponse } from 'next/server';
import { exigirSessao, origemConfere, recusarOrigem } from '@/lib/auth';
import { idsNovos, normalizarLead, salvarLeads } from '@/lib/db';
import {
  anotarBusca, buscaLigada, buscarPagina, chamadasDeHoje, chaveDaPergunta, contarChamada, naVezDoGoogle,
  ErroGoogle, memoriaDaBusca, somarLeads, tetoDiario, tetoMensal, usoDoMes,
} from '@/lib/google-places';
import { estourou } from '@/lib/limite';
import { DETALHE_ENCURTADOR, verificarSite } from '@/lib/verificar-site';
import { ehEncurtador } from '@/lib/classify';
import { avaliarSite, NOTA_SITE_FRACO, type AvaliacaoSite } from '@/lib/nota-site';
import { ehRede } from '@/lib/enriquecer';
import { db } from '@/lib/sql';
import { OFERTAS, servePara, type Oferta } from '@/lib/ofertas';
import { aplicarAvaliacao, avaliarLead, avaliarLeadExterior, type MotivoDescarte } from '@/lib/enriquecer';
import { NOTA_CONCORRENTE, paisExterior } from '@/lib/exterior';
import { traduzirNicho } from '@/lib/traduzir-nicho';
import type { Concorrente } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// verificação (até 9 s) + nota do site (até 9 s) + o resto da busca
// fora do Brasil ainda lê as páginas de contato atrás do e-mail (até ~15 s a mais)
export const maxDuration = 60;

/** o Google Maps entrega no máximo 3 páginas de 20 por pergunta */
const MAX_PAGINAS = 3;

const erro = (msg: string, status: number, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ ok: false, erro: msg, ...extra }, { status });

function texto(v: unknown, max: number): string {
  return String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

/**
 * Uma página de busca no Google: até 20 comércios de "nicho em local". A tela
 * chama de novo com o token da próxima página, e de pergunta em pergunta
 * (bairro por bairro) até juntar a quantidade pedida ou a pessoa clicar em
 * parar. Uma chamada por pedido mantém cada resposta rápida e deixa o botão
 * de parar funcionar de verdade.
 *
 * Só os comércios sem site próprio (ou com site fraco, nota até 6) são
 * guardados: quem já tem site bom não é lead. Sem cota por conta desde
 * 21/11/2026 (a ferramenta é só do Lucas); valem só as travas do Google.
 */
export async function POST(req: Request) {
  if (!origemConfere(req)) return recusarOrigem();
  const s = await exigirSessao();
  if (s.erro) return s.erro;
  const { contaId, nome: quem, userId } = s.sessao;

  if (!buscaLigada()) return erro('A busca pelo Google ainda não foi ligada.', 503);
  if (await estourou('busca:' + userId, 240, 60 * 60)) return erro('Muitas buscas seguidas. Espere alguns minutos.', 429);

  const c = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const nicho = texto(c.nicho, 60);
  const local = texto(c.local, 90);
  const pagina = typeof c.pagina === 'string' && /^[A-Za-z0-9_\-=.]{1,2000}$/.test(c.pagina) ? c.pagina : null;
  const quero = Math.max(1, Math.min(200, Math.floor(Number(c.quero) || 20)));
  // padrão ligado: lead sem WhatsApp quase nunca vira conversa
  const soComWhatsapp = c.soComWhatsapp !== false;
  // padrão ligado: quem tem site no ar, mas fraco (nota até 6), também entra
  const siteFraco = c.siteFraco !== false;
  /*
   * O que procurar (04/12/2026, sugestão que o Lucas trouxe):
   *  - semSite: só a ficha do Maps (ou rede social no lugar do site). A venda mais fácil;
   *  - siteFraco: site no ar mas defasado: nota até 6, OU não se ajusta ao celular,
   *    OU rodapé com ano antigo (mesmo com nota maior);
   *  - semAgendamento: site sem agendamento, formulário ou pedido de orçamento,
   *    mesmo que o resto esteja bom: dá para vender o site com o agendamento junto.
   */
  const semSite = c.semSite !== false;
  const semAgendamento = c.semAgendamento === true;
  // busca fora do Brasil (lib/exterior): o Google em inglês e o filtro que procura e-mail
  const pais = paisExterior(c.pais);
  const exterior = Boolean(pais);
  // padrão desligado: quem não tem e-mail no site entra assim mesmo, e você completa à mão no cartão
  const soComEmail = c.soComEmail === true;
  const soBemAvaliados = c.soBemAvaliados !== false;
  /*
   * Faixa de avaliações no Google (pedido do Lucas, 04/12/2026): o mínimo
   * corta negócio parado ou recém-aberto; o máximo, se ele quiser testar,
   * corta empresa grande. Vazio = sem limite daquele lado. Só nesta busca
   * (API do Google); a busca por CNAE não tem avaliação.
   */
  const faixa = (v: unknown) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Math.max(0, Math.min(1_000_000, Math.floor(Number(v)))));
  const minAvaliacoes = faixa(c.minAvaliacoes);
  const maxAvaliacoes = faixa(c.maxAvaliacoes);
  // o que a conta vende muda o que é lead (lib/ofertas); vem do banco, não do navegador
  const [cfgOferta] = await db()`select oferta from contas where id = ${contaId}`;
  const oferta: Oferta = OFERTAS.some((o) => o.id === cfgOferta?.oferta) ? (cfgOferta.oferta as Oferta) : 'sites';
  if (nicho.length < 2 || local.length < 2) return erro('Diga o nicho e a cidade.', 400);

  if ((await usoDoMes()).chamadas >= tetoMensal()) {
    return erro('A busca pelo Google chegou ao limite deste mês. Volta a funcionar no dia 1º.', 503, { fim: true });
  }
  if ((await chamadasDeHoje()) >= tetoDiario()) {
    return erro('A busca pelo Google chegou ao limite de hoje. Volta a funcionar amanhã.', 503, { fim: true });
  }

  /*
   * Não pagar por repetido: pergunta que esta conta já levou até a última
   * página não chama o Google de novo; pergunta pela metade continua da
   * página onde parou, em vez de recomeçar pelos mesmos resultados.
   */
  // no exterior você escreve em português e o Google de lá recebe em inglês
  const nichoGoogle = pais ? await traduzirNicho(nicho, pais.id) : nicho;
  const pergunta = pais ? `${nichoGoogle} in ${local}` : `${nicho} em ${local}`;
  // a memória é por oferta (e por país): a mesma pergunta rende leads diferentes para quem vende outra coisa
  const marca = `${oferta === 'sites' ? '' : ` #${oferta}`}${pais ? ` #${pais.id}` : ''}`;
  const chave = chaveDaPergunta(`${pergunta}${marca}`);
  let token = pagina;
  let retomada = false;
  const memoria = await memoriaDaBusca(contaId, chave);
  /*
   * O Google Maps só tem 3 páginas (60 comércios) por pergunta. Em 03/11 ele
   * devolveu "próxima página" em páginas vazias e a busca pediu a mesma
   * pergunta 236 vezes. Daqui em diante, da 3ª página não passa.
   */
  if (pagina && (memoria?.paginas ?? 0) >= MAX_PAGINAS) {
    return NextResponse.json({
      ok: true, jaFeita: true, comercios: 0, comSite: 0, jaTinha: 0, novos: 0, comWhatsappLink: 0, proxima: null,
      descartados: { empresa_grande: 0, site_proprio: 0, sem_contato: 0, sem_whatsapp: 0, fora_do_perfil: 0, sem_email: 0, pouco_movimento: 0, fora_da_faixa: 0 },
      fim: false,
    });
  }
  if (!pagina) {
    if (memoria?.esgotada || (memoria?.proxima && memoria.paginas >= MAX_PAGINAS)) {
      return NextResponse.json({
        ok: true, jaFeita: true, comercios: 0, comSite: 0, jaTinha: 0, novos: 0, comWhatsappLink: 0, proxima: null,
        descartados: { empresa_grande: 0, site_proprio: 0, sem_contato: 0, sem_whatsapp: 0, fora_do_perfil: 0, sem_email: 0, pouco_movimento: 0, fora_da_faixa: 0 },
        fim: false,
      });
    }
    if (memoria?.proxima) {
      token = memoria.proxima;
      retomada = true;
    }
  }

  let resultado;
  try {
    // uma chamada por vez, com o teto conferido na vez dela; a contagem entra antes de soltar a próxima
    const vez = await naVezDoGoogle(async () => {
      let r;
      try {
        r = await buscarPagina(pergunta, token, pais?.id ?? 'BR');
      } catch (e) {
        // token guardado que o Google não aceita mais: recomeça do começo
        if (!retomada || !(e instanceof ErroGoogle) || e.status !== 400) throw e;
        retomada = false;
        r = await buscarPagina(pergunta, null, pais?.id ?? 'BR');
      }
      // conta a chamada já, antes de qualquer coisa que possa falhar: o Google cobrou
      await contarChamada(contaId, r.comercios.length, 0);
      return r;
    });
    if (!vez.ok) {
      return erro(
        vez.motivo === 'mes' ? 'A busca pelo Google chegou ao limite deste mês. Volta a funcionar no dia 1º.' : 'A busca pelo Google chegou ao limite de hoje. Volta a funcionar amanhã.',
        503,
        { fim: true },
      );
    }
    resultado = vez.valor;
  } catch (e) {
    if (e instanceof ErroGoogle) return erro(e.message, e.status === 429 ? 429 : 502);
    console.error('[busca]', e);
    return erro('A busca no Google falhou. Tente de novo.', 502);
  }
  // página vazia, token repetido ou 3ª página: a pergunta acabou
  const paginaAtual = !pagina && !retomada ? 1 : (memoria?.paginas ?? 0) + 1;
  if (!resultado.comercios.length || resultado.proxima === token || paginaAtual >= MAX_PAGINAS) resultado.proxima = null;
  await anotarBusca(contaId, chave, resultado.proxima, !pagina && !retomada);

  // "Centro, Gurupi, TO" vira "Gurupi, TO": cidade com a UF, sem o bairro
  const partes = local.split(',').map((p) => p.trim()).filter(Boolean);
  const cidade = pais ? `${local}, ${pais.id}` : (partes.length >= 2 && /^[A-Za-z]{2}$/.test(partes[partes.length - 1]) ? partes.slice(-2).join(', ') : partes[partes.length - 1]) || local;
  const todos = resultado.comercios
    .map((g) =>
      normalizarLead(
        {
          name: g.nome,
          placeKey: 'g:' + g.id,
          category: g.tipo || nicho,
          searchTerm: nicho,
          city: cidade,
          phone: g.telefone,
          address: g.endereco,
          website: g.site,
          rating: g.nota,
          reviews: g.avaliacoes,
          mapsUrl: g.mapsUrl,
          lat: g.lat,
          lng: g.lng,
          fotos: g.fotos,
          hours: g.horario,
          oferta,
        },
        quem,
        'google',
      ),
    )
    .filter((l): l is NonNullable<typeof l> => l !== null)
    // fora do Brasil o telefone não vira WhatsApp pela regra brasileira de celular
    .map((l) => (pais ? { ...l, whatsapp: null, whatsappFonte: null, telefoneTipo: null } : l));
  // quem vende site só quer os sem site; nas outras ofertas todos entram na conferência
  const leads = oferta === 'sites' ? (semSite ? todos.filter((l) => l.isLead) : []) : [...todos];

  try {
    /*
     * Site próprio cadastrado não quer dizer site no ar. Antes, esses
     * comércios eram descartados sem ninguém abrir o site — e o lead mais
     * quente de todos é justamente o de site quebrado (lib/temperatura).
     * Agora a busca confere na hora os que ainda não estão na conta, com
     * prazo curto: o que não responder a tempo fica de fora, como antes.
     */
    const comSite = oferta === 'sites' ? todos.filter((l) => !l.isLead) : [];
    const comSiteNovos = new Set(await idsNovos(contaId, comSite.map((l) => l.id)));
    /*
     * Site que abre normal já não é descarte automático: ganha uma nota
     * (lib/nota-site) e quem tira até 6 vira lead. A nota começa assim que
     * a verificação termina, em paralelo com as outras, para a página da
     * busca não passar do tempo.
     */
    const conferencias = await Promise.all(
      comSite
        .filter((l) => comSiteNovos.has(l.id) && !ehRede(l.name))
        .map((l) =>
          Promise.race([
            verificarSite(l.website).then((v) => ({ l, v })),
            new Promise<{ l: typeof l; v: null }>((ok) => setTimeout(() => ok({ l, v: null }), 9000)),
          ])
            .catch(() => ({ l, v: null }))
            .then(async ({ l, v }) => {
              let nota: AvaliacaoSite | null = null;
              if ((siteFraco || semAgendamento) && v?.status === 'ok' && l.website) {
                nota = await Promise.race([
                  avaliarSite(v.urlFinal || l.website, 8000, exterior).catch(() => null),
                  new Promise<null>((ok) => setTimeout(() => ok(null), 9000)),
                ]);
              }
              return { l, v, nota };
            }),
        ),
    );
    let sitesQuebrados = 0;
    let sitesFracos = 0;
    /*
     * No exterior, o melhor site bom desta página (mesmo nicho, mesma cidade)
     * vira o "concorrente" dos leads novos dela: o e-mail pode mostrar que o
     * vizinho já está na frente. Só quem tirou nota alta e tem avaliações.
     */
    const bons = conferencias
      .filter(({ nota }) => nota && nota.nota >= NOTA_CONCORRENTE)
      .sort((a, b) => b.nota!.nota - a.nota!.nota || (b.l.reviews ?? 0) - (a.l.reviews ?? 0));
    const concorrente: Concorrente | null =
      pais && bons[0]?.l.website ? { nome: bons[0].l.name, site: bons[0].nota!.url || bons[0].l.website, nota: bons[0].nota!.nota, avaliacoes: bons[0].l.reviews } : null;
    for (const { l, v: conferido, nota } of conferencias) {
      const agora = new Date().toISOString();
      const problemas = new Set((nota?.problemas || []).map((x) => x.codigo));
      const notaTxt = nota ? String(nota.nota).replace('.', ',') : '';
      const fraco = siteFraco && nota && (nota.nota <= NOTA_SITE_FRACO || problemas.has('celular') || problemas.has('ano_antigo'));
      const semAgenda = semAgendamento && nota && problemas.has('sem_contato');
      if (nota && (fraco || semAgenda)) {
        sitesFracos++;
        const detalhe = fraco
          ? nota.nota <= NOTA_SITE_FRACO
            ? `Site no ar, nota ${notaTxt} de 10.`
            : problemas.has('celular')
              ? `Site no ar, mas não se ajusta ao celular (nota ${notaTxt} de 10).`
              : `Site no ar, mas com o rodapé de um ano antigo (nota ${notaTxt} de 10).`
          : `Site no ar sem agendamento, formulário ou pedido de orçamento (nota ${notaTxt} de 10): dá para vender o agendamento junto.`;
        leads.push({ ...l, isLead: true, siteStatus: 'ok', siteDetalhe: detalhe, siteVerificadoEm: agora, siteNota: nota.nota, siteAvaliacao: nota });
        continue;
      }
      // site fora do ar é o caso mais quente de "site defasado": vem junto com o site fraco
      if (!siteFraco) continue;
      // encurtador que não respondeu a tempo também não é site próprio
      const v = conferido ?? (ehEncurtador(l.website) ? { status: 'encurtador' as const, viraLead: true, detalhe: DETALHE_ENCURTADOR } : null);
      if (!v || !v.viraLead) continue;
      sitesQuebrados++;
      leads.unshift({ ...l, isLead: true, siteStatus: v.status, siteDetalhe: v.detalhe, siteVerificadoEm: agora });
    }

    const novosIds = new Set(await idsNovos(contaId, leads.map((l) => l.id)));
    const existentes = leads.filter((l) => !novosIds.has(l.id));

    // o filtro de precisão roda só nos que ainda não estão no painel (lib/enriquecer)
    const descartados: Record<MotivoDescarte, number> = { empresa_grande: 0, site_proprio: 0, sem_contato: 0, sem_whatsapp: 0, fora_do_perfil: 0, sem_email: 0, pouco_movimento: 0, fora_da_faixa: 0 };
    const naFaixa = (l: (typeof leads)[number]) => {
      const n = l.reviews ?? 0;
      return (minAvaliacoes === null || n >= minAvaliacoes) && (maxAvaliacoes === null || n <= maxAvaliacoes);
    };
    const novosDaBusca = leads.filter((l) => novosIds.has(l.id));
    descartados.fora_da_faixa = novosDaBusca.filter((l) => !naFaixa(l)).length;
    const candidatos = novosDaBusca.filter(naFaixa);
    const avaliacoes = await Promise.all(
      candidatos.map((l) => (pais ? avaliarLeadExterior(l, { soComEmail, soBemAvaliados, tlds: pais.tlds }) : avaliarLead(l, soComWhatsapp, oferta))),
    );
    const aprovados = candidatos.flatMap((l, i) => {
      const a = avaliacoes[i];
      if (a.descarte) {
        descartados[a.descarte]++;
        return [];
      }
      const pronto = aplicarAvaliacao(l, a);
      if (!servePara(oferta, pronto)) {
        descartados.fora_do_perfil++;
        return [];
      }
      return [{ ...pronto, isLead: true, concorrente: pronto.concorrente ?? concorrente }];
    });

    const novos = aprovados.slice(0, quero);
    const r = await salvarLeads(contaId, [...existentes, ...novos]);
    await somarLeads(contaId, r.novos);

    return NextResponse.json({
      ok: true,
      comercios: resultado.comercios.length,
      comSite: todos.length - leads.length,
      sitesQuebrados,
      sitesFracos,
      retomada,
      jaTinha: existentes.length,
      descartados,
      comWhatsappLink: novos.filter((l) => l.whatsappFonte === 'link').length,
      comEmail: novos.filter((l) => l.email).length,
      traduzido: pais && nichoGoogle !== nicho ? nichoGoogle : null,
      novos: r.novos,
      proxima: resultado.proxima,
      fim: false,
    });
  } catch (e) {
    console.error('[busca salvar]', e);
    return erro('Falha ao guardar os leads. Tente de novo.', 500);
  }
}
