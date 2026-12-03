import { redirect } from 'next/navigation';
import { sessaoAtual } from '@/lib/conta';
import Casca from '@/app/casca';
import { podeUsarConversa } from '@/lib/conversa-contexto';
import { Building2 } from 'lucide-react';
import AbasBusca from '../abas';
import BuscaCnae from './busca-cnae';

export const dynamic = 'force-dynamic';

export default async function PaginaBuscarCnae() {
  const sessao = await sessaoAtual();
  if (!sessao) redirect('/login');
  return (
    <Casca
      tela="buscar"
      conversas={podeUsarConversa(sessao.email)}
      cor="ceu"
      icone={<Building2 aria-hidden className="h-6 w-6" strokeWidth={2} />}
      titulo={<>Buscar leads</>}
      subtitulo={<>Pela base da Receita Federal: escolha o ramo (CNAE) e a cidade, e veja quem tem celular.</>}
    >
      <AbasBusca atual="cnae" />
      <BuscaCnae />
    </Casca>
  );
}
