/**
 * Achar no Google Maps a empresa de um lead da Receita SEM a API do Google
 * (pedido do Lucas, 15/12/2026: "sem usar a API que temos da google pra não
 * gastar").
 *
 * Como funciona: o servidor roda no PC do Lucas, então abre o Chrome
 * instalado nele, escondido (sem janela), num perfil só dele
 * (C:\vertion-maps-chrome, sem conta do Google), pesquisa o nome e o
 * endereço da Receita no Maps e lê a ficha como uma pessoa leria. Não gasta
 * a cota da busca. Medido em 15/12: ~2,5 s por pesquisa, sem bloqueio.
 *
 * Os cuidados:
 * - Uma pesquisa por vez, com pausa entre elas, e só quando o Lucas clica.
 *   Isso não é varredura: é a mesma consulta que ele faria na mão.
 * - O Google abre sozinho a ficha de OUTRO comércio quando acha que é ela
 *   (medido: "Richter Reichel Advocacia" abriu "Rieger Advocacia"). Por isso
 *   nada entra no lead sem passar pela conferência de lib/maps-do-cnpj, e
 *   quem junta é sempre o Lucas, no botão.
 * - Se o Google pedir verificação ("tráfego incomum"), para e avisa. Não
 *   tenta contornar.
 * - Só funciona no servidor do PC. Na Vercel não há Chrome.
 */

import type { Browser, Page } from 'puppeteer-core';
import { editarLead, type Lead } from './db';
import { db } from './sql';
import { registrarEvento } from './eventos';
import type { ComercioGoogle } from './google-places';
import { conferir, nomeDaEmpresa, palavras, perguntaDe, type Receita } from './maps-do-cnpj';

const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PERFIL = process.env.MAPS_PERFIL || 'C:/vertion-maps-chrome';
/** o Chrome fecha sozinho depois de um tempo parado, para não ocupar memória */
const FECHA_PARADO_MS = 3 * 60_000;
/** pausa mínima entre duas páginas do Maps */
const PAUSA_MS = 1500;
/** quantas fichas da lista abre por pesquisa */
const FICHAS_POR_LISTA = 3;

export class ErroMaps extends Error {}

export interface Candidato {
  comercio: ComercioGoogle;
  /** o que bateu com a Receita, ou null quando não confere */
  por: string | null;
}

export interface ResultadoMaps {
  pergunta: string;
  /** o primeiro que conferiu, se algum conferiu */
  achado: Candidato | null;
  /** todas as fichas lidas, a que conferiu primeiro */
  candidatos: Candidato[];
}

interface Estado {
  browser: Browser | null;
  abrindo: Promise<Browser> | null;
  timer: ReturnType<typeof setTimeout> | null;
  fila: Promise<unknown>;
  ultima: number;
}
const g = globalThis as unknown as { __mapsNavegador?: Estado };
const estado: Estado = (g.__mapsNavegador ??= { browser: null, abrindo: null, timer: null, fila: Promise.resolve(), ultima: 0 });

const esperar = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

async function navegador(): Promise<Browser> {
  if (estado.browser?.connected) return estado.browser;
  if (!estado.abrindo) {
    estado.abrindo = (async () => {
      const { default: puppeteer } = await import('puppeteer-core');
      const b = await puppeteer.launch({
        executablePath: CHROME,
        headless: true,
        userDataDir: PERFIL,
        args: ['--lang=pt-BR', '--window-size=1280,900', '--no-first-run', '--no-default-browser-check'],
      });
      b.on('disconnected', () => {
        if (estado.browser === b) estado.browser = null;
      });
      estado.browser = b;
      return b;
    })().finally(() => {
      estado.abrindo = null;
    });
  }
  return estado.abrindo;
}

function agendarFechar() {
  if (estado.timer) clearTimeout(estado.timer);
  estado.timer = setTimeout(() => {
    const b = estado.browser;
    estado.browser = null;
    b?.close().catch(() => {});
  }, FECHA_PARADO_MS);
}

