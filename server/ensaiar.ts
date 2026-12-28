/* node server/ensaiar.ts <banco> <cópia>: guarda a cópia, aplica a versão nova em outra e confere se tudo o que estava lançado continua igual. */
import { copyFileSync, existsSync, unlinkSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { Banco } from './banco.ts';

/** O que uma versão pode mudar em linhas que já existem: só as permissões (função nova) e as configurações. Cliente, venda, estoque e dinheiro, nunca. */
const PODE_MUDAR: Record<string, string[] | '*'> = { perfis: ['permissoes'], usuarios: ['ajustes'], sessoes: '*' };
/** A partir desta versão do banco a loja está em uso, e a comparação é linha por linha. Antes, só a quantidade. */
const EM_USO = 15;

/** Compara a cópia de antes com o banco já atualizado. Linha nova pode; faltar ou mudar, não. */
export function comparar(antes: string, depois: string): string[] {
  const c = new DatabaseSync(depois);
  const ruins: string[] = [];
  try {
    c.prepare('ATTACH DATABASE ? AS antigo').run(antes);
    const versao = (c.prepare('PRAGMA antigo.user_version').get() as { user_version: number }).user_version;
    const existe = new Set(c.prepare(`SELECT name FROM main.sqlite_master WHERE type = 'table'`).all().map((x) => x.name));
    for (const { name } of c.prepare(`SELECT name FROM antigo.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`).all() as { name: string }[]) {
      if (PODE_MUDAR[name] === '*') continue;
      const t = `"${name}"`;
      if (!existe.has(name)) { ruins.push(`a tabela ${name} sumiu`); continue; }
      if (versao < EM_USO) {
        const n = (b: string) => (c.prepare(`SELECT COUNT(*) AS n FROM ${b}.${t}`).get() as { n: number }).n;
        if (n('main') < n('antigo')) ruins.push(`${name}: ${n('antigo') - n('main')} registro(s) a menos`);
        continue;
      }
      const cols = c.prepare(`PRAGMA antigo.table_info(${t})`).all() as { name: string; pk: number }[];
      const novas = new Set(c.prepare(`PRAGMA main.table_info(${t})`).all().map((x) => x.name));
      const some = cols.filter((x) => !novas.has(x.name));
      if (some.length) { ruins.push(`${name}: sumiu ${some.map((x) => x.name).join(', ')}`); continue; }
      const pk = cols.filter((x) => x.pk).map((x) => `"${x.name}"`), chave = pk.length ? pk : ['rowid'];
      const livres = PODE_MUDAR[name] ?? [];
      const iguais = cols.filter((x) => !livres.includes(x.name)).map((x) => `a."${x.name}" IS b."${x.name}"`);
      const { n } = c.prepare(`SELECT COUNT(*) AS n FROM antigo.${t} a LEFT JOIN main.${t} b ON ${chave.map((k) => `a.${k} = b.${k}`).join(' AND ')} WHERE b.${chave[0]} IS NULL OR NOT (${iguais.join(' AND ')})`).get() as { n: number };
      if (n) ruins.push(`${name}: ${n} registro(s) mudaram ou sumiram`);
    }
    const saude = c.prepare('PRAGMA main.quick_check').get() as Record<string, string>;
    if (Object.values(saude)[0] !== 'ok') ruins.push('o banco ficou com defeito');
  } finally { c.close(); }
  return ruins;
}

const apagar = (a: string) => { if (existsSync(a)) unlinkSync(a); };
export function ensaiar(banco: string, copia: string): string[] {
  const o = new DatabaseSync(banco);
  try { apagar(copia); o.prepare('VACUUM INTO ?').run(copia); } finally { o.close(); }
  const teste = `${copia}.ensaio`;
  const limpar = () => { for (const s of ['', '-wal', '-shm']) apagar(teste + s); };
  limpar();
  try {
    copyFileSync(copia, teste);
    new Banco(teste).fechar();
    return comparar(copia, teste);
  } finally { limpar(); }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [banco, copia] = process.argv.slice(2);
  try {
    const ruins = ensaiar(banco!, copia!);
    if (ruins.length) { console.error(ruins.join('\n')); console.error('MOTIVO: a versão nova mudaria dados já lançados.'); process.exit(1); }
  } catch (e) {
    console.error(e);
    console.error('MOTIVO: a versão nova não conseguiu ler os dados da loja.');
    process.exit(1);
  }
}
