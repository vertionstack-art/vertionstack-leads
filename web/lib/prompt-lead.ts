/**
 * Monta o prompt de abordagem de um lead, para colar no ChatGPT.
 *
 * A parte que faz diferença é o diagnóstico: o argumento de venda para quem
 * só tem Instagram não tem nada a ver com o argumento para quem tem um site
 * fora do ar — esse segundo geralmente nem sabe que está pagando por algo
 * quebrado, e é a conversa mais fácil que existe. Por isso o prompt monta um
 * bloco de situação diferente para cada caso, em vez de despejar os campos
 * do banco e esperar que a IA adivinhe o ângulo.
 */

import { PRINCIPIOS } from './filosofia-comercial';
import type { Lead } from './db';

interface Angulo {
  resumo: string;
  porQueDoi: string;
  cuidado: string;
}

/** o diagnóstico e o gancho de conversa, conforme o que foi encontrado */
function anguloDoLead(lead: Lead): Angulo {
  // o resultado da verificação vale mais que a classificação original:
  // ele diz o que acontece quando alguém realmente tenta abrir o site
  switch (lead.siteStatus) {
    case 'fora_do_ar':
      return {
        resumo: `Tem um site cadastrado no Google (${lead.website}), mas ele NÃO ABRE. ${lead.siteDetalhe || ''}`.trim(),
        porQueDoi:
          'Todo cliente que busca no Google e clica no site cai numa página de erro. ' +
          'O dono provavelmente não sabe disso — quem descobre é o cliente, e ele vai embora para o concorrente. ' +
          'Pode ser domínio que venceu, hospedagem que parou de ser paga ou empresa que sumiu.',
        cuidado:
          'Avise sem constranger. O dono pode ter sido abandonado por quem fez o site, ou estar pagando ' +
          'mensalidade por algo que não existe mais. Chegue como quem avisa de um problema, não como quem vende.',
      };

    case 'certificado_vencido':
      return {
        resumo: `O site (${lead.website}) está com o certificado de segurança vencido.`,
        porQueDoi:
          'O navegador mostra uma tela vermelha de "site não seguro" antes de deixar entrar. ' +
          'A maioria das pessoas desiste ali. Na prática o site existe mas está invisível.',
        cuidado: 'Peça para ele mesmo abrir o site no celular. Ver o aviso vermelho vale mais que qualquer explicação.',
      };

    case 'em_construcao':
      return {
        resumo: `O endereço cadastrado (${lead.website}) abre, mas não tem conteúdo. ${lead.siteDetalhe || ''}`.trim(),
        porQueDoi:
          'É uma página vazia ou de "em construção". Quem chega tem a impressão de negócio abandonado — ' +
          'pior do que não ter site nenhum.',
        cuidado: 'Talvez tenham começado um site e nunca terminado. Descubra o que aconteceu antes de propor.',
      };

    case 'virou_social':
      return {
        resumo: `O que está cadastrado como site (${lead.website}) na verdade leva para uma rede social.`,
        porQueDoi:
          'Não é um endereço próprio. Some se a plataforma bloquear a conta, não aparece direito nas buscas do Google ' +
          'e não dá para ter catálogo, orçamento ou agendamento como se fosse dele.',
        cuidado: 'Não critique a rede social — ela funciona para eles. Posicione o site como o que falta, não como substituto.',
      };

    case 'encurtador':
      return {
        resumo: `O que está cadastrado como site (${lead.website}) é só um link encurtado, não um site próprio.`,
        porQueDoi:
          'Link encurtado não tem o nome do negócio, não aparece nas buscas do Google e passa desconfiança para quem clica ' +
          'sem saber para onde vai.',
        cuidado: 'Não afirme para onde o link leva (a ferramenta não conseguiu confirmar). Fale do que falta: um endereço com o nome deles.',
      };

    case 'sem_https':
      return {
        resumo: `O site (${lead.website}) funciona, mas sem HTTPS.`,
        porQueDoi:
          'O navegador marca como "não seguro" na barra de endereço. Passa desconfiança, ' +
          'e o Google rebaixa esse tipo de site nos resultados.',
        cuidado: 'É um problema pequeno e barato de resolver. Use como porta de entrada para uma conversa maior.',
      };
  }

  // site no ar com nota baixa: os problemas foram medidos, não suposições
  if (lead.siteStatus === 'ok' && lead.siteNota !== null && lead.siteNota !== undefined && lead.siteNota <= 6) {
    const probs = (lead.siteAvaliacao?.problemas || []).map((p) => p.texto).join('; ');
    return {
      resumo: `Tem site no ar (${lead.website}), mas fraco: nota ${String(lead.siteNota).replace('.', ',')} de 10 medida pela ferramenta. ${probs ? `Problemas achados: ${probs}.` : ''}`.trim(),
      porQueDoi:
        'O site existe, mas trabalha contra: sem um jeito rápido de chamar (WhatsApp, telefone, orçamento) ' +
        'o cliente que chega pelo Google vai para o concorrente que responde primeiro.',
      cuidado:
        'Ele já pagou por um site e pode gostar dele. Fale do problema como observação ("reparei que..."), nunca chame o site de ruim. ' +
        '"Não achei" no HTML não prova que não existe: se for afirmar, peça para ele conferir.',
    };
  }

  // sem verificação conclusiva, vale a classificação da presença digital
  switch (lead.websiteKind) {
    case 'none':
      return {
        resumo: 'Não tem site nenhum. Só a ficha do Google Maps.',
        porQueDoi:
          'Quem procura por esse tipo de serviço na região encontra os concorrentes que têm site, não ele. ' +
          'Ele depende de quem já passa na porta ou de indicação.',
        cuidado:
          'Não presuma que ele quer site "porque é moderno". Descubra como os clientes chegam hoje e onde está o gargalo.',
      };

    case 'social':
      return {
        resumo: `Só tem rede social cadastrada como site (${lead.website}).`,
        porQueDoi:
          'A audiência é alugada: depende do algoritmo e some se a conta cair. ' +
          'Não aparece bem no Google, e não dá para ter orçamento, catálogo ou agendamento próprio.',
        cuidado:
          'Se o Instagram vai bem, ele vai dizer que não precisa de site. Não brigue com isso — ' +
          'mostre o site como o lugar para onde o Instagram manda as pessoas.',
      };

    case 'marketplace':
      return {
        resumo: `A presença digital dele é uma plataforma de terceiro (${lead.website}).`,
        porQueDoi:
          'Ele paga comissão por cliente e não é dono da relação. A plataforma tem os dados, ele não. ' +
          'Se as regras ou as taxas mudarem, ele não tem para onde correr.',
        cuidado:
          'A plataforma traz cliente de verdade — não peça para largar. O ângulo é o canal próprio ao lado, ' +
          'onde a margem é inteira dele.',
      };

    case 'weak':
      return {
        resumo: `Tem um site em construtor gratuito ou página automática (${lead.website}).`,
        porQueDoi:
          'Costuma ser lento, com endereço esquisito, sem identidade e às vezes com propaganda da plataforma. ' +
          'Passa a impressão de negócio pequeno e improvisado, mesmo quando não é.',
        cuidado: 'Alguém da casa provavelmente fez esse site. Critique o resultado, nunca a pessoa.',
      };
  }

  return {
    resumo: 'Tem site próprio aparentemente funcionando.',
    porQueDoi: 'O gancho aqui não é a ausência de site, e sim o que o site atual deixa de fazer: captar contato, converter, aparecer no Google.',
    cuidado: 'Este é o lead mais difícil da lista. Só aborde com um motivo concreto — evite falar de gosto pessoal.',
  };
}

