import assert from 'node:assert/strict';
import { test } from 'node:test';
import { somaDias } from '../shared/numeros.ts';
import { Contexto, hoje } from '../server/nucleo.ts';
import * as caixa from '../server/servicos/caixa.ts';
import { fechar } from '../server/servicos/fechamento.ts';
import * as estoque from '../server/servicos/estoque.ts';
import * as fiado from '../server/servicos/fiado.ts';
import * as vendas from '../server/servicos/vendas.ts';
import { loja, segundoCaixa, usuario } from './ajuda.ts';

const din = (valor: number) => [{ forma: 'dinheiro' as const, valor }];
const gaveta = (l: ReturnType<typeof loja>) => (caixa.resumo(l.dono, 1).esperado as any).dinheiro;

test('venda à vista: troco, estoque, custo e caixa', () => {
  const l = loja();
  const a = l.prod({ nome: 'Enxada', preco: 6490 }, 5000, 390_000);
  const v = l.bd.um('SELECT * FROM vendas WHERE id=?', vendas.finalizar(l.dono, { itens: [{ produto_id: a, quantidade: 2000 }], pagamentos: din(15_000) }))!;
  assert.equal(v.total, 12_980);
  assert.equal(v.custo, 7_800);
  assert.equal(l.p(a).estoque, 3000);
  assert.equal(gaveta(l), 10_000 + 12_980);
  l.conferir();
});

test('mesma chave não duplica a venda; pagamento a menor é recusado sem deixar rastro', () => {
  const l = loja();
  const a = l.prod({}, 5000);
  const d = { chave: 'x1', itens: [{ produto_id: a, quantidade: 1000 }], pagamentos: din(1000) };
  assert.equal(vendas.finalizar(l.dono, d), vendas.finalizar(l.dono, d));
  assert.throws(() => vendas.finalizar(l.dono, { itens: d.itens, pagamentos: din(900) }), /Falta receber/);
  assert.equal(l.p(a).estoque, 4000);
  assert.equal(l.bd.valor('SELECT COUNT(*) FROM vendas'), 1);
});

test('troco só sai do dinheiro', () => {
  const l = loja();
  const a = l.prod({}, 5000);
  assert.throws(() => vendas.finalizar(l.dono, { itens: [{ produto_id: a, quantidade: 1000 }], pagamentos: [{ forma: 'pix', valor: 1500 }] }), /troco/);
});

test('granel abre saco sozinho e leva o custo por quilo', () => {
  const l = loja();
  const saco = l.prod({ nome: 'Ração 25kg', unidade: 'SC', preco: 15_990 }, 3000, 1_000_000);
  const kg = l.prod({ nome: 'Ração granel', unidade: 'KG', preco: 890, fracionado: 1, granel_origem_id: saco, granel_fator: 25_000 });
  const v = vendas.finalizar(l.dono, { itens: [{ produto_id: kg, quantidade: 30_000 }], pagamentos: din(26_700) });
  assert.equal(l.p(saco).estoque, 1000);
  assert.equal(l.p(kg).estoque, 20_000);
  assert.equal(l.p(kg).custo4, 40_000); // R$ 4,00/kg
  assert.equal(l.bd.um('SELECT custo FROM vendas WHERE id=?', v)!.custo, 12_000);
  l.conferir();
});

test('lote: sai o que vence primeiro e vencido não é vendido', () => {
  const l = loja();
  const p = l.prod({ nome: 'Vacina', controla_lote: 1 }, 5000, 10_000, 'B', somaDias(hoje(), 90));
  estoque.entrar(l.dono, p, 'compra', { quantidade: 2000, custo4: 10_000, lote: 'A', validade: somaDias(hoje(), 10) });
  estoque.entrar(l.dono, p, 'compra', { quantidade: 4000, custo4: 10_000, lote: 'V', validade: somaDias(hoje(), -1) });
  const v = vendas.finalizar(l.dono, { itens: [{ produto_id: p, quantidade: 3000 }], pagamentos: din(3000) });
  const lotes = Object.fromEntries(l.bd.todos('SELECT lote, quantidade FROM lotes').map((x) => [x.lote, x.quantidade]));
  assert.deepEqual(lotes, { A: 0, B: 4000, V: 4000 });
  assert.throws(() => vendas.finalizar(l.dono, { itens: [{ produto_id: p, quantidade: 5000 }], pagamentos: din(5000) }), /vencido/);
  vendas.cancelar(l.dono, v, 'cliente desistiu');
  assert.equal(l.bd.valor(`SELECT quantidade FROM lotes WHERE lote='A'`), 2000);
  l.conferir();
});

