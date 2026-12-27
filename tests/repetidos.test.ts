import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nomeBase, nomeLimpo, tamanhoDe } from '../shared/repetidos.ts';
import { comoVendido } from '../shared/regras.ts';
import { criarApp } from '../server/app.ts';
import { agora, Contexto, hoje } from '../server/nucleo.ts';
import * as compras from '../server/servicos/compras.ts';
import * as conf from '../server/servicos/conferencia.ts';
import { sinalizar, sugestaoCompra } from '../server/servicos/estoque.ts';
import { juntar, paraJuntar, porCodigoAntigo, repetidos } from '../server/servicos/repetidos.ts';
import * as vendas from '../server/servicos/vendas.ts';
import { loja, usuario } from './ajuda.ts';

const pix = (valor: number) => [{ forma: 'pix' as const, valor }];
/** Três cadastros da mesma ração: granel, 10 kg e 25 kg. */
function tres(x: object = {}, lotes = false) {
  const l = loja();
  const lt = (n: string) => (lotes ? [n, '2099-01-01'] as const : [] as const);
  const s25 = l.prod({ nome: 'Ração Boa 25kg', codigo: '25', unidade: 'SC', preco: 11_000, ean: '7890000000253', estoque_min: 4000, controla_lote: Number(lotes), marca: 'Boa', ...x }, 20_000, 750_000, ...lt('A'));
  const s10 = l.prod({ nome: 'RAÇÃO BOA 10 KG', codigo: '10', unidade: 'SC', preco: 4_800, ean: '7890000000109', controla_lote: Number(lotes), ...x }, 10_000, 320_000, ...lt('B'));
  const kg = l.prod({ nome: 'Ração Boa (granel)', codigo: '1', unidade: 'KG', fracionado: 1, preco: 500, granel_origem_id: s25, granel_fator: 25_000, controla_lote: Number(lotes), ...x }, 12_500, 30_000, ...lt('A'));
  const itens = [{ id: s25, fator: 25_000 }, { id: s10, fator: 10_000 }];
  return { ...l, s25, s10, kg, itens };
}

test('reconhece o tamanho no nome sem confundir frasco e peso do animal', () => {
  assert.equal(new Set(['Ração Boa 25kg', 'RAÇÃO BOA 10 KG', 'Ração Boa - Saco 2,5 Kg', 'Ração Boa (granel)', 'racao boa solta'].map(nomeBase)).size, 1);
  assert.notEqual(nomeBase('Vermífugo 50ml'), nomeBase('Vermífugo 500ml'));
  assert.notEqual(nomeBase('Antipulgas Cães 10 a 20kg'), nomeBase('Antipulgas Cães 20 a 40kg'));
  assert.notEqual(nomeBase('Adubo NPK 10-10-10 50kg'), nomeBase('Adubo NPK 20-05-20 50kg'));
  assert.equal(nomeBase('Refil Caixa com 12'), nomeBase('Refil'));
  assert.deepEqual([tamanhoDe('Ração 2,5kg')?.fator, tamanhoDe('Refil cx c/ 12 un')?.fator, tamanhoDe('Enxada')], [2500, 12_000, null]);
  assert.deepEqual([nomeLimpo('Ração Boa - Saco 25 kg'), nomeLimpo('Ração Boa (granel)')], ['Ração Boa', 'Ração Boa']);
});

test('sugere os grupos e quem fica', () => {
  const l = tres();
  l.prod({ nome: 'Enxada' }); l.prod({ nome: 'Vermífugo 50ml' }); l.prod({ nome: 'Vermífugo 500ml' });
  const g = repetidos(l.bd);
  assert.equal(g.length, 1);
  assert.equal(g[0]!.principal_id, l.kg);
  assert.deepEqual(new Map(g[0]!.itens.map((i: any) => [i.id, [i.fator, i.embalagem]])), new Map<number, any>([[l.s25, [25_000, 'Saco 25 kg']], [l.s10, [10_000, 'Saco 10 kg']], [l.kg, [1000, null]]]));
  const semSolto = paraJuntar(l.bd, [l.s25, l.s10]);
  assert.deepEqual([semSolto.principal_id, semSolto.novo], [null, { nome: 'Ração Boa', unidade: 'KG', preco: 480 }]);
});

