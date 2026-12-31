import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hoje } from '../server/nucleo.ts';
import { somaDias } from '../shared/numeros.ts';
import { criarApp } from '../server/app.ts';
import { acerto, acertoDe } from '../server/servicos/acerto.ts';
import { baixar, receber } from '../server/servicos/fiado.ts';
import * as vendas from '../server/servicos/vendas.ts';
import { loja, usuario } from './ajuda.ts';

const MESES = { dez: ['2026-12-01', '2026-12-31'], jan: ['2027-01-01', '2027-01-31'], fev: ['2027-02-01', '2027-02-28'], mar: ['2027-03-01', '2027-03-31'] } as const;
type Mes = keyof typeof MESES;
function montar(preco = 100_000, pct = 300) {
  const l = loja();
  const p = l.prod({ preco }, 500_000);
  const ana = usuario(l.bd, 'Ana', 'Vendedor', { comissao: pct });
  const cli = l.cliente({ limite: 100_000_000 });
  const vender = (quando: string, pagamentos: any[], x: any = {}) => {
    const id = vendas.finalizar(l.dono, { cliente_id: cli, vendedor_id: ana.id, itens: [{ produto_id: p, quantidade: 1000 }], pagamentos, ...x } as any);
    l.bd.destravar(() => l.bd.exec('UPDATE vendas SET concluida_em = ? WHERE id = ?', `${quando} 17:00:00`, id));
    return Number(id);
  };
  const titulos = (v: number) => l.bd.todos('SELECT id, valor FROM titulos WHERE venda_id = ? ORDER BY id', v);
  const pagar = (t: number, data: string, principal: number, x: any = {}) => {
    baixar(l.dono, t, { principal, forma: 'pix', data, ...x });
    l.bd.exec('UPDATE baixas SET quando = ? WHERE id = (SELECT MAX(id) FROM baixas)', `${x.lancado ?? data} 10:00:00`);
  };
  const de = (m: Mes) => acertoDe(l.dono, ana.id, MESES[m][0], MESES[m][1]).resumo;
  const com = (...ms: Mes[]) => ms.map((m) => de(m).comissao);
  return { ...l, l, p, ana, cli, vender, titulos, pagar, de, com };
}

test('acerto: venda de 31/12 paga em fevereiro só dá comissão em fevereiro', () => {
  const m = montar();
  const v = m.vender('2026-12-31', [{ forma: 'carteira', valor: 100_000 }]);
  assert.deepEqual(m.com('dez', 'jan', 'fev'), [0, 0, 0]);
  assert.deepEqual([m.de('dez').falta, m.de('dez').falta_comissao], [100_000, 3_000]);
  m.pagar(m.titulos(v)[0]!.id, '2027-02-10', 100_000, { juros: 5_000 });
  assert.deepEqual(m.com('dez', 'jan', 'fev', 'mar'), [0, 0, 3_000, 0], 'juros não contam');
  const d = acertoDe(m.dono, m.ana.id, ...MESES.fev);
  assert.deepEqual(d.recebidos.map((e) => [e.venda_id, e.vendida_em.slice(0, 10), e.data, e.recebido, e.comissao, e.tipo]), [[v, '2026-12-31', '2027-02-10', 100_000, 3_000, 'conta']]);
  assert.deepEqual([d.resumo.falta, d.abertos.length], [0, 0]);
  assert.equal(acerto(m.dono, ...MESES.fev).linhas.find((x) => x.id === m.ana.id)!.comissao, 3_000);
  assert.equal(acerto(m.dono, ...MESES.dez).linhas.length, 0, 'quem não tem nada não aparece');
});

test('acerto: à vista conta no dia; parte à vista e parte a prazo divide; as partes somam a comissão exata', () => {
  const m = montar(33_335, 333);
  m.vender('2026-12-31', [{ forma: 'pix', valor: 33_335 }]);
  const cheia = Math.round((33_335 * 333) / 10_000);
  assert.deepEqual(m.com('dez', 'jan'), [cheia, 0]);
  const v = m.vender('2026-12-30', [{ forma: 'dinheiro', valor: 10_000 }, { forma: 'carteira', valor: 23_335, parcelas: 3, vencimentos: [7_778, 7_778, 7_779].map((valor, k) => ({ data: somaDias(hoje(), 30 * (k + 1)), valor })) }]);
  const ts = m.titulos(v);
  assert.equal(ts.length, 3);
  m.pagar(ts[0]!.id, '2027-01-05', ts[0]!.valor);
  m.pagar(ts[1]!.id, '2027-02-05', 1);
  m.pagar(ts[1]!.id, '2027-02-06', ts[1]!.valor - 1);
  m.pagar(ts[2]!.id, '2027-03-05', ts[2]!.valor);
  const [dez, jan, fev, mar] = m.com('dez', 'jan', 'fev', 'mar') as number[];
  assert.equal(dez! - cheia + jan! + fev! + mar!, cheia);
  assert.ok(Math.abs(jan! - (ts[0]!.valor * 333) / 10_000) <= 1);
  // O percentual novo não muda o que já foi vendido.
  m.bd.exec('UPDATE usuarios SET comissao = 900 WHERE id = ?', m.ana.id);
  assert.deepEqual(m.com('dez', 'jan', 'fev', 'mar'), [dez, jan, fev, mar]);
});

