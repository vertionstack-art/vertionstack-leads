import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Trophy } from 'lucide-react';
import { sessaoAtual } from '@/lib/conta';
import { AMOSTRA_MINIMA, montarPlacar, type Linha } from '@/lib/placar';
import Casca from '@/app/casca';
import SemMotivo from './sem-motivo';

export const dynamic = 'force-dynamic';

/**
 * Placar de vendas (03/12/2026): o que traz resposta e onde o lead trava.
 * Toda taxa mostra de onde vem ("12 de 80"); com menos de 20 na base, o
 * número aparece com aviso, porque 2 de 3 não quer dizer 67%.
 */

const PERIODOS = [
  { dias: 7, rotulo: '7 dias' },
  { dias: 30, rotulo: '30 dias' },
  { dias: 90, rotulo: '90 dias' },
  { dias: 0, rotulo: 'Tudo' },
];

const num = (n: number) => n.toLocaleString('pt-BR');
const pct = (t: number | null) => (t === null ? 'sem dados' : `${(t * 100).toLocaleString('pt-BR', { maximumFractionDigits: t < 0.1 ? 1 : 0 })}%`);

function tempo(min: number | null): string {
  if (min === null) return 'sem dados';
  if (min < 60) return `${min} min`;
  if (min < 60 * 24) return `${Math.round(min / 60)} h`;
  return `${Math.round(min / 60 / 24)} dias`;
}

