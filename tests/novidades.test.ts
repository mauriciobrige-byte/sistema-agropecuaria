import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { barrasItf, formataLinha, lerBoleto, linhaDoBoleto, montarBarras } from '../shared/boleto.ts';
import { chaveValida, lerChave } from '../shared/documentos.ts';
import { criarApp } from '../server/app.ts';
import { Banco } from '../server/banco.ts';
import { gravarConfig, lerConfig } from '../server/config.ts';
import { Contexto, hoje } from '../server/nucleo.ts';
import { Asaas, asaasParado, conferirAmbiente, Boletos, estadoAsaas, semConfirmar } from '../server/servicos/boletos.ts';
import * as compras from '../server/servicos/compras.ts';
import * as estoque from '../server/servicos/estoque.ts';
import { receber, situacao } from '../server/servicos/fiado.ts';
import { Fiscal, montarNota } from '../server/servicos/fiscal.ts';
import { comissoes, comissoesDe, compararVendas, livroCaixa, painel } from '../server/servicos/relatorios.ts';
import * as vendas from '../server/servicos/vendas.ts';
import { somaDiasIso } from './datas.ts';
import { loja, segundoCaixa, usuario } from './ajuda.ts';

const CPF = '52998224725';
const dvChave = (c43: string) => [...'0123456789'].map((d) => c43 + d).find(chaveValida)!;
const CHAVE_FORN = dvChave('5126121144477700016155001000001234100001234');

test('boleto: confere os dígitos, valor e vencimento, inclusive depois da virada do fator', () => {
  // Exemplo do manual do Itaú: R$ 123,45, fator 1667.
  const linha = '34191.10121 34567.880058 71234.570001 6 16670000012345';
  const b = lerBoleto(linha, '2002-04-10');
  assert.ok(!('erro' in b));
  assert.deepEqual([b.valor, b.vencimento, b.barras], [12_345, '2002-05-01', '34196166700000123451101234567880057123457000']);
  assert.equal(formataLinha(b.linha), linha);
  assert.equal((lerBoleto(b.barras, '2026-12-01') as any).vencimento, '2026-12-21'); // o mesmo fator, hoje, é outra data
  assert.match((lerBoleto(linha.replace('12345', '12346'), hoje()) as any).erro, /não confere/);
  assert.match((lerBoleto('123', hoje()) as any).erro, /44, 47 ou 48/);
  for (const v of ['2025-02-22', '2027-01-15', '2031-08-30']) {
    const x = lerBoleto(linhaDoBoleto(montarBarras('001', v, 987_654, '1234567890123456789012345')), v) as any;
    assert.deepEqual([x.valor, x.vencimento], [987_654, v]);
  }
  // Conta de consumo (começa com 8): 48 dígitos na linha.
  const corpo = `826${String(15_050).padStart(11, '0')}${'0123'}${'1'.repeat(25)}`;
  const barras = [...'0123456789'].map((d) => corpo.slice(0, 3) + d + corpo.slice(3)).find((x) => !('erro' in lerBoleto(x, hoje())))!;
  const conta = lerBoleto(barras, hoje()) as any;
  assert.deepEqual([conta.tipo, conta.valor, conta.linha.length], ['convenio', 15_050, 48]);
  assert.equal((lerBoleto(conta.linha, hoje()) as any).barras, barras);
  const barrinhas = barrasItf(b.barras);
  assert.equal(barrinhas.length, 2 + 44 / 2 * 5 + 2);
});
test('chave de acesso: dígito e dados do DANFE', () => {
  assert.equal(chaveValida(CHAVE_FORN), true);
  assert.equal(chaveValida(CHAVE_FORN.slice(0, 43) + ((Number(CHAVE_FORN[43]) + 1) % 10)), false);
  assert.deepEqual(lerChave(CHAVE_FORN), { chave: CHAVE_FORN, mes: '2026-12', cnpj: '11444777000161', modelo: '55', serie: '1', numero: '1234' });
});