function reputacao(lead: Lead): string {
  if (!lead.rating) return 'Sem avaliações no Google.';

  const n = lead.reviews || 0;
  const nota = lead.rating.toFixed(1).replace('.', ',');

  if (n >= 300 && lead.rating >= 4.5) {
    return `${nota} estrelas em ${n} avaliações — reputação forte. ` +
      'Isso é prova social pronta que hoje não tem onde ser mostrada. Use no argumento.';
  }
  if (lead.rating < 4) {
    return `${nota} estrelas em ${n} avaliações — reputação fraca. ` +
      'Cuidado ao tocar no assunto; pode ser sensível.';
  }
  return `${nota} estrelas em ${n} avaliações.`;
}

export function montarPrompt(lead: Lead): string {
  const a = anguloDoLead(lead);
  const previa = (lead.previaUrl || '').trim();
  const linha = (rotulo: string, valor: string | null | undefined) =>
    valor ? `- ${rotulo}: ${valor}` : null;

  const ficha = [
    linha('Nome', lead.name),
    linha('Ramo', lead.category),
    linha('Endereço', lead.address),
    linha('Cidade', lead.city),
    linha('Telefone', lead.phone),
    `- Reputação no Google: ${reputacao(lead)}`,
  ]
    .filter(Boolean)
    .join('\n');

  return `Você ajuda o Lucas, da Vertion Stack, a preparar uma abordagem comercial honesta para uma empresa brasileira. A Vertion cria sites, landing pages, blogs, sistemas sob medida, painéis e automações de processos internos (não vende chatbot nem atendimento automático ao público). Fala como gente, sem jargão de agência.

${PRINCIPIOS}

## A EMPRESA

${ficha}

## O QUE FOI OBSERVADO (verificado; o resto é hipótese)

${a.resumo}

**Cuidado na abordagem:**
${a.cuidado}
${previa ? `
## JÁ EXISTE UMA PRÉVIA

Há uma prévia gratuita do site do próprio negócio, pronta: ${previa}

Ela só entra na conversa DEPOIS que a pessoa confirmar uma dificuldade e mostrar interesse em ver a ideia. Nunca na primeira mensagem. Ao mandar: diga o caminho da tarefa principal no celular e pergunte o que serve e o que falta. A prévia é gratuita; o projeto é pago, combinado antes.
` : ''}
## QUEM RESPONDE QUASE NUNCA É O DONO

Quem atende é a recepção, o atendimento ou vendas. Com essa pessoa: pergunte sobre a rotina (como a tarefa acontece, se toma tempo da equipe). Nunca peça o dono, o responsável, faturamento ou contato pessoal; não adivinhe cargo. Se ela pedir ou o dono não estiver, ofereça deixar a ideia em duas linhas para repassar.

## O QUE EU PRECISO QUE VOCÊ MONTE

**1. Fato, hipótese e pergunta**
Separe: o fato observado (com a fonte), a hipótese que ele sugere (sem afirmar ao lead), e a pergunta simples sobre a rotina que testa a hipótese. Se não houver fato verificável, diga isso e o que eu deveria conferir antes. Não estime prejuízo em reais.

**2. A primeira mensagem de WhatsApp**
Dois balões: 1) só o cumprimento da hora ("Oi, boa tarde! Tudo bem?"); 2) "Aqui é o Lucas, da Vertion Stack." + o fato verificado dito como observação + UMA pergunta simples sobre a rotina. Exemplo do jeito (não copie): "Vi que o link de vocês no Google abre o Instagram. Quando alguém quer ver o cardápio do dia, costuma encontrar por lá ou pede aqui?". Proibido: preço, oferta grátis, prévia, proposta, pedir o responsável, "pesquisei no Google", elogio vazio, dizer que algo faz perder cliente.

**3. As continuações prováveis**
Respostas curtas para: "passamos tudo por aqui" (ainda não é dor: pergunte se funciona bem pra equipe), "funciona bem" (agradeça e encerre, sem nova oferta), uma dificuldade confirmada (ligue a uma ideia concreta; se corrigir um link resolve, diga isso primeiro), "manda aqui" (resumo encaminhável em 2 a 3 frases).

**4. Retomadas (no máximo duas)**
D+2: uma ideia útil ligada ao fato, com uma pergunta. D+5: encerrar com educação, deixando a ideia à disposição, sem pergunta. Sem "viu minha mensagem?", "insisto" ou pressão.

**5. Objeções**
Respostas curtas para: "É venda?", "Você é um robô?", "De onde tirou meu número?", "Sou só a recepcionista", "O dono não está", "Já temos site", "Já temos agência", "O Instagram já resolve", "Vocês garantem mais clientes?", "Quanto custa?" (o valor é com o Lucas, sem reunião obrigatória), "Tá caro", "Vou pensar", "Agora não tenho verba". Não argumente contra recusa.

**6. Proposta**
O escopo que resolve a dificuldade (se ela for confirmada), o que não está incluso e um indicador para acompanhar depois (ex.: pedidos que chegam já com a informação certa). Não invente preço: o valor vem do catálogo do Lucas.

**7. O que conferir antes de mandar**
Lista curta do que eu deveria olhar para confirmar o fato (abrir o link no celular, testar o botão, ler as avaliações).

Responda direto, em português do Brasil, no formato acima. Nada de introdução nem de resumo no final.`;
}

