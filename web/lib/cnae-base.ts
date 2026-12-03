/**
 * Busca de empresas por CNAE na base aberta da Receita Federal (02/12/2026).
 *
 * A base mora no PC, num arquivo DuckDB (C:\cnpj-leads\data\cnpj.duckdb),
 * montado pelo ingerir.py (baixa os arquivos da Receita, uma vez por mês) e
 * pelo preparar_busca.py (monta a tabela `busca`, só com empresas ATIVAS que
 * têm telefone ou e-mail, já com sócios, Simples/MEI e quantas empresas
 * dividem o mesmo telefone). É a mesma fonte que sites como o Lista CNAE
 * revendem: aqui a consulta não custa nada.
 *
 * O arquivo é aberto só para leitura. Enquanto o ingerir/preparar estiver
 * escrevendo nele, o DuckDB não deixa abrir: a tela avisa "base em
 * atualização". A conexão fecha sozinha depois de 2 minutos parada, para a
 * atualização do mês conseguir trocar o arquivo.
 */

import type { DuckDBConnection, DuckDBInstance } from '@duckdb/node-api';
import { numeroWhatsapp } from './telefone';

// o banco ENXUTO (~3 GB, só o que a tela usa); o completo de 27 GB só existe durante a atualização
const CAMINHO = process.env.CNPJ_DB || 'C:/cnpj-leads/data/busca.duckdb';

let aberta: { instancia: DuckDBInstance; conexao: DuckDBConnection } | null = null;
let abrindo: Promise<{ instancia: DuckDBInstance; conexao: DuckDBConnection }> | null = null;
let fechar: ReturnType<typeof setTimeout> | null = null;

export class BaseIndisponivel extends Error {}

async function conexao(): Promise<DuckDBConnection> {
  if (fechar) clearTimeout(fechar);
  fechar = setTimeout(() => {
    const a = aberta;
    aberta = null;
    try {
      a?.conexao.closeSync();
      a?.instancia.closeSync();
    } catch {
      // já estava fechada
    }
  }, 120_000);
  if (aberta) return aberta.conexao;
  if (!abrindo) {
    abrindo = (async () => {
      const { DuckDBInstance } = await import('@duckdb/node-api');
      try {
        const instancia = await DuckDBInstance.create(CAMINHO, { access_mode: 'READ_ONLY', threads: '4' });
        const c = await instancia.connect();
        // a tabela da busca precisa existir (o preparar_busca.py já rodou)
        await c.runAndReadAll('select 1 from busca limit 1');
        aberta = { instancia, conexao: c };
        return aberta;
      } catch (e) {
        const msg = String((e as Error)?.message || e);
        console.error('[cnae-base]', msg.slice(0, 300));
        if (/lock|being used|another process|sendo usado|already open|Cannot open file/i.test(msg)) throw new BaseIndisponivel('A base da Receita está sendo atualizada agora. Tente de novo daqui a pouco.');
        if (/busca/i.test(msg)) throw new BaseIndisponivel('A base da Receita ainda está sendo montada. Assim que terminar, a busca funciona.');
        throw new BaseIndisponivel('A base da Receita não foi encontrada neste PC.');
      } finally {
        abrindo = null;
      }
    })();
  }
  return (await abrindo).conexao;
}

type Valor = string | number | boolean | null;

async function consultar<T>(sql: string, params: Valor[] = []): Promise<T[]> {
  const c = await conexao();
  const r = await c.runAndReadAll(sql, params as never);
  return r.getRowObjectsJson() as unknown as T[];
}

// ------------------------------------------------------------- CNAE e cidade

export interface Cnae {
  codigo: string;
  descricao: string;
  total: number;
  comCelular: number;
  /** as atividades da lista do IBGE que bateram com o que foi digitado ("Policlínica", "Clínica de psiquiatria") */
  exemplos: string[];
}