test('juntar soma o estoque, o custo e o histórico, e a venda antiga continua certa', () => {
  const l = tres();
  const v = vendas.finalizar(l.dono, { itens: [{ produto_id: l.s25, quantidade: 3000 }, { produto_id: l.kg, quantidade: 2_500 }], pagamentos: [{ forma: 'dinheiro', valor: 33_000 + 1_250 }] });
  const v2 = vendas.finalizar(l.dono, { itens: [{ produto_id: l.s25, quantidade: 1000 }], pagamentos: pix(11_000) });
  const orc = vendas.salvarOrcamento(l.dono, { itens: [{ produto_id: l.s10, quantidade: 2000 }] });
  const dinheiro = l.bd.valor('SELECT SUM(estoque * custo4) FROM produtos');
  const previa = juntar(l.dono, { principal: { id: l.kg }, itens: l.itens }, true);
  assert.equal(l.p(l.s25).ativo, 1, 'a prévia não grava');
  const r = juntar(l.dono, { principal: { id: l.kg, nome: 'Ração Boa' }, itens: l.itens }, false);
  assert.deepEqual(previa.estoque, r.estoque);
  // 16 sacos de 25 + 10 de 10 + 10 kg soltos
  assert.equal(l.p(l.kg).estoque, 400_000 + 100_000 + 10_000);
  l.conferir();
  assert.ok(Math.abs(l.p(l.kg).estoque * l.p(l.kg).custo4 - (dinheiro as number)) <= l.p(l.kg).estoque);
  assert.deepEqual(r.embalagens.map((e) => [e.nome, e.fator, e.preco, e.ean]), [['Saco 10 kg', 10_000, 4_800, '7890000000109'], ['Saco 25 kg', 25_000, 11_000, '7890000000253']]);
  assert.deepEqual([l.p(l.kg).granel_origem_id, l.p(l.kg).marca, l.p(l.kg).estoque_min, l.p(l.s25).ativo, l.p(l.s25).estoque], [null, 'Boa', 100_000, 0, 0]);
  // Venda antiga: mesmo valor, agora em sacos do produto único.
  const i = l.bd.um('SELECT * FROM venda_itens WHERE venda_id = ? ORDER BY id', v)!;
  assert.deepEqual([i.produto_id, i.quantidade, i.preco, i.total, i.custo4], [l.kg, 75_000, 11_000, 33_000, 30_000]);
  assert.deepEqual(comoVendido(i as any), { nome: 'Ração Boa (Saco 25 kg)', inteira: true, quantidade: 3000, unidade: 'SC' });
  vendas.devolverVenda(l.dono, { venda_id: v, itens: [{ item_id: i.id, quantidade: 25_000, volta_estoque: true }], destino: 'dinheiro', motivo: 'teste' });
  assert.equal(l.p(l.kg).estoque, 535_000);
  vendas.cancelar(l.dono, v2, 'teste de cancelamento');
  assert.equal(l.p(l.kg).estoque, 560_000);
  // Orçamento aberto fecha com os sacos.
  const o = l.bd.um('SELECT * FROM venda_itens WHERE venda_id = ?', orc)!;
  vendas.finalizar(l.dono, { orcamento_id: orc, itens: [{ produto_id: o.produto_id, embalagem_id: o.embalagem_id, quantidade: 2000 }], pagamentos: pix(9_600) });
  assert.equal(l.p(l.kg).estoque, 540_000);
  l.conferir();
  // O consumo antigo continua contando para a sugestão de compra.
  l.bd.exec('UPDATE produtos SET estoque_min = 2000000 WHERE id = ?', l.kg);
  assert.ok(sugestaoCompra(l.dono, 60, 15).find((x) => x.id === l.kg)!.media_dia > 0);
  assert.ok(l.bd.um(`SELECT 1 FROM conferencias WHERE produto_id = ? AND status = 'pendente'`, l.kg));
});

