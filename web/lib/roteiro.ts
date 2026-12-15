/**
 * O roteiro da conversa no WhatsApp: do primeiro "oi" até a venda, passando
 * pelo atendente que precisa levar ao dono. Cada passo tem uma ou mais
 * mensagens prontas, com os marcadores de lib/mensagem ({comercio},
 * {problema}, {previa}...) e mais alguns daqui ({saudacao}, {proposta},
 * {do_time}).
 *
 * Regra da casa: nenhuma mensagem promete número, resultado ou prazo. Onde
 * é preciso um fato conferido ou um dado que só a pessoa sabe, o texto traz
 * [entre colchetes] para ela trocar antes de enviar.
 *
 * Roda no navegador e no servidor (a IA recebe os mesmos ids de passo e de
 * objeção, para dizer em que ponto a conversa está).
 */

export interface MensagemRoteiro {
  id: string;
  rotulo: string;
  texto: string;
}

export interface Passo {
  id: string;
  titulo: string;
  /** o que este passo precisa conseguir */
  objetivo: string;
  mensagens: MensagemRoteiro[];
}

export interface Fase {
  id: string;
  titulo: string;
  /** quando usar esta fase */
  quando: string;
  cor: 'ceu' | 'manteiga' | 'lavanda' | 'rosa' | 'menta' | 'zinco';
  passos: Passo[];
}

export interface Objecao {
  id: string;
  /** o que o cliente costuma dizer */
  frase: string;
  dica: string;
  resposta: string;
}

/** a mensagem automática da ficha (mensagemPronta), que muda com o motivo do lead */
export const MENSAGEM_AUTOMATICA = '{mensagem_automatica}';

/*
 * Reformulação comercial (15/12/2026): o roteiro antigo levava ao dono
 * ("quem decide?", "me passa o contato do responsável"), prometia cliente
 * pelo Google, empurrava chamada e tinha 3 follow-ups. Este segue o
 * documento: fato observado + pergunta da rotina, aceitar quando já
 * funciona, preço e prévia com o Lucas, no máximo duas retomadas. Onde o
 * fato precisa ser conferido, o texto traz [entre colchetes]: o envio
 * recusa colchete, então nada sai sem o fato real.
 */
