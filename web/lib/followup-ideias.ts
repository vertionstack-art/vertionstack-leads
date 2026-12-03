/**
 * A biblioteca de follow-up (pedido do Lucas, 03/12/2026: "mais de 1000
 * ideias para não sermos repetitivos, estratégicos, assertivos").
 *
 * Uma ideia = um COMEÇO + um ARGUMENTO. São ~25 começos e ~140 argumentos,
 * separados por estratégia e por etapa (1º/2º follow-up ou o último), o que
 * dá mais de 3.000 mensagens diferentes. Os argumentos usam a palavra do
 * ramo ({mais} = pacientes, alunos, clientes; {cliente} no singular; {acao}
 * = marcar consulta, fechar matrícula, pedir orçamento...), para soar como
 * conversa e não como modelo.
 *
 * Base: o PDF "50 mensagens de follow-up" que o Lucas trouxe, reescrito no
 * tom que ele pediu (direto, "X1", sem "conseguiu ver minha mensagem?"),
 * mais estratégias novas. Regras de todos: nada de prometer número ou
 * resultado, nada de inventar fato sobre o lead, nada de culpa ou ofensa.
 *
 * Quem sorteia: lib/followup (sortearIdeiaFollowup), sem repetir para o
 * mesmo lead e fora das usadas há pouco com outros leads (coluna
 * conversa_mensagens.ideia, migração 0040).
 */

export interface PerfilRamo {
  /** "pacientes", "alunos", "clientes" */
  mais: string;
  /** "paciente", "aluno", "cliente" */
  cliente: string;
  /** o que o cliente faz para comprar: "marcar uma consulta", "pedir um orçamento" */
  acao: string;
}