/** abre uma página do Maps respeitando a pausa entre páginas */
async function abrir(page: Page, url: string) {
  const falta = estado.ultima + PAUSA_MS - Date.now();
  if (falta > 0) await esperar(falta);
  estado.ultima = Date.now();
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await page
    .waitForFunction(
      () =>
        document.querySelector('div[role="feed"]') ||
        document.querySelector('button[data-item-id="address"]') ||
        document.querySelector('h1') ||
        location.pathname.startsWith('/sorry') ||
        /tráfego incomum|unusual traffic/i.test(document.body?.innerText || ''),
      { timeout: 20_000 },
    )
    .catch(() => null);
  // a ficha termina de montar depois do h1
  await esperar(1200);
  const bloqueio = await page.evaluate(
    () => location.pathname.startsWith('/sorry') || location.host.startsWith('consent.') || /tráfego incomum|unusual traffic/i.test(document.body?.innerText || ''),
  );
  if (bloqueio) {
    throw new ErroMaps('O Google pediu uma verificação e a pesquisa parou. Espere algumas horas antes de tentar de novo.');
  }
}

interface FichaCrua {
  nome: string | null;
  notaTxt: string | null;
  avaliacoesTxt: string | null;
  endereco: string | null;
  telefone: string | null;
  site: string | null;
  tipo: string | null;
  horario: string | null;
  url: string;
}

/** roda dentro da página do Maps e devolve o que a ficha mostra */
const LER_FICHA = `(() => {
  if (!document.querySelector('button[data-item-id="address"], a[data-item-id="authority"], button[data-item-id^="phone"]')) return null;
  function txt(s) { var e = document.querySelector(s); return (e && e.textContent && e.textContent.trim()) || null; }
  function attr(s, a) { var e = document.querySelector(s); return (e && e.getAttribute(a)) || null; }
  var bloco = document.querySelector('div.F7nice');
  var rotulos = bloco ? Array.from(bloco.querySelectorAll('[aria-label]')).map(function (e) { return e.getAttribute('aria-label') || ''; }) : [];
  var avaliacoes = rotulos.find(function (r) { return /\\d\\s*(avalia|coment)/i.test(r); }) || (bloco && bloco.textContent) || null;
  var estrela = bloco && bloco.querySelector('span[aria-hidden="true"]');
  return {
    nome: txt('h1'),
    notaTxt: (estrela && estrela.textContent && estrela.textContent.trim()) || (bloco && bloco.textContent) || null,
    avaliacoesTxt: avaliacoes,
    endereco: attr('button[data-item-id="address"]', 'aria-label'),
    telefone: attr('button[data-item-id^="phone"]', 'aria-label'),
    site: attr('a[data-item-id="authority"]', 'href'),
    tipo: txt('button[jsaction*="category"]'),
    horario: attr('div[aria-label*="Horário"], div[aria-label*="horário"]', 'aria-label'),
    url: location.href
  };
})()`;

