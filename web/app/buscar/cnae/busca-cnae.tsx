'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import AtualizarBase from './atualizar-base';
import { AtSign, BadgeCheck, Building2, Check, Download, Globe, Loader2, Mail, MessageCircle, Phone, Search, ShieldCheck, UserRound, X } from 'lucide-react';

/**
 * Busca de empresas por CNAE na base da Receita (02/12/2026): o "Lista CNAE"
 * dentro da ferramenta. Escolhe o ramo, a cidade e os filtros; a lista vem
 * da mais provável de atender o dono para a menos; marca as que quer e
 * cadastra como lead. Quem tem WhatsApp vai para a Fila de abordagem.
 */

interface Cnae {
  codigo: string;
  descricao: string;
  total: number;
  comCelular: number;
  exemplos: string[];
}

interface Empresa {
  cnpj: string;
  matriz: boolean;
  nome: string;
  razao: string | null;
  inicio: string | null;
  cnae: string;
  cnaeDescricao: string | null;
  endereco: string | null;
  bairro: string | null;
  cidade: string | null;
  uf: string | null;
  telefone1: string | null;
  tipo1: 'celular' | 'fixo' | null;
  telefone2: string | null;
  tipo2: 'celular' | 'fixo' | null;
  whatsapp: string | null;
  email: string | null;
  porte: string | null;
  mei: boolean;
  socios: string[];
  relevancia: number;
  obs: string;
  jaLead: boolean;
  /** pelo e-mail: 'sem' = provável sem site; 'com' = domínio próprio */
  site: 'sem' | 'com';
  dominio: string | null;
  /** WhatsApp conferido: true tem, false não tem, null ainda não conferido */
  zap: boolean | null;
  /** o que o "Procurar Instagram" achou; null = ainda não procurado */
  ig: { instagram: string | null; fonte: 'site' | 'whatsapp' | null; business: boolean | null; categoria: string | null } | null;
}

interface Resultado {
  cnpj: string;
  nome: string;
  resultado: 'novo' | 'repetido' | 'sem_whatsapp' | 'sem_telefone' | 'nao_achado' | 'ignorado';
  whatsapp: string | null;
}

const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];

const ABERTURA: { rotulo: string; meses?: number; anos?: number }[] = [
  { rotulo: 'Qualquer data' },
  { rotulo: 'Abertas nos últimos 3 meses', meses: 3 },
  { rotulo: 'Abertas nos últimos 6 meses', meses: 6 },
  { rotulo: 'Abertas no último ano', meses: 12 },
  { rotulo: 'Abertas nos últimos 2 anos', meses: 24 },
  { rotulo: 'Com mais de 2 anos', anos: 2 },
  { rotulo: 'Com mais de 5 anos', anos: 5 },
  { rotulo: 'Com mais de 10 anos', anos: 10 },
];

const POR_PAGINA = 50;

function formatarCnpj(c: string) {
  return c.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
}

function titulo(t: string | null) {
  if (!t) return '';
  return t
    .toLowerCase()
    .split(' ')
    .map((p, i) => (i > 0 && ['de', 'da', 'do', 'das', 'dos', 'e'].includes(p) ? p : p.charAt(0).toUpperCase() + p.slice(1)))
    .join(' ');
}

