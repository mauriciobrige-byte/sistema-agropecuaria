import assert from 'node:assert/strict';
import { test } from 'node:test';
import { comoVendido, paraEstoque, precoVenda, palavrasNoNome } from '../shared/regras.ts';
import { lerConfig } from '../server/config.ts';
import { Contexto, hoje } from '../server/nucleo.ts';
import { embalagensDe, lancar, salvarProduto } from '../server/servicos/compras.ts';
import * as conf from '../server/servicos/conferencia.ts';
import { montarNota } from '../server/servicos/fiscal.ts';
import { metas, definirMeta } from '../server/servicos/metas.ts';
import * as vendas from '../server/servicos/vendas.ts';
import { loja, usuario } from './ajuda.ts';

const pix = (valor: number) => [{ forma: 'pix' as const, valor }];
/** Ração em KG: R$ 5,00 o quilo, custo R$ 3,00, 1.000 kg. */
function racao(x = {}) {
  const l = loja();
  const id = l.prod({
    nome: 'Ração', unidade: 'KG', fracionado: 1, preco: 500, ean: '7890000000017', ...x,
    embalagens: [{ nome: 'Saco 10 kg', unidade: 'SC', fator: 10_000, preco: 4_799, ean: '7890000000109' }, { nome: 'Saco 25 kg', unidade: 'SC', fator: 25_000, preco: 11_000, ean: '7890000000253' }, { nome: 'Saco 50 kg', unidade: 'SC', fator: 50_000, preco: null }],
  }, 1_000_000, 30_000);
  const [s10, s25, s50] = embalagensDe(l.bd, id);
  return { ...l, id, s10: s10!, s25: s25!, s50: s50! };
}

test('um cadastro só: quilo, saco de 10, 25 e 50 saem do mesmo estoque, com o custo certo', () => {
  const l = racao();
  const v = vendas.finalizar(l.dono, { itens: [
    { produto_id: l.id, quantidade: 1_500 }, { produto_id: l.id, embalagem_id: l.s10.id, quantidade: 1000 },
    { produto_id: l.id, embalagem_id: l.s25.id, quantidade: 3000 }, { produto_id: l.id, embalagem_id: l.s50.id, quantidade: 1000 },
  ], pagamentos: pix(750 + 4_799 + 33_000 + 25_000) });
  assert.equal(l.p(l.id).estoque, 1_000_000 - 1_500 - 10_000 - 75_000 - 50_000);
  const g = l.bd.um('SELECT * FROM vendas WHERE id = ?', v)!;
  assert.deepEqual([g.total, g.custo], [63_549, Math.round(136.5 * 300)]);
  const i = l.bd.um('SELECT * FROM venda_itens WHERE venda_id = ? AND embalagem_id = ?', v, l.s25.id)!;
  assert.deepEqual(comoVendido(i as any), { nome: 'Ração (Saco 25 kg)', inteira: true, quantidade: 3000, unidade: 'SC' });
  l.conferir();
  vendas.cancelar(l.dono, v, 'teste de cancelamento');
  assert.equal(l.p(l.id).estoque, 1_000_000);
});

test('embalagem é inteira, precisa existir e não vende além do saldo', () => {
  const l = racao();
  const vende = (x: object, valor = 1) => vendas.finalizar(l.dono, { itens: [{ produto_id: l.id, quantidade: 1000, ...x }], pagamentos: pix(valor) });
  assert.throws(() => vende({ embalagem_id: l.s25.id, quantidade: 500 }), /fracionado/);
  const outro = l.prod({ nome: 'Outro' }, 1000);
  assert.throws(() => vende({ produto_id: outro, embalagem_id: l.s25.id }), /embalagem/);
  salvarProduto(l.dono, { embalagens: [l.s10] }, l.id);
  assert.throws(() => vende({ embalagem_id: l.s25.id }), /embalagem/);
  l.bd.exec('UPDATE produtos SET estoque = 9000 WHERE id = ?', l.id);
  assert.throws(() => vendas.finalizar(new Contexto(l.bd, usuario(l.bd, 'Vera', 'Vendedor')), { itens: [{ produto_id: l.id, embalagem_id: l.s10.id, quantidade: 1000 }], pagamentos: pix(4_799) }));
});

test('fardo e caixa em produto vendido por unidade', () => {
  const l = loja();
  const id = l.prod({ nome: 'Refil', preco: 1000, embalagens: [{ nome: 'Fardo com 6', unidade: 'FD', fator: 6000, preco: 5_500 }, { nome: 'Caixa com 12', unidade: 'CX', fator: 12_000, preco: null }] }, 30_000);
  const [fd, cx] = embalagensDe(l.bd, id);
  vendas.finalizar(l.dono, { itens: [{ produto_id: id, embalagem_id: fd!.id, quantidade: 2000 }, { produto_id: id, embalagem_id: cx!.id, quantidade: 1000 }], pagamentos: pix(23_000) });
  assert.equal(l.p(id).estoque, 6_000);
  assert.throws(() => salvarProduto(l.dono, { embalagens: [{ nome: 'Meia', unidade: 'CX', fator: 2_500 }] }, id), /inteira/);
});