/** lê a ficha aberta na página (rótulos em pt-BR) */
async function lerFicha(page: Page): Promise<ComercioGoogle | null> {
  // ficha aberta direto pela pesquisa: o endereço dela (com o código do lugar) chega um pouco depois
  await page.waitForFunction(() => location.pathname.includes('/maps/place/'), { timeout: 4000 }).catch(() => null);
  // vai como texto: o compilador acrescenta ajudantes (__name) que não existem dentro da página do Maps
  const f = (await page.evaluate(LER_FICHA)) as FichaCrua | null;
  if (!f || !f.nome) return null;
  const tira = (s: string | null, prefixo: RegExp) => (s ? s.replace(prefixo, '').trim() || null : null);
  const nota = f.notaTxt?.match(/\b([0-5],\d)\b/)?.[1];
  // "119 avaliações", "(119)", "2.327 comentários"
  const avs = f.avaliacoesTxt?.match(/([\d.]+)\s*(?:avalia|coment)/i)?.[1] || f.avaliacoesTxt?.match(/\(([\d.]+)\)/)?.[1];
  const coord = f.url.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) || f.url.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
  const placeId = f.url.match(/!19s(ChIJ[\w-]+)/)?.[1] || f.url.match(/!1s(0x[0-9a-f]+:0x[0-9a-f]+)/)?.[1] || null;
  // o link da ficha leva o place_id quando o Google o põe na URL; senão, a pesquisa pelo nome e endereço
  const mapsUrl = placeId?.startsWith('ChIJ')
    ? `https://www.google.com/maps/place/?q=place_id:${placeId}`
    : f.url.split('?')[0].includes('/maps/place/')
      ? f.url.split('?')[0]
      : f.url;
  const site = f.site && /^https?:\/\//i.test(f.site) ? f.site.replace(/[?&]utm_[^&]+/g, '').replace(/\?$/, '') : null;
  return {
    id: placeId || f.url,
    nome: f.nome,
    endereco: tira(f.endereco, /^Endereço:\s*/i),
    telefone: tira(f.telefone, /^Telefone:\s*/i),
    site,
    nota: nota ? Number(nota.replace(',', '.')) : null,
    // o Google às vezes mostra a nota sem o número de avaliações: fica sem número, não zero
    avaliacoes: avs ? Number(avs.replace(/\./g, '')) : null,
    mapsUrl,
    lat: coord ? Number(coord[1]) : null,
    lng: coord ? Number(coord[2]) : null,
    tipo: f.tipo,
    fotos: 0,
    horario: f.horario ? f.horario.replace(/\.\s*Ocultar.*$/i, '').slice(0, 200) : null,
  };
}

/** os links das primeiras fichas de uma lista de resultados */
async function linksDaLista(page: Page): Promise<string[]> {
  return page.evaluate(
    (n) => [...document.querySelectorAll('div[role="feed"] a[href*="/maps/place/"]')].slice(0, n).map((a) => (a as HTMLAnchorElement).href),
    FICHAS_POR_LISTA,
  );
}

/** pesquisa uma pergunta e devolve as fichas lidas, parando na que conferir */
async function pesquisar(page: Page, pergunta: string, r: Receita, telefone: string | null, vistos: Set<string>): Promise<Candidato[]> {
  const lidos: Candidato[] = [];
  const anotar = (c: ComercioGoogle | null) => {
    if (!c || vistos.has(c.id)) return null;
    vistos.add(c.id);
    const cand = { comercio: c, por: conferir(r, telefone, c) };
    lidos.push(cand);
    return cand;
  };

  await abrir(page, 'https://www.google.com/maps/search/' + encodeURIComponent(pergunta) + '?hl=pt-BR');
  const temLista = await page.evaluate(() => Boolean(document.querySelector('div[role="feed"]')));
  if (!temLista) {
    // o Google abriu uma ficha direto (nem sempre a certa)
    anotar(await lerFicha(page));
    return lidos;
  }
  for (const link of await linksDaLista(page)) {
    await abrir(page, link.includes('hl=') ? link : link + (link.includes('?') ? '&' : '?') + 'hl=pt-BR');
    if (anotar(await lerFicha(page))?.por) break;
  }
  return lidos;
}

/** a segunda pergunta: só o nome próprio da empresa e a cidade, sem "sociedade individual de advocacia" e rua */
function perguntaCurta(r: Receita): string | null {
  const nome = palavras(nomeDaEmpresa(r)).join(' ');
  if (!nome) return null;
  return [nome, [r.municipio, r.uf].filter(Boolean).join(' ')].filter(Boolean).join(', ');
}

async function procurar(r: Receita, telefone: string | null): Promise<ResultadoMaps> {
  const b = await navegador();
  const page = await b.newPage();
  try {
    await page.setViewport({ width: 1280, height: 900 });
    await page.setExtraHTTPHeaders({ 'Accept-Language': 'pt-BR,pt;q=0.9' });
    const vistos = new Set<string>();
    const pergunta = perguntaDe(r);
    const candidatos = await pesquisar(page, pergunta, r, telefone, vistos);
    const curta = perguntaCurta(r);
    if (!candidatos.some((c) => c.por) && curta && curta.toLowerCase() !== pergunta.toLowerCase()) {
      candidatos.push(...(await pesquisar(page, curta, r, telefone, vistos)));
    }
    candidatos.sort((a, b2) => Number(Boolean(b2.por)) - Number(Boolean(a.por)));
    return { pergunta, achado: candidatos.find((c) => c.por) || null, candidatos: candidatos.slice(0, 4) };
  } finally {
    await page.close().catch(() => {});
    agendarFechar();
  }
}

