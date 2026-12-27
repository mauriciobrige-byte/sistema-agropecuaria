/**
 * Deixa o sistema pronto para abrir: baixa o necessário e monta as telas, só quando falta ou quando a versão mudou.
 * Sem isso, quem copia uma versão nova por cima continuaria vendo as telas antigas.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const pasta = import.meta.dirname;
const arquivos = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? arquivos(join(d, e.name)) : [join(d, e.name)])).sort();
const marca = (lista) => { const h = createHash('sha256'); for (const a of lista) h.update(readFileSync(a)); return h.digest('hex'); };
const lida = (a) => (existsSync(a) ? readFileSync(a, 'utf8') : '');
function rodar(comando) {
  const r = spawnSync(comando, { cwd: pasta, shell: true, stdio: 'inherit' });
  if (r.status !== 0) process.exit(1);
}

const pacotes = marca([join(pasta, 'package-lock.json')]);
const marcaPacotes = join(pasta, 'node_modules', '.versao-da-loja');
if (lida(marcaPacotes) !== pacotes) {
  console.log('  Preparando o sistema. Leva alguns minutos e precisa de internet.');
  rodar('npm ci --no-audit --no-fund');
  writeFileSync(marcaPacotes, pacotes);
}
const telas = marca([join(pasta, 'package-lock.json'), join(pasta, 'vite.config.ts'), ...arquivos(join(pasta, 'web')), ...arquivos(join(pasta, 'shared'))]);
const marcaTelas = join(pasta, 'dist', '.versao-da-loja');
if (!existsSync(join(pasta, 'dist', 'index.html')) || lida(marcaTelas) !== telas) {
  console.log('  Montando as telas.');
  rodar('npm run build');
  writeFileSync(marcaTelas, telas);
}
