/**
 * Monta o prompt que gera o e-mail frio de um lead de fora do Brasil.
 *
 * O prompt sai em inglês de propósito. A IA responde no idioma em que é
 * falada, e o que precisa chegar bem escrito é o e-mail, não o pedido —
 * prompt em português tende a devolver inglês traduzido, que um nativo
 * reconhece na primeira linha e apaga.
 *
 * A diferença para o prompt de abordagem brasileiro não é só idioma. Lá o
 * canal é WhatsApp, onde dá para ser direto e o dono responde do balcão.
 * Aqui é e-mail frio: uma tentativa, sem contexto prévio, competindo com
 * mais quarenta na caixa de entrada. Por isso o prompt gasta mais linhas
 * no assunto e na primeira frase do que no resto do corpo — é onde a
 * mensagem morre.
 */

import type { Lead } from './db';
import { origemDoLead } from './pais';

interface Diagnostico {
  situacao: string;
  custo: string;
  cuidado: string;
}

/**
 * O que está errado na presença digital, e quanto isso custa ao dono.
 *
 * O e-mail inteiro se apoia nisto. Sem um problema concreto e específico,
 * a mensagem vira folheto e não tem por que ser lida.
 */
export function diagnostico(lead: Lead): Diagnostico {
  const site = lead.website || 'the listed website';

  switch (lead.siteStatus) {
    case 'fora_do_ar':
      return {
        situacao: `Google lists a website (${site}), but it does not load. ${lead.siteDetalhe || ''}`.trim(),
        custo:
          'Every person who finds them on Google and clicks through lands on an error page and goes to a competitor. ' +
          'The owner almost certainly does not know. They may still be paying for hosting on a site that no longer exists.',
        cuidado:
          'Lead with the warning, not the pitch. Someone probably abandoned them. Being the person who told them ' +
          'is worth more than being the person selling to them.',
      };

    case 'certificado_vencido':
      return {
        situacao: `Their site (${site}) has an expired security certificate.`,
        custo:
          'Browsers show a full red "attackers may be trying to steal your information" warning before letting anyone in. ' +
          'Most people never click past it. The site exists but is effectively invisible.',
        cuidado:
          'Ask them to open their own site on their phone. Seeing the red screen beats any explanation you can write.',
      };

    case 'em_construcao':
      return {
        situacao: `The listed address (${site}) loads but has no real content. ${lead.siteDetalhe || ''}`.trim(),
        custo:
          'A blank or "coming soon" page reads as a business that closed down. That is worse than having no site at all.',
        cuidado: 'Something went wrong with a project they started. Find out what before proposing anything.',
      };

    case 'virou_social':
      return {
        situacao: `What Google lists as their website (${site}) actually redirects to a social profile.`,
        custo:
          'They do not own that address. It disappears if the platform suspends the account, it ranks poorly on Google, ' +
          'and they cannot put a booking form, a menu or a quote request on it.',
        cuidado:
          'Never criticise the social account — it is working for them. Position the site as the missing piece, not the replacement.',
      };

    case 'encurtador':
      return {
        situacao: `What Google lists as their website (${site}) is just a shortened link, not a site of their own.`,
        custo:
          'A short link carries no brand, does not rank on Google and makes people hesitate before clicking.',
        cuidado: 'Do not claim where the link leads (it could not be confirmed). Talk about what is missing: an address with their name on it.',
      };

    case 'sem_https':
      return {
        situacao: `Their site (${site}) works, but has no HTTPS.`,
        custo:
          'Chrome flags it as "Not secure" in the address bar, and Google ranks it below competitors that are secure.',
        cuidado: 'Small, cheap problem. Use it as the door into a bigger conversation, not as the whole pitch.',
      };
  }

  if (lead.siteStatus === 'ok' && lead.siteNota !== null && lead.siteNota !== undefined && lead.siteNota <= 6) {
    const probs = (lead.siteAvaliacao?.problemas || []).map((p) => p.texto).join('; ');
    return {
      situacao: `They have a live website (${site}), but a weak one: scored ${lead.siteNota}/10 by the tool. ${probs ? `Issues found (in Portuguese): ${probs}.` : ''}`.trim(),
      custo: 'Without a quick way to get in touch (WhatsApp, a tap-to-call number, a quote form), visitors call the competitor instead.',
      cuidado: 'They paid for that site and may like it. Present each issue as an observation, never call the site bad.',
    };
  }

  switch (lead.websiteKind) {
    case 'none':
      return {
        situacao: 'No website at all. Only a Google Maps listing.',
        custo:
          'When someone in the area searches for this service, competitors with websites come up and they do not. ' +
          'They live on walk-ins and word of mouth, which does not scale and does not survive a slow month.',
        cuidado:
          'Do not assume they want a website because websites are modern. Ask how customers find them today ' +
          'and where that breaks.',
      };

    case 'social':
      return {
        situacao: `Their only listed web presence is a social profile (${site}).`,
        custo:
          'Rented audience. It depends on an algorithm and vanishes if the account goes down. It barely shows up ' +
          'on Google, and it cannot take a booking, show a price list or capture a lead.',
        cuidado:
          'If the social account is doing well, they will say they do not need a site. Do not argue — ' +
          'frame the site as the place the social account sends people to.',
      };

    case 'marketplace':
      return {
        situacao: `Their web presence is a third-party platform (${site}).`,
        custo:
          'They pay a commission on every customer and do not own the relationship. The platform holds the data. ' +
          'If the fees or the rules change, they have nowhere to go.',
        cuidado:
          'The platform brings real customers — never tell them to drop it. The angle is a channel of their own ' +
          'alongside it, where the whole margin is theirs.',
      };

    case 'weak':
      return {
        situacao: `They have a free site builder page or an auto-generated listing (${site}).`,
        custo:
          'Usually slow, with an odd address, no identity, and sometimes carrying ads for the builder itself. ' +
          'It makes an established business look improvised.',
        cuidado: 'Someone in the family probably built it. Criticise the result, never the person.',
      };
  }

  return {
    situacao: 'They appear to have a working website of their own.',
    custo:
      'The angle here is not the absence of a site. It is what the current one fails to do: capture contacts, ' +
      'load fast on a phone, rank on Google, turn a visit into a booking.',
    cuidado:
      'The hardest lead on the list. Only write if you have a concrete, specific observation. Never argue about taste.',
  };
}