function Bloco({ titulo, explica, children }: { titulo: string; explica?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-[24px] border border-zinc-200 bg-white p-5 md:p-6">
      <h2 className="text-[15px] font-extrabold tracking-tight">{titulo}</h2>
      {explica && <p className="mt-1 max-w-[70ch] text-[12.5px] font-semibold text-zinc-500">{explica}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

/** a tabela de comparação: quem recebeu, quem respondeu, a taxa com a barra */
function Tabela({ linhas, base = 'Receberam', vazio }: { linhas: Linha[]; base?: string; vazio: string }) {
  if (!linhas.length) return <p className="text-[13px] font-semibold text-zinc-500">{vazio}</p>;
  const melhor = Math.max(...linhas.filter((l) => l.base >= AMOSTRA_MINIMA).map((l) => l.taxa ?? 0), 0);
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[520px] text-left text-[13px]">
        <thead>
          <tr className="border-b border-zinc-200 text-[11.5px] font-bold uppercase tracking-wide text-zinc-500">
            <th className="py-2 pr-3 font-bold">O quê</th>
            <th className="py-2 pr-3 text-right font-bold">{base}</th>
            <th className="py-2 pr-3 text-right font-bold">Responderam</th>
            <th className="w-[38%] py-2 pr-3 font-bold">Taxa de resposta</th>
            <th className="py-2 text-right font-bold">Fecharam</th>
          </tr>
        </thead>
        <tbody>
          {linhas.map((l) => {
            const pouco = l.base < AMOSTRA_MINIMA;
            const destaque = !pouco && l.taxa !== null && l.taxa === melhor && melhor > 0;
            return (
              <tr key={l.chave} className="border-b border-zinc-100 last:border-0">
                <td className="py-2.5 pr-3 font-semibold">
                  {l.rotulo}
                  {destaque && <span className="ml-2 rounded-full bg-menta px-2 py-0.5 text-[10.5px] font-extrabold">melhor</span>}
                </td>
                <td className="py-2.5 pr-3 text-right tabular-nums">{num(l.base)}</td>
                <td className="py-2.5 pr-3 text-right tabular-nums">{num(l.responderam)}</td>
                <td className="py-2.5 pr-3">
                  <div className="flex items-center gap-2">
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-zinc-100">
                      <div className={`h-full rounded-full ${pouco ? 'bg-zinc-300' : 'bg-tinta'}`} style={{ width: `${Math.round((l.taxa ?? 0) * 100)}%` }} />
                    </div>
                    <span className={`w-[64px] text-right text-[12.5px] font-bold tabular-nums ${pouco ? 'text-zinc-400' : ''}`}>{pct(l.taxa)}</span>
                  </div>
                  {pouco && <p className="mt-0.5 text-[11px] font-semibold text-zinc-400">poucos dados (menos de {AMOSTRA_MINIMA})</p>}
                </td>
                <td className="py-2.5 text-right tabular-nums">{num(l.fecharam)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default async function PaginaPlacar({ searchParams }: { searchParams: Promise<{ dias?: string }> }) {
  const sessao = await sessaoAtual();
  if (!sessao) redirect('/login');
  const q = await searchParams;
  const escolhido = PERIODOS.some((p) => String(p.dias) === q.dias) ? Number(q.dias) : 30;
  const p = await montarPlacar(sessao.contaId, escolhido || null);
  const abordados = p.funil[0].quantos;

  return (
    <Casca
      tela="placar"
      conversas
      cor="lavanda"
      icone={<Trophy aria-hidden className="h-6 w-6" strokeWidth={2} />}
      titulo="Placar de vendas"
      subtitulo="O que traz resposta, onde o lead trava e por que se perde venda. Conta pessoas, não mensagens. O período vale pela data da primeira mensagem."
      acoes={
        <nav aria-label="Período" className="inline-flex gap-1 rounded-full bg-zinc-100 p-1">
          {PERIODOS.map((x) => (
            <Link
              key={x.dias}
              href={`/placar?dias=${x.dias}`}
              aria-current={x.dias === escolhido ? 'page' : undefined}
              className={`inline-flex min-h-[36px] items-center rounded-full px-3.5 text-[12.5px] font-bold transition-colors ${x.dias === escolhido ? 'bg-tinta text-white' : 'text-zinc-600 hover:text-tinta'}`}
            >
              {x.rotulo}
            </Link>
          ))}
        </nav>
      }
    >
      <div className="mt-7 grid gap-5">
        {/* ------------------------------------------------ o funil */}
        <Bloco
          titulo="Do primeiro oi ao fechamento"
          explica={
            <>
              Cada etapa mostra quantos chegaram nela e quanto isso é da etapa anterior. Mediana do tempo até a primeira resposta: <b className="text-tinta">{tempo(p.tempoResposta)}</b>.
              {p.automaticas > 0 && <> {num(p.automaticas)} respostas automáticas do WhatsApp Business ficaram de fora.</>}
            </>
          }
        >
          {abordados === 0 ? (
            <p className="text-[13px] font-semibold text-zinc-500">Nenhuma primeira mensagem neste período.</p>
          ) : (
            <ol className="grid gap-2.5 sm:grid-cols-5">
              {p.funil.map((e, i) => (
                <li key={e.chave} className={`rounded-[18px] p-4 ${['bg-ceu', 'bg-lavanda', 'bg-manteiga', 'bg-rosa', 'bg-menta'][i]}`}>
                  <p className="text-[12px] font-bold text-tinta/70">{e.rotulo}</p>
                  <p className="mt-1.5 text-[28px] font-extrabold leading-none tracking-[-0.03em] tabular-nums">{num(e.quantos)}</p>
                  <p className="mt-2 text-[11.5px] font-semibold text-tinta/60">
                    {i === 0 ? e.explica : `${pct(e.daAnterior)} de ${num(p.funil[i - 1].quantos)}`}
                  </p>
                </li>
              ))}
            </ol>
          )}
        </Bloco>

        {/* ------------------------------------- reformulação comercial 1.0 (15/12) */}
        <Bloco
          titulo="Comercial 1.0: do problema à proposta"
          explica={
            <>
              Os indicadores do documento da reformulação. O principal é <b className="text-tinta">propostas / conversas</b>. Com menos de {AMOSTRA_MINIMA} na base, a taxa aparece apagada: poucos dados, nada de conclusão. Referência histórica de 03/12/2026: 3 propostas em 32 conversas (9,38%) — orienta, não prova causa.
            </>
          }
        >
          <ul className="grid gap-2 sm:grid-cols-3">
            {p.comercial.indicadores.map((x) => {
              const pouco = x.base < AMOSTRA_MINIMA;
              return (
                <li key={x.chave} className={`rounded-[16px] p-3 ${x.principal ? 'bg-lavanda ring-2 ring-tinta' : 'bg-zinc-50'}`}>
                  <p className="text-[12px] font-bold text-tinta/70">{x.rotulo}</p>
                  <p className={`mt-1 text-[22px] font-extrabold tabular-nums ${pouco ? 'text-zinc-400' : ''}`}>{x.base ? pct(x.taxa) : 'sem dados'}</p>
                  <p className="mt-1 text-[11px] font-semibold text-tinta/60">{num(x.quantos)} de {num(x.base)} · {x.explica}</p>
                </li>
              );
            })}
          </ul>
          <p className="mt-3 text-[12.5px] font-semibold text-zinc-600">
            {p.comercial.contagens.map((c) => `${c.rotulo}: ${num(c.quantos)}`).join(' · ')}
            {' · '}Tempo até você assumir depois de uma transferência: <b className="text-tinta">{tempo(p.comercial.tempoAteAssumir)}</b>
          </p>
          <p className="mt-1.5 text-[12.5px] font-semibold text-zinc-600">
            Entrada espontânea (quem chamou primeiro, fora do funil acima): {num(p.comercial.entrada.leads)} contatos · {num(p.comercial.entrada.propostas)} propostas · {num(p.comercial.entrada.fecharam)} fecharam.
          </p>
        </Bloco>

        <div className="grid gap-5 lg:grid-cols-2">
          <Bloco titulo="Por fonte" explica="De onde veio o lead.">
            <Tabela linhas={p.porFonte} vazio="Sem abordagens no período." />
          </Bloco>
          <Bloco titulo="Por ramo" explica="Os ramos que mais respondem merecem mais busca.">
            <Tabela linhas={p.porRamo} vazio="Sem abordagens no período." />
          </Bloco>
        </div>

        <Bloco titulo="Por avaliações no Google" explica="Só os leads da busca do Google. Serve para acertar o mínimo e o máximo de avaliações da busca.">
          <Tabela linhas={p.porAvaliacoes} vazio="Sem leads do Google abordados no período." />
        </Bloco>

        {/* ------------------------------------------------ abertura */}
        <Bloco
          titulo="Qual abertura traz mais resposta"
          explica={
            <>
              Conta só a resposta que veio antes do primeiro follow-up. A marca da abertura começou a ser gravada em 03/12/2026:{' '}
              {num(p.comMarca)} de {num(abordados)} primeiras mensagens do período têm marca.
            </>
          }
        >
          <div className="grid gap-6 lg:grid-cols-2">
            <div>
              <h3 className="mb-2 text-[12.5px] font-extrabold text-zinc-600">Estilo da abertura</h3>
              <Tabela linhas={p.porEstilo} vazio="Ainda sem primeiras mensagens com marca. Aparece conforme a Fila for enviando." />
            </div>
            <div>
              <h3 className="mb-2 text-[12.5px] font-extrabold text-zinc-600">Jeito da mensagem</h3>
              <Tabela linhas={p.porJeito} vazio="Ainda sem primeiras mensagens com marca." />
            </div>
          </div>
        </Bloco>

        {/* ------------------------------------------------ follow-up */}
        <Bloco
          titulo="Qual follow-up traz resposta"
          explica={`Aqui a base são os follow-ups enviados (${num(p.followupsEnviados)} no período). Trouxe resposta = o lead respondeu antes da nossa próxima mensagem.`}
        >
          <div className="grid gap-6 lg:grid-cols-2">
            <div>
              <h3 className="mb-2 text-[12.5px] font-extrabold text-zinc-600">Pela ordem</h3>
              <Tabela linhas={p.followupNumero} base="Enviados" vazio="Nenhum follow-up enviado no período." />
            </div>
            <div>
              <h3 className="mb-2 text-[12.5px] font-extrabold text-zinc-600">Pela estratégia do argumento</h3>
              <Tabela linhas={p.followupEstrategia} base="Enviados" vazio="Nenhum follow-up enviado no período." />
            </div>
          </div>
        </Bloco>

        {/* ------------------------------------------------ perdas */}
        <Bloco
          titulo="Por que se perde venda"
          explica={`${num(p.perdidos)} leads viraram Perdido no período. O motivo é perguntado quando você descarta no painel ou no CRM.`}
        >
          {p.motivos.length === 0 ? (
            <p className="text-[13px] font-semibold text-zinc-500">Nenhum motivo marcado ainda.</p>
          ) : (
            <ul className="grid gap-2">
              {p.motivos.map((m) => {
                const comMotivo = p.motivos.reduce((s, x) => s + x.quantos, 0);
                return (
                  <li key={m.id} className="rounded-[16px] border border-zinc-200 p-3.5">
                    <div className="flex items-center gap-3">
                      <span className="min-w-0 flex-1 text-[13.5px] font-bold">{m.rotulo}</span>
                      <span className="text-[13px] font-extrabold tabular-nums">{num(m.quantos)}</span>
                      <span className="w-[52px] text-right text-[12px] font-bold text-zinc-500 tabular-nums">{pct(m.quantos / comMotivo)}</span>
                    </div>
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-zinc-100">
                      <div className="h-full rounded-full bg-rosa" style={{ width: `${Math.round((m.quantos / comMotivo) * 100)}%` }} />
                    </div>
                    {m.dica && <p className="mt-2 text-[12px] font-semibold text-zinc-500">{m.dica}</p>}
                  </li>
                );
              })}
            </ul>
          )}
          {p.semMotivo.length > 0 && <SemMotivo itens={p.semMotivo} />}
        </Bloco>

        <Bloco titulo="LinkedIn" explica="Pessoas, contadas pela data de cada passo no período. Aceite = aceitaram / convidados; resposta = responderam / receberam mensagem.">
          {p.linkedin.convites === 0 && p.linkedin.aceitos === 0 ? (
            <p className="text-[13px] font-semibold text-zinc-500">Nenhum convite marcado como enviado no período.</p>
          ) : (
            <p className="text-[13.5px] font-semibold">
              {num(p.linkedin.convites)} convidados · {num(p.linkedin.aceitos)} aceitaram ({pct(p.linkedin.convites ? p.linkedin.aceitos / p.linkedin.convites : null)}) ·{' '}
              {num(p.linkedin.mensagens)} receberam mensagem · {num(p.linkedin.responderam)} responderam ({pct(p.linkedin.mensagens ? p.linkedin.responderam / p.linkedin.mensagens : null)})
            </p>
          )}
        </Bloco>

        <Bloco titulo="E-mail do exterior" explica="Fica à parte porque é outro canal e outra língua.">
          <p className="text-[13.5px] font-semibold">
            {num(p.email.enviados)} enviados · {num(p.email.responderam)} responderam ({pct(p.email.enviados ? p.email.responderam / p.email.enviados : null)}) ·{' '}
            {num(p.email.interessados)} interessados ou com pergunta
          </p>
        </Bloco>
      </div>
    </Casca>
  );
}