/**
 * "clinica", "pet shop", "8711501" ou "8711-5/01" → os CNAEs que combinam.
 *
 * Procura na descrição oficial e nas ~17 mil atividades que o IBGE lista
 * para cada CNAE (tabela cnae_termos, montada pelo enxugar.py): "clínica"
 * não aparece na descrição de clínica médica ("Atividade médica
 * ambulatorial..."), mas aparece nas atividades dela. Cada palavra digitada
 * precisa aparecer. Primeiro o que bate na descrição, depois o que começa
 * com o termo, e entre iguais o ramo com mais empresas. Atividade que só cita
 * a palavra de passagem ("construção de clínicas", "máquinas para
 * laboratório de análises clínicas") vai para o fim.
 */
export async function procurarCnae(termo: string): Promise<Cnae[]> {
  const t = termo.trim();
  if (!t) return [];
  const digitos = t.replace(/[\s./-]/g, '');
  if (/^\d{2,7}$/.test(digitos)) {
    const l = await consultar<{ codigo: string; descricao: string; total: string | null; com_celular: string | null }>(
      `select c.codigo, c.descricao, t.total, t.com_celular from cnaes c left join cnae_total t on t.cnae = c.codigo
        where c.codigo like $1 order by t.total desc nulls last, c.codigo limit 40`,
      [digitos + '%'],
    );
    return l.map((x) => ({ codigo: x.codigo, descricao: x.descricao, total: Number(x.total || 0), comCelular: Number(x.com_celular || 0), exemplos: [] }));
  }
  const palavras = t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((p) => p.length >= 2)
    .slice(0, 5);
  if (!palavras.length) return [];
  // "clinicas" acha "clinica": corta o plural simples
  const singular = (p: string) => p.replace(/(oes|aes)$/, 'ao').replace(/ais$/, 'al').replace(/eis$/, 'el').replace(/([a-z]{4,})s$/, '$1');
  const raiz = palavras.map(singular);
  const params: string[] = raiz.map((p) => '%' + p + '%');
  // o texto do banco passa pela mesma troca de plural ("saloes de beleza" -> "salao de beleza")
  const norm = (col: string) => `regexp_replace(regexp_replace(${col}, '(oes|aes)\\b', 'ao', 'g'), 'ais\\b', 'al', 'g')`;
  const todas = (col: string) => raiz.map((_, i) => `${norm(col)} like $${i + 1}`).join(' and ');
  params.push(raiz[0] + '%');
  const comeca = '$' + params.length;
  const l = await consultar<{ codigo: string; descricao: string; total: string | null; com_celular: string | null; exemplos: string[] | null; nota: number }>(
    `with achados as (
        select codigo, null as termo, 3 as nota from cnaes where ${todas('strip_accents(lower(descricao))')}
        union all
        select codigo, termo,
               case when ${norm('busca')} like ${comeca} then 2 else 1 end
               - case when regexp_matches(busca, 'constru|reforma|fabrica|maquina|aparelho|atacad|intermedia|equipamento|instala') then 2 else 0 end
               -- indústria (05-33), construção (41-43) e atacado (46) só citam o ramo como cliente
               - case when left(codigo, 2) between '05' and '33' or left(codigo, 2) in ('41', '42', '43', '46') then 2 else 0 end
          from cnae_termos where ${todas('busca')}
      ), por_cnae as (
        select codigo, max(nota) as nota,
               list(distinct termo) filter (where termo is not null) as exemplos
          from achados group by codigo
      )
      select c.codigo, c.descricao, t.total, t.com_celular, p.exemplos, p.nota
        from por_cnae p join cnaes c on c.codigo = p.codigo
        left join cnae_total t on t.cnae = c.codigo
       order by coalesce(t.total, 0) > 0 desc, p.nota desc, t.total desc nulls last, c.codigo
       limit 40`,
    params,
  );
  return l.map((x) => ({
    codigo: x.codigo,
    descricao: x.descricao,
    total: Number(x.total || 0),
    comCelular: Number(x.com_celular || 0),
    exemplos: (x.exemplos || []).sort((a, b) => a.length - b.length).slice(0, 3),
  }));
}

