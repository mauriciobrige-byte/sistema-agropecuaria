import assert from 'node:assert/strict';
import { test } from 'node:test';
import { montarBarras, linhaDoBoleto } from '../shared/boleto.ts';
import { ADIADO, aliquotas, classe, modoIbsCbs, separar, sugerirClasse } from '../shared/reforma.ts';
import { gravarConfig, lerConfig } from '../server/config.ts';
import { emNome, hoje } from '../server/nucleo.ts';
import { resumo } from '../server/servicos/caixa.ts';
import { reservado } from '../server/servicos/estoque.ts';
import { Fiscal, Focus, montarNota } from '../server/servicos/fiscal.ts';
import { mudancas } from '../server/servicos/mudancas.ts';
import * as vendas from '../server/servicos/vendas.ts';
import { criarApp } from '../server/app.ts';
import type { Banco } from '../server/banco.ts';
import { loja, segundoCaixa, usuario } from './ajuda.ts';
import { somaDiasIso } from './datas.ts';

async function api(bd: Banco, op: Parameters<typeof criarApp>[1] = {}) {
  const { app } = await criarApp(bd, op);
  const chamar = async (method: string, url: string, corpo?: unknown, cookie = ''): Promise<{ status: number; j: any; cookie: string }> => {
    const r = await app.inject({ method: method as 'GET', url: `/api${url}`, headers: { 'x-app': '1', cookie }, payload: corpo as any });
    return { status: r.statusCode, j: r.headers['content-type']?.toString().includes('json') ? r.json() : null, cookie: r.headers['set-cookie']?.toString().split(';')[0] ?? '' };
  };
  return { chamar, entrar: async (quem: string | number) => (await chamar('POST', '/entrar', { codigo: String(quem), senha: 'senha-forte' })).cookie };
}

const CHAVE = '3'.repeat(44);
/** Focus de mentira: `cancela` diz se a SEFAZ ainda aceita cancelar. */
function focus(l: ReturnType<typeof loja>) {
  gravarConfig(l.bd, 'fiscal', { ...lerConfig(l.bd).fiscal, provedor: 'focus', token: 'tok' });
  const s = { cancela: true, enviados: [] as any[], cancelados: 0 };
  const buscar = (async (url: string, o: RequestInit) => {
    if (o.method === 'DELETE') { if (!s.cancela) return Response.json({ status: 'erro_cancelamento', mensagem_sefaz: 'Prazo de cancelamento superior ao previsto' }); s.cancelados++; return Response.json({ status: 'cancelado' }); }
    if (o.method === 'POST') { s.enviados.push(JSON.parse(String(o.body))); return Response.json({ status: 'autorizado', numero: String(s.enviados.length), serie: '1', chave_nfe: `NFe${CHAVE}` }); }
    return Response.json({ codigo: 'nao_encontrado' }, { status: 404 });
  }) as unknown as typeof fetch;
  return { s, fiscal: new Fiscal(l.bd, (_n, a, t) => new Focus(a, t, buscar)) };
}
async function cena() {
  const l = loja();
  const f = focus(l);
  const a = await api(l.bd, { fiscal: f.fiscal } as any);
  const cookie = await a.entrar(101);
  gravarConfig(l.bd, 'vendas', { ...lerConfig(l.bd).vendas, aceite_caixa: false }); // aqui o assunto não é a fila do caixa
  const p = l.prod({ nome: 'Enxada', preco: 10_000 }, 50_000, 5000);
  const vender = async (forma = 'dinheiro', x: object = {}) => (await a.chamar('POST', '/vendas', { itens: [{ produto_id: p, quantidade: 1000 }], pagamentos: [{ forma, valor: 10_000 }], emitir: 'auto', ...x }, cookie)).j;
  const cx = () => resumo(l.dono, l.bd.valor('SELECT MAX(id) FROM caixas')).esperado;
  return { l, ...f, p, vender, cx, post: (u: string, c?: object) => a.chamar('POST', u, c ?? {}, cookie), get: (u: string) => a.chamar('GET', u, undefined, cookie) };
}