/** Asaas de mentira, com o mínimo que o sistema usa. */
function asaasFalso() {
  const s = { clientes: [] as any[], cobrancas: [] as any[], chamadas: [] as string[], cair: null as null | 'antes' | 'depois', status: 200, conta: 'AGRORACA LTDA' };
  const buscar = (async (url: string, o: any) => {
    const u = new URL(url);
    s.chamadas.push(`${o.method} ${u.pathname}`);
    if (s.cair === 'antes') throw new Error('rede');
    if (s.status !== 200) return new Response('{}', { status: s.status });
    assert.equal(o.headers.access_token, 'chave');
    const json = (j: unknown, status = 200) => new Response(JSON.stringify(j), { status });
    const corpo = o.body ? JSON.parse(o.body) : null;
    const p = u.pathname.replace('/v3', '');
    if (p === '/customers' && o.method === 'GET') return json({ data: s.clientes.filter((c) => c.cpfCnpj === u.searchParams.get('cpfCnpj')) });
    if (p === '/customers') { const c = { id: `cus_${s.clientes.length}`, ...corpo }; s.clientes.push(c); return json(c); }
    if (p === '/myAccount/commercialInfo') return s.conta ? json({ companyName: s.conta }) : json({}, 404);
    if (p === '/payments' && u.searchParams.get('status')) {
      const de = u.searchParams.get('paymentDate[ge]'), l = s.cobrancas.filter((c) => !c.deleted && c.status === u.searchParams.get('status') && (!de || c.paymentDate >= de)), i = Number(u.searchParams.get('offset'));
      return json({ data: l.slice(i, i + Number(u.searchParams.get('limit'))) });
    }
    if (p === '/payments' && o.method === 'GET') return json({ data: s.cobrancas.filter((c) => c.externalReference === u.searchParams.get('externalReference')) });
    if (p === '/payments') {
      if (corpo.value < 5) return json({ errors: [{ code: 'invalid_value', description: 'O valor mínimo é R$ 5,00.' }] }, 400);
      const c = { id: `pay_${s.cobrancas.length}`, status: 'PENDING', bankSlipUrl: 'https://asaas.test/b.pdf', ...corpo };
      s.cobrancas.push(c);
      if (s.cair === 'depois') throw new Error('caiu depois de gravar');
      return json(c);
    }
    const [, , id, sub] = p.split('/');
    const c = s.cobrancas.find((x) => x.id === id);
    if (!c) return json({}, 404);
    if (sub === 'identificationField') return json({ identificationField: '00190000090312855700000000000000100000000001000', nossoNumero: '77' });
    if (o.method === 'DELETE') { c.deleted = true; return json({ deleted: true }); }
    return json(c);
  }) as typeof fetch;
  return { s, buscar };
}
function comBoletos() {
  const l = loja();
  gravarConfig(l.bd, 'boletos', { provedor: 'asaas', ambiente: 'homologacao', token: 'chave', avisar_cliente: false });
  const f = asaasFalso();
  const bol = new Boletos(l.bd, (_n, amb) => new Asaas(amb, 'chave', false, f.buscar));
  const cli = l.cliente({ doc: CPF, limite: 1_000_000 });
  const p = l.prod({ preco: 10_000 }, 100_000, 50_000);
  const vender = (venc = somaDiasIso(30), n = 1) => {
    const v = vendas.finalizar(l.dono, { cliente_id: cli, itens: [{ produto_id: p, quantidade: 1000 * n }], pagamentos: [{ forma: 'carteira', valor: 10_000 * n, vencimentos: [{ data: venc, valor: 10_000 * n }] }] });
    return l.bd.valor('SELECT id FROM titulos WHERE venda_id = ?', v);
  };
  /** Toda venda a prazo já nasce com boleto. */
  const doTitulo = (tit: number) => [l.bd.valor(`SELECT MAX(id) FROM boletos WHERE titulo_id = ?`, tit)] as [number];
  const b = (id: number) => l.bd.um('SELECT * FROM boletos WHERE id = ?', id)!;
  const t = (id: number) => l.bd.um('SELECT * FROM titulos WHERE id = ?', id)!;
  return { l, ...f, bol, cli, vender, doTitulo, b, t };
}