export async function cidadesDaUf(uf: string): Promise<{ codigo: string; nome: string; total: number }[]> {
  if (!/^[A-Z]{2}$/.test(uf)) return [];
  const l = await consultar<{ codigo: string; nome: string; total: string }>('select codigo, nome, total from cidades where uf = $1 order by nome', [uf]);
  return l.map((x) => ({ codigo: x.codigo, nome: x.nome, total: Number(x.total) }));
}

export async function infoDaBase(): Promise<{ mes: string | null; preparadoEm: string | null }> {
  try {
    const l = await consultar<{ chave: string; valor: string }>('select chave, valor from info');
    const m = Object.fromEntries(l.map((x) => [x.chave, x.valor]));
    return { mes: m.mes_base || null, preparadoEm: m.preparado_em || null };
  } catch (e) {
    if (e instanceof BaseIndisponivel) throw e;
    return { mes: null, preparadoEm: null };
  }
}

// ------------------------------------------------------------- empresas

export interface FiltrosCnae {
  cnaes: string[];
  /** procura também nos CNAEs secundários (bem mais lento e mais amplo) */
  secundarios?: boolean;
  uf?: string | null;
  cidades?: string[];
  /** 'celular' = só quem tem celular; 'telefone' = qualquer telefone; null = tanto faz (pode ser só e-mail) */
  contato?: 'celular' | 'telefone' | null;
  comEmail?: boolean;
  soMatriz?: boolean;
  /** tira o telefone que aparece em mais de N empresas (quase sempre é o contador) */
  semContador?: boolean;
  mei?: 'sim' | 'nao' | null;
  porte?: string[];
  /** aberta nos últimos N meses */
  abertaMeses?: number | null;
  /** aberta há pelo menos N anos (empresa com lastro) */
  minAnos?: number | null;
  termo?: string | null;
  /** 'empresas' = só empresário, LTDA, S/A fechada etc. (padrão); 'entidades' = associações, igrejas, condomínios; 'todas' */
  tipo?: 'empresas' | 'entidades' | 'todas';
  /** pelo e-mail: 'sem' = e-mail grátis/do contador ou nenhum (provável sem site); 'com' = domínio próprio */
  site?: 'sem' | 'com' | null;
  /** CNPJs (14 dígitos) que não podem vir: os que já são lead da conta */
  esconder?: string[];
  ordem?: 'relevancia' | 'novas' | 'capital';
  /** só quem tem nome fantasia: MEI sem fantasia vem com o nome da pessoa ("70.143.022 Fulano de Tal") */
  comFantasia?: boolean;
  pagina?: number;
  porPagina?: number;
}

export interface EmpresaCnae {
  cnpj: string;
  matriz: boolean;
  nome: string;
  razao: string | null;
  fantasia: string | null;
  inicio: string | null;
  cnae: string;
  cnaeDescricao: string | null;
  endereco: string | null;
  bairro: string | null;
  cep: string | null;
  cidade: string | null;
  uf: string | null;
  telefone1: string | null;
  tipo1: 'celular' | 'fixo' | null;
  freq1: number;
  telefone2: string | null;
  tipo2: 'celular' | 'fixo' | null;
  freq2: number;
  /** o número que vira WhatsApp (55 + DDD + 9 + número), quando há celular */
  whatsapp: string | null;
  email: string | null;
  capital: number | null;
  porte: string | null;
  natureza: string | null;
  simples: boolean;
  mei: boolean;
  socios: string[];
  /** pelo e-mail: 'sem' (gmail, hotmail, contador ou nenhum: provável sem site) ou 'com' (domínio próprio) */
  site: 'sem' | 'com';
  /** o domínio do e-mail quando é próprio ("clinicax.com.br"): provável endereço do site */
  dominio: string | null;
  /** 0 a 100: quanto maior, mais provável falar direto com o dono */
  relevancia: number;
  /** explica a nota em português ("celular só desta empresa", "fixo de 37 empresas: contador") */
  obs: string;
}