/** pesquisa no Maps pelo Chrome do PC. Uma de cada vez: a segunda espera a primeira terminar. */
export function acharNoMapsPeloNavegador(r: Receita, telefone: string | null): Promise<ResultadoMaps> {
  const vez = estado.fila.then(() => procurar(r, telefone));
  estado.fila = vez.catch(() => null);
  return vez.catch((e) => {
    if (e instanceof ErroMaps) throw e;
    const msg = String((e as Error)?.message || e);
    if (/Browser was not found|ENOENT|executable/i.test(msg)) throw new ErroMaps('Não achei o Google Chrome neste computador.');
    if (/timeout/i.test(msg)) throw new ErroMaps('O Google Maps demorou demais para responder. Tente de novo.');
    console.error('[maps-navegador]', e);
    throw new ErroMaps('A pesquisa no Google Maps falhou. Tente de novo.');
  });
}

/**
 * O Lucas confirmou que a ficha do Google é a empresa: os dados entram no
 * lead. Telefone só é trocado quando foi ele que bateu (o do Google vem com
 * o 9º dígito que a Receita corta) ou quando o lead não tinha nenhum; site,
 * só se o lead não tinha. Fica no histórico o que entrou.
 */
export async function juntarDoMaps(conta: string, lead: Lead, receita: Receita, c: ComercioGoogle, quem: string | null): Promise<{ trocouTelefone: boolean; poSite: boolean } | null> {
  const por = conferir(receita, lead.phone, c);
  // o celular do Google é o completo (a Receita corta o 9º dígito); só troca quando foi o telefone que bateu
  const trocaFone = Boolean(c.telefone) && (por === 'mesmo telefone' || !lead.phone);
  const poeSite = Boolean(c.site) && !lead.website;

  const depois = await editarLead(
    conta,
    lead.id,
    {
      name: lead.name,
      category: lead.category || c.tipo || '',
      phone: (trocaFone ? c.telefone : lead.phone) || '',
      whatsapp: trocaFone ? '' : lead.whatsappFonte === 'link' ? lead.whatsapp || '' : '',
      email: lead.email || '',
      city: lead.city || '',
      address: lead.address || c.endereco || '',
      website: (poeSite ? c.site : lead.website) || '',
      instagram: lead.instagram || '',
      mapsUrl: c.mapsUrl || lead.mapsUrl || '',
      tipo: lead.tipo,
      interesse: lead.interesse,
      ideia: lead.ideia || '',
    },
    quem,
  );
  if (!depois) return null;
  await db()`
    update leads set
      rating = coalesce(${c.nota}, rating), reviews = coalesce(${c.avaliacoes}, reviews),
      lat = coalesce(${c.lat}, lat), lng = coalesce(${c.lng}, lng), hours = coalesce(${c.horario}, hours),
      updated_at = now()
    where conta_id = ${conta} and id = ${lead.id}
  `;
  const partes = [
    c.nota !== null ? `nota ${String(c.nota).replace('.', ',')}${c.avaliacoes ? ` com ${c.avaliacoes} avaliações` : ''}` : null,
    trocaFone ? `telefone ${c.telefone}` : c.telefone && c.telefone !== lead.phone ? `telefone no Google ${c.telefone} (mantido o da Receita)` : null,
    poeSite ? `site ${c.site}` : null,
  ].filter(Boolean);
  await registrarEvento(
    conta,
    lead.id,
    'nota',
    `Achado no Google Maps como "${c.nome}" (${por || 'confirmado à mão'})${partes.length ? `: ${partes.join(', ')}` : ''}.`,
    quem,
  );
  return { trocouTelefone: trocaFone, poSite: poeSite };
}
