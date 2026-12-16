/**
 * Roda uma vez quando o site sobe (Next.js). Liga a vigia do robô
 * (lib/robo-vigia), que responde mensagem de cliente que ficou sem resposta
 * por reinício ou falha. Só no servidor de produção do PC; ROBO_VIGIA=0 desliga.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (process.env.NODE_ENV !== 'production' || process.env.ROBO_VIGIA === '0') return;
  const { iniciarVigia } = await import('./lib/robo-vigia');
  iniciarVigia();
}