export const PORTE: Record<string, string> = { '00': 'Não informado', '01': 'Microempresa', '03': 'Pequeno porte', '05': 'Demais' };

/** "021" + "5600915" → "(21) 5600-915"; DDD com zero na frente vem assim da Receita */
function fone(ddd: string | null, num: string | null): string | null {
  const d = String(ddd || '').replace(/\D/g, '').replace(/^0+/, '').slice(-2);
  const n = String(num || '').replace(/\D/g, '');
  if (d.length !== 2 || n.length < 8 || n.length > 9) return null;
  return n.length === 9 ? `(${d}) ${n.slice(0, 5)}-${n.slice(5)}` : `(${d}) ${n.slice(0, 4)}-${n.slice(4)}`;
}

function tipo(n: string | null): 'celular' | 'fixo' | null {
  const d = String(n || '').replace(/\D/g, '');
  if (d.length === 9) return d[0] === '9' ? 'celular' : null;
  if (d.length === 8) return /[6-9]/.test(d[0]) ? 'celular' : /[2-5]/.test(d[0]) ? 'fixo' : null;
  return null;
}

/*
 * Natureza jurídica de quem é empresa de verdade (o que compra site). O
 * resto da base é associação, igreja, condomínio, diretório de partido,
 * órgão público, fundo de investimento, produtor rural... (base 2026-11:
 * 450 mil associações, 237 mil condomínios, 143 mil igrejas).
 */
const EMPRESA = `(natureza like 'Empresário%' or natureza like 'Sociedade Empresária%' or natureza like 'Sociedade Simples%'
  or natureza like 'Sociedade Unipessoal%' or natureza = 'Sociedade Anônima Fechada' or natureza like 'Empresa Simples%'
  or natureza like 'Empresa Individual%')`;
const ENTIDADE = `(natureza like 'Associação%' or natureza = 'Organização Religiosa' or natureza like 'Condomínio%'
  or natureza like 'Fundação Privada%' or natureza = 'Cooperativa' or natureza like 'Organização Social%' or natureza = 'Entidade Sindical')`;

/*
 * Pelo e-mail dá para adivinhar se tem site: gmail/hotmail & cia (18 milhões
 * só os dois) quase nunca têm; domínio próprio (@empresa.com.br) quase
 * sempre. E-mail de contabilidade (Contabilizei, MaisMEI...) é do contador.
 */
const DOMINIO = `lower(regexp_extract(email, '@([^@]+)$', 1))`;
const EMAIL_GRATIS = `regexp_matches(${DOMINIO}, '^(g?mai?l|gmai|gamil|gmal|gmial|gnail|hotmai?l|hotmal|hitmail|hotmial|hotamil|hormail|yaho|yahoo|outlok|outlook|live|msn|icloud|me|terra|uol|bol|ig|globo|oi|brturbo|zipmail|r7|aol|protonmail)\\.')`;
const EMAIL_CONTADOR = `regexp_matches(${DOMINIO}, 'contab|contador|maismei|escritorio|assessoria|fiscal')`;
/*
 * Domínio próprio só conta como SITE DA EMPRESA quando tem uma palavra do nome
 * dela (4+ letras, tirando "ltda", "comercio"...). Teste de 02/12: a barbearia
 * "Berber Dukkani" usa e-mail @docarmotavares.com.br, que é de um escritório
 * de advocacia, e o Instagram achado no site era o do escritório.
 */
const PALAVRAS_DO_NOME = `list_filter(string_split(regexp_replace(lower(strip_accents(coalesce(fantasia, '') || ' ' || coalesce(razao, ''))), '[^a-z0-9]+', ' ', 'g'), ' '),
  lambda w: length(w) >= 4 and w not in ('ltda', 'eireli', 'comercio', 'servicos', 'servico', 'empresa', 'brasil', 'brasileira', 'industria', 'sociedade', 'limitada', 'individual', 'microempresa', 'unipessoal'))`;
