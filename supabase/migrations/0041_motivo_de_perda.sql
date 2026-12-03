-- 0041: motivo de perda do lead, 03/12/2026.
--
-- Quando um lead vira "descartado" (Perdido no CRM), a tela pergunta o
-- porquê (lib/perda.ts). O Placar de vendas conta os motivos.
-- perdido_em nasce sozinho na passagem para descartado; sair de descartado
-- limpa os dois, para um lead que volta não carregar motivo velho.

alter table leads add column if not exists motivo_perda text;
alter table leads add column if not exists perdido_em timestamptz;

create or replace function leads_marca_perda() returns trigger language plpgsql as $$
begin
  if new.status = 'descartado' and old.status is distinct from 'descartado' then
    new.perdido_em := now();
  elsif new.status is distinct from 'descartado' then
    new.perdido_em := null;
    new.motivo_perda := null;
  end if;
  return new;
end $$;

drop trigger if exists leads_marca_perda on leads;
create trigger leads_marca_perda before update of status on leads
  for each row execute function leads_marca_perda();

-- quem já estava perdido conta desde a última mexida
update leads set perdido_em = updated_at where status = 'descartado' and perdido_em is null;

create index if not exists leads_perdidos on leads (conta_id, perdido_em desc) where status = 'descartado';
