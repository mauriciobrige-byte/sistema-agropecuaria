import { somaDias } from '../shared/numeros.ts';
import { lembreteBoletos, marcarHora, responderLembrete } from '../server/servicos/lembrete.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { precoVenda, quantidadePorValor } from '../shared/regras.ts';
import { lerExtrato, valorExtrato } from '../shared/extrato.ts';
import { criarApp } from '../server/app.ts';
import type { Banco, Linha } from '../server/banco.ts';
import { gravarConfig, lerConfig } from '../server/config.ts';
import { Contexto, hoje } from '../server/nucleo.ts';
import * as caixa from '../server/servicos/caixa.ts';
import * as conc from '../server/servicos/conciliacao.ts';
import { enviar } from '../server/servicos/autorizacao-compra.ts';
import { lerMedida, totalItem } from '../shared/numeros.ts';
import { lancar as contar, contagensDoDia, detalhe } from '../server/servicos/conferencia.ts';
import { analisar, aplicarSugestoes, historico, rotinaCredito } from '../server/servicos/credito.ts';
import { conferir, fechar, marcar, relatorioCaixa } from '../server/servicos/fechamento.ts';
import { Fiscal, Focus, montarNota } from '../server/servicos/fiscal.ts';
import * as compras from '../server/servicos/compras.ts';
import * as estoque from '../server/servicos/estoque.ts';
import { gerar, resultado } from '../server/servicos/relatorios.ts';
import { chaveValida } from '../shared/documentos.ts';
import { classificar, curvaAbc } from '../server/servicos/abc.ts';
import { diasAbertos, saude } from '../server/servicos/saude.ts';
import * as op from '../server/servicos/oportunidades.ts';
import { IA } from '../server/servicos/ia.ts';
import { explicar, responderNota } from '../server/servicos/motivos.ts';
import { lerFoto } from '../server/servicos/nota-foto.ts';
import { verificar } from '../server/servicos/seguranca.ts';
import * as vendas from '../server/servicos/vendas.ts';
import { loja, usuario } from './ajuda.ts';
import { somaDiasIso } from './datas.ts';

async function api(bd: Banco, op: Parameters<typeof criarApp>[1] = {}) {
  const { app } = await criarApp(bd, op);
  const chamar = async (method: string, url: string, corpo?: unknown, cookie = ''): Promise<{ status: number; j: any; cookie: string }> => {
    const r = await app.inject({ method: method as 'GET', url: `/api${url}`, headers: { 'x-app': '1', cookie }, payload: corpo as any });
    return { status: r.statusCode, j: r.headers['content-type']?.toString().includes('json') ? r.json() : null, cookie: r.headers['set-cookie']?.toString().split(';')[0] ?? '' };
  };
  return { chamar, entrar: async (q: string | number) => (await chamar('POST', '/entrar', { codigo: String(q), senha: 'senha-forte' })).cookie };
}
/** Claude de mentira: guarda o pedido e devolve o que mandarem. */
function claude(bd: Banco, respostas: unknown[]) {
  gravarConfig(bd, 'ia', { provedor: 'claude', token: 'chave-secreta' });
  const pedidos: any[] = [];
  const ia = new IA(bd, (async (_u: string, o: RequestInit) => {
    pedidos.push({ ...JSON.parse(String(o.body)), cab: o.headers });
    const r = respostas.shift() as any;
    if (r instanceof Response) return r;
    return Response.json(r?.stop_reason ? r : { stop_reason: 'end_turn', content: [{ type: 'text', text: typeof r === 'string' ? r : JSON.stringify(r) }] });
  }) as unknown as typeof fetch);
  return { ia, pedidos };
}
const FOTO = 'data:image/jpeg;base64,/9j/4AAQ';

test('venda sem caixa aberto vale na hora e entra no próximo caixa que abrir', () => {
  const l = loja();
  const p = l.prod({ preco: 1000 }, 50_000, 5000), cli = l.cliente();
  const vende = (pagamentos: any[], x: object = {}) => vendas.finalizar(l.dono, { itens: [{ produto_id: p, quantidade: 3000 }], pagamentos, ...x });
  const mistura = [{ forma: 'dinheiro', valor: 1000 }, { forma: 'pix', valor: 500 }, { forma: 'carteira', valor: 1500, vencimentos: [{ data: somaDiasIso(30), valor: 1500 }] }];
  vende(mistura, { cliente_id: cli });
  const modelo = caixa.resumo(l.dono, 1);
  fechar(l.dono, { dinheiro: 11_000, pix: 500 }, '');

  const v = vende(mistura, { cliente_id: cli });
  const cancelada = vende([{ forma: 'dinheiro', valor: 3000 }]);
  const trocada = vende([{ forma: 'pix', valor: 3000 }]);
  assert.equal(l.p(p).estoque, 38_000);
  vendas.cancelar(l.dono, cancelada, 'cliente desistiu da compra');
  vendas.trocarPagamento(l.dono, { venda_id: trocada, pagamentos: [{ forma: 'debito', valor: 3000 }], motivo: 'passou no cartão' } as any);
  assert.deepEqual([caixa.semCaixa(l.bd).n, caixa.semCaixa(l.bd).dinheiro], [2, 1000]);

  const novo = caixa.abrir(l.dono, 10_000);
  const r = caixa.resumo(l.dono, novo);
  assert.deepEqual(r.esperado, { ...modelo.esperado, debito: 3000 });
  assert.equal(l.bd.um('SELECT caixa_id FROM vendas WHERE id = ?', v)!.caixa_id, novo);
  assert.equal(l.bd.um('SELECT caixa_id FROM vendas WHERE id = ?', cancelada)!.caixa_id, null);
  assert.equal(caixa.semCaixa(l.bd).n, 0);
  assert.equal(relatorioCaixa(l.dono, novo, null).vendas.n, 2);
  // Depois de adotada, cancelar tira o dinheiro do caixa novo.
  vendas.cancelar(l.dono, v, 'cliente desistiu da compra');
  assert.equal(caixa.resumo(l.dono, novo).esperado.dinheiro, 10_000);
  assert.ok(verificar(l.bd).ok);
  l.conferir();
});

test('só um caixa aberto por vez: o segundo é recusado, e quem recebe lança no que está aberto', async () => {
  const l = loja();
  const p = l.prod({ preco: 1000 }, 9000, 500);
  const ana = new Contexto(l.bd, usuario(l.bd, 'Ana', 'Caixa'));
  assert.throws(() => caixa.abrir(ana, 0), /já foi aberto por Dono.*um caixa aberto por vez/);
  assert.throws(() => caixa.abrir(l.dono, 0), /já está aberto/);
  const v = vendas.finalizar(ana, { itens: [{ produto_id: p, quantidade: 1000 }], pagamentos: [{ forma: 'dinheiro', valor: 1000 }] });
  assert.equal(l.bd.valor('SELECT x.usuario_id FROM vendas v JOIN caixas x ON x.id = v.caixa_id WHERE v.id = ?', v), l.dono.usuario.id);
  assert.equal(l.bd.valor(`SELECT usuario_id FROM caixa_movimentos WHERE ref_tipo = 'venda' AND ref_id = ?`, v), ana.usuario.id);
  // Quem não abriu não fecha nem vê os valores; o dono fecha o de qualquer pessoa.
  assert.throws(() => fechar(ana, { dinheiro: 11_000 }, ''));
  const a = await api(l.bd), c = await a.entrar(ana.usuario.codigo);
  const j = (await a.chamar('GET', '/caixa', undefined, c)).j.aberto;
  assert.deepEqual([j.operador, j.de_outro, j.esperado], ['Dono', true, undefined]);
  fechar(l.dono, { dinheiro: 11_000 }, '');
  caixa.abrir(ana, 500);
  assert.throws(() => caixa.abrir(l.dono, 0), /aberto por Ana/);
  fechar(l.dono, { dinheiro: 500 }, '');
  assert.equal(l.bd.valor('SELECT COUNT(*) FROM caixas WHERE fechado_em IS NULL'), 0);
  assert.ok(verificar(l.bd).ok);
});

test('fechamento do caixa: categorias marcadas, preço diferente e para quem, motivo na sangria', async () => {
  const l = loja();
  const p = l.prod({ nome: 'Ração', preco: 1000 }, 90_000, 5000), cli = l.cliente({ nome: 'Seu João' });
  const v = (preco: number | null, desconto = 0, c: number | null = cli) => vendas.finalizar(l.dono, { cliente_id: c, desconto, itens: [{ produto_id: p, quantidade: 2000, preco }], pagamentos: [{ forma: 'dinheiro', valor: 2 * (preco ?? 1000) - desconto }] });
  v(null); v(900); v(1200, 0, null); v(null, 100);
  assert.throws(() => caixa.movimentar(l.dono, 'suprimento', 100, ''), /motivo/);
  caixa.movimentar(l.dono, 'suprimento', 100, 'Troco');
  const k: any = conferir(l.dono, { dinheiro: 1 }, '');
  const r = relatorioCaixa(l.dono, 1, k.id);
  assert.deepEqual(r.precos.map((x: Linha) => [x.cliente, x.tabela, x.cobrado, x.diferenca]), [['Seu João', 2000, 1800, -200], [null, 2000, 2400, 400], ['Seu João', 2000, 1900, -100]]);
  assert.equal(r.marca, true);
  assert.throws(() => marcar(l.dono, k.id, [{ forma: 'dinheiro', bateu: false }]), /Diga o que aconteceu em Dinheiro/);
  marcar(l.dono, k.id, [{ forma: 'dinheiro', bateu: false, obs: 'faltou troco' }]);
  assert.throws(() => marcar(l.dono, k.id, [{ forma: 'dinheiro', bateu: true }]), /deu diferença/);
  marcar(l.dono, k.id, [{ forma: 'dinheiro', bateu: true, obs: 'contei errado' }]);
  assert.deepEqual(relatorioCaixa(l.dono, 1, k.id).checklist.map((x: Linha) => [x.forma, x.bateu, x.obs]), [['dinheiro', 1, 'contei errado']]);
  const ana = new Contexto(l.bd, usuario(l.bd, 'Ana', 'Caixa'));
  assert.throws(() => marcar(ana, k.id, [{ forma: 'dinheiro', bateu: true }]));
  const a = await api(l.bd), dono = await a.entrar(101);
  assert.equal((await a.chamar('POST', '/caixa/movimento', { tipo: 'sangria', valor: 10, obs: ' ' }, dono)).status, 400);
});