const DOMINIO_DA_EMPRESA = `(len(list_filter(${PALAVRAS_DO_NOME}, lambda w: position(w in ${DOMINIO}) > 0)) > 0)`;
const SITE_PROPRIO = `(email is not null and not ${EMAIL_GRATIS} and not ${EMAIL_CONTADOR} and ${DOMINIO_DA_EMPRESA})`;

/** pontos do telefone pela quantidade de empresas que usam o mesmo número */
const F = `(case when cel1 then freq1 when cel2 then freq2 when tel1 is not null then freq1 else 999 end)`;
const PONTOS_FREQ = `case when ${F} <= 2 then 25 when ${F} <= 5 then 18 when ${F} <= 20 then 8 when ${F} <= 100 then 2 else 0 end`;

function montarWhere(f: FiltrosCnae): { where: string; params: Valor[] } {
  const cond: string[] = [];
  const params: Valor[] = [];
  const p = (v: Valor) => {
    params.push(v);
    return '$' + params.length;
  };
  const cnaes = f.cnaes.filter((c) => /^\d{7}$/.test(c)).slice(0, 20);
  if (!cnaes.length) throw new Error('Escolha pelo menos um CNAE.');
  const lista = cnaes.map((c) => p(c)).join(', ');
  if (f.secundarios) {
    const sec = cnaes.map((c) => `coalesce(cnaes_sec, '') like ${p('%' + c + '%')}`).join(' or ');
    cond.push(`(cnae in (${lista}) or ${sec})`);
  } else {
    cond.push(`cnae in (${lista})`);
  }
  if (f.uf && /^[A-Z]{2}$/.test(f.uf)) cond.push(`uf = ${p(f.uf)}`);
  const cidades = (f.cidades || []).filter((c) => /^\d{1,6}$/.test(c)).slice(0, 30);
  if (cidades.length) cond.push(`municipio_cod in (${cidades.map((c) => p(c)).join(', ')})`);
  if (f.contato === 'celular') cond.push(f.semContador ? '((cel1 and freq1 <= 3) or (cel2 and freq2 <= 3))' : '(cel1 or cel2)');
  else if (f.contato === 'telefone') cond.push(f.semContador ? '((tel1 is not null and freq1 <= 3) or (tel2 is not null and freq2 <= 3))' : '(tel1 is not null or tel2 is not null)');
  else if (f.semContador) cond.push('(tel1 is null or freq1 <= 3)');
  if (f.comEmail) cond.push('email is not null');
  if (f.soMatriz) cond.push('matriz');
  if (f.mei === 'sim') cond.push('mei');
  if (f.mei === 'nao') cond.push('not mei');
  const portes = (f.porte || []).filter((x) => /^\d{2}$/.test(x));
  if (portes.length) cond.push(`porte in (${portes.map((x) => p(x)).join(', ')})`);
  if (f.abertaMeses && f.abertaMeses > 0) cond.push(`inicio >= current_date - (${p(Math.min(600, Math.round(f.abertaMeses)))} * interval 1 month)`);
  if (f.minAnos && f.minAnos > 0) cond.push(`inicio <= current_date - (${p(Math.min(100, Math.round(f.minAnos)))} * interval 1 year)`);
  const termo = (f.termo || '').trim();
  if (termo) {
    const t = p('%' + termo.toLowerCase() + '%');
    cond.push(`(lower(coalesce(fantasia, '')) like ${t} or lower(coalesce(razao, '')) like ${t} or lower(coalesce(bairro, '')) like ${t})`);
  }
  if (f.comFantasia) cond.push(`(fantasia is not null and not regexp_matches(fantasia, '^[*.\\s-]*$'))`);
  const tipoEmp = f.tipo || 'empresas';
  if (tipoEmp === 'empresas') cond.push(EMPRESA);
  if (tipoEmp === 'entidades') cond.push(ENTIDADE);
  if (f.site === 'sem') cond.push(`not ${SITE_PROPRIO}`);
  if (f.site === 'com') cond.push(SITE_PROPRIO);
  const esconder = (f.esconder || []).filter((c) => /^\d{14}$/.test(c));
  if (esconder.length) cond.push(`cnpj not in (select unnest(string_split(${p(esconder.join(','))}, ',')))`);
  return { where: cond.join(' and '), params };
}