export const FASES: Fase[] = [
  {
    id: 'abertura',
    titulo: 'Primeiro contato',
    quando: 'Ninguém respondeu ainda.',
    cor: 'ceu',
    passos: [
      {
        id: 'primeira',
        titulo: 'Primeira mensagem',
        objetivo: 'Um fato verificado da ficha e uma pergunta simples sobre a rotina. Sem preço, oferta grátis, proposta ou pedido do responsável.',
        mensagens: [
          { id: 'auto', rotulo: 'Pelo fato da ficha', texto: MENSAGEM_AUTOMATICA },
          {
            id: 'sem_endereco',
            rotulo: 'A: sem endereço próprio encontrado',
            texto: 'Oi, tudo bem? {saudacao}!\n\nAqui é {eu}{do_time}. Encontrei o perfil da {comercio} no Google e não localizei [a informação que o cliente procura, ex.: a lista de especialidades]. Onde vocês costumam indicar que o cliente consulte isso?',
          },
          {
            id: 'site_antigo',
            rotulo: 'B: site visualmente antigo (pergunte do uso)',
            texto: 'Oi, tudo bem? {saudacao}!\n\nAqui é {eu}{do_time}. Vi [o portfólio / o cardápio] de vocês no site. Quando chega um pedido por aqui, o cliente costuma indicar [qual projeto chamou a atenção / o que quer]?',
          },
          {
            id: 'site_fora',
            rotulo: 'C: site indisponível (teste duas vezes antes)',
            texto: 'Oi, tudo bem? {saudacao}!\n\nAqui é {eu}{do_time}. Hoje tentei abrir o link que aparece no Google da {comercio} e aqui deu erro. Vocês estão usando outro endereço?',
          },
          {
            id: 'form_celular',
            rotulo: 'D: formulário difícil no celular',
            texto: 'Oi, tudo bem? {saudacao}!\n\nAqui é {eu}{do_time}. No celular, [o botão de orçamento ficou coberto pelo menu] aqui. Vocês já receberam algum comentário sobre isso?',
          },
          {
            id: 'varios_canais',
            rotulo: 'E: vários canais ou unidades',
            texto: 'Oi, tudo bem? {saudacao}!\n\nAqui é {eu}{do_time}. Vi que vocês têm um link pra cada unidade. Como vocês direcionam quem chama aqui sem saber qual escolher?',
          },
          {
            id: 'agenda_online',
            rotulo: 'F: já usa agenda online',
            texto: 'Oi, tudo bem? {saudacao}!\n\nAqui é {eu}{do_time}. Vi que vocês já usam uma agenda online. O pessoal costuma marcar direto ou precisa de ajuda pra encontrar o horário?',
          },
          {
            id: 'avaliacoes',
            rotulo: 'G: muitas avaliações (só o que leu)',
            texto: 'Oi, tudo bem? {saudacao}!\n\nAqui é {eu}{do_time}. Vi várias avaliações mencionando [o que você leu nelas]. Quem procura [um produto específico] consegue consultar antes de ir aí?',
          },
        ],
      },
    ],
  },
  {
    id: 'atendente',
    titulo: 'Recepção ou vendas',
    quando: 'Quem respondeu é da recepção, do atendimento ou de vendas.',
    cor: 'manteiga',
    passos: [
      {
        id: 'rotina',
        titulo: 'Entender a rotina',
        objetivo: 'Perguntar como a tarefa acontece hoje e se toma tempo da equipe. Nunca pedir o dono, faturamento ou contato pessoal.',
        mensagens: [
          { id: 'funciona', rotulo: 'Funciona bem?', texto: 'E isso funciona bem pra equipe ou tem alguma parte que toma mais tempo?' },
          { id: 'so_recepcao', rotulo: '"Sou só a recepcionista"', texto: 'Obrigado por me explicar. Como você lida com isso no dia a dia, queria entender se mandar essas orientações toma tempo da equipe.' },
        ],
      },
      {
        id: 'resumo_encaminhavel',
        titulo: 'Deixar um resumo para repassar',
        objetivo: 'Quando pedirem ou o dono não estiver: duas linhas com a dificuldade confirmada, a ideia e o próximo passo.',
        mensagens: [
          { id: 'oferecer', rotulo: 'Oferecer o resumo', texto: 'Tudo bem. Posso deixar a ideia em duas linhas pra ele ver quando puder?' },
          {
            id: 'resumo',
            rotulo: 'O resumo',
            texto: 'Oi! Aqui é {eu}{do_time}. A equipe comentou que [a dificuldade confirmada]. Minha ideia é [a mudança concreta]. Posso preparar uma prévia gratuita pra vocês verem?',
          },
        ],
      },
    ],
  },
  {
    id: 'decisor',
    titulo: 'Gerência ou dono',
    quando: 'A pessoa disse que é a gerente, o dono ou sócio.',
    cor: 'lavanda',
    passos: [
      {
        id: 'resultado',
        titulo: 'O resultado que importa',
        objetivo: 'Gerência: onde os pedidos ficam parados. Dono: qual resultado importa e se há capacidade para atender mais.',
        mensagens: [
          { id: 'parado', rotulo: 'Onde fica parado', texto: 'Hoje, em que parte um pedido costuma ficar parado até alguém responder?' },
          { id: 'capacidade', rotulo: 'Resultado e capacidade', texto: 'Se isso ficasse mais fácil, o que vocês olhariam primeiro? E hoje a equipe teria espaço pra atender mais pedidos?' },
        ],
      },
      {
        id: 'ideia',
        titulo: 'Ligar o que ouviu a uma ideia',
        objetivo: 'Uma mudança concreta ligada ao que a pessoa confirmou. Se uma correção de link resolve, diga isso primeiro.',
        mensagens: [
          {
            id: 'ideia',
            rotulo: 'Ideia concreta',
            texto: 'Você comentou que [o que ela confirmou]. [A mudança concreta] daria à equipe [o ganho no processo, sem prometer resultado]. Isso ajudaria por aí?',
          },
          { id: 'link', rotulo: 'Basta corrigir', texto: 'Pelo que você contou, talvez baste ajustar [o link/botão]. Se quiser, te explico o que eu conferiria.' },
        ],
      },
    ],
  },
  {
    id: 'valor',
    titulo: 'Prévia',
    quando: 'Há interesse confirmado em ver a ideia.',
    cor: 'rosa',
    passos: [
      {
        id: 'mostrar_previa',
        titulo: 'Mandar a prévia',
        objetivo: 'Só a prévia pronta e validada deste lead. Mostrar a tarefa central no celular e perguntar o que serve e o que falta.',
        mensagens: [
          {
            id: 'previa',
            rotulo: 'Prévia pronta',
            texto: 'Separei a prévia que combinamos: {previa}\n\nAo abrir no celular, [o caminho da tarefa, ex.: escolhe "Reforma" e toca em "Pedir orçamento"]. Vê se chega na etapa que você imaginou.',
          },
        ],
      },
    ],
  },
  {
    id: 'call',
    titulo: 'Conversa de 20 a 30 minutos',
    quando: 'Dois sinais fortes: dor confirmada, urgência dita pelo cliente ou autoridade declarada. Se pediu proposta direto, não obrigue reunião.',
    cor: 'menta',
    passos: [
      {
        id: 'convite',
        titulo: 'Convidar',
        objetivo: 'Entender o caminho de um pedido real e, no fim, combinar se faz sentido mudar algo. Horário sempre combinado com o Lucas.',
        mensagens: [
          { id: 'convite', rotulo: 'Convite', texto: 'Que tal uma conversa de uns 25 minutos? Queria entender o caminho de um pedido real e, no final, combinar se faz sentido mudar alguma coisa. Qual dia fica melhor pra você?' },
        ],
      },
    ],
  },
  {
    id: 'proposta',
    titulo: 'Proposta e fechamento',
    quando: 'Pediu proposta ou aprovou a prévia.',
    cor: 'ceu',
    passos: [
      {
        id: 'enviar_proposta',
        titulo: 'Mandar a proposta',
        objetivo: 'Escopo, preço real, condições e prazo validados, pelo canal que a pessoa pediu.',
        mensagens: [
          { id: 'link', rotulo: 'Link da proposta', texto: 'Detalhei na proposta [o que foi combinado]: {proposta}\n\nPra quem devo direcionar o documento?' },
        ],
      },
      {
        id: 'acompanhar',
        titulo: 'Acompanhar (só na data combinada)',
        objetivo: 'Voltar só na data que a pessoa aceitou. Abrir a proposta não é aceite.',
        mensagens: [
          { id: 'duvidas', rotulo: 'Na data combinada', texto: 'Oi! Vocês conseguiram avaliar se [o ponto principal] atende a equipe ou ficou algum ponto pra ajustar?' },
        ],
      },
      {
        id: 'fechar',
        titulo: 'Fechar e começar',
        objetivo: 'Usar o aceite real da proposta. Entrada só se estiver na proposta. Confirmar o pagamento no sistema antes de marcar como pago.',
        mensagens: [
          { id: 'comecar', rotulo: 'Fechou', texto: 'Ótimo! Vou te enviar o link da proposta pra registrar o aceite e confirmar os próximos passos.' },
        ],
      },
    ],
  },
  {
    id: 'sem_resposta',
    titulo: 'Sem resposta',
    quando: 'Nunca respondeu. No máximo duas retomadas, D+2 e D+5 contados do contato inicial, das 9h às 18h.',
    cor: 'zinco',
    passos: [
      {
        id: 'fu1',
        titulo: 'D+2: uma ideia útil',
        objetivo: 'Acrescentar uma ideia concreta ligada ao fato da primeira mensagem. Se não houver nada útil, pule.',
        mensagens: [
          { id: 'fu1', rotulo: 'Ideia útil', texto: 'Oi! Pensei numa forma de [facilitar a tarefa observada]. [Como funcionaria em uma frase]. Hoje vocês já têm algo assim?' },
        ],
      },
      {
        id: 'fu2',
        titulo: 'D+5: encerrar com educação',
        objetivo: 'Deixar a ideia à disposição e encerrar, sem pergunta e sem pressão.',
        mensagens: [
          { id: 'fu2', rotulo: 'Encerrar', texto: 'Vou encerrar por aqui. Se um dia quiserem [a ideia], fica à disposição. Bom trabalho pra equipe!' },
        ],
      },
    ],
  },
];

