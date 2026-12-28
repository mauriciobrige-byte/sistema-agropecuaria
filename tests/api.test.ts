import { gravarConfig, lerConfig } from '../server/config.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { criarApp } from '../server/app.ts';
import { Banco } from '../server/banco.ts';
import { loja, segundoCaixa, usuario } from './ajuda.ts';

async function api(bd: Banco) {
  const { app } = await criarApp(bd);
  return async (metodo: string, url: string, o: { corpo?: unknown; cookie?: string; cab?: Record<string, string> } = {}) => {
    const r = await app.inject({ method: metodo as 'GET', url: `/api${url}`, headers: { 'x-app': '1', ...(o.cookie ? { cookie: o.cookie } : {}), ...o.cab }, payload: o.corpo as any });
    return { status: r.statusCode, j: r.headers['content-type']?.toString().includes('json') ? r.json() : null, cookie: r.headers['set-cookie']?.toString().split(';')[0] };
  };
}
const entrar = async (a: Awaited<ReturnType<typeof api>>, login: string) => (await a('POST', '/entrar', { corpo: { codigo: login, senha: 'senha-forte' } })).cookie!;

test('primeiro acesso só funciona uma vez e já entra com a demonstração', async () => {
  const a = await api(new Banco(':memory:'));
  assert.equal((await a('GET', '/inicio')).j.primeira_vez, true);
  const corpo = { loja: 'Agro', nome: 'Dono', senha: 'segredo-bom', demo: true };
  assert.equal((await a('POST', '/primeiro-acesso', { corpo: { ...corpo, senha: '123' } })).status, 400);
  const r = await a('POST', '/primeiro-acesso', { corpo });
  assert.equal(r.status, 200);
  assert.ok((await a('GET', '/painel', { cookie: r.cookie })).j.mes.n > 0);
  assert.equal((await a('POST', '/primeiro-acesso', { corpo })).status, 403);
});

test('sem login, sem cabeçalho próprio e sem permissão: tudo recusado', async () => {
  const l = loja();
  usuario(l.bd, 'Vendedor', 'Vendedor');
  const a = await api(l.bd);
  for (const u of ['/painel', '/produtos', '/config', '/backup', '/usuarios', '/vendas']) assert.equal((await a('GET', u)).status, 401, u);
  assert.equal((await a('POST', '/entrar', { corpo: {}, cab: { 'x-app': '0' } })).status, 403);
  const cookie = await entrar(a, 'vendedor');
  for (const u of ['/config', '/backup', '/usuarios', '/auditoria', '/titulos', '/compras', '/relatorios/vendas_dia', '/financeiro/resultado', '/fechamento-do-dia', '/estoque/sugestao']) assert.equal((await a('GET', u, { cookie })).status, 403, u);
});

test('quem não pode ver custo não recebe custo em lugar nenhum', async () => {
  const l = loja();
  const id = l.prod({ nome: 'Enxada', margem: 3000 }, 5000, 123_456);
  usuario(l.bd, 'Vendedor', 'Vendedor');
  const a = await api(l.bd);
  const cookie = await entrar(a, 'vendedor');
  for (const u of ['/produtos', '/produtos/busca?q=enx', `/produtos/${id}`, '/estoque/movimentos', '/painel']) {
    assert.doesNotMatch(JSON.stringify((await a('GET', u, { cookie })).j), /123456|"margem":3000/, u);
  }
});

test('desconto acima do limite: só o acesso master libera', async () => {
  const l = loja();
  const p = l.prod({ preco: 10_000 }, 5000);
  usuario(l.bd, 'Caixa', 'Caixa');
  usuario(l.bd, 'Gerente', 'Gerente');
  const a = await api(l.bd);
  const cookie = await entrar(a, 'caixa');
  gravarConfig(l.bd, 'vendas', { ...lerConfig(l.bd).vendas, aceite_caixa: false }); // aqui o assunto não é a fila do caixa
  segundoCaixa(l.bd, 'Caixa');
  const corpo = { itens: [{ produto_id: p, quantidade: 1000 }], desconto: 2000, pagamentos: [{ forma: 'pix', valor: 8000 }], emitir: '65' };
  const r = await a('POST', '/vendas', { cookie, corpo });
  assert.deepEqual([r.status, r.j.codigo, r.j.permissao], [403, 'AUTORIZACAO', 'master']);
  const quem = (await a('GET', '/autorizadores/master', { cookie })).j.usuarios;
  assert.deepEqual(quem, ['Dono']);
  assert.equal((await a('POST', '/vendas', { cookie, corpo, cab: { 'x-autorizacao': 'dono:0000' } })).status, 401);
  const ger = await a('POST', '/vendas', { cookie, corpo, cab: { 'x-autorizacao': 'gerente:2580' } });
  assert.deepEqual([ger.status, ger.j.permissao], [403, 'master']);
  assert.match(ger.j.erro, /Gerente não tem o acesso master/);
  const ok = await a('POST', '/vendas', { cookie, corpo, cab: { 'x-autorizacao': 'dono:2580' } });
  assert.equal(ok.j.nota.status, 'autorizada');
  // caixa às cegas: o operador não vê quanto deveria ter
  assert.equal((await a('GET', '/caixa', { cookie })).j.aberto.esperado, null);
});

test('não dá para ficar sem administrador nem ver o token fiscal', async () => {
  const l = loja();
  const a = await api(l.bd);
  const cookie = await entrar(a, 'dono');
  const eu = (await a('GET', '/usuarios', { cookie })).j.usuarios[0];
  assert.match((await a('PUT', `/usuarios/${eu.id}`, { cookie, corpo: { nome: 'Dono', perfil_id: 3 } })).j.erro, /administrador ativo/);
  const f = { provedor: 'focus', ambiente: 'homologacao', token: 'SEGREDO', emitir_nfce_auto: false, serie_nfce: '1', serie_nfe: '1', enviar_ibscbs: false, informacoes: '' };
  assert.equal((await a('PUT', '/config/fiscal', { cookie, corpo: f })).status, 200);
  for (const u of ['/config', '/eu', '/auditoria']) assert.doesNotMatch(JSON.stringify((await a('GET', u, { cookie })).j), /SEGREDO/);
  assert.equal((await a('PUT', '/config/fiscal', { cookie, corpo: { ...f, token: '' } })).status, 200); // vazio mantém o atual
});

test('senha errada seis vezes bloqueia', async () => {
  const l = loja();
  usuario(l.bd, 'Alvo', 'Caixa');
  const a = await api(l.bd);
  for (let i = 0; i < 6; i++) assert.equal((await a('POST', '/entrar', { corpo: { codigo: 'alvo', senha: 'x' } })).status, 401);
  assert.equal((await a('POST', '/entrar', { corpo: { codigo: 'alvo', senha: 'senha-forte' } })).status, 429);
});