test('limite inteligente: sobe quem paga em dia, reduz e retira de quem atrasa, e explica', () => {
  const l = loja(), h = hoje();
  const conta = (cliente_id: number, venc: number, pago: number | null, valor = 10_000) => {
    const id = l.bd.inserir('titulos', { tipo: 'receber', cliente_id, descricao: 'Venda', vencimento: somaDiasIso(venc), valor, pago: pago === null ? 0 : valor, status: pago === null ? 'aberto' : 'pago', emissao: h, criado_em: h });
    if (pago !== null) l.bd.inserir('baixas', { titulo_id: id, data: somaDiasIso(pago), quando: h, principal: valor, forma: 'pix' });
  };
  const compra = (cliente_id: number, total: number) => l.bd.inserir('vendas', { cliente_id, vendedor_id: 1, usuario_id: 1, status: 'concluida', total, subtotal: total, criado_em: h, concluida_em: `${somaDiasIso(-20)} 10:00:00`, caixa_id: 1 });
  const bom = l.cliente(), semLimite = l.cliente({ limite: 0 }), lento = l.cliente(), devedor = l.cliente(), novo = l.cliente();
  for (const c of [bom, semLimite]) { for (const d of [-90, -60, -30]) conta(c, d, d); compra(c, 200_000); }
  for (const d of [-90, -60, -40]) conta(lento, d, d + 15);
  conta(devedor, -45, null);
  const s = Object.fromEntries(analisar(l.bd).map((x) => [x.id, x]));
  assert.deepEqual([bom, semLimite, lento, devedor, novo].map((c) => [s[c]!.acao, s[c]!.sugerido]), [['aumentar', 200_000], ['aumentar', 100_000], ['retirar', 0], ['retirar', 0], ['manter', 100_000]]);
  assert.match(s[devedor]!.motivo, /vencidos há 45 dias/);
  assert.deepEqual(aplicarSugestoes(l.dono, [bom, devedor, novo]), { mudados: 2 });
  assert.equal(l.bd.valor('SELECT limite FROM clientes WHERE id = ?', devedor), 0);
  assert.deepEqual(historico(l.bd, bom).map((x) => [x.de, x.para, x.usuario]), [[100_000, 200_000, 'Dono']]);
  assert.equal(analisar(l.bd, bom)[0]!.acao, 'manter'); // não sobe de novo antes de 30 dias
  const meio = l.cliente(); conta(meio, -10, null);
  aplicarSugestoes(l.dono, [meio]); aplicarSugestoes(l.dono, [meio]);
  assert.equal(l.bd.valor('SELECT limite FROM clientes WHERE id = ?', meio), 50_000);
  // Sozinho, só se o dono ligar.
  rotinaCredito(l.bd);
  assert.equal(l.bd.valor('SELECT limite FROM clientes WHERE id = ?', lento), 100_000);
  gravarConfig(l.bd, 'vendas', { ...lerConfig(l.bd).vendas, credito_sozinho: 'retirar' });
  rotinaCredito(l.bd);
  assert.deepEqual([lento, semLimite].map((c) => l.bd.valor('SELECT limite FROM clientes WHERE id = ?', c)), [0, 0]);
  assert.throws(() => aplicarSugestoes(new Contexto(l.bd, usuario(l.bd, 'Beto', 'Vendedor')), [bom]));
});

test('motivo da diferença: regras sem IA; com IA, sem nomes de pessoas e com volta às regras se falhar', async () => {
  const l = loja();
  const zeca = new Contexto(l.bd, usuario(l.bd, 'Zeca Estoque', 'Estoquista'));
  const a = l.prod({ nome: 'Corda' }, 20_000, 20_000), b = l.prod({ nome: 'Prego' }, 5000, 10_000);
  contar(zeca, a, 18_000); contar(zeca, b, 6000);
  const id = (p: number) => l.bd.valor<number>('SELECT MAX(id) FROM conferencias WHERE produto_id = ?', p);
  const sem = new IA(l.bd);
  assert.equal((await explicar(l.dono, sem, id(a), 'dois rolos molharam e foram para o lixo')).avaliacao, 'combina');
  assert.equal((await explicar(l.dono, sem, id(b), 'um pacote rasgou na prateleira')).avaliacao, 'nao_combina');
  assert.equal((await explicar(l.dono, sem, id(a), 'não sei dizer')).avaliacao, 'duvida');
  await assert.rejects(explicar(zeca, sem, id(a), 'dois rolos molharam'));
  const f = claude(l.bd, [{ avaliacao: 'duvida', explicacao: 'Sem perda lançada.', causa: 'perda', verificar: 'Ver o lixo.' }, new Response('{}', { status: 529 })]);
  const r = await explicar(l.dono, f.ia, id(a), 'dois rolos molharam no depósito');
  assert.deepEqual([r.por_ia, r.avaliacao, r.causa], [1, 'duvida', 'perda']);
  assert.equal(f.pedidos[0].model, 'claude-haiku-5-5');
  assert.equal(f.pedidos[0].cab['x-api-key'], 'chave-secreta');
  assert.ok(!JSON.stringify(f.pedidos[0].messages).includes('Zeca'));
  const volta = await explicar(l.dono, f.ia, id(a), 'dois rolos molharam no depósito');
  assert.equal(volta.por_ia, 0); assert.match(volta.aviso!, /ocupada/);
  const i = contagensDoDia(l.dono, hoje()).itens.find((x) => x.produto_id === a)!;
  assert.equal(i.motivo.texto, 'dois rolos molharam no depósito');
  assert.ok(!('motivo' in contagensDoDia(zeca, hoje()).itens[0]!)); // quem conta não vê
  assert.throws(() => l.bd.exec('DELETE FROM conferencia_motivos'), /protegido/);
});

test('nota pela foto: preenche para conferir, avisa o que não bate e nunca grava', async () => {
  const l = loja();
  const sal = l.prod({ nome: 'SAL MINERAL' });
  const lida = { legivel: true, chave: '123', numero: '77', serie: '1', emissao: '2026-12-20', fornecedor: 'Nutri', fornecedor_doc: '11.222.333/0001-81', destinatario_doc: null, total: 250, frete: 10, desconto: 10, itens: [{ codigo: 'A', nome: 'Sal mineral', ncm: '2309.90.20', unidade: 'sc', quantidade: 2, valor_total: 200, ipi_st: 0, lote: null, validade: '2026-02-31' }, { codigo: 'B', nome: 'Enxada', ncm: null, unidade: null, quantidade: null, valor_total: 20.1, ipi_st: 0, lote: null, validade: null }], parcelas: [{ documento: '1', vencimento: '2027-01-20', valor: 250 }] };
  const f = claude(l.bd, ['isto não é JSON', lida, { stop_reason: 'refusal', content: [] }, { ...lida, legivel: false }]);
  const r = await lerFoto(l.dono, f.ia, new Fiscal(l.bd), [FOTO]);
  assert.equal(f.pedidos.length, 2); // a primeira resposta veio torta e foi pedida de novo
  assert.equal(f.pedidos[1].messages[0].content[0].source.media_type, 'image/jpeg');
  assert.deepEqual(r.itens.map((i: Linha) => [i.produto_id, i.quantidade, i.valor, i.ncm, i.validade]), [[sal, 2000, 20_000, '23099020', null], [null, null, 2010, '', null]]);
  assert.equal(r.itens.reduce((s, i) => s + i.desconto, 0), 1000);
  assert.deepEqual([r.chave, r.frete, r.parcelas[0]!.valor], ['', 1000, 25_000]);
  for (const t of [/chave de acesso não ficou legível/, /1 item ficou/, /não bate com o total/]) assert.ok(r.avisos.some((x) => t.test(x)), String(t));
  await assert.rejects(lerFoto(l.dono, f.ia, new Fiscal(l.bd), [FOTO]), /não quis responder/);
  await assert.rejects(lerFoto(l.dono, f.ia, new Fiscal(l.bd), [FOTO]), /Tire outra foto/);
  await assert.rejects(lerFoto(l.dono, f.ia, new Fiscal(l.bd), ['data:text/html;base64,AAAA']), /JPG ou PNG/);
  assert.equal(l.bd.valor('SELECT COUNT(*) FROM compras'), 0);
  gravarConfig(l.bd, 'ia', { provedor: 'nenhum', token: '' });
  await assert.rejects(lerFoto(l.dono, new IA(l.bd), new Fiscal(l.bd), [FOTO]), /Cadastre a chave/);
});

test('a chave da IA não volta para a tela, e o exemplo só existe na loja fictícia', async () => {
  const l = loja();
  const a = await api(l.bd), c = await a.entrar(101);
  assert.equal((await a.chamar('PUT', '/config/ia', { provedor: 'claude', token: '' }, c)).status, 400);
  assert.equal((await a.chamar('PUT', '/config/ia', { provedor: 'claude', token: 'segredo-x' }, c)).status, 200);
  const g = (await a.chamar('GET', '/config', undefined, c)).j;
  assert.deepEqual(g.ia, { provedor: 'claude', token: '', tem_token: true });
  assert.ok(!JSON.stringify(l.bd.todos('SELECT * FROM auditoria')).includes('segredo-x'));
  assert.equal((await a.chamar('GET', '/eu', undefined, c)).j.config.le_foto, 'claude');
  assert.equal((await a.chamar('PUT', '/config/ia', { provedor: 'teste', token: '' }, c)).status, 400);
  assert.equal((await a.chamar('GET', '/conciliacao/exemplo', undefined, c)).status, 404);
});