test('acerto: frete não conta e desconto dado ao receber não vira comissão', () => {
  const m = montar();
  const v = m.vender('2026-12-31', [{ forma: 'carteira', valor: 110_000 }], { frete: 10_000, entrega: { data: '2027-01-02', endereco: 'Rua A, 1' } });
  m.pagar(m.titulos(v)[0]!.id, '2027-01-10', 110_000);
  assert.deepEqual([m.de('jan').recebido, m.de('jan').comissao], [100_000, 3_000]);
  const w = m.vender('2026-12-31', [{ forma: 'carteira', valor: 100_000 }]);
  m.pagar(m.titulos(w)[0]!.id, '2027-02-10', 90_000, { desconto: 10_000 });
  assert.deepEqual([m.de('fev').recebido, m.de('fev').comissao, m.de('fev').falta], [90_000, 2_700, 0]);
});

test('acerto: devolução e cancelamento descontam no mês em que acontecem', () => {
  const m = montar();
  const item = (v: number) => m.bd.valor<number>('SELECT id FROM venda_itens WHERE venda_id = ?', v);
  const devolver = (v: number, quantidade: number, destino: any, quando: string) => {
    vendas.devolverVenda(m.dono, { venda_id: v, itens: [{ item_id: item(v), quantidade, volta_estoque: true }], destino, motivo: 'defeito' });
    m.bd.destravar(() => m.bd.exec('UPDATE devolucoes SET quando = ? WHERE venda_id = ?', `${quando} 09:00:00`, v));
    m.bd.exec(`UPDATE baixas SET quando = ?, data = ? WHERE forma = 'devolucao' AND titulo_id IN (SELECT id FROM titulos WHERE venda_id = ?)`, `${quando} 09:00:00`, quando, v);
  };
  // Paga à vista em dezembro, metade devolvida em janeiro: dezembro já foi acertado e não muda.
  const a = m.vender('2026-12-10', [{ forma: 'pix', valor: 200_000 }], { itens: [{ produto_id: m.p, quantidade: 2000 }] });
  devolver(a, 1000, 'credito', '2027-01-15');
  assert.deepEqual(m.com('dez', 'jan'), [6_000, -3_000]);
  // A prazo, ainda sem pagar: a devolução abate a conta e não desconta de ninguém; o resto conta quando pagar.
  const b = m.vender('2026-12-10', [{ forma: 'carteira', valor: 200_000 }], { itens: [{ produto_id: m.p, quantidade: 2000 }] });
  devolver(b, 1000, 'abater', '2027-02-01');
  assert.deepEqual([m.de('fev').comissao, m.de('fev').falta_comissao], [0, 3_000]);
  m.pagar(m.titulos(b)[0]!.id, '2027-03-01', 100_000);
  assert.deepEqual(m.com('fev', 'mar'), [0, 3_000]);
  // Cancelada em outro mês desconta; vendida e cancelada no mesmo mês nem aparece.
  const c = m.vender('2026-12-11', [{ forma: 'pix', valor: 100_000 }]);
  vendas.cancelar(m.dono, c, 'cliente desistiu');
  m.bd.destravar(() => m.bd.exec('UPDATE vendas SET cancelada_em = ? WHERE id = ?', '2027-03-20 10:00:00', c));
  assert.deepEqual(m.com('dez', 'mar'), [9_000, 0]);
  m.bd.destravar(() => m.bd.exec('UPDATE vendas SET cancelada_em = ? WHERE id = ?', '2026-12-20 10:00:00', c));
  assert.deepEqual(m.com('dez', 'mar'), [6_000, 3_000]);
  assert.ok(!acertoDe(m.dono, m.ana.id, ...MESES.dez).recebidos.some((e) => e.venda_id === c));
});

