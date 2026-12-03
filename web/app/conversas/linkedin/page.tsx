import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ArrowLeft, BriefcaseBusiness } from 'lucide-react';
import { sessaoAtual } from '@/lib/conta';
import { podeUsarConversa } from '@/lib/conversa-contexto';
import { cabecaLigada } from '@/lib/cabeca';
import { CONVITES_POR_DIA, CONVITES_POR_SEMANA, categoriasComDecisor, convitesFeitos, listarContatos } from '@/lib/linkedin';
import Casca from '@/app/casca';
import LinkedIn from './linkedin';

export const dynamic = 'force-dynamic';

/**
 * Prospecção pelo LinkedIn (03/12/2026). A ferramenta acha o decisor (o sócio
 * que a Receita registra), monta a busca, escreve convite e mensagens e
 * organiza as etapas. O clique no LinkedIn é sempre seu: os termos dele
 * proíbem automação e a punição é restringir a conta.
 */
export default async function PaginaLinkedin() {
  const sessao = await sessaoAtual();
  if (!sessao) redirect('/login');
  if (!podeUsarConversa(sessao.email)) notFound();

  const [contatos, categorias, convites] = [
    await listarContatos(sessao.contaId),
    await categoriasComDecisor(sessao.contaId),
    await convitesFeitos(sessao.contaId),
  ];

  return (
    <Casca
      tela="conversas"
      conversas
      cor="ceu"
      icone={<BriefcaseBusiness aria-hidden className="h-6 w-6" strokeWidth={2} />}
      titulo="LinkedIn"
      subtitulo="Ache o dono da empresa, convide e converse. A ferramenta acha, escreve e organiza; o clique dentro do LinkedIn é sempre seu (o LinkedIn proíbe automação e restringe a conta)."
      acoes={
        <Link href="/conversas" className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-zinc-200 px-4 text-[13px] font-bold transition-colors hover:border-zinc-400">
          <ArrowLeft aria-hidden className="h-4 w-4" /> Conversas
        </Link>
      }
    >
      <LinkedIn
        contatos={contatos}
        categorias={categorias}
        convites={convites}
        tetoDia={CONVITES_POR_DIA}
        tetoSemana={CONVITES_POR_SEMANA}
        iaLigada={cabecaLigada()}
      />
    </Casca>
  );
}