test('extrato: OFX e CSV de bancos diferentes', () => {
  assert.deepEqual(['1.234,56', '-1234.56', 'R$ 10,00 D', '(10,00)', '1.234', '1,234.50', '7', 'x'].map(valorExtrato), [123456, -123456, -1000, -1000, 123400, 123450, 700, null]);
  const o = lerExtrato('<OFX><BANKID>077<ACCTID>123-4\n<STMTTRN><DTPOSTED>20261220100000[-3:BRT]<TRNAMT>10.50<FITID>A1<MEMO>PIX &amp; cia\n</STMTTRN><STMTTRN><DTPOSTED>20261221<TRNAMT>-5,00<FITID>A1</FITID><NAME>Tarifa</NAME></STMTTRN><LEDGERBAL><BALAMT>99.10<DTASOF>20261221</LEDGERBAL></OFX>');
  assert.deepEqual([o.conta, o.saldo, o.linhas.map((x) => [x.data, x.valor, x.descricao])], ['077 / 123-4', 9910, [['2026-12-20', 1050, 'PIX & cia'], ['2026-12-21', -500, 'Tarifa']]]);
  const c = lerExtrato('Extrato\n\nData;Descrição;Valor;Saldo\n20/12/2026;Pix;10,00;10,00\n20/12/2026;Pix;10,00;20,00\n21/12/2026;"Conta; luz";-3,50;16,50\n21/12/2026;SALDO DO DIA;16,50;16,50');
  assert.deepEqual(c.linhas.map((x) => [x.valor, x.descricao]), [[1000, 'Pix'], [1000, 'Pix'], [-350, 'Conta; luz']]);
  assert.equal(new Set(c.linhas.map((x) => x.chave)).size, 3);
  assert.deepEqual(lerExtrato('Data,Histórico,Crédito,Débito\n2026-12-20,Dep,5.00,\n2026-12-20,Saque,,7.00').linhas.map((x) => x.valor), [500, -700]);
  assert.throws(() => lerExtrato('nada aqui'), /OFX/);
});

test('conciliação: casa sozinho o que é único, baixa conta aberta, lança tarifa e não duplica', () => {
  const l = loja(), h = hoje(), d = h.replaceAll('-', '');
  const p = l.prod({ preco: 1000 }, 90_000, 5000);
  const pix = (q: number) => vendas.finalizar(l.dono, { itens: [{ produto_id: p, quantidade: q * 1000 }], pagamentos: [{ forma: 'pix', valor: q * 1000 }] });
  const v1 = pix(3); pix(5); pix(5);
  const cat = l.bd.valor<number>(`SELECT id FROM categorias_fin WHERE tipo = 'pagar' LIMIT 1`);
  const luz = l.bd.inserir('titulos', { tipo: 'pagar', categoria_id: cat, descricao: 'Luz', vencimento: h, valor: 8000, emissao: h, criado_em: h });
  const linha = (id: string, v: number) => `<STMTTRN><DTPOSTED>${d}<TRNAMT>${v.toFixed(2)}<FITID>${id}<MEMO>${id}</STMTTRN>`;
  const ofx = `<OFX><ACCTID>1</ACCTID>${linha('a', 30)}${linha('b', 50)}${linha('luz', -80)}${linha('tarifa', -12)}</OFX>`;
  assert.equal(conc.importar(l.dono, { texto: ofx, arquivo: 'x.ofx' }).novas, 4);
  assert.deepEqual([conc.importar(l.dono, { texto: ofx, arquivo: 'x.ofx' })].map((r) => [r.novas, r.repetidas]), [[0, 4]]);
  const ver = () => conc.painelConciliacao(l.dono, '1', h, h);
  const de = (x: string) => ver().linhas.find((k) => k.descricao === x)!;
  assert.deepEqual([de('a').sugestao.ref, de('a').sugestao.certa, de('b').sugestao.certa], [`venda:${v1}`, true, false]); // duas vendas iguais: a pessoa escolhe
  assert.deepEqual(conc.conciliarCertas(l.dono, '1', h, h), { n: 1 });
  conc.conciliar(l.dono, de('b').id, [de('b').sugestao.ref]);
  assert.equal(de('luz').titulos[0].id, luz);
  conc.baixarConta(l.dono, de('luz').id, luz);
  assert.equal(l.bd.valor('SELECT status FROM titulos WHERE id = ?', luz), 'pago');
  conc.lancarNovo(l.dono, de('tarifa').id, { descricao: 'Tarifa', categoria_id: cat });
  assert.equal(ver().resumo.conciliadas, 4);
  assert.throws(() => conc.conciliar(l.dono, de('a').id, [`venda:${v1}`]), /já foi conciliado/);
  // Venda cancelada depois de conciliada fica apontada.
  vendas.cancelar(l.dono, v1, 'cliente desistiu da compra');
  assert.equal(de('a').refs[0].sumiu, true);
  conc.desfazer(l.dono, de('a').id);
  assert.deepEqual([de('a').status, de('a').sugestao], ['aberta', null]);
  conc.ignorar(l.dono, de('a').id, 'devolvido ao cliente');
  assert.equal(l.bd.valor('SELECT COUNT(*) FROM titulos'), 2);
  assert.ok(verificar(l.bd).ok);
});

test('desativar produto tira da venda e guarda o histórico', async () => {
  const l = loja();
  const p = l.prod({ nome: 'Arame' }, 5000);
  const a = await api(l.bd), c = await a.entrar(101);
  assert.equal((await a.chamar('POST', `/produtos/${p}/ativo`, { ativo: false }, c)).status, 200);
  assert.equal((await a.chamar('GET', '/produtos/busca?q=arame', undefined, c)).j.itens.length, 0);
  assert.throws(() => vendas.finalizar(l.dono, { itens: [{ produto_id: p, quantidade: 1000 }], pagamentos: [{ forma: 'pix', valor: 1000 }] }), /inativo/);
  assert.equal(l.p(p).estoque, 5000);
  await a.chamar('POST', `/produtos/${p}/ativo`, { ativo: true }, c);
  assert.equal((await a.chamar('GET', '/produtos/busca?q=arame', undefined, c)).j.itens.length, 1);
});

test('foto com a chave legível usa o XML oficial que a Focus já recebeu', async () => {
  const l = loja();
  gravarConfig(l.bd, 'fiscal', { ...lerConfig(l.bd).fiscal, provedor: 'focus', token: 'tok' });
  let pedida = '';
  const fiscal = new Fiscal(l.bd, (_n, a, t) => new Focus(a, t, (async (u: string) => { pedida = u; return new Response('<resumo/>'); }) as unknown as typeof fetch));
  assert.equal(await fiscal.xmlRecebida('9'.repeat(44)), null); // só o resumo: segue pela foto
  assert.match(pedida, /nfes_recebidas\/9{44}\.xml$/);
});

test('mercadoria só entra com autorização: fila, recusa, correção e liberação com senha', async () => {
  const l = loja();
  const bia = usuario(l.bd, 'Bia', 'Estoquista'), gil = usuario(l.bd, 'Gil', 'Gerente'), zeca = usuario(l.bd, 'Zeca', 'Estoquista');
  const a = await api(l.bd), [est, ger, out] = [await a.entrar(bia.codigo), await a.entrar(gil.codigo), await a.entrar(zeca.codigo)];
  const p = l.prod({ nome: 'Sal' });
  const compra = { fornecedor: { nome: 'Nutri' }, numero: '7', itens: [{ produto_id: p, quantidade: 5000, valor: 10_000 }] };
  const r = await a.chamar('POST', '/compras', compra, est);
  assert.deepEqual([r.status, r.j.codigo, r.j.permissao, l.p(p).estoque], [403, 'AUTORIZACAO', 'compras.autorizar', 0]);
  const tela = { n: { numero: '7' }, itens: [{ produto: { id: p }, quantidade: 5000 }], parc: [] };
  const envio = { fornecedor: 'Nutri', numero: '7', chave: '9'.repeat(44), itens: 1, total: 10_000, tela, fotos: [FOTO] };
  const id = (await a.chamar('POST', '/compras/pendentes', envio, est)).j.id;
  assert.equal((await a.chamar('POST', '/compras/pendentes', envio, est)).status, 409); // a mesma nota duas vezes
  assert.equal(l.p(p).estoque, 0);
  assert.equal((await a.chamar('GET', '/painel', undefined, ger)).j.notas_autorizar, 1);
  assert.equal((await a.chamar('GET', `/compras/pendentes/${id}`, undefined, out)).status, 403);
  assert.deepEqual((await a.chamar('GET', '/compras/pendentes', undefined, out)).j, []);
  assert.equal((await a.chamar('POST', `/compras/pendentes/${id}/recusar`, { motivo: 'valor errado' }, est)).status, 403);
  assert.equal((await a.chamar('POST', `/compras/pendentes/${id}/recusar`, { motivo: 'valor errado' }, ger)).status, 200);
  assert.deepEqual((await a.chamar('GET', '/compras/pendentes', undefined, est)).j.map((x: Linha) => [x.status, x.motivo]), [['recusada', 'valor errado']]);
  assert.equal((await a.chamar('POST', '/compras/pendentes', { ...envio, id }, est)).status, 200);
  assert.deepEqual((await a.chamar('GET', `/compras/pendentes/${id}`, undefined, ger)).j.fotos, [FOTO]);
  assert.equal((await a.chamar('POST', '/compras', { ...compra, pendente_id: id }, ger)).status, 200);
  assert.equal((await a.chamar('POST', '/compras', { ...compra, pendente_id: id }, ger)).status, 409); // dois autorizando
  assert.equal(l.p(p).estoque, 5000);
  assert.deepEqual([l.bd.um('SELECT status, fotos, tela FROM compras_pendentes WHERE id = ?', id)].map((x) => ({ ...x })), [{ status: 'autorizada', fotos: null, tela: null }]);
  l.conferir();
});

test('sobrou muito: pergunta da nota só na última contagem, para quem contou, sem dizer quanto', async () => {
  const l = loja();
  const [z, b] = ['Zeca', 'Bia'].map((n) => new Contexto(l.bd, usuario(l.bd, n, 'Estoquista'))) as [Contexto, Contexto];
  const p = l.prod({ nome: 'Ração' }, 10_000, 1_000_000), pouco = l.prod({ nome: 'Prego' }, 50_000, 1000), falta = l.prod({ nome: 'Adubo' }, 50_000, 1_000_000);
  assert.deepEqual(contar(z, p, 40_000), { ok: true }); // primeira contagem: sem pista
  assert.deepEqual(contar(z, pouco, 51_000), { ok: true });
  contar(z, falta, 10_000); assert.deepEqual(contar(b, falta, 10_000), { ok: true });
  const r: any = contar(b, p, 40_000);
  assert.deepEqual(Object.keys(r.pergunta), ['conferencia_id', 'nome']);
  const id = r.pergunta.conferencia_id, ia = new IA(l.bd);
  assert.equal(contagensDoDia(b, hoje()).itens.find((x) => x.produto_id === p)!.pergunta, id);
  assert.equal(contagensDoDia(z, hoje()).itens.find((x) => x.produto_id === p)!.pergunta, undefined);
  await assert.rejects(responderNota(z, ia, id, 'nao_sei', ''), /já foi respondida/);
  await assert.rejects(responderNota(b, ia, id, 'sim', ''), /de quem é a nota/);
  enviar(b, { fornecedor: 'Nutri', numero: '9', itens: 1, total: 1, tela: { n: {}, itens: [{ produto: { id: p } }], parc: [] }, fotos: [] });
  assert.deepEqual(await responderNota(b, ia, id, 'sim', 'da Nutri, chegou sexta'), { ok: true });
  await assert.rejects(responderNota(b, ia, id, 'nao', 'mudei de ideia'), /já foi respondida/);
  const d = detalhe(l.dono, id);
  assert.deepEqual([d.motivos[0].texto, d.motivos[0].avaliacao, d.motivos[0].causa, d.notas_esperando.length], ['Falta lançar nota: da Nutri, chegou sexta', 'combina', 'entrada', 1]);
});