test('boleto no Asaas: registra, confere o pagamento e baixa a conta com juros', async () => {
  const { l, s, bol, cli, vender, doTitulo, b, t } = comBoletos();
  const tit = vender();
  const [id] = doTitulo(tit);
  assert.throws(() => bol.criar(l.dono, [tit]), /já tem boleto/);
  await bol.processar(id);
  assert.deepEqual([b(id).status, b(id).externo, b(id).nosso_numero, b(id).url_pdf], ['registrado', 'pay_0', '77', 'https://asaas.test/b.pdf']);
  assert.equal(b(id).linha.length, 47);
  assert.deepEqual([s.cobrancas[0].value, s.cobrancas[0].billingType, s.cobrancas[0].fine.value, s.cobrancas[0].interest.value], [100, 'BOLETO', 2, 1]);
  assert.equal(s.clientes[0].notificationDisabled, true);
  await bol.rotina();
  assert.equal(b(id).status, 'registrado');
  Object.assign(s.cobrancas[0], { status: 'RECEIVED', value: 103.5, originalValue: 100, paymentDate: hoje() });
  await bol.processar(id);
  assert.deepEqual([b(id).status, b(id).valor_pago, t(tit).status], ['pago', 10_350, 'pago']);
  const baixa = l.bd.um('SELECT * FROM baixas WHERE titulo_id = ?', tit)!;
  assert.deepEqual([baixa.principal, baixa.juros, baixa.forma, baixa.caixa_id], [10_000, 350, 'boleto', null]);
  await bol.processar(id);
  assert.equal(l.bd.valor('SELECT COUNT(*) FROM baixas WHERE titulo_id = ?', tit), 1);
  assert.equal(situacao(l.bd, cli).devendo, 0);
  assert.equal(livroCaixa(l.dono, hoje(), hoje()).entrou, 10_350);
  const outro = vender();
  const [id2] = doTitulo(outro);
  await bol.processar(id2);
  assert.equal(s.clientes.length, 1); // o cadastro do cliente no Asaas é reaproveitado
});
test('boleto: internet cai antes ou depois do registro e não sai cobrança dobrada', async () => {
  const { s, bol, vender, doTitulo, b } = comBoletos();
  const [id] = doTitulo(vender());
  s.cair = 'antes';
  await bol.processar(id);
  assert.deepEqual([b(id).status, s.cobrancas.length], ['pendente', 0]);
  s.cair = 'depois';
  await bol.processar(id);
  assert.deepEqual([b(id).status, s.cobrancas.length], ['pendente', 1]);
  s.cair = null;
  await bol.rotina();
  assert.deepEqual([b(id).status, s.cobrancas.length], ['registrado', 1]);
});
test('boleto: conta paga no balcão cancela o boleto; pago nos dois lados vira crédito', async () => {
  const { l, s, bol, cli, vender, doTitulo, b } = comBoletos();
  const a = vender();
  const [ia] = doTitulo(a);
  await bol.processar(ia);
  receber(l.dono, { cliente_id: cli, valor: 10_000, forma: 'dinheiro' });
  await bol.rotina();
  assert.deepEqual([b(ia).status, s.cobrancas[0].deleted], ['cancelado', true]);
  const c = vender();
  const [ic] = doTitulo(c);
  await bol.processar(ic);
  receber(l.dono, { cliente_id: cli, valor: 10_000, forma: 'pix' });
  Object.assign(s.cobrancas[1], { status: 'RECEIVED', paymentDate: hoje() });
  await bol.rotina();
  assert.deepEqual([b(ic).status, b(ic).excedente, s.cobrancas[1].deleted], ['pago', 10_000, undefined]);
  assert.equal(situacao(l.bd, cli).credito, 10_000);
  // Pagamento parcial no balcão: o boleto com o valor antigo também cai.
  const d = vender();
  const [id] = doTitulo(d);
  await bol.processar(id);
  receber(l.dono, { cliente_id: cli, valor: 4_000, forma: 'pix' });
  await bol.rotina();
  assert.equal(b(id).status, 'cancelado');
  const [novo] = doTitulo(d); // e sai outro sozinho, só com o que falta
  assert.notEqual(novo, id);
  assert.equal(b(novo).valor, 6_000);
});
test('boleto: recusa explica o motivo, conta vencida pede nova data e cliente sem CPF é barrado', async () => {
  const { l, s, bol, vender, doTitulo, b, t } = comBoletos();
  const tit = vender();
  s.status = 401;
  const [id] = doTitulo(tit);
  await bol.processar(id);
  assert.equal(b(id).status, 'recusado');
  assert.match(b(id).mensagem, /chave de API/);
  s.status = 200;
  await bol.processar(id);
  assert.equal(b(id).status, 'registrado');
  l.bd.exec('UPDATE titulos SET vencimento = ? WHERE id = ?', somaDiasIso(-30), tit);
  await bol.cancelar(l.dono, id);
  assert.throws(() => bol.criar(l.dono, [tit]), /já venceu/);
  const [n] = bol.criar(l.dono, [tit], somaDiasIso(5)) as [number];
  assert.deepEqual([b(n).principal, b(n).valor, b(n).vencimento], [10_000, 10_300, somaDiasIso(5)]);
  await bol.processar(n);
  Object.assign(s.cobrancas.at(-1), { status: 'RECEIVED', paymentDate: hoje() });
  await bol.processar(n);
  assert.equal(t(tit).status, 'pago');
  l.bd.exec('UPDATE clientes SET doc = NULL');
  assert.throws(() => vender(), /CPF ou CNPJ/);
});
test('boleto de teste: forma válida, impossível de pagar, e pagamento simulado', async () => {
  const l = loja();
  const cli = l.cliente({ doc: CPF });
  const p = l.prod({}, 5000, 5000);
  const v = vendas.finalizar(l.dono, { cliente_id: cli, itens: [{ produto_id: p, quantidade: 3000 }], pagamentos: [{ forma: 'carteira', valor: 3000 }] });
  const bol = new Boletos(l.bd);
  const id = l.bd.valor('SELECT b.id FROM boletos b JOIN titulos t ON t.id = b.titulo_id WHERE t.venda_id = ?', v) as number;
  const b = await bol.processar(id);
  const lido = lerBoleto(b.linha, hoje()) as any;
  assert.deepEqual([lido.barras.slice(0, 3), lido.valor, lido.vencimento], ['000', 3000, b.vencimento]);
  bol.simularPagamento(l.dono, id);
  assert.equal(situacao(l.bd, cli).devendo, 0);
});

test('nota de despesa: vira conta a pagar, não mexe no estoque e o boleto não entra duas vezes', () => {
  const l = loja();
  const cat = l.bd.valor(`SELECT id FROM categorias_fin WHERE nome = 'Frete e combustível'`);
  const linha = linhaDoBoleto(montarBarras('237', somaDiasIso(20), 25_000, '1'.repeat(25)));
  const d = { fornecedor: { nome: 'Transportadora' }, categoria_id: cat, descricao: 'Frete da ração', valor: 25_000, parcelas: [{ vencimento: somaDiasIso(20), valor: 25_000, codigo_barras: formataLinha(linha) }] };
  const { id } = compras.lancarDespesa(l.dono, d);
  assert.deepEqual({ ...l.bd.um('SELECT valor, status, categoria_id, codigo_barras, descricao FROM titulos WHERE compra_id = ?', id)! }, { valor: 25_000, status: 'aberto', categoria_id: cat, codigo_barras: linha, descricao: 'Frete da ração' });
  assert.equal(l.bd.valor('SELECT COUNT(*) FROM movimentos'), 0);
  assert.throws(() => compras.lancarDespesa(l.dono, d), /já foi lançado/);
  assert.throws(() => compras.lancarDespesa(l.dono, { ...d, valor: 100, parcelas: [{ vencimento: hoje(), valor: 90 }] }), /soma das parcelas/);
  assert.throws(() => compras.lancarDespesa(l.dono, { ...d, chave: '1'.repeat(44), parcelas: [{ vencimento: hoje(), valor: 25_000 }] }), /chave de acesso/);
  compras.cancelar(l.dono, id, 'lançada errada');
  compras.lancarDespesa(l.dono, { ...d, chave: CHAVE_FORN });
});

