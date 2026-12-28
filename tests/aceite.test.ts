import * as vendas from '../server/servicos/vendas.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { criarApp } from '../server/app.ts';
import { gravarConfig, lerConfig } from '../server/config.ts';
import { Contexto, hoje } from '../server/nucleo.ts';
import * as caixa from '../server/servicos/caixa.ts';
import { conferir, fechar, relatorioCaixa, relatorioDia } from '../server/servicos/fechamento.ts';
import { gerar } from '../server/servicos/relatorios.ts';
import { metas } from '../server/servicos/metas.ts';
import { cancelar, enviarAoCaixa, finalizar } from '../server/servicos/vendas.ts';
import { loja, segundoCaixa, usuario } from './ajuda.ts';

async function cena(sem?: { caixaFechado?: boolean }) {
  const l = loja();
  const produto = l.prod({ nome: 'Ração', preco: 10_000 }, 50_000, 500_000);
  const bruno = usuario(l.bd, 'Bruno', 'Vendedor', { comissao: 300 });
  const vera = usuario(l.bd, 'Vera', 'Vendedor', { comissao: 500 });
  const ana = usuario(l.bd, 'Ana', 'Caixa');
  const { app } = await criarApp(l.bd);
  const chamar = async (cookie: string, metodo: string, url: string, corpo?: unknown, cab: Record<string, string> = {}) => {
    const r = await app.inject({ method: metodo as 'POST', url: `/api${url}`, headers: { 'x-app': '1', cookie, ...cab }, payload: corpo as any });
    return { status: r.statusCode, j: r.json(), cookie: r.headers['set-cookie']?.toString().split(';')[0] ?? '' };
  };
  const entrar = async (codigo: string) => (await chamar('', 'POST', '/entrar', { codigo, senha: 'senha-forte' })).cookie;
  const como = { bruno: await entrar('bruno'), vera: await entrar('vera'), ana: await entrar('ana'), dono: await entrar('dono') };
  if (!sem?.caixaFechado) segundoCaixa(l.bd, 'Ana', 5_000);
  const venda = (x: object = {}) => ({ itens: [{ produto_id: produto, quantidade: 2_000 }], pagamentos: [{ forma: 'pix', valor: 20_000 }], ...x });
  return { l, produto, bruno, vera, ana, chamar, como, venda, ctx: { ana: new Contexto(l.bd, ana), bruno: new Contexto(l.bd, bruno) } };
}

test('venda do vendedor não entra no sistema até o caixa aceitar, e mantém o número', async () => {
  const { l, produto, bruno, ana, chamar, como, venda, ctx } = await cena({ caixaFechado: true });
  const r = await chamar(como.bruno, 'POST', '/vendas', venda({ chave: 'a1' }));
  assert.deepEqual([r.status, r.j.aguardando], [200, true]);
  // Clique duplo não envia duas vezes.
  assert.equal((await chamar(como.bruno, 'POST', '/vendas', venda({ chave: 'a1' }))).j.id, r.j.id);
  const nada = () => {
    assert.equal(l.p(produto).estoque, 50_000);
    assert.equal(l.bd.valor('SELECT COUNT(*) FROM caixa_movimentos'), 0);
    assert.equal(relatorioDia(l.dono, hoje()).vendas.n, 0);
    assert.equal(gerar(l.dono, 'vendas_dia', hoje(), hoje()).linhas.length, 0);
    assert.equal(l.bd.valor('SELECT COUNT(*) FROM movimentos WHERE tipo = ?', 'venda'), 0);
  };
  nada();
  // Quem vendeu não aceita a própria venda, nem recusa, nem pega a de outra pessoa.
  assert.equal((await chamar(como.bruno, 'POST', '/vendas', venda({ pedido_id: r.j.id, chave: 'a2' }))).j.codigo, 'COM_O_CAIXA');
  assert.equal((await chamar(como.bruno, 'POST', `/vendas/${r.j.id}/recusar`, { motivo: 'qualquer' })).status, 403);
  assert.equal((await chamar(como.vera, 'POST', '/vendas', venda({ pedido_id: r.j.id, chave: 'v1' }))).status, 403);
  assert.deepEqual((await chamar(como.vera, 'GET', '/aceites')).j, []);
  nada();
  // Caixa fechado não aceita.
  assert.equal((await chamar(como.ana, 'GET', '/aceites')).j[0].id, r.j.id);
  assert.throws(() => caixa.abrir(ctx.ana, 0), /já foi aberto por Dono/);
  segundoCaixa(l.bd, 'Ana');
  const ok = await chamar(como.ana, 'POST', '/vendas', venda({ pedido_id: r.j.id, chave: 'x' }));
  assert.deepEqual([ok.status, ok.j.id, ok.j.aguardando], [200, r.j.id, undefined]);
  const v = l.bd.um('SELECT * FROM vendas WHERE id = ?', r.j.id)!;
  assert.deepEqual([v.status, v.vendedor_id, v.usuario_id, v.aceita_por, v.comissao_pct, v.pedido], ['concluida', bruno.id, bruno.id, ana.id, 300, null]);
  assert.equal(l.p(produto).estoque, 48_000);
  assert.equal(l.bd.valor('SELECT COUNT(*) FROM venda_itens WHERE venda_id = ?', v.id), 1);
  l.conferir();
  // Outro caixa que estava com ela aberta não aceita de novo.
  assert.equal((await chamar(como.dono, 'POST', '/vendas', venda({ pedido_id: r.j.id, chave: 'y' }))).j.codigo, 'JA_ACEITA');
  assert.equal(l.p(produto).estoque, 48_000);
});