test('preço: próprio, proporcional com atacado, e promoção em %', () => {
  const p = { preco: 500, preco_atacado: 450, qtd_atacado: 100_000 };
  const e = { fator: 25_000, preco: null };
  assert.equal(precoVenda(p, e, 1000).preco, 12_500);
  assert.deepEqual(precoVenda(p, e, 4000), { preco: 11_250, motivo: 'atacado' });
  assert.equal(precoVenda(p, { ...e, preco: 11_000 }, 4000).preco, 11_000);
  assert.equal(precoVenda({ ...p, promocao: { tipo: 'percentual', valor: 1000 } }, { ...e, preco: 11_000 }, 1000).preco, 9_900);
  assert.equal(precoVenda({ ...p, promocao: { tipo: 'preco', valor: 300 } }, { ...e, preco: 11_000 }, 1000).preco, 11_000);
  assert.equal(paraEstoque(e, 3000), 75_000);
});

test('devolver um saco ou só parte dele', () => {
  const l = racao();
  const v = vendas.finalizar(l.dono, { itens: [{ produto_id: l.id, embalagem_id: l.s25.id, quantidade: 2000 }], pagamentos: pix(22_000) });
  const item = l.bd.valor('SELECT id FROM venda_itens WHERE venda_id = ?', v) as number;
  const d = (quantidade: number) => vendas.devolverVenda(l.dono, { venda_id: v, itens: [{ item_id: item, quantidade, volta_estoque: true }], destino: 'dinheiro', motivo: 'teste' }).total;
  assert.equal(d(10_000), 4_400);
  assert.equal(l.p(l.id).estoque, 960_000);
  l.conferir();
});

test('código de barras de cada tamanho e busca pelo nome da embalagem', () => {
  const l = racao();
  const outro = l.prod({ nome: 'Outro' });
  assert.throws(() => salvarProduto(l.dono, { ean: '7890000000253' }, outro), /já é da embalagem/);
  assert.throws(() => salvarProduto(l.dono, { embalagens: [{ nome: 'Caixa', unidade: 'CX', fator: 2000, ean: '7890000000017' }] }, outro), /já está em Ração/);
  assert.throws(() => salvarProduto(l.dono, { embalagens: [{ nome: 'Caixa', unidade: 'CX', fator: 2000, ean: '7890000000253' }] }, outro), /já está em Ração/);
  assert.match(l.p(l.id).busca, /saco25kg/);
  // Alterar outro campo do produto não mexe nas embalagens.
  salvarProduto(l.dono, { nome: 'Ração Boa' }, l.id);
  assert.equal(embalagensDe(l.bd, l.id).length, 3);
  assert.match(l.p(l.id).busca, /saco25kg/);
});

test('compra em sacos entra em quilos, e o preço do saco pode mudar junto', () => {
  const l = racao();
  lancar(l.dono, { fornecedor: { nome: 'Fornecedor' }, itens: [{ produto_id: l.id, quantidade: 20_000, fator: 50_000, valor: 400_000, precos_embalagens: [{ id: l.s25.id, preco: 12_900 }] }], parcelas: [] } as any);
  assert.equal(l.p(l.id).estoque, 2_000_000);
  assert.equal(l.p(l.id).ultimo_custo4, 40_000);
  assert.equal(embalagensDe(l.bd, l.id).find((e) => e.id === l.s25.id)!.preco, 12_900);
});

test('nota fiscal: saco na unidade comercial e quilo na tributável', () => {
  const l = racao();
  const v = vendas.finalizar(l.dono, { itens: [{ produto_id: l.id, embalagem_id: l.s10.id, quantidade: 3000 }, { produto_id: l.id, embalagem_id: l.s50.id, quantidade: 1000 }], pagamentos: pix(39_397) });
  const n = montarNota(l.bd, lerConfig(l.bd), { id: 1, venda_id: v, modelo: '65', finalidade: 'venda' });
  const [a, b] = n.items;
  assert.equal(a.descricao, 'Ração (Saco 10 kg)');
  assert.deepEqual([a.unidade_comercial, Number(a.quantidade_comercial), a.unidade_tributavel, Number(a.quantidade_tributavel)], ['SC', 3, 'KG', 30]);
  for (const i of [a, b]) {
    assert.equal((Number(i.quantidade_comercial) * Number(i.valor_unitario_comercial)).toFixed(2), Number(i.valor_bruto).toFixed(2));
    assert.equal((Number(i.quantidade_tributavel) * Number(i.valor_unitario_tributavel)).toFixed(2), Number(i.valor_bruto).toFixed(2));
  }
  assert.deepEqual([a.codigo_barras_comercial, a.codigo_barras_tributavel], ['7890000000109', '7890000000017']);
  // Saco sem código de barras: a nota não pode levar só o do quilo.
  assert.deepEqual([b.codigo_barras_comercial, b.codigo_barras_tributavel], [undefined, undefined]);
});