test('trocar pagamento: a gaveta acompanha, a nota é cancelada e sai outra com a forma certa', async () => {
  const { l, s, vender, cx, post, get } = await cena();
  const antes = cx().dinheiro;
  const v = await vender('dinheiro');
  assert.equal(v.nota.status, 'autorizada');
  const r = await post(`/vendas/${v.id}/pagamento`, { pagamentos: [{ forma: 'credito', valor: 6000, parcelas: 2 }, { forma: 'pix', valor: 4000 }], motivo: 'Passou no cartão' });
  assert.deepEqual([r.status, r.j.nota], [200, 'autorizada']);
  assert.deepEqual([cx().dinheiro, cx().credito, cx().pix], [antes, 6000, 4000]);
  assert.deepEqual(l.bd.todos('SELECT status FROM notas ORDER BY id').map((n) => n.status), ['cancelada', 'autorizada']);
  assert.deepEqual(s.enviados[1].formas_pagamento.map((p: any) => p.forma_pagamento), ['03', '20']);
  const dia = (await get('/fechamento-do-dia')).j;
  assert.match(dia.pagamentos[0].para, /crédito.*Pix/);
  assert.equal(dia.formas.reduce((t: number, f: any) => t + f.valor, 0), 10_000);
  assert.notEqual((await post(`/vendas/${v.id}/pagamento`, { pagamentos: [{ forma: 'pix', valor: 9000 }], motivo: 'errado' })).status, 200);
});
test('trocar pagamento: SEFAZ recusa cancelar, a troca vale e a nota fica marcada', async () => {
  const { l, s, vender, post, get } = await cena();
  const v = await vender('dinheiro');
  s.cancela = false;
  const r = await post(`/vendas/${v.id}/pagamento`, { pagamentos: [{ forma: 'pix', valor: 10_000 }], motivo: 'Era Pix' });
  assert.deepEqual([r.status, r.j.nota], [200, 'pendente']);
  assert.match(r.j.aviso, /Prazo/);
  assert.equal(l.bd.valor('SELECT forma FROM venda_pagamentos WHERE venda_id = ?', v.id), 'pix');
  assert.equal((await get('/notas?situacao=problema')).j[0].pendencia, 'pagamento');
});
test('trocar para boleto exige CPF, cria o boleto; voltar para Pix cancela a conta', async () => {
  const { l, vender, post, cx } = await cena();
  const v = await vender('pix');
  const boleto = [{ forma: 'boleto', valor: 10_000 }];
  assert.match((await post(`/vendas/${v.id}/pagamento`, { pagamentos: boleto, motivo: 'Vai de boleto' })).j.erro, /cliente/);
  const sem = l.cliente({ doc: null }), com = l.cliente();
  assert.match((await post(`/vendas/${v.id}/pagamento`, { pagamentos: boleto, cliente_id: sem, motivo: 'Vai de boleto' })).j.erro, /CPF/);
  assert.equal(l.bd.valor(`SELECT COUNT(*) FROM notas WHERE status = 'autorizada'`), 1); // recusou antes de mexer na nota
  assert.equal((await post(`/vendas/${v.id}/pagamento`, { pagamentos: boleto, cliente_id: com, motivo: 'Vai de boleto' })).status, 200);
  assert.deepEqual([cx().pix, l.bd.valor(`SELECT COUNT(*) FROM boletos b JOIN titulos t ON t.id = b.titulo_id WHERE t.venda_id = ?`, v.id)], [0, 1]);
  assert.equal((await post(`/vendas/${v.id}/pagamento`, { pagamentos: [{ forma: 'pix', valor: 10_000 }], motivo: 'Pagou na hora' })).status, 200);
  assert.equal(l.bd.valor(`SELECT COUNT(*) FROM titulos WHERE venda_id = ? AND status = 'aberto'`, v.id), 0);
});
test('cancelar venda com nota: cancela as duas; fora do prazo só com confirmação, e a nota fica marcada', async () => {
  const { l, s, vender, post, cx } = await cena();
  const antes = cx().dinheiro;
  const a = await vender();
  assert.equal((await post(`/vendas/${a.id}/cancelar`, { motivo: 'Cliente desistiu da compra' })).status, 200);
  assert.equal(s.cancelados, 1);
  const b = await vender();
  s.cancela = false;
  const r = await post(`/vendas/${b.id}/cancelar`, { motivo: 'Venda aceita por engano' });
  assert.deepEqual([r.status, r.j.codigo], [422, 'NOTA_RECUSADA']);
  assert.equal(l.bd.valor('SELECT status FROM vendas WHERE id = ?', b.id), 'concluida');
  assert.equal((await post(`/vendas/${b.id}/cancelar`, { motivo: 'Venda aceita por engano', mesmo_assim: true })).j.nota_pendente, true);
  assert.deepEqual({ ...l.bd.um('SELECT status, pendencia FROM notas WHERE venda_id = ?', b.id)! }, { status: 'autorizada', pendencia: 'cancelada' });
  assert.equal(cx().dinheiro, antes);
  l.conferir();
});
test('venda que não pode ser cancelada não perde a nota no caminho', async () => {
  const { l, s, vender, post } = await cena();
  const cli = l.cliente();
  const v = await vender('carteira', { cliente_id: cli });
  await post(`/clientes/${cli}/receber`, { valor: 3000, forma: 'pix' });
  assert.match((await post(`/vendas/${v.id}/cancelar`, { motivo: 'Cliente desistiu da compra' })).j.erro, /pagamento de parcela/);
  assert.equal(s.cancelados, 0);
});
test('só a nota: quem cancela venda também cancela a nota dela e emite outra', async () => {
  const { l, vender, post } = await cena();
  const v = await vender();
  assert.equal((await post(`/notas/${v.nota.id}/cancelar`, { justificativa: 'Dados errados na nota fiscal' })).status, 200);
  assert.equal(l.bd.valor('SELECT status FROM vendas WHERE id = ?', v.id), 'concluida');
  assert.equal((await post('/notas', { venda_id: v.id, modelo: '65' })).j.status, 'autorizada');
});

