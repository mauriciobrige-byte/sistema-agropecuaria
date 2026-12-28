import assert from 'node:assert/strict';
import { test } from 'node:test';
import { criarApp } from '../server/app.ts';
import { loja, usuario } from './ajuda.ts';

/** A loja funcionando de verdade: cada passo é um clique, pela mesma porta que as telas usam. */
async function cenario() {
  const l = loja();
  const { app } = await criarApp(l.bd);
  const pede = async (cookie: string, metodo: string, url: string, corpo?: unknown) => {
    const r = await app.inject({ method: metodo as 'GET', url: `/api${url}`, headers: { 'x-app': '1', cookie }, payload: corpo as any });
    return { status: r.statusCode, j: r.headers['content-type']?.toString().includes('json') ? r.json() : null, cookie: r.headers['set-cookie']?.toString().split(';')[0] ?? '' };
  };
  const entrar = async (codigo: string | number) => { const { cookie } = await pede('', 'POST', '/entrar', { codigo: String(codigo), senha: 'senha-forte' }); return (m: string, u: string, c?: unknown) => pede(cookie, m, u, c); };
  const dono = await entrar(l.dono.usuario.codigo), ana = await entrar(usuario(l.bd, 'Ana', 'Caixa').codigo);
  const bruno = await entrar(usuario(l.bd, 'Bruno', 'Vendedor').codigo), vera = await entrar(usuario(l.bd, 'Vera', 'Vendedor').codigo);
  /** O número que cada tela mostra: lista de produtos, ficha, tela de venda e busca. Têm que ser iguais. */
  const mostra = async (id: number) => {
    const nome = l.p(id).nome;
    const lista = (await dono('GET', `/produtos?q=${encodeURIComponent(nome)}`)).j.itens.find((x: any) => x.id === id);
    const ficha = (await dono('GET', `/produtos/${id}`)).j, venda = (await vera('GET', `/produtos/busca?q=${encodeURIComponent(nome)}`)).j.itens.find((x: any) => x.id === id);
    const busca = (await dono('GET', `/busca?q=${encodeURIComponent(nome)}`)).j.produtos.find((x: any) => x.id === id);
    const n = [lista.estoque - lista.reservado, ficha.estoque - ficha.reservado, venda.disponivel, busca.estoque];
    assert.equal(new Set(n).size, 1, `telas diferentes: ${n}`);
    l.conferir();
    return n[0] / 1000;
  };
  const vende = async (quem: typeof bruno, produto_id: number, n: number, x = {}) => quem('POST', '/vendas', { itens: [{ produto_id, quantidade: n * 1000 }], ...x });
  const recebe = (id: number, produto_id: number, n: number, valor: number) => ana('POST', '/vendas', { pedido_id: id, itens: [{ produto_id, quantidade: n * 1000 }], pagamentos: [{ forma: 'pix', valor }] });
  return { l, dono, ana, bruno, vera, mostra, vende, recebe };
}

test('vendeu diminui, caixa não recebeu volta, recebeu baixa uma vez só, cancelou volta', async () => {
  const s = await cenario();
  const id = s.l.prod({ nome: 'Enxada', preco: 1000 }, 10_000, 500);
  assert.equal(await s.mostra(id), 10);
  const v = (await s.vende(s.bruno, id, 3)).j.id;
  assert.equal(await s.mostra(id), 7); // vendeu: diminuiu
  assert.equal((await s.ana('POST', `/vendas/${v}/cancelar`, { motivo: 'Cliente desistiu' })).status, 200);
  assert.equal(await s.mostra(id), 10); // não recebeu: voltou
  assert.notEqual((await s.ana('POST', `/vendas/${v}/cancelar`, { motivo: 'Clicou de novo' })).status, 200);
  assert.equal(await s.mostra(id), 10); // clicar de novo não devolve em dobro
  const w = (await s.vende(s.bruno, id, 4)).j.id;
  assert.equal(await s.mostra(id), 6);
  assert.equal((await s.recebe(w, id, 4, 4000)).status, 200);
  assert.equal(await s.mostra(id), 6); // recebeu: não diminui outra vez
  assert.equal(s.l.p(id).estoque, 6_000);
  assert.equal((await s.dono('POST', `/vendas/${w}/cancelar`, { motivo: 'Venda errada' })).status, 200);
  assert.equal(await s.mostra(id), 10); // cancelada depois de recebida: voltou
  // O caminho das vendas aparece na movimentação do produto.
  const m = (await s.dono('GET', `/produtos/${id}/movimentacao?de=2020-01-01&ate=2099-12-31`)).j;
  assert.deepEqual(m.fila.map((x: any) => [x.id, x.quantidade, x.situacao]), [[v, 3_000, 'voltou']]);
});