test('conferência: sumiço de um saco não passa como diferença de pesagem', () => {
  const l = racao();
  l.bd.exec('UPDATE produtos SET estoque = 5000000 WHERE id = ?', l.id);
  conf.incluir(l.dono, l.id);
  const x = (conf.paraContar(l.dono) as any[])[0];
  assert.equal(x.embalagens.length, 3);
  conf.contar(l.dono, x.id, 4_975_000);
  assert.notEqual(l.bd.valor('SELECT status FROM conferencias WHERE id = ?', x.id), 'conferido');
});

test('orçamento liberado pelo master fecha no caixa sem nova liberação; mudou, pede de novo', () => {
  const l = racao();
  const vera = usuario(l.bd, 'Vera', 'Vendedor');
  const caixa = new Contexto(l.bd, usuario(l.bd, 'Caio', 'Caixa'));
  caixa.dono_caixa = l.dono.usuario.id;
  const itens = [{ produto_id: l.id, embalagem_id: l.s25.id, quantidade: 1000 }];
  assert.throws(() => vendas.salvarOrcamento(new Contexto(l.bd, vera), { itens, desconto: 2_000 }), (e: any) => e.extra.permissao === 'master');
  const orc = vendas.salvarOrcamento(new Contexto(l.bd, vera, l.dono.usuario), { itens, desconto: 2_000 });
  assert.throws(() => vendas.finalizar(caixa, { orcamento_id: orc, itens, desconto: 2_500, pagamentos: pix(8_500) }), /master/);
  assert.throws(() => vendas.finalizar(caixa, { orcamento_id: orc, itens: [{ ...itens[0]!, quantidade: 2000 }], desconto: 2_000, pagamentos: pix(20_000) }), /master/);
  assert.ok(vendas.finalizar(caixa, { orcamento_id: orc, itens, desconto: 2_000, pagamentos: pix(9_000) }));
});

test('metas: cada pessoa vê só a sua, e mudar a meta não altera mês passado', () => {
  const l = racao();
  const vera = usuario(l.bd, 'Vera', 'Vendedor');
  const bia = usuario(l.bd, 'Bia', 'Vendedor');
  const mes = hoje().slice(0, 7);
  l.bd.exec(`INSERT INTO metas VALUES (?, '2020-01', 50000)`, vera.id);
  definirMeta(l.dono, vera.id, 100_000);
  definirMeta(l.dono, bia.id, 20_000);
  vendas.finalizar(l.dono, { vendedor_id: vera.id, frete: 1_000, itens: [{ produto_id: l.id, embalagem_id: l.s25.id, quantidade: 1000 }], pagamentos: pix(12_000) });
  const dela = metas(new Contexto(l.bd, vera));
  assert.deepEqual([dela.todos, dela.linhas.length, dela.linhas[0]!.vendido, dela.linhas[0]!.falta, dela.linhas[0]!.pct], [false, 1, 11_000, 89_000, 1100]);
  assert.deepEqual(metas(l.dono).linhas.map((x) => x.nome), ['Vera', 'Bia']);
  assert.equal(metas(l.dono, '2020-02').linhas.find((x) => x.id === vera.id)!.meta, 50_000);
  assert.throws(() => definirMeta(new Contexto(l.bd, vera), vera.id, 1), /permissão/);
  assert.throws(() => definirMeta(l.dono, vera.id, 1, '2020-01'), /fechou/);
  assert.equal(metas(l.dono, mes).mes, mes);
});

test('busca da venda: quem cita a embalagem recebe a embalagem antes do produto solto', () => {
  const nomes = ['Milho', 'Milho, Saco 10 kg', 'Milho, Saco 25 kg'];
  const primeiro = (t: string) => nomes.map((n) => ({ n, k: palavrasNoNome(n, t) })).sort((a, b) => b.k - a.k)[0]!.n;
  assert.deepEqual(['milho', 'milho saco', 'milho 25', 'MILHO 25kg', 'mílho  saco 25'].map(primeiro), ['Milho', 'Milho, Saco 10 kg', 'Milho, Saco 25 kg', 'Milho, Saco 25 kg', 'Milho, Saco 25 kg']);
});
