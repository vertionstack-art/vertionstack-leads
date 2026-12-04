/**
 * Quanto um lead vale a sua próxima hora de trabalho.
 *
 * A lista bruta da extensão trata todo comércio igual, e não é. Uma
 * barbearia com 400 avaliações e o site fora do ar não é o mesmo lead que
 * um salão recém-aberto com três avaliações e nenhuma presença — o
 * primeiro tem caixa, tem urgência e já acredita em site; o segundo mal
 * sabe se vai existir no ano que vem.
 *
 * O peso maior não é a ausência de site: é **site quebrado**. Quem tem um
 * site fora do ar já pagou por um uma vez, ou seja, já está convencido do
 * produto, e hoje está perdendo cliente sem saber. Não há venda mais fácil
 * que essa. Quem nunca teve site pode simplesmente não querer, e aí a
 * conversa começa do zero.
 *
 * Os motivos não existem para enfeitar a tela: cada um é uma frase que se
 * usa na abordagem. "410 avaliações" é o argumento, não o enfeite.
 */

import type { Lead } from './db';
import { ramoDaCategoria } from './catalogo';

export type Nivel = 'quente' | 'morno' | 'frio';

export interface Temperatura {
  /** 0 a 100 */
  pontos: number;
  nivel: Nivel;
  rotulo: string;
  /** por que vale a pena — serve de argumento na conversa */
  motivos: string[];
  /** o que pesa contra, para você não perder tempo */
  freios: string[];
}

/**
 * Peso 1 — o que existe hoje de presença digital. Vale até 35.
 *
 * Site quebrado ganha de tudo. O dono está pagando hospedagem de algo que
 * não abre, ou tem uma tela vermelha de "site não seguro" espantando quem
 * chega pelo Google. É problema com data de hoje, e problema com data
 * vende; falta de site é problema sem data.
 */
function pesoPresenca(lead: Lead): { pontos: number; motivo: string | null } {
  switch (lead.siteStatus) {
    case 'fora_do_ar':
      return { pontos: 35, motivo: 'O site cadastrado não abre — e o dono provavelmente não sabe disso.' };
    case 'certificado_vencido':
      return { pontos: 33, motivo: 'O navegador mostra aviso vermelho antes de deixar entrar no site dele.' };
    case 'em_construcao':
      return { pontos: 29, motivo: 'O site existe mas está vazio: passa impressão de negócio fechado.' };
    case 'sem_https':
      return { pontos: 16, motivo: 'O site aparece como "não seguro" na barra do navegador.' };
    case 'virou_social':
      return { pontos: 25, motivo: 'O que está no Google como site leva para uma rede social.' };
    case 'encurtador':
      return { pontos: 24, motivo: 'O que está no Google como site é só um link encurtado, não um site próprio.' };
  }

  // site no ar com nota baixa (lib/nota-site): quanto pior a nota, mais pontos
  if (lead.siteStatus === 'ok' && lead.siteNota !== null && lead.siteNota !== undefined && lead.siteNota <= 6) {
    const primeiro = lead.siteAvaliacao?.problemas?.[0]?.texto;
    return {
      pontos: Math.round(10 + (6 - lead.siteNota) * 2.5),
      motivo: `Tem site no ar, mas fraco: nota ${String(lead.siteNota).replace('.', ',')} de 10${primeiro ? ` (${primeiro.charAt(0).toLowerCase() + primeiro.slice(1)})` : ''}.`,
    };
  }

  switch (lead.websiteKind) {
    case 'marketplace':
      return { pontos: 26, motivo: 'Depende de plataforma de terceiro e paga comissão por cliente.' };
    case 'social':
      return { pontos: 24, motivo: 'Só tem rede social: audiência alugada, que some se a conta cair.' };
    case 'weak':
      return { pontos: 22, motivo: 'Usa construtor grátis — lento, com endereço esquisito e sem identidade.' };
    case 'none':
      return { pontos: 20, motivo: 'Não tem nenhum site: quem procura o serviço na região acha o concorrente.' };
  }

  return { pontos: 0, motivo: null };
}

