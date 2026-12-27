import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hoje, somaDiasIso } from './datas.ts';
import { gravarConfig, lerConfig } from '../server/config.ts';
import * as compras from '../server/servicos/compras.ts';
import { Fiscal, Focus, montarNota } from '../server/servicos/fiscal.ts';
import { RELATORIOS, gerar, painel, resultado } from '../server/servicos/relatorios.ts';
import * as vendas from '../server/servicos/vendas.ts';
import { loja } from './ajuda.ts';

const CHAVE = '51261211222333000181550010000012341000012345';
const XML = `<?xml version="1.0"?><nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe${CHAVE}" versao="4.00"><ide><nNF>1234</nNF><serie>1</serie><dhEmi>2026-12-20T10:00:00-04:00</dhEmi></ide>
<emit><CNPJ>11444777000161</CNPJ><xNome>Distribuidora &amp; Cia</xNome><enderEmit><xMun>Cuiaba</xMun><UF>MT</UF></enderEmit><IE>999</IE></emit><dest><CNPJ>11222333000181</CNPJ></dest>
<det nItem="1"><prod><cProd>R25</cProd><cEAN>7891000315507</cEAN><xProd>RACAO FARDO</xProd><NCM>23091000</NCM><uCom>FD</uCom><qCom>10.0000</qCom><vProd>1000.00</vProd><vFrete>50.00</vFrete></prod><imposto><ICMS><ICMS10><orig>0</orig><vICMSST>30.00</vICMSST></ICMS10></ICMS><IPI><IPITrib><vIPI>20.00</vIPI></IPITrib></IPI></imposto></det>
<det nItem="2"><prod><cProd>VAC</cProd><cEAN>SEM GTIN</cEAN><xProd>VACINA</xProd><NCM>30024200</NCM><uCom>FR</uCom><qCom>5</qCom><vProd>200.00</vProd><rastro><nLote>ab1</nLote><qLote>5</qLote><dVal>2028-05-31</dVal></rastro></prod><imposto/></det>
<total><ICMSTot><vNF>1300.00</vNF></ICMSTot></total><cobr><dup><nDup>001</nDup><dVenc>2027-01-20</dVenc><vDup>650.00</vDup></dup><dup><nDup>002</nDup><dVenc>2027-02-20</dVenc><vDup>650.00</vDup></dup></cobr></infNFe></NFe><protNFe/></nfeProc>`;

test('XML do fornecedor: lê, converte fardo em unidades, rateia custo e gera contas', () => {
  const l = loja();
  const racao = l.prod({ nome: 'Ração 10 un', ean: '7891000315507' });
  const n = compras.lerXml(l.dono, XML);
  assert.equal(n.fornecedor.nome, 'Distribuidora & Cia');
  assert.equal(n.itens[0]!.produto_id, racao);
  assert.equal(n.itens[0]!.acrescimo, 10_000);
  assert.deepEqual([n.itens[1]!.lote, n.itens[1]!.validade, n.itens[1]!.ean], ['ab1', '2028-05-31', null]);
  const lancar = () => compras.lancar(l.dono, {
    fornecedor: n.fornecedor, chave: n.chave, numero: n.numero, parcelas: n.parcelas, xml: XML,
    itens: n.itens.map((i) => ({ ...i, codigo_fornecedor: i.codigo, fator: i.n === 1 ? 10_000 : 1000, novo: i.produto_id ? null : { nome: i.nome, unidade: 'FR', controla_lote: true, ncm: i.ncm } })),
  });
  lancar();
  assert.equal(l.p(racao).estoque, 100_000); // 10 fardos x 10
  assert.equal(l.p(racao).custo4, 110_000); // R$ 1.100 / 100 = R$ 11,00
  assert.equal(l.bd.valor(`SELECT SUM(valor) FROM titulos WHERE tipo='pagar'`), 130_000);
  assert.throws(lancar, /já foi lançada/);
  assert.throws(() => compras.lerXml(l.dono, XML), /já foi lançada/);
  const id = l.bd.valor('SELECT id FROM compras');
  compras.cancelar(l.dono, id, 'nota errada');
  assert.equal(l.p(racao).estoque, 0);
  const de_novo = compras.lerXml(l.dono, XML); // cancelada pode ser relançada e já lembra o vínculo e o fator
  assert.equal(de_novo.itens[0]!.fator, 10_000);
  l.conferir();
});
test('XML malicioso ou de outra coisa é recusado', () => {
  const l = loja();
  assert.throws(() => compras.lerXml(l.dono, '<!DOCTYPE x [<!ENTITY a "b">]><x>&a;</x>'), /não permitido/);
  assert.throws(() => compras.lerXml(l.dono, '<html><body>nada</body></html>'), /não é um XML de NF-e/);
});
test('custo médio ponderado e código automático', () => {
  const l = loja();
  const a = l.prod({}, 10_000, 100_000);
  compras.lancar(l.dono, { fornecedor: { nome: 'F' }, itens: [{ produto_id: a, quantidade: 10_000, valor: 20_000 }] });
  assert.equal(l.p(a).custo4, 150_000);
  assert.equal(l.p(a).ultimo_custo4, 200_000);
});
test('importação: simular não grava; erro em uma linha não estraga as outras', () => {
  const l = loja();
  const linhas = [{ codigo: '900', nome: 'Um', categoria: 'Nova', preco: 100, estoque: 5000, custo4: 5000 }, { codigo: '901', nome: 'Dois', categoria: 'So do erro', ncm: '12' }, { codigo: '902', nome: 'Três', preco: 200 }];
  assert.deepEqual(compras.importarProdutos(l.dono, linhas, true).novos, 2);
  assert.equal(l.bd.valor('SELECT COUNT(*) FROM produtos'), 0);
  const r = compras.importarProdutos(l.dono, linhas, false);
  assert.deepEqual([r.novos, r.erros.length, r.erros[0]!.linha], [2, 1, 3]);
  assert.equal(l.bd.valor(`SELECT COUNT(*) FROM categorias WHERE nome='So do erro'`), 0);
  assert.equal(compras.importarProdutos(l.dono, linhas, false).atualizados, 2);
  assert.equal(l.bd.valor(`SELECT estoque FROM produtos WHERE codigo='900'`), 5000);
});

