/**
 * Abre o sistema e cuida das atualizações. O Iniciar.bat só chama este arquivo.
 *
 * Os lançamentos da loja ficam só na pasta `dados`, que nenhuma atualização substitui. Antes de abrir uma versão nova:
 *  1. guarda uma cópia do banco (dados/backups/antes-da-atualizacao-...db);
 *  2. ensaia a atualização em uma cópia e compara tudo o que estava lançado, linha por linha;
 *  3. só então abre. Se qualquer passo falhar, volta a versão anterior sozinho.
 */
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';

const PROG = import.meta.dirname;
const BANCO = resolve(PROG, process.env.BANCO || 'dados/loja.db');
const DADOS = dirname(BANCO), PASTA = join(DADOS, 'atualizacao');
const [PRONTA, ANTERIOR, PEDIDO, ESTADO, INSTALADA] = ['pronta', 'anterior', 'pedido.json', 'estado.json', 'instalada.txt'].map((x) => join(PASTA, x));
const ONDE = join(process.env.SISTEMA_LOJA_CASA || homedir(), '.sistema-da-loja.json');
const REINICIAR = 75;
const SEM_AVISO = '--disable-warning=ExperimentalWarning';

const dizer = (t) => console.log(`  ${t}`);
const json = (a) => { try { return JSON.parse(readFileSync(a, 'utf8')); } catch { return null; } };
/** Grava ao lado e troca: falta de luz no meio nunca deixa o arquivo pela metade. */
const gravar = (a, v) => { mkdirSync(dirname(a), { recursive: true }); writeFileSync(`${a}.novo`, typeof v === 'string' ? v : JSON.stringify(v)); renameSync(`${a}.novo`, a); };
/** Apaga arquivo ou pasta, sem seguir atalhos. O rmSync e o cpSync do Node falham no Windows quando o caminho tem acento. */
function apagar(a) {
  const s = lstatSync(a, { throwIfNoEntry: false });
  if (!s) return;
  if (s.isDirectory()) { for (const x of readdirSync(a)) apagar(join(a, x)); rmdirSync(a); } else { try { unlinkSync(a); } catch (e) { if (s.isSymbolicLink()) rmdirSync(a); else throw e; } }
}
/** Copia ao lado e troca de uma vez: nunca sobra um arquivo pela metade. */
const copiar = (de, para) => { mkdirSync(dirname(para), { recursive: true }); copyFileSync(de, `${para}.novo`); renameSync(`${para}.novo`, para); };
const versao = () => json(join(PROG, 'package.json')).version;
const arquivos = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? arquivos(join(d, e.name)) : [join(d, e.name)]));
const carimbo = () => { const d = new Date(), p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; };
const no = (arq, ...a) => spawnSync(process.execPath, [SEM_AVISO, join(PROG, arq), ...a], { cwd: PROG, stdio: ['ignore', 'inherit', 'pipe'], encoding: 'utf8' });

/** Troca os arquivos do programa, guardando os que saem. */
function aplicar(p) {
  const novos = arquivos(PRONTA).map((a) => relative(PRONTA, a));
  apagar(ANTERIOR);
  for (const a of novos) if (existsSync(join(PROG, a))) copiar(join(PROG, a), join(ANTERIOR, a));
  gravar(ESTADO, { fase: 'trocando', de: p.de, para: p.para, criados: novos.filter((a) => !existsSync(join(PROG, a))) });
  for (const a of novos) copiar(join(PRONTA, a), join(PROG, a));
  gravar(ESTADO, { ...json(ESTADO), fase: 'trocada' });
  apagar(PEDIDO);
  apagar(PRONTA);
}
/** Volta o programa e, se o banco já tinha sido mudado, a cópia feita antes. Só acontece antes de o sistema abrir: não há venda nova para perder. */
function desfazer(motivo) {
  const e = json(ESTADO);
  dizer(`A atualização não deu certo: ${motivo}`);
  if (existsSync(ANTERIOR)) for (const a of arquivos(ANTERIOR)) copiar(a, join(PROG, relative(ANTERIOR, a)));
  for (const a of e.criados ?? []) apagar(join(PROG, a));
  if (e.copia && e.abriu && existsSync(e.copia)) {
    for (const s of ['-wal', '-shm']) apagar(BANCO + s);
    copiar(e.copia, BANCO);
  }
  apagar(PEDIDO);
  apagar(PRONTA);
  gravar(ESTADO, { fase: 'desfeita', de: e.de, para: e.para, motivo, quando: new Date().toISOString() });
  dizer(`Voltei para a versão ${versao()}. Nada do que estava lançado mudou.`);
}

/** Copia e ensaia. Devolve o motivo, se não puder abrir. */
function conferirDados(e) {
  if (!existsSync(BANCO)) return null;
  dizer('Guardando uma cópia dos dados e conferindo a versão nova.');
  const copia = join(DADOS, 'backups', `antes-da-atualizacao-${carimbo()}.db`);
  mkdirSync(dirname(copia), { recursive: true });
  const r = no('server/ensaiar.ts', BANCO, copia);
  if (r.status !== 0) { console.error(r.stderr); return (r.stderr.match(/^MOTIVO: (.+)$/m)?.[1]) ?? 'a versão nova não conseguiu ler os dados da loja.'; }
  if (e) gravar(ESTADO, { ...e, copia });
  // Guarda as 10 últimas cópias de atualização.
  const dir = dirname(copia);
  for (const v of readdirSync(dir).filter((f) => f.startsWith('antes-da-atualizacao-')).sort().slice(0, -10)) apagar(join(dir, v));
  return null;
}