/**
 * Peso 2 — movimento comprovado. Vale até 25.
 *
 * Avaliação é o único sinal de caixa que o Maps entrega. Quem juntou
 * centenas delas atende gente todo dia há anos, e tem de onde tirar
 * setecentos reais. Quem tem três, não tem — e site nenhum resolve isso.
 */
function pesoMovimento(n: number | null): { pontos: number; motivo: string | null; freio: string | null } {
  const r = n ?? 0;
  if (r >= 300) return { pontos: 25, motivo: `${r} avaliações no Google: movimento forte e caixa provável.`, freio: null };
  if (r >= 150) return { pontos: 22, motivo: `${r} avaliações: negócio estabelecido.`, freio: null };
  if (r >= 80) return { pontos: 18, motivo: `${r} avaliações: tem clientela formada.`, freio: null };
  if (r >= 30) return { pontos: 13, motivo: `${r} avaliações: movimento razoável.`, freio: null };
  if (r >= 10) return { pontos: 7, motivo: null, freio: null };
  if (r >= 3) return { pontos: 3, motivo: null, freio: 'Poucas avaliações — pode ser negócio novo ou parado.' };
  return { pontos: 0, motivo: null, freio: 'Quase sem avaliação: talvez nem esteja funcionando direito.' };
}

/**
 * Peso 3 — reputação. Vale até 15.
 *
 * Nota alta sem site é o melhor cenário que existe: o negócio é bom, as
 * pessoas gostam, e nada disso aparece para quem procura no Google. Já
 * nota baixa é freio, não trampolim — o problema dele não é o site, e
 * vender site para quem está perdendo cliente por atendimento ruim é
 * vender a coisa errada.
 */
function pesoReputacao(nota: number | null, avaliacoes: number | null): {
  pontos: number;
  motivo: string | null;
  freio: string | null;
} {
  if (nota === null) return { pontos: 2, motivo: null, freio: null };
  const n = nota.toFixed(1).replace('.', ',');

  /*
   * Nota sem volume não é reputação, é acaso: cinco estrelas dadas por
   * quatro pessoas costumam ser parentes. Sem pelo menos dez avaliações a
   * nota quase não pontua, senão comércio recém-aberto sobe na lista na
   * frente de quem tem trezentas avaliações e caixa de verdade.
   */
  if ((avaliacoes ?? 0) < 10) return { pontos: 3, motivo: null, freio: null };

  if (nota >= 4.7) return { pontos: 15, motivo: `${n} estrelas: reputação excelente que hoje não tem onde ser mostrada.`, freio: null };
  if (nota >= 4.3) return { pontos: 12, motivo: `${n} estrelas: boa reputação, pronta para usar no site.`, freio: null };
  if (nota >= 4.0) return { pontos: 8, motivo: null, freio: null };
  if (nota >= 3.5) return { pontos: 3, motivo: null, freio: null };

  // nota ruim só conta como freio quando há avaliação suficiente para significar algo
  return {
    pontos: 0,
    motivo: null,
    freio: (avaliacoes ?? 0) >= 10 ? `${n} estrelas: o problema dele é o atendimento, não o site.` : null,
  };
}

/**
 * Peso 4 — Instagram sem site. Vale até 12.
 *
 * Quem mantém Instagram já entende que presença digital traz cliente, já
 * gasta tempo com isso e não precisa ser convencido do começo. Falta só o
 * canal que é dele. É a conversa mais curta da lista.
 */
function pesoInstagram(lead: Lead): { pontos: number; motivo: string | null } {
  if (!lead.instagram) return { pontos: 0, motivo: null };
  if (lead.websiteKind === 'site') return { pontos: 5, motivo: null };
  return {
    pontos: 12,
    motivo: 'Cuida do Instagram mas não tem site próprio: já entende o valor, só falta o canal dele.',
  };
}

/**
 * Peso 6 — perfil do Google largado. Vale até 5.
 *
 * Só conta para quem veio da busca do Google (fotosGoogle preenchido): sem
 * foto nenhuma, quem acha o comércio no Maps não vê nem a fachada; sem
 * horário, não sabe se está aberto. É argumento concreto para a conversa e
 * sinal de que ninguém cuida da presença digital dele.
 */
