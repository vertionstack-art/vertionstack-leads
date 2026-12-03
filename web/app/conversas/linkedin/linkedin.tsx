'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Copy, ExternalLink, Loader2, Plus, Search, UserPlus, X } from 'lucide-react';
import type { Contato } from '@/lib/linkedin';

/*
 * A tela do LinkedIn (03/12/2026). Cada aba é uma etapa; cada cartão diz o
 * próximo passo e tem os botões para ele. Os textos a IA escreve; "Copiar e
 * abrir" copia o texto e abre o perfil numa aba nova, e você cola e envia lá.
 * Depois você marca aqui o que fez ("Enviei o convite", "Aceitou"...).
 */

/** os mesmos números de lib/linkedin (aqui sem importar o servidor) */
const LIMITE_CONVITE = 300;
const MAX_FOLLOWUPS = 2;

type Aba = 'achar' | 'pronto' | 'convite' | 'conectado' | 'mensagem' | 'conversando' | 'sem_resposta';

const ABAS: { id: Aba; rotulo: string; explica: string }[] = [
  { id: 'achar', rotulo: 'Achar perfil', explica: 'Clique em "Buscar no LinkedIn", ache a pessoa e cole o link do perfil.' },
  { id: 'pronto', rotulo: 'Convidar', explica: 'Gere o convite, clique em "Copiar e abrir", e no LinkedIn: Conectar → Adicionar nota → colar → Enviar.' },
  { id: 'convite', rotulo: 'Aguardando aceite', explica: 'Quando a pessoa aceitar, marque "Aceitou". Sem aceite em 21 dias, dá para encerrar.' },
  { id: 'conectado', rotulo: 'Mandar mensagem', explica: 'Aceitou o convite: mande a primeira mensagem pelo LinkedIn.' },
  { id: 'mensagem', rotulo: 'Follow-up', explica: 'Mensagem enviada. Se a pessoa responder, marque "Respondeu". Sem resposta em 4 dias, o follow-up libera.' },
  { id: 'conversando', rotulo: 'Conversando', explica: 'Respondeu: a empresa já está em Negociando no CRM. Continue por lá.' },
  { id: 'sem_resposta', rotulo: 'Encerrados', explica: 'Contatos encerrados sem resposta. Dá para voltar algum para a fila.' },
];

interface Rascunho {
  texto: string;
  aviso: string | null;
  tipo: 'convite' | 'mensagem' | 'followup';
}

