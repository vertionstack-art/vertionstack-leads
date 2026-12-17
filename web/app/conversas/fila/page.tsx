import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ArrowLeft, ListOrdered } from 'lucide-react';
import { sessaoAtual } from '@/lib/conta';
import { podeUsarConversa } from '@/lib/conversa-contexto';
import { estadoDoWhatsapp } from '@/lib/evolution';
import { cabecaLigada } from '@/lib/cabeca';
import { cotaDeHoje, dentroDaJanela, FILA_SEM_HORARIO, leadsDaFila, primeirasHoje, proximaPrimeiraEm } from '@/lib/fila';
import Casca from '@/app/casca';
import Fila from './fila';

export const dynamic = 'force-dynamic';

/**
 * A fila de abordagem: os leads ainda não chamados, o mais quente primeiro.
 * A IA escreve a primeira mensagem de cada um; você revisa e envia com um
 * clique, e o próximo já aparece pronto.
 */
export default async function PaginaFila({ searchParams }: { searchParams: Promise<{ fonte?: string }> }) {
  const { fonte: pedida } = await searchParams;
  const fonte: 'google' | 'receita' = pedida === 'receita' ? 'receita' : 'google';
  const sessao = await sessaoAtual();
  if (!sessao) redirect('/login');
  if (!podeUsarConversa(sessao.email)) notFound();

  const [todos, hoje, libera, zap, cota] = [
    await leadsDaFila(sessao.contaId, 1000),
    await primeirasHoje(sessao.contaId),
    await proximaPrimeiraEm(sessao.contaId),
    await estadoDoWhatsapp().catch(() => 'inexistente' as const),
    await cotaDeHoje(sessao.contaId),
  ];

  /*
   * Duas filas separadas (pedido do Lucas, 02/12/2026): os leads do Google
   * Maps e os da base da Receita (busca por CNAE). Uma lista por vez; o
   * teto de primeiras mensagens do dia (com a rampa) continua valendo para as duas
   * somadas, porque o WhatsApp é um só.
   */
  const contagem = { google: todos.filter((i) => i.fonte === 'google').length, receita: todos.filter((i) => i.fonte === 'receita').length };
  const itens = todos.filter((i) => i.fonte === fonte).slice(0, 300);
  const aba = (f: 'google' | 'receita', rotulo: string) => (
    <Link
      href={f === 'receita' ? '/conversas/fila?fonte=receita' : '/conversas/fila'}
      aria-current={fonte === f ? 'page' : undefined}
      className={`inline-flex min-h-[40px] items-center gap-2 rounded-full px-5 text-[13.5px] font-extrabold transition-colors ${fonte === f ? 'bg-tinta text-white' : 'text-zinc-600 hover:text-tinta'}`}
    >
      {rotulo}
      <span className={`tabular-nums text-[12px] ${fonte === f ? 'text-white/70' : 'text-zinc-400'}`}>{contagem[f]}</span>
    </Link>
  );

  return (
    <Casca
      tela="conversas"
      conversas
      cor="ceu"
      icone={<ListOrdered aria-hidden className="h-6 w-6" strokeWidth={2} />}
      titulo="Fila de abordagem"
      subtitulo="Marque os leads, gere as abordagens de uma vez e vá clicando em Enviar. Nada sai sem o seu clique."
      acoes={
        <Link href="/conversas" className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-zinc-200 px-4 text-[13px] font-bold transition-colors hover:border-zinc-400">
          <ArrowLeft aria-hidden className="h-4 w-4" /> Conversas
        </Link>
      }
    >
      <nav aria-label="Origem dos leads da fila" className="mb-5 inline-flex gap-1.5 rounded-full bg-zinc-100 p-1.5">
        {aba('google', 'Google Maps')}
        {aba('receita', 'Receita (CNAE)')}
      </nav>
      <Fila
        key={fonte}
        itens={itens}
        enviadasHoje={hoje}
        liberaEmInicial={libera ? libera.toISOString() : null}
        limite={cota.cota}
        semana={cota.semana}
        foraDaJanela={!FILA_SEM_HORARIO && !dentroDaJanela()}
        whatsappLigado={zap === 'open'}
        iaLigada={cabecaLigada()}
      />
    </Casca>
  );
}
