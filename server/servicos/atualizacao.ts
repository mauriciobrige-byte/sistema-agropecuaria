import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import type { Banco } from '../banco.ts';
import { gravarNota, lerNota } from '../config.ts';
import { agora, type Contexto, Erro, hoje, TZ } from '../nucleo.ts';

/*
 * Atualização pelo próprio sistema. As versões ficam no GitHub, e só saem depois de todos os testes.
 * Aqui só baixa e confere: quem troca os arquivos, com o sistema fechado, é o iniciar.mjs.
 */
const ENDERECO = process.env.ATUALIZACOES || 'https://api.github.com/repos/mauriciobrige-byte/sistema-agropecuaria/releases/latest';
const ARQUIVO = 'sistema-agropecuaria.zip';
export const VERSAO: string = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;
/** Código de saída que o iniciar.mjs entende como "abra de novo". */
export const REINICIAR = 75;

type Nova = { versao: string; novidades: string; url: string; sha256: string; procurado_em: string };
const NOTA = 'atualizacao';
const partes = (v: string) => /^(\d+)\.(\d+)\.(\d+)$/.exec(v)?.slice(1).map(Number) ?? null;
export function maisNova(a: string, b: string) {
  const x = partes(a), y = partes(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! > y[i]!;
  return false;
}
/** Só o Iniciar.bat sabe trocar a versão e abrir de novo. A loja fictícia não atualiza. */
export const podeAtualizar = (bd: Banco) => process.env.LANCADOR === '1' && !!bd.pasta && !lerNota(bd, 'loja_ficticia');
const pastaDe = (bd: Banco) => path.join(bd.pasta!, 'atualizacao');
const ler = (a: string) => { try { return JSON.parse(readFileSync(a, 'utf8')); } catch { return null; } };

export const temNova = (bd: Banco) => { const n = lerNota<Nova>(bd, NOTA); return n && maisNova(n.versao, VERSAO) ? n : null; };
export function estado(bd: Banco) {
  const n = lerNota<Nova>(bd, NOTA), nova = temNova(bd);
  const u = bd.pasta ? ler(path.join(pastaDe(bd), 'estado.json')) : null;
  return {
    versao: VERSAO, pode: podeAtualizar(bd), procurado_em: n?.procurado_em ?? null, nova: nova && { versao: nova.versao, novidades: nova.novidades },
    ultima: u && ['concluida', 'desfeita'].includes(u.fase) ? { fase: u.fase, de: u.de, para: u.para, motivo: u.motivo ?? null, quando: u.quando ? agoraDe(u.quando) : null } : null,
    caixa_aberto: bd.valor('SELECT COUNT(*) FROM caixas WHERE fechado_em IS NULL') > 0,
    historico: bd.todos(`SELECT quando, detalhes FROM auditoria WHERE acao = 'sistema.atualizado' ORDER BY id DESC LIMIT 20`).map((a) => ({ quando: a.quando, ...JSON.parse(a.detalhes) })),
  };
}
const agoraDe = (iso: string) => new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, dateStyle: 'short', timeStyle: 'medium' }).format(new Date(iso));

const SEM_INTERNET = 'Não consegui falar com o GitHub. Confira a internet do computador do sistema e tente de novo.';
export async function procurar(bd: Banco) {
  let r: Response;
  try { r = await fetch(ENDERECO, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'sistema-loja' }, signal: AbortSignal.timeout(20_000) }); } catch { throw new Erro(SEM_INTERNET); }
  if (!r.ok) throw new Erro(r.status === 404 ? 'Ainda não há versão publicada.' : SEM_INTERNET);
  const j = await r.json() as { tag_name: string; body?: string; assets?: { name: string; browser_download_url: string; digest?: string }[] };
  const versao = j.tag_name.replace(/^v/, ''), a = j.assets?.find((x) => x.name === ARQUIVO), sha256 = a?.digest?.replace(/^sha256:/, '') ?? '';
  if (!partes(versao) || !a || !/^[0-9a-f]{64}$/.test(sha256)) throw new Erro('A versão publicada está incompleta. Tente de novo mais tarde.');
  gravarNota(bd, NOTA, { versao, novidades: (j.body ?? '').slice(0, 8000), url: a.browser_download_url, sha256, procurado_em: agora() } satisfies Nova);
  return estado(bd);
}
/** Uma vez por dia, sem incomodar se não houver internet. */
let tentou = '';
export async function rotinaAtualizacao(bd: Banco) {
  if (!podeAtualizar(bd) || tentou === hoje()) return;
  tentou = hoje();
  await procurar(bd).catch(() => {});
}

