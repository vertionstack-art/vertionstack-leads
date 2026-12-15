# Migrações do Supabase

Já aplicadas no projeto `vertion-leads` (pphdllprqlrffuxywxmz), nesta ordem:

1. `0001_contas_e_assinatura.sql`
2. `papel_do_servidor` — cria o usuário de banco `app_vertion` (login, bypassrls)
   que o servidor da Vercel usa. Não está aqui de propósito: leva a senha
   (em forma de hash) e ela não deve ir para o GitHub. A senha em texto vive
   só no `.env.local` e na variável `SUPABASE_DB_URL` da Vercel.
3. `0002_conta_legada.sql`
4. `0003_funcoes_de_email.sql`
5. `0004_planos_basic_pro.sql`
6. `0005_stripe.sql`
7. `0006_perfil_financeiro_cobranca.sql`
8. `0007_foto_de_perfil.sql`
9. `0008_crm_funis.sql`
10. `0009_teste_gratis.sql`
11. `0010_busca_google.sql`
12. `0011_whatsapp_do_lead.sql`
13. `0012_buscas_feitas.sql`
14. `0013_plano_semanal.sql`
15. `0014_central.sql`
16. `0015_proposta_aberta.sql`

- `0030_nota_do_site.sql`: nota de 0 a 10 do site de quem já tem site (site_nota, site_avaliacao), 01/11/2026.
- `0031_concorrente.sql`: concorrente com site bom na busca do exterior (concorrente jsonb), 02/11/2026.
- `0032_redes.sql`: links das redes que a empresa publica no site (redes jsonb), 02/11/2026.
- `0033_email_frio.sql`: e-mails do exterior (emails_frios) e quem pediu para não receber (emails_bloqueados), 03/11/2026.
- `0034_respostas_e_traducao.sql`: respostas lidas do Gmail (emails_respostas, emails_frios.resposta_*) e tradução do nicho (traducoes_nicho), 03/11/2026.
- `0035_demo_no_email.sql`: link da demo em cada e-mail do exterior (emails_frios.demo_url), 03/11/2026.
- `0036_preco_no_email.sql`: valor do site no e-mail do exterior (emails_frios.preco e moeda), 03/11/2026.
- `0037_envio_marcado.sql`: hora marcada no e-mail do exterior (emails_frios.enviar_em), senha interna do cron (segredos_internos) e pg_cron + pg_net chamando /api/cron/emails?agendados=1 a cada minuto quando há e-mail vencido, 04/11/2026.
- `0038_whatsapp_conferido.sql`: cache da conferência de WhatsApp dos números da busca por CNAE (zap_conferidos), 02/12/2026.
- `0039_instagram_da_receita.sql`: o que o botão Procurar Instagram achou para cada CNPJ (cnae_instagram), 02/12/2026.
- `0040_ideia_do_followup.sql`: qual ideia da biblioteca de follow-up saiu em cada mensagem (conversa_mensagens.ideia), 03/12/2026.
- `0041_motivo_de_perda.sql`: motivo de perda do lead (leads.motivo_perda, leads.perdido_em) e o gatilho que marca a data e limpa ao sair de descartado, 03/12/2026.
- `0042_linkedin.sql`: prospecção pelo LinkedIn (linkedin_contatos: os decisores de cada empresa e a etapa; linkedin_acoes: convites, aceites, mensagens e respostas), 03/12/2026.
- `0043_followup_do_email.sql`: follow-up do e-mail do exterior (emails_frios.etapa 0 a 2, anterior_id, variante; único passa a ser conta+lead+etapa), 03/12/2026.
- `0044_memoria_comercial.sql`: memória comercial do lead (lead_comercial: fato, hipótese, dor confirmada, papel declarado, data combinada…) e eventos do funil novo (comercial_eventos: problema confirmado, prévia pedida/enviada, proposta enviada, aceite, transferência, recusa, número errado), 15/12/2026. Só acrescenta tabelas.