test('envio confere estoque e cliente na hora, sem reservar nada', async () => {
  const { l, produto, chamar, como, venda } = await cena();
  assert.notEqual((await chamar(como.bruno, 'POST', '/vendas', venda({ itens: [{ produto_id: produto, quantidade: 51_000 }], pagamentos: [] }))).status, 200);
  assert.notEqual((await chamar(como.bruno, 'POST', '/vendas', venda({ pagamentos: [{ forma: 'carteira', valor: 20_000 }] }))).status, 200);
  assert.equal(l.bd.valor('SELECT COUNT(*) FROM vendas'), 0);
  assert.equal(l.p(produto).estoque, 50_000);
});

test('recusa volta com o motivo no chat, e a correção reaproveita a mesma venda', async () => {
  const { l, chamar, como, venda, ana } = await cena();
  const { id } = (await chamar(como.bruno, 'POST', '/vendas', venda())).j;
  assert.equal((await chamar(como.ana, 'GET', '/avisos')).j.a_aceitar, 1);
  assert.equal((await chamar(como.ana, 'POST', `/vendas/${id}/recusar`, { motivo: 'Faltou um saco' })).status, 200);
  const a = (await chamar(como.bruno, 'GET', '/avisos')).j;
  assert.deepEqual([a.voltaram, a.pendentes[0].texto, a.pendentes[0].venda_id, a.pendentes[0].venda_status], [1, `Edição da venda ${id} liberada: Faltou um saco`, id, 'recusada']);
  const r = await chamar(como.bruno, 'POST', '/vendas', venda({ pedido_id: id, itens: [{ produto_id: 1, quantidade: 3_000 }], pagamentos: [] }));
  assert.equal(r.j.id, id);
  const v = l.bd.um('SELECT * FROM vendas WHERE id = ?', id)!;
  assert.deepEqual([v.status, v.total, v.cancelamento], ['aguardando', 30_000, null]);
  // Desistir da própria venda não exige permissão, e não conta como venda cancelada.
  assert.equal((await chamar(como.vera, 'POST', `/vendas/${id}/cancelar`, { motivo: 'desistiu' })).status, 403);
  assert.equal((await chamar(como.bruno, 'POST', `/vendas/${id}/cancelar`, { motivo: 'cliente desistiu' })).status, 200);
  assert.equal(gerar(new Contexto(l.bd, ana), 'cancelamentos', hoje(), hoje()).linhas.length, 0);
});

test('desconto liberado no envio não pede nova liberação no aceite; mudar a venda pede', async () => {
  const { chamar, como, venda } = await cena();
  const d = (x: object = {}) => venda({ desconto: 6_000, pagamentos: [{ forma: 'pix', valor: 14_000 }], ...x });
  assert.equal((await chamar(como.bruno, 'POST', '/vendas', d())).status, 403);
  const { id } = (await chamar(como.bruno, 'POST', '/vendas', d(), { 'x-autorizacao': 'dono:2580' })).j;
  assert.equal((await chamar(como.ana, 'POST', '/vendas', d({ pedido_id: id, desconto: 7_000, pagamentos: [{ forma: 'pix', valor: 13_000 }] }))).j.codigo, 'SO_VENDEDOR');
  assert.equal((await chamar(como.ana, 'POST', '/vendas', d({ pedido_id: id }))).status, 200);
});