test('aceites saem na ordem do envio, e reenviar uma recusada vai para o fim', async () => {
  const l = loja();
  const { chamar, entrar } = await api(l.bd);
  const bruno = usuario(l.bd, 'Bruno', 'Vendedor');
  const p = l.prod({}, 50_000);
  const { Contexto } = await import('../server/nucleo.ts');
  const c = new Contexto(l.bd, bruno);
  const envia = (x = {}) => vendas.enviarAoCaixa(c, { itens: [{ produto_id: p, quantidade: 1000 }], ...x });
  const [a, b] = [envia(), envia()];
  l.bd.exec('UPDATE vendas SET enviada_em = ? WHERE id = ?', `${hoje()} 00:00:01`, a);
  l.bd.exec('UPDATE vendas SET enviada_em = ? WHERE id = ?', `${hoje()} 00:00:02`, b);
  const dono = await entrar(101);
  const ordem = async () => (await chamar('GET', '/aceites', undefined, dono)).j.map((v: any) => v.id);
  assert.deepEqual(await ordem(), [a, b]);
  assert.throws(() => envia({ pedido_id: a }), /liberar a edição/); // na fila, é do caixa
  assert.deepEqual(await ordem(), [a, b]);
  vendas.recusar(l.dono, a, 'Preço errado');
  envia({ pedido_id: a });
  assert.deepEqual(await ordem(), [b, a]);
  // Esquecida de ontem continua segurando o estoque; liberada, solta; reenviada, volta a segurar.
  l.bd.exec('UPDATE vendas SET enviada_em = ?, criado_em = ? WHERE id = ?', '2020-01-01 10:00:00', '2020-01-01 10:00:00', b);
  assert.equal(reservado(l.bd, p), 2000);
  vendas.recusar(l.dono, b, 'Ficou de ontem');
  assert.equal(reservado(l.bd, p), 1000);
  envia({ pedido_id: b });
  assert.equal(reservado(l.bd, p), 2000);
});