const ocupada = (porta) => new Promise((ok) => {
  const s = connect(porta, '127.0.0.1');
  s.once('connect', () => { s.destroy(); ok(true); }).once('error', () => ok(false));
  s.setTimeout(1500, () => { s.destroy(); ok(false); });
});

let filho = null;
/** Resolve com o código de saída e se chegou a abrir. */
const servir = (aoAbrir) => new Promise((ok) => {
  let abriu = false;
  filho = spawn(process.execPath, [SEM_AVISO, join(PROG, 'server/index.ts')], { cwd: PROG, stdio: ['inherit', 'inherit', 'inherit', 'ipc'], env: { ...process.env, LANCADOR: '1' } });
  filho.on('message', (m) => { if (m === 'no-ar' && !abriu) { abriu = true; aoAbrir(); } });
  filho.on('exit', (codigo) => { filho = null; ok({ codigo: codigo ?? 1, abriu }); });
});
// Fechar a janela preta fecha os dois; aqui só espera o sistema gravar a cópia do dia e sair.
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => { if (filho) filho.kill('SIGTERM'); else process.exit(0); });

const porta = Number(process.env.PORTA || 3333);
if (await ocupada(porta)) {
  const r = await servir(() => {});
  process.exit(r.codigo === REINICIAR ? 0 : r.codigo);
}

// Abrir o programa em uma pasta nova mostraria uma loja vazia, como se tudo tivesse sumido.
const outra = json(ONDE)?.banco;
if (!process.env.BANCO && !existsSync(BANCO) && outra && outra !== BANCO && existsSync(outra)) {
  console.log(`\n  A sua loja já funciona em outra pasta deste computador:\n  ${dirname(dirname(outra))}\n\n  Nada foi apagado. Abra o Iniciar.bat daquela pasta.\n  Para atualizar o sistema, entre nele e use Configurações > Atualizações.\n\n  Se quiser mesmo começar uma loja nova e vazia aqui, apague antes o arquivo\n  ${ONDE}\n`);
  process.exit(1);
}

for (;;) {
  let e = json(ESTADO);
  // Faltou luz no meio da troca: volta tudo e segue com a versão que funcionava.
  if (e?.fase === 'trocando') desfazer('o computador desligou no meio da atualização.');
  const p = json(PEDIDO);
  if (p && existsSync(PRONTA)) {
    dizer(`Atualizando da versão ${p.de} para a ${p.para}. Não feche esta janela.`);
    try { aplicar(p); } catch (x) {
      if (json(ESTADO)?.fase === 'trocando') desfazer('não consegui trocar os arquivos do programa.');
      else { apagar(PEDIDO); gravar(ESTADO, { fase: 'desfeita', de: p.de, para: p.para, motivo: 'não consegui guardar a versão atual.' }); }
      console.error(x);
    }
  }
  e = json(ESTADO);
  const atualizando = e?.fase === 'trocada' ? e : null;
  if (spawnSync(process.execPath, [join(PROG, 'preparar.mjs')], { cwd: PROG, stdio: 'inherit' }).status !== 0) {
    if (!atualizando) process.exit(2);
    desfazer('não consegui baixar ou montar a versão nova. Confira a internet.');
    continue;
  }
  const nova = existsSync(INSTALADA) ? readFileSync(INSTALADA, 'utf8').trim() !== versao() : existsSync(BANCO);
  if (nova) {
    const motivo = conferirDados(atualizando);
    if (motivo && atualizando) { desfazer(motivo); continue; }
    if (motivo) { console.log(`\n  Não abri o sistema para proteger os seus dados: ${motivo}\n  Nada foi mudado. Copie de volta os arquivos da versão anterior ou peça ajuda.\n`); process.exit(3); }
  }
  if (atualizando) gravar(ESTADO, { ...json(ESTADO), abriu: true });
  const r = await servir(() => {
    const x = json(ESTADO);
    if (x?.fase === 'trocada') { gravar(ESTADO, { fase: 'concluida', de: x.de, para: x.para, copia: x.copia, quando: new Date().toISOString() }); dizer(`Atualização concluída. Versão ${versao()}.`); }
    gravar(INSTALADA, versao());
    apagar(join(PROG, 'node_modules.anterior'));
    if (!process.env.BANCO) try { gravar(ONDE, { banco: BANCO }); } catch { /* sem permissão na pasta do usuário: só perde o aviso da pasta errada */ }
  });
  process.env.ABRIR = '';
  if (r.codigo === REINICIAR) continue;
  if (!r.abriu && r.codigo !== 0 && json(ESTADO)?.fase === 'trocada') { desfazer('a versão nova não abriu.'); continue; }
  process.exit(r.codigo);
}