/** Abre o pacote e recusa qualquer coisa que tocasse nos dados da loja ou saísse da pasta do programa. */
export function abrirPacote(zip: Uint8Array, versao: string): Map<string, Uint8Array> {
  const r = new Map<string, Uint8Array>();
  let bruto: Record<string, Uint8Array>;
  try { bruto = unzipSync(zip); } catch { throw new Erro('O arquivo baixado veio com defeito. Tente de novo.'); }
  for (const [nome, dados] of Object.entries(bruto)) {
    if (nome.endsWith('/')) continue;
    const p = nome.split('/').slice(1);
    if (!p.length || p.some((x) => !x || x === '..' || x === '.' || /[\\:]/.test(x)) || ['dados', 'node_modules', 'dist', '.git'].includes(p[0]!.toLowerCase()) || /\.(db|env)/i.test(p.at(-1)!)) throw new Erro('O pacote da atualização tem um arquivo que não devia. Nada foi mudado.');
    r.set(p.join('/'), dados);
  }
  const pk = r.get('package.json');
  if (!pk || JSON.parse(strFromU8(pk)).version !== versao || !r.has('iniciar.mjs') || !r.has('server/ensaiar.ts') || !r.has('server/index.ts')) throw new Erro('O pacote da atualização está incompleto. Nada foi mudado.');
  return r;
}

/** Apaga arquivo ou pasta, sem seguir atalhos. O rmSync e o cpSync do Node falham no Windows quando o caminho tem acento. */
function apagar(a: string) {
  const s = lstatSync(a, { throwIfNoEntry: false });
  if (!s) return;
  if (s.isDirectory()) { for (const x of readdirSync(a)) apagar(path.join(a, x)); rmdirSync(a); } else { try { unlinkSync(a); } catch (e) { if (s.isSymbolicLink()) rmdirSync(a); else throw e; } }
}

let reiniciar: (() => void) | null = null;
export const aoReiniciar = (fn: () => void) => { reiniciar = fn; };
let baixando = false;
/** Baixa, confere, guarda uma cópia e pede para o iniciar.mjs trocar a versão. */
export async function atualizar(c: Contexto) {
  c.exigirMaster('Só o administrador atualiza o sistema.');
  const bd = c.bd;
  if (!podeAtualizar(bd)) throw new Erro('Abra o sistema pelo Iniciar.bat para poder atualizar por aqui.');
  if (baixando) throw new Erro('A atualização já começou. Espere um instante.');
  baixando = true;
  try {
    await procurar(bd);
    const n = temNova(bd);
    if (!n) throw new Erro('O sistema já está na versão mais nova.');
    let zip: Uint8Array;
    try {
      const r = await fetch(n.url, { headers: { 'user-agent': 'sistema-loja' }, signal: AbortSignal.timeout(180_000) });
      if (!r.ok) throw new Error(String(r.status));
      zip = new Uint8Array(await r.arrayBuffer());
    } catch { throw new Erro('Não consegui baixar a versão nova. Nada foi mudado. Confira a internet e tente de novo.'); }
    if (createHash('sha256').update(zip).digest('hex') !== n.sha256) throw new Erro('O arquivo baixado veio com defeito. Nada foi mudado. Tente de novo.');
    const pacote = abrirPacote(zip, n.versao);
    const pasta = pastaDe(bd), pronta = path.join(pasta, 'pronta'), pedido = path.join(pasta, 'pedido.json');
    apagar(pedido);
    apagar(pronta);
    for (const [a, dados] of pacote) { const d = path.join(pronta, ...a.split('/')); mkdirSync(path.dirname(d), { recursive: true }); writeFileSync(d, dados); }
    c.auditar('sistema.atualizar', undefined, null, { de: VERSAO, para: n.versao });
    bd.backup(hoje());
    // O pedido é o último a ser gravado: sem ele, nada acontece.
    writeFileSync(`${pedido}.novo`, JSON.stringify({ de: VERSAO, para: n.versao }));
    renameSync(`${pedido}.novo`, pedido);
    setTimeout(() => reiniciar?.(), 600);
    return { de: VERSAO, para: n.versao };
  } finally { baixando = false; }
}

/** Ao abrir, anota a troca de versão, para ficar no histórico. */
export function anotarVersao(bd: Banco, c: Contexto) {
  const antes = lerNota<string>(bd, 'versao_do_sistema');
  if (antes === VERSAO) return;
  gravarNota(bd, 'versao_do_sistema', VERSAO);
  if (antes) c.auditar('sistema.atualizado', undefined, null, { de: antes, para: VERSAO });
}