export function perfilDoRamo(ramo: string | null): PerfilRamo {
  const r = (ramo || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (/clinic|medic|odonto|dentis|fisioter|psicolog|nutri|fonoaud|ambulator|hospital|saude|geriatr|terapia|laborator/.test(r)) return { mais: 'pacientes', cliente: 'paciente', acao: 'marcar uma consulta' };
  if (/veterin|pet|animais|banho e tosa/.test(r)) return { mais: 'clientes', cliente: 'tutor', acao: 'marcar um horário' };
  if (/academia|condicionamento|pilates|crossfit|danca|ensino|escola|curso|idioma|aula|treinamento|formacao de condutores|autoescola/.test(r)) return { mais: 'alunos', cliente: 'aluno', acao: 'fechar a matrícula' };
  if (/restaurante|lanchonete|\bbar\b|bares|pizzaria|alimentacao|bufe|buffet|padaria|confeitaria|acai|hamburg/.test(r)) return { mais: 'clientes', cliente: 'cliente', acao: 'fazer um pedido' };
  if (/imobili|imoveis|corretag/.test(r)) return { mais: 'clientes', cliente: 'cliente', acao: 'agendar uma visita' };
  if (/advoca|juridic/.test(r)) return { mais: 'clientes', cliente: 'cliente', acao: 'agendar uma consulta' };
  if (/contab/.test(r)) return { mais: 'clientes', cliente: 'cliente', acao: 'pedir uma proposta' };
  if (/cabeleir|beleza|estetic|barbear|manicure|unha|maquiag|depila|sobrancelha|tatuag/.test(r)) return { mais: 'clientes', cliente: 'cliente', acao: 'marcar um horário' };
  if (/hotel|pousada|hosped|alojamento/.test(r)) return { mais: 'hóspedes', cliente: 'hóspede', acao: 'fazer uma reserva' };
  if (/construc|reforma|engenharia|arquitet|obra|instalac|eletric|hidraul|manutenc|pintura|gesso|marcenar|serralher|vidrac/.test(r)) return { mais: 'clientes', cliente: 'cliente', acao: 'pedir um orçamento' };
  if (/oficina|mecanic|automot|veicul/.test(r)) return { mais: 'clientes', cliente: 'cliente', acao: 'agendar um serviço' };
  return { mais: 'clientes', cliente: 'cliente', acao: 'entrar em contato' };
}

export interface Comeco {
  id: string;
  texto: string;
  /** cita a mensagem anterior (precisa do {quando} certo) */
  lembra: boolean;
}

/** começos com cara de cobrança: só no último contato (lib/followup, tarefa de 04/12) */
export const COMECOS_DE_COBRANCA = ['insisto', 'nao-desisti', 'segunda'];

/** como começar: metade lembra da mensagem anterior, metade vai direto (o vazio = só o argumento) */
export const COMECOS: Comeco[] = [
  { id: 'te-chamei', texto: 'Te chamei {quando}.', lembra: true },
  { id: 'voltando', texto: 'Voltando aqui.', lembra: true },
  { id: 'retomando', texto: 'Retomando o que te falei {quando}.', lembra: true },
  { id: 'de-novo', texto: 'Passando de novo por aqui.', lembra: true },
  { id: 'lembra', texto: 'Lembra da mensagem que te mandei {quando}?', lembra: true },
  { id: 'ainda-sobre', texto: 'Ainda sobre o que te mandei {quando}.', lembra: true },
  { id: 'voltei', texto: 'Opa, voltei!', lembra: true },
  { id: 'oi-de-novo', texto: 'Oi de novo!', lembra: true },
  { id: 'cabeca', texto: 'Fiquei com a {empresa} na cabeça.', lembra: true },
  { id: 'insisto', texto: 'Insisto porque acho que vale a pena.', lembra: true },
  { id: 'nao-desisti', texto: 'Não desisti da {empresa} não.', lembra: true },
  { id: 'segunda', texto: 'Mais uma tentativa aqui.', lembra: true },
  { id: 'direto', texto: 'Vou ser direto.', lembra: false },
  { id: 'uma-pergunta', texto: 'Uma pergunta só.', lembra: false },
  { id: 'rapidinho', texto: 'Rapidinho.', lembra: false },
  { id: 'sem-enrolar', texto: 'Sem enrolação.', lembra: false },
  { id: 'sincero', texto: 'Sendo bem sincero.', lembra: false },
  { id: 'rotina', texto: 'Sei que a rotina aí é corrida.', lembra: false },
  { id: 'curioso', texto: 'Fiquei curioso.', lembra: false },
  { id: 'pensei', texto: 'Pensei mais no negócio de vocês.', lembra: false },
  { id: 'tudo-certo', texto: 'Opa, tudo certo por aí?', lembra: false },
  { id: 'oi-tudo-bem', texto: 'Oi, tudo bem?', lembra: false },
  { id: 'nome', texto: '{empresa}, tudo certo?', lembra: false },
  { id: 'ideia', texto: 'Trocando uma ideia rápida.', lembra: false },
  { id: 'nada', texto: '', lembra: false },
];

export type Etapa = 'meio' | 'ultimo';

export interface Argumento {
  id: string;
  estrategia: string;
  etapa: Etapa;
  texto: string;
}

const meio = (estrategia: string, lista: string[]): Argumento[] =>
  lista.map((texto, i) => ({ id: `${estrategia}-${i + 1}`, estrategia, etapa: 'meio' as const, texto }));

/** os argumentos do 1º e do 2º follow-up */
export const ARGUMENTOS: Argumento[] = [
  ...meio('dor', [
    'Hoje os {mais} chegam mais pela internet ou por indicação?',
    'Hoje quem procura no Google acha a {empresa} fácil?',
    'A {empresa} tem hoje algum canal na internet que traga {mais}?',
    'Vocês estão buscando mais {mais} agora ou a agenda já está boa?',
    'Se desse pra ter mais {mais} chegando sem depender de indicação, você toparia conversar?',
    'Quanto vale pra {empresa} um {cliente} novo toda semana? É sobre isso que eu queria falar.',
    'Mais {mais} todo mês é algo que interessa a vocês hoje?',
    'Pergunto direto: vocês querem aumentar o número de {mais} esse ano?',
    'Se a sua resposta for "quero mais {mais}", me dá 5 minutos que eu te mostro como.',
    'Me diz uma coisa: hoje sobra ou falta {cliente} aí na {empresa}?',
    'Você não acha que a {empresa} merece mais {mais} do que tem hoje?',
    'A pergunta é simples: vocês querem mais {mais} ou estão satisfeitos com o movimento de hoje?',
  ]),
  ...meio('concorrencia', [
    'Quem procura no Google acaba falando com quem aparece primeiro. Você quer que seja a {empresa}?',
    'Tem {cliente} procurando o que vocês fazem agora mesmo. Hoje ele consegue achar a {empresa}?',
    'Enquanto a {empresa} não aparece direito na internet, o {cliente} vai pra quem aparece. Vale a gente conversar?',
    'Muitas vezes o concorrente não é melhor, só aparece mais. Quer inverter isso?',
    'Quando alguém pesquisa o serviço de vocês na região, quem aparece primeiro? Se não for a {empresa}, dá pra resolver.',
    'O {cliente} de hoje decide em minutos, pelo celular. A {empresa} está pronta pra ganhar essa escolha?',
    'Não é falta de qualidade, é falta de vitrine. Quer que a {empresa} seja vista por quem já está procurando?',
    'A diferença entre a {empresa} e quem vive cheio pode ser só a forma como cada um aparece na internet. Topa ver isso?',
    'Quem não aparece não é lembrado. Hoje a {empresa} aparece pra quem está procurando?',
    'Quantos {mais} será que pesquisaram essa semana e escolheram outro? Dá pra trazer eles pra vocês.',
    'Quem aparece bem na internet fica com o {cliente} que nem conhecia ninguém. Vocês querem esse {cliente}?',
  ]),
  ...meio('indicacao', [
    'Depender só de indicação é ótimo até o mês em que ela não vem. Vale ter outro canal trazendo {mais}?',
    'Indicação é boa, mas não dá pra controlar. Quer um canal que traga {mais} todo mês?',
    'Se as indicações diminuírem, de onde vêm os próximos {mais}? É isso que eu queria resolver com você.',
    'Quem cresce não espera só o boca a boca. Vocês já pensaram num canal próprio de {mais}?',
    'O boca a boca trouxe vocês até aqui. Pra ir além, precisa de mais um caminho. Topa conversar?',
    'Indicação traz quem já conhece vocês. E quem ainda não conhece, como chega na {empresa}?',
    'Vocês dependem mais de indicação ou de gente nova que encontra vocês sozinha? A segunda dá pra aumentar.',
    'Hoje, tirando indicação, quantos {mais} chegam por conta própria? Esse número dá pra crescer.',
  ]),
  ...meio('horario', [
    'O {cliente} procura à noite e no fim de semana, quando ninguém está atendendo. Quer que a {empresa} pegue esses contatos?',
    'Uma página bem feita trabalha pela {empresa} 24 horas, inclusive com vocês fechados. Quer ver como ficaria?',
    'Domingo à noite tem {cliente} pesquisando. Hoje ele encontra a {empresa}?',
    'Quem quer {acao} às 11 da noite consegue fazer isso com vocês hoje?',
    'Vocês não conseguem atender o tempo todo, mas a internet consegue. Quer colocar ela pra trabalhar pela {empresa}?',
    'Enquanto vocês descansam, tem gente procurando. Hoje essa pessoa consegue chegar até a {empresa}?',
    'E se o {cliente} pudesse {acao} com vocês até de madrugada, sem ninguém precisar atender?',
  ]),
  ...meio('confianca', [
    'Antes de {acao}, o {cliente} pesquisa. O que ele encontra hoje sobre a {empresa} convence?',
    'A primeira impressão hoje é no celular. A da {empresa} está à altura do trabalho de vocês?',
    'O {cliente} confia em quem parece profissional na internet. Quer que a {empresa} passe essa confiança logo de cara?',
    'Vocês fazem um bom trabalho. O problema é quem ainda não conhece não ter como ver isso. Vamos resolver?',
    'Quem chega por indicação já confia. Quem chega pela internet precisa ver algo que convença. A {empresa} tem isso hoje?',
    'Às vezes o {cliente} desiste não pelo preço, mas porque não achou informação suficiente. Quer que eu te mostre o que costuma faltar?',
    'Uma boa apresentação na internet faz o {cliente} chegar já querendo {acao}. Quer isso pra {empresa}?',
    'O que um {cliente} novo vê quando pesquisa a {empresa}? Se não for o melhor de vocês, dá pra mudar.',
    'Hoje ter presença bem feita na internet não é vaidade, é o que faz o {cliente} escolher. Topa conversar?',
  ]),
  ...meio('facilidade', [
    'Quantos passos o {cliente} dá hoje até {acao} com vocês? Quanto menos passos, mais {mais}.',
    'Se o {cliente} quiser {acao} agora, ele consegue em um clique? Dá pra deixar assim.',
    'Cada clique a mais é um {cliente} a menos. Quer simplificar o caminho até a {empresa}?',
    'O {cliente} quer resolver rápido. Se ele não acha como {acao}, vai pro próximo. Vale a gente ajustar isso?',
    'Imagina o {cliente} encontrar a {empresa}, ver o trabalho e {acao} sem sair do celular. Posso te mostrar um exemplo?',
    'Hoje o {cliente} precisa procurar informação em vários lugares pra falar com vocês? Dá pra juntar tudo num só.',
    'Quanto mais fácil {acao}, mais {mais} fecham. Quer deixar isso fácil na {empresa}?',
  ]),
  ...meio('qualificacao', [
    'Trazer mais {mais} é prioridade pra vocês esse mês ou fica pra depois?',
    'De 0 a 10, quanto vocês querem mais {mais} agora?',
    'Vocês estão querendo crescer ou a agenda já está no limite?',
    'Hoje o maior desafio da {empresa} é atender quem já chega ou conseguir mais {mais}?',
    'Se eu te ajudar a trazer mais {mais}, vocês teriam como atender?',
    'O que falta hoje pra {empresa} ter o movimento que vocês querem?',
    'Vocês já tentaram trazer {mais} pela internet? Queria entender o que funcionou e o que não funcionou.',
    'Pensando nos próximos meses: a ideia da {empresa} é manter como está ou crescer?',
  ]),
  ...meio('pessoa-certa', [
    'É você quem cuida da parte de trazer {mais} pra {empresa}? Se não for, com quem eu falo?',
    'Quem aí decide sobre divulgação e site? Queria 5 minutos com essa pessoa.',
    'Se não for com você, me passa o contato de quem cuida do marketing da {empresa}?',
    'Estou falando com quem decide na {empresa}? Se não, me indica quem é que eu não te incomodo mais.',
    'Esse número é de quem cuida da {empresa}? Queria falar com o responsável sobre como trazer mais {mais}.',
  ]),
  ...meio('valor', [
    'Posso montar uma prévia de como ficaria a página da {empresa}, sem compromisso? Se gostar, a gente conversa.',
    'Faço uma análise rápida de como a {empresa} aparece hoje na internet, sem custo. Quer receber?',
    'Te mando um exemplo de página pro ramo de vocês pra ver na prática? Leva 1 minuto pra olhar.',
    'Tenho uma ideia pronta pra {empresa}. Posso te mandar em 3 linhas?',
    'Posso te mostrar em 2 minutos onde a {empresa} está perdendo {mais} na internet?',
    'Se eu te mandar um esboço de como a {empresa} poderia aparecer pra quem procura, você dá uma olhada?',
    'Separei uma ideia específica pra {empresa}, nada genérico. Quer que eu te mande?',
    'Monto sem compromisso uma página de teste da {empresa}. Se não gostar, não custa nada. Topa?',
  ]),
  ...meio('provocacao', [
    'Vou ser sincero: do jeito que está, a {empresa} deixa {mais} na mesa. Quer que eu te mostre onde?',
    'Vocês fazem um trabalho bom demais pra aparecer tão pouco. Bora mudar isso?',
    'Se eu te mostrar como trazer mais {mais}, você para 5 minutos pra ouvir?',
    'Qual foi o último {cliente} que chegou sem ser por indicação?',
    'Você está satisfeito com a quantidade de {mais} de hoje ou acha que dá pra mais?',
    'Como vocês querem que a {empresa} esteja daqui a 6 meses?',
    'Hoje vocês investem em aparecer na internet ou só no boca a boca?',
    'A {empresa} está no tamanho que vocês querem?',
    'Tem muito {cliente} querendo exatamente o que vocês fazem. A questão é: ele está achando vocês?',
  ]),
  ...meio('rapido', [
    'São 5 minutos de conversa. Se não fizer sentido, eu nem insisto. Pode ser?',
    'Não é pra fechar nada agora. Topa uma conversa rápida?',
    'Responde só com um "sim" que eu te explico em 3 mensagens.',
    'Prometo ser rápido: posso te explicar a ideia por aqui mesmo?',
    'Uma resposta curta já me ajuda: vale ou não vale a gente conversar sobre mais {mais}?',
    'Se preferir, te explico por áudio de 1 minuto. Pode ser?',
    'Qual o melhor horário pra eu te chamar 5 minutinhos?',
  ]),
  ...meio('rotina', [
    'Sei que o dia a dia aí é puxado, por isso vou direto: vocês querem mais {mais}?',
    'Imagino a correria. A ideia é justamente vocês não precisarem correr atrás de {cliente}.',
    'Com a rotina cheia, quem tem tempo de pensar em divulgação? Por isso eu cuido dessa parte pra vocês.',
    'Vocês já trabalham muito. A internet pode trabalhar junto, trazendo {mais}. Quer ver como?',
    'Sei que não sobra tempo pra pensar em site e divulgação. É exatamente aí que eu entro.',
  ]),
  ...meio('resultado', [
    'Minha ideia não é fazer um site bonito parado na internet, é algo que traga {mais} pra {empresa}. Posso te mostrar a ideia?',
    'Não quero te vender um site, quero ajudar a {empresa} a ter mais {mais}. Podemos conversar?',
    'O objetivo é simples: mais gente encontrando a {empresa} e querendo {acao}. É isso que vocês buscam?',
    'Uma página só vale a pena se trouxer {cliente}. É nisso que eu foco. Quer entender como?',
    'O que eu faço é transformar quem pesquisa em {cliente} da {empresa}. Quer ver como funciona?',
  ]),
];

/** os argumentos do último follow-up (o 3º): encerram sem fechar a porta */
export const ULTIMOS: Argumento[] = [
  'Vou parar de te chamar pra não incomodar. Se um dia quiser mais {mais} chegando, é só me responder aqui.',
  'Último recado: se trazer mais {mais} virar prioridade, me chama. Sucesso pra {empresa}!',
  'Entendo que agora não é o momento. Deixo a porta aberta: quando quiser mais {mais}, estou aqui.',
  'Vou encerrar por aqui. Mas fica a pergunta: a {empresa} está satisfeita com a quantidade de {mais} de hoje?',
  'Prometo que é a última: se quiser ver como a {empresa} poderia aparecer melhor, responde "quero".',
  'Não vou mais insistir. Só não queria que a {empresa} perdesse {mais} por falta de uma conversa de 5 minutos.',
  'Esse é meu último contato por aqui. Se mudar de ideia sobre trazer mais {mais}, meu número fica salvo aí.',
  'Vou deixar vocês em paz. Mas se um dia a agenda estiver mais vazia do que deveria, lembra de mim.',
  'Encerro por aqui, sem problema nenhum. Quando a {empresa} quiser crescer pela internet, conta comigo.',
  'Última mensagem, prometo. Se responder "depois", eu te chamo em outro momento e não insisto mais agora.',
  'Acho que não é prioridade agora, e tudo bem. Se em algum momento quiser mais {mais}, é só chamar.',
  'Vou finalizar meu contato. Obrigado pela atenção e sucesso pra {empresa}! Se precisar, estou por aqui.',
  'Não quero ser inconveniente, então paro aqui. Mas a oportunidade de trazer mais {mais} continua aí.',
  'Deixo só uma última pergunta: se um dia faltar {cliente}, posso ser a primeira pessoa que você chama?',
  'Vou sair de cena. Se a {empresa} quiser aparecer melhor pra quem procura, me dá um sinal.',
  'Última tentativa: vale um "sim" ou um "não"? Qualquer resposta me ajuda e eu paro de te chamar.',
  'Entendo o silêncio, a rotina é puxada. Fica meu contato pra quando quiser mais {mais}.',
  'Vou encerrar aqui pra respeitar seu tempo. Se mudar de ideia, é só responder esta mensagem.',
  'Deixo registrado: quando a {empresa} quiser mais {mais}, a Vertion Stack está à disposição.',
  'Paro por aqui. Mas se quiser ver aquela prévia da {empresa} sem compromisso, ela continua de pé.',
  'Não vou te encher mais. Se algum dia fizer sentido ter mais {mais} pela internet, me chama.',
  'Última mensagem: prefere que eu te chame daqui a uns meses ou encerro de vez?',
  'Tudo bem se não for agora. Só me fala se posso te chamar mais pra frente.',
  'Encerro aqui com uma pergunta honesta: o que faria a {empresa} querer mais {mais}?',
].map((texto, i) => ({ id: `ultimo-${i + 1}`, estrategia: 'ultimo', etapa: 'ultimo' as const, texto }));

/** quantas mensagens diferentes a biblioteca forma (começos x argumentos) */
export function tamanhoDaBiblioteca(): { meio: number; ultimo: number; total: number } {
  const m = COMECOS.length * ARGUMENTOS.length;
  const u = COMECOS.length * ULTIMOS.length;
  return { meio: m, ultimo: u, total: m + u };
}