test('venda fracionada: 200g vale 0,2kg, e quem autoriza é o cadastro do produto', () => {
  assert.deepEqual(['200g', '0,2kg', '0,2', '200 G', '1.5 kg', '500ml', 'abc'].map((t) => lerMedida(t, 'KG')), [200, 200, 200, 200, 1500, null, null]);
  assert.deepEqual([lerMedida('500ml', 'L'), lerMedida('0,5kg', 'G'), lerMedida('2', 'UN'), lerMedida('200g', 'UN')], [500, 500_000, 2000, null]);
  const l = loja(), ana = new Contexto(l.bd, usuario(l.bd, 'Ana', 'Vendedor'));
  const sim = l.prod({ unidade: 'KG', fracionado: 1 }, 10_000), nao = l.prod({ unidade: 'KG' }, 10_000);
  const vende = (p: number, q: number) => vendas.enviarAoCaixa(ana, { itens: [{ produto_id: p, quantidade: q }] });
  for (const q of [200, 500, 800]) assert.ok(vende(sim, q));
  assert.ok(vende(nao, 1000));
  assert.throws(() => vende(nao, 200), /Autorize no cadastro/);
});

test('venda por valor: calcula a quantidade sem passar do que o cliente pediu', () => {
  assert.equal(quantidadePorValor({ preco: 220 }, 1500), 6818);
  for (const preco of [1, 99, 220, 890, 8990, 123_456]) for (const v of [100, 1500, 2000, 9999]) {
    const q = quantidadePorValor({ preco }, v);
    assert.ok(totalItem(preco, q) <= v && v - totalItem(preco, q) <= Math.ceil(preco / 1000) + 1, `${preco} ${v}`);
  }
  // O valor alcança o atacado: vale o preço de atacado.
  const atacado = { preco: 1000, preco_atacado: 800, qtd_atacado: 10_000 };
  const q = quantidadePorValor(atacado as any, 10_000);
  assert.deepEqual([q, totalItem(precoVenda(atacado as any, null, q).preco, q)], [12_500, 10_000]);
  assert.equal(quantidadePorValor({ preco: 220 }, 1500, 300), 5000);
  assert.deepEqual([quantidadePorValor({ preco: 0 }, 100), quantidadePorValor({ preco: 500_000 }, 1)], [0, 0]);
});

test('avisos de preço: margem baixa por tamanho e produto parado com promoção sem prejuízo', async () => {
  const l = loja(), bd = l.bd;
  // custo4: 4 casas. R$ 9,50 de custo e R$ 10,00 de preço dão 5% de margem.
  const aperta = l.prod({ nome: 'Aperta', preco: 1000 }, 5000, 95_000), bom = l.prod({ nome: 'Bom', preco: 1000 }, 5000, 50_000), saco = l.prod({ nome: 'Saco', unidade: 'KG', fracionado: 1, preco: 1000, embalagens: [{ nome: 'Saco 10', unidade: 'SC', fator: 10_000, preco: 5200 }] }, 50_000, 50_000);
  assert.deepEqual(op.margensBaixas(bd).map((x) => [x.id, x.onde, x.margem, x.sugerido]), [[saco, 'embalagem', 385, 5556], [aperta, 'produto', 500, 1056]]);
  assert.equal(op.parados(bd).length, 0); // acabou de chegar
  const envelhece = (id: number, dias: number) => bd.destravar(() => bd.exec('UPDATE movimentos SET quando = ? WHERE produto_id = ?', `${somaDiasIso(-dias)} 08:00:00`, id));
  envelhece(aperta, 200); envelhece(bom, 200); envelhece(saco, 70);
  assert.deepEqual(op.parados(bd).map((x) => [x.id, x.dias, x.desconto]).sort((a, b) => a[0]! - b[0]!), [[aperta, 200, 0], [bom, 200, 2000], [saco, 70, 0]]);
  // Uma venda tira da lista.
  vendas.finalizar(l.dono, { itens: [{ produto_id: saco, quantidade: 1000 }], pagamentos: [{ forma: 'dinheiro', valor: 1000 }] });
  assert.deepEqual(op.criarPromocoes(l.dono, [aperta, bom, saco], 15), { feitas: 1 });
  assert.deepEqual(op.parados(bd).map((x) => x.id), [aperta]); // em promoção deixa de avisar
  assert.ok(vendas.finalizar(l.dono, { itens: [{ produto_id: bom, quantidade: 1000 }], pagamentos: [{ forma: 'dinheiro', valor: 800 }] }));
  op.mudarPrecoDe(l.dono, saco, { preco: 6000, onde: 'embalagem', embalagem_id: op.margensBaixas(bd)[0]!.embalagem_id });
  op.dispensar(l.dono, aperta, 'margem'); op.dispensar(l.dono, aperta, 'parado');
  assert.deepEqual([op.margensBaixas(bd).length, op.parados(bd).length], [0, 0]);
  const a = await api(bd), est = await a.entrar(usuario(bd, 'Ana', 'Vendedor').codigo);
  assert.equal((await a.chamar('GET', '/avisos-preco', undefined, est)).status, 403);
  gravarConfig(bd, 'estoque', { ...lerConfig(bd).estoque, margem_minima: 0, dias_parado: 0 });
  assert.equal(op.quantosAvisos(l.bd), 0);
  l.conferir();
});

test('produtos ABC: classes por faturamento, lucro e vezes, sem cancelada, com falta e sem venda', async () => {
  assert.deepEqual(classificar([5, 80, 15, 0, -3].map((valor) => ({ valor }))).map((x) => [x.valor, x.classe, x.parte, x.acumulado]), [[80, 'A', 8000, 8000], [15, 'B', 1500, 9500], [5, 'C', 500, 10_000], [0, 'C', 0, 10_000], [-3, 'C', 0, 10_000]]);
  assert.deepEqual(classificar([{ valor: 0 }]).map((x) => x.classe), ['C']);
  const l = loja(), h = hoje();
  const forte = l.prod({ nome: 'Forte', preco: 9000 }, 1000, 890_000), medio = l.prod({ nome: 'Medio', preco: 1000 }, 9000, 10_000), parado = l.prod({ nome: 'Parado', preco: 500 }, 4000, 10_000);
  const v = (p: number, valor: number) => vendas.finalizar(l.dono, { itens: [{ produto_id: p, quantidade: 1000 }], pagamentos: [{ forma: 'dinheiro', valor }] });
  v(forte, 9000); v(medio, 1000); v(medio, 1000); vendas.cancelar(l.dono, v(medio, 1000), 'cliente desistiu da compra');
  const f = curvaAbc(l.dono, { por: 'faturamento', de: h, ate: h });
  assert.deepEqual(f.linhas.map((x) => [x.nome, x.classe, x.total, x.vezes, x.falta]), [['Forte', 'A', 9000, 1, true], ['Medio', 'B', 2000, 2, false]]);
  assert.deepEqual(f.sem_venda.map((x) => x.id), [parado]);
  assert.deepEqual(curvaAbc(l.dono, { por: 'lucro', de: h, ate: h }).linhas.map((x) => [x.nome, x.lucro]), [['Medio', 1800], ['Forte', 100]]);
  assert.equal(curvaAbc(l.dono, { por: 'vezes', de: h, ate: h }).linhas[0]!.nome, 'Medio');
  const a = await api(l.bd), c = await a.entrar(usuario(l.bd, 'Ana', 'Vendedor').codigo);
  assert.equal((await a.chamar('GET', '/abc', undefined, c)).status, 403);
});

test('como vai a loja: lucro com ponto de equilíbrio, atraso, falta e mês passado', () => {
  assert.equal(diasAbertos('2026-12-21', '2026-12-31'), 10); // um domingo no meio
  const l = loja(), h = hoje(), mes = h.slice(0, 7), bd = l.bd;
  const de = (s: ReturnType<typeof saude>, k: string) => s.indicadores.find((x) => x.chave === k)!;
  const vazia = saude(l.dono, mes);
  assert.deepEqual([vazia.geral, de(vazia, 'lucro').situacao, vazia.sem_despesas], ['sem', 'sem', true]);
  const p = l.prod({ nome: 'Ração', preco: 1000 }, 100_000, 60_000);
  vendas.finalizar(l.dono, { itens: [{ produto_id: p, quantidade: 100_000 }], pagamentos: [{ forma: 'dinheiro', valor: 100_000 }] });
  const cat = bd.valor<number>(`SELECT id FROM categorias_fin WHERE tipo = 'pagar' AND grupo = 'despesa' LIMIT 1`);
  const luz = bd.inserir('titulos', { tipo: 'pagar', categoria_id: cat, descricao: 'Aluguel', vencimento: h, valor: 20_000, emissao: h, criado_em: h });
  let s = saude(l.dono, mes);
  assert.equal(de(s, 'lucro').dados.equilibrio, 50_000); // 40% de sobra para pagar 200
  assert.deepEqual([de(s, 'lucro').situacao, de(s, 'margem').dados.margem, de(s, 'falta').situacao], ['bom', 4000, 'atencao']);
  bd.atualizar('titulos', luz, { valor: 1000 });
  assert.deepEqual([de(saude(l.dono, mes), 'lucro').situacao, de(saude(l.dono, mes), 'lucro').dados.equilibrio, saude(l.dono, mes).incompletas], ['atencao', null, true]); // despesa pequena demais não vira elogio
  bd.atualizar('titulos', luz, { valor: 9_000_000 });
  s = saude(l.dono, mes);
  assert.deepEqual([de(s, 'lucro').situacao, de(s, 'caixa').situacao, s.geral], ['ruim', 'ruim', 'ruim']);
  const cli = l.cliente();
  for (const [v, d] of [[3000, -10], [7000, 10]] as const) bd.inserir('titulos', { tipo: 'receber', cliente_id: cli, descricao: 'x', vencimento: somaDiasIso(d), valor: v, emissao: h, criado_em: h });
  assert.deepEqual([de(saude(l.dono, mes), 'atraso').dados.pct, de(saude(l.dono, mes), 'atraso').situacao], [3000, 'ruim']);
  const passado = saude(l.dono, '2020-02');
  assert.deepEqual([passado.corrente, passado.indicadores.map((x) => x.chave)], [false, ['lucro', 'vendas', 'margem', 'perdas']]);
  assert.throws(() => saude(new Contexto(bd, usuario(bd, 'Ana', 'Vendedor')), mes));
});

