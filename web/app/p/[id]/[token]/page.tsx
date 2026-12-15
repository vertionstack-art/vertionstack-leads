import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { buscarLead, marcarPropostaAberta } from '@/lib/db';
import { lerCaminho } from '@/lib/token-proposta';
import { contaLegada, sessaoAtual } from '@/lib/conta';
import { empresaDaConta } from '@/lib/perfil';
import { montarProposta, moeda, normalizarMarcacoes } from '@/lib/proposta';
import type { Formalizacao, Porte } from '@/lib/catalogo';
import { estaBloqueado, ipDaRequisicao, registrarAcesso } from '@/lib/acessos';
import BotaoImprimir from './imprimir';
import AceiteProposta from './aceite';
import './proposta.css';

export const dynamic = 'force-dynamic';

/**
 * O título vira o nome do arquivo quando o cliente salva em PDF —
 * "Proposta - Barbearia do Rapha.pdf" chega bem melhor no WhatsApp do
 * que "Vertion Leads.pdf".
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string; token: string }>;
}) {
  const { id, token } = await params;
  const lead = await leadDoLink(id, token);
  return {
    title: lead ? `Proposta - ${lead.name}` : 'Proposta',
    description: lead ? `Proposta comercial para ${lead.name}.` : undefined,
    robots: { index: false, follow: false },
  };
}

/** confere o token e acha o lead na conta certa; link adulterado não acha nada */
async function leadDoLink(segmento: string, token: string) {
  const alvo = lerCaminho(segmento, token);
  if (!alvo) return null;
  const conta = 'conta' in alvo ? alvo.conta : await contaLegada();
  if (!conta) return null;
  const lead = await buscarLead(conta, alvo.id);
  return lead ? Object.assign(lead, { contaId: conta }) : null;
}


function dataLonga(d: Date) {
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' });
}

/**
 * A frase de abertura muda conforme o que foi encontrado no comércio.
 * Uma proposta que começa dizendo exatamente qual é o problema dele vale
 * mais que qualquer texto bonito sobre "soluções digitais".
 */
function aberturaPara(kind: string, siteStatus: string | null): string {
  if (siteStatus === 'fora_do_ar')
    return 'Hoje quem procura vocês no Google e clica no site cai numa página que não abre. Esta proposta resolve isso e aproveita para colocar de pé algo que traga cliente.';
  if (siteStatus === 'certificado_vencido')
    return 'O site de vocês está no ar, mas o navegador avisa que não é seguro antes de deixar entrar — e boa parte das pessoas desiste aí. Esta proposta corrige isso.';
  if (siteStatus === 'em_construcao')
    return 'O endereço que aparece no Google abre uma página sem conteúdo. Quem chega tem a impressão de negócio parado. Esta proposta muda essa primeira impressão.';
  if (kind === 'social')
    return 'Hoje a presença de vocês na internet é a rede social. Ela funciona, mas some do Google e depende de uma plataforma que não é de vocês. Esta proposta é sobre ter um endereço próprio.';
  if (kind === 'marketplace')
    return 'Hoje quem traz cliente para vocês é uma plataforma que cobra comissão e fica com o contato. Esta proposta é sobre ter um canal direto, sem intermediário.';
  return 'Quem procura esse tipo de serviço na região hoje encontra os concorrentes que têm site. Esta proposta é sobre vocês aparecerem nessa hora.';
}