function vendaFiscal(l: ReturnType<typeof loja>) {
  const cli = l.cliente({ nome: 'Fazenda', doc: '52998224725', logradouro: 'Estrada', numero: '1', bairro: 'Rural', municipio: 'Goiania', uf: 'GO', cep: '74000000' });
  const a = l.prod({ nome: 'A', preco: 333 }, 9000);
  const b = l.prod({ nome: 'B', preco: 1000, unidade: 'KG', fracionado: 1 }, 9000);
  return vendas.finalizar(l.dono, { cliente_id: cli, itens: [{ produto_id: a, quantidade: 3000 }, { produto_id: b, quantidade: 1255 }], desconto: 101, frete: 500, pagamentos: [{ forma: 'pix', valor: 999 + 1255 - 101 + 500 }] });
}
test('nota: soma dos itens fecha com o total e CFOP muda fora do estado', () => {
  const l = loja();
  const v = vendaFiscal(l);
  const soma = (c: any, k: string) => Math.round(c.items.reduce((s: number, i: any) => s + Number(i[k] ?? 0), 0) * 100);
  const nf = montarNota(l.bd, lerConfig(l.bd), { modelo: '55', finalidade: 'venda', venda_id: v });
  assert.equal(soma(nf, 'valor_bruto') - soma(nf, 'valor_desconto') + soma(nf, 'valor_frete'), Math.round(nf.valor_total * 100));
  assert.equal(nf.items[0].cfop, '6102');
  assert.equal(nf.local_destino, 2);
  const nfc = montarNota(l.bd, lerConfig(l.bd), { modelo: '65', finalidade: 'venda', venda_id: v });
  assert.equal(nfc.items[0].cfop, '5102');
  assert.equal(nfc.formas_pagamento[0].forma_pagamento, '20');
  assert.match(nfc.data_emissao, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d-0\d:00$/);
});
test('cadastro fiscal incompleto explica o que falta', () => {
  const l = loja();
  const a = l.prod({ nome: 'Sem dados', ncm: null, perfil_fiscal_id: null }, 1000);
  const v = vendas.finalizar(l.dono, { itens: [{ produto_id: a, quantidade: 1000 }], pagamentos: [{ forma: 'dinheiro', valor: 1000 }] });
  assert.throws(() => new Fiscal(l.bd).criar(l.dono, v, '65'), /sem NCM.*sem grupo de tributação/);
});

