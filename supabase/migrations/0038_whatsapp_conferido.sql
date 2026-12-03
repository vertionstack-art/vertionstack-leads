-- 0038: resultado da conferência "esse número tem WhatsApp?" (02/12/2026).
--
-- A busca por CNAE (base da Receita) traz celulares de 8 dígitos que podem
-- não ter WhatsApp. A conferência pergunta ao WhatsApp pela Evolution
-- (/chat/whatsappNumbers) e guarda a resposta aqui, para o mesmo número
-- nunca ser perguntado duas vezes: perguntar em massa chama atenção do
-- WhatsApp. Vale para todas as contas (é um fato sobre o número).

create table if not exists zap_conferidos (
  numero       text primary key,          -- 55 + DDD + número, como foi perguntado
  tem          boolean not null,
  real         text,                      -- o número da conta, quando o WhatsApp corrige o 9
  conferido_em timestamptz not null default now()
);
alter table zap_conferidos enable row level security;
grant select, insert, update, delete on zap_conferidos to app_vertion;
