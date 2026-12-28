/**
 * Deixa o sistema pronto para abrir: baixa o necessário e monta as telas, só quando falta ou quando a versão mudou.
 * Sem isso, quem copia uma versão nova por cima continuaria vendo as telas antigas.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const pasta = import.meta.dirname;
const arquivos = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? arquivos(join(d, e.name)) : [join(d, e.name)])).sort();
const marca = (lista) => { const h = createHash('sha256'); for (const a of lista) h.update(readFileSync(a)); return h.digest('hex'); };
const lida = (a) => (existsSync(a) ? readFileSync(a, 'utf8') : '');
/** Apaga arquivo ou pasta, sem seguir atalhos. O rmSync e o cpSync do Node falham no Windows quando o caminho tem acento. */
function apagar(a) {
  const s = lstatSync(a, { throwIfNoEntry: false });
  if (!s) return;
  if (s.isDirectory()) { for (const x of readdirSync(a)) apagar(join(a, x)); rmdirSync(a); } else { try { unlinkSync(a); } catch (e) { if (s.isSymbolicLink()) rmdirSync(a); else throw e; } }
}
const rodar = (comando) => spawnSync(comando, { cwd: pasta, shell: true, stdio: 'inherit' }).status === 0;

const pacotes = marca([join(pasta, 'package-lock.json')]);
const modulos = join(pasta, 'node_modules'), guardados = join(pasta, 'node_modules.anterior');
const marcaPacotes = join(modulos, '.versao-da-loja');
// Atualização desfeita: os pacotes da versão que funcionava estão guardados, e não precisa de internet para voltar.
if (lida(marcaPacotes) !== pacotes && lida(join(guardados, '.versao-da-loja')) === pacotes) {
  apagar(modulos);
  renameSync(guardados, modulos);
}
if (lida(marcaPacotes) !== pacotes) {
  console.log('  Preparando o sistema. Leva alguns minutos e precisa de internet.');
  // O npm apaga tudo antes de baixar. Sem guardar, uma queda de internet deixaria a loja sem abrir.
  if (existsSync(marcaPacotes)) {
    apagar(guardados);
    renameSync(modulos, guardados);
  }
  if (!rodar('npm ci --no-audit --no-fund')) {
    if (existsSync(guardados)) { apagar(modulos); renameSync(guardados, modulos); }
    process.exit(1);
  }
  writeFileSync(marcaPacotes, pacotes);
}
const telas = marca([join(pasta, 'package-lock.json'), join(pasta, 'vite.config.ts'), ...arquivos(join(pasta, 'web')), ...arquivos(join(pasta, 'shared'))]);
const marcaTelas = join(pasta, 'dist', '.versao-da-loja');
if (!existsSync(join(pasta, 'dist', 'index.html')) || lida(marcaTelas) !== telas) {
  console.log('  Montando as telas.');
  if (!rodar('npm run build')) process.exit(1);
  writeFileSync(marcaTelas, telas);
}