test('códigos antigos continuam valendo no caixa e na nota de compra', () => {
  const l = tres();
  const outro25 = l.prod({ nome: 'Ração Boa Saco 25 kg', codigo: '26', unidade: 'SC', preco: 11_500, ean: '7890000000260' }, 2000, 750_000);
  const r = juntar(l.dono, { principal: { id: l.kg }, itens: [...l.itens, { id: outro25, fator: 25_000 }] }, false);
  assert.equal(r.embalagens.length, 2);
  assert.ok(r.avisos.some((a) => /11.500|115,00/.test(a)), 'avisa que o preço muda');
  const s25 = r.embalagens.find((e) => e.fator === 25_000)!.id;
  for (const cod of ['25', '26', '7890000000260']) {
    const x = porCodigoAntigo(l.bd, cod)!;
    assert.deepEqual([x.produto.id, x.embalagem_id, x.fator], [l.kg, s25, 25_000], cod);
  }
  assert.match(l.p(l.kg).busca, /7890000000260/);
  // Tirou o tamanho do cadastro: o código não vira 1 kg solto.
  compras.salvarProduto(l.dono, { embalagens: r.embalagens.filter((e) => e.id !== s25) }, l.kg);
  assert.equal(porCodigoAntigo(l.bd, '26'), null);
  assert.throws(() => compras.salvarProduto(l.dono, { nome: 'X', ativo: 1 }, l.s25), /foi juntado a/);
  assert.throws(() => vendas.finalizar(l.dono, { itens: [{ produto_id: l.s25, quantidade: 1000 }], pagamentos: pix(11_000) }), /inativo/);
});

test('cadastro solto que ainda não existe é criado, e juntar em etapas funciona', () => {
  const l = tres();
  l.bd.exec('UPDATE produtos SET granel_origem_id = NULL WHERE id = ?', l.kg);
  const a = juntar(l.dono, { principal: { nome: 'Ração Boa', unidade: 'KG', preco: 520 }, itens: l.itens }, false);
  assert.deepEqual([l.p(a.id).estoque, l.p(a.id).fracionado, l.p(a.id).custo4, l.p(a.id).ncm], [600_000, 1, Math.round((500 * 30_000 + 100 * 32_000) / 600), '23099010']);
  const b = juntar(l.dono, { principal: { id: l.kg }, itens: [{ id: a.id, fator: 1000 }] }, false);
  assert.equal(l.p(l.kg).estoque, 612_500);
  assert.deepEqual(b.embalagens.map((e) => [e.fator, e.ean]), [[10_000, '7890000000109'], [25_000, '7890000000253']]);
  assert.equal(porCodigoAntigo(l.bd, '25')!.produto.id, l.kg);
  assert.equal(porCodigoAntigo(l.bd, '25')!.fator, 25_000);
  l.conferir();
});

test('lotes: o mesmo lote vira um só, e a venda antiga devolve para ele', () => {
  const l = tres({}, true);
  const v = vendas.finalizar(l.dono, { itens: [{ produto_id: l.s25, quantidade: 2000 }], pagamentos: pix(22_000) });
  juntar(l.dono, { principal: { id: l.kg }, itens: l.itens }, false);
  const lotes = l.bd.todos('SELECT lote, quantidade FROM lotes WHERE produto_id = ? AND quantidade > 0 ORDER BY lote', l.kg);
  assert.deepEqual(lotes.map((x) => [x.lote, x.quantidade]), [['A', 450_000 + 12_500], ['B', 100_000]]);
  l.conferir();
  vendas.cancelar(l.dono, v, 'teste de cancelamento');
  assert.equal(l.bd.valor(`SELECT quantidade FROM lotes WHERE produto_id = ? AND lote = 'A'`, l.kg), 512_500);
  l.conferir();
  // Quem não tinha lote entra como SEM LOTE.
  const m = tres();
  const comLote = m.prod({ nome: 'Ração Boa 50kg', unidade: 'SC', preco: 20_000, controla_lote: 1 }, 1000, 1_400_000, 'Z', '2099-01-01');
  juntar(m.dono, { principal: { id: m.kg }, itens: [...m.itens, { id: comLote, fator: 50_000 }] }, false);
  assert.equal(m.bd.valor(`SELECT quantidade FROM lotes WHERE produto_id = ? AND lote = 'SEM LOTE'`, m.kg), 612_500);
  m.conferir();
});