test('nota sem venda: devolve ao fornecedor com CFOP, referência, lote e volta do estoque ao cancelar', async () => {
  const l = loja();
  const p = l.prod({ nome: 'Vacina', controla_lote: 1 }, 10_000, 50_000, 'L1', somaDiasIso(100));
  const forn = l.bd.inserir('fornecedores', { nome: 'Distribuidora', busca: 'distribuidora', doc: '11444777000161', ie: '999', criado_em: hoje() });
  const f = new Fiscal(l.bd);
  const d = { operacao: 'devolucao_compra' as const, fornecedor_id: forn, chave_ref: CHAVE_FORN, baixar_estoque: true, itens: [{ produto_id: p, quantidade: 3000, total: 1000 }] };
  assert.throws(() => f.criarAvulsa(l.dono, d), /endereço completo do fornecedor/);
  assert.equal(l.p(p).estoque, 10_000); // falhou antes de sair do estoque
  l.bd.atualizar('fornecedores', forn, { logradouro: 'Rua B', numero: '10', bairro: 'Centro', municipio: 'Goiania', uf: 'GO', cep: '74000000' });
  assert.throws(() => f.criarAvulsa(l.dono, { ...d, chave_ref: null }), /chave da nota de compra/);
  const id = f.criarAvulsa(l.dono, d);
  assert.equal(l.p(p).estoque, 7_000);
  const n = l.bd.um('SELECT * FROM notas WHERE id = ?', id)!;
  const c = montarNota(l.bd, lerConfig(l.bd), n);
  assert.deepEqual([c.items[0].cfop, c.finalidade_emissao, c.local_destino, c.notas_referenciadas[0].chave_nfe, c.formas_pagamento[0].forma_pagamento, c.valor_total, c.inscricao_estadual_destinatario], ['6202', 4, 2, CHAVE_FORN, '90', '10.00', '999']);
  assert.match(c.items[0].informacoes_adicionais_item, /Lote L1/);
  assert.ok(Math.abs(Number(c.items[0].valor_unitario_comercial) * 3 - 10) < 1e-6);
  assert.equal((await f.enviar(id)).status, 'autorizada');
  await f.cancelar(l.dono, id, 'fornecedor vai trocar aqui');
  assert.equal(l.p(p).estoque, 10_000);
  const outra = f.criarAvulsa(l.dono, d);
  await f.descartar(l.dono, outra);
  assert.equal(l.p(p).estoque, 10_000);
  l.conferir();
});