export default async function PaginaProposta({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; token: string }>;
  searchParams: Promise<{ fechado?: string }>;
}) {
  const { id, token } = await params;
  const { fechado: pediuFechado } = await searchParams;
  const alvo = lerCaminho(id, token);
  if (!alvo) notFound();
  const idLimpo = alvo.id;

  const cabecalhos = await headers();
  if (await estaBloqueado(ipDaRequisicao(cabecalhos))) notFound();
  // saber que o cliente abriu a proposta vale tanto quanto saber quem entrou
  await registrarAcesso(cabecalhos, `proposta:${idLimpo}`, 'ok');

  const lead = await leadDoLink(id, token);
  if (!lead || !lead.proposta) notFound();
  // quem oferece é a empresa de quem mandou a proposta, não a Vertion
  const EMPRESA = await empresaDaConta(lead.contaId);

  const cfg = lead.proposta as {
    marcacoes?: unknown;
    porte?: Porte;
    formalizacao?: Formalizacao;
    desconto?: number;
    ignorarTeto?: boolean;
    descontoMensal?: boolean;
    entradaManual?: number | null;
    mensalidadeManual?: number | null;
    contexto?: { dor?: string; mudanca?: string; exclusoes?: string; indicador?: string };
    aceite?: { nome: string; em: string };
  };

  const proposta = montarProposta({
    marcacoes: normalizarMarcacoes(cfg.marcacoes),
    porte: cfg.porte || 'micro',
    formalizacao: cfg.formalizacao || 'desconhecido',
    desconto: cfg.desconto,
    descontoMensal: cfg.descontoMensal,
    ignorarTeto: cfg.ignorarTeto,
    entradaManual: cfg.entradaManual,
    mensalidadeManual: cfg.mensalidadeManual,
  });

  if (!proposta.itens.length) notFound();

  /*
   * "O cliente abriu a proposta" aparece no card do lead. Não conta o robô que
   * gera a prévia do link quando ele é colado no WhatsApp (senão toda proposta
   * pareceria aberta no instante do envio), nem quem é da própria conta.
   */
  const navegador = cabecalhos.get('user-agent') || '';
  const robo = !navegador || /bot|crawler|spider|preview|facebookexternalhit|whatsapp|telegram|slack|discord|twitter|linkedin|skype|headless|curl|wget|python|go-http|okhttp|axios|node-fetch/i.test(navegador);
  if (!robo) {
    const quem = await sessaoAtual().catch(() => null);
    if (quem?.contaId !== lead.contaId) await marcarPropostaAberta(lead.contaId, lead.id).catch(() => {});
  }

  /*
   * O documento prometia domínio e hospedagem inclusos em toda proposta,
   * estivessem marcados ou não. É promessa que o cliente cobra depois, e
   * com razão — então só diz o que a proposta realmente traz.
   */
  const temDominio = proposta.itens.some((i) => i.id === 'dominio');
  const temHospedagem = proposta.itens.some((i) => i.id === 'hospedagem');

  /*
   * Dois documentos saem daqui. Com ?fechado=1, e o resumo do que o cliente
   * contratou: nao ha mais nada a vender, entao entra o detalhe do que ele
   * recebe e o que acontece depois. Nenhum dos dois traz prazo de validade.
   */
  const fechado = pediuFechado === '1';

  const hoje = new Date();
  const abertura = aberturaPara(lead.websiteKind, lead.siteStatus);

  return (
    <div className="folha">
      <BotaoImprimir />

      <article className="doc">
        {/* ------------------------------------------------- cabeçalho */}
        <header className="topo">
          <div className="marca">
            <span className="marca-ponto" aria-hidden="true" />
            <span className="marca-nome">{EMPRESA.nome}</span>
          </div>
          <div className="topo-meta">
            <div>{dataLonga(hoje)}</div>
            <div className="fraco">
              para {lead.name}
            </div>
          </div>
        </header>

        {/* ----------------------------------------------------- abertura */}
        <section className="abre">
          <p className="sobrescrito">{fechado ? 'Resumo do que foi contratado' : 'Proposta comercial'}</p>
          <h1 className="titulo">{lead.name}</h1>
          {(lead.address || lead.city) && (
            <p className="endereco">{[lead.address, lead.city].filter(Boolean).join(' — ')}</p>
          )}
          <p className="lead">
            {fechado
              ? 'Este é o resumo do que vocês fecharam. Guarde este documento: ele lista tudo o que está incluso e o que acontece a partir de agora.'
              : abertura}
          </p>
        </section>

        {/* -------------------------------- contexto (reformulação 15/12) */}
        {(cfg.contexto?.dor || cfg.contexto?.mudanca) && (
          <section className="condicoes">
            <h2 className="secao-titulo">O que conversamos</h2>
            {cfg.contexto?.dor && <p className="lead"><strong>O que você contou:</strong> {cfg.contexto.dor}</p>}
            {cfg.contexto?.mudanca && <p className="lead"><strong>O que muda:</strong> {cfg.contexto.mudanca}</p>}
          </section>
        )}

        {/* ----------------------------------------------------- proposta */}
        <section className="planos planos--unico">
          <div className={`plano plano--fechado ${fechado ? 'plano--contratado' : ''}`}>
            <span className={`selo ${fechado ? 'selo--fechado' : ''}`}>
              {fechado ? 'contratado' : 'o que está incluso'}
            </span>

            <div className="preco">
              <span className="preco-valor">{moeda(proposta.entrada)}</span>
              {proposta.mensalidade > 0 && (
                <span className="preco-mensal">depois {moeda(proposta.mensalidade)} por mês</span>
              )}
              {proposta.anualidade > 0 && (
                <span className="preco-anual">
                  O primeiro ano está incluso. A partir do segundo, {moeda(proposta.anualidade)} por ano para manter o
                  site no ar — <strong>nada é cobrado agora</strong>.
                </span>
              )}
            </div>

            <ul className="itens">
              {proposta.itens
                .filter((it) => !it.mensal)
                .map((it) => (
                  <li key={it.id} className={it.brinde ? 'item--cortesia' : ''}>
                    <strong>
                      {it.nome}
                      {it.brinde && <em className="cortesia">incluso</em>}
                    </strong>
                    <span>{it.beneficio}</span>
                  </li>
                ))}
            </ul>

            {proposta.itens.some((it) => it.mensal) && (
              <>
                <p className="itens-titulo">Todo mês</p>
                <ul className="itens itens--mensal">
                  {proposta.itens
                    .filter((it) => it.mensal)
                    .map((it) => (
                      <li key={it.id} className={it.brinde ? 'item--cortesia' : ''}>
                        <strong>
                          {it.nome}
                          {it.brinde && <em className="cortesia">incluso</em>}
                        </strong>
                        <span>{it.beneficio}</span>
                      </li>
                    ))}
                </ul>
              </>
            )}
          </div>
        </section>

        {/* ----------------------------------------------------- prévia */}
        {lead.previaUrl && (
          <section className="previa">
            <div>
              <p className="previa-titulo">
                {fechado ? 'A prévia que você viu' : 'Já dá para ver como fica'}
              </p>
              <p className="previa-texto">
                {fechado
                  ? 'O site final parte daqui, com as suas fotos, os seus textos e as cores da sua marca.'
                  : 'Montamos uma prévia do seu site antes mesmo de conversar. Ela é só um ponto de partida — o site final leva as suas fotos, os seus textos e as cores da sua marca.'}
              </p>
            </div>
            <a className="previa-botao" href={lead.previaUrl} target="_blank" rel="noopener noreferrer">
              Ver a prévia
            </a>
          </section>
        )}

        {(cfg.contexto?.exclusoes || cfg.contexto?.indicador) && (
          <section className="condicoes">
            {cfg.contexto?.exclusoes && <p className="lead"><strong>Não está incluso:</strong> {cfg.contexto.exclusoes}</p>}
            {cfg.contexto?.indicador && <p className="lead"><strong>Como vamos acompanhar:</strong> {cfg.contexto.indicador}</p>}
          </section>
        )}

        {/* --------------------------------------------------- condições */}
        <section className="condicoes">
          <h2 className="secao-titulo">{fechado ? 'O que acontece agora' : 'Como funciona'}</h2>
          {fechado && (
            <ol className="passos">
              <li>
                <strong>Recebemos seu material</strong>
                <span>Logo, fotos, textos que já existam e os dados de contato que vão no site.</span>
              </li>
              <li>
                <strong>Montamos e mandamos para você ver</strong>
                <span>Você aprova ou pede ajuste antes de qualquer coisa ir para o ar.</span>
              </li>
              <li>
                <strong>Publicamos</strong>
                <span>
                  {temDominio
                    ? 'No seu endereço próprio, com o certificado de segurança já ativo.'
                    : 'O site entra no ar e o endereço fica pronto para você divulgar.'}
                </span>
              </li>
            </ol>
          )}
          <dl className="grade">
            <div>
              <dt>Prazo</dt>
              <dd>De 7 a 15 dias úteis a partir da aprovação e do envio do material.</dd>
            </div>
            <div>
              <dt>Pagamento</dt>
              <dd>Metade na aprovação, metade na entrega. Pix, cartão ou boleto.</dd>
            </div>
            {(temDominio || temHospedagem) && (
              <div>
                <dt>{temDominio && temHospedagem ? 'Domínio e hospedagem' : temDominio ? 'Domínio' : 'Hospedagem'}</dt>
                <dd>
                  {temDominio
                    ? 'Inclusos no primeiro ano, sem custo adicional.'
                    : 'Inclusa, com o certificado de segurança ativo.'}
                </dd>
              </div>
            )}
            <div>
              <dt>Ajustes</dt>
              <dd>Duas rodadas de alteração inclusas antes da publicação.</dd>
            </div>
          </dl>
        </section>

        {/* -------------------------------------------- aceite online */}
        {!fechado && cfg.aceite?.em ? (
          <section className="aceite aceite--feito">
            <h2 className="secao-titulo">Proposta aceita</h2>
            <p>
              Aceita por <strong>{cfg.aceite.nome}</strong> em{' '}
              {new Date(cfg.aceite.em).toLocaleString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' })}.
            </p>
          </section>
        ) : (
          !fechado && <AceiteProposta segmento={id} token={token} empresa={EMPRESA.nome} />
        )}

        {/* ----------------------------------------------------- rodapé */}
        <footer className="rodape">
          <div>
            <p className="rodape-nome">{EMPRESA.nome}</p>
            <p className="fraco">
              {[EMPRESA.telefone, EMPRESA.email, EMPRESA.site].filter(Boolean).join(' · ') ||
                'Qualquer dúvida, é só responder esta mensagem.'}
            </p>
          </div>
          <p className="fraco assinatura">
            {fechado ? 'Documento emitido' : 'Proposta gerada'} em {dataLonga(hoje)} para {lead.name}.
          </p>
        </footer>
      </article>
    </div>
  );
}
