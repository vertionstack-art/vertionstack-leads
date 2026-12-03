-- 0043: follow-up do e-mail do exterior, 03/12/2026.
--
-- Até aqui era um e-mail só por empresa (decisão de 02/11). Agora, com os
-- templates que o Lucas trouxe: o primeiro e-mail (etapa 0) e até 2
-- follow-ups (etapas 1 e 2), que saem como resposta na mesma conversa
-- (In-Reply-To), só para quem não respondeu nem pediu para sair.
-- variante: qual dos 3 modelos do primeiro e-mail saiu (direta, competitiva, sem_site).

alter table emails_frios add column if not exists etapa smallint not null default 0 check (etapa between 0 and 2);
alter table emails_frios add column if not exists anterior_id uuid references emails_frios(id) on delete set null;
alter table emails_frios add column if not exists variante text;
alter table emails_frios drop constraint if exists emails_frios_conta_id_lead_id_key;
alter table emails_frios drop constraint if exists emails_frios_conta_lead_etapa;
alter table emails_frios add constraint emails_frios_conta_lead_etapa unique (conta_id, lead_id, etapa);