test('acerto: pagamento desfeito, troca de forma e troca de vendedor', async () => {
  const m = montar();
  const v = m.vender('2026-12-31', [{ forma: 'carteira', valor: 100_000 }]);
  const t = m.titulos(v)[0]!.id;
  m.pagar(t, '2027-01-10', 100_000);
  // Desfeito em fevereiro: janeiro, já acertado, fica como estava.
  const { app } = await criarApp(m.bd);
  const cookie = (await app.inject({ method: 'POST', url: '/api/entrar', headers: { 'x-app': '1' }, payload: { codigo: String(m.dono.usuario.codigo), senha: 'senha-forte' } })).headers['set-cookie']?.toString().split(';')[0] ?? '';
  const r = await app.inject({ method: 'POST', url: `/api/titulos/${t}/estornar`, headers: { 'x-app': '1', cookie }, payload: {} });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(m.bd.valor<string>('SELECT estornada_em FROM baixas WHERE titulo_id = ?', t).slice(0, 10), hoje());
  m.bd.exec(`UPDATE baixas SET estornada_em = '2027-02-02 10:00:00' WHERE titulo_id = ?`, t);
  assert.deepEqual([...m.com('jan', 'fev'), m.de('fev').falta_comissao], [3_000, -3_000, 3_000]);
  m.pagar(t, '2027-03-02', 100_000);
  assert.deepEqual(m.com('jan', 'fev', 'mar'), [3_000, -3_000, 3_000]);
  // Desfeito por versão antiga, sem a data guardada: é como se não tivesse existido.
  m.bd.exec(`UPDATE baixas SET estornada_em = NULL WHERE titulo_id = ?`, t);
  assert.deepEqual(m.com('jan', 'fev', 'mar'), [0, 0, 3_000]);

  // Carteira que virou Pix em janeiro: conta em janeiro, não em dezembro.
  const w = m.vender('2026-12-31', [{ forma: 'carteira', valor: 100_000 }]);
  vendas.trocarPagamento(m.dono, { venda_id: w, pagamentos: [{ forma: 'pix', valor: 100_000 }], motivo: 'pagou no pix' } as any);
  m.bd.destravar(() => m.bd.exec(`UPDATE venda_trocas SET quando = '2027-01-08 10:00:00' WHERE venda_id = ?`, w));
  assert.deepEqual(m.com('dez', 'jan'), [0, 3_000]);
  // Pix que na verdade era carteira: sai no mês da troca e volta quando o cliente pagar.
  vendas.trocarPagamento(m.dono, { venda_id: w, pagamentos: [{ forma: 'carteira', valor: 100_000 }], motivo: 'era carteira' } as any);
  m.bd.destravar(() => m.bd.exec(`UPDATE venda_trocas SET quando = '2027-02-08 10:00:00' WHERE id = (SELECT MAX(id) FROM venda_trocas)`));
  assert.deepEqual([...m.com('dez', 'jan', 'fev'), m.de('fev').falta_comissao], [0, 3_000, -3_000, 3_000]);
  // De Pix para débito não muda nada no acerto.
  const x = m.vender('2026-12-05', [{ forma: 'pix', valor: 100_000 }]);
  vendas.trocarPagamento(m.dono, { venda_id: x, pagamentos: [{ forma: 'debito', valor: 100_000 }], motivo: 'passou no cartão' } as any);
  assert.equal(m.de('dez').comissao, 3_000);
  assert.equal(m.bd.valor('SELECT COUNT(*) FROM venda_trocas WHERE venda_id = ?', x), 0);
  const bruno = usuario(m.bd, 'Bruno', 'Vendedor', { comissao: 500 });
  vendas.trocarVendedor(m.dono, x, bruno.id);
  assert.deepEqual([m.de('dez').comissao, acertoDe(m.dono, bruno.id, ...MESES.dez).resumo.comissao], [0, 5_000]);
});

test('acerto: pagamento lançado depois aparece à parte, e recebimento no caixa conta hoje', () => {
  const m = montar();
  const v = m.vender('2026-12-15', [{ forma: 'carteira', valor: 100_000 }]);
  m.pagar(m.titulos(v)[0]!.id, '2027-01-31', 100_000, { lancado: '2027-02-02' });
  assert.deepEqual([m.de('jan').comissao, m.de('fev').comissao, m.de('fev').atrasados, m.de('jan').atrasados], [3_000, 0, 3_000, 0]);
  const w = m.vender('2026-12-16', [{ forma: 'carteira', valor: 100_000 }]);
  receber(m.dono, { cliente_id: m.cli, valor: 40_000, forma: 'dinheiro', dispensar_juros: true, titulos: [m.titulos(w)[0]!.id] });
  const h = acertoDe(m.dono, m.ana.id, hoje(), hoje());
  assert.deepEqual([h.resumo.comissao, h.resumo.falta_comissao], [1_200, 1_800]);
});

test('acerto: só quem vê relatórios', async () => {
  const m = montar();
  const { app } = await criarApp(m.bd);
  const r = await app.inject({ method: 'POST', url: '/api/entrar', headers: { 'x-app': '1' }, payload: { codigo: 'ana', senha: 'senha-forte' } });
  const cookie = r.headers['set-cookie']!.toString().split(';')[0]!;
  for (const u of ['/api/acerto', `/api/acerto/${m.ana.id}`]) assert.equal((await app.inject({ method: 'GET', url: u, headers: { 'x-app': '1', cookie } })).statusCode, 403);
});