async function api<T = Record<string, unknown>>(corpo: unknown): Promise<T & { ok: boolean; erro?: string }> {
  try {
    const r = await fetch('/api/linkedin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
    return await r.json();
  } catch {
    return { ok: false, erro: 'Sem conexão com o servidor.' } as T & { ok: boolean; erro?: string };
  }
}

const quando = (iso: string) => {
  const dias = Math.floor((Date.now() - new Date(iso).getTime()) / 86400_000);
  return dias <= 0 ? 'hoje' : dias === 1 ? 'ontem' : `há ${dias} dias`;
};

export default function LinkedIn({
  contatos,
  categorias,
  convites,
  tetoDia,
  tetoSemana,
  iaLigada,
}: {
  contatos: Contato[];
  categorias: { categoria: string; empresas: number }[];
  convites: { hoje: number; semana: number };
  tetoDia: number;
  tetoSemana: number;
  iaLigada: boolean;
}) {
  const router = useRouter();
  const [aba, setAba] = useState<Aba>(() => (contatos.some((c) => c.etapa === 'pronto') ? 'pronto' : 'achar'));
  const [ramos, setRamos] = useState<Set<string>>(new Set());
  const [paraTrazer, setParaTrazer] = useState<Set<string>>(new Set());
  const [trazendo, setTrazendo] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [rascunhos, setRascunhos] = useState<Record<number, Rascunho>>({});
  const [ocupado, setOcupado] = useState<Record<number, string>>({});
  const [erros, setErros] = useState<Record<number, string>>({});
  const [perfis, setPerfis] = useState<Record<number, string>>({});
  const [copiado, setCopiado] = useState<number | null>(null);
  const [novoAberto, setNovoAberto] = useState(false);

  // os ramos que aparecem nos contatos, para filtrar (vários de uma vez)
  const ramosDosContatos = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of contatos) m.set(c.categoria || 'Sem categoria', (m.get(c.categoria || 'Sem categoria') || 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1]);
  }, [contatos]);
  const filtrados = contatos.filter((c) => !ramos.size || ramos.has(c.categoria || 'Sem categoria'));
  const daAba = (a: Aba) => filtrados.filter((c) => c.etapa === a);
  const lista = daAba(aba).sort((a, b) => Number(b.vencido) - Number(a.vencido));
  const restamHoje = Math.max(0, Math.min(tetoDia - convites.hoje, tetoSemana - convites.semana));

  const alternar = (s: Set<string>, set: (x: Set<string>) => void, v: string) => {
    const n = new Set(s);
    if (n.has(v)) n.delete(v);
    else n.add(v);
    set(n);
  };
  const marcar = (id: number, o: string | null) => setOcupado((x) => { const n = { ...x }; if (o) n[id] = o; else delete n[id]; return n; });
  const erro = (id: number, e: string | null) => setErros((x) => { const n = { ...x }; if (e) n[id] = e; else delete n[id]; return n; });

  async function trazer() {
    setTrazendo(true);
    setAviso(null);
    const j = await api<{ empresas: number; contatos: number }>({ acao: 'trazer', categorias: [...paraTrazer] });
    setTrazendo(false);
    if (!j.ok) return setAviso(j.erro || 'Não deu certo.');
    setAviso(j.contatos ? `${j.contatos} decisor${j.contatos === 1 ? '' : 'es'} de ${j.empresas} empresa${j.empresas === 1 ? '' : 's'} entraram em "Achar perfil".` : 'Nenhum sócio novo (pessoa física) nessas empresas.');
    setParaTrazer(new Set());
    setAba('achar');
    router.refresh();
  }

  async function escrever(c: Contato, tipo: Rascunho['tipo']) {
    marcar(c.id, 'escrevendo');
    erro(c.id, null);
    const j = await api<{ texto: string; aviso: string | null }>({ acao: 'escrever', id: c.id, tipo });
    marcar(c.id, null);
    if (!j.ok) return erro(c.id, j.erro || 'Não consegui escrever agora.');
    setRascunhos((r) => ({ ...r, [c.id]: { texto: j.texto, aviso: j.aviso, tipo } }));
  }

  async function copiarEAbrir(c: Contato) {
    const r = rascunhos[c.id];
    if (!r || !c.perfilUrl) return;
    try {
      await navigator.clipboard.writeText(r.texto);
      setCopiado(c.id);
    } catch {
      erro(c.id, 'Não consegui copiar sozinho: selecione o texto e copie com Ctrl+C.');
    }
    window.open(c.perfilUrl, '_blank', 'noopener');
  }

  async function andar(c: Contato, passo: string, extra: Record<string, unknown> = {}) {
    marcar(c.id, passo);
    erro(c.id, null);
    const j = await api({ acao: 'andar', id: c.id, passo, ...extra });
    marcar(c.id, null);
    if (!j.ok) return erro(c.id, j.erro || 'Não deu certo.');
    setRascunhos((r) => { const n = { ...r }; delete n[c.id]; return n; });
    setCopiado(null);
    router.refresh();
  }

  const botao = 'inline-flex min-h-[38px] items-center gap-1.5 rounded-full px-4 text-[12.5px] font-bold transition-colors disabled:opacity-50';
  const preto = `${botao} bg-tinta text-white hover:bg-tinta-70`;
  const borda = `${botao} border border-zinc-300 hover:border-tinta`;
  const leve = `${botao} text-zinc-500 hover:text-tinta`;

  /** o texto escrito, editável, com Copiar e abrir e o "Enviei" (função comum, não componente: o cursor não pula) */
  function escrito(c: Contato, enviar: string, rotuloEnviar: string) {
    const r = rascunhos[c.id];
    if (!r) return null;
    const passou = r.tipo === 'convite' && r.texto.length > LIMITE_CONVITE;
    return (
      <div className="mt-3 rounded-[16px] bg-zinc-50 p-3">
        <textarea
          aria-label={`Texto para ${c.nome}`}
          value={r.texto}
          onChange={(e) => setRascunhos((x) => ({ ...x, [c.id]: { ...r, texto: e.target.value } }))}
          rows={r.tipo === 'convite' ? 3 : 4}
          className="w-full resize-y rounded-[12px] border border-zinc-200 bg-white p-3 text-[13.5px] leading-relaxed"
        />
        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11.5px] font-semibold">
          {r.tipo === 'convite' && <span className={passou ? 'text-red-600' : 'text-zinc-400'}>{r.texto.length} de {LIMITE_CONVITE} caracteres</span>}
          {r.aviso && <span className="text-amber-700">{r.aviso}</span>}
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" className={preto} disabled={passou || !r.texto.trim()} onClick={() => copiarEAbrir(c)}>
            {copiado === c.id ? <Check aria-hidden className="h-4 w-4" /> : <Copy aria-hidden className="h-4 w-4" />}
            {copiado === c.id ? 'Copiado, perfil aberto' : 'Copiar e abrir perfil'}
          </button>
          <button type="button" className={borda} disabled={Boolean(ocupado[c.id]) || !r.texto.trim()} onClick={() => andar(c, enviar, { texto: r.texto })}>
            {ocupado[c.id] === enviar ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <Check aria-hidden className="h-4 w-4" />}
            {rotuloEnviar}
          </button>
          <button type="button" className={leve} disabled={Boolean(ocupado[c.id])} onClick={() => escrever(c, r.tipo)}>
            Escrever outro
          </button>
        </div>
      </div>
    );
  }

  function cartao(c: Contato) {
    const ocup = ocupado[c.id];
    return (
      <li key={c.id} className="rounded-[20px] border border-zinc-200 bg-white p-4">
        <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
          <div className="min-w-0 flex-1">
            <p className="text-[14.5px] font-extrabold leading-tight">
              {c.nome}
              {c.cargo && <span className="font-semibold text-zinc-500"> · {c.cargo}</span>}
            </p>
            <p className="mt-0.5 truncate text-[12.5px] font-semibold text-zinc-500">
              {c.empresa}
              {c.categoria ? ` · ${c.categoria}` : ''}
              {c.cidade ? ` · ${c.cidade}` : ''}
            </p>
          </div>
          <div className="flex items-center gap-2 text-[11.5px] font-bold text-zinc-400">
            {c.vencido && <span className="rounded-full bg-manteiga px-2 py-0.5 text-tinta">{c.etapa === 'convite' ? 'pode encerrar' : 'follow-up liberado'}</span>}
            {c.etapa !== 'achar' && c.etapa !== 'pronto' && <span>{quando(c.etapaEm)}</span>}
            {c.perfilUrl && (
              <a href={c.perfilUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-zinc-500 hover:text-tinta">
                perfil <ExternalLink aria-hidden className="h-3 w-3" />
              </a>
            )}
          </div>
        </div>

        {c.ultimoTexto && ['convite', 'conectado', 'mensagem'].includes(c.etapa) && (
          <p className="mt-2 line-clamp-2 rounded-[12px] bg-zinc-50 px-3 py-2 text-[12.5px] text-zinc-600">Último enviado: “{c.ultimoTexto}”</p>
        )}

        {/* ---------------- achar o perfil */}
        {c.etapa === 'achar' && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <a href={c.busca} target="_blank" rel="noopener noreferrer" className={borda}>
              <Search aria-hidden className="h-4 w-4" /> Buscar no LinkedIn
            </a>
            <input
              aria-label={`Link do perfil de ${c.nome}`}
              placeholder="Cole aqui o link do perfil (linkedin.com/in/...)"
              value={perfis[c.id] || ''}
              onChange={(e) => setPerfis((p) => ({ ...p, [c.id]: e.target.value }))}
              className="min-h-[38px] min-w-[240px] flex-1 rounded-full border border-zinc-200 px-4 text-[13px]"
            />
            <button type="button" className={preto} disabled={!perfis[c.id]?.trim() || Boolean(ocup)} onClick={() => andar(c, 'perfil', { perfil: perfis[c.id] })}>
              {ocup === 'perfil' ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : null} Salvar perfil
            </button>
            <button type="button" className={leve} disabled={Boolean(ocup)} onClick={() => andar(c, 'descartar')}>
              Não achei
            </button>
          </div>
        )}

        {/* ---------------- convidar */}
        {c.etapa === 'pronto' && !rascunhos[c.id] && (
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className={preto} disabled={Boolean(ocup) || restamHoje === 0} onClick={() => escrever(c, 'convite')}>
              {ocup === 'escrevendo' ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <UserPlus aria-hidden className="h-4 w-4" />}
              {iaLigada ? 'Escrever convite' : 'Gerar convite de modelo'}
            </button>
            <button type="button" className={leve} disabled={Boolean(ocup)} onClick={() => andar(c, 'descartar')}>
              Descartar
            </button>
          </div>
        )}
        {c.etapa === 'pronto' && escrito(c, 'convite', 'Enviei o convite')}

        {/* ---------------- aguardando aceite */}
        {c.etapa === 'convite' && (
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className={preto} disabled={Boolean(ocup)} onClick={() => andar(c, 'aceitou')}>
              <Check aria-hidden className="h-4 w-4" /> Aceitou
            </button>
            <button type="button" className={borda} disabled={Boolean(ocup)} onClick={() => andar(c, 'respondeu')}>
              Já respondeu
            </button>
            {c.vencido && (
              <button type="button" className={leve} disabled={Boolean(ocup)} onClick={() => andar(c, 'encerrar')}>
                Encerrar (sem aceite)
              </button>
            )}
          </div>
        )}

        {/* ---------------- primeira mensagem */}
        {c.etapa === 'conectado' && !rascunhos[c.id] && (
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className={preto} disabled={Boolean(ocup)} onClick={() => escrever(c, 'mensagem')}>
              {ocup === 'escrevendo' ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : null} Escrever mensagem
            </button>
            <button type="button" className={borda} disabled={Boolean(ocup)} onClick={() => andar(c, 'respondeu')}>
              Já respondeu
            </button>
          </div>
        )}
        {c.etapa === 'conectado' && escrito(c, 'mensagem', 'Enviei a mensagem')}

        {/* ---------------- follow-up */}
        {c.etapa === 'mensagem' && !rascunhos[c.id] && (
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className={preto} disabled={Boolean(ocup)} onClick={() => andar(c, 'respondeu')}>
              <Check aria-hidden className="h-4 w-4" /> Respondeu
            </button>
            {c.vencido && c.followups < MAX_FOLLOWUPS && (
              <button type="button" className={borda} disabled={Boolean(ocup)} onClick={() => escrever(c, 'followup')}>
                {ocup === 'escrevendo' ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : null}
                Escrever {c.followups + 1}º follow-up
              </button>
            )}
            {c.vencido && c.followups >= MAX_FOLLOWUPS && (
              <button type="button" className={leve} disabled={Boolean(ocup)} onClick={() => andar(c, 'encerrar')}>
                Encerrar (sem resposta)
              </button>
            )}
            {!c.vencido && <span className="self-center text-[12px] font-semibold text-zinc-400">Follow-up libera 4 dias depois da última mensagem.</span>}
          </div>
        )}
        {c.etapa === 'mensagem' && escrito(c, 'followup', 'Enviei o follow-up')}

        {c.etapa === 'sem_resposta' && (
          <div className="mt-3">
            <button type="button" className={borda} disabled={Boolean(ocup)} onClick={() => andar(c, 'voltar')}>
              Voltar para Convidar
            </button>
          </div>
        )}

        {erros[c.id] && <p className="mt-2 text-[12.5px] font-semibold text-red-600">{erros[c.id]}</p>}
      </li>
    );
  }

  return (
    <div className="mt-7 grid gap-5">
      {/* ------------------------------------------------ limites e trazer decisores */}
      <section className="grid gap-4 lg:grid-cols-[1fr_auto]">
        <div className="rounded-[24px] border border-zinc-200 bg-white p-5">
          <h2 className="text-[15px] font-extrabold tracking-tight">Trazer decisores</h2>
          <p className="mt-1 text-[12.5px] font-semibold text-zinc-500">
            Os sócios que a Receita registra nas empresas que você já cadastrou. Marque um ou vários ramos (nenhum marcado = todos). Para buscar empresas novas, use
            {' '}<a href="/buscar/cnae" className="underline">Buscar por CNAE</a> e o botão &quot;Cadastrar e levar sócios ao LinkedIn&quot;.
          </p>
          {categorias.length === 0 ? (
            <p className="mt-3 text-[13px] font-semibold text-zinc-500">Nenhuma empresa com sócio esperando. Cadastre empresas pela busca por CNAE.</p>
          ) : (
            <>
              <div className="mt-3 flex max-h-[148px] flex-wrap gap-1.5 overflow-y-auto">
                {categorias.map((c) => (
                  <button
                    key={c.categoria}
                    type="button"
                    aria-pressed={paraTrazer.has(c.categoria)}
                    onClick={() => alternar(paraTrazer, setParaTrazer, c.categoria)}
                    className={`min-h-[32px] rounded-full px-3 text-[12px] font-bold transition-colors ${paraTrazer.has(c.categoria) ? 'bg-tinta text-white' : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200'}`}
                  >
                    {c.categoria} <span className="tabular-nums opacity-60">{c.empresas}</span>
                  </button>
                ))}
              </div>
              <button type="button" className={`${preto} mt-3`} disabled={trazendo} onClick={trazer}>
                {trazendo ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <Plus aria-hidden className="h-4 w-4" />}
                Trazer sócios ({paraTrazer.size ? categorias.filter((c) => paraTrazer.has(c.categoria)).reduce((s, c) => s + c.empresas, 0) : categorias.reduce((s, c) => s + c.empresas, 0)} empresas)
              </button>
            </>
          )}
          <button type="button" className={`${leve} mt-2 px-0`} onClick={() => setNovoAberto((v) => !v)}>
            <UserPlus aria-hidden className="h-4 w-4" /> Adicionar um decisor à mão
          </button>
          {novoAberto && <NovoDecisor aoSalvar={() => { setNovoAberto(false); setAviso('Decisor adicionado.'); router.refresh(); }} />}
          {aviso && <p className="mt-2 text-[12.5px] font-bold text-tinta" aria-live="polite">{aviso}</p>}
        </div>
        <div className="rounded-[24px] bg-ceu p-5 lg:w-[260px]">
          <p className="text-[12px] font-bold text-tinta/70">Convites hoje</p>
          <p className="mt-1 text-[30px] font-extrabold leading-none tabular-nums">
            {convites.hoje}<span className="text-[15px] text-tinta/50"> de {tetoDia}</span>
          </p>
          <p className="mt-2 text-[12px] font-semibold text-tinta/60">
            {convites.semana} de {tetoSemana} nos últimos 7 dias. Passar disso faz o LinkedIn travar os convites da conta.
          </p>
        </div>
      </section>

      {/* ------------------------------------------------ filtro por ramo */}
      {ramosDosContatos.length > 1 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[12px] font-bold text-zinc-500">Ramos:</span>
          {ramosDosContatos.map(([r, n]) => (
            <button
              key={r}
              type="button"
              aria-pressed={ramos.has(r)}
              onClick={() => alternar(ramos, setRamos, r)}
              className={`min-h-[30px] rounded-full px-3 text-[12px] font-bold ${ramos.has(r) ? 'bg-tinta text-white' : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200'}`}
            >
              {r} <span className="tabular-nums opacity-60">{n}</span>
            </button>
          ))}
          {ramos.size > 0 && (
            <button type="button" onClick={() => setRamos(new Set())} className="inline-flex items-center gap-1 text-[12px] font-bold text-zinc-500 hover:text-tinta">
              <X aria-hidden className="h-3.5 w-3.5" /> limpar
            </button>
          )}
        </div>
      )}

      {/* ------------------------------------------------ etapas */}
      <nav aria-label="Etapas" className="flex flex-wrap gap-1.5 rounded-[20px] bg-zinc-100 p-1.5">
        {ABAS.map((a) => {
          const n = daAba(a.id).length;
          const vencidos = daAba(a.id).filter((c) => c.vencido).length;
          return (
            <button
              key={a.id}
              type="button"
              aria-current={aba === a.id ? 'page' : undefined}
              onClick={() => setAba(a.id)}
              className={`inline-flex min-h-[38px] items-center gap-2 rounded-full px-4 text-[13px] font-extrabold transition-colors ${aba === a.id ? 'bg-tinta text-white' : 'text-zinc-600 hover:text-tinta'}`}
            >
              {a.rotulo}
              <span className={`tabular-nums text-[12px] ${aba === a.id ? 'text-white/70' : 'text-zinc-400'}`}>{n}</span>
              {vencidos > 0 && <span className="h-2 w-2 rounded-full bg-amber-400" aria-label={`${vencidos} com próximo passo liberado`} />}
            </button>
          );
        })}
      </nav>
      <p className="-mt-2 text-[12.5px] font-semibold text-zinc-500">{ABAS.find((a) => a.id === aba)?.explica}</p>
      {aba === 'pronto' && restamHoje === 0 && (
        <p className="-mt-2 rounded-[14px] bg-manteiga px-4 py-2 text-[12.5px] font-bold">Chegou ao limite de convites. Amanhã libera de novo.</p>
      )}

      {lista.length === 0 ? (
        <p className="rounded-[20px] border border-dashed border-zinc-300 p-6 text-center text-[13px] font-semibold text-zinc-500">Ninguém nesta etapa{ramos.size ? ' com esses ramos' : ''}.</p>
      ) : (
        <ul className="grid gap-2.5">
          {lista.slice(0, 120).map((c) => cartao(c))}
        </ul>
      )}
    </div>
  );
}

