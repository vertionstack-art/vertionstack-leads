/**
 * Como estão os backups no Google Drive (02/12/2026).
 *
 * O backup roda fora da ferramenta (C:\vertion-backup\backup.ps1, agendado
 * no Windows: semanal aos domingos e mensal no dia 16) e deixa um log por
 * execução. Aqui o painel lê esses logs e devolve um aviso quando:
 *   - o último backup terminou com erro;
 *   - faz tempo demais que nenhum backup dá certo (o PC ficou desligado, a
 *     tarefa sumiu, o Google cortou o acesso...).
 * Sem problema, devolve null e o painel não mostra nada.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const PASTA = process.env.BACKUP_PASTA || 'C:/vertion-backup';
const DIA = 24 * 3600_000;

export interface AvisoBackup {
  titulo: string;
  detalhe: string;
}

interface Execucao {
  tipo: 'semanal' | 'mensal' | 'tudo';
  em: number;
  ok: boolean;
  texto: string;
}

function execucoes(): Execucao[] {
  const logs = path.join(PASTA, 'logs');
  if (!existsSync(logs)) return [];
  return readdirSync(logs)
    .map((f) => /^backup-.*-(semanal|mensal|tudo)\.log$/.exec(f))
    .filter((m): m is RegExpExecArray => Boolean(m))
    .map((m) => {
      const arq = path.join(logs, m[0]);
      const texto = readFileSync(arq, 'utf8');
      return { tipo: m[1] as Execucao['tipo'], em: statSync(arq).mtimeMs, ok: texto.includes('FIM: tudo enviado'), texto };
    })
    .sort((a, b) => b.em - a.em);
}

const dataBr = (ms: number) => new Date(ms).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });

/** o motivo em português, a partir do que o rclone escreveu no log */
function motivo(texto: string): string {
  if (/invalid_grant|unauthorized_client|invalid_client|token|oauth|401|403/i.test(texto)) {
    return 'O Google recusou o acesso do backup. Pode ser o acesso compartilhado do rclone que foi desligado: é preciso criar um acesso próprio no Google Cloud (peça ao Claude o passo a passo).';
  }
  if (/storageQuotaExceeded|quota/i.test(texto)) return 'O Google Drive está sem espaço.';
  if (/no such host|dial tcp|timeout|connection/i.test(texto)) return 'Sem internet na hora do backup. Ele tenta de novo no próximo horário.';
  if (/docker|pg_dump|exportar/i.test(texto)) return 'Não deu para exportar o banco: confira se o Docker Desktop está aberto.';
  if (/rclone\.conf/i.test(texto)) return 'O Google Drive foi desconectado do backup.';
  return 'Veja o registro em C:\\vertion-backup\\logs.';
}

export function avisoDoBackup(agora = Date.now()): AvisoBackup | null {
  if (!existsSync(PASTA)) return null; // backup nunca foi montado neste PC
  if (!existsSync(path.join(PASTA, 'rclone.conf'))) {
    return { titulo: 'O backup no Google Drive está desconectado.', detalhe: 'Peça ao Claude para conectar o Drive de novo.' };
  }
  const todas = execucoes();
  if (!todas.length) return null;

  // a última execução de qualquer tipo deu errado
  const ultima = todas[0];
  if (!ultima.ok) {
    return { titulo: `O backup no Google Drive falhou em ${dataBr(ultima.em)}.`, detalhe: motivo(ultima.texto) };
  }

  // o banco (semanal) não tem backup bom há mais de 9 dias
  const bancoOk = todas.find((e) => e.ok && (e.tipo === 'semanal' || e.tipo === 'tudo'));
  if (!bancoOk || agora - bancoOk.em > 9 * DIA) {
    return {
      titulo: 'O backup semanal no Google Drive está atrasado.',
      detalhe: bancoOk ? `O último que deu certo foi em ${dataBr(bancoOk.em)}. O PC estava desligado no domingo de manhã?` : 'Nenhum backup do banco deu certo ainda.',
    };
  }

  // a base da Receita (mensal) não tem backup bom há mais de 40 dias
  const receitaOk = todas.find((e) => e.ok && (e.tipo === 'mensal' || e.tipo === 'tudo'));
  if (receitaOk && agora - receitaOk.em > 40 * DIA) {
    return { titulo: 'O backup mensal da base da Receita está atrasado.', detalhe: `O último que deu certo foi em ${dataBr(receitaOk.em)}.` };
  }
  return null;
}