export const OBJECOES: Objecao[] = [
  { id: 'e_venda', frase: 'É venda?', dica: 'Reconheça a intenção comercial e diga o motivo real (o fato). Deixe a pessoa decidir.', resposta: 'É um contato comercial da Vertion, sim. A gente cria sites e sistemas. Entrei em contato porque [o fato observado] e queria entender se esse é o caminho que vocês usam.' },
  { id: 'robo', frase: 'Você é um robô?', dica: 'Identificação verdadeira. Quem fala pelo robô é o assistente virtual.', resposta: 'Sou o assistente virtual da Vertion Stack. Se preferir, posso passar a conversa pro Lucas.' },
  { id: 'de_onde', frase: 'De onde tirou meu número?', dica: 'Só diga a origem se ela estiver registrada. Sem registro, pause e confira.', resposta: 'Encontrei este número no perfil público da empresa no Google Maps. Se preferir, encerro o contato por aqui.' },
  { id: 'recepcionista', frase: 'Sou só a recepcionista.', dica: 'Pergunte da rotina; não peça o dono. Se houver desconforto, agradeça e encerre.', resposta: 'Obrigado por me explicar. Como você lida com isso no dia a dia, queria entender se mandar essas orientações toma tempo da equipe.' },
  { id: 'dono_ausente', frase: 'O dono não está.', dica: 'Ofereça deixar a ideia em duas linhas, sem pedir telefone pessoal.', resposta: 'Tudo bem. Posso deixar a ideia em duas linhas pra ele ver quando puder?' },
  { id: 'ja_tem_site', frase: 'Já temos site.', dica: 'Pergunte o endereço, se não souber; se souber, fale só do ponto verificado.', resposta: 'Obrigado por avisar. Qual endereço vocês usam hoje?' },
  { id: 'agencia', frase: 'Já temos agência.', dica: 'Sugira repassar o ponto verificado. Nunca desqualifique o fornecedor.', resposta: 'Ótimo, vocês podem repassar isso pra ela. No meu celular, [o ponto verificado]. Pode ser só um ajuste no link.' },
  { id: 'instagram', frase: 'O Instagram já resolve.', dica: 'Se funciona, aceite. Só explore uma dificuldade que a pessoa apontou.', resposta: 'Se está funcionando bem, faz sentido manter. Obrigado por me contar!' },
  { id: 'manda_aqui', frase: 'Só manda o que você faz.', dica: 'Uma frase do que a Vertion faz e, se couber, a ideia do caso dele.', resposta: 'A Vertion cria sites, sistemas e painéis e conecta ferramentas que a empresa já usa. No caso de vocês, pensei em [a ideia ligada ao fato].' },
  { id: 'garante', frase: 'Vocês garantem mais clientes?', dica: 'Não garanta. Fale do que dá para testar e medir.', resposta: 'Não dá pra garantir. O que dá pra testar é se fica mais fácil concluir o pedido. Pra saber se virou venda, precisamos acompanhar também o que aconteceu depois do contato.' },
  { id: 'chatbot', frase: 'Quero um chatbot que atenda meus clientes.', dica: 'Atendimento automático ao público não faz parte da oferta.', resposta: 'Hoje a Vertion trabalha com automação de processos internos, como registrar pedidos e avisar a equipe. Atendimento automático ao público não faz parte da oferta.' },
  { id: 'gratis', frase: 'É grátis mesmo?', dica: 'A prévia é grátis; o projeto é pago, combinado antes. Passe ao Lucas.', resposta: 'A prévia do site é gratuita. Desenvolver e publicar o projeto é um serviço pago, com o valor combinado antes da contratação.' },
  { id: 'quanto_custa', frase: 'Quanto custa? Só quero o valor.', dica: 'Com valor confirmado: valor e o que inclui na primeira frase, sem reunião. Sem valor, é com o Lucas.', resposta: 'Quem confirma o preço é o Lucas. Vou deixar claro que você quer o valor direto, sem reunião.' },
  { id: 'caro', frase: 'Tá caro.', dica: 'Entenda o que pesou. Reduza um item secundário preservando a função essencial; não invente desconto.', resposta: 'Entendo. O que pesou mais pra vocês, o valor total ou a forma de pagamento?' },
  { id: 'mais_barato', frase: 'Outra pessoa faz mais barato.', dica: 'Compare o que cada proposta inclui; cite como incluído só o que está marcado.', resposta: 'Vale comparar o que cada proposta inclui, principalmente o que acontece depois da entrega. Quer que eu destaque na nossa onde entram hospedagem, suporte e manutenção?' },
  { id: 'vou_pensar', frase: 'Vou pensar.', dica: 'Ofereça esclarecer um ponto. Sem ponto, encerre. Data só se combinada.', resposta: 'Claro. Tem algum ponto que eu possa esclarecer pra ajudar na decisão?' },
  { id: 'sem_verba', frase: 'Agora não tenho verba.', dica: '"Agora não" não autoriza insistir. Só combine data se a pessoa pedir.', resposta: 'Entendi. Obrigado pela sinceridade.' },
  { id: 'sem_tempo', frase: 'Não tenho tempo.', dica: 'Encerre. Resumo só se pedir; horário só se pedir.', resposta: 'Tudo bem, deixo por aqui. Obrigado por responder.' },
  { id: 'nao_quero', frase: 'Não quero receber mensagens.', dica: 'Nenhuma nova fala comercial. O sistema bloqueia o número e cancela as retomadas.', resposta: '' },
];