function pesoPerfil(lead: Lead): { pontos: number; motivo: string | null } {
  if (lead.fotosGoogle === null || lead.fotosGoogle === undefined) return { pontos: 0, motivo: null };
  const semFoto = lead.fotosGoogle === 0;
  const semHorario = !lead.hours;
  if (semFoto && semHorario) return { pontos: 5, motivo: 'O perfil no Google não tem foto nem horário de funcionamento: ninguém cuida da presença digital dele.' };
  if (semFoto) return { pontos: 4, motivo: 'O perfil no Google não tem nenhuma foto: quem procura não vê nem a fachada.' };
  if (semHorario) return { pontos: 3, motivo: 'O perfil no Google está sem horário de funcionamento.' };
  return { pontos: 0, motivo: null };
}

/**
 * Peso 1 para quem não vende site (lib/ofertas): a dor que importa é outra.
 * Vale até 35, como a presença dos sites, para as escalas baterem.
 */
function pesoDaOferta(lead: Lead): { pontos: number; motivo: string | null } {
  const avaliacoes = lead.reviews ?? 0;
  switch (lead.oferta) {
    case 'social':
      if (!lead.instagram) {
        return avaliacoes >= 50
          ? { pontos: 35, motivo: `Não achamos Instagram, mesmo com ${avaliacoes} avaliações: tem clientela e ninguém mostrando o trabalho.` }
          : { pontos: 28, motivo: 'Não achamos Instagram dele no Google, no site nem no Linktree.' };
      }
      return { pontos: 8, motivo: null };
    case 'trafego':
      if (lead.websiteKind === 'site' && lead.semAnuncio) return { pontos: 35, motivo: 'O site não tem pixel do Meta nem tag do Google: não anuncia, ou anuncia sem medir resultado.' };
      if (lead.websiteKind !== 'site') return { pontos: 22, motivo: 'Tem movimento e nenhum site: dá para começar com anúncio direto para o WhatsApp.' };
      return { pontos: 6, motivo: null };
    case 'design':
      if ((lead.fotosGoogle ?? 0) === 0) return { pontos: 32, motivo: 'O perfil no Google não tem nenhuma foto: a primeira impressão hoje é nenhuma.' };
      if ((lead.fotosGoogle ?? 0) < 3) return { pontos: 26, motivo: `Só ${lead.fotosGoogle} foto(s) no perfil do Google.` };
      if (['none', 'social', 'weak'].includes(lead.websiteKind)) return { pontos: 24, motivo: 'Sem site próprio: a marca não tem onde aparecer do jeito certo.' };
      return { pontos: 8, motivo: null };
    case 'empresas':
      return avaliacoes >= 100
        ? { pontos: 32, motivo: `${avaliacoes} avaliações: empresa com movimento para precisar de apoio profissional.` }
        : { pontos: 22, motivo: 'Empresa ativa, com clientela formada.' };
    default:
      return { pontos: 18, motivo: null };
  }
}

/** Peso 5 — ramos onde o que eu vendo resolve dor conhecida. Vale até 8. */
function pesoRamo(lead: Lead): { pontos: number; motivo: string | null } {
  const ramo = ramoDaCategoria(lead.category);
  switch (ramo) {
    case 'beleza':
    case 'saude':
    case 'fitness':
      return { pontos: 8, motivo: 'Ramo de agendamento: horário marcado sozinho é dor que o dono sente toda semana.' };
    case 'alimentacao':
      return { pontos: 7, motivo: 'Ramo de cardápio e pedido: o retorno aparece rápido e ele percebe.' };
    case 'servicos':
      return { pontos: 6, motivo: null };
    case 'imobiliario':
    case 'varejo':
    case 'turismo':
      return { pontos: 5, motivo: null };
    default:
      return { pontos: 3, motivo: null };
  }
}

/**
 * Leads da Receita (busca por CNAE e lista de CNPJ) não têm avaliação nem
 * estrela do Google: com os pesos 2 e 3 zerados, todos saíam frios (pedido
 * do Lucas, 04/12/2026). No lugar deles entra o que o cadastro da Receita
 * diz da empresa, valendo os mesmos 40 pontos: tempo de mercado, capital
 * social, porte e sócios. Ainda não há resposta suficiente desses leads para
 * calibrar (13 abordados, nenhuma resposta até 04/12): os pesos são de
 * bom senso, e o Placar por fonte é onde conferir depois.
 */