const comDv = (c43: string) => [...'0123456789'].map((d) => c43 + d).find(chaveValida)!;
/** Chave de uma nota deste mês, do fornecedor 11.444.777/0001-61. */
const chaveDoMes = (n = 77, doc = '11444777000161', serie = '001') => comDv(`52${hoje().slice(2, 4)}${hoje().slice(5, 7)}${doc}55${serie}${String(n).padStart(9, '0')}100001234`);

test('corrigir o saldo muda o número sem virar entrada, saída ou perda, e fica no relatório', async () => {
  const l = loja();
  const p = l.prod({ nome: 'Ração' }, 10_000, 5000), v = l.prod({ nome: 'Vacina', controla_lote: 1 }, 6000, 5000, 'A', somaDiasIso(90));
  const antes = resultado(l.dono, hoje(), hoje());
  assert.deepEqual(estoque.corrigirSaldo(l.dono, { produto_id: p, saldo: 7000, motivo: 'contei na prateleira' }), { de: 10_000, para: 7000 });
  estoque.corrigirSaldo(l.dono, { produto_id: p, saldo: 0, motivo: 'contei na prateleira' });
  estoque.corrigirSaldo(l.dono, { produto_id: p, saldo: 12_000, motivo: 'contei na prateleira' });
  assert.equal(l.p(p).estoque, 12_000);
  assert.throws(() => estoque.corrigirSaldo(l.dono, { produto_id: p, saldo: 12_000, motivo: 'de novo' }), /já é esse/);
  assert.throws(() => estoque.corrigirSaldo(l.dono, { produto_id: p, saldo: 12_500, motivo: 'meio saco' }), /contado inteiro/);
  const lote = l.bd.valor('SELECT id FROM lotes WHERE produto_id = ?', v) as number;
  estoque.corrigirSaldo(l.dono, { produto_id: v, lotes: [{ lote_id: lote, quantidade: 4000 }], lote_novo: { lote: 'B', validade: somaDiasIso(200), quantidade: 5000 }, motivo: 'lote trocado' });
  assert.equal(l.p(v).estoque, 9000);
  assert.deepEqual(resultado(l.dono, hoje(), hoje()), antes);
  assert.equal(l.bd.valor(`SELECT COUNT(*) FROM movimentos WHERE tipo = 'correcao'`), 5);
  assert.equal(l.bd.valor(`SELECT COUNT(*) FROM auditoria WHERE acao = 'estoque.correcao'`), 4);
  assert.ok(verificar(l.bd).ok);
  l.conferir();
  // Quem só cuida do estoque precisa da senha de quem confere as diferenças.
  const a = await api(l.bd), c = await a.entrar(usuario(l.bd, 'Zeca Estoque', 'Estoquista').codigo);
  const r = await a.chamar('POST', '/estoque/corrigir', { produto_id: p, saldo: 1000, motivo: 'contei errado' }, c);
  assert.equal(r.status, 403);
  assert.equal(l.p(p).estoque, 12_000);
});

test('com nota fiscal exige tudo; sem nota entra simples e marcada', () => {
  const l = loja();
  const p = l.prod({ nome: 'Sal' }, 0, 5000);
  const itens = [{ produto_id: p, quantidade: 10_000, fator: 1000, valor: 50_000, acrescimo: 1000, desconto: 0 }] as any;
  const novo = [{ novo: { nome: 'Enxada', unidade: 'UN', preco: 9000 }, quantidade: 1000, fator: 1000, valor: 5000 }] as any;
  const base = { com_nota: true, chave: chaveDoMes(), numero: '77', serie: '1', emissao: hoje(), total_nota: 51_000, fornecedor: { nome: 'Distribuidora', doc: '11444777000161' }, itens };
  const tenta = (x: object) => () => compras.lancar(l.dono, { ...base, ...x } as any);
  assert.throws(() => compras.lancar(l.dono, { com_nota: true, itens: novo } as any), /chave de acesso.*número, série, data de emissão, fornecedor, CNPJ.*valor total da nota, NCM de “Enxada”/);
  assert.throws(tenta({ numero: '78' }), /O número não é o mesmo da chave/);
  assert.throws(tenta({ serie: '2' }), /A série/);
  assert.throws(tenta({ emissao: '2020-01-10' }), /mês da emissão/);
  assert.throws(tenta({ fornecedor: { nome: 'Outra', doc: '11222333000181' } }), /CNPJ do fornecedor/);
  assert.throws(tenta({ total_nota: 50_000 }), /somam R\$\s510,00/);
  assert.throws(tenta({ com_nota: false }), /tem chave de nota/);
  assert.throws(() => enviar(l.dono, { numero: '', fornecedor: 'x', itens: 1, total: 1, tela: {}, fotos: [], compra: { ...base, serie: '' } } as any), /falta: série/);
  assert.equal(l.bd.valor('SELECT COUNT(*) FROM compras'), 0);
  // Fornecedor sem CNPJ no cadastro: completa na hora.
  const f = l.bd.inserir('fornecedores', { nome: 'Distribuidora', busca: 'distribuidora', criado_em: hoje() });
  assert.throws(tenta({ fornecedor: null, fornecedor_id: f }), /CNPJ ou CPF/);
  tenta({ fornecedor: null, fornecedor_id: f, fornecedor_doc: '11.444.777/0001-61' })();
  assert.equal(l.bd.valor('SELECT doc FROM fornecedores WHERE id = ?', f), '11444777000161');
  // Produtor rural (CPF na chave) e nota avulsa da Fazenda (o CNPJ da chave é dela).
  tenta({ chave: chaveDoMes(5, '00052998224725', '920'), numero: '5', serie: '920', fornecedor: { nome: 'Seu Zé', doc: '52998224725' } })();
  tenta({ chave: chaveDoMes(6, '11222333000181', '890'), numero: '6', serie: '890', fornecedor: { nome: 'Dona Rita', doc: '39053344705' } })();
  const s = compras.lancar(l.dono, { com_nota: false, fornecedor: { nome: 'Ferreiro' }, itens } as any);
  assert.equal(l.bd.valor('SELECT sem_nota FROM compras WHERE id = ?', s.id ?? s), 1);
  assert.equal(l.p(p).estoque, 40_000);
  l.conferir();
});

test('devolver ao fornecedor pela nota de entrada: limites, lote, impostos, chave e volta ao cancelar', async () => {
  const l = loja();
  const p = l.prod({ nome: 'Vacina', controla_lote: 1 }, 5000, 5000, 'VELHO', somaDiasIso(30)), q = l.prod({ nome: 'Sal' }, 0, 5000);
  const itens = [{ produto_id: p, quantidade: 10_000, fator: 1000, valor: 50_000, acrescimo: 1000, desconto: 0, lote: 'NOVO', validade: somaDiasIso(200) }, { produto_id: q, quantidade: 4000, fator: 1000, valor: 8000 }] as any;
  const r = compras.lancar(l.dono, { com_nota: true, chave: chaveDoMes(), numero: '77', serie: '1', emissao: hoje(), total_nota: 59_000, fornecedor: { nome: 'Distribuidora', doc: '11444777000161' }, itens } as any);
  const id = (r as any).id ?? r;
  const [a, b] = l.bd.todos('SELECT id FROM compra_itens WHERE compra_id = ? ORDER BY id', id).map((x) => x.id as number);
  const f = new Fiscal(l.bd);
  const dev = (x: [number, number][], mais: object = {}) => f.devolverCompra(l.dono, id, { itens: x.map(([item_id, quantidade]) => ({ item_id, quantidade })), motivo: 'veio avariado', ...mais });
  assert.throws(() => dev([[a!, 4000]]), /endereço completo do fornecedor/);
  assert.equal(l.p(p).estoque, 15_000);
  const fornecedor = { logradouro: 'Rua B', numero: '10', bairro: 'Centro', municipio: 'Goiania', uf: 'GO', cep: '74000000', nome: 'NÃO MUDA' };
  const n = dev([[a!, 4000]], { fornecedor });
  assert.equal(l.bd.valor('SELECT nome FROM fornecedores WHERE doc = ?', '11444777000161'), 'Distribuidora');
  assert.equal(l.bd.valor(`SELECT quantidade FROM lotes WHERE produto_id = ? AND lote = 'NOVO'`, p), 6000);
  assert.equal(l.bd.valor(`SELECT quantidade FROM lotes WHERE produto_id = ? AND lote = 'VELHO'`, p), 5000);
  const c = montarNota(l.bd, lerConfig(l.bd), l.bd.um('SELECT * FROM notas WHERE id = ?', n)!);
  assert.deepEqual([c.finalidade_emissao, c.notas_referenciadas[0].chave_nfe, c.valor_produtos, c.valor_outras_despesas, c.items[0].valor_outras_despesas, c.valor_total], [4, chaveDoMes(), '200.00', '4.00', '4.00', '204.00']);
  assert.match(JSON.stringify(c), /NF 77.*veio avariado/);
  assert.throws(() => dev([[a!, 7000]]), /só dá para devolver 6 /);
  assert.throws(() => dev([[a!, 3000], [a!, 4000]]), /mais de uma vez/);
  assert.throws(() => compras.cancelar(l.dono, id, 'errada'), /Cancele antes a nota/);
  estoque.corrigirSaldo(l.dono, { produto_id: q, saldo: 1000, motivo: 'só tem um' });
  assert.throws(() => dev([[b!, 2000]]), /há só 1 /);
  assert.equal((await f.enviar(n)).status, 'autorizada');
  await f.cancelar(l.dono, n, 'fornecedor vai trocar aqui');
  assert.equal(l.p(p).estoque, 15_000);
  dev([[a!, 10_000]]);
  const s = compras.lancar(l.dono, { com_nota: false, fornecedor: { nome: 'Ferreiro' }, itens: [itens[1]] } as any) as any;
  assert.throws(() => f.devolverCompra(l.dono, s.id ?? s, { itens: [{ item_id: 3, quantidade: 1000 }], motivo: 'não serviu' }), /sem nota fiscal/);
  assert.ok(verificar(l.bd).ok);
  l.conferir();
});