export const TODOS_OS_PASSOS: Passo[] = FASES.flatMap((f) => f.passos);

export function passoPorId(id: string | null | undefined): Passo | null {
  return TODOS_OS_PASSOS.find((p) => p.id === id) || null;
}

export function faseDoPasso(id: string): Fase | null {
  return FASES.find((f) => f.passos.some((p) => p.id === id)) || null;
}

/** "Bom dia" / "Boa tarde" / "Boa noite", pela hora de Brasília */
export function saudacao(agora = new Date()): string {
  const h = Number(new Intl.DateTimeFormat('pt-BR', { hour: 'numeric', hour12: false, timeZone: 'America/Sao_Paulo' }).format(agora));
  if (h < 12) return 'Bom dia';
  if (h < 18) return 'Boa tarde';
  return 'Boa noite';
}

/** o roteiro em texto, para a IA saber os ids e o caminho da conversa */
export function roteiroEmTexto(): string {
  const fases = FASES.map(
    (f) =>
      `## ${f.titulo} (${f.quando})\n` +
      f.passos.map((p) => `- passo "${p.id}": ${p.titulo}. Objetivo: ${p.objetivo}\n  Exemplo: ${p.mensagens[0].texto}`).join('\n'),
  ).join('\n\n');
  const obj = OBJECOES.map((o) => `- objeção "${o.id}": "${o.frase}". Como lidar: ${o.dica} Exemplo: ${o.resposta}`).join('\n');
  return `${fases}\n\n## Objeções comuns\n${obj}`;
}

/**
 * O roteiro curto, para o robô: os ids, o objetivo de cada passo e como
 * lidar com cada objeção, sem as mensagens de exemplo. Cabe no limite por
 * minuto da IA grátis (Groq); o robô escreve no jeito dele mesmo.
 */
export function roteiroCompacto(): string {
  const fases = FASES.map((f) => `${f.titulo} (${f.quando}): ` + f.passos.map((p) => `"${p.id}" ${p.objetivo}`).join(' | ')).join('\n');
  const obj = OBJECOES.map((o) => `- "${o.id}" (${o.frase}): ${o.dica}`).join('\n');
  return `${fases}\n\nObjeções:\n${obj}`;
}