interface Linha {
  cnpj: string;
  matriz: boolean;
  fantasia: string | null;
  razao: string | null;
  inicio: string | null;
  cnae: string;
  cnae_desc: string | null;
  logradouro: string | null;
  numero: string | null;
  complemento: string | null;
  bairro: string | null;
  cep: string | null;
  uf: string | null;
  municipio: string | null;
  ddd1: string | null;
  tel1: string | null;
  ddd2: string | null;
  tel2: string | null;
  freq1: number;
  freq2: number;
  email: string | null;
  capital: number | null;
  porte: string | null;
  natureza: string | null;
  simples: boolean;
  mei: boolean;
  socios: string | null;
  relevancia: number;
  email_gratis: boolean | null;
  email_contador: boolean | null;
  site_proprio: boolean | null;
}

const SELECT = `
  select b.cnpj, b.matriz, b.fantasia, b.razao, b.inicio, b.cnae, c.descricao as cnae_desc,
         b.logradouro, b.numero, b.complemento, b.bairro, b.cep, b.uf, b.municipio,
         b.ddd1, b.tel1, b.ddd2, b.tel2, b.freq1, b.freq2, b.email, b.capital, b.porte, b.natureza,
         b.simples, b.mei, b.socios, b.relevancia, b.email_gratis, b.email_contador, b.site_proprio
`;

/** a nota de relevância calculada no SQL, para ordenar antes de paginar */
const RELEVANCIA = `
  least(100,
    case when cel1 or cel2 then 35 when tel1 is not null or tel2 is not null then 15 else 0 end
    + ${PONTOS_FREQ}
    + case when email is not null then 10 else 0 end
    + case when tel1 is not null and tel2 is not null then 5 else 0 end
    + case when socios is not null then 5 else 0 end
    + case when inicio >= current_date - interval 3 year then 10 else 0 end
  )`;

function paraEmpresa(l: Linha): EmpresaCnae {
  const t1 = fone(l.ddd1, l.tel1);
  const t2 = fone(l.ddd2, l.tel2);
  const k1 = t1 ? tipo(l.tel1) : null;
  const k2 = t2 ? tipo(l.tel2) : null;
  const cel = k1 === 'celular' ? t1 : k2 === 'celular' ? t2 : null;
  const freqCel = k1 === 'celular' ? l.freq1 : l.freq2;
  const razaoLimpa = (l.razao || '').replace(/^\d{2}\.\d{3}\.\d{3}\s+/, '').replace(/\s+\d{11}$/, '').trim() || null;
  const nome = (l.fantasia && !/^[*.\s-]*$/.test(l.fantasia) ? l.fantasia : null) || razaoLimpa || l.cnpj;
  const obs: string[] = [];
  if (cel) obs.push(freqCel <= 1 ? 'celular só desta empresa' : freqCel <= 3 ? `celular de ${freqCel} empresas` : `celular de ${freqCel} empresas (provável contador)`);
  else if (t1) obs.push(l.freq1 <= 1 ? 'só fixo, exclusivo' : `só fixo, de ${l.freq1} empresas${l.freq1 > 3 ? ' (provável contador)' : ''}`);
  else obs.push('sem telefone');
  if (l.email_contador) obs.push('e-mail do contador');
  else if (l.email && !l.email_gratis && !l.site_proprio) obs.push('e-mail de outra empresa (contador ou escritório)');
  if (l.inicio && new Date(l.inicio) >= new Date(Date.now() - 3 * 365 * 864e5)) obs.push('empresa nova');
  return {
    cnpj: l.cnpj,
    matriz: l.matriz,
    nome,
    razao: l.razao,
    fantasia: l.fantasia,
    inicio: l.inicio,
    cnae: l.cnae,
    cnaeDescricao: l.cnae_desc,
    endereco: [l.logradouro, l.numero, l.complemento].filter(Boolean).join(', ').replace(/\s+/g, ' ').trim() || null,
    bairro: l.bairro,
    cep: l.cep,
    cidade: l.municipio,
    uf: l.uf,
    telefone1: t1,
    tipo1: k1,
    freq1: l.freq1,
    telefone2: t2,
    tipo2: k2,
    freq2: l.freq2,
    whatsapp: cel ? numeroWhatsapp(cel) : null,
    email: l.email,
    capital: l.capital,
    porte: l.porte ? PORTE[l.porte] || l.porte : null,
    natureza: l.natureza,
    simples: l.simples,
    mei: l.mei,
    socios: (l.socios || '').split(' | ').map((s) => s.trim()).filter(Boolean),
    site: l.site_proprio ? 'com' : 'sem',
    dominio: l.site_proprio && l.email ? l.email.split('@')[1] || null : null,
    relevancia: Number(l.relevancia),
    obs: obs.join(' · '),
  };
}