test('movimentação do produto por período fecha a conta, e toda correção aparece no relatório com quem liberou', async () => {
  const l = loja();
  const p = l.prod({ nome: 'Ração', preco: 1000 }, 10_000, 5000), outro = l.prod({ nome: 'Sal' }, 5000, 5000);
  l.bd.destravar(() => l.bd.exec('UPDATE movimentos SET quando = ? WHERE produto_id = ?', `${somaDiasIso(-10)} 08:00:00`, p));
  vendas.finalizar(l.dono, { itens: [{ produto_id: p, quantidade: 3000 }], pagamentos: [{ forma: 'dinheiro', valor: 3000 }] });
  estoque.corrigirSaldo(l.dono, { produto_id: p, saldo: 9000, motivo: 'achei no fundo' });
  estoque.corrigirSaldo(l.dono, { produto_id: outro, saldo: 4000, motivo: 'contei de novo' });
  const m = estoque.movimentacao(l.dono, p, somaDiasIso(-3), hoje());
  assert.deepEqual([m.inicio, m.entrou, m.saiu, m.corrigido, m.fim, m.linhas.length], [10_000, 0, -3000, 2000, 9000, 2]);
  const antigo = estoque.movimentacao(l.dono, p, somaDiasIso(-20), somaDiasIso(-5));
  assert.deepEqual([antigo.inicio, antigo.entrou, antigo.fim], [0, 10_000, 10_000]);

  // Quem não vê relatórios enxerga a movimentação, mas não as mudanças de preço e cadastro.
  const a = await api(l.bd), c = await a.entrar(usuario(l.bd, 'Zeca Estoque', 'Estoquista').codigo);
  const semMudancas = await a.chamar('GET', `/produtos/${p}/movimentacao?de=${hoje()}&ate=${hoje()}`, undefined, c);
  assert.equal(semMudancas.status, 200);
  assert.equal(semMudancas.j.mudancas, null);
  const r = gerar(l.dono, 'correcoes_estoque', hoje(), hoje());
  assert.deepEqual(r.linhas.map((x) => [x.item, x.antes, x.depois, x.valor, x.detalhe]), [['Sal', '5 UN', '4 UN', '-1 UN', 'contei de novo'], ['Ração', '7 UN', '9 UN', '+2 UN', 'achei no fundo']]);
  assert.ok(r.linhas.every((x) => x.quem));
  assert.throws(() => l.bd.exec(`DELETE FROM trilha`));
  assert.throws(() => l.bd.exec(`DELETE FROM movimentos WHERE tipo = 'correcao'`));
});

test('estoquista vende como vendedor: envia ao caixa, acompanha o que mandou e vê só os próprios números', async () => {
  const l = loja();
  const cfg = lerConfig(l.bd);
  gravarConfig(l.bd, 'vendas', { ...cfg.vendas, aceite_caixa: true });
  const p = l.prod({ nome: 'Sal', preco: 1000 }, 10_000, 5000);
  const a = await api(l.bd), zeca = usuario(l.bd, 'Zeca', 'Estoquista'), c = await a.entrar(zeca.codigo);
  const r = await a.chamar('POST', '/vendas', { itens: [{ produto_id: p, quantidade: 2000 }], pagamentos: [{ forma: 'dinheiro', valor: 2000 }] }, c);
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(l.p(p).estoque, 10_000);
  assert.equal((await a.chamar('GET', '/aceites', undefined, c)).j.length, 1);
  assert.equal((await a.chamar('GET', '/comissoes', undefined, c)).status, 403);
  vendas.finalizar(l.dono, { itens: [{ produto_id: p, quantidade: 1000 }], pagamentos: [{ forma: 'dinheiro', valor: 1000 }] });
  const painel = (await a.chamar('GET', '/painel', undefined, c)).j;
  assert.deepEqual([painel.geral, painel.mes.total, painel.top, painel.formas], [false, 0, [], []]);
  assert.ok(painel.ritmo >= 0 && painel.ritmo <= 10_000);
});

test('no aceite o caixa só recebe: produto, desconto e cliente são de quem vendeu, e a edição precisa ser liberada', async () => {
  const l = loja();
  gravarConfig(l.bd, 'vendas', { ...lerConfig(l.bd).vendas, aceite_caixa: true });
  const p = l.prod({ nome: 'Sal', preco: 1000 }, 50_000, 5000), q = l.prod({ nome: 'Enxada', preco: 4000 }, 50_000, 5000), cli = l.cliente(), outro = l.cliente();
  const a = await api(l.bd);
  const [b, c, d] = [await a.entrar(usuario(l.bd, 'Bruno', 'Vendedor').codigo), await a.entrar(usuario(l.bd, 'Ana', 'Caixa').codigo), await a.entrar(101)];
  const itens = [{ produto_id: p, quantidade: 10_000 }, { produto_id: q, quantidade: 1000 }];
  const v = (await a.chamar('POST', '/vendas', { itens, cliente_id: cli, desconto: 500, entrega: { endereco: 'Fazenda' } }, b)).j.id;
  const lista = (await a.chamar('GET', '/aceites', undefined, c)).j[0];
  assert.deepEqual(lista.itens.map((i: any) => [i.nome, i.quantidade, i.unidade]), [['Sal', 10_000, 'UN'], ['Enxada', 1000, 'UN']]);
  const base = { pedido_id: v, itens, cliente_id: cli, desconto: 500, pagamentos: [{ forma: 'pix', valor: 13_500 }] };
  const muda = { retirar: { itens: [itens[0]] }, quantidade: { itens: [{ ...itens[0], quantidade: 9000 }, itens[1]] }, preco: { itens: [{ ...itens[0], preco: 900 }, itens[1]] }, desconto: { desconto: 400 }, cliente: { cliente_id: outro }, sem_cliente: { cliente_id: null }, frete: { frete: 100 } };
  // Vale para o caixa e também para o dono.
  for (const [k, x] of Object.entries(muda)) for (const quem of [c, d]) assert.notEqual((await a.chamar('POST', '/vendas', { ...base, ...x, pagamentos: [{ forma: 'pix', valor: 50_000 }] }, quem)).status, 200, k);
  assert.equal((await a.chamar('POST', '/vendas', { ...base, desconto: 400, pagamentos: [{ forma: 'pix', valor: 13_600 }] }, d)).j.codigo, 'SO_VENDEDOR');

  // O vendedor pede, o caixa libera, ele muda e manda de novo.
  assert.equal((await a.chamar('POST', `/vendas/${v}/pedir-edicao`, {}, b)).status, 200);
  assert.notEqual((await a.chamar('POST', `/vendas/${v}/pedir-edicao`, {}, b)).status, 200);
  assert.ok((await a.chamar('GET', '/aceites', undefined, c)).j[0].pediu_edicao);
  assert.match((await a.chamar('GET', '/avisos', undefined, c)).j.pendentes[0].texto, /liberar a edição/);
  assert.equal((await a.chamar('POST', `/vendas/${v}/recusar`, { motivo: 'tirar a enxada' }, c)).status, 200);
  assert.equal((await a.chamar('POST', '/vendas', base, c)).j.codigo, 'LIBERADA');
  assert.equal((await a.chamar('POST', '/vendas', { ...base, itens: [itens[0]], pagamentos: [], entrega: { endereco: 'Fazenda' } }, b)).status, 200);
  assert.equal((await a.chamar('GET', '/aceites', undefined, c)).j[0].pediu_edicao, null);
  const ok = await a.chamar('POST', '/vendas', { ...base, itens: [itens[0]], pagamentos: [{ forma: 'pix', valor: 9500 }] }, c);
  assert.equal(ok.status, 200, JSON.stringify(ok.j));
  const f = l.bd.um('SELECT * FROM vendas WHERE id = ?', v)!;
  assert.deepEqual([f.status, f.total, f.cliente_id, f.entrega_endereco], ['concluida', 9500, cli, 'Fazenda']);
  l.conferir();
});

test('preço, nome e descrição mudam direto da lista, só com autorização, e ficam registrados', async () => {
  const l = loja();
  const p = l.prod({ nome: 'Sal', preco: 1000 }, 5000, 500);
  const a = await api(l.bd);
  const perfil = (n: string) => l.bd.valor('SELECT permissoes FROM perfis WHERE nome = ?', n) as string;
  assert.ok(perfil('Gerente').includes('"produtos.preco"') && !perfil('Vendedor').includes('"produtos.preco"'));
  const vend = await a.entrar(usuario(l.bd, 'Bruno', 'Vendedor').codigo), auto = await a.entrar(usuario(l.bd, 'Vera', 'Vendedor', { ajustes: JSON.stringify({ mais: ['produtos.preco'], menos: [] }) }).codigo);
  const d = { nome: 'Sal grosso', indicacao: 'Para gado', preco: 1200 };
  assert.equal((await a.chamar('POST', `/produtos/${p}/rapido`, d, vend)).status, 403);
  assert.equal((await a.chamar('POST', `/produtos/${p}/rapido`, d, auto)).status, 200);
  assert.deepEqual([l.p(p).nome, l.p(p).indicacao, l.p(p).preco, l.p(p).estoque], ['Sal grosso', 'Para gado', 1200, 5000]);
  // Quem cadastra, mas perdeu a autorização de preço, não muda pelo cadastro completo.
  const est = await a.entrar(usuario(l.bd, 'Zeca', 'Estoquista', { ajustes: JSON.stringify({ mais: [], menos: ['produtos.preco'] }) }).codigo);
  const cad = { nome: 'Sal grosso', unidade: 'UN', indicacao: 'Para gado', codigo: l.p(p).codigo };
  assert.equal((await a.chamar('PUT', `/produtos/${p}`, { ...cad, preco: 900 }, est)).status, 403);
  assert.equal((await a.chamar('PUT', `/produtos/${p}`, { ...cad, preco: 1200, marca: 'Boa' }, est)).status, 200);
  assert.deepEqual(l.bd.todos(`SELECT acao FROM trilha WHERE produto_id = ? AND acao IN ('produto.preco','produto.nome','produto.indicacao')`, p).map((x) => x.acao).sort(), ['produto.indicacao', 'produto.nome', 'produto.preco']);
});