test('venda por PIN: conta para quem vendeu, com as permissões dela, na gaveta do computador', async () => {
  const l = loja();
  const p = l.prod({ preco: 10_000 }, 50_000, 50_000);
  const ana = usuario(l.bd, 'Ana', 'Vendedor', { comissao: 300 });
  const cxa = usuario(l.bd, 'Caixa', 'Caixa', { pin: null });
  // Loja que preferiu desligar o aceite do caixa: a venda entra direto. O aceite tem os testes dele em aceite.test.ts.
  const cfg = lerConfig(l.bd);
  gravarConfig(l.bd, 'vendas', { ...cfg.vendas, aceite_caixa: false });
  const { app } = await criarApp(l.bd);
  const chamar = async (metodo: string, url: string, corpo?: unknown, cab: Record<string, string> = {}) => {
    const r = await app.inject({ method: metodo as 'POST', url: `/api${url}`, headers: { 'x-app': '1', ...cab }, payload: corpo as any });
    return { status: r.statusCode, j: r.json(), cookie: r.headers['set-cookie']?.toString().split(';')[0] ?? '' };
  };
  const cookie = (await chamar('POST', '/entrar', { codigo: 'caixa', senha: 'senha-forte' })).cookie;
  segundoCaixa(l.bd, 'Caixa');
  const venda = { itens: [{ produto_id: p, quantidade: 1000 }], pagamentos: [{ forma: 'pix', valor: 10_000 }] };
  assert.equal((await chamar('POST', '/vendedor', { codigo: 'ana', senha: '9999' }, { cookie })).status, 401);
  const passe = (await chamar('POST', '/vendedor', { codigo: 'ana', senha: '2580' }, { cookie })).j.passe;
  const r = await chamar('POST', '/vendas', venda, { cookie, 'x-vendedor': passe });
  const v = l.bd.um('SELECT v.*, x.usuario_id AS gaveta FROM vendas v JOIN caixas x ON x.id = v.caixa_id WHERE v.id = ?', r.j.id)!;
  assert.deepEqual([v.vendedor_id, v.usuario_id, v.gaveta, v.comissao_pct], [ana.id, ana.id, cxa.id, 300]);
  // Usa a gaveta de quem está logado, mas não vê quanto tem nela.
  assert.equal((await chamar('GET', '/caixa', undefined, { cookie, 'x-vendedor': passe })).j.aberto.esperado, undefined);
  // Desconto de 5% cabe no limite da Ana (vendedora), não no do caixa.
  const desc = { ...venda, desconto: 500, pagamentos: [{ forma: 'pix', valor: 9_500 }] };
  assert.equal((await chamar('POST', '/vendas', desc, { cookie })).status, 403);
  assert.equal((await chamar('POST', '/vendas', desc, { cookie, 'x-vendedor': passe })).status, 200);
  // Só o caixa (e quem vê todas as vendas) lança no nome de outra pessoa; outro vendedor, não.
  assert.equal((await chamar('POST', '/vendas', { ...venda, vendedor_id: ana.id }, { cookie })).status, 200);
  assert.equal((await chamar('POST', '/vendas', { ...venda, vendedor_id: cxa.id }, { cookie, 'x-vendedor': passe })).status, 403);
  // Orçamento da Ana recebido no caixa continua sendo venda da Ana.
  const o = await chamar('POST', '/orcamentos', { itens: venda.itens }, { cookie, 'x-vendedor': passe });
  const f = await chamar('POST', '/vendas', { ...venda, orcamento_id: o.j.id }, { cookie });
  assert.equal(l.bd.valor('SELECT vendedor_id FROM vendas WHERE id = ?', f.j.id), ana.id);
  // A própria Ana, no acesso dela, abre a gaveta dela e vende.
  const dela = (await chamar('POST', '/entrar', { codigo: 'ana', senha: 'senha-forte' })).cookie;
  segundoCaixa(l.bd, 'Ana');
  assert.equal((await chamar('POST', '/vendas', venda, { cookie: dela })).status, 200);
  // O passe só vale no computador em que o PIN foi digitado, e só para vender.
  assert.equal((await chamar('POST', '/vendas', venda, { cookie: dela, 'x-vendedor': passe })).j.codigo, 'VENDEDOR');
  // Computador aberto no acesso do financeiro, que não vende: a venda e a gaveta são da Ana.
  usuario(l.bd, 'Zeca', 'Financeiro', { pin: null });
  const est = (await chamar('POST', '/entrar', { codigo: 'zeca', senha: 'senha-forte' })).cookie;
  assert.equal((await chamar('POST', '/vendas', venda, { cookie: est })).status, 403);
  const p2 = (await chamar('POST', '/vendedor', { codigo: 'ana', senha: '2580' }, { cookie: est })).j.passe;
  const naoVende = l.bd.valor(`SELECT id FROM usuarios WHERE login = 'zeca'`);
  l.bd.exec('UPDATE usuarios SET pin = (SELECT pin FROM usuarios WHERE id = ?) WHERE id = ?', ana.id, naoVende);
  assert.match((await chamar('POST', '/vendedor', { codigo: 'zeca', senha: '2580' }, { cookie: est })).j.erro, /não tem permissão para vender/);
  const pelaAna = await chamar('POST', '/vendas', { ...venda, itens: [{ produto_id: p, quantidade: 1000 }] }, { cookie: est, 'x-vendedor': p2 });
  assert.equal(l.bd.valor('SELECT x.usuario_id FROM vendas v JOIN caixas x ON x.id = v.caixa_id WHERE v.id = ?', pelaAna.j.id), ana.id);
  // Nem a própria comissão ela vê; quem paga vê a de todos.
  assert.equal((await chamar('GET', '/comissoes', undefined, { cookie: dela })).status, 403);
  assert.equal((await chamar('GET', `/comissoes/${ana.id}`, undefined, { cookie: dela })).status, 403);
  assert.equal((await chamar('GET', `/vendas/${pelaAna.j.id}`, undefined, { cookie: dela })).j.comissao_pct, undefined);
  const daAna = comissoes(l.dono, hoje(), hoje()).linhas.find((x) => x.id === ana.id)!;
  assert.deepEqual([daAna.total, daAna.comissao], [59_500, 1_785]);
});
test('comissão: mudar o percentual não altera vendas passadas', () => {
  const l = loja();
  const p = l.prod({ preco: 10_000 }, 50_000);
  const ana = usuario(l.bd, 'Ana', 'Gerente', { comissao: 200 });
  const vender = () => vendas.finalizar(l.dono, { vendedor_id: ana.id, itens: [{ produto_id: p, quantidade: 1000 }], pagamentos: [{ forma: 'pix', valor: 10_000 }] });
  vender();
  l.bd.exec('UPDATE usuarios SET comissao = 500 WHERE id = ?', ana.id);
  vender();
  const d = comissoesDe(l.dono, ana.id, hoje(), hoje());
  assert.deepEqual(d.vendas.map((v) => v.comissao), [200, 500]);
  assert.equal(comissoes(l.dono, hoje(), hoje()).linhas.find((x) => x.id === ana.id)!.comissao, 700);
});

test('estoque baixo e lista de pedidos: sinaliza, marca como pedido e sai da lista quando chega', () => {
  const l = loja();
  const p = l.prod({ nome: 'Milho', estoque_min: 10_000 }, 4_000, 10_000);
  l.prod({ nome: 'Sobrando', estoque_min: 1_000 }, 90_000, 10_000);
  const zeca = new Contexto(l.bd, usuario(l.bd, 'Zeca', 'Estoquista'));
  const caixa = new Contexto(l.bd, usuario(l.bd, 'Bia', 'Caixa'));
  const b = estoque.estoqueBaixo(caixa) as any[];
  assert.deepEqual(b.map((x) => [x.nome, x.nivel, x.pedido]), [['Milho', 'baixo', null]]);
  assert.equal('ultimo_custo4' in b[0], false);
  assert.throws(() => estoque.sinalizar(caixa, { produto_id: p, quantidade: 1000 }), /cuida do estoque/);
  const id = estoque.sinalizar(zeca, { produto_id: p, quantidade: 20_000, urgente: true });
  assert.equal(estoque.sinalizar(zeca, { produto_id: p, quantidade: 30_000 }), id);
  assert.equal(estoque.listaPedidos(zeca)[0]!.quantidade, 30_000);
  estoque.mudarPedido(zeca, [id], 'pedido');
  assert.throws(() => estoque.sinalizar(zeca, { produto_id: p, quantidade: 1000 }), /já foi pedido/);
  compras.lancar(l.dono, { fornecedor: { nome: 'F' }, itens: [{ produto_id: p, quantidade: 30_000, valor: 30_000 }] });
  assert.equal(estoque.listaPedidos(zeca).length, 0);
  assert.equal(estoque.listaPedidos(zeca, true)[0]!.status, 'recebido');
});