test('com o aceite desligado, o vendedor conclui sozinho', async () => {
  const { l, chamar, como, venda } = await cena();
  gravarConfig(l.bd, 'vendas', { ...lerConfig(l.bd).vendas, aceite_caixa: false });
  segundoCaixa(l.bd, 'Bruno');
  const { id } = (await chamar(como.bruno, 'POST', '/vendas', venda())).j;
  assert.equal(l.bd.valor('SELECT status FROM vendas WHERE id = ?', id), 'concluida');
});

test('caixa troca o vendedor no aceite ou depois: comissão e meta vão junto', async () => {
  const { l, bruno, vera, chamar, como, venda } = await cena();
  l.bd.exec('INSERT INTO metas (usuario_id, mes, valor) VALUES (?, ?, 100000), (?, ?, 100000)', bruno.id, hoje().slice(0, 7), vera.id, hoje().slice(0, 7));
  const { id } = (await chamar(como.bruno, 'POST', '/vendas', venda())).j;
  await chamar(como.ana, 'POST', '/vendas', venda({ pedido_id: id, vendedor_id: vera.id }));
  const de = () => { const v = l.bd.um('SELECT vendedor_id, comissao_pct FROM vendas WHERE id = ?', id)!; return [v.vendedor_id, v.comissao_pct]; };
  const vendido = (u: number) => metas(l.dono).linhas.find((x) => x.id === u)?.vendido;
  assert.deepEqual([...de(), vendido(vera.id), vendido(bruno.id)], [vera.id, 500, 20_000, 0]);
  assert.equal((await chamar(como.bruno, 'POST', `/vendas/${id}/vendedor`, { vendedor_id: bruno.id })).status, 403);
  assert.equal((await chamar(como.ana, 'POST', `/vendas/${id}/vendedor`, { vendedor_id: bruno.id })).status, 200);
  assert.deepEqual([...de(), vendido(vera.id), vendido(bruno.id)], [bruno.id, 300, 0, 20_000]);
  assert.deepEqual(relatorioDia(l.dono, hoje()).trocas.map((t: any) => [t.venda_id, t.de, t.para]), [[id, 'Bruno', 'Vera'], [id, 'Vera', 'Bruno']]);
  // Mês fechado: a comissão pode já ter sido paga.
  l.bd.exec(`UPDATE vendas SET concluida_em = '2020-01-10 10:00:00' WHERE id = ?`, id);
  assert.equal((await chamar(como.ana, 'POST', `/vendas/${id}/vendedor`, { vendedor_id: vera.id })).status, 403);
});

test('caixa cancela a venda errada e ela aparece no relatório do dia do cancelamento', async () => {
  const { ana, l, produto, chamar, como, venda } = await cena();
  const id = vendas.finalizar(new Contexto(l.bd, ana), venda({ pagamentos: [{ forma: 'dinheiro', valor: 20_000 }] }) as any);
  l.bd.exec(`UPDATE vendas SET concluida_em = '2020-01-10 10:00:00' WHERE id = ?`, id);
  assert.equal((await chamar(como.bruno, 'POST', `/vendas/${id}/cancelar`, { motivo: 'lançada errada' })).status, 403);
  assert.equal((await chamar(como.ana, 'POST', `/vendas/${id}/cancelar`, { motivo: 'lançada errada' })).status, 200);
  assert.equal(l.p(produto).estoque, 50_000);
  const r = await chamar(como.ana, 'GET', `/relatorios/cancelamentos?de=${hoje()}&ate=${hoje()}`);
  assert.deepEqual(r.j.linhas.map((x: any) => [x.id, x.total, x.motivo, x.cancelou, x.formas]), [[id, 20_000, 'lançada errada', 'Ana', 'dinheiro']]);
  assert.equal((await chamar(como.ana, 'GET', '/relatorios/vendas_dia')).status, 403);
  assert.equal((await chamar(como.bruno, 'GET', '/relatorios/cancelamentos')).status, 403);
  l.conferir();
});