/** decisor achado à mão: escolhe a empresa (já cadastrada ou nova), nome, cargo e perfil */
function NovoDecisor({ aoSalvar }: { aoSalvar: () => void }) {
  const [empresa, setEmpresa] = useState('');
  const [achadas, setAchadas] = useState<{ id: string; nome: string; cidade: string | null }[]>([]);
  const [escolhida, setEscolhida] = useState<{ id: string; nome: string } | null>(null);
  const [cidade, setCidade] = useState('');
  const [nome, setNome] = useState('');
  const [cargo, setCargo] = useState('');
  const [perfil, setPerfil] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  async function procurar(q: string) {
    setEmpresa(q);
    setEscolhida(null);
    if (q.trim().length < 2) return setAchadas([]);
    const r = await fetch('/api/linkedin?q=' + encodeURIComponent(q.trim())).then((x) => x.json()).catch(() => ({ empresas: [] }));
    setAchadas(r.empresas || []);
  }

  async function salvar() {
    setSalvando(true);
    setErro(null);
    const j = await api({ acao: 'novo', leadId: escolhida?.id, empresa: escolhida ? undefined : empresa, cidade, nome, cargo, perfil });
    setSalvando(false);
    if (!j.ok) return setErro(j.erro || 'Não deu certo.');
    aoSalvar();
  }

  const campo = 'min-h-[38px] rounded-full border border-zinc-200 px-4 text-[13px]';
  return (
    <div className="mt-2 grid gap-2 rounded-[16px] bg-zinc-50 p-3 sm:grid-cols-2">
      <div className="relative sm:col-span-2">
        <input aria-label="Empresa" placeholder="Empresa (procure uma cadastrada ou escreva uma nova)" value={escolhida ? escolhida.nome : empresa} onChange={(e) => procurar(e.target.value)} className={`${campo} w-full`} />
        {!escolhida && achadas.length > 0 && (
          <ul className="absolute z-10 mt-1 w-full overflow-hidden rounded-[14px] border border-zinc-200 bg-white shadow-lg">
            {achadas.map((a) => (
              <li key={a.id}>
                <button type="button" onClick={() => { setEscolhida(a); setAchadas([]); }} className="w-full px-4 py-2 text-left text-[13px] hover:bg-zinc-50">
                  {a.nome}{a.cidade ? <span className="text-zinc-400"> · {a.cidade}</span> : null}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {!escolhida && <input aria-label="Cidade da empresa" placeholder="Cidade (empresa nova)" value={cidade} onChange={(e) => setCidade(e.target.value)} className={campo} />}
      <input aria-label="Nome da pessoa" placeholder="Nome da pessoa" value={nome} onChange={(e) => setNome(e.target.value)} className={campo} />
      <input aria-label="Cargo" placeholder="Cargo (sócio, diretor...)" value={cargo} onChange={(e) => setCargo(e.target.value)} className={campo} />
      <input aria-label="Link do perfil" placeholder="Link do perfil (opcional)" value={perfil} onChange={(e) => setPerfil(e.target.value)} className={campo} />
      <div className="flex items-center gap-2 sm:col-span-2">
        <button type="button" disabled={salvando || !nome.trim() || !(escolhida || empresa.trim())} onClick={salvar} className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-tinta px-4 text-[12.5px] font-bold text-white disabled:opacity-50">
          {salvando ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <Check aria-hidden className="h-4 w-4" />} Salvar decisor
        </button>
        {erro && <span className="text-[12.5px] font-semibold text-red-600">{erro}</span>}
      </div>
    </div>
  );
}