test('reforma: datas, alíquotas e classificação', () => {
  const f = { simples_ibscbs: 'das', enviar_ibscbs: false };
  assert.deepEqual(['1', '3', '4'].map((r) => modoIbsCbs(r, f, '2027-01-02')), [null, 'regular', null]);
  assert.equal(modoIbsCbs('1', f, '2027-03-01'), 'simples');
  assert.equal(modoIbsCbs('1', { ...f, enviar_ibscbs: true }, '2027-01-02'), 'simples');
  assert.equal(modoIbsCbs('1', { ...f, simples_ibscbs: 'regular' }, '2027-01-02'), 'regular');
  assert.deepEqual(aliquotas(2027), { cbs: 1040, uf: 5, mun: 5 });
  assert.equal(aliquotas(2028), null);
  assert.deepEqual([sugerirClasse('23099010', 'Ração bovina lactação'), sugerirClasse('23091000', 'Ração cães adultos'), sugerirClasse('30049099', 'Vermífugo gatos'), sugerirClasse('82013000', 'Enxada')], ['200038', '000001', '000001', '000001']);
});
test('reforma: o que o cliente paga nunca muda, em qualquer valor e imposto', () => {
  const al = aliquotas(2027)!;
  for (const cod of ['000001', '200038', '200003', ADIADO]) for (const [icms, red] of [[0, 0], [1700, 0], [1700, 6000], [2050, 3333]] as const) for (let pago = 0; pago < 40_000; pago += 37) {
    const x = separar(pago, icms, red, al, classe(cod)!);
    assert.equal(x.valor + x.cbs + x.uf + x.mun, pago);
    const cl = classe(cod)!;
    if (!cl.adiado) assert.ok(Math.abs(x.cbs - (x.base * 0.104 * (100 - cl.reducao)) / 100) <= 1.5, `${cod} ${pago}`);
  }
  assert.deepEqual(separar(11_050, 0, 0, al, classe('000001')!), { valor: 10_000, icms: 0, base: 10_000, cbs: 1040, uf: 5, mun: 5 });
});
test('reforma na nota: regime normal separa o imposto de dentro do preço e zera PIS e Cofins', () => {
  const l = loja();
  gravarConfig(l.bd, 'empresa', { ...lerConfig(l.bd).empresa, regime: '3' });
  l.bd.exec(`UPDATE perfis_fiscais SET pis_cst = '01', pis_aliquota = 165, cofins_cst = '01', cofins_aliquota = 760, icms_cst = '00', icms_aliquota = 1700`);
  const a = l.prod({ nome: 'Enxada', preco: 11_050 }, 9000), b = l.prod({ nome: 'Adubo', preco: 5000, ibscbs_classificacao: '200038' }, 9000);
  const cli = l.cliente({ produtor_adiado: 1 });
  const v = vendas.finalizar(l.dono, { itens: [{ produto_id: a, quantidade: 3000 }, { produto_id: b, quantidade: 2000 }], desconto: 777, frete: 1500, pagamentos: [{ forma: 'pix', valor: 33_150 + 10_000 - 777 + 1500 }] });
  const nota = (dia: string) => montarNota(l.bd, lerConfig(l.bd), { modelo: '65', finalidade: 'venda', venda_id: v, dia });
  const n = nota('2027-01-05');
  const soma = (k: string) => Math.round(n.items.reduce((s: number, i: any) => s + Number(i[k] ?? 0), 0) * 100);
  assert.equal(Math.round(n.ibs_cbs_is_valor_total * 100), 43_873);
  assert.equal(soma('valor_total_item'), 43_873);
  assert.equal(soma('valor_bruto') - soma('valor_desconto') + soma('valor_frete'), Math.round(n.valor_total * 100));
  assert.equal(Math.round(n.valor_total * 100) + soma('cbs_valor') + soma('ibs_uf_valor') + soma('ibs_mun_valor'), 43_873);
  assert.deepEqual([n.valor_pis, n.valor_cofins, n.items[0].pis_situacao_tributaria, n.items[0].pis_aliquota_porcentual], ['0.00', '0.00', '08', undefined]);
  assert.deepEqual([n.items[0].cbs_aliquota, n.items[1].cbs_percentual_reducao_aliquota, n.items[1].cbs_aliquota_efetiva, n.items[1].ibs_cbs_classificacao_tributaria], ['10.40', '60.00', '4.1600', '200038']);
  // Em 2026 o imposto é só informado e o total não muda.
  const v26 = nota('2026-12-27');
  assert.deepEqual([v26.valor_total, v26.ibs_cbs_is_valor_total, v26.items[0].cbs_aliquota, v26.items[0].pis_situacao_tributaria], ['438.73', '438.73', '0.90', '01']);
  assert.throws(() => nota('2028-01-05'), /CBS de 2028/);
  // Produtor rural não contribuinte: imposto do insumo fica adiado.
  l.bd.atualizar('vendas', v, { cliente_id: cli });
  const p = nota('2027-01-05').items[1];
  assert.deepEqual([p.ibs_cbs_classificacao_tributaria, p.cbs_valor, p.cbs_percentual_diferimento], [ADIADO, '0.00', '100.00']);
});
test('reforma na nota: Simples dentro do DAS não muda o preço e pede a alíquota do contador', () => {
  const l = loja();
  const p = l.prod({ preco: 10_000 }, 9000);
  const v = vendas.finalizar(l.dono, { itens: [{ produto_id: p, quantidade: 1000 }], pagamentos: [{ forma: 'pix', valor: 10_000 }] });
  const nota = (dia: string) => montarNota(l.bd, lerConfig(l.bd), { modelo: '65', finalidade: 'venda', venda_id: v, dia });
  assert.equal(nota('2027-02-28').items[0].ibs_cbs_situacao_tributaria, undefined);
  assert.throws(() => nota('2027-03-01'), /alíquota efetiva do Simples/);
  gravarConfig(l.bd, 'fiscal', { ...lerConfig(l.bd).fiscal, simples_efetiva: 600 });
  const n = nota('2027-03-01');
  assert.deepEqual([n.valor_total, n.ibs_cbs_is_valor_total, n.items[0].codigo_atividade_simples_nacional, n.items[0].cbs_aliquota_simples_nacional, n.items[0].cbs_valor_simples_nacional], ['100.00', undefined, '01', '0.9198', '0.92']);
});