test('fechamento parcial confere sem fechar, fica guardado e só mostra o esperado depois da contagem', async () => {
  const { ana, l, chamar, como, venda, ctx } = await cena();
  vendas.finalizar(new Contexto(l.bd, ana), venda({ pagamentos: [{ forma: 'dinheiro', valor: 12_000 }, { forma: 'pix', valor: 8_000 }] }) as any);
  const id = (await chamar(como.ana, 'GET', '/caixa')).j.aberto.id;
  assert.equal((await chamar(como.ana, 'GET', '/caixa')).j.aberto.esperado, null);
  assert.equal((await chamar(como.ana, 'GET', `/caixas/${id}/relatorio`)).status, 403);
  assert.equal((await chamar(como.ana, 'GET', '/caixas')).j[0].vendas, null);
  assert.notEqual((await chamar(como.ana, 'POST', '/caixa/conferir', { contagem: { pix: 8_000 } })).status, 200);
  // 50 de troco + 120 da venda. Só o dinheiro foi contado, então o Pix não vira diferença.
  const p = (await chamar(como.ana, 'POST', '/caixa/conferir', { contagem: { dinheiro: 16_500 }, obs: 'almoço' })).j;
  assert.equal(p.diferenca, -500);
  assert.equal(l.bd.valor('SELECT fechado_em FROM caixas WHERE id = ?', id), null);
  const antes = (await chamar(como.ana, 'GET', `/caixas/${id}/relatorio?conferencia=${p.id}`)).j;
  assert.deepEqual([antes.tipo, antes.caixa.esperado.dinheiro, antes.vendas.total, antes.entradas.length], ['parcial', 17_000, 20_000, 2]);
  assert.equal((await chamar(como.bruno, 'GET', `/caixas/${id}/relatorio?conferencia=${p.id}`)).status, 403);
  // Vendas de depois não mudam a folha já conferida.
  vendas.finalizar(new Contexto(l.bd, ana), venda() as any);
  assert.deepEqual((await chamar(como.ana, 'GET', `/caixas/${id}/relatorio?conferencia=${p.id}`)).j, antes);
  assert.equal(conferir(ctx.ana, { dinheiro: 17_000, pix: 28_000 }, '').diferenca, 0);
  // O fechamento conta tudo, inclusive o que não foi informado.
  assert.equal(fechar(ctx.ana, { dinheiro: 17_000 }, '').diferenca, -28_000);
  assert.equal(relatorioCaixa(ctx.ana, id, null).tipo, 'fechamento');
  assert.equal((await chamar(como.ana, 'GET', '/fechamento-do-dia')).status, 403);
});

test('relatório do dia: vendas a prazo com vencimentos, fiado recebido, cancelamentos e cada entrada', async () => {
  const { l, chamar, como, venda, ctx } = await cena();
  const cli = l.cliente({ nome: 'Fazenda Boa Vista' });
  const { id } = (await chamar(como.bruno, 'POST', '/vendas', venda({ cliente_id: cli, pagamentos: [{ forma: 'carteira', valor: 20_000 }] }))).j;
  const vencimentos = [{ data: '2099-01-10', valor: 15_000 }, { data: '2099-02-10', valor: 5_000 }];
  assert.equal((await chamar(como.ana, 'POST', '/vendas', venda({ pedido_id: id, cliente_id: cli, pagamentos: [{ forma: 'carteira', valor: 20_000, vencimentos }] }))).status, 200);
  assert.equal((await chamar(como.ana, 'POST', `/clientes/${cli}/receber`, { valor: 5_000, forma: 'pix' })).status, 200);
  const errada = finalizar(ctx.ana, venda() as any);
  cancelar(ctx.ana, errada, 'Cliente errado');
  for (const r of [relatorioDia(l.dono, hoje()), relatorioCaixa(l.dono, l.bd.valor('SELECT id FROM caixas WHERE usuario_id = ?', ctx.ana.usuario.id), null)]) {
    assert.deepEqual([r.vendas.n, r.vendas.total], [1, 20_000]);
    assert.deepEqual(r.prazo.map((x: any) => [x.id, x.cliente, x.vendedor, x.valor, x.parcelas.map((p: any) => p.vencimento)]), [[id, 'Fazenda Boa Vista', 'Bruno', 20_000, ['2099-01-10', '2099-02-10']]]);
    assert.deepEqual(r.canceladas.map((x: any) => [x.id, x.motivo]), [[errada, 'Cliente errado']]);
    assert.deepEqual(r.entradas.map((x: any) => [x.tipo, x.forma, x.valor, x.cliente]), [['venda', 'carteira', 20_000, 'Fazenda Boa Vista'], ['recebimento', 'pix', 5_000, 'Fazenda Boa Vista'], ['venda', 'pix', 20_000, null], ['cancelamento', 'pix', -20_000, null]]);
  }
  // Venda a prazo não vira diferença de gaveta.
  assert.equal(fechar(ctx.ana, { dinheiro: 5_000, pix: 5_000 }, '').diferenca, 0);
});