test('receituário: controle especial, agronômica e prazo', () => {
  const l = loja();
  const cli = l.cliente();
  const ket = l.prod({ nome: 'Cetamina', exige_receita: 'controle_especial', controla_lote: 1 }, 5000, 0, 'K1', somaDias(hoje(), 300));
  const herb = l.prod({ nome: 'Herbicida', exige_receita: 'agronomica' }, 5000);
  const base = { numero: '123', emissao: hoje(), profissional: 'Dra. Ana', registro: 'CRMV 1' };
  const vender = (produto_id: number, r?: object, cliente_id: number | null = cli) => vendas.finalizar(l.dono, { cliente_id, itens: [{ produto_id, quantidade: 1000, receita: r ? 0 : null }], receitas: r ? [r as any] : [], pagamentos: din(1000) });
  assert.throws(() => vender(ket), /exige/);
  assert.throws(() => vender(ket, { ...base, tipo: 'veterinaria' }), /não serve/);
  assert.throws(() => vender(ket, { ...base, tipo: 'controle_especial' }), /retida/);
  assert.throws(() => vender(ket, { ...base, tipo: 'controle_especial', retida: true, emissao: somaDias(hoje(), -31) }), /venceu/);
  assert.throws(() => vender(ket, { ...base, tipo: 'controle_especial', retida: true }, null), /identifique/);
  vender(ket, { ...base, tipo: 'controle_especial', retida: true });
  assert.throws(() => vender(herb, { ...base, tipo: 'agronomica' }), /propriedade/);
  vender(herb, { ...base, tipo: 'agronomica', propriedade: 'Faz. X', alvo: 'Soja / buva' });
  assert.equal(l.bd.valor('SELECT COUNT(*) FROM receitas'), 2);
  assert.equal(l.bd.valor('SELECT COUNT(*) FROM vendas'), 2);
});

test('desconto acima do limite só com o Administrador', () => {
  const l = loja();
  const a = l.prod({ preco: 10_000 }, 9000);
  // O perfil Caixa não dá desconto; este tem um limite próprio.
  const rita = new Contexto(l.bd, usuario(l.bd, 'Rita', 'Caixa'));
  segundoCaixa(l.bd, 'Rita');
  assert.throws(() => vendas.finalizar(rita, { itens: [{ produto_id: a, quantidade: 1000 }], desconto: 1, pagamentos: din(10_000) }), /limite de 0%/);
  const cx = new Contexto(l.bd, usuario(l.bd, 'Caixa', 'Caixa', { desconto_max: 300 }));
  segundoCaixa(l.bd, 'Caixa');
  const d = (desconto: number, preco?: number) => ({ itens: [{ produto_id: a, quantidade: 1000, preco }], desconto, pagamentos: din(10_000) });
  vendas.finalizar(cx, d(300));
  assert.throws(() => vendas.finalizar(cx, d(301)), /acesso master/);
  // Nem quem tem limite maior libera.
  assert.throws(() => vendas.finalizar(new Contexto(l.bd, cx.usuario, usuario(l.bd, 'Gerente', 'Gerente')), d(301)), /Gerente não tem o acesso master/);
  assert.throws(() => vendas.finalizar(cx, d(0, 9_900)), /autorização/);
  const liberado = new Contexto(l.bd, cx.usuario, l.dono.usuario);
  const v = vendas.finalizar(liberado, d(3000));
  assert.equal(l.bd.um(`SELECT autorizador_id FROM auditoria WHERE acao='venda.autorizada' AND entidade_id=?`, v)!.autorizador_id, l.dono.usuario.id);
});

test('fiado: limite, parcelas, juros, recebimento parcial e cancelamento', () => {
  const l = loja();
  const cli = l.cliente({ limite: 5000 });
  const a = l.prod({}, 20_000);
  const comprar = (n: number, c = l.dono) => vendas.finalizar(c, { cliente_id: cli, itens: [{ produto_id: a, quantidade: n * 1000 }], pagamentos: [{ forma: 'carteira', valor: n * 1000 }] });
  const v1 = comprar(3);
  const cx = new Contexto(l.bd, usuario(l.bd, 'Caixa', 'Caixa'));
  segundoCaixa(l.bd, 'Caixa');
  assert.throws(() => comprar(3, cx), /limite/);
  const v2 = comprar(2);
  l.bd.exec('UPDATE titulos SET vencimento=? WHERE venda_id=?', somaDias(hoje(), -30), v1); // 2% + 1% ao mês
  assert.equal(fiado.situacao(l.bd, cli).juros, 90);
  const antes = gaveta(l);
  assert.equal(fiado.receber(l.dono, { cliente_id: cli, valor: 1090, forma: 'dinheiro' }).saldo, 4000);
  assert.equal(gaveta(l), antes + 1090);
  assert.throws(() => vendas.cancelar(l.dono, v1, 'não pode mais'), /pagamento/);
  assert.throws(() => fiado.receber(l.dono, { cliente_id: cli, valor: 999_999, forma: 'pix' }), /maior que a dívida/);
  vendas.cancelar(l.dono, v2, 'lançada errada');
  assert.equal(fiado.situacao(l.bd, cli).devendo, 2000);
  l.conferir();
});

