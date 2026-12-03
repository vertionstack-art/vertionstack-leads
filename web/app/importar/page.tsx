import { redirect } from 'next/navigation';
import { sessaoAtual } from '@/lib/conta';
import Importar from './importar';
import ImportarCnpjs from './cnpjs';
import Casca from '@/app/casca';
import { podeUsarConversa } from '@/lib/conversa-contexto';
import { Upload } from 'lucide-react';

export const dynamic = 'force-dynamic';

export default async function PaginaImportar() {
  const sessao = await sessaoAtual();
  if (!sessao) redirect('/login');

  return (
    <Casca
      tela="importar"
      conversas={podeUsarConversa(sessao.email)}
      cor="ceu"
      icone={<Upload aria-hidden className="h-6 w-6" strokeWidth={2} />}
      titulo={<>Importar leads</>}
      subtitulo={<>Traga a sua própria lista: CNPJs ou uma planilha de comércios.</>}
    >
        <ImportarCnpjs />
        <Importar />
    </Casca>
  );
}