test('comparação de vendas por mês e ano, com o mesmo trecho do período anterior', () => {
  const l = loja();
  const p = l.prod({ preco: 10_000 }, 90_000, 50_000);
  const vender = (quando: string, n: number) => {
    const v = vendas.finalizar(l.dono, { itens: [{ produto_id: p, quantidade: n * 1000 }], pagamentos: [{ forma: 'pix', valor: n * 10_000 }] });
    l.bd.exec('UPDATE vendas SET concluida_em = ? WHERE id = ?', `${quando} 10:00:00`, v);
  };
  vender(hoje(), 2);
  const passado = String(Number(hoje().slice(0, 4)) - 1);
  vender(`${passado}${hoje().slice(4, 7)}-01`, 5);
  const r = compararVendas(l.dono, { vendedor_id: null, categoria_id: null });
  assert.deepEqual(r.meses.map((m) => [m.mes, m.total, m.lucro]), [[`${passado}${hoje().slice(4, 7)}`, 50_000, 47_500], [hoje().slice(0, 7), 20_000, 19_000]]);
  assert.deepEqual([r.ate_hoje.mes.total, r.ate_hoje.ano_passado.total, r.ate_hoje.ano_anterior.total], [20_000, 50_000, 50_000]);
  assert.equal(compararVendas(l.dono, { vendedor_id: 999, categoria_id: null }).meses.length, 0);
});

test('banco da versão anterior é atualizado sem perder nada', () => {
  const arq = path.join(tmpdir(), `loja-v1-${process.pid}-${Date.now()}.db`);
  const novo = new Banco(':memory:');
  const v1 = new DatabaseSync(arq);
  v1.exec(readFileSync(new URL('../server/esquema.sql', import.meta.url), 'utf8'));
  v1.exec(`INSERT INTO perfis (id, nome, permissoes, desconto_max, sistema) VALUES (1,'Vendedor','["vendas.criar"]',500,0);
    INSERT INTO usuarios (id, nome, login, senha, perfil_id, comissao, criado_em) VALUES (1,'Ana','ana','x',1,250,'2026-01-01');
    INSERT INTO vendas (id, status, vendedor_id, usuario_id, total, criado_em, concluida_em) VALUES (7,'concluida',1,1,1000,'2026-01-02','2026-01-02');
    PRAGMA user_version = 1;`);
  v1.close();
  const bd = new Banco(arq);
  assert.equal(bd.valor('PRAGMA user_version'), novo.valor('PRAGMA user_version'));
  assert.equal(bd.valor('SELECT comissao_pct FROM vendas WHERE id = 7'), 250);
  assert.deepEqual(JSON.parse(bd.valor('SELECT permissoes FROM perfis')), ['vendas.criar', 'caixa.operar']);
  bd.fechar();
});

test('ligar o Asaas tira os boletos de teste do caminho; PIN pode ser criado sem trocar a senha', async () => {
  const l = loja();
  const cli = l.bd.inserir('clientes', { nome: 'João', doc: '52998224725', busca: 'joao', criado_em: hoje() });
  const t = l.bd.inserir('titulos', { tipo: 'receber', descricao: 'Venda', cliente_id: cli, valor: 10_000, vencimento: somaDiasIso(10), emissao: hoje(), criado_em: hoje() });
  const { app } = await criarApp(l.bd);
  usuario(l.bd, 'Chefe', 'Administrador', { pin: null });
  const chamar = async (metodo: string, url: string, corpo: unknown, cookie = '') => {
    const r = await app.inject({ method: metodo as 'POST', url: `/api${url}`, headers: { 'x-app': '1', cookie }, payload: corpo as any });
    return { status: r.statusCode, j: r.json(), cookie: r.headers['set-cookie']?.toString().split(';')[0] ?? '' };
  };
  const { cookie } = await chamar('POST', '/entrar', { codigo: 'chefe', senha: 'senha-forte' });
  assert.equal((await chamar('POST', '/boletos', { titulos: [t] }, cookie)).status, 200);
  const asaas = { provedor: 'asaas', ambiente: 'homologacao', avisar_cliente: false };
  assert.equal((await chamar('PUT', '/config/boletos', { ...asaas, token: '' }, cookie)).status, 400);
  assert.equal(l.bd.valor('SELECT status FROM boletos'), 'registrado');
  assert.equal((await chamar('PUT', '/config/boletos', { ...asaas, token: 'chave-secreta' }, cookie)).status, 200);
  assert.equal(l.bd.valor('SELECT status FROM boletos'), 'cancelado');
  assert.ok(!JSON.stringify((await app.inject({ url: '/api/config', headers: { 'x-app': '1', cookie } })).json()).includes('chave-secreta'));

  assert.equal((await chamar('POST', '/eu/senha', { atual: 'errada', nova: '', pin: '4321' }, cookie)).status >= 400, true);
  assert.equal((await chamar('POST', '/eu/senha', { atual: 'senha-forte', nova: '', pin: '' }, cookie)).status >= 400, true);
  assert.equal((await chamar('POST', '/eu/senha', { atual: 'senha-forte', nova: '', pin: '4321' }, cookie)).status, 200);
  assert.equal((await chamar('POST', '/entrar', { codigo: 'chefe', senha: 'senha-forte' })).status, 200);
});

