import Link from 'next/link';
import { Building2, MapPin } from 'lucide-react';

/** as duas formas de achar lead: pelo Google Maps ou pela base da Receita (CNAE) */
export default function AbasBusca({ atual }: { atual: 'google' | 'cnae' }) {
  const base = 'inline-flex min-h-[44px] items-center gap-2 rounded-full px-5 text-[13.5px] font-bold transition-colors';
  const ligada = 'bg-tinta text-white';
  const desligada = 'bg-white text-tinta ring-1 ring-inset ring-zinc-200 hover:bg-zinc-100';
  return (
    <nav aria-label="Jeito de buscar" className="mb-6 flex flex-wrap gap-2">
      <Link href="/buscar" aria-current={atual === 'google' ? 'page' : undefined} className={`${base} ${atual === 'google' ? ligada : desligada}`}>
        <MapPin aria-hidden className="h-4 w-4" /> Google Maps
      </Link>
      <Link href="/buscar/cnae" aria-current={atual === 'cnae' ? 'page' : undefined} className={`${base} ${atual === 'cnae' ? ligada : desligada}`}>
        <Building2 aria-hidden className="h-4 w-4" /> Receita Federal (CNAE)
      </Link>
    </nav>
  );
}