test('devolução em partes soma exatamente o pago', () => {
  const l = loja();
  const cli = l.cliente();
  const a = l.prod({ preco: 333 }, 9000, 10_000);
  const v = vendas.finalizar(l.dono, { cliente_id: cli, itens: [{ produto_id: a, quantidade: 3000 }], desconto: 100, pagamentos: din(899) });
  const item = l.bd.um('SELECT * FROM venda_itens WHERE venda_id=?', v)!.id;
  const dev = (destino: 'dinheiro' | 'credito', volta_estoque = true) => vendas.devolverVenda(l.dono, { venda_id: v, itens: [{ item_id: item, quantidade: 1000, volta_estoque }], destino, motivo: 'defeito' }).total;
  const antes = gaveta(l);
  assert.equal(dev('dinheiro') + dev('credito') + dev('credito', false), 899);
  assert.throws(() => dev('credito'), /maior que a vendida/);
  const cred = l.bd.valor('SELECT credito FROM clientes WHERE id=?', cli);
  assert.equal(antes - gaveta(l) + cred, 899);
  assert.equal(l.p(a).estoque, 8000); // a terceira unidade foi para perda
  vendas.finalizar(l.dono, { cliente_id: cli, itens: [{ produto_id: a, quantidade: 1000 }], pagamentos: [{ forma: 'vale', valor: 333 }] });
  assert.equal(l.bd.valor('SELECT credito FROM clientes WHERE id=?', cli), cred - 333);
  l.conferir();
});

test('devolução de fiado abate a conta', () => {
  const l = loja();
  const cli = l.cliente();
  const a = l.prod({}, 9000);
  const v = vendas.finalizar(l.dono, { cliente_id: cli, itens: [{ produto_id: a, quantidade: 4000 }], pagamentos: [{ forma: 'carteira', valor: 4000 }] });
  const item = l.bd.um('SELECT id FROM venda_itens WHERE venda_id=?', v)!.id;
  assert.throws(() => vendas.devolverVenda(l.dono, { venda_id: v, itens: [{ item_id: item, quantidade: 1000, volta_estoque: true }], destino: 'dinheiro', motivo: 'troca' }), /conta em aberto/);
  vendas.devolverVenda(l.dono, { venda_id: v, itens: [{ item_id: item, quantidade: 1000, volta_estoque: true }], destino: 'abater', motivo: 'troca' });
  assert.equal(fiado.situacao(l.bd, cli).devendo, 3000);
});

test('orçamento vira venda uma única vez', () => {
  const l = loja();
  const a = l.prod({}, 9000);
  const itens = [{ produto_id: a, quantidade: 1000 }];
  const o = vendas.salvarOrcamento(l.dono, { itens });
  assert.equal(l.p(a).estoque, 9000);
  vendas.finalizar(l.dono, { itens, orcamento_id: o, pagamentos: din(1000) });
  assert.throws(() => vendas.finalizar(l.dono, { itens, orcamento_id: o, pagamentos: din(1000) }), /já virou venda/);
});

test('caixa: sangria não passa do que há, fechamento aponta diferença', () => {
  const l = loja();
  assert.throws(() => caixa.movimentar(l.dono, 'sangria', 10_001, 'cofre'), /dinheiro suficiente/);
  caixa.movimentar(l.dono, 'sangria', 4000, 'cofre');
  assert.equal(fechar(l.dono, { dinheiro: 5900 }, '').diferenca, -100);
  // Com a loja toda sem caixa, a venda vale e espera o próximo.
  assert.equal(l.bd.um('SELECT caixa_id FROM vendas WHERE id = ?', vendas.finalizar(l.dono, { itens: [{ produto_id: l.prod({}, 1000), quantidade: 1000 }], pagamentos: din(1000) }))!.caixa_id, null);
});

test('inventário ajusta pela foto da contagem', () => {
  const l = loja();
  const a = l.prod({ nome: 'A' }, 10_000);
  const b = l.prod({ nome: 'B', controla_lote: 1 }, 10_000, 0, 'L1', somaDias(hoje(), 50));
  const inv = l.bd.inserir('inventarios', { nome: 'Geral', criado_em: hoje() });
  estoque.contarInventario(l.dono, inv, a, 8000);
  estoque.contarInventario(l.dono, inv, b, 11_000);
  vendas.finalizar(l.dono, { itens: [{ produto_id: a, quantidade: 1000 }], pagamentos: din(1000) }); // vendida depois da contagem
  assert.equal(estoque.concluirInventario(l.dono, inv).ajustes, 2);
  assert.equal(l.p(a).estoque, 7000);
  assert.equal(l.p(b).estoque, 11_000);
  l.conferir();
});
