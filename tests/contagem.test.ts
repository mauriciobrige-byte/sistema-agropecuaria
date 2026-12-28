import assert from 'node:assert/strict';
import { test } from 'node:test';
import { criarApp } from '../server/app.ts';
import { Contexto, hoje } from '../server/nucleo.ts';
import { contagensDoDia, decidir, lancar } from '../server/servicos/conferencia.ts';
import * as estoque from '../server/servicos/estoque.ts';
import { pdfContagem } from '../server/servicos/pdf-contagem.ts';
import { loja, usuario } from './ajuda.ts';

function cena() {
  const l = loja();
  const [zeca, bia] = ['Zeca', 'Bia'].map((n) => new Contexto(l.bd, usuario(l.bd, n, 'Estoquista'))) as [Contexto, Contexto];
  const gil = new Contexto(l.bd, usuario(l.bd, 'Gil', 'Gerente'));
  const id = { certo: l.prod({ nome: 'Enxada' }, 10_000, 100_000), falta: l.prod({ nome: 'Corda' }, 20_000, 20_000), sobra: l.prod({ nome: 'Prego' }, 5_000, 10_000), grande: l.prod({ nome: 'Ração' }, 50_000, 1_000_000) };
  return { l, zeca, bia, gil, id };
}

test('contagem do dia: qualquer produto, diferença só para quem confere, e segunda contagem sem pista', () => {
  const { l, zeca, bia, gil, id } = cena();
  assert.deepEqual(lancar(zeca, id.certo, 10_000), { ok: true });
  lancar(zeca, id.falta, 18_000);
  lancar(zeca, id.sobra, 6_000);
  lancar(zeca, id.grande, 40_000); // R$ 1.000,00 a menos: pede outra pessoa
  assert.equal(l.p(id.falta).estoque, 20_000); // contar não muda o estoque

  // Quem conta vê o que anotou, sem saldo nem diferença.
  const dele = contagensDoDia(zeca, hoje());
  assert.deepEqual([dele.ve, dele.resumo, dele.itens.length], [false, null, 4]);
  assert.ok(dele.itens.every((i) => !('sistema' in i) && !('diferenca' in i) && !('situacao' in i) && !('valor' in i)));
  assert.equal(contagensDoDia(bia, hoje()).itens.length, 0);

  const d = contagensDoDia(gil, hoje());
  assert.deepEqual(d.itens.map((i) => [i.nome, i.contado, i.diferenca, i.situacao]), [['Corda', 18_000, -2_000, 'analise'], ['Prego', 6_000, 1_000, 'analise'], ['Ração', null, undefined, 'recontar'], ['Enxada', 10_000, 0, 'certo']]);
  assert.deepEqual(d.resumo, { contados: 4, certos: 1, recontar: 1, faltas: 1, sobras: 1, valor_falta: -400, valor_sobra: 100 });

  assert.throws(() => lancar(zeca, id.grande, 40_000), /outra pessoa/);
  assert.throws(() => lancar(bia, id.falta, 20_000), /espera a análise/);
  lancar(bia, id.grande, 41_000);
  // Vender depois não muda a diferença do dia; a decisão aparece.
  estoque.sair(l.dono, id.grande, 'venda', 1_000);
  decidir(gil, l.bd.valor('SELECT id FROM conferencias WHERE produto_id = ?', id.grande), { acao: 'acertar', causa: 'desvio' });
  const r = contagensDoDia(gil, hoje()).itens.find((i) => i.nome === 'Ração')!;
  assert.deepEqual([r.sistema, r.contado, r.diferenca, r.situacao, r.contou, r.vezes, !!r.causa], [50_000, 41_000, -9_000, 'acertado', 'Bia', 2, true]);
  assert.equal(contagensDoDia(gil, '2020-01-01').itens.length, 0);
});

test('PDF da contagem: permissão, valores só quando pedidos, e muitas páginas', async () => {
  const { l, zeca, gil, id } = cena();
  lancar(zeca, id.falta, 18_000);
  const { app } = await criarApp(l.bd);
  const pede = async (quem: string, url: string) => {
    const e = await app.inject({ method: 'POST', url: '/api/entrar', headers: { 'x-app': '1' }, payload: { codigo: quem, senha: 'senha-forte' } });
    return app.inject({ url: `/api${url}`, headers: { cookie: e.headers['set-cookie']!.toString().split(';')[0]! } });
  };
  assert.equal((await pede('zeca', '/contagens/pdf')).statusCode, 403);
  const ok = await pede('gil', `/contagens/pdf?dia=${hoje()}`);
  assert.equal(ok.statusCode, 200);
  assert.match(String(ok.headers['content-disposition']), /contagem-estoque-\d\d-\d\d-\d{4}\.pdf/);
  assert.ok(ok.rawPayload.subarray(0, 5).equals(Buffer.from('%PDF-')));
  assert.equal((await pede('gil', '/contagens/pdf?dia=ontem')).statusCode, 400);
  // Dia vazio e dia cheio.
  assert.ok((await pdfContagem(contagensDoDia(gil, '2020-01-01'), 'Loja', false)).length > 500);
  for (let i = 0; i < 90; i++) lancar(zeca, l.prod({ nome: `Produto com nome comprido para quebrar linha ${i} ≥ açúcar` }, 5_000, 10_000), 4_000);
  const paginas = (await pdfContagem(contagensDoDia(gil, hoje()), 'Agropecuária São João', true)).toString('latin1').match(/\/Type \/Page\b/g)!.length;
  assert.ok(paginas >= 4 && paginas <= 10, `${paginas} páginas`);
});