test('Focus: queda de internet mantém na fila, reenvio não duplica, cancelamento libera a venda', async () => {
  const l = loja();
  gravarConfig(l.bd, 'fiscal', { ...lerConfig(l.bd).fiscal, provedor: 'focus', token: 'tok' });
  let modo: 'fora' | 'chegou' | 'ok' = 'fora';
  const chamadas: string[] = [];
  const falso = (async (url: string, o: RequestInit) => {
    chamadas.push(`${o.method} ${new URL(url).pathname}`);
    assert.equal((o.headers as any)?.authorization ?? 'Basic dG9rOg==', 'Basic dG9rOg==');
    if (modo === 'fora') throw new TypeError('fetch failed');
    if (url.endsWith('.xml')) return new Response('<nfe/>');
    if (o.method === 'DELETE') return Response.json({ status: 'cancelado', mensagem_sefaz: 'ok' });
    if (o.method === 'GET' && modo === 'ok') return Response.json({ codigo: 'nao_encontrado' }, { status: 404 });
    return Response.json({ status: 'autorizado', numero: '7', serie: '1', chave_nfe: `NFe${CHAVE}`, caminho_danfe: '/d.html', caminho_xml_nota_fiscal: '/n.xml', qrcode_url: 'http://q' });
  }) as unknown as typeof fetch;
  const f = new Fiscal(l.bd, (_n, amb, tok) => new Focus(amb, tok, falso));
  const v = vendaFiscal(l);
  const id = f.criar(l.dono, v, '65');
  let n = await f.enviar(id);
  assert.equal(n.status, 'pendente');
  assert.match(n.mensagem, /reenviada automaticamente/);
  modo = 'chegou'; // a SEFAZ tinha autorizado, só a resposta se perdeu
  await f.processarFila();
  n = l.bd.um('SELECT * FROM notas WHERE id=?', id)!;
  assert.deepEqual([n.status, n.chave, n.xml, n.url_danfe], ['autorizada', CHAVE, '<nfe/>', 'https://homologacao.focusnfe.com.br/d.html']);
  assert.equal(chamadas.filter((c) => c.startsWith('POST')).length, 1);
  assert.throws(() => f.criar(l.dono, v, '65'), /já tem nota/);
  assert.throws(() => vendas.cancelar(l.dono, v, 'desistiu'), /Cancele a nota/);
  await assert.rejects(f.cancelar(l.dono, id, 'curta'), /15 a 255/);
  modo = 'ok';
  await f.cancelar(l.dono, id, 'cliente desistiu da compra');
  vendas.cancelar(l.dono, v, 'desistiu');
  l.conferir();
});
test('nota de devolução referencia a original', async () => {
  const l = loja();
  const f = new Fiscal(l.bd);
  const v = vendaFiscal(l);
  const orig = await f.enviar(f.criar(l.dono, v, '65'));
  assert.equal(orig.status, 'autorizada');
  assert.match(orig.mensagem, /não tem valor fiscal/);
  const item = l.bd.um('SELECT id FROM venda_itens WHERE venda_id=?', v)!.id;
  const d = vendas.devolverVenda(l.dono, { venda_id: v, itens: [{ item_id: item, quantidade: 1000, volta_estoque: true }], destino: 'credito', motivo: 'defeito' });
  const corpo = montarNota(l.bd, lerConfig(l.bd), { modelo: '55', finalidade: 'devolucao', venda_id: v, devolucao_id: d.id });
  assert.equal(corpo.finalidade_emissao, 4);
  assert.equal(corpo.items[0].cfop, '2202');
  assert.equal(corpo.notas_referenciadas[0].chave_nfe, orig.chave);
});
test('todos os relatórios rodam e o resultado bate com a venda', () => {
  const l = loja();
  const v = vendaFiscal(l);
  for (const id of Object.keys(RELATORIOS)) assert.ok(Array.isArray(gerar(l.dono, id, somaDiasIso(-30), hoje()).linhas), id);
  assert.equal(gerar(l.dono, 'vendas_dia', hoje(), hoje()).linhas[0]!.total, l.bd.valor('SELECT total FROM vendas WHERE id=?', v));
  assert.equal(resultado(l.dono, hoje(), hoje()).liquida, 2653);
  assert.equal(painel(l.dono).hoje.total, 2653);
  assert.throws(() => gerar(l.dono, 'constructor', hoje(), hoje()), /não encontrado/);
});
