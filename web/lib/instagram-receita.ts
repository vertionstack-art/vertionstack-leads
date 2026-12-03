/**
 * Botão "Procurar Instagram" da busca por CNAE (02/12/2026).
 *
 * A Receita não tem Instagram. Para cada empresa a ferramenta tenta, nesta
 * ordem:
 *   1. o site da empresa, quando o e-mail tem domínio próprio
 *      (@empresa.com.br): quase todo site põe o Instagram no rodapé;
 *   2. o perfil do WhatsApp Business do celular: quem usa o Business às
 *      vezes põe o Instagram no campo de site ou na descrição. De quebra,
 *      diz se o número é WhatsApp Business (sinal de negócio de verdade).
 *
 * Não achar não descarta o lead: o Instagram é um extra. O resultado fica
 * guardado (tabela cnae_instagram) para não procurar duas vezes, e o perfil
 * do WhatsApp entra na mesma cota diária da conferência (pergunta em massa
 * chama atenção do WhatsApp).
 */

import type { EmpresaCnae } from './cnae-base';
import { evolutionLigada, perfilComercial, type PerfilComercial } from './evolution';
import { redesNoTexto } from './redes';
import { lerPagina } from './verificar-site';
import { db } from './sql';

export const PERFIS_POR_DIA = 300;

export interface InstagramAchado {
  instagram: string | null;
  fonte: 'site' | 'whatsapp' | null;
  business: boolean | null;
  categoria: string | null;
}

export async function lerInstagrams(cnpjs: string[]): Promise<Map<string, InstagramAchado>> {
  const lista = [...new Set(cnpjs)].filter((c) => /^\d{14}$/.test(c));
  if (!lista.length) return new Map();
  const r = await db()`select cnpj, instagram, fonte, business, perfil from cnae_instagram where cnpj = any(${lista})`;
  return new Map(
    r.map((x) => [
      x.cnpj as string,
      {
        instagram: (x.instagram as string) || null,
        fonte: (x.fonte as InstagramAchado['fonte']) || null,
        business: x.business === null ? null : Boolean(x.business),
        categoria: ((x.perfil as { categoria?: string } | null)?.categoria as string) || null,
      },
    ]),
  );
}

/** "instagram.com/Fulano/" → "https://instagram.com/fulano" (o formato do campo instagram do lead) */
function normalizar(url: string): string | null {
  const m = url.match(/instagram\.com\/([A-Za-z0-9_.]{2,30})/i);
  if (!m || /^(p|reel|reels|explore|accounts|stories|direct|tv|sharer)$/i.test(m[1])) return null;
  return 'https://instagram.com/' + m[1].toLowerCase().replace(/\.$/, '');
}

/** Instagram no perfil do WhatsApp Business: no campo de site ou escrito na descrição ("insta: @fulano") */
function instagramDoPerfil(p: PerfilComercial): string | null {
  for (const s of p.sites) {
    const n = normalizar(s);
    if (n) return n;
  }
  const d = p.descricao || '';
  const link = d.match(/instagram\.com\/[A-Za-z0-9_.]{2,30}/i);
  if (link) return normalizar(link[0]);
  // "@fulano" só vale com a palavra insta/ig por perto, senão pode ser outra rede
  const arroba = d.match(/(?:insta(?:gram)?|\big\b)\s*[:\-–]?\s*@([A-Za-z0-9_.]{2,30})/i);
  return arroba ? 'https://instagram.com/' + arroba[1].toLowerCase().replace(/\.$/, '') : null;
}

async function perfisHoje(): Promise<number> {
  const [r] = await db()`select count(*)::int as n from cnae_instagram where business is not null and procurado_em > now() - interval '24 hours'`;
  return Number(r?.n || 0);
}

/**
 * Procura o Instagram das empresas que ainda não foram procuradas. Devolve o
 * que se sabe de todas (as já guardadas também) e quantas ficaram para
 * depois pela cota do dia.
 */
export async function procurarInstagrams(empresas: EmpresaCnae[], whatsappConfirmado: Map<string, boolean>): Promise<{ achados: Map<string, InstagramAchado>; faltaram: number }> {
  const achados = await lerInstagrams(empresas.map((e) => e.cnpj));
  let restam = Math.max(0, PERFIS_POR_DIA - (await perfisHoje()));
  let faltaram = 0;
  const zapLigado = evolutionLigada();

  for (const e of empresas) {
    if (achados.has(e.cnpj)) continue;
    let instagram: string | null = null;
    let fonte: InstagramAchado['fonte'] = null;
    let business: boolean | null = null;
    let perfil: PerfilComercial | null = null;

    // 1. o site (pelo domínio do e-mail)
    if (e.site === 'com' && e.dominio) {
      const p = await lerPagina('https://' + e.dominio, 6000).catch(() => null);
      const ig = p?.html ? redesNoTexto(p.html).instagram : undefined;
      if (ig) {
        instagram = normalizar(ig);
        fonte = instagram ? 'site' : null;
      }
    }

    // 2. o perfil do WhatsApp Business (pula número já conferido sem WhatsApp)
    if (e.whatsapp && whatsappConfirmado.get(e.whatsapp) !== false && zapLigado) {
      if (restam <= 0) {
        if (!instagram) {
          faltaram++;
          continue; // fica para amanhã: não grava, para procurar de novo
        }
      } else {
        try {
          perfil = await perfilComercial(e.whatsapp);
          restam--;
          business = perfil.business;
          if (!instagram && perfil.business) {
            instagram = instagramDoPerfil(perfil);
            if (instagram) fonte = 'whatsapp';
          }
        } catch (err) {
          console.error('[instagram-receita] perfil', String(err).slice(0, 200));
        }
        await new Promise((ok) => setTimeout(ok, 400 + Math.random() * 600));
      }
    }

    const perfilGuardado = perfil?.business
      ? { categoria: perfil.categoria, descricao: perfil.descricao?.slice(0, 500) || null, email: perfil.email, sites: perfil.sites.slice(0, 5), endereco: perfil.endereco }
      : null;
    await db()`
      insert into cnae_instagram (cnpj, instagram, fonte, business, perfil)
      values (${e.cnpj}, ${instagram}, ${fonte}, ${business}, ${perfilGuardado ? JSON.stringify(perfilGuardado) : null}::jsonb)
      on conflict (cnpj) do update set instagram = excluded.instagram, fonte = excluded.fonte,
        business = excluded.business, perfil = excluded.perfil, procurado_em = now()`;
    achados.set(e.cnpj, { instagram, fonte, business, categoria: perfilGuardado?.categoria || null });
  }
  return { achados, faltaram };
}
