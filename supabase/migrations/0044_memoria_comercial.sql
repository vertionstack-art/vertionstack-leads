-- 0044: memória comercial do lead e eventos do funil novo, 15/12/2026.
--
-- Reformulação comercial (documento "Vertion-Plataforma" v1.0): todas as
-- IAs passam a ler e escrever o mesmo entendimento do lead, separado em
-- fato observado, hipótese e dor confirmada pelo próprio lead. E o Placar
-- ganha eventos com data (problema confirmado, prévia pedida/enviada,
-- proposta enviada, aceite, transferência) que nunca são inferidos por
-- clique.
--
-- Só acrescenta: nenhuma tabela ou coluna existente muda.

create table if not exists lead_comercial (
  conta_id uuid not null,
  lead_id text not null,
  -- papel_declarado, objetivo_do_negocio, fato, fonte_do_fato, hipotese,
  -- dor_confirmada, processo_atual, ferramenta_a_preservar,
  -- resultado_desejado, proxima_acao, responsavel_acao, data_combinada,
  -- motivo_transferencia
  campos jsonb not null default '{}'::jsonb,
  -- quem mexeu por último: 'robo', 'copiloto', 'lucas'
  atualizado_por text,
  atualizado_em timestamptz not null default now(),
  primary key (conta_id, lead_id)
);

create table if not exists comercial_eventos (
  id bigint generated always as identity primary key,
  conta_id uuid not null,
  lead_id text not null,
  -- problema_confirmado, resumo_encaminhado, previa_solicitada, previa_enviada,
  -- proposta_enviada, aceite, transferencia, transferencia_falhou, recusa,
  -- numero_errado, data_combinada, revisao
  tipo text not null,
  detalhe text,
  origem text,
  -- chave para não gravar o mesmo evento duas vezes (ex.: id da mensagem + tipo)
  chave text,
  criado_em timestamptz not null default now()
);

create unique index if not exists comercial_eventos_chave on comercial_eventos (conta_id, chave) where chave is not null;
create index if not exists comercial_eventos_lead on comercial_eventos (conta_id, lead_id, criado_em);
create index if not exists comercial_eventos_tipo on comercial_eventos (conta_id, tipo, criado_em);

grant select, insert, update, delete on lead_comercial to app_vertion;
grant select, insert, update, delete on comercial_eventos to app_vertion;
grant usage, select on all sequences in schema public to app_vertion;
