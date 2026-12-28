import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { zipSync } from 'fflate';
import { Banco } from '../server/banco.ts';
import { comparar, ensaiar } from '../server/ensaiar.ts';
import { abrirPacote, maisNova } from '../server/servicos/atualizacao.ts';

const RAIZ = path.resolve(import.meta.dirname, '..');
const TEMP = mkdtempSync(path.join(tmpdir(), 'loja atualiza-'));
/* O cpSync do Node trava no Windows quando o caminho tem acento. */
const cpSync = (de: string, para: string, _o?: unknown) => { if (statSync(de).isDirectory()) { mkdirSync(para, { recursive: true }); for (const x of readdirSync(de)) cpSync(path.join(de, x), path.join(para, x)); } else copyFileSync(de, para); };
after(() => { try { rmSync(TEMP, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* pasta temporária: o sistema limpa depois */ } });

test('esquemas já publicados nunca mudam: a loja em uso depende deles', () => {
  const publicados: Record<string, string> = JSON.parse(readFileSync(path.join(RAIZ, 'tests/esquemas-publicados.json'), 'utf8'));
  for (const [a, h] of Object.entries(publicados)) assert.equal(createHash('sha256').update(readFileSync(path.join(RAIZ, 'server', a), 'utf8').replace(/\r\n/g, '\n')).digest('hex'), h, `${a} já está em uso. Crie outro esquema em vez de mudar este.`);
});

test('loja da versão 1.0.0, com três anos de vendas, chega a esta versão sem mudar nenhum lançamento', { skip: !existsSync(path.join(RAIZ, 'tests/loja-1.0.0.db.gz')) }, () => {
  const b = path.join(TEMP, 'loja100.db');
  writeFileSync(b, gunzipSync(readFileSync(path.join(RAIZ, 'tests/loja-1.0.0.db.gz'))));
  assert.deepEqual(ensaiar(b, path.join(TEMP, 'copia100.db')), []);
});

test('comparação acusa venda que some, valor que muda e tabela que desaparece, e aceita só o que pode mudar', () => {
  const a = path.join(TEMP, 'a.db'), b = path.join(TEMP, 'b.db');
  const bd = new Banco(a);
  bd.inserir('clientes', { nome: 'José', busca: 'jose', criado_em: 'x' });
  bd.inserir('clientes', { nome: 'Ana', busca: 'ana', criado_em: 'x' });
  bd.fechar();
  const com = (sql: string) => { cpSync(a, b); const d = new DatabaseSync(b); d.exec(sql); d.close(); return comparar(a, b); };
  assert.deepEqual(com('SELECT 1'), []);
  assert.deepEqual(com(`INSERT INTO clientes (nome, busca, criado_em) VALUES ('Novo', 'novo', 'x'); UPDATE perfis SET permissoes = '[]'; ALTER TABLE clientes ADD COLUMN apelido2 TEXT`), []);
  assert.match(com('DELETE FROM clientes WHERE id = 1').join(), /clientes: 1/);
  assert.match(com(`UPDATE clientes SET nome = 'Outro' WHERE id = 2`).join(), /clientes: 1/);
  assert.match(com(`UPDATE clientes SET telefone = '9' WHERE id = 2`).join(), /clientes: 1/);
  assert.match(com('PRAGMA foreign_keys = OFF; DROP TABLE lembretes').join(), /lembretes sumiu/);
});

test('pacote que tocaria nos dados, sairia da pasta ou veio incompleto é recusado', () => {
  const T = (s: string) => new TextEncoder().encode(s);
  const bom = { 'x/package.json': T('{"version":"9.9.9"}'), 'x/iniciar.mjs': T(''), 'x/server/ensaiar.ts': T(''), 'x/server/index.ts': T('') };
  assert.equal(abrirPacote(zipSync(bom), '9.9.9').size, 4);
  for (const ruim of ['x/dados/loja.db', 'x/Dados/loja.db', 'x/../fora.txt', 'x/server/..\\..\\a.ts', 'x/node_modules/a.js', 'x/loja.db', 'x/.env']) assert.throws(() => abrirPacote(zipSync({ ...bom, [ruim]: T('a') }), '9.9.9'), /não devia/, ruim);
  assert.throws(() => abrirPacote(zipSync(bom), '9.9.8'), /incompleto/);
  assert.throws(() => abrirPacote(T('isto não é um zip'), '9.9.9'), /defeito/);
  assert.deepEqual([maisNova('1.0.10', '1.0.9'), maisNova('1.0.0', '1.0.0'), maisNova('0.9.9', '1.0.0'), maisNova('lixo', '1.0.0')], [true, false, false, false]);
});

/* Daqui para baixo, o sistema de verdade: abre pelo iniciar.mjs, baixa, troca, reabre e desfaz. */
const IGNORAR = new Set(['node_modules', 'node_modules.anterior', 'dados', '.git', 'tests', 'dist']);
const programa = (dir: string) => {
  mkdirSync(dir, { recursive: true });
  for (const x of readdirSync(RAIZ)) if (!IGNORAR.has(x)) cpSync(path.join(RAIZ, x), path.join(dir, x), { recursive: true });
};
/** Pacote de uma versão nova, com o que ela muda. */
function pacote(versao: string, muda: Record<string, string | ((s: string) => string)>) {
  const z: Record<string, Uint8Array> = {};
  const junta = (d: string, r: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { const n = r ? `${r}/${e.name}` : e.name; if (!r && IGNORAR.has(e.name)) continue; if (e.isDirectory()) junta(path.join(d, e.name), n); else z[`sistema-agropecuaria/${n}`] = readFileSync(path.join(d, e.name)); } };
  junta(RAIZ, '');
  const T = (s: string) => new TextEncoder().encode(s), le = (n: string) => new TextDecoder().decode(z[`sistema-agropecuaria/${n}`]);
  z['sistema-agropecuaria/package.json'] = T(le('package.json').replace(/"version": "[^"]+"/, `"version": "${versao}"`));
  for (const [n, v] of Object.entries(muda)) z[`sistema-agropecuaria/${n}`] = T(typeof v === 'string' ? v : v(le(n)));
  return zipSync(z, { level: 1 });
}
const migracao = (sql: string) => ({ 'server/esquema-99.sql': sql, 'server/banco.ts': (s: string) => s.replace(/(const MIGRACOES: string\[\] = \[.*)\];/, `$1, ler('./esquema-99.sql')];`) });

test('atualizar pelo sistema: versão boa entra, versão com defeito volta sozinha, e os lançamentos ficam iguais', { timeout: 240_000, skip: !existsSync(path.join(RAIZ, 'dist/index.html')) || !existsSync(path.join(RAIZ, 'node_modules/.versao-da-loja')) }, async () => {
  const dir = path.join(TEMP, 'Loja São João');
  programa(dir);
  cpSync(path.join(RAIZ, 'dist'), path.join(dir, 'dist'), { recursive: true });
  symlinkSync(path.join(RAIZ, 'node_modules'), path.join(dir, 'node_modules'), 'junction');
  // O GitHub de mentira.
  let zip = new Uint8Array(), tag = 'v0.0.1', estraga = false;
  const git = createServer((q, r) => {
    if (q.url === '/ultima') return void r.end(JSON.stringify({ tag_name: tag, body: '- Novidade', assets: [{ name: 'sistema-agropecuaria.zip', browser_download_url: `http://127.0.0.1:${(git.address() as any).port}/zip`, digest: `sha256:${createHash('sha256').update(zip).digest('hex')}` }] }));
    r.end(estraga ? zip.slice(0, 1000) : zip);
  });
  await new Promise<void>((ok) => git.listen(0, '127.0.0.1', ok));
  const porta = 3400 + Math.floor(Math.random() * 500), U = `http://127.0.0.1:${porta}/api`;
  const { BANCO: _b, LANCADOR: _l, NODE_TEST_CONTEXT: _n, ...env } = process.env;
  let saida = '';
  const abre = () => { const f = spawn(process.execPath, ['iniciar.mjs'], { cwd: dir, env: { ...env, PORTA: String(porta), SISTEMA_LOJA_CASA: TEMP, ATUALIZACOES: `http://127.0.0.1:${(git.address() as any).port}/ultima` } }); for (const s of [f.stdout, f.stderr]) s.on('data', (d) => { saida += d; }); return f; };
  let f = abre();
  const versao = async () => { try { return ((await (await fetch(`${U}/inicio`)).json()) as any).versao as string; } catch { return null; } };
  const ate = async (fn: () => Promise<boolean>, oque: string) => { for (let i = 0; i < 400; i++) { if (await fn()) return; await new Promise((ok) => setTimeout(ok, 150)); } throw new Error(`Não chegou: ${oque}\n${saida}`); };
  const fecha = async (x = f) => { const fim = new Promise((ok) => x.once('exit', ok)); x.kill(); await fim; await ate(async () => (await versao()) === null, 'fechar'); };
  let cookie = '';
  const pede = async (m: string, u: string, c?: unknown) => { const r = await fetch(U + u, { method: m, headers: { 'x-app': '1', cookie, ...(c || m !== 'GET' ? { 'content-type': 'application/json' } : {}) }, body: m === 'GET' ? undefined : JSON.stringify(c ?? {}) }); cookie ||= r.headers.get('set-cookie')?.split(';')[0] ?? ''; return { status: r.status, j: await r.json() as any }; };
  const agora = JSON.parse(readFileSync(path.join(RAIZ, 'package.json'), 'utf8')).version as string;
  const retrato = path.join(TEMP, 'retrato.db'), depois = path.join(TEMP, 'depois.db');
  const foto = (para: string) => { if (existsSync(para)) unlinkSync(para); const d = new DatabaseSync(path.join(dir, 'dados/loja.db')); d.prepare('VACUUM INTO ?').run(para); d.close(); };
  // O que o próprio uso grava entre uma foto e outra: sessão, trilha, bilhetes do sistema e a fila que registra boletos.
  const iguais = () => { foto(depois); return comparar(retrato, depois).filter((x) => !/^(config|usuarios|auditoria|boletos):/.test(x)); };
  try {
    await ate(async () => (await versao()) === agora, 'abrir');
    assert.equal((await pede('POST', '/primeiro-acesso', { loja: 'Loja', nome: 'Dono', senha: 'senha-de-teste', demo: true })).status, 200);
    const cli = (await pede('POST', '/clientes', { nome: 'Cliente da Atualização' })).j.id;
    foto(retrato);

    // Baixou pela metade: nem começa.
    tag = 'v90.0.0'; zip = pacote('90.0.0', { 'NOVO.txt': 'a' }); estraga = true;
    assert.match((await pede('POST', '/atualizacao')).j.erro, /defeito/);
    estraga = false;

    // Boa: muda o banco e o programa.
    zip = pacote('90.0.0', { ...migracao('CREATE TABLE novidade (id INTEGER PRIMARY KEY); ALTER TABLE clientes ADD COLUMN campo_novo TEXT;'), 'NOVO.txt': 'a' });
    assert.equal((await pede('POST', '/atualizacao/procurar')).j.nova.versao, '90.0.0');
    assert.equal((await pede('POST', '/atualizacao')).status, 200);
    await ate(async () => (await versao()) === '90.0.0', 'versão boa');
    let e = (await pede('GET', '/atualizacao')).j; // continua com a mesma senha e a mesma sessão
    assert.deepEqual([e.ultima.fase, e.historico[0].de, e.historico[0].para, e.nova], ['concluida', agora, '90.0.0', null]);
    assert.deepEqual(iguais(), []);
    assert.ok(readdirSync(path.join(dir, 'dados/backups')).some((x) => x.startsWith('antes-da-atualizacao-')));

    // Três jeitos de dar errado: mexe em lançamento, não lê o banco, não abre.
    const ruins: [string, Record<string, any>, RegExp][] = [
      ['91.0.0', migracao(`UPDATE clientes SET nome = 'Apagado';`), /mudaria dados/],
      ['92.0.0', migracao('ISTO NAO E SQL;'), /ler os dados/],
      ['93.0.0', { 'server/index.ts': (s: string) => `${s.replace("process.send?.('no-ar');", '')}\n`.replace('const porta =', `throw new Error('quebrou'); const porta =`), 'SOBRA.txt': 'x' }, /não abriu/],
    ];
    for (const [v, muda, motivo] of ruins) {
      // As três partem da versão boa, que já tem o esquema a mais.
      const base = { 'server/esquema-98.sql': 'CREATE TABLE novidade (id INTEGER PRIMARY KEY); ALTER TABLE clientes ADD COLUMN campo_novo TEXT;' };
      const m: Record<string, any> = { ...base, 'server/banco.ts': (s: string) => s.replace(/(const MIGRACOES: string\[\] = \[.*)\];/, `$1, ler('./esquema-98.sql')${muda['server/esquema-99.sql'] ? `, ler('./esquema-99.sql')` : `, 'CREATE TABLE outra (id INTEGER)'`}];`) };
      tag = `v${v}`; zip = pacote(v, { ...muda, ...m });
      foto(retrato);
      assert.equal((await pede('POST', '/atualizacao')).status, 200);
      await ate(async () => { if ((await versao()) !== '90.0.0') return false; e = (await pede('GET', '/atualizacao')).j; return e.ultima?.para === v; }, `voltar da ${v}`);
      assert.equal(e.ultima.fase, 'desfeita'); assert.match(e.ultima.motivo, motivo);
      assert.deepEqual(iguais(), [], v);
      assert.equal((await pede('GET', `/clientes/${cli}`)).j.nome, 'Cliente da Atualização');
    }
    assert.ok(!existsSync(path.join(dir, 'SOBRA.txt')));

    // Faltou luz com a troca pela metade: ao ligar, volta sozinho.
    await fecha();
    const pasta = path.join(dir, 'dados/atualizacao');
    mkdirSync(path.join(pasta, 'anterior/server'), { recursive: true });
    cpSync(path.join(dir, 'server/index.ts'), path.join(pasta, 'anterior/server/index.ts'));
    writeFileSync(path.join(dir, 'server/index.ts'), 'metade do arqu');
    writeFileSync(path.join(pasta, 'estado.json'), JSON.stringify({ fase: 'trocando', de: '90.0.0', para: '94.0.0', criados: [] }));
    f = abre();
    await ate(async () => (await versao()) === '90.0.0', 'voltar da falta de luz');
    await fecha();

    // Programa aberto em outra pasta não começa uma loja vazia.
    const errada = path.join(TEMP, 'Pasta nova');
    programa(errada);
    const x = spawn(process.execPath, ['iniciar.mjs'], { cwd: errada, env: { ...env, PORTA: String(porta), SISTEMA_LOJA_CASA: TEMP } });
    let dito = ''; x.stdout.on('data', (d) => { dito += d; });
    assert.equal(await new Promise((ok) => x.once('exit', ok)), 1);
    assert.match(dito, /já funciona em outra pasta[\s\S]*Loja São João/);
    assert.ok(!existsSync(path.join(errada, 'dados')));
  } finally { if (f.exitCode === null) f.kill(); git.close(); git.closeAllConnections(); }
});