test('baixa automática: a rotina acha sozinha o que foi pago, em qualquer situação de pago, sem perguntar boleto por boleto', async () => {
  const { l, s, bol, vender, doTitulo, b, t } = comBoletos();
  const ts = Array.from({ length: 6 }, () => vender()), ids = ts.map((x) => doTitulo(x)[0]);
  await bol.rotina(); // registra os seis
  await bol.rotina(); // olha cada um pela primeira vez
  assert.ok(ids.every((i) => b(i).status === 'registrado'));
  const pago = (i: number, x: object) => Object.assign(s.cobrancas[i], x);
  pago(0, { status: 'CONFIRMED', confirmedDate: hoje(), clientPaymentDate: somaDiasIso(-1) }); // o banco avisou, ainda não caiu
  pago(1, { status: 'RECEIVED', paymentDate: hoje(), value: 104.2, originalValue: 100 }); // pagou com atraso
  pago(2, { status: 'RECEIVED_IN_CASH', paymentDate: hoje() }); // marcado como recebido no site do Asaas
  pago(3, { status: 'CONFIRMED', billingType: 'PIX' }); // pago pelo QR Code do boleto, em análise
  pago(4, { status: 'OVERDUE' });
  s.chamadas.length = 0;
  (bol as any).listado = 0; // passaram os 15 minutos
  await bol.rotina();
  assert.deepEqual(ids.map((i) => b(i).status), ['pago', 'pago', 'pago', 'registrado', 'registrado', 'registrado']);
  assert.equal(s.chamadas.length, 3); // três perguntas para todos, e não uma por boleto
  assert.deepEqual(ts.slice(0, 3).map((x) => t(x).status), ['pago', 'pago', 'pago']);
  assert.equal(b(ids[0]).pago_em, somaDiasIso(-1)); // vale o dia em que o cliente pagou
  assert.equal(l.bd.valor('SELECT juros FROM baixas WHERE titulo_id = ?', ts[1]), 420);
  pago(3, { status: 'RECEIVED', paymentDate: hoje() });
  pago(0, { status: 'RECEIVED', paymentDate: hoje() }); // o que já foi baixado muda de situação: não baixa de novo
  assert.equal(await bol.conferirPagos(), 1);
  assert.equal(l.bd.valor('SELECT COUNT(*) FROM baixas'), 4);
  assert.equal(l.bd.valor('SELECT SUM(credito) FROM clientes'), 0);
});
test('baixa automática com mais de cem pagos no período não perde os das outras páginas', async () => {
  const { s, bol, vender, doTitulo, b } = comBoletos();
  const [id] = doTitulo(vender());
  await bol.processar(id);
  const meu = Object.assign(s.cobrancas[0], { status: 'RECEIVED', paymentDate: hoje() });
  s.cobrancas = [...Array.from({ length: 230 }, (_, i) => ({ id: `outro_${i}`, status: 'RECEIVED', paymentDate: hoje(), value: 1 })), meu];
  await bol.conferirPagos();
  assert.equal(b(id).status, 'pago');
});
test('baixa à mão com comprovante: pergunta ao Asaas antes, não conta em dobro quando ele confirma, e dá para desfazer', async () => {
  const { l, s, bol, cli, vender, doTitulo, b, t } = comBoletos();
  const credito = () => situacao(l.bd, cli).credito, baixas = (x: number) => l.bd.todos('SELECT principal, juros, forma, estornada, usuario_id FROM baixas WHERE titulo_id = ? ORDER BY id', x).map((y) => ({ ...y }));
  const novo = async () => { const tit = vender(), [id] = doTitulo(tit); await bol.processar(id); return { tit, id, cob: s.cobrancas.at(-1) }; };
  // Escolhe o boleto certo, mesmo com outro mais antigo em aberto.
  const velho = await novo(), a = await novo();
  await bol.baixarManual(l.dono, a.id, { valor: 10_000, data: hoje() });
  assert.deepEqual([t(a.tit).status, t(velho.tit).status, b(a.id).status], ['pago', 'aberto', 'pago']);
  assert.deepEqual(baixas(a.tit), [{ principal: 10_000, juros: 0, forma: 'boleto', estornada: 0, usuario_id: l.dono.usuario.id }]);
  await bol.rotina();
  assert.equal(a.cob.deleted, undefined); // não apaga no Asaas o boleto que o cliente pagou
  Object.assign(a.cob, { status: 'RECEIVED', paymentDate: hoje(), value: 101.5 });
  await bol.conferirPagos();
  await bol.conferirPagos();
  assert.ok(b(a.id).confirmado_em);
  assert.deepEqual([baixas(a.tit).length, baixas(a.tit)[0]!.juros, b(a.id).valor_pago, credito()], [1, 150, 10_150, 0]);
  assert.throws(() => bol.desfazerManual(l.dono, a.id), /ainda não confirmou/);
  // O Asaas já sabia: vale o que ele diz, e nem chega a ser à mão.
  const c = await novo();
  Object.assign(c.cob, { status: 'CONFIRMED', value: 100, clientPaymentDate: hoje() });
  await bol.baixarManual(l.dono, c.id, { valor: 99_999, data: hoje() });
  assert.deepEqual([b(c.id).valor_pago, b(c.id).manual_em], [10_000, null]);
  // Desfazer: a conta e o boleto voltam a ficar abertos, e o pagamento de verdade ainda entra.
  const d = await novo();
  await bol.baixarManual(l.dono, d.id, { valor: 10_000, data: hoje() });
  bol.desfazerManual(l.dono, d.id);
  assert.deepEqual([b(d.id).status, t(d.tit).status, t(d.tit).pago], ['registrado', 'aberto', 0]);
  await bol.rotina();
  assert.equal(l.bd.valor('SELECT COUNT(*) FROM boletos WHERE titulo_id = ?', d.tit), 1);
  Object.assign(d.cob, { status: 'RECEIVED', paymentDate: hoje() });
  await bol.conferirPagos();
  assert.deepEqual([t(d.tit).status, credito()], ['pago', 0]);
  // Sem internet também dá; valor menor, data futura e quem não tem permissão, não.
  const e = await novo();
  await assert.rejects(bol.baixarManual(l.dono, e.id, { valor: 9_999, data: hoje() }), /menor/);
  await assert.rejects(bol.baixarManual(l.dono, e.id, { valor: 10_000, data: somaDiasIso(1) }), /data/);
  await assert.rejects(bol.baixarManual(new Contexto(l.bd, usuario(l.bd, 'Ana', 'Caixa')), e.id, { valor: 10_000, data: hoje() }), /autorização/);
  assert.equal(t(e.tit).status, 'aberto');
  s.cair = 'antes';
  await bol.baixarManual(l.dono, e.id, { valor: 10_000, data: hoje() });
  assert.equal(t(e.tit).status, 'pago');
  // Dias depois, sem confirmação, aparece no aviso.
  assert.equal(semConfirmar(l.bd), 0);
  l.bd.exec('UPDATE boletos SET manual_em = ? WHERE id = ?', '2020-01-01 10:00:00', e.id);
  assert.equal(semConfirmar(l.bd), 1);
  assert.equal(painel(l.dono).boletos_problema, 1);
});
test('receber na loja só o boleto escolhido: entra na gaveta e o boleto é cancelado no Asaas', async () => {
  const { l, s, bol, cli, vender, doTitulo, b, t } = comBoletos();
  const x = vender(), y = vender(), [ix] = doTitulo(x), [iy] = doTitulo(y);
  await bol.processar(ix); await bol.processar(iy);
  receber(l.dono, { cliente_id: cli, valor: 10_000, forma: 'dinheiro', titulos: [y] });
  await bol.rotina();
  assert.deepEqual([t(x).status, t(y).status, b(ix).status, b(iy).status], ['aberto', 'pago', 'registrado', 'cancelado']);
  assert.deepEqual([s.cobrancas[0].deleted, s.cobrancas[1].deleted], [undefined, true]);
  assert.equal(l.bd.valor(`SELECT SUM(valor) FROM caixa_movimentos WHERE tipo = 'recebimento' AND forma = 'dinheiro'`), 10_000);
});
test('chave do Asaas recusada: para de insistir, avisa que a baixa automática está parada, e volta quando corrigir', async () => {
  const { l, s, bol, vender, doTitulo, b } = comBoletos();
  const ids = [vender(), vender(), vender()].map((x) => doTitulo(x)[0]);
  await bol.rotina();
  s.status = 401; s.chamadas.length = 0;
  (bol as any).listado = 0;
  await bol.rotina();
  assert.equal(s.chamadas.length, 1);
  await bol.rotina();
  assert.equal(s.chamadas.length, 1); // está no descanso
  assert.ok(ids.every((i) => b(i).status === 'registrado')); // nenhum boleto se perde
  assert.match(estadoAsaas(l.bd).erro!, /chave de API/);
  assert.equal(asaasParado(l.bd), false);
  l.bd.exec(`UPDATE config SET valor = json_set(valor, '$.desde', '2020-01-01 10:00:00') WHERE chave = 'asaas_estado'`);
  assert.equal(asaasParado(l.bd), true);
  assert.equal(painel(l.dono).boletos_problema, 1);
  s.status = 200;
  Object.assign(s.cobrancas[2], { status: 'RECEIVED', paymentDate: hoje() });
  assert.equal(await bol.conferirPagos(), 1);
  assert.equal(estadoAsaas(l.bd).erro, null);
});
test('boleto apagado no site do Asaas: a conta segue aberta e não sai outra cobrança sozinha', async () => {
  const { l, s, bol, vender, doTitulo, b, t } = comBoletos();
  const tit = vender(), [id] = doTitulo(tit);
  await bol.processar(id);
  s.cobrancas[0].deleted = true;
  await bol.processar(id);
  assert.deepEqual([b(id).status, t(tit).status], ['cancelado', 'aberto']);
  assert.match(b(id).mensagem, /site do Asaas/);
  await bol.rotina();
  assert.equal(s.cobrancas.length, 1);
  assert.equal(bol.criar(l.dono, [tit]).length, 1); // quem quiser, gera outro
});