interface Receita {
  anosDeMercado?: number | null;
  capitalSocial?: number | null;
  porteSugerido?: string | null;
  mei?: boolean;
  irregular?: boolean;
  situacao?: string | null;
  email?: string | null;
  socios?: unknown[];
}

function receitaDo(lead: Lead): Receita | null {
  let v: unknown = lead.cnpj;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      return null;
    }
  }
  return v && typeof v === 'object' ? (v as Receita) : null;
}

const EMAIL_GRATIS = /@(gmail|hotmail|outlook|yahoo|bol|uol|live|icloud|terra|ig|globo|msn|me)\./i;

function pesoEmpresa(r: Receita): { pontos: number; motivos: string[]; freios: string[] } {
  const motivos: string[] = [];
  const freios: string[] = [];
  let pontos = 0;

  // tempo de mercado (até 15): empresa recém-aberta também é momento bom, porque está montando a presença agora
  const anos = r.anosDeMercado;
  if (anos !== null && anos !== undefined) {
    if (anos >= 10) { pontos += 15; motivos.push(`${anos} anos de empresa: negócio consolidado.`); }
    else if (anos >= 3) { pontos += 12; motivos.push(`${anos} anos de empresa: já passou da fase de risco.`); }
    else if (anos >= 1) pontos += 7;
    else { pontos += 10; motivos.push('Abriu há menos de 1 ano: está montando a presença agora.'); }
  }

  // capital social (até 15): o único sinal de dinheiro que a Receita dá
  const cap = r.capitalSocial ?? 0;
  const reais = cap.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
  if (cap >= 100_000) { pontos += 15; motivos.push(`Capital social de ${reais}: tem fôlego para investir.`); }
  else if (cap >= 50_000) { pontos += 12; motivos.push(`Capital social de ${reais}.`); }
  else if (cap >= 20_000) pontos += 8;
  else if (cap >= 10_000) pontos += 5;
  else if (cap >= 5_000) pontos += 2;
  else freios.push(cap > 0 ? `Capital social baixo (${reais}): pode não ter verba agora.` : 'Sem capital social informado.');

  // porte e sócios (até 10)
  if (r.porteSugerido === 'pequena' || r.porteSugerido === 'media') { pontos += 6; motivos.push('Pequena empresa, não microempresa: fatura mais.'); }
  if (r.mei) freios.push('É MEI: faturamento limitado.');
  const socios = r.socios?.length ?? 0;
  if (socios >= 2) { pontos += 4; motivos.push(`${socios} sócios no quadro.`); }

  return { pontos, motivos, freios };
}

const ROTULOS: Record<Nivel, string> = {
  quente: 'Quente',
  morno: 'Morno',
  frio: 'Frio',
};