test('compra antiga cancela certo e o código do fornecedor aponta para o cadastro que ficou', () => {
  const l = tres();
  const k = compras.lancar(l.dono, { fornecedor: { nome: 'Fornecedor' }, itens: [{ produto_id: l.s25, codigo_fornecedor: 'F1', quantidade: 4000, valor: 32_000 }], parcelas: [] } as any);
  sinalizar(l.dono, { produto_id: l.s25, quantidade: 4000 });
  sinalizar(l.dono, { produto_id: l.s10, quantidade: 5000 });
  juntar(l.dono, { principal: { id: l.kg }, itens: l.itens }, false);
  const f = l.bd.um('SELECT * FROM fornecedor_produtos')!;
  assert.deepEqual([f.produto_id, f.fator, f.ultimo_custo4], [l.kg, 25_000, 32_000]);
  assert.equal(l.p(l.kg).ultimo_custo4, 32_000);
  assert.deepEqual(l.bd.todos(`SELECT produto_id, quantidade FROM pedidos_estoque WHERE status = 'sinalizado'`).map((x) => [x.produto_id, x.quantidade]), [[l.kg, 150_000]]);
  const antes = l.p(l.kg).estoque;
  compras.cancelar(l.dono, k.id, 'teste de cancelamento');
  assert.equal(l.p(l.kg).estoque, antes - 100_000);
  l.conferir();
});

test('não junta o que está em andamento, incompleto ou é diferente', () => {
  const m = tres();
  assert.throws(() => juntar(m.dono, { principal: { id: m.s10 }, itens: [{ id: m.s25, fator: 2000 }] }, false), /é o granel de/);
  const rec = m.prod({ nome: 'Ração Boa medicada 5kg', exige_receita: 'veterinaria' });
  assert.throws(() => juntar(m.dono, { principal: { id: m.kg }, itens: [...m.itens, { id: rec, fator: 5000 }] }, false), /receita/);
  assert.throws(() => juntar(m.dono, { principal: { id: m.kg }, itens: [{ id: m.s25, fator: 0 }] }, false), /quantos KG/);
  conf.incluir(m.dono, m.s25);
  const x = m.bd.um('SELECT id FROM conferencias')!.id;
  conf.contar(m.dono, x, 5_000);
  assert.throws(() => juntar(m.dono, { principal: { id: m.kg }, itens: m.itens }, false), /em análise/);
  m.bd.exec(`UPDATE conferencias SET status = 'mantido'`);
  const vend = new Contexto(m.bd, usuario(m.bd, 'Vera', 'Vendedor'));
  assert.throws(() => juntar(vend, { principal: { id: m.kg }, itens: m.itens }, false), (e: any) => e.status === 403);
  assert.equal(m.p(m.s25).ativo, 1);
  const promo = m.bd.inserir('promocoes', { nome: 'Semana', produto_id: m.s25, tipo: 'percentual', valor: 1000, inicio: hoje(), fim: agora().slice(0, 10) });
  assert.ok(juntar(m.dono, { principal: { id: m.kg }, itens: m.itens }, false).avisos.some((a) => /Semana/.test(a)));
  assert.equal(m.bd.valor('SELECT ativo FROM promocoes WHERE id = ?', promo), 0);
});