test('testar a chave do Asaas: diz se aceita e de quem é a conta, sem criar nada, e acusa ambiente trocado', async () => {
  const { l, s, bol } = comBoletos();
  assert.deepEqual(await bol.testarChave(), { ambiente: 'homologacao', conta: 'AGRORACA LTDA' });
  assert.ok(s.chamadas.every((c) => c.startsWith('GET ')));
  assert.equal(s.cobrancas.length + s.clientes.length, 0);
  assert.ok(estadoAsaas(l.bd).ok);
  s.conta = '';
  assert.equal((await bol.testarChave()).conta, null); // sem o nome, a chave ainda vale
  s.status = 401;
  await assert.rejects(bol.testarChave(), /recusou o acesso/);
  s.status = 200; s.cair = 'antes';
  await assert.rejects(bol.testarChave(), /Confira a internet/);
  s.cair = null; s.chamadas.length = 0;
  gravarConfig(l.bd, 'boletos', { provedor: 'asaas', ambiente: 'homologacao', token: '$aact_prod_abc', avisar_cliente: false });
  await assert.rejects(bol.testarChave(), /chave é de Produção.*Mude o ambiente para Produção/);
  assert.equal(s.chamadas.length, 0);
  assert.throws(() => conferirAmbiente({ ambiente: 'producao', token: '$aact_hmlg_abc' }), /chave é de Teste/);
  conferirAmbiente({ ambiente: 'producao', token: '$aact_prod_abc' });
  conferirAmbiente({ ambiente: 'producao', token: 'chave-antiga-sem-prefixo' });
});
