-- 0040: qual ideia da biblioteca de follow-up (lib/followup-ideias) saiu em cada mensagem, 03/12/2026.
--
-- "começo+argumento" (ex.: 'voltando+dor-3'). Serve para nunca mandar o
-- mesmo argumento duas vezes para o mesmo lead e para não repetir, com
-- outros leads, o que saiu há pouco.

alter table conversa_mensagens add column if not exists ideia text;
create index if not exists conversa_mensagens_ideia on conversa_mensagens (conta_id, criado_em desc) where ideia is not null;
