-- 0042: prospecção pelo LinkedIn, 03/12/2026.
--
-- O LinkedIn é um CANAL, não uma origem: a empresa continua sendo o lead
-- (veio do Google, da Receita ou do cadastro à mão) e cada decisor dela que
-- você aborda no LinkedIn é um contato aqui. Nada sai sozinho no LinkedIn:
-- a ferramenta acha, escreve e organiza; você clica e cola (os termos do
-- LinkedIn proíbem automação e restringem a conta).
--
-- Etapas: achar (sem perfil ainda) → pronto (tem perfil) → convite →
-- conectado → mensagem → conversando; ou sem_resposta / descartado.

create table if not exists linkedin_contatos (
  id bigserial primary key,
  conta_id uuid not null references contas(id) on delete cascade,
  lead_id text not null,
  nome text not null,
  cargo text,
  perfil_url text,
  etapa text not null default 'achar'
    check (etapa in ('achar', 'pronto', 'convite', 'conectado', 'mensagem', 'conversando', 'sem_resposta', 'descartado')),
  etapa_em timestamptz not null default now(),
  followups int not null default 0,
  criado_em timestamptz not null default now(),
  unique (conta_id, lead_id, nome)
);
create index if not exists linkedin_contatos_etapa on linkedin_contatos (conta_id, etapa, etapa_em);
create unique index if not exists linkedin_contatos_perfil on linkedin_contatos (conta_id, perfil_url) where perfil_url is not null;

-- o que você fez com cada contato: conta os convites da semana e alimenta o Placar
create table if not exists linkedin_acoes (
  id bigserial primary key,
  conta_id uuid not null references contas(id) on delete cascade,
  contato_id bigint not null references linkedin_contatos(id) on delete cascade,
  tipo text not null check (tipo in ('convite', 'aceitou', 'mensagem', 'followup', 'respondeu', 'encerrou')),
  texto text,
  criado_em timestamptz not null default now()
);
create index if not exists linkedin_acoes_conta on linkedin_acoes (conta_id, tipo, criado_em desc);

alter table linkedin_contatos enable row level security;
alter table linkedin_acoes enable row level security;

-- o site entra no banco como app_vertion (as tabelas criadas pelo supabase_admin não herdam a permissão)
grant select, insert, update, delete on linkedin_contatos, linkedin_acoes to app_vertion;
grant usage, select on sequence linkedin_contatos_id_seq, linkedin_acoes_id_seq to app_vertion;