export async function buscarEmpresas(f: FiltrosCnae): Promise<{ total: number; comCelular: number; empresas: EmpresaCnae[] }> {
  const { where, params } = montarWhere(f);
  const porPagina = Math.min(200, Math.max(10, f.porPagina || 50));
  const pagina = Math.max(0, f.pagina || 0);
  const [cont] = await consultar<{ total: string; com_celular: string }>(
    `select count(*) as total, count(*) filter (where cel1 or cel2) as com_celular from busca where ${where}`,
    params,
  );
  const linhas = await consultar<Linha>(
    `${SELECT}
       from (select *, ${RELEVANCIA} as relevancia, ${EMAIL_GRATIS} as email_gratis, ${EMAIL_CONTADOR} as email_contador, ${SITE_PROPRIO} as site_proprio from busca where ${where}) b
       left join cnaes c on c.codigo = b.cnae
      order by ${f.ordem === 'novas' ? 'b.inicio desc nulls last, b.relevancia desc' : f.ordem === 'capital' ? "(case when b.capital > 50000000 and coalesce(b.natureza, '') not like 'Sociedade Anônima%' then null else b.capital end) desc nulls last, b.relevancia desc" : 'b.relevancia desc, b.inicio desc nulls last'}, b.cnpj
      limit ${porPagina} offset ${pagina * porPagina}`,
    params,
  );
    // a Receita repete uma ou outra empresa (6 em 27,8 milhões na base 2026-11): mostra uma vez só
  const vistos = new Set<string>();
  const unicas = linhas.filter((l) => (vistos.has(l.cnpj) ? false : (vistos.add(l.cnpj), true)));
  return { total: Number(cont?.total || 0), comCelular: Number(cont?.com_celular || 0), empresas: unicas.map(paraEmpresa) };
}

/** as empresas pelos CNPJs (para cadastrar como lead: o servidor relê da base, não confia na tela) */
export async function empresasPorCnpj(cnpjs: string[]): Promise<EmpresaCnae[]> {
  const lista = [...new Set(cnpjs.map((c) => c.replace(/\D/g, '')).filter((c) => c.length === 14))].slice(0, 200);
  if (!lista.length) return [];
  const marcas = lista.map((_, i) => '$' + (i + 1)).join(', ');
  // o cnpj não é a ordem da tabela: filtra pelo básico (8 primeiros dígitos) e pelo CNAE não dá, então varre.
  // Com 200 CNPJs a varredura de ~25 milhões de linhas leva 1 a 2 segundos.
  const linhas = await consultar<Linha>(
    `${SELECT}
       from (select *, ${RELEVANCIA} as relevancia, ${EMAIL_GRATIS} as email_gratis, ${EMAIL_CONTADOR} as email_contador, ${SITE_PROPRIO} as site_proprio from busca where cnpj in (${marcas})) b
       left join cnaes c on c.codigo = b.cnae`,
    lista,
  );
  const vistos = new Set<string>();
  return linhas.filter((l) => (vistos.has(l.cnpj) ? false : (vistos.add(l.cnpj), true))).map(paraEmpresa);
}
