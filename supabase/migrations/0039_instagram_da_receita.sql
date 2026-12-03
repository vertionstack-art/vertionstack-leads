-- 0039: o que o botão "Procurar Instagram" da busca por CNAE achou (02/12/2026).
--
-- Para cada CNPJ: o Instagram (quando achou), de onde veio (site da empresa
-- ou perfil do WhatsApp Business), se o número é WhatsApp Business e o
-- perfil comercial lido. Guardado para não procurar duas vezes. Não achar
-- não descarta nada: o Instagram é um extra do lead.

create table if not exists cnae_instagram (
  cnpj          text primary key,              -- 14 dígitos
  instagram     text,                          -- https://instagram.com/perfil, ou null se não achou
  fonte         text,                          -- 'site' | 'whatsapp' | null
  business      boolean,                       -- o número é WhatsApp Business (null = não deu para saber)
  perfil        jsonb,                         -- categoria, descrição, e-mail, site e endereço do WhatsApp Business
  procurado_em  timestamptz not null default now()
);
alter table cnae_instagram enable row level security;
grant select, insert, update, delete on cnae_instagram to app_vertion;