function dataBr(iso: string | null) {
  if (!iso) return '';
  const [a, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${a}`;
}

const numero = (n: number) => n.toLocaleString('pt-BR');

async function pedir<T>(url: string, corpo?: unknown): Promise<T & { ok: boolean; erro?: string }> {
  const r = await fetch(url, corpo ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) } : undefined);
  const j = await r.json().catch(() => ({ ok: false, erro: 'Resposta inválida do servidor.' }));
  return j;
}

export default function BuscaCnae() {
  // ramo
  const [termo, setTermo] = useState('');
  const [sugestoes, setSugestoes] = useState<Cnae[]>([]);
  const [procurando, setProcurando] = useState(false);
  const [cnaes, setCnaes] = useState<Cnae[]>([]);
  const [base, setBase] = useState<{ mes: string | null } | null>(null);
  const [erroBase, setErroBase] = useState<string | null>(null);

  // onde
  const [uf, setUf] = useState('RJ');
  const [cidades, setCidades] = useState<{ codigo: string; nome: string; total: number }[]>([]);
  const [cidadeTexto, setCidadeTexto] = useState('');
  const [cidadesEscolhidas, setCidadesEscolhidas] = useState<{ codigo: string; nome: string }[]>([]);

  // filtros
  const [contato, setContato] = useState<'celular' | 'telefone' | ''>('celular');
  const [semContador, setSemContador] = useState(true);
  const [soMatriz, setSoMatriz] = useState(true);
  const [comEmail, setComEmail] = useState(false);
  const [secundarios, setSecundarios] = useState(false);
  const [mei, setMei] = useState<'' | 'sim' | 'nao'>('');
  const [abertura, setAbertura] = useState(0);
  const [palavra, setPalavra] = useState('');
  const [tipoEmp, setTipoEmp] = useState<'empresas' | 'entidades' | 'todas'>('empresas');
  const [site, setSite] = useState<'' | 'sem' | 'com'>('');
  const [comFantasia, setComFantasia] = useState(false);
  const [esconderLeads, setEsconderLeads] = useState(true);
  const [ordem, setOrdem] = useState<'relevancia' | 'novas' | 'capital'>('relevancia');
  const [porte, setPorte] = useState('');

  // resultado
  const [buscando, setBuscando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [total, setTotal] = useState<{ total: number; comCelular: number } | null>(null);
  const [empresas, setEmpresas] = useState<Empresa[]>([]);
  const [pagina, setPagina] = useState(0);
  const [marcadas, setMarcadas] = useState<Set<string>>(new Set());

  // cadastro
  const [conferir, setConferir] = useState(true);
  const [conferindo, setConferindo] = useState(false);
  const [procurandoIg, setProcurandoIg] = useState<{ feitos: number; de: number } | null>(null);
  const [semZapEscondidos, setSemZapEscondidos] = useState(true);
  const [escondidos, setEscondidos] = useState(0);
  const [cadastrando, setCadastrando] = useState<{ feitos: number; de: number } | null>(null);
  const [resultados, setResultados] = useState<Resultado[]>([]);
  const [aviso, setAviso] = useState<string | null>(null);

  const ultimaBusca = useRef<Record<string, unknown> | null>(null);

  // procura o CNAE enquanto digita (espera 300 ms parado)
  useEffect(() => {
    const q = termo.trim();
    if (q.length < 2) return;
    const t = setTimeout(async () => {
      setProcurando(true);
      const j = await pedir<{ cnaes: Cnae[] }>('/api/cnae/cnaes?q=' + encodeURIComponent(q));
      setProcurando(false);
      if (j.ok) {
        setSugestoes(j.cnaes);
        setErroBase(null);
      } else setErroBase(j.erro || 'Falhou.');
    }, 200);
    return () => clearTimeout(t);
  }, [termo]);

  // mês da base (aparece no rodapé) e se ela está pronta
  useEffect(() => {
    pedir<{ base: { mes: string | null } }>('/api/cnae/cnaes?q=').then((j) => {
      if (j.ok) setBase(j.base);
      else setErroBase(j.erro || 'A base da Receita não respondeu.');
    });
  }, []);

  // cidades da UF
  useEffect(() => {
    if (!uf) return;
    pedir<{ cidades: { codigo: string; nome: string; total: number }[] }>('/api/cnae/cidades?uf=' + uf).then((j) => j.ok && setCidades(j.cidades));
  }, [uf]);

  const cidadesFiltradas = useMemo(() => {
    const q = cidadeTexto
      .trim()
      .toUpperCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '');
    if (!q) return [];
    return cidades.filter((c) => c.nome.includes(q) && !cidadesEscolhidas.some((x) => x.codigo === c.codigo)).slice(0, 8);
  }, [cidadeTexto, cidades, cidadesEscolhidas]);

  function filtros(p: number) {
    const a = ABERTURA[abertura];
    return {
      cnaes: cnaes.map((c) => c.codigo),
      secundarios,
      uf: uf || null,
      cidades: cidadesEscolhidas.map((c) => c.codigo),
      contato: contato || null,
      semContador,
      soMatriz,
      comEmail,
      mei: mei || null,
      abertaMeses: a.meses ?? null,
      minAnos: a.anos ?? null,
      termo: palavra.trim() || null,
      tipo: tipoEmp,
      site: site || null,
      comFantasia,
      ordem,
      porte: porte ? [porte] : [],
      pagina: p,
      porPagina: POR_PAGINA,
    };
  }

  async function buscar(mais = false) {
    if (!cnaes.length || buscando) return;
    const p = mais ? pagina + 1 : 0;
    const f = mais && ultimaBusca.current ? { ...ultimaBusca.current, pagina: p } : filtros(0);
    if (!mais) ultimaBusca.current = f;
    setBuscando(true);
    setErro(null);
    const j = await pedir<{ total: number; comCelular: number; escondidos: number; empresas: Empresa[] }>('/api/cnae/buscar', { filtros: f, esconderLeads });
    setBuscando(false);
    if (!j.ok) {
      setErro(j.erro || 'A busca falhou.');
      return;
    }
    setPagina(p);
    setTotal({ total: j.total, comCelular: j.comCelular });
    setEscondidos(j.escondidos || 0);
    setEmpresas((antes) => (mais ? [...antes, ...j.empresas] : j.empresas));
    if (!mais) {
      setMarcadas(new Set());
      setResultados([]);
      setAviso(null);
    }
  }

  function marcar(cnpj: string) {
    setMarcadas((m) => {
      const n = new Set(m);
      if (n.has(cnpj)) n.delete(cnpj);
      else n.add(cnpj);
      return n;
    });
  }

  const livres = empresas.filter((e) => !e.jaLead && !resultados.some((r) => r.cnpj === e.cnpj && r.resultado !== 'nao_achado'));
  // conferido sem WhatsApp não entra no "marcar todas"
  const comZap = livres.filter((e) => e.whatsapp && e.zap !== false);
  const naoConferidos = livres.filter((e) => e.whatsapp && e.zap === null);
  const visiveis = semZapEscondidos ? empresas.filter((e) => e.zap !== false) : empresas;
  const semZapConferidos = empresas.filter((e) => e.zap === false).length;

  // Procurar Instagram: nas marcadas; sem nenhuma marcada, nas da tela que ainda não foram procuradas
  const semIg = visiveis.filter((e) => e.ig === null);
  const alvoIg = marcadas.size ? empresas.filter((e) => marcadas.has(e.cnpj) && e.ig === null) : semIg.slice(0, 25);

  async function procurarInstagram() {
    const lista = alvoIg.map((e) => e.cnpj);
    if (!lista.length || procurandoIg) return;
    setAviso(null);
    setProcurandoIg({ feitos: 0, de: lista.length });
    let achou = 0;
    let faltaram = 0;
    for (let i = 0; i < lista.length; i += 25) {
      const lote = lista.slice(i, i + 25);
      const j = await pedir<{ achados: Record<string, NonNullable<Empresa['ig']>>; faltaram: number }>('/api/cnae/instagram', { cnpjs: lote });
      if (!j.ok) {
        setAviso(j.erro || 'A procura falhou.');
        break;
      }
      achou += Object.values(j.achados).filter((a) => a.instagram).length;
      faltaram += j.faltaram || 0;
      setEmpresas((es) => es.map((e) => (j.achados[e.cnpj] ? { ...e, ig: j.achados[e.cnpj] } : e)));
      setProcurandoIg({ feitos: Math.min(lista.length, i + lote.length), de: lista.length });
    }
    setProcurandoIg(null);
    setAviso(
      `Procurei ${lista.length - faltaram}: achei o Instagram de ${achou}. Quem ficou sem continua na lista normalmente.` +
        (faltaram ? ` ${faltaram} ficaram para amanhã (limite diário de consultas ao WhatsApp).` : ''),
    );
  }

  /** pergunta ao WhatsApp quais celulares da lista têm conta (só pergunta, não manda nada) */
  async function conferirLista() {
    const numeros = naoConferidos.map((e) => e.whatsapp!) as string[];
    if (!numeros.length || conferindo) return;
    setConferindo(true);
    setAviso(null);
    const j = await pedir<{ conferidos: Record<string, { tem: boolean }>; faltaram: number; restamHoje: number }>('/api/cnae/conferir', { numeros });
    setConferindo(false);
    if (!j.ok) {
      setAviso(j.erro || 'Não consegui conferir agora.');
      return;
    }
    setEmpresas((es) => es.map((e) => (e.whatsapp && j.conferidos[e.whatsapp] ? { ...e, zap: j.conferidos[e.whatsapp].tem } : e)));
    setMarcadas((m) => new Set([...m].filter((c) => {
      const e = empresas.find((x) => x.cnpj === c);
      return !(e?.whatsapp && j.conferidos[e.whatsapp] && !j.conferidos[e.whatsapp].tem);
    })));
    const tem = Object.values(j.conferidos).filter((x) => x.tem).length;
    const total = Object.keys(j.conferidos).length;
    setAviso(
      `Conferi ${total}: ${tem} têm WhatsApp, ${total - tem} não têm.` +
        (j.faltaram ? ` ${j.faltaram} ficaram para amanhã (limite de 400 conferências por dia).` : ` Restam ${j.restamHoje} conferências hoje.`),
    );
  }

  /** paraLinkedin: depois de cadastrar, os sócios das empresas marcadas viram decisores na tela do LinkedIn */
  async function cadastrar(paraLinkedin = false) {
    const lista = [...marcadas];
    if (!lista.length || cadastrando) return;
    setCadastrando({ feitos: 0, de: lista.length });
    setAviso(null);
    const saida: Resultado[] = [];
    for (let i = 0; i < lista.length; i += 25) {
      const lote = lista.slice(i, i + 25);
      const j = await pedir<{ resultados: Resultado[]; aviso: string | null }>('/api/cnae/cadastrar', { cnpjs: lote, conferirWhatsapp: conferir });
      if (!j.ok) {
        setAviso(j.erro || 'Falhou ao cadastrar.');
        break;
      }
      saida.push(...j.resultados);
      if (j.aviso) setAviso(j.aviso);
      setCadastrando({ feitos: Math.min(lista.length, i + lote.length), de: lista.length });
      setResultados((r) => [...r, ...j.resultados]);
    }
    if (paraLinkedin && saida.length) {
      const j = await pedir<{ empresas: number; contatos: number }>('/api/linkedin', { acao: 'trazer', cnpjs: lista });
      setAviso(
        j.ok
          ? j.contatos
            ? `${j.contatos} sócio${j.contatos === 1 ? '' : 's'} de ${j.empresas} empresa${j.empresas === 1 ? '' : 's'} foram para o LinkedIn (menu Comercial → LinkedIn).`
            : 'Nenhum sócio novo para o LinkedIn: ou as empresas não têm sócio pessoa física, ou já estavam lá.'
          : j.erro || 'Cadastrei, mas não consegui levar os sócios para o LinkedIn.',
      );
    }
    setCadastrando(null);
    setMarcadas(new Set());
    setEmpresas((es) => es.map((e) => (saida.some((r) => r.cnpj === e.cnpj && r.resultado !== 'nao_achado') ? { ...e, jaLead: true } : e)));
  }

  function baixarCsv() {
    const col = ['CNPJ', 'Nome', 'Razão social', 'Telefone 1', 'Tipo 1', 'Telefone 2', 'Tipo 2', 'WhatsApp', 'E-mail', 'Abertura', 'CNAE', 'Ramo', 'Endereço', 'Bairro', 'Cidade', 'UF', 'Porte', 'MEI', 'Sócios', 'Relevância', 'Obs.', 'Instagram'];
    const linhas = empresas.map((e) => [
      formatarCnpj(e.cnpj), e.nome, e.razao || '', e.telefone1 || '', e.tipo1 || '', e.telefone2 || '', e.tipo2 || '',
      e.whatsapp ? 'https://wa.me/' + e.whatsapp : '', e.email || '', dataBr(e.inicio), e.cnae, e.cnaeDescricao || '',
      e.endereco || '', e.bairro || '', e.cidade || '', e.uf || '', e.porte || '', e.mei ? 'Sim' : 'Não', e.socios.join(' | '), String(e.relevancia),
      [e.obs, e.zap === true ? 'WhatsApp confirmado' : e.zap === false ? 'sem WhatsApp' : '', e.ig?.business ? 'WhatsApp Business' : '', e.site === 'com' ? `site: ${e.dominio}` : 'provável sem site'].filter(Boolean).join(' · '),
      e.ig?.instagram || '',
    ]);
    const csv = [col, ...linhas].map((l) => l.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(';')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `empresas-${cnaes.map((c) => c.codigo).join('-')}-${uf || 'BR'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const conta = (r: Resultado['resultado']) => resultados.filter((x) => x.resultado === r).length;
  const caixa = 'rounded-[24px] bg-white p-5 ring-1 ring-inset ring-zinc-200 md:p-6';
  const rotulo = 'text-[12px] font-bold uppercase tracking-wide text-zinc-500';
  const campo = 'min-h-[44px] w-full rounded-[14px] bg-zinc-50 px-4 text-[14px] outline-none ring-1 ring-inset ring-zinc-200 focus:ring-2 focus:ring-roxo-200';
  const chip = 'inline-flex items-center gap-1.5 rounded-full bg-roxo-50 px-3 py-1.5 text-[12.5px] font-bold text-roxo-800 ring-1 ring-inset ring-roxo-200';

  return (
    <div className="space-y-5">
      {erroBase && (
        <p role="alert" className="rounded-[16px] bg-manteiga px-4 py-3 text-[13.5px] font-semibold">
          {erroBase}
        </p>
      )}

      {/* 1. ramo */}
      <section className={caixa}>
        <h2 className={rotulo}>1. Ramo (CNAE)</h2>
        <div className="relative mt-2">
          <Search aria-hidden className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
          <input
            value={termo}
            onChange={(e) => setTermo(e.target.value)}
            placeholder="Ex.: clínica, restaurante, academia ou o código 8711-5/01"
            aria-label="Procurar ramo pelo nome ou pelo código CNAE"
            className={campo + ' pl-10'}
          />
          {procurando && <Loader2 aria-hidden className="absolute right-4 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-zinc-400" />}
        </div>
        {termo.trim().length >= 2 && !procurando && sugestoes.length === 0 && (
          <p className="mt-2 text-[13px] text-zinc-500">Nenhum ramo com essa palavra. Tente outro jeito de dizer (ex.: &quot;odontológica&quot; em vez de &quot;dentária&quot;) ou o código do CNAE.</p>
        )}
        {termo.trim().length >= 2 && sugestoes.length > 0 && (
          <ul className="mt-2 max-h-96 overflow-auto rounded-[16px] bg-zinc-50 p-1.5 ring-1 ring-inset ring-zinc-200">
            {sugestoes.map((c) => {
              const ja = cnaes.some((x) => x.codigo === c.codigo);
              return (
                <li key={c.codigo}>
                  <button
                    type="button"
                    disabled={ja}
                    onClick={() => {
                      setCnaes((l) => [...l, c].slice(0, 10));
                      setTermo('');
                    }}
                    className="flex w-full flex-wrap items-baseline gap-x-2 rounded-[12px] px-3 py-2.5 text-left text-[13.5px] hover:bg-white disabled:opacity-40"
                  >
                    <span className="font-bold">{c.descricao}</span>
                    <span className="font-mono text-[12px] text-zinc-500">{c.codigo}</span>
                    <span className="ml-auto text-[12px] font-semibold text-zinc-600">
                      {c.total ? `${numero(c.total)} empresas · ${numero(c.comCelular)} com celular` : 'nenhuma empresa ativa'}
                    </span>
                    {c.exemplos.length > 0 && <span className="basis-full text-[12px] text-zinc-500">inclui: {c.exemplos.join(' · ')}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {cnaes.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {cnaes.map((c) => (
              <span key={c.codigo} className={chip}>
                {c.descricao} <span className="font-mono font-semibold text-roxo-600">{c.codigo}</span>
                <button type="button" aria-label={`Tirar ${c.descricao}`} onClick={() => setCnaes((l) => l.filter((x) => x.codigo !== c.codigo))} className="-mr-1 rounded-full p-0.5 hover:bg-roxo-100">
                  <X aria-hidden className="h-3.5 w-3.5" />
                </button>
              </span>
            ))}
          </div>
        )}
        <label className="mt-3 flex items-center gap-2 text-[13px] text-zinc-700">
          <input type="checkbox" checked={secundarios} onChange={(e) => setSecundarios(e.target.checked)} className="h-4 w-4 accent-roxo-700" />
          Incluir quem tem esse ramo como atividade secundária (traz mais empresas, busca mais lenta)
        </label>
      </section>

      {/* 2. onde */}
      <section className={caixa}>
        <h2 className={rotulo}>2. Onde</h2>
        <div className="mt-2 grid gap-3 md:grid-cols-[160px_1fr]">
          <select
            value={uf}
            onChange={(e) => {
              setUf(e.target.value);
              setCidadesEscolhidas([]);
              setCidades([]);
            }}
            aria-label="Estado"
            className={campo}
          >
            <option value="">Brasil todo</option>
            {UFS.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>
          <div className="relative">
            <input
              value={cidadeTexto}
              onChange={(e) => setCidadeTexto(e.target.value)}
              disabled={!uf}
              placeholder={uf ? 'Cidade (deixe vazio para o estado todo)' : 'Escolha um estado para filtrar a cidade'}
              aria-label="Cidade"
              className={campo + ' disabled:opacity-50'}
            />
            {cidadesFiltradas.length > 0 && (
              <ul className="absolute z-20 mt-1 w-full overflow-hidden rounded-[14px] bg-white p-1 shadow-lg ring-1 ring-zinc-200">
                {cidadesFiltradas.map((c) => (
                  <li key={c.codigo}>
                    <button
                      type="button"
                      onClick={() => {
                        setCidadesEscolhidas((l) => [...l, { codigo: c.codigo, nome: c.nome }]);
                        setCidadeTexto('');
                      }}
                      className="flex w-full items-center justify-between rounded-[10px] px-3 py-2.5 text-left text-[13.5px] hover:bg-zinc-50"
                    >
                      <span className="font-semibold">{titulo(c.nome)}</span>
                      <span className="text-[12px] text-zinc-500">{numero(c.total)} empresas</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
        {cidadesEscolhidas.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {cidadesEscolhidas.map((c) => (
              <span key={c.codigo} className={chip}>
                {titulo(c.nome)}
                <button type="button" aria-label={`Tirar ${titulo(c.nome)}`} onClick={() => setCidadesEscolhidas((l) => l.filter((x) => x.codigo !== c.codigo))} className="-mr-1 rounded-full p-0.5 hover:bg-roxo-100">
                  <X aria-hidden className="h-3.5 w-3.5" />
                </button>
              </span>
            ))}
          </div>
        )}
        <input
          value={palavra}
          onChange={(e) => setPalavra(e.target.value)}
          placeholder="Bairro ou parte do nome (opcional). Ex.: Barra, Tijuca"
          aria-label="Bairro ou parte do nome"
          className={campo + ' mt-3'}
        />
      </section>

      {/* 3. filtros */}
      <section className={caixa}>
        <h2 className={rotulo}>3. Filtros</h2>
        <div className="mt-3 flex flex-wrap gap-2" role="radiogroup" aria-label="Contato">
          {(
            [
              ['celular', 'Só com celular (WhatsApp)'],
              ['telefone', 'Qualquer telefone'],
              ['', 'Tanto faz'],
            ] as const
          ).map(([v, r]) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={contato === v}
              onClick={() => setContato(v)}
              className={`min-h-[40px] rounded-full px-4 text-[13px] font-bold ${contato === v ? 'bg-tinta text-white' : 'bg-zinc-50 ring-1 ring-inset ring-zinc-200 hover:bg-zinc-100'}`}
            >
              {r}
            </button>
          ))}
        </div>
        <div className="mt-4 grid gap-x-6 gap-y-2.5 text-[13.5px] md:grid-cols-2">
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={semContador} onChange={(e) => setSemContador(e.target.checked)} className="mt-0.5 h-4 w-4 accent-roxo-700" />
            <span>
              <b>Tirar telefone de contador</b>
              <span className="block text-[12px] text-zinc-500">número que aparece em mais de 3 empresas quase nunca é do dono</span>
            </span>
          </label>
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={soMatriz} onChange={(e) => setSoMatriz(e.target.checked)} className="mt-0.5 h-4 w-4 accent-roxo-700" />
            <span>
              <b>Só a matriz</b>
              <span className="block text-[12px] text-zinc-500">tira as filiais (o dono costuma estar na matriz)</span>
            </span>
          </label>
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={comEmail} onChange={(e) => setComEmail(e.target.checked)} className="mt-0.5 h-4 w-4 accent-roxo-700" />
            <b>Só quem tem e-mail</b>
          </label>
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={comFantasia} onChange={(e) => setComFantasia(e.target.checked)} className="mt-0.5 h-4 w-4 accent-roxo-700" />
            <span>
              <b>Só com nome de empresa</b>
              <span className="block text-[12px] text-zinc-500">tira o MEI que só tem o nome da pessoa (&quot;Maria da Silva&quot;)</span>
            </span>
          </label>
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={esconderLeads} onChange={(e) => setEsconderLeads(e.target.checked)} className="mt-0.5 h-4 w-4 accent-roxo-700" />
            <span>
              <b>Esconder quem já é lead</b>
              <span className="block text-[12px] text-zinc-500">não mostra de novo quem você já cadastrou</span>
            </span>
          </label>
          <select value={site} onChange={(e) => setSite(e.target.value as '' | 'sem' | 'com')} aria-label="Site" className={campo}>
            <option value="">Com ou sem site, tanto faz</option>
            <option value="sem">Provavelmente sem site (e-mail Gmail, Hotmail…)</option>
            <option value="com">Com site próprio (e-mail @empresa.com.br)</option>
          </select>
          <select value={tipoEmp} onChange={(e) => setTipoEmp(e.target.value as 'empresas' | 'entidades' | 'todas')} aria-label="Tipo de organização" className={campo}>
            <option value="empresas">Só empresas (sem associação, igreja, órgão público)</option>
            <option value="entidades">Só associações, igrejas e condomínios</option>
            <option value="todas">Todos os tipos</option>
          </select>
          <select value={mei} onChange={(e) => setMei(e.target.value as '' | 'sim' | 'nao')} aria-label="MEI" className={campo}>
            <option value="">MEI ou não, tanto faz</option>
            <option value="nao">Sem MEI (empresas maiores)</option>
            <option value="sim">Só MEI</option>
          </select>
          <select value={porte} onChange={(e) => setPorte(e.target.value)} aria-label="Porte" className={campo}>
            <option value="">Qualquer porte</option>
            <option value="01">Microempresa</option>
            <option value="03">Empresa de pequeno porte</option>
            <option value="05">Empresa maior (demais)</option>
          </select>
          <select value={abertura} onChange={(e) => setAbertura(Number(e.target.value))} aria-label="Data de abertura" className={campo}>
            {ABERTURA.map((a, i) => (
              <option key={a.rotulo} value={i}>
                {a.rotulo}
              </option>
            ))}
          </select>
          <select value={ordem} onChange={(e) => setOrdem(e.target.value as 'relevancia' | 'novas' | 'capital')} aria-label="Ordem" className={campo}>
            <option value="relevancia">Ordem: mais chance de falar com o dono</option>
            <option value="novas">Ordem: abertas mais recentemente</option>
            <option value="capital">Ordem: maior capital social</option>
          </select>
        </div>
        <button
          type="button"
          onClick={() => buscar(false)}
          disabled={!cnaes.length || buscando}
          className="mt-5 inline-flex min-h-[48px] items-center gap-2 rounded-full bg-roxo-700 px-7 text-[14px] font-bold text-white transition-colors hover:bg-roxo-800 disabled:bg-zinc-300"
        >
          {buscando ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <Search aria-hidden className="h-4 w-4" />}
          {cnaes.length ? 'Buscar empresas' : 'Escolha um ramo primeiro'}
        </button>
        {erro && (
          <p role="alert" className="mt-3 text-[13.5px] font-semibold text-red-700">
            {erro}
          </p>
        )}
      </section>

      {/* resultado */}
      {total && (
        <section className={caixa}>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="text-[15px] font-extrabold" aria-live="polite">
              {numero(total.total)} empresas <span className="font-semibold text-zinc-500">· {numero(total.comCelular)} com celular</span>
            </p>
            {escondidos > 0 && <p className="text-[12.5px] text-zinc-500">({escondidos} que já são leads ficaram de fora)</p>}
            {empresas.length > 0 && (
              <button type="button" onClick={baixarCsv} className="ml-auto inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-white px-4 text-[13px] font-bold ring-1 ring-inset ring-zinc-200 hover:bg-zinc-100">
                <Download aria-hidden className="h-4 w-4" /> Baixar planilha ({empresas.length})
              </button>
            )}
          </div>

          {empresas.length > 0 && (
            <div className="sticky top-0 z-10 -mx-2 mt-4 flex flex-wrap items-center gap-2 rounded-[18px] bg-chao/95 px-3 py-3 backdrop-blur-sm">
              <button
                type="button"
                onClick={() => setMarcadas(new Set(comZap.map((e) => e.cnpj)))}
                disabled={!comZap.length || Boolean(cadastrando)}
                className="min-h-[40px] rounded-full bg-white px-4 text-[13px] font-bold ring-1 ring-inset ring-zinc-200 hover:bg-zinc-100 disabled:opacity-40"
              >
                Marcar as {comZap.length} com WhatsApp
              </button>
              {marcadas.size > 0 && (
                <button type="button" onClick={() => setMarcadas(new Set())} className="min-h-[40px] rounded-full px-3 text-[13px] font-semibold text-zinc-600 hover:bg-white">
                  Desmarcar
                </button>
              )}
              <button
                type="button"
                onClick={conferirLista}
                disabled={!naoConferidos.length || conferindo || Boolean(cadastrando)}
                title="Pergunta ao WhatsApp quais desses celulares têm conta. Não manda mensagem."
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-white px-4 text-[13px] font-bold ring-1 ring-inset ring-zinc-200 hover:bg-zinc-100 disabled:opacity-40"
              >
                {conferindo ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <ShieldCheck aria-hidden className="h-4 w-4" />}
                {conferindo ? 'Conferindo…' : naoConferidos.length ? `Conferir WhatsApp (${Math.min(50, naoConferidos.length)})` : 'WhatsApp conferido'}
              </button>
              <button
                type="button"
                onClick={procurarInstagram}
                disabled={!alvoIg.length || Boolean(procurandoIg) || Boolean(cadastrando)}
                title="Procura o Instagram no site da empresa e no perfil do WhatsApp Business. Não achar não tira ninguém da lista."
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-white px-4 text-[13px] font-bold ring-1 ring-inset ring-zinc-200 hover:bg-zinc-100 disabled:opacity-40"
              >
                {procurandoIg ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <AtSign aria-hidden className="h-4 w-4" />}
                {procurandoIg
                  ? `Procurando ${procurandoIg.feitos} de ${procurandoIg.de}…`
                  : alvoIg.length
                    ? `Procurar Instagram (${alvoIg.length}${marcadas.size ? ' marcadas' : ''})`
                    : 'Instagram procurado'}
              </button>
              {semZapConferidos > 0 && (
                <label className="flex items-center gap-2 text-[12.5px] font-semibold text-zinc-700">
                  <input type="checkbox" checked={semZapEscondidos} onChange={(e) => setSemZapEscondidos(e.target.checked)} className="h-4 w-4 accent-roxo-700" />
                  Esconder os {semZapConferidos} sem WhatsApp
                </label>
              )}
              <label className="flex items-center gap-2 text-[12.5px] font-semibold text-zinc-700">
                <input type="checkbox" checked={conferir} onChange={(e) => setConferir(e.target.checked)} className="h-4 w-4 accent-roxo-700" />
                Conferir ao cadastrar
              </label>
              <button
                type="button"
                onClick={() => cadastrar(true)}
                disabled={!marcadas.size || Boolean(cadastrando)}
                title="Cadastra as empresas marcadas e leva os sócios para a tela do LinkedIn, para você achar o perfil e convidar"
                className="ml-auto inline-flex min-h-[44px] items-center gap-2 rounded-full border border-zinc-300 px-5 text-[13.5px] font-bold hover:border-tinta disabled:text-zinc-400"
              >
                Cadastrar e levar sócios ao LinkedIn
              </button>
              <button
                type="button"
                onClick={() => cadastrar()}
                disabled={!marcadas.size || Boolean(cadastrando)}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-tinta px-6 text-[13.5px] font-bold text-white hover:bg-tinta-70 disabled:bg-zinc-300"
              >
                {cadastrando ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <Building2 aria-hidden className="h-4 w-4" />}
                {cadastrando ? `Cadastrando ${cadastrando.feitos} de ${cadastrando.de}…` : marcadas.size ? `Cadastrar ${marcadas.size} como lead${marcadas.size === 1 ? '' : 's'}` : 'Marque as empresas'}
              </button>
            </div>
          )}

          {(resultados.length > 0 || aviso) && (
            <div className="mt-3 rounded-[16px] bg-menta px-4 py-3 text-[13.5px]" aria-live="polite">
              {resultados.length > 0 && (
                <p>
                  <b>{conta('novo')}</b> novos leads com WhatsApp (já estão na{' '}
                  <Link href="/conversas/fila" className="font-bold underline">
                    Fila de abordagem
                  </Link>
                  ){conta('sem_whatsapp') ? ` · ${conta('sem_whatsapp')} sem WhatsApp (entraram, mas fora da fila)` : ''}
                  {conta('sem_telefone') ? ` · ${conta('sem_telefone')} sem telefone` : ''}
                  {conta('repetido') ? ` · ${conta('repetido')} já eram leads` : ''}
                  {conta('ignorado') ? ` · ${conta('ignorado')} com número que você mandou ignorar` : ''}
                </p>
              )}
              {aviso && <p className="mt-1 font-semibold">{aviso}</p>}
            </div>
          )}

          <ul className="mt-4 space-y-2">
            {visiveis.map((e) => {
              const r = resultados.find((x) => x.cnpj === e.cnpj);
              const marcada = marcadas.has(e.cnpj);
              const bloqueada = e.jaLead;
              return (
                <li key={e.cnpj} className={`rounded-[18px] p-4 ring-1 ring-inset ${marcada ? 'bg-roxo-50 ring-roxo-200' : 'bg-white ring-zinc-200'}`}>
                  <div className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      checked={marcada}
                      disabled={bloqueada || Boolean(cadastrando)}
                      onChange={() => marcar(e.cnpj)}
                      aria-label={`Marcar ${e.nome}`}
                      className="mt-1 h-5 w-5 shrink-0 accent-roxo-700 disabled:opacity-30"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="text-[15px] font-extrabold">{titulo(e.nome)}</span>
                        <span
                          title="Relevância: chance de falar direto com o dono"
                          className={`rounded-full px-2 py-0.5 text-[11.5px] font-extrabold tabular-nums ${e.relevancia >= 70 ? 'bg-menta text-emerald-900' : e.relevancia >= 45 ? 'bg-manteiga text-amber-900' : 'bg-zinc-100 text-zinc-600'}`}
                        >
                          {e.relevancia}
                        </span>
                        {e.zap === true && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-menta px-2 py-0.5 text-[11.5px] font-bold text-emerald-900">
                            <ShieldCheck aria-hidden className="h-3 w-3" /> WhatsApp confirmado
                          </span>
                        )}
                        {e.zap === false && <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[11.5px] font-bold text-zinc-500">sem WhatsApp</span>}
                        {e.ig?.business && (
                          <span title={e.ig.categoria ? `Categoria no WhatsApp: ${e.ig.categoria}` : undefined} className="inline-flex items-center gap-1 rounded-full bg-menta px-2 py-0.5 text-[11.5px] font-bold text-emerald-900">
                            <BadgeCheck aria-hidden className="h-3 w-3" /> WhatsApp Business
                          </span>
                        )}
                        {e.ig?.instagram && (
                          <a
                            href={e.ig.instagram}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={e.ig.fonte === 'site' ? 'Achado no site da empresa' : 'Achado no perfil do WhatsApp Business'}
                            className="inline-flex items-center gap-1 rounded-full bg-rosa px-2 py-0.5 text-[11.5px] font-bold text-rose-900 hover:underline"
                          >
                            <AtSign aria-hidden className="h-3 w-3" />
                            {e.ig.instagram.replace(/^https:\/\/instagram\.com\//, '')}
                          </a>
                        )}
                        {e.ig && !e.ig.instagram && <span className="rounded-full bg-zinc-50 px-2 py-0.5 text-[11.5px] font-semibold text-zinc-400 ring-1 ring-inset ring-zinc-200">Instagram não achado</span>}
                        {e.site === 'com' && e.dominio ? (
                          <a
                            href={`https://${e.dominio}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-full bg-ceu px-2 py-0.5 text-[11.5px] font-bold text-sky-900 hover:underline"
                          >
                            <Globe aria-hidden className="h-3 w-3" /> {e.dominio}
                          </a>
                        ) : (
                          <span className="rounded-full bg-lavanda px-2 py-0.5 text-[11.5px] font-bold text-roxo-800">provável sem site</span>
                        )}
                        {bloqueada && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-2 py-0.5 text-[11.5px] font-bold text-zinc-600">
                            <Check aria-hidden className="h-3 w-3" />
                            {r?.resultado === 'sem_whatsapp' ? 'cadastrado, sem WhatsApp' : r ? 'cadastrado agora' : 'já é lead'}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[12.5px] text-zinc-500">
                        {formatarCnpj(e.cnpj)}
                        {e.inicio ? ` · aberta em ${dataBr(e.inicio)}` : ''}
                        {e.mei ? ' · MEI' : e.porte ? ` · ${e.porte}` : ''}
                        {!e.matriz ? ' · filial' : ''}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
                        {[
                          [e.telefone1, e.tipo1],
                          [e.telefone2, e.tipo2],
                        ].map(([t, k], i) =>
                          t ? (
                            <span key={i} className={`inline-flex items-center gap-1 font-semibold ${k === 'celular' ? 'text-emerald-800' : 'text-zinc-700'}`}>
                              {k === 'celular' ? <MessageCircle aria-hidden className="h-3.5 w-3.5" /> : <Phone aria-hidden className="h-3.5 w-3.5" />}
                              <span className={k === 'celular' && e.zap === false ? 'line-through opacity-60' : ''}>{t}</span> {k === 'fixo' ? '(fixo)' : ''}
                            </span>
                          ) : null,
                        )}
                        {e.email && (
                          <span className="inline-flex min-w-0 items-center gap-1 text-zinc-600">
                            <Mail aria-hidden className="h-3.5 w-3.5 shrink-0" />
                            <span className="truncate">{e.email}</span>
                          </span>
                        )}
                      </div>
                      {e.socios.length > 0 && (
                        <p className="mt-1.5 inline-flex items-start gap-1 text-[13px] text-zinc-700">
                          <UserRound aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          <span>
                            <b>Sócios:</b> {e.socios.slice(0, 3).map(titulo).join(', ')}
                            {e.socios.length > 3 ? ` e mais ${e.socios.length - 3}` : ''}
                          </span>
                        </p>
                      )}
                      <p className="mt-1.5 text-[12.5px] text-zinc-500">
                        {[titulo(e.bairro), e.cidade ? `${titulo(e.cidade)}/${e.uf}` : null].filter(Boolean).join(', ')}
                        {cnaes.length > 1 || secundarios ? ` · ${e.cnaeDescricao || e.cnae}` : ''} · <i>{e.obs}</i>
                      </p>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>

          {empresas.length < total.total && (
            <button
              type="button"
              onClick={() => buscar(true)}
              disabled={buscando}
              className="mx-auto mt-4 flex min-h-[44px] items-center gap-2 rounded-full bg-white px-6 text-[13.5px] font-bold ring-1 ring-inset ring-zinc-200 hover:bg-zinc-100 disabled:opacity-40"
            >
              {buscando && <Loader2 aria-hidden className="h-4 w-4 animate-spin" />}
              Carregar mais {Math.min(POR_PAGINA, total.total - empresas.length)}
            </button>
          )}
          {empresas.length > 0 && visiveis.length === 0 && <p className="mt-4 text-[13.5px] text-zinc-600">Nenhuma desta página tem WhatsApp. Carregue mais ou mostre as sem WhatsApp.</p>}
          {empresas.length === 0 && <p className="mt-4 text-[13.5px] text-zinc-600">Nenhuma empresa com esses filtros. Tente tirar algum filtro ou escolher o estado todo.</p>}
        </section>
      )}

      <AtualizarBase mesAtual={base?.mes ?? null} />

      <p className="text-[12px] leading-relaxed text-zinc-500">
        Dados abertos da Receita Federal{base?.mes ? `, base de ${base.mes.split('-').reverse().join('/')}` : ''}. O telefone e o e-mail são os que a própria empresa declarou: em empresa pequena costuma ser o celular do
        dono; em empresa maior, a recepção ou o contador. A Receita não informa o telefone dos sócios, só o nome.
      </p>
    </div>
  );
}
