import { notFound, redirect } from 'next/navigation';
import Link from 'next/link';
import { ListOrdered, MessagesSquare, Smartphone, Mail, Repeat, BriefcaseBusiness } from 'lucide-react';
import { estadoDoWhatsapp } from '@/lib/evolution';
import { sessaoAtual } from '@/lib/conta';
import { daLinha } from '@/lib/db';
import { db } from '@/lib/sql';
import { numeroWhatsapp } from '@/lib/telefone';
import { temperaturaDoLead } from '@/lib/temperatura';
import { resumoDasConversas } from '@/lib/conversa';
import { podeUsarConversa } from '@/lib/conversa-contexto';
import { TODOS_OS_PASSOS } from '@/lib/roteiro';
import Casca from '@/app/casca';
import ListaConversas, { type ItemConversa } from './lista';
import RoboGeral from './robo-geral';
import { atendeNovos } from '@/lib/entrada';
import { FALTA_CABECA, cabecaLigada } from '@/lib/cabeca';
import { avisosAbertos, roboAtivoNaConta } from '@/lib/robo';

export const dynamic = 'force-dynamic';

const MAX_LEADS = 600;

/**
 * Todas as conversas do WhatsApp num lugar só: os leads captados, separados
 * pelo que pede ação agora (o cliente respondeu e espera você), o que espera
 * o cliente e o que ainda nem começou. Cada um abre a conversa guiada.
 */
export default async function PaginaConversas() {
  const sessao = await sessaoAtual();
  if (!sessao) redirect('/login');
  if (!podeUsarConversa(sessao.email)) notFound();

  const linhas = await db()`
    select * from leads
    where conta_id = ${sessao.contaId} and status <> 'descartado' and not so_proposta
    order by updated_at desc
    limit ${MAX_LEADS}
  `;
  const resumo = await resumoDasConversas(sessao.contaId);
  const zap = await estadoDoWhatsapp().catch(() => 'inexistente' as const);

  const itens: ItemConversa[] = linhas.map((r) => {
    const lead = daLinha(r);
    const c = resumo.get(lead.id);
    const t = temperaturaDoLead(lead);
    return {
      id: lead.id,
      nome: lead.name,
      ramo: lead.category,
      cidade: lead.city,
      status: lead.status,
      temperatura: t.nivel,
      pontos: t.pontos,
      temWhatsapp: Boolean(lead.whatsapp || (lead.telefoneTipo !== 'fixo' && numeroWhatsapp(lead.phone))),
      mensagens: c?.mensagens || 0,
      // chamou pelo WhatsApp do celular (botão do painel/ficha): não há mensagem gravada, mas a conversa começou
      iniciada: Boolean(c?.mensagens) || lead.status !== 'novo' || Boolean(lead.contatadoEm),
      ultimaEm: c?.ultimaEm || lead.contatadoEm || null,
      ultimoAutor: c?.ultimoAutor || null,
      ultimoTexto: c?.ultimoTexto || null,
      passos: c?.passos || 0,
    };
  });

  return (
    <Casca
      tela="conversas"
      conversas
      cor="rosa"
      icone={<MessagesSquare aria-hidden className="h-6 w-6" strokeWidth={2} />}
      titulo="Conversas"
      subtitulo="Seus leads no WhatsApp, do primeiro oi até a venda. Quem respondeu aparece primeiro."
      acoes={
        <>
        <Link
          href="/conversas/fila"
          className="inline-flex min-h-[40px] items-center gap-2 rounded-full bg-ceu px-4 text-[13px] font-bold text-tinta transition-colors hover:bg-sky-200"
        >
          <ListOrdered aria-hidden className="h-4 w-4" />
          Fila de abordagem
        </Link>
        <Link
          href="/conversas/followup"
          className="inline-flex min-h-[40px] items-center gap-2 rounded-full bg-manteiga px-4 text-[13px] font-bold text-tinta transition-colors hover:bg-amber-200"
        >
          <Repeat aria-hidden className="h-4 w-4" />
          Follow-up
        </Link>
        <Link
          href="/conversas/linkedin"
          className="inline-flex min-h-[40px] items-center gap-2 rounded-full bg-ceu px-4 text-[13px] font-bold text-tinta transition-colors hover:bg-sky-200"
        >
          <BriefcaseBusiness aria-hidden className="h-4 w-4" />
          LinkedIn
        </Link>
        <Link
          href="/conversas/emails"
          className="inline-flex min-h-[40px] items-center gap-2 rounded-full bg-lavanda px-4 text-[13px] font-bold text-tinta transition-colors hover:bg-violet-200"
        >
          <Mail aria-hidden className="h-4 w-4" />
          E-mails do exterior
        </Link>
        <Link
          href="/conversas/whatsapp"
          className={`inline-flex min-h-[40px] items-center gap-2 rounded-full px-4 text-[13px] font-bold transition-colors ${
            zap === 'open' ? 'bg-menta text-emerald-950 hover:bg-emerald-200' : 'bg-tinta text-white hover:bg-tinta-70'
          }`}
        >
          <Smartphone aria-hidden className="h-4 w-4" />
          {zap === 'open' ? 'WhatsApp conectado' : 'Conectar WhatsApp'}
        </Link>
        </>
      }
    >
      <RoboGeral
        pronto={cabecaLigada() && zap === 'open'}
        falta={!cabecaLigada() ? FALTA_CABECA : zap !== 'open' ? 'Conecte o WhatsApp para ligar o robô.' : null}
        ativoInicial={await roboAtivoNaConta(sessao.contaId)}
        novosInicial={await atendeNovos(sessao.contaId)}
        avisosIniciais={await avisosAbertos(sessao.contaId)}
      />
      <ListaConversas itens={itens} totalPassos={TODOS_OS_PASSOS.length} />
    </Casca>
  );
}