test('chat: aviso fica até responder ou dispensar, e cada vendedor só vê a própria conversa', async () => {
  const { l, bruno, vera, chamar, como, venda } = await cena();
  const { id } = (await chamar(como.bruno, 'POST', '/vendas', venda())).j;
  await chamar(como.bruno, 'POST', '/chat', { texto: 'Pode parcelar?', venda_id: id });
  const pend = async (q: string) => (await chamar(q, 'GET', '/avisos')).j.pendentes;
  assert.deepEqual((await pend(como.ana)).map((p: any) => [p.vendedor, p.n, p.texto, p.venda_id]), [['Bruno', 1, 'Pode parcelar?', id]]);
  assert.deepEqual([await pend(como.bruno), await pend(como.vera)], [[], []]);
  // Ler não apaga o aviso; responder, sim.
  await chamar(como.ana, 'GET', `/chat/${bruno.id}`);
  assert.equal((await pend(como.ana)).length, 1);
  await chamar(como.ana, 'POST', '/chat', { vendedor_id: bruno.id, texto: 'Pode, em 2 vezes.' });
  assert.equal((await pend(como.ana)).length, 0);
  const [r] = await pend(como.bruno);
  assert.deepEqual([r.autor, r.texto], ['Ana', 'Pode, em 2 vezes.']);
  assert.equal((await chamar(como.bruno, 'POST', `/chat/${bruno.id}/visto`, { ate: r.ultima })).status, 200);
  assert.equal((await pend(como.bruno)).length, 0);
  // Pedir a conversa de outra pessoa devolve a própria; escrever nela também cai na própria.
  const dela = (await chamar(como.vera, 'GET', `/chat/${bruno.id}`)).j;
  assert.deepEqual([dela.vendedor_id, dela.mensagens.length], [vera.id, 0]);
  assert.notEqual((await chamar(como.vera, 'POST', '/chat', { texto: 'oi', venda_id: id })).status, 200);
  // O aviso em destaque é de quem está com o caixa aberto; sem caixa aberto, de todos deste lado.
  l.bd.exec('UPDATE caixas SET fechado_em = ? WHERE usuario_id <> ?', '2020-01-01 00:00:00', l.bd.valor(`SELECT id FROM usuarios WHERE nome = 'Ana'`));
  const gerente = usuario(l.bd, 'Gil', 'Gerente');
  const destaque = async () => { const { avisos } = await import('../server/servicos/chat.ts'); return avisos(new Contexto(l.bd, gerente)).destaque; };
  assert.equal(await destaque(), false);
  l.bd.exec('UPDATE caixas SET fechado_em = ? WHERE fechado_em IS NULL', '2020-01-01 00:00:00');
  assert.equal(await destaque(), true);
});

test('chat e envio funcionam com o PIN de quem vende no computador do caixa', async () => {
  const { l, bruno, chamar, como, venda } = await cena();
  const { passe } = (await chamar(como.ana, 'POST', '/vendedor', { codigo: 'bruno', senha: '2580' })).j;
  const cab = { 'x-vendedor': passe };
  const r = await chamar(como.ana, 'POST', '/vendas', venda(), cab);
  assert.equal(r.j.aguardando, true);
  assert.equal(l.bd.valor('SELECT vendedor_id FROM vendas WHERE id = ?', r.j.id), bruno.id);
  assert.equal((await chamar(como.ana, 'GET', '/avisos', undefined, cab)).j.lado, 'vendedor');
});

test('orçamento enviado ao caixa volta a valer se o vendedor desistir', () => {
  const l = loja();
  const p = l.prod({ preco: 10_000 }, 50_000, 50_000);
  const bruno = new Contexto(l.bd, usuario(l.bd, 'Bruno', 'Vendedor'));
  const o = l.bd.inserir('vendas', { status: 'orcamento', vendedor_id: bruno.usuario.id, usuario_id: bruno.usuario.id, subtotal: 10_000, total: 10_000, valido_ate: '2099-01-01', criado_em: '2026-01-01 00:00:00' });
  const id = enviarAoCaixa(bruno, { orcamento_id: o, itens: [{ produto_id: p, quantidade: 1_000 }] } as any);
  assert.equal(l.bd.valor('SELECT status FROM vendas WHERE id = ?', o), 'convertido');
  cancelar(bruno, id, 'mudou de ideia');
  assert.equal(l.bd.valor('SELECT status FROM vendas WHERE id = ?', o), 'orcamento');
});
