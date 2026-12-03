/**
 * Botão "Atualizar base" da busca por CNAE (02/12/2026).
 *
 * A atualização em si é o C:\cnpj-leads\atualizar-mes.ps1: carrega o mês
 * novo da Receita num arquivo separado e só troca no fim. Aqui a ferramenta
 * só dispara o script (o servidor roda no mesmo PC) e lê o log dele para
 * mostrar o andamento.
 *
 * Nada aqui abre o DuckDB: o painel consulta o andamento a cada poucos
 * segundos, e uma conexão aberta impediria o script de trocar o arquivo.
 */

import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const PASTA = process.env.CNPJ_PASTA || 'C:/cnpj-leads';
const LOGS = path.join(PASTA, 'logs');
const SCRIPT = path.join(PASTA, 'atualizar-mes.ps1');
const PID = path.join(LOGS, 'atualizando.pid');
const SHARE = 'https://arquivos.receitafederal.gov.br/public.php/dav/files/YggdBLfdninEJX9/';

function vivo(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function atualizando(): boolean {
  if (!existsSync(PID)) return false;
  const pid = Number(readFileSync(PID, 'utf8').trim());
  return Number.isFinite(pid) && pid > 0 && vivo(pid);
}

/** o log mais recente do atualizar-mes.ps1: as linhas do script e o progresso do download */
export function ultimoLog(): { arquivo: string; quando: string; linhas: string[] } | null {
  if (!existsSync(LOGS)) return null;
  const logs = readdirSync(LOGS)
    .filter((f) => /^atualizar-.*\.log$/.test(f))
    .map((f) => ({ f, t: statSync(path.join(LOGS, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  if (!logs.length) return null;
  const bruto = readFileSync(path.join(LOGS, logs[0].f));
  // o script escreve UTF-8 (com BOM na 1ª linha); o Python, pelo cmd, escreve no código da página
  const texto = bruto.toString('utf8').replace(/^\uFEFF/, '').replace(/\uFEFF/g, '');
  const linhas = texto
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter(Boolean)
    // tira o detalhe técnico do Python, fica o que a pessoa entende
    .filter((l) => !/^\s+(ok em|criando indices|gerando tel_freq)/.test(l));
  return { arquivo: logs[0].f, quando: new Date(logs[0].t).toISOString(), linhas: linhas.slice(-14) };
}

let cacheMes: { em: number; mes: string | null } | null = null;

/** o mês mais novo publicado pela Receita (consulta no máximo a cada 6 horas) */
export async function mesMaisNovoNaReceita(): Promise<string | null> {
  if (cacheMes && Date.now() - cacheMes.em < 6 * 3600_000) return cacheMes.mes;
  try {
    const r = await fetch(SHARE, { method: 'PROPFIND', headers: { Depth: '1' }, signal: AbortSignal.timeout(15_000), cache: 'no-store' });
    const xml = await r.text();
    const meses = [...xml.matchAll(/\/(\d{4}-\d{2})\/<\/d:href>/g)].map((m) => m[1]).sort();
    cacheMes = { em: Date.now(), mes: meses[meses.length - 1] || null };
  } catch {
    cacheMes = { em: Date.now() - 5 * 3600_000, mes: cacheMes?.mes ?? null }; // tenta de novo em 1 hora
  }
  return cacheMes.mes;
}

export function iniciarAtualizacao(): { ok: boolean; erro?: string } {
  if (!existsSync(SCRIPT)) return { ok: false, erro: 'O script de atualização não foi encontrado neste PC.' };
  if (atualizando()) return { ok: false, erro: 'A atualização já está rodando.' };
  const p = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT], {
    cwd: PASTA,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  p.unref();
  return { ok: true };
}