test('nota do fornecedor com o código de barras antigo cai no saco certo', () => {
  const l = tres({ ean: null });
  l.bd.exec('UPDATE produtos SET ean = ? WHERE id = ?', '7891000315507', l.s25);
  // Mais um cadastro do mesmo saco: o código dele não cabe na embalagem e fica guardado no cadastro antigo.
  const outro = l.prod({ nome: 'Ração Boa sc 25kg', unidade: 'SC', preco: 11_000, ean: '7896004006482' });
  juntar(l.dono, { principal: { id: l.kg }, itens: [...l.itens, { id: outro, fator: 25_000 }] }, false);
  const det = (n: number, ean: string) => `<det nItem="${n}"><prod><cProd>${ean}</cProd><cEAN>${ean}</cEAN><xProd>RACAO</xProd><NCM>23099010</NCM><uCom>SC</uCom><qCom>4</qCom><vProd>320.00</vProd></prod><imposto/></det>`;
  const xml = `<nfeProc><NFe><infNFe Id="NFe51261211222333000181550010000012341000012345" versao="4.00"><ide><nNF>1</nNF><serie>1</serie><dhEmi>2026-12-20T10:00:00-04:00</dhEmi></ide><emit><CNPJ>11444777000161</CNPJ><xNome>D</xNome></emit>${det(1, '7891000315507')}${det(2, '7896004006482')}<total><ICMSTot><vNF>640.00</vNF></ICMSTot></total></infNFe></NFe><protNFe/></nfeProc>`;
  assert.deepEqual(compras.lerXml(l.dono, xml).itens.map((i) => [i.produto_id, i.fator]), [[l.kg, 25_000], [l.kg, 25_000]]);
});

test('nota avulsa já emitida acompanha o produto que ficou', () => {
  const l = tres({}, true);
  const lote = l.bd.um('SELECT id FROM lotes WHERE produto_id = ?', l.s25)!.id;
  const n = l.bd.inserir('notas', { modelo: '55', finalidade: 'avulsa', ref: 'x', provedor: 'teste', ambiente: 'homologacao', criada_em: agora(), dados: JSON.stringify({ itens: [{ produto_id: l.s25, quantidade: 2000, total: 22_000, partes: [{ lote_id: lote, quantidade: 2000 }] }] }) });
  juntar(l.dono, { principal: { id: l.kg }, itens: l.itens }, false);
  const fica = l.bd.um(`SELECT id FROM lotes WHERE produto_id = ? AND lote = 'A'`, l.kg)!.id;
  assert.deepEqual(JSON.parse(l.bd.valor('SELECT dados FROM notas WHERE id = ?', n) as string).itens, [{ produto_id: l.kg, quantidade: 50_000, total: 22_000, partes: [{ lote_id: fica, quantidade: 50_000 }] }]);
});

test('pela tela: prévia, permissão, junção e código antigo no caixa', async () => {
  const l = tres();
  usuario(l.bd, 'Vendedor', 'Vendedor');
  const { app } = await criarApp(l.bd);
  const pede = async (method: 'GET' | 'POST', url: string, cookie = '', payload?: object) => { const r = await app.inject({ method, url: `/api${url}`, headers: { 'x-app': '1', cookie }, payload }); return { s: r.statusCode, j: r.json(), cookie: String(r.headers['set-cookie']).split(';')[0]! }; };
  const entrar = async (codigo: string) => (await pede('POST', '/entrar', '', { codigo, senha: 'senha-forte' })).cookie;
  const v = await entrar('vendedor');
  const d = await entrar(l.bd.valor('SELECT login FROM usuarios WHERE id = ?', l.dono.usuario.id) as string);
  const corpo = { principal: { id: l.kg, nome: 'Ração Boa' }, itens: l.itens };
  assert.equal((await pede('GET', '/produtos/repetidos', v)).s, 403);
  assert.equal((await pede('POST', '/produtos/juntar', v, { ...corpo, simular: true })).s, 403);
  assert.equal((await pede('GET', '/produtos/repetidos', d)).j.length, 1);
  assert.equal((await pede('POST', '/produtos/juntar', d, { ...corpo, simular: true })).j.estoque, 612_500);
  assert.equal((await pede('POST', '/produtos/juntar', d, { ...corpo, simular: false })).s, 200);
  assert.equal((await pede('POST', '/produtos/juntar', d, { ...corpo, simular: false })).s, 400, 'clique duplo não junta duas vezes');
  const b = (await pede('GET', '/produtos/busca?q=25', v)).j;
  assert.deepEqual([b.exato, b.itens[0].id, b.itens[0].embalagens.find((e: any) => e.id === b.embalagem_id).fator], [true, l.kg, 25_000]);
  assert.equal((await pede('GET', '/produtos/parecido?nome=ra%C3%A7%C3%A3o%20boa%2050kg', d)).j.produto.id, l.kg);
});