/** a reputação vira prova social — e prova social é o ativo que ele já tem */
export function reputacao(lead: Lead): string {
  if (!lead.rating) return 'No Google reviews yet.';
  const n = lead.reviews || 0;
  const nota = lead.rating.toFixed(1);

  if (n >= 100 && lead.rating >= 4.5)
    return (
      `${nota} stars across ${n} reviews. This is strong social proof they have already earned and ` +
      'currently have nowhere to display. Use it — it is their asset, not your claim.'
    );
  if (lead.rating < 4)
    return `${nota} stars across ${n} reviews. Below average. Do not mention the rating; it will read as an insult.`;
  return `${nota} stars across ${n} reviews.`;
}

/** "1200" vira "USD 1,200" — separador de milhar americano, sem centavos */
function emDolar(valor: number): string {
  return 'USD ' + new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(valor);
}

export interface OpcoesGringa {
  /** quanto será cobrado pelo site, em dólar; vazio deixa o preço fora do e-mail */
  precoUsd?: number | null;
  nomeEmpresa?: string;
}

export function montarPromptGringa(lead: Lead, opcoes: OpcoesGringa = {}): string {
  const { precoUsd = null, nomeEmpresa = 'Vertion Stack' } = opcoes;
  const d = diagnostico(lead);
  const origem = origemDoLead(lead);
  const idioma = origem.idiomaEmIngles;

  const dados = [
    `- Business name: ${lead.name}`,
    lead.category ? `- Type of business: ${lead.category}` : null,
    lead.address ? `- Address: ${lead.address}` : null,
    lead.city ? `- City: ${lead.city}` : null,
    origem.pais ? `- Country: ${origem.pais}` : null,
    lead.phone ? `- Phone: ${lead.phone}` : null,
    lead.instagram ? `- Instagram: ${lead.instagram}` : null,
    lead.website ? `- Listed website: ${lead.website}` : null,
    lead.hours ? `- Opening hours: ${lead.hours}` : null,
    lead.mapsUrl ? `- Google Maps listing: ${lead.mapsUrl}` : null,
    `- Reputation: ${reputacao(lead)}`,
    lead.notes ? `- Notes from prospecting: ${lead.notes}` : null,
  ]
    .filter(Boolean)
    .join('\n');

  const previa = lead.previaUrl
    ? `## THE STRONGEST CARD IN THIS EMAIL: THE SITE ALREADY EXISTS

I have already built them a working preview site. It is live right now:

${lead.previaUrl}

This changes everything about the email. I am not asking them to imagine anything and I am not asking
them to buy anything yet — I am showing them something that already exists, with their own name on it,
that I built before they ever replied to me.

Use this properly:
- Lead with it. The preview is the reason the email is worth opening, so it belongs near the top.
- Name it as something already done, not something offered. "I built you one" beats "I could build you one".
- This is reciprocity, and it is the strongest lever in the whole message: I gave first, unasked.
- It also removes the risk from replying. They are not agreeing to a meeting, they are clicking a link.
- Make the call to action about the preview itself, not about a sales call.

### Do not ask permission — the link is already in the email

**Never ask whether they want to see it.** No "would you like to see a demo?", no "can I send you a
mockup?", no "would it help if I put something together?", and no version of the same question wearing
different words. The site is built, it is live, and the link is in this email.

Asking throws away the entire advantage. It turns something already finished back into a favour they
have to grant, it invites a "no thanks" that costs them nothing to send, and it makes me sound like
every other person offering to do work later.

The call to action assumes they are going to click. It is about what happens after they look —
what they think, what they would change, what comes next — never about whether they would like to look.

### The demo is the floor, not the ceiling — say so

That preview was built from the outside in a few hours, with stock photos and text I wrote myself.
Not one thing on it came from them: no logo, no real photos, no prices, no menu, no story.

The email has to make that point, because it is the strongest thing in the whole pitch:

- Say plainly that this is a quick demo, put together before we had ever spoken.
- The real site is built around their own photos, their own words, their own prices, their own brand —
  and every part of it is theirs to change: layout, colours, sections, wording, all of it.
- Frame it exactly this way: if this is what I could do knowing nothing about them,
  what comes out once they are actually involved is a different thing entirely.
- **Never apologise for the demo and never call it rough.** It is proof of speed and skill.
  The moment it sounds like a draft that needs excusing, the whole advantage is gone.`
    : `## NO PREVIEW SITE YET

I have not built them a preview. Do not invent one and do not imply a site exists, and do not promise
to build one. The call to action has to earn a reply on its own — make it small enough that answering
costs them nothing.`;

  const preco = precoUsd
    ? `## THE PRICE: ${emDolar(precoUsd)}

Put this number in the email. Do not dance around it, and do not write "starting at" or "packages from" —
a real number is what makes an owner reply now instead of filing the email away to deal with later.

Where it goes matters:
- **Never before the demo link.** A price read before the value is just a cost.
- Right after they have seen what they get, in a plain sentence: the number, what it covers, nothing else.
- One number, said once, with confidence. No breakdown, no line items, no discount,
  no "normally X, for you Y".
- **Do not justify it and do not soften it.** A price that arrives with an explanation attached
  sounds like a price that can be argued down.`
    : `## NO PRICE IN THIS EMAIL

I have not set a number for this one. Do not invent a price, do not give a range, and do not hint at
one. If they ask what it costs, that is a reply — and a reply is what this email is for.`;

  return `You write cold emails for a small studio. They must be honest, specific and short, the kind a busy
small business owner actually answers.

I sell websites, landing pages and process automation to local businesses (I do NOT sell chatbots or
automatic customer service). I found this business on Google Maps, verified its web presence myself, and I
am writing one cold email to the owner.

Write that email.

## THE PHILOSOPHY (Vertion commercial rules, 15/12/2026). THIS IS THE POINT OF THE TASK.

- **One verified fact, one concrete idea, one simple question.** The fact is something I actually observed
  (below). The idea is what the demo makes easier. The question is about how their team handles the task
  (calls, quotes, bookings, service area).
- **No loss framing, no agitation, no emotional pressure.** Not having a site, or having an old one, is not
  proof that they lose money. Never say or imply they are losing customers, calls or revenue.
- **No persuasion tricks**: no fake urgency, no "only taking 3 clients", no curiosity bait, no future-pacing
  stories. A calm, specific email is the goal.
- **Reciprocity is real here**: the demo is already built and live. Say what it shows in one line.
- **No promises** of rankings, traffic, customers or results.

## WHAT I FOUND

${d.situacao}

**Careful:** ${d.cuidado}

## THE BUSINESS

${dados}

${previa}

${preco}

## HOW THE EMAIL MUST BE BUILT

**Language:** write in ${idioma}. Native register, the way a person there actually writes — not translated,
with no phrasing that gives away a non-native writer.

**Subject line:** under 8 words. Sentence case, like a real person wrote it. No emoji. No fake "Re:".

**First line:** the verified fact about them. Never open with "I hope this email finds you well".

**Length:** 60 to 110 words in the body, before the signature. Readable on one phone screen.

**Tone:** one business owner talking to another. Plain words, short sentences. No corporate vocabulary.
No stacked adjectives. No exclamation marks.

**Formatting:** plain text, one short paragraph per idea, blank line between. The demo link on its own line.

**Close:** exactly one question about how their team handles the calls or requests the demo is built
around ("Would you keep one number for all services or route calls by location?"). Never ask permission
to show something they can already see. No P.S.

## RULES YOU DO NOT BREAK

1. **Invent nothing.** No case studies, client names, statistics or numbers I did not give you.
2. **No false urgency.** Mention a reservation date only if I wrote one above. The demo is never "taken down".
3. **Comply with cold email law** (CAN-SPAM, and the legitimate-interest B2B route under GDPR and PECR):
   identify who is writing, make clear it is business outreach, keep a plain opt-out line, accurate subject,
   truthful sender, room for my real business address in the signature.
4. **Never disparage the person** or whoever built the old site.
5. **No attachments.** Never move a contact who declined to another channel.

## WHAT TO GIVE ME BACK

1. **Three subject lines**, and which one you would send.
2. **The email**, ready to paste, with a signature block marking where my name, business name, address and
   opt-out go.
3. **Follow-up 1** — 3 days later, in the same thread, with the demo link again and one question about the
   call button or the request path. Under 50 words.
4. **Follow-up 2** — 6 days after the first email: "I'll leave the preview here for reference… I'll close
   the loop on my side." Under 40 words. No question.
5. **One line** telling me which fact the email rests on, so I can double-check it before sending.

The business selling this is ${nomeEmpresa}.`;
}
