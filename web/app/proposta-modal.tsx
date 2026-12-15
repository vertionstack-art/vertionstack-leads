'use client';

import type { ContextoProposta } from '@/lib/financeiro';
import { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, Check, X } from 'lucide-react';
import type { Lead } from '@/lib/db';
import { CircleCheck } from 'lucide-react';
import { formatarCnpj, type DadosCnpj } from '@/lib/cnpj';
import {
  CATALOGO,
  FAMILIAS,
  FORMALIZACOES,
  PORTES,
  RAMOS,
  porId,
  ramoDaCategoria,
  serveAoRamo,
  type Familia,
  type Formalizacao,
  type Porte,
} from '@/lib/catalogo';
import {
  ALVO_MINIMO,
  PISO_ABSOLUTO,
  moeda,
  montarProposta,
  descontoValido,
  normalizarMarcacoes,
  tetoDoPorte,
  textoDaProposta,
  type Marcacoes,
} from '@/lib/proposta';

const ORDEM_FAMILIAS: Familia[] = ['presenca', 'conversao', 'encontrar', 'conteudo', 'infra', 'recorrente', 'cortesia'];


export default function PropostaModal({
  lead,
  aoFechar,
  aoSalvar,
  aoSalvarCnpj,
  linkProposta,
}: {
  lead: Lead;
  aoFechar: () => void;
  aoSalvar: (proposta: unknown) => void;
  aoSalvarCnpj: (dados: unknown) => Promise<void>;
  linkProposta: string;
}) {
  const salvo = (lead.proposta || null) as {
    marcacoes?: Marcacoes;
    porte?: Porte;
    formalizacao?: Formalizacao;
    desconto?: number;
    descontoMensal?: boolean;
    ignorarTeto?: boolean;
    entradaManual?: number | null;
    mensalidadeManual?: number | null;
    fechado?: boolean;
    aceite?: { nome?: string; em?: string; entrada?: number; mensalidade?: number };
  } | null;
  const aceite = salvo?.aceite?.em ? salvo.aceite : null;

  const [porte, setPorte] = useState<Porte>(salvo?.porte || 'micro');
  const [formalizacao, setFormalizacao] = useState<Formalizacao>(salvo?.formalizacao || 'desconhecido');
  /*
   * Abre sem nada marcado de propósito. Antes vinha uma sugestão pronta
   * com dezesseis serviços, e o trabalho virava desmarcar o que não cabia
   * — o contrário de escolher. Quem monta a proposta decide item a item o
   * que vai oferecer para aquele comércio.
   */
  const [marcacoes, setMarcacoes] = useState<Marcacoes>(normalizarMarcacoes(salvo?.marcacoes));
  const [desconto, setDesconto] = useState(salvo?.desconto || 0);
  // proposta antiga com desconto foi salva descontando a mensalidade também; a nova começa só na venda
  const [descontoMensal, setDescontoMensal] = useState<boolean>(salvo?.descontoMensal ?? Boolean(salvo?.desconto));
  const [ignorarTeto, setIgnorarTeto] = useState(salvo?.ignorarTeto || false);
  const [fechado, setFechado] = useState<boolean>(Boolean(salvo?.fechado));
  // null = usa o preço que o sistema calcula
  const [entradaManual, setEntradaManual] = useState<number | null>(salvo?.entradaManual ?? null);
  const [mensalidadeManual, setMensalidadeManual] = useState<number | null>(salvo?.mensalidadeManual ?? null);
  // reformulação comercial (15/12): a dor nas palavras do cliente, o que muda, exclusões e o indicador
  const [contexto, setContexto] = useState<ContextoProposta>(((lead.proposta || {}) as { contexto?: ContextoProposta }).contexto || {});
  const [copiado, setCopiado] = useState(false);
  const [copiadoLink, setCopiadoLink] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [salvouAlgumaVez, setSalvouAlgumaVez] = useState(Boolean(lead.proposta));

  /*
   * O CNPJ entra nesta janela, e não no cadastro do lead, porque é aqui
   * que ele vale dinheiro: porte e regime multiplicam o preço e até agora
   * eram escolhidos no olho. Consultado, os dois vêm da Receita.
   */
  const salvoCnpj = (lead.cnpj || null) as DadosCnpj | null;
  const [cnpjTexto, setCnpjTexto] = useState(salvoCnpj ? formatarCnpj(salvoCnpj.cnpj) : '');
  const [dadosCnpj, setDadosCnpj] = useState<DadosCnpj | null>(salvoCnpj);
  const [buscandoCnpj, setBuscandoCnpj] = useState(false);
  const [erroCnpj, setErroCnpj] = useState<string | null>(null);

  async function buscarCnpj() {
    setBuscandoCnpj(true);
    setErroCnpj(null);
    try {
      const r = await fetch('/api/cnpj', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cnpj: cnpjTexto }),
      });
      const j = await r.json();
      if (!j.ok) {
        setErroCnpj(j.erro || 'Não consegui consultar agora.');
        return;
      }
      const d = j.dados as DadosCnpj;
      setDadosCnpj(d);
      // a Receita sabe mais que o chute — preenche, e você corrige se quiser
      setPorte(d.porteSugerido);
      setFormalizacao(d.formalizacaoSugerida);
      await aoSalvarCnpj(d);
    } catch {
      setErroCnpj('Falha de rede. Tente de novo.');
    } finally {
      setBuscandoCnpj(false);
    }
  }

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && aoFechar();
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [aoFechar]);

  const proposta = useMemo(
    () => montarProposta({ marcacoes, porte, formalizacao, desconto, descontoMensal, ignorarTeto, entradaManual, mensalidadeManual }),
    [marcacoes, porte, formalizacao, desconto, descontoMensal, ignorarTeto, entradaManual, mensalidadeManual],
  );

  /*
   * O ramo do lead decide o que aparece na lista. Cardápio com QR Code
   * não se oferece para imobiliária, e uma lista onde metade dos itens
   * não cabe faz a pessoa clicar errado na pressa.
   */
  const ramo = useMemo(() => ramoDaCategoria(lead.category), [lead.category]);
  const [verTudo, setVerTudo] = useState(false);
  // item arquivado (ex.: atendimento automático) só aparece se esta proposta já o tinha marcado
  const visivel = (s: (typeof CATALOGO)[number]) => (!s.arquivado || Boolean(marcacoes[s.id])) && (verTudo || serveAoRamo(s, ramo));
  const escondidos = useMemo(() => CATALOGO.filter((s) => !serveAoRamo(s, ramo)).length, [ramo]);

  /** marca de uma vez tudo o que está à mostra numa família */
  function marcarFamilia(fam: Familia) {
    const ids = CATALOGO.filter((s) => s.familia === fam && visivel(s)).map((s) => s.id);
    const faltaAlgum = ids.some((id) => !marcacoes[id]);
    setMarcacoes((atual) => {
      const novo = { ...atual };
      for (const id of ids) {
        if (faltaAlgum) novo[id] = true;
        else delete novo[id];
      }
      return novo;
    });
  }

  /** liga ou desliga o serviço na proposta */
  function alternar(id: string) {
    setMarcacoes((atual) => {
      const ligando = !atual[id];
      const novo = { ...atual, [id]: ligando };
      if (!ligando) delete novo[id];

      // só níveis alternativos do mesmo serviço se excluem (os três
      // suportes). Produtos diferentes somam: landing mais loja virtual
      // é escopo maior, não escolha entre um e outro.
      if (ligando) {
        for (const conflito of porId(id)?.conflitaCom || []) {
          if (conflito !== id) delete novo[conflito];
        }
      }
      return novo;
    });
  }

  async function salvar() {
    setGuardando(true);
    await aoSalvar({ marcacoes, porte, formalizacao, desconto, descontoMensal, ignorarTeto, entradaManual, mensalidadeManual, fechado, contexto });
    setSalvouAlgumaVez(true);
    setGuardando(false);
  }

  function copiarTexto() {
    navigator.clipboard.writeText(textoDaProposta(lead.name, proposta, lead.previaUrl, contexto));
    setCopiado(true);
    setTimeout(() => setCopiado(false), 2000);
  }

  const nenhumMarcado = Object.values(marcacoes).every((v) => !v);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-tinta/40 p-4" onClick={aoFechar}>
      <div
        className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-[24px] bg-white shadow-[0_24px_60px_rgba(11,11,15,0.25)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* -------------------------------------------------------- topo */}
        <div className="flex items-start justify-between gap-4 border-b border-zinc-200 px-6 py-4">
          <div>
            <h2 className="text-[15px] font-semibold leading-tight tracking-tight">
              Montar proposta — {lead.name}
            </h2>
            <p className="mt-0.5 text-[12px] text-zinc-500">
              Marque o que vai ser oferecido a este comércio. O preço se ajusta sozinho.
            </p>
          </div>
          <button
            onClick={aoFechar}
            className="shrink-0 rounded-full px-2 py-1 text-[18px] leading-none text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-700"
            aria-label="Fechar"
          >
            <X aria-hidden className="h-4 w-4" />
          </button>
        </div>

        {aceite && (
          <div className="flex items-start gap-3 border-b border-emerald-200 bg-emerald-50 px-6 py-3 text-[13px] text-emerald-950">
            <CircleCheck aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
            <p className="leading-snug">
              <b>O cliente aceitou esta proposta online.</b> Aceita por <b>{aceite.nome}</b> em{' '}
              {new Date(aceite.em!).toLocaleString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
              {typeof aceite.entrada === 'number' && (
                <>
                  , no valor de <b>{moeda(aceite.entrada)}</b> de entrada
                  {aceite.mensalidade ? <> + <b>{moeda(aceite.mensalidade)}</b>/mês</> : null}
                </>
              )}
              . Se mudar algo agora, o cliente não aceitou a mudança.
            </p>
          </div>
        )}

        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[1fr_380px]">
          {/* ------------------------------------------------ escolhas */}
          <div className="min-h-0 overflow-auto border-r border-zinc-200 p-6">
            {/* CNPJ */}
            <section className="mb-6 rounded-2xl border border-zinc-200 bg-zinc-50 p-4">
              <h3 className="mb-1 text-[13px] font-bold text-tinta">
                CNPJ do cliente (opcional)
              </h3>
              <p className="mb-3 text-[12px] leading-snug text-zinc-500">
                O Google Maps não traz o CNPJ — ele costuma estar no rodapé do site, na nota ou você
                pergunta na conversa. Com ele, o porte e o regime vêm da Receita em vez do chute.
              </p>

              <div className="flex flex-wrap gap-2">
                <input
                  value={cnpjTexto}
                  onChange={(e) => setCnpjTexto(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && !buscandoCnpj && buscarCnpj()}
                  placeholder="12.345.678/0001-95"
                  inputMode="numeric"
                  aria-label="CNPJ do cliente"
                  className="min-h-[40px] w-52 rounded-full border border-zinc-300 bg-white px-3 text-[13px] tabular-nums outline-none focus:border-roxo-500"
                />
                <button
                  onClick={buscarCnpj}
                  disabled={buscandoCnpj || cnpjTexto.replace(/\D/g, '').length !== 14}
                  className="min-h-[40px] rounded-full bg-tinta px-4 text-[12.5px] font-semibold text-white transition hover:brightness-150 disabled:bg-zinc-300"
                >
                  {buscandoCnpj ? 'Consultando…' : 'Buscar na Receita'}
                </button>
              </div>

              {erroCnpj && <p className="mt-2 text-[12px] text-red-700">{erroCnpj}</p>}

              {dadosCnpj && (
                <div className="mt-3 border-t border-zinc-200 pt-3 text-[12.5px] leading-relaxed text-zinc-700">
                  <p className="font-medium text-tinta">{dadosCnpj.razaoSocial}</p>
                  {dadosCnpj.nomeFantasia && <p className="text-zinc-500">{dadosCnpj.nomeFantasia}</p>}
                  {dadosCnpj.anosDeMercado !== null && (
                    <p className="mt-1">
                      <strong>{dadosCnpj.anosDeMercado} anos de mercado</strong>
                      {dadosCnpj.aberturaEm &&
                        ` (aberta em ${dadosCnpj.aberturaEm.split('-').reverse().join('/')})`}
                    </p>
                  )}
                  {dadosCnpj.atividade && <p className="text-zinc-500">{dadosCnpj.atividade}</p>}
                  {dadosCnpj.irregular ? (
                    <p className="mt-2 rounded-2xl bg-red-50 px-2.5 py-1.5 text-[12px] text-red-800">
                      Situação na Receita: <strong>{dadosCnpj.situacao}</strong>. Empresa fora de atividade
                      não assina contrato — confirme antes de investir tempo.
                    </p>
                  ) : (
                    <p className="mt-2 text-[12px] text-emerald-700">Situação: {dadosCnpj.situacao}</p>
                  )}
                  <p className="mt-2 text-[11.5px] text-zinc-500">
                    Porte e regime abaixo já foram preenchidos por esta consulta. Pode corrigir à mão.
                  </p>
                </div>
              )}
            </section>

            {/* porte */}
            <section className="mb-6">
              <h3 className="mb-1 text-[13px] font-bold text-tinta">
                Porte do cliente
              </h3>
              <p className="mb-3 text-[12px] text-zinc-500">
                É o que mais mexe no preço. Cobrar de uma rede o mesmo que de uma barbearia de uma
                cadeira é perder dinheiro de um lado ou o cliente do outro.
              </p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {(Object.keys(PORTES) as Porte[]).map((p) => (
                  <button
                    key={p}
                    onClick={() => setPorte(p)}
                    className={`rounded-2xl border px-3 py-2.5 text-left transition ${
                      porte === p ? 'border-roxo-600 bg-roxo-50 ring-2 ring-roxo-200' : 'border-zinc-200 hover:border-roxo-300'
                    }`}
                  >
                    <div className="text-[13px] font-semibold">{PORTES[p].titulo}</div>
                    <div className="mt-0.5 text-[10.5px] leading-snug text-zinc-500">{PORTES[p].descricao}</div>
                  </button>
                ))}
              </div>
            </section>

            {/* contexto (reformulação comercial 15/12): o que a pessoa confirmou, nas palavras dela */}
            <section className="mb-6 rounded-[16px] bg-zinc-50 p-3">
              <h3 className="mb-1 text-[13px] font-bold text-tinta">O que a proposta resolve</h3>
              <p className="mb-2 text-[11.5px] leading-snug text-zinc-600">Só o que o cliente confirmou na conversa. Fica vazio se não houver. Aparece no texto copiado e na página da proposta.</p>
              {([
                ['dor', 'A dificuldade, nas palavras do cliente', 'Ex.: "a gente manda as mesmas fotos várias vezes"'],
                ['mudanca', 'O que muda', 'Ex.: galeria por tipo de obra e pedido de orçamento com a cidade'],
                ['exclusoes', 'O que não está incluso', 'Ex.: fotos profissionais, tráfego pago'],
                ['indicador', 'Como vamos acompanhar', 'Ex.: pedidos de orçamento que chegam já com a referência'],
              ] as const).map(([k, rotulo, dica]) => (
                <label key={k} className="mb-2 block">
                  <span className="mb-0.5 block text-[12px] font-semibold text-zinc-700">{rotulo}</span>
                  <textarea
                    value={contexto[k] || ''}
                    onChange={(e) => setContexto((c) => ({ ...c, [k]: e.target.value.slice(0, 400) }))}
                    rows={2}
                    placeholder={dica}
                    className="w-full rounded-[12px] border border-zinc-300 bg-white px-3 py-1.5 text-[12.5px] outline-none focus:border-roxo-500"
                  />
                </label>
              ))}
            </section>

            {/* formalização */}
            <section className="mb-6">
              <h3 className="mb-2 text-[13px] font-bold text-tinta">
                Como a empresa é registrada
              </h3>
              <div className="flex flex-wrap gap-2">
                {(Object.keys(FORMALIZACOES) as Formalizacao[]).map((f) => (
                  <button
                    key={f}
                    onClick={() => setFormalizacao(f)}
                    className={`rounded-full border px-3 py-1.5 text-[12px] transition ${
                      formalizacao === f ? 'border-roxo-600 bg-roxo-600 text-white' : 'border-zinc-300 hover:border-roxo-400'
                    }`}
                  >
                    {FORMALIZACOES[f].titulo}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-[11.5px] leading-relaxed text-zinc-500">{FORMALIZACOES[formalizacao].dica}</p>
            </section>

            {lead.previaUrl && (
              <p className="mb-3 rounded-2xl border border-roxo-200 bg-roxo-50 px-3.5 py-2.5 text-[11.5px] leading-snug text-roxo-900">
                A prévia deste comércio entra na proposta e no texto do WhatsApp:{' '}
                <a
                  href={lead.previaUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline underline-offset-2"
                >
                  {lead.previaUrl.replace(/^https?:\/\//, '')}
                </a>
              </p>
            )}

            <div className="mb-4 rounded-2xl bg-zinc-50 px-3.5 py-2.5 text-[11.5px] text-zinc-600">
              Clique num serviço para incluir na proposta. Clique de novo para tirar.
              {ramo && escondidos > 0 && (
                <span className="mt-1.5 block">
                  Mostrando o que serve para <strong className="font-medium text-zinc-700">{RAMOS[ramo].toLowerCase()}</strong>.{' '}
                  <button
                    onClick={() => setVerTudo((v) => !v)}
                    className="font-medium text-roxo-700 underline underline-offset-2 hover:text-roxo-900"
                  >
                    {verTudo ? 'esconder os de outros ramos' : `ver os outros ${escondidos}`}
                  </button>
                </span>
              )}
            </div>

            {/* serviços */}
            {ORDEM_FAMILIAS.map((fam) => (
              <section key={fam} className="mb-5">
                <div className="flex items-baseline justify-between gap-3">
                  <h3 className="text-[12.5px] font-semibold">{FAMILIAS[fam].titulo}</h3>
                  {fam === 'cortesia' && (
                    <button
                      onClick={() => marcarFamilia('cortesia')}
                      className="shrink-0 text-[11px] font-medium text-roxo-700 underline underline-offset-2 hover:text-roxo-900"
                    >
                      marcar todas
                    </button>
                  )}
                </div>
                <p className="mb-2 text-[11.5px] text-zinc-500">{FAMILIAS[fam].explicacao}</p>

                <div className="space-y-1">
                  {CATALOGO.filter((s) => s.familia === fam && visivel(s)).map((s) => {
                    const incluso = Boolean(marcacoes[s.id]);
                    return (
                      <button
                        key={s.id}
                        onClick={() => alternar(s.id)}
                        aria-pressed={incluso}
                        className={`flex w-full items-start gap-3 rounded-2xl border px-3 py-2 text-left transition ${
                          incluso ? 'border-roxo-300 bg-roxo-50' : 'border-transparent bg-zinc-50 hover:bg-zinc-100'
                        }`}
                      >
                        <span
                          className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border text-[11px] font-bold ${
                            incluso ? 'border-roxo-600 bg-roxo-600 text-white' : 'border-zinc-300 bg-white text-transparent'
                          }`}
                        >
                          {incluso ? <Check aria-hidden className="h-3 w-3" strokeWidth={3} /> : '·'}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className={`block text-[13px] ${incluso ? 'font-medium text-tinta' : 'text-zinc-600'}`}>
                            {s.nome}
                          </span>
                          <span className="block text-[11px] leading-snug text-zinc-500">{s.beneficio}</span>
                        </span>
                        <span className="shrink-0 text-right text-[11.5px] text-zinc-500">
                          {s.preco > 0 ? moeda(s.preco) : 'incluso'}
                          {s.mensal && <span className="block text-[10px]">por mês</span>}
                          {s.brinde && s.preco > 0 && (
                            <span
                              className="block text-[10px] text-roxo-700"
                              title="O cliente vê como cortesia, mas o valor entra no total"
                            >
                              vai como cortesia
                            </span>
                          )}
                          {s.custo > 0 && (
                            <span className="block text-[10px] text-amber-700">custa {moeda(s.custo)}</span>
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>

          {/* ------------------------------------------------- proposta */}
          <div className="min-h-0 overflow-auto bg-zinc-50 p-5">
            {nenhumMarcado ? (
              <p className="mt-8 text-center text-[13px] text-zinc-500">
                Marque ao lado o que vai ser oferecido. O preço aparece aqui.
              </p>
            ) : (
              <>
                <div className="mb-3 rounded-2xl border border-roxo-400 bg-white p-4 ring-2 ring-roxo-100">
                  <h4 className="text-[13px] font-bold text-tinta">
                    Valor da proposta
                  </h4>

                  <PrecoEditavel
                    valor={proposta.entrada}
                    sugerido={proposta.entradaSugerida}
                    manual={entradaManual !== null}
                    aoMudar={setEntradaManual}
                    rotulo="Valor da proposta"
                    className="mt-1.5 text-[28px] font-semibold text-tinta"
                  />
                  {(proposta.mensalidade > 0 || proposta.mensalidadeSugerida > 0 || mensalidadeManual !== null) && (
                    <div className="flex flex-wrap items-baseline gap-1 text-[13px] text-zinc-600">
                      +
                      <PrecoEditavel
                        valor={proposta.mensalidade}
                        sugerido={proposta.mensalidadeSugerida}
                        manual={mensalidadeManual !== null}
                        aoMudar={setMensalidadeManual}
                        rotulo="Valor por mês"
                        className="font-bold"
                      />
                      por mês
                    </div>
                  )}
                  <p className="mt-1 text-[11px] text-zinc-400">Clique no valor para digitar outro.</p>
                  {proposta.anualidade > 0 && (
                    <div className="mt-1 text-[11.5px] leading-snug text-zinc-500">
                      Sem mensalidade: <b className="tabular-nums">{moeda(proposta.anualidade)}</b> por ano a partir do
                      segundo ano. Já vai escrito na proposta do cliente.
                    </div>
                  )}

                  <div className="mt-3 flex flex-wrap gap-x-3 gap-y-0.5 border-t border-zinc-100 pt-3 text-[11.5px] text-zinc-500">
                    <span>{proposta.itens.filter((i) => !i.mensal).length} entregas</span>
                    {proposta.itens.some((i) => i.mensal) && (
                      <span>{proposta.itens.filter((i) => i.mensal).length} mensais</span>
                    )}
                    {proposta.custoUnico > 0 && <span>seu custo {moeda(proposta.custoUnico)}</span>}
                    <span className={proposta.margemEntrada < 200 ? 'font-medium text-amber-700' : ''}>
                      sobra {moeda(proposta.margemEntrada)}
                    </span>
                  </div>

                  {proposta.avisos.map((a, i) => (
                    <p key={i} className="mt-2 rounded-2xl bg-amber-50 px-2.5 py-1.5 text-[11px] leading-snug text-amber-900">
                      {a}
                    </p>
                  ))}
                </div>

                <button
                  onClick={() => setFechado(!fechado)}
                  className={`mb-3 min-h-[40px] w-full rounded-full border text-[12.5px] font-medium transition ${
                    fechado
                      ? 'border-emerald-600 bg-emerald-600 text-white'
                      : 'border-zinc-300 bg-white text-zinc-600 hover:border-emerald-500 hover:text-emerald-700'
                  }`}
                >
                  {fechado ? <><Check aria-hidden className="mr-1 inline h-3.5 w-3.5 align-[-2px]" />o cliente fechou</> : 'marcar como fechado'}
                </button>

                <div className="mt-4 rounded-2xl border border-zinc-200 bg-white p-4">
                  <label className="block text-[13px] font-bold text-tinta">
                    Desconto de fechamento
                  </label>
                  <div className="mt-2 flex items-center gap-3">
                    <input
                      type="range"
                      min={0}
                      max={50}
                      step={1}
                      value={Math.min(50, desconto)}
                      onChange={(e) => setDesconto(Number(e.target.value))}
                      aria-label="Desconto em porcentagem"
                      className="flex-1 accent-roxo-600"
                    />
                    <span className="flex items-center gap-1">
                      <input
                        type="number"
                        inputMode="decimal"
                        min={0}
                        max={90}
                        step={0.5}
                        value={desconto || ''}
                        placeholder="0"
                        onChange={(e) => setDesconto(descontoValido(e.target.value.replace(',', '.')))}
                        aria-label="Digite a porcentagem de desconto"
                        className={`w-[68px] rounded-lg border border-zinc-200 px-2 py-1 text-right text-[13px] font-semibold tabular-nums outline-none focus:border-roxo-500 ${
                          desconto >= 35 ? 'text-red-600' : desconto >= 20 ? 'text-amber-600' : 'text-zinc-700'
                        }`}
                      />
                      <span className="text-[13px] font-semibold text-zinc-500">%</span>
                    </span>
                  </div>
                  <label className="mt-3 flex cursor-pointer items-start gap-2 text-[12px] text-zinc-700">
                    <input
                      type="checkbox"
                      checked={descontoMensal}
                      onChange={(e) => setDescontoMensal(e.target.checked)}
                      className="mt-0.5 h-4 w-4 accent-roxo-600"
                    />
                    <span>
                      <b className="font-semibold text-tinta">Desconto no valor mensal também?</b>
                      <span className="block text-[11px] text-zinc-500">
                        {descontoMensal ? 'O desconto vale para a venda e para a mensalidade.' : 'Só a venda tem desconto; a mensalidade fica cheia.'}
                      </span>
                    </span>
                  </label>
                  <p className="mt-2 text-[11px] leading-snug text-zinc-500">
                    Piso de {moeda(PISO_ABSOLUTO)} e teto de {moeda(tetoDoPorte(porte))} para este porte.
                    O alvo é não sair abaixo de {moeda(ALVO_MINIMO)}.
                  </p>

                  <label className="mt-3 flex cursor-pointer items-start gap-2 border-t border-zinc-100 pt-3 text-[12px] text-zinc-700">
                    <input
                      type="checkbox"
                      checked={ignorarTeto}
                      onChange={(e) => setIgnorarTeto(e.target.checked)}
                      className="mt-0.5 h-4 w-4 accent-roxo-600"
                    />
                    <span>
                      Liberar o teto
                      <span className="block text-[11px] leading-snug text-zinc-500">
                        Para escopo grande de verdade — duas entregas juntas, por exemplo. O piso continua valendo.
                      </span>
                    </span>
                  </label>
                </div>
              </>
            )}
          </div>
        </div>

        {/* ------------------------------------------------------ rodapé */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-200 px-6 py-4">
          <p className="text-[12px] text-zinc-500">
            {!salvouAlgumaVez
              ? 'Salve para liberar o link e o PDF que vão para o cliente.'
              : fechado
                ? 'Cliente fechou — o PDF verde é o documento de confirmação.'
                : 'Se o cliente fechar, marque acima para gerar o documento de confirmação.'}
          </p>
          <div className="flex gap-2">
            <button
              onClick={copiarTexto}
              disabled={nenhumMarcado}
              className="min-h-[44px] rounded-full border border-zinc-300 px-4 text-[13px] font-medium text-zinc-700 transition hover:border-roxo-400 hover:text-roxo-700 disabled:opacity-40"
            >
              {copiado ? 'Copiado!' : 'Copiar texto'}
            </button>
            <button
              onClick={() => {
                navigator.clipboard.writeText(location.origin + linkProposta);
                setCopiadoLink(true);
                setTimeout(() => setCopiadoLink(false), 2000);
              }}
              disabled={!salvouAlgumaVez}
              title={salvouAlgumaVez ? 'Link da proposta para mandar ao cliente' : 'Salve a proposta primeiro'}
              className="min-h-[44px] rounded-full border border-zinc-300 px-4 text-[13px] font-medium text-zinc-700 transition hover:border-roxo-400 hover:text-roxo-700 disabled:opacity-40"
            >
              {copiadoLink ? 'Link copiado!' : 'Copiar link'}
            </button>
            <a
              href={linkProposta}
              target="_blank"
              rel="noopener noreferrer"
              aria-disabled={!salvouAlgumaVez}
              onClick={(e) => { if (!salvouAlgumaVez) e.preventDefault(); }}
              className={`flex min-h-[44px] items-center rounded-full border px-4 text-[13px] font-medium transition ${
                salvouAlgumaVez
                  ? 'border-zinc-300 text-zinc-700 hover:border-roxo-400 hover:text-roxo-700'
                  : 'pointer-events-none border-zinc-200 text-zinc-300'
              }`}
            >
              Ver proposta <ArrowUpRight aria-hidden className="inline h-3.5 w-3.5 align-[-2px]" />
            </a>
            {fechado && (
              <a
                href={`${linkProposta}?fechado=1`}
                target="_blank"
                rel="noopener noreferrer"
                aria-disabled={!salvouAlgumaVez}
                onClick={(e) => { if (!salvouAlgumaVez) e.preventDefault(); }}
                className={`flex min-h-[44px] items-center rounded-full px-4 text-[13px] font-semibold transition ${
                  salvouAlgumaVez
                    ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                    : 'pointer-events-none bg-zinc-200 text-zinc-400'
                }`}
              >
                PDF do fechado <ArrowUpRight aria-hidden className="inline h-3.5 w-3.5 align-[-2px]" />
              </a>
            )}
            <button
              onClick={salvar}
              disabled={guardando}
              className="min-h-[44px] rounded-full bg-tinta px-5 text-[13px] font-semibold text-white transition hover:bg-tinta-70 disabled:opacity-60"
            >
              {guardando ? 'Salvando…' : 'Salvar proposta'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** "1.250,50", "R$ 900" ou "900.5" viram número; vazio ou lixo vira null */
function lerReais(texto: string): number | null {
  let t = texto.replace(/[R$\s]/g, '');
  if (!t) return null;
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/**
 * O preço calculado é uma sugestão. Um clique transforma o número num
 * campo; o que for digitado vale para o link, o PDF e o Financeiro.
 */
function PrecoEditavel({
  valor,
  sugerido,
  manual,
  aoMudar,
  rotulo,
  className,
}: {
  valor: number;
  sugerido: number;
  manual: boolean;
  aoMudar: (v: number | null) => void;
  rotulo: string;
  className?: string;
}) {
  const [editando, setEditando] = useState(false);
  const [texto, setTexto] = useState('');

  function abrir() {
    setTexto(valor > 0 ? valor.toFixed(2).replace('.', ',') : '');
    setEditando(true);
  }

  function confirmar() {
    setEditando(false);
    const n = lerReais(texto);
    // digitar o mesmo número que o sistema sugere é o mesmo que não mexer
    aoMudar(n === null || n === sugerido ? null : n);
  }

  if (editando) {
    return (
      <input
        autoFocus
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        onBlur={confirmar}
        onKeyDown={(e) => {
          if (e.key === 'Enter') confirmar();
          if (e.key === 'Escape') {
            e.stopPropagation();
            setEditando(false);
          }
        }}
        inputMode="decimal"
        aria-label={rotulo}
        placeholder={sugerido > 0 ? sugerido.toFixed(2).replace('.', ',') : '0,00'}
        className={`w-40 rounded-xl border border-roxo-400 bg-white px-2 tabular-nums outline-none ring-2 ring-roxo-100 ${className || ''}`}
      />
    );
  }

  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-2">
      <button
        type="button"
        onClick={abrir}
        title="Clique para digitar outro valor"
        className={`rounded-lg tabular-nums underline decoration-dotted decoration-zinc-300 underline-offset-4 transition hover:bg-roxo-50 hover:decoration-roxo-400 ${className || ''}`}
      >
        {valor > 0 ? moeda(valor) : '—'}
      </button>
      {manual && (
        <span className="text-[11px] font-normal text-zinc-500">
          sugerido {moeda(sugerido)} ·{' '}
          <button
            type="button"
            onClick={() => aoMudar(null)}
            className="font-medium text-roxo-700 underline underline-offset-2 hover:text-roxo-900"
          >
            voltar ao sugerido
          </button>
        </span>
      )}
    </span>
  );
}
