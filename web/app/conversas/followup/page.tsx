import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ArrowLeft, Repeat } from 'lucide-react';
import { sessaoAtual } from '@/lib/conta';
import { podeUsarConversa } from '@/lib/conversa-contexto';
import { estadoDoWhatsapp } from '@/lib/evolution';
import { cabecaLigada } from '@/lib/cabeca';
import { LIMITE_FOLLOWUPS_POR_DIA, MAX_FOLLOWUPS, followupsHoje, leadsParaFollowup } from '@/lib/followup';
import { dentroDaJanela, FOLLOWUP_SEM_HORARIO } from '@/lib/fila';
import Casca from '@/app/casca';
import FollowUp from './followup';

export const dynamic = 'force-dynamic';

/**
 * Follow-up de quem não respondeu (03/12/2026): todo dia o Lucas clica em
 * "Iniciar follow-up" e a ferramenta escreve e manda, um por vez, para quem
 * recebeu a nossa mensagem num dia anterior e nunca respondeu (lib/followup).
 */
export default async function PaginaFollowup() {
  const sessao = await sessaoAtual();
  if (!sessao) redirect('/login');
  if (!podeUsarConversa(sessao.email)) notFound();

  const [itens, hoje, zap] = [
    await leadsParaFollowup(sessao.contaId),
    await followupsHoje(sessao.contaId),
    await estadoDoWhatsapp().catch(() => 'inexistente' as const),
  ];

  return (
    <Casca
      tela="conversas"
      conversas
      cor="manteiga"
      icone={<Repeat aria-hidden className="h-6 w-6" strokeWidth={2} />}
      titulo="Follow-up"
      subtitulo={`Quem recebeu a sua mensagem e não respondeu (2 dias depois, e o último 5 dias depois). Clique em "Iniciar follow-up": a IA escreve um diferente para cada um e manda um por vez, a qualquer hora, todos os dias. Até ${MAX_FOLLOWUPS} por lead.`}
      acoes={
        <Link href="/conversas" className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-zinc-200 px-4 text-[13px] font-bold transition-colors hover:border-zinc-400">
          <ArrowLeft aria-hidden className="h-4 w-4" /> Conversas
        </Link>
      }
    >
      <FollowUp itens={itens} enviadosHoje={hoje} limite={LIMITE_FOLLOWUPS_POR_DIA} whatsappLigado={zap === 'open'} iaLigada={cabecaLigada()} foraDaJanela={!FOLLOWUP_SEM_HORARIO && !dentroDaJanela()} />
    </Casca>
  );
}