export function temperaturaDoLead(lead: Lead): Temperatura {
  const motivos: string[] = [];
  const freios: string[] = [];

  const vendeSite = !lead.oferta || lead.oferta === 'sites';
  const presenca = vendeSite ? pesoPresenca(lead) : pesoDaOferta(lead);
  const receita = ['cnae', 'cnpj'].includes(lead.origem) && (lead.reviews ?? 0) === 0 ? receitaDo(lead) : null;
  const empresa = receita ? pesoEmpresa(receita) : null;
  // lead da Receita: tempo, capital e porte tomam o lugar de avaliações e estrelas (que ele não tem)
  const movimento = empresa ? { pontos: empresa.pontos, motivo: null, freio: null } : pesoMovimento(lead.reviews);
  const reputacao = empresa ? { pontos: 0, motivo: null, freio: null } : pesoReputacao(lead.rating, lead.reviews);

  /*
   * "Sem site" num lead da Receita é só o que não foi conferido. E-mail com
   * domínio próprio (@empresa.com.br) quase sempre tem site no mesmo
   * endereço: aí a falta de site deixa de contar como argumento.
   */
  const dominio = receita?.email && !EMAIL_GRATIS.test(receita.email) ? receita.email.split('@')[1]?.toLowerCase() : null;
  if (vendeSite && dominio && lead.websiteKind === 'none') {
    presenca.pontos = 6;
    presenca.motivo = null;
  }
  const insta = vendeSite ? pesoInstagram(lead) : { pontos: 0, motivo: null };
  const ramo = pesoRamo(lead);
  const perfil = pesoPerfil(lead);
  const contato = lead.phone ? 5 : 0;

  for (const m of [presenca.motivo, movimento.motivo, reputacao.motivo, insta.motivo, perfil.motivo, ramo.motivo]) {
    if (m) motivos.push(m);
  }
  for (const f of [movimento.freio, reputacao.freio]) {
    if (f) freios.push(f);
  }
  if (empresa) {
    motivos.splice(1, 0, ...empresa.motivos);
    freios.push(...empresa.freios);
    if (dominio && vendeSite && lead.websiteKind === 'none') freios.push(`Usa e-mail @${dominio}: deve ter site nesse endereço. Confira antes de dizer que não tem.`);
  }

  let pontos = Math.min(100, presenca.pontos + movimento.pontos + reputacao.pontos + insta.pontos + perfil.pontos + ramo.pontos + contato);

  /*
   * Sem telefone o lead não é frio, é inalcançável: por melhor que seja o
   * negócio, não há por onde começar a conversa hoje. Corta pela metade em
   * vez de zerar, porque o número ainda pode ser achado no Instagram.
   */
  if (!lead.phone) {
    pontos = Math.round(pontos / 2);
    freios.push('Sem telefone cadastrado — procure o contato no Instagram antes.');
  }

  /*
   * Tem site próprio cadastrado — mas "cadastrado" e "funcionando" são
   * coisas diferentes, e a diferença vale muito.
   *
   * Com a verificação feita e o site de pé, falta a dor que sustenta a
   * conversa: o lead cai de verdade, senão comércio grande e bem resolvido
   * apareceria na frente de oportunidade real.
   *
   * Sem verificação, o que existe é desconhecimento, não boa notícia. O
   * endereço no Google pode estar morto há um ano. Aí o corte é leve e o
   * freio vira instrução: rode o Conferir sites antes de descartar. Foi
   * exatamente o caso de uma barbearia com 410 avaliações que apareceu
   * como fria só porque ninguém tinha conferido o site dela ainda.
   */
  if (vendeSite && presenca.pontos === 0) {
    if (lead.siteVerificadoEm) {
      pontos = Math.round(pontos * 0.55);
      freios.push('Site próprio conferido e no ar. Só aborde com uma observação concreta sobre o que falta nele.');
    } else {
      pontos = Math.round(pontos * 0.85);
      freios.push('Tem site cadastrado, mas ninguém conferiu ainda — rode o "Conferir sites" antes de descartar.');
    }
  }

  // empresa baixada, suspensa ou inapta na Receita não compra nada
  if (receita?.irregular) {
    pontos = Math.round(pontos * 0.3);
    freios.push(`Situação na Receita: ${String(receita.situacao || 'irregular').toLowerCase()}.`);
  }

  pontos = Math.max(0, Math.min(100, pontos));
  /*
   * Lead da Receita tem teto mais baixo (sem estrela, sem Instagram, sem
   * perfil do Google para pontuar) e todos começam com o mesmo "sem site"
   * não conferido. Com os cortes do Google, 81% saíam mornos e a cor não
   * separava ninguém (medido em 04/12 nos 352 leads de CNAE). Os cortes
   * daqui deixam ~15% quentes e metade fria.
   */
  const [corteQuente, corteMorno] = empresa ? [55, 45] : [62, 38];
  const nivel: Nivel = pontos >= corteQuente ? 'quente' : pontos >= corteMorno ? 'morno' : 'frio';

  return { pontos, nivel, rotulo: ROTULOS[nivel], motivos, freios };
}

/** classes de cor por nível, para a tabela e o cartão usarem o mesmo tom */
export const CLASSE_NIVEL: Record<Nivel, string> = {
  quente: 'bg-rosa text-red-900 ring-red-200',
  morno: 'bg-manteiga text-amber-900 ring-amber-200',
  frio: 'bg-lavanda text-roxo-900 ring-roxo-200',
};