test('chat direto: a pessoa escolhida recebe, e ninguém mais lê', async () => {
  const l = loja();
  const { chamar, entrar } = await api(l.bd);
  const b = usuario(l.bd, 'Bruno', 'Vendedor'), e = usuario(l.bd, 'Edu', 'Estoquista');
  usuario(l.bd, 'Vera', 'Vendedor');
  const [cb, ce, cv, cd] = [await entrar('bruno'), await entrar('edu'), await entrar('vera'), await entrar(101)];
  const lista = (await chamar('GET', '/chat', undefined, cb)).j;
  assert.ok(lista.caixa && lista.pessoas.some((x: any) => x.id === e.id) && !lista.pessoas.some((x: any) => x.id === b.id));
  await chamar('POST', `/chat/pessoa/${e.id}`, { texto: 'Tem ração no depósito?' }, cb);
  const av = (await chamar('GET', '/avisos', undefined, ce)).j;
  assert.deepEqual([av.diretas.length, av.diretas[0].autor, av.diretas[0].texto], [1, 'Bruno', 'Tem ração no depósito?']);
  for (const k of [cv, cd]) assert.doesNotMatch(JSON.stringify([(await chamar('GET', '/avisos', undefined, k)).j, (await chamar('GET', `/chat/pessoa/${b.id}`, undefined, k)).j, (await chamar('GET', '/chat', undefined, k)).j]), /depósito/);
  await chamar('POST', `/chat/pessoa/${b.id}`, { texto: 'Tem 12 sacos' }, ce);
  assert.equal((await chamar('GET', '/avisos', undefined, ce)).j.diretas.length, 0);
  assert.equal((await chamar('GET', `/chat/pessoa/${e.id}`, undefined, cb)).j.mensagens.length, 2);
});