test('liberar a edição devolve, e mandar de novo com outra quantidade diminui só o novo', async () => {
  const s = await cenario();
  const id = s.l.prod({ nome: 'Foice', preco: 1000 }, 10_000, 500);
  const v = (await s.vende(s.bruno, id, 6)).j.id;
  assert.equal(await s.mostra(id), 4);
  // O colega não vende o que já saiu para outra venda.
  assert.notEqual((await s.vende(s.vera, id, 5)).status, 200);
  assert.equal((await s.vende(s.vera, id, 1)).status, 200);
  assert.equal(await s.mostra(id), 3);
  await s.ana('POST', `/vendas/${v}/recusar`, { motivo: 'Quantidade errada' });
  assert.equal(await s.mostra(id), 9);
  assert.equal((await s.vende(s.bruno, id, 2, { pedido_id: v })).status, 200);
  assert.equal(await s.mostra(id), 7);
  assert.equal((await s.recebe(v, id, 2, 2000)).status, 200);
  assert.equal(await s.mostra(id), 7);
});

test('a mercadoria continua fora do estoque no dia seguinte, até o caixa receber ou não', async () => {
  const s = await cenario();
  const id = s.l.prod({ nome: 'Pá', preco: 1000 }, 5_000, 500);
  const v = (await s.vende(s.bruno, id, 4)).j.id;
  s.l.bd.exec('UPDATE vendas SET enviada_em = ? WHERE id = ?', '2020-01-01 18:00:00', v);
  assert.equal(await s.mostra(id), 1);
  assert.notEqual((await s.vende(s.vera, id, 2)).status, 200);
  await s.ana('POST', `/vendas/${v}/cancelar`, { motivo: 'Não voltou para buscar' });
  assert.equal(await s.mostra(id), 5);
});

test('lote, embalagem, quilo quebrado, devolução e estoque baixo seguem a mesma conta', async () => {
  const s = await cenario();
  const vac = s.l.prod({ nome: 'Vacina', preco: 1000, controla_lote: 1 }, 10_000, 500, 'L1', '2099-01-01');
  const a = (await s.vende(s.bruno, vac, 4)).j.id;
  assert.equal(await s.mostra(vac), 6);
  assert.equal((await s.recebe(a, vac, 4, 4000)).status, 200);
  const item = s.l.bd.valor('SELECT id FROM venda_itens WHERE venda_id = ?', a);
  const dv = await s.dono('POST', `/vendas/${a}/devolver`, { itens: [{ item_id: item, quantidade: 1_000, volta_estoque: true }], destino: 'dinheiro', motivo: 'Cliente trouxe de volta' });
  assert.equal(dv.status, 200, JSON.stringify(dv.j));
  assert.equal(await s.mostra(vac), 7);
  // Milho: 50 kg em saco e 0,8 kg solto saem do mesmo saldo.
  const mil = s.l.prod({ nome: 'Milho', unidade: 'KG', preco: 200, fracionado: 1, estoque_min: 60_000, embalagens: [{ nome: 'Saco 50 kg', unidade: 'SC', fator: 50_000, preco: 9000 }] }, 100_000, 100);
  const emb = s.l.bd.valor('SELECT id FROM produto_embalagens WHERE produto_id = ?', mil);
  const b = (await s.bruno('POST', '/vendas', { itens: [{ produto_id: mil, embalagem_id: emb, quantidade: 1000 }, { produto_id: mil, quantidade: 800 }] })).j.id;
  assert.equal(await s.mostra(mil), 49.2);
  const baixo = (await s.dono('GET', '/estoque/baixo')).j.find((x: any) => x.id === mil);
  assert.equal(baixo?.estoque, 49_200); // já avisa que ficou baixo
  assert.ok((await s.dono('GET', '/produtos?filtro=baixo')).j.itens.some((x: any) => x.id === mil));
  await s.ana('POST', `/vendas/${b}/cancelar`, { motivo: 'Cliente desistiu' });
  assert.equal(await s.mostra(mil), 100);
  assert.ok(!(await s.dono('GET', '/estoque/baixo')).j.some((x: any) => x.id === mil));
});

test('granel vendido além do que está solto segura também o saco que vai ser aberto', async () => {
  const s = await cenario();
  const saco = s.l.prod({ nome: 'Quirera saco', unidade: 'SC', preco: 9000 }, 1_000, 500);
  const solto = s.l.prod({ nome: 'Quirera solta', unidade: 'KG', preco: 200, fracionado: 1, granel_origem_id: saco, granel_fator: 50_000 }, 10_000, 100);
  const v = (await s.vende(s.bruno, solto, 30)).j.id;
  const r = await s.vende(s.vera, saco, 1);
  assert.notEqual(r.status, 200); assert.match(r.j.erro, new RegExp(`venda ${v}`));
  await s.ana('POST', `/vendas/${v}/cancelar`, { motivo: 'Cliente desistiu' });
  assert.equal((await s.vende(s.vera, saco, 1)).status, 200);
});
