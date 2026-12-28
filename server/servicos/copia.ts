import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs';
import { copyFile, mkdir, readdir, rename, rm, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { Banco } from '../banco.ts';
import { gravarNota, lerConfig, lerNota } from '../config.ts';
import { agora, Erro, hoje } from '../nucleo.ts';

/* Cópia fora do computador: uma pasta que o Google Drive para computador envia para a nuvem. */
export type EstadoCopia = { ultima: string | null; tentativa: string | null; erro: string | null; marca: number; arquivo: string | null };
const VAZIO: EstadoCopia = { ultima: null, tentativa: null, erro: null, marca: -1, arquivo: null };
export const SUBPASTA = 'Copias do sistema da loja';
const A_CADA_MIN = 120;
const MANTER = 30;

export const estadoCopia = (bd: Banco): EstadoCopia => ({ ...VAZIO, ...lerNota<Partial<EstadoCopia>>(bd, 'copia_estado') });
/** Muda a cada lançamento: sem novidade, não há o que copiar. */
const marca = (bd: Banco) => bd.valor('SELECT (SELECT COALESCE(MAX(id), 0) FROM trilha) + (SELECT COALESCE(MAX(id), 0) FROM auditoria)');
const ehPasta = (p: string) => { try { return statSync(p).isDirectory(); } catch { return false; } };

/** Onde o Google Drive costuma ficar: unidade própria (G:\Meu Drive) ou pasta do usuário. */
export function acharDrive(): string[] {
  const nomes = ['Meu Drive', 'My Drive'];
  const bases = [homedir(), path.join(homedir(), 'Google Drive')];
  if (process.platform === 'win32') for (const l of 'DEFGHIJKLMNOPQRSTUVWXYZ') bases.push(`${l}:\\`);
  if (process.platform === 'darwin') {
    const nuvem = path.join(homedir(), 'Library', 'CloudStorage');
    if (ehPasta(nuvem)) for (const d of readdirSync(nuvem).filter((x) => x.startsWith('GoogleDrive'))) bases.push(path.join(nuvem, d));
  }
  return bases.flatMap((b) => nomes.map((n) => path.join(b, n))).filter(ehPasta);
}

export function validarPasta(bd: Banco, pasta: string) {
  const p = pasta.trim();
  if (!p) return '';
  if (/^(\\\\|\/\/)/.test(p)) throw new Erro('Escolha uma pasta deste computador, e não um endereço de rede.');
  if (!path.isAbsolute(p)) throw new Erro('Escreva o caminho completo da pasta, como G:\\Meu Drive.');
  if (!ehPasta(p)) throw new Erro('Esta pasta não foi encontrada no computador onde o sistema roda. Confira se o Google Drive está aberto nele.');
  const fora = bd.pasta && path.relative(bd.pasta, path.resolve(p));
  if (fora !== null && !fora.startsWith('..') && !path.isAbsolute(fora)) throw new Erro('Escolha uma pasta fora da pasta do sistema.');
  return path.resolve(p);
}
async function resumo(arq: string) {
  const h = createHash('sha256');
  await pipeline(createReadStream(arq), h);
  return h.digest('hex');
}

let copiando: Promise<EstadoCopia> | null = null;
/** Copia, confere byte a byte e só então troca a cópia do dia. Uma falha nunca estraga a cópia anterior. */
export const copiarAgora = (bd: Banco) => (copiando ??= copiar(bd).finally(() => { copiando = null; }));
async function copiar(bd: Banco): Promise<EstadoCopia> {
  const antes = estadoCopia(bd);
  const m = marca(bd);
  let e: EstadoCopia;
  try {
    const pasta = lerConfig(bd).copia.pasta;
    if (!pasta) throw new Erro('Escolha a pasta do Google Drive antes de copiar.');
    if (!ehPasta(pasta)) throw new Erro('A pasta do Google Drive não foi encontrada. Confira se o Google Drive está aberto no computador do sistema.');
    const origem = bd.backup(hoje());
    if (!origem) throw new Erro('Cópia indisponível neste ambiente.');
    const dir = path.join(pasta, SUBPASTA);
    await mkdir(dir, { recursive: true });
    const nome = `loja-${hoje()}.db`;
    const final = path.join(dir, nome);
    const tmp = path.join(dir, `${nome}.enviando`);
    await copyFile(origem, tmp);
    if (await resumo(origem) !== await resumo(tmp)) { await rm(tmp, { force: true }); throw new Erro('A cópia saiu diferente do original. O sistema vai tentar de novo.'); }
    // O Google Drive pode estar enviando o arquivo antigo e não deixar trocar: nesse caso, grava por cima.
    try { await rename(tmp, final); } catch { await copyFile(tmp, final); await rm(tmp, { force: true }); }
    const todas = (await readdir(dir)).filter((f) => /^loja-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort();
    // Guarda as 30 últimas e mais a última de cada mês.
    const doMes = new Map(todas.map((f) => [f.slice(5, 12), f]));
    for (const f of todas.slice(0, -MANTER)) if (doMes.get(f.slice(5, 12)) !== f) await unlink(path.join(dir, f)).catch(() => {});
    e = { ultima: agora(), tentativa: agora(), erro: null, marca: m, arquivo: final };
  } catch (x) {
    if (!(x instanceof Erro)) console.error('Cópia no Google Drive:', x);
    e = { ...antes, tentativa: agora(), erro: x instanceof Erro ? x.message : 'Não foi possível gravar na pasta do Google Drive. Confira o espaço livre e se ele está aberto.' };
  }
  gravarNota(bd, 'copia_estado', e);
  return e;
}

let pedida = false;
/** Fechar o caixa é uma boa hora de copiar: o dia está completo. */
export const pedirCopia = () => { pedida = true; };
export async function rotinaCopia(bd: Banco) {
  if (!lerConfig(bd).copia.pasta) return;
  const e = estadoCopia(bd);
  const passou = (q: string | null, min: number) => !q || q <= agora(-min);
  // Depois de uma falha, tenta de novo em 10 minutos.
  if (e.erro ? !passou(e.tentativa, 10) : !pedida && !passou(e.ultima, A_CADA_MIN)) return;
  pedida = false;
  if (!e.erro && e.marca === marca(bd) && e.arquivo && existsSync(e.arquivo) && e.ultima?.slice(0, 10) === hoje()) return;
  await copiarAgora(bd);
}
/** Para o aviso na tela inicial. */
export function alertaCopia(bd: Banco): 'sem_pasta' | 'falhou' | null {
  if (!lerConfig(bd).copia.pasta) return 'sem_pasta';
  const e = estadoCopia(bd);
  return e.erro && (!e.ultima || e.ultima <= agora(-24 * 60)) ? 'falhou' : null;
}