test('a tela de venda só envia, também para caixa e dono; quem recebe conclui pela fila', async () => {
  const l = loja();
  const p = l.prod({ nome: 'Sal', preco: 1000 }, 50_000, 500);
  const a = await api(l.bd), d = await a.entrar(101);
  const corpo = { itens: [{ produto_id: p, quantidade: 2000 }], pagamentos: [] as object[], chave: 'x1' };
  const r = (await a.chamar('POST', '/vendas', corpo, d)).j;
  assert.equal(r.aguardando, true);
  assert.deepEqual([l.p(p).estoque, l.bd.valor('SELECT status FROM vendas WHERE id = ?', r.id)], [50_000, 'aguardando']);
  // Nem quem enviou muda alguma coisa na hora de receber.
  const paga = (v: number) => [{ forma: 'dinheiro', valor: v }];
  assert.equal((await a.chamar('POST', '/vendas', { ...corpo, chave: 'x2', pedido_id: r.id, desconto: 100, pagamentos: paga(1900) }, d)).j.codigo, 'SO_VENDEDOR');
  // Liberou para si mesmo: edita, reenvia e recebe.
  await a.chamar('POST', `/vendas/${r.id}/recusar`, { motivo: 'quer mais um' }, d);
  assert.deepEqual([(await a.chamar('GET', '/aceites', undefined, d)).j.length, (await a.chamar('GET', '/aceites?meus=1', undefined, d)).j.length], [0, 1]);
  assert.equal((await a.chamar('POST', '/vendas', { ...corpo, chave: 'x3', pedido_id: r.id, itens: [{ produto_id: p, quantidade: 3000 }] }, d)).j.aguardando, true);
  const ok = (await a.chamar('POST', '/vendas', { ...corpo, chave: 'x4', pedido_id: r.id, itens: [{ produto_id: p, quantidade: 3000 }], pagamentos: paga(3000) }, d)).j;
  assert.deepEqual([ok.id, ok.aguardando, l.p(p).estoque], [r.id, undefined, 47_000]);
  // Não receber: cancela sem mexer em estoque nem em caixa.
  const n = (await a.chamar('POST', '/vendas', { ...corpo, chave: 'x5' }, d)).j.id;
  assert.equal((await a.chamar('POST', `/vendas/${n}/cancelar`, { motivo: 'cliente foi embora' }, d)).status, 200);
  assert.equal(l.p(p).estoque, 47_000);
  l.conferir();
});

test('trava de desconto: por produto em % e preço mínimo, geral da loja, e só o administrador libera', async () => {
  const l = loja();
  const sal = l.prod({ nome: 'Sal', preco: 10_000, desconto_max: 0 }, 90_000, 500), mil = l.prod({ nome: 'Milho', preco: 10_000, preco_min: 9_500 }, 90_000, 500), liv = l.prod({ nome: 'Corda', preco: 10_000 }, 90_000, 500);
  const bia = new Contexto(l.bd, usuario(l.bd, 'Bia', 'Vendedor', { desconto_max: 5000 }));
  const env = (c: Contexto, ids: number[], desconto: number, preco?: number) => vendas.enviarAoCaixa(c, { itens: ids.map((produto_id) => ({ produto_id, quantidade: 1000, preco })), desconto });
  const partes = (v: number) => l.bd.todos('SELECT desconto FROM venda_itens WHERE venda_id = ? ORDER BY id', v).map((x) => x.desconto);
  // O desconto cai só em quem aceita.
  assert.deepEqual(partes(env(bia, [sal, mil, liv], 2000)), [0, 500, 1500]);
  assert.throws(() => env(bia, [sal], 1), /Desconto acima do permitido: Sal não entra em desconto/);
  assert.throws(() => env(bia, [sal, mil], 501), /Milho preço mínimo de R\$\s95,00/);
  assert.deepEqual(partes(env(bia, [sal, mil], 500)), [0, 500]);
  // Baixar o preço do item não escapa da trava. Gerente não libera, administrador sim.
  const ger = usuario(l.bd, 'Gil', 'Gerente');
  assert.throws(() => vendas.finalizar(new Contexto(l.bd, ger), { itens: [{ produto_id: sal, quantidade: 1000, preco: 9_900 }], pagamentos: [{ forma: 'pix', valor: 9_900 }] }), /acima do permitido/);
  assert.throws(() => env(new Contexto(l.bd, bia.usuario, ger), [sal], 100), /não tem o acesso master/);
  const lib = env(new Contexto(l.bd, bia.usuario, l.dono.usuario), [sal], 100);
  assert.deepEqual(partes(lib), [100]);
  // Já liberada no envio: o caixa recebe sem pedir de novo.
  assert.ok(vendas.finalizar(new Contexto(l.bd, usuario(l.bd, 'Ana', 'Caixa')), { pedido_id: lib, itens: [{ produto_id: sal, quantidade: 1000 }], desconto: 100, pagamentos: [{ forma: 'pix', valor: 9_900 }] }));
  // Trava geral.
  gravarConfig(l.bd, 'vendas', { ...lerConfig(l.bd).vendas, desconto_maximo: 300 });
  assert.ok(env(bia, [liv], 300));
  assert.throws(() => env(bia, [liv], 301), /A loja trava em 3%/);
  // Mudar a trava fica registrado e respeita a autorização de preço.
  const a = await api(l.bd), d = await a.entrar(101);
  assert.equal((await a.chamar('POST', `/produtos/${liv}/rapido`, { nome: 'Corda', preco: 10_000, desconto_max: 1000, preco_min: 8000 }, d)).status, 200);
  assert.equal(l.bd.valor(`SELECT texto FROM trilha WHERE acao = 'produto.trava' AND produto_id = ?`, liv), 'Até 10%, mínimo de R$ 80,00');
  assert.notEqual((await a.chamar('POST', `/produtos/${liv}/rapido`, { nome: 'Corda', preco: 7000 }, d)).status, 200);
  assert.ok(verificar(l.bd).ok);
});

test('com o caixa fechado dá para vender, mas só recebe depois de abrir', async () => {
  const l = loja();
  const p = l.prod({ nome: 'Sal', preco: 1000 }, 9000, 500);
  const a = await api(l.bd), b = await a.entrar(usuario(l.bd, 'Bruno', 'Vendedor').codigo), d = await a.entrar(101);
  fechar(l.dono, { dinheiro: 10_000 }, '');
  const corpo = { itens: [{ produto_id: p, quantidade: 2000 }], pagamentos: [] as object[] };
  for (const quem of [b, d]) assert.equal((await a.chamar('POST', '/vendas', corpo, quem)).j.aguardando, true);
  const [v] = (await a.chamar('GET', '/aceites', undefined, d)).j;
  const recebe = () => a.chamar('POST', '/vendas', { ...corpo, pedido_id: v.id, pagamentos: [{ forma: 'dinheiro', valor: 2000 }] }, d);
  assert.equal((await recebe()).j.codigo, 'CAIXA_FECHADO');
  assert.deepEqual([l.p(p).estoque, l.bd.valor('SELECT status FROM vendas WHERE id = ?', v.id)], [9000, 'aguardando']);
  const cx = caixa.abrir(l.dono, 0);
  assert.equal((await recebe()).status, 200);
  assert.deepEqual([l.p(p).estoque, l.bd.valor('SELECT caixa_id FROM vendas WHERE id = ?', v.id)], [7000, cx]);
  l.conferir();
});

test('confirmação do vendedor: a lista só traz quem vende, e a venda enviada fica no nome escolhido', async () => {
  const l = loja();
  const p = l.prod({ preco: 1000 }, 9000, 500);
  const bruno = usuario(l.bd, 'Bruno', 'Vendedor'), fin = usuario(l.bd, 'Fábio', 'Financeiro');
  const a = await api(l.bd), c = await a.entrar(usuario(l.bd, 'Ana', 'Caixa').codigo), b = await a.entrar(bruno.codigo);
  const nomes = (await a.chamar('GET', '/vendedores?vende=1', undefined, c)).j.map((x: Linha) => x.nome);
  assert.deepEqual(nomes, ['Ana', 'Bruno', 'Dono']);
  assert.equal((await a.chamar('GET', '/vendedores?vende=1', undefined, b)).status, 403);
  const corpo = { itens: [{ produto_id: p, quantidade: 1000 }], pagamentos: [] };
  const v = (await a.chamar('POST', '/vendas', { ...corpo, vendedor_id: bruno.id }, c)).j.id;
  assert.equal(l.bd.valor('SELECT vendedor_id FROM vendas WHERE id = ?', v), bruno.id);
  // O vendedor não lança no nome de outro sem a senha dele.
  assert.equal((await a.chamar('POST', '/vendas', { ...corpo, vendedor_id: fin.id }, b)).status, 403);
});

test('lembrete dos boletos: na hora de cada um, só com boleto em aberto, adia e para quando já enviou', async () => {
  const l = loja();
  const ana = new Contexto(l.bd, usuario(l.bd, 'Ana', 'Caixa'));
  const as = (h: string) => lembreteBoletos(ana, `${hoje()} ${h}:00`);
  marcarHora(ana, '15:00');
  assert.equal(as('15:30'), null); // sem boleto, não incomoda
  const forn = l.bd.inserir('fornecedores', { nome: 'Nutri', busca: 'nutri', criado_em: hoje() });
  const t = l.bd.inserir('titulos', { tipo: 'pagar', descricao: 'Boleto Nutri', fornecedor_id: forn, valor: 25_000, vencimento: hoje(), emissao: hoje(), criado_em: hoje() });
  assert.equal(as('14:59'), null);
  assert.deepEqual(as('15:00'), { hora: '15:00', n: 1, total: 25_000 });
  assert.equal(lembreteBoletos(l.dono, `${hoje()} 16:00:00`), null); // cada pessoa marca o seu
  assert.throws(() => marcarHora(ana, '25:00'), /hora/);
  responderLembrete(ana);
  assert.equal(as('18:00'), null);
  marcarHora(ana, '15:00'); // marcar de novo religa
  l.bd.exec('UPDATE lembretes_boletos SET adiado_ate = ?', `${hoje()} 15:10:00`);
  assert.deepEqual([as('15:09'), as('15:10')?.n], [null, 1]);
  l.bd.exec(`UPDATE titulos SET status = 'pago', pago = valor WHERE id = ?`, t);
  assert.equal(as('16:00'), null);
  const a = await api(l.bd), v = await a.entrar(usuario(l.bd, 'Bruno', 'Vendedor').codigo);
  assert.equal((await a.chamar('PUT', '/pagar/lembrete', { hora: '10:00' }, v)).status, 403);
  assert.equal((await a.chamar('GET', '/avisos', undefined, v)).j.boletos, null);
});