test('caixa cadastra boleto de empresa, vê só os do dia e paga com a gaveta', async () => {
  const l = loja();
  const { chamar, entrar } = await api(l.bd);
  usuario(l.bd, 'Ana', 'Caixa');
  const ana = await entrar('ana');
  const cat = (n: string) => l.bd.valor('SELECT id FROM categorias_fin WHERE nome = ?', n);
  segundoCaixa(l.bd, 'Ana', 30_000);
  const cod = linhaDoBoleto(montarBarras('237', hoje(), 25_000, '1'.repeat(25)));
  const novo = (x: object) => chamar('POST', '/pagar/boletos', { empresa: 'Nutri Campo', categoria_id: cat('Compra de mercadorias'), valor: 25_000, vencimento: hoje(), ...x }, ana);
  const a = await novo({ codigo_barras: cod });
  assert.equal(a.status, 200);
  assert.match((await novo({ codigo_barras: cod })).j.erro, /já foi lançado/);
  await novo({ empresa: 'nutri  campo', valor: 9000, vencimento: somaDiasIso(5) });
  assert.equal(l.bd.valor('SELECT COUNT(*) FROM fornecedores'), 1);
  l.bd.inserir('titulos', { tipo: 'pagar', descricao: 'Retirada', categoria_id: cat('Retirada do dono'), valor: 99_900, vencimento: hoje(), emissao: hoje(), criado_em: `${hoje()} 08:00:00` });
  const lista = (await chamar('GET', '/pagar/boletos', undefined, ana)).j;
  assert.deepEqual(lista.map((x: any) => [x.empresa, x.saldo]), [['Nutri Campo', 25_000]]);
  assert.equal((await chamar('GET', '/pagar/boletos?ver=proximos', undefined, ana)).j.length, 1);
  assert.equal((await chamar('GET', '/painel', undefined, ana)).j.boletos_hoje, 1);
  assert.equal((await chamar('GET', '/titulos', undefined, ana)).status, 403);
  assert.equal((await chamar('POST', `/pagar/boletos/${a.j.id}/pagar`, { forma: 'dinheiro', do_caixa: true, juros: 100 }, ana)).status, 200);
  assert.equal(l.bd.valor(`SELECT SUM(valor) FROM caixa_movimentos WHERE tipo = 'pagamento'`), -25_100);
  assert.notEqual((await chamar('POST', `/pagar/boletos/${a.j.id}/pagar`, { forma: 'pix' }, ana)).status, 200);
});

test('tela inicial: mostra preço, nome e descrição, nunca custo, e agrupa mudanças em massa', () => {
  const l = loja();
  emNome.run(l.dono, () => {
  const p = l.prod({ nome: 'Sal mineral', preco: 1000 });
  l.bd.atualizar('produtos', p, { preco: 1200 });
  l.bd.atualizar('produtos', p, { custo4: 77_7777 });
  l.bd.atualizar('produtos', p, { indicacao: 'Para gado de leite' });
  l.bd.atualizar('produtos', p, { nome: 'Sal mineral 25 kg' });
  const t = mudancas(l.bd).map((m) => m.texto).join('|');
  assert.match(t, /mudou o nome.*Sal mineral.*descrição: Para gado.*de R\$\s?10,00 para R\$\s?12,00/);
  assert.doesNotMatch(t, /77/);
  for (let i = 0; i < 20; i++) l.prod({ nome: `P${i}` });
  assert.ok(mudancas(l.bd).some((m) => /produtos novos/.test(m.texto)));
  });
});