test('caixinha do que já foi pedido: marca, desmarca, guarda urgência e recado, e só quem compra mexe', async () => {
  const l = loja();
  const p = l.prod({ nome: 'Sal' }, 0, 500), q = l.prod({ nome: 'Milho' }, 0, 500);
  const vivo = (id: number) => l.bd.um(`SELECT status, quantidade, urgente, obs, pedido_por FROM pedidos_estoque WHERE produto_id = ? AND status IN ('sinalizado','pedido')`, id);
  estoque.sinalizar(l.dono, { produto_id: p, quantidade: 5000, urgente: true, obs: 'cliente esperando' });
  estoque.marcarPedido(l.dono, { produto_id: p, quantidade: 5000, pedido: true });
  assert.deepEqual({ ...vivo(p) }, { status: 'pedido', quantidade: 5000, urgente: 1, obs: 'cliente esperando', pedido_por: l.dono.usuario.id });
  estoque.marcarPedido(l.dono, { produto_id: p, quantidade: 5000, pedido: false });
  assert.deepEqual([vivo(p)!.status, vivo(p)!.pedido_por], ['sinalizado', null]);
  // Direto do estoque baixo, sem ter sinalizado antes.
  estoque.marcarPedido(l.dono, { produto_id: q, quantidade: 8000, pedido: true });
  assert.deepEqual([vivo(q)!.status, vivo(q)!.quantidade], ['pedido', 8000]);
  assert.throws(() => estoque.marcarPedido(new Contexto(l.bd, usuario(l.bd, 'Bruno', 'Vendedor')), { produto_id: q, quantidade: 1, pedido: false }));
});

test('contas: cadastrar a pagar e a receber, com empresa nova, parcelas, boleto do cliente, alterar e excluir', async () => {
  const l = loja();
  const a = await api(l.bd), d = await a.entrar(l.dono.usuario.codigo), v = await a.entrar(usuario(l.bd, 'Bruno', 'Vendedor').codigo);
  const cat = (n: string) => l.bd.valor('SELECT id FROM categorias_fin WHERE nome = ?', n);
  const nova = (x: object) => a.chamar('POST', '/titulos', { vencimento: somaDias(hoje(), 10), valor: 10_000, ...x }, d);
  const conta = (id: number) => l.bd.um('SELECT * FROM titulos WHERE id = ?', id)!;
  const pagar = { tipo: 'pagar', descricao: 'Conta de luz', categoria_id: cat('Energia, água e internet') };
  assert.equal((await a.chamar('POST', '/titulos', { ...pagar, vencimento: hoje(), valor: 1 }, v)).status, 403);
  // Empresa nova nasce uma vez só, mesmo escrita diferente.
  const p1 = (await nova({ ...pagar, empresa: 'Celpe Energia', recorrente: true })).j.id, p2 = (await nova({ ...pagar, empresa: ' celpe energia' })).j.id;
  assert.ok(conta(p1).fornecedor_id); assert.equal(conta(p1).fornecedor_id, conta(p2).fornecedor_id);
  assert.notEqual((await nova({ ...pagar, categoria_id: cat('Outras receitas') })).status, 200);
  // Conta mensal: desfazer e pagar de novo não cria duas do mês seguinte.
  const quita = { principal: 10_000, forma: 'pix', data: hoje() };
  const mensais = () => l.bd.valor(`SELECT COUNT(*) FROM titulos WHERE recorrente = 1 AND fornecedor_id = ?`, conta(p1).fornecedor_id);
  for (const u of ['baixar', 'estornar', 'baixar']) assert.equal((await a.chamar('POST', `/titulos/${p1}/${u}`, u === 'baixar' ? quita : {}, d)).status, 200);
  assert.equal(mensais(), 2);
  // A receber de cliente, em parcelas, com um boleto para cada.
  const cli = l.bd.inserir('clientes', { nome: 'José', busca: 'jose', doc: '52998224725', criado_em: hoje() }), sem = l.bd.inserir('clientes', { nome: 'Sem doc', busca: 'sem doc', criado_em: hoje() });
  const receber = { tipo: 'receber', descricao: 'Aluguel do pulverizador', categoria_id: cat('Outras receitas'), boleto: true };
  const antes = l.bd.valor('SELECT COUNT(*) FROM titulos');
  const ruim = await nova({ ...receber, cliente_id: sem, parcelas: 2 });
  assert.match(ruim.j.erro, /CPF/); assert.equal(l.bd.valor('SELECT COUNT(*) FROM titulos'), antes); // sem CPF, nada fica pela metade
  const r = (await nova({ ...receber, cliente_id: cli, parcelas: 3 })).j;
  assert.equal(r.boletos.length, 3);
  await new Promise((ok) => setTimeout(ok, 50));
  assert.equal(l.bd.valor(`SELECT COUNT(*) FROM boletos WHERE cliente_id = ? AND status = 'registrado'`, cli), 3);
  assert.match((await a.chamar('PUT', `/titulos/${r.id}`, { valor: 5_000 }, d)).j.erro, /boleto/);
  assert.equal((await a.chamar('PUT', `/titulos/${r.id}`, { descricao: 'Aluguel do trator' }, d)).status, 200);
  assert.equal((await a.chamar('PUT', `/titulos/${p2}`, { valor: 12_345, vencimento: hoje() }, d)).status, 200);
  assert.deepEqual([conta(r.id).descricao, conta(p2).valor, conta(p2).vencimento], ['Aluguel do trator', 12_345, hoje()]);
  assert.equal((await a.chamar('POST', `/titulos/${r.id}/cancelar`, {}, d)).status, 200);
  await a.chamar('GET', '/boletos', undefined, d);
  assert.equal(l.bd.valor('SELECT status FROM boletos WHERE titulo_id = ?', r.id) as unknown, 'cancelando');
});

test('desativar pelas telas de alterar: grava junto, fica na auditoria, exige permissão e espera a venda do caixa', async () => {
  const l = loja();
  const p = l.prod({ nome: 'Cabresto', preco: 1000 }, 5000);
  const a = await api(l.bd), d = await a.entrar(l.dono.usuario.codigo);
  const rapido = (x: object, c = d) => a.chamar('POST', `/produtos/${p}/rapido`, { nome: 'Cabresto', preco: 1000, ...x }, c);
  const conta = (acao: string) => l.bd.valor('SELECT COUNT(*) FROM auditoria WHERE acao = ?', acao);
  // Só com permissão de preço, muda o preço e não a situação.
  const u = usuario(l.bd, 'Preço', 'Vendedor');
  l.bd.exec('UPDATE usuarios SET ajustes = ? WHERE id = ?', JSON.stringify({ mais: ['produtos.preco'], menos: [] }), u.id);
  const s = await a.entrar(u.codigo);
  assert.equal((await rapido({ preco: 1100 }, s)).status, 200);
  assert.equal((await rapido({ preco: 1500, ativo: false }, s)).status, 403);
  assert.deepEqual([l.p(p).ativo, l.p(p).preco], [1, 1100]); // recusado por inteiro
  // Com venda esperando o caixa, não desativa.
  const v = vendas.enviarAoCaixa(l.dono, { itens: [{ produto_id: p, quantidade: 1000 }] });
  assert.match((await rapido({ ativo: false })).j.erro, /esperando o caixa/);
  vendas.cancelar(l.dono, (v as any).id ?? v, 'Teste');
  assert.equal((await rapido({ preco: 1200, ativo: false })).status, 200);
  assert.deepEqual([l.p(p).ativo, l.p(p).preco, l.p(p).estoque, conta('produto.desativado')], [0, 1200, 5000, 1]);
  assert.equal((await a.chamar('GET', '/produtos?q=cabresto', undefined, d)).j.itens.length, 0);
  assert.equal((await a.chamar('GET', '/produtos?q=cabresto&inativos=1', undefined, d)).j.itens.length, 1);
  // Cadastro completo: salvar sem falar da situação não reativa; pedindo, reativa.
  const base = { nome: 'Cabresto', unidade: 'UN', preco: 1200 };
  assert.equal((await a.chamar('PUT', `/produtos/${p}`, base, d)).status, 200);
  assert.equal(l.p(p).ativo, 0);
  assert.equal((await a.chamar('PUT', `/produtos/${p}`, { ...base, ativo: 1 }, d)).status, 200);
  assert.deepEqual([l.p(p).ativo, conta('produto.reativado')], [1, 1]);
});

test('abrir o caixa com troco: suprimento registrado, separado do que já estava na gaveta', async () => {
  const l = loja();
  l.bd.exec("UPDATE caixas SET fechado_em = aberto_em"); // a loja de teste já nasce com o caixa do dono aberto
  const a = await api(l.bd), ana = await a.entrar(usuario(l.bd, 'Ana', 'Caixa').codigo);
  const abre = (x: object) => a.chamar('POST', '/caixa/abrir', x, ana);
  assert.notEqual((await abre({ valor: 0, troco: -1 })).status, 200);
  assert.equal(l.bd.valor('SELECT COUNT(*) FROM caixas WHERE fechado_em IS NULL'), 0);
  const id = (await abre({ valor: 2_000, troco: 15_000 })).j.id;
  assert.deepEqual({ ...l.bd.um('SELECT tipo, forma, valor, obs FROM caixa_movimentos WHERE caixa_id = ?', id)! }, { tipo: 'suprimento', forma: 'dinheiro', valor: 15_000, obs: 'Troco' });
  assert.equal(l.bd.valor('SELECT abertura FROM caixas WHERE id = ?', id), 2_000);
  assert.equal((await a.chamar('POST', '/caixa/fechar', { contagem: { dinheiro: 17_000 } }, ana)).status, 200);
  assert.equal(l.bd.valor('SELECT diferenca FROM caixas WHERE id = ?', id), 0); // não conta em dobro
  const sem = (await abre({ valor: 5_000 })).j.id; // sem troco, nenhum lançamento
  assert.equal(l.bd.valor('SELECT COUNT(*) FROM caixa_movimentos WHERE caixa_id = ?', sem), 0);
});
