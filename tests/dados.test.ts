import assert from 'node:assert/strict';
import { test } from 'node:test';
import { strToU8, zipSync } from 'fflate';
import { criarApp } from '../server/app.ts';
import { Contexto } from '../server/nucleo.ts';
import { exportar, importarContas } from '../server/servicos/dados.ts';
import { CAMPOS, casarColunas, lerDoc, lerLinhas, type TipoDado } from '../shared/planilha.ts';
import { lerXlsx, paraXlsx } from '../shared/xlsx.ts';
import { loja, usuario } from './ajuda.ts';

const ida = (tipo: TipoDado, l: any[]) => {
  const cols = CAMPOS[tipo].filter((c) => c.so !== 'importar');
  const tab = lerXlsx(paraXlsx(tipo, cols, l.map((x) => cols.map((c) => x[c.k]))));
  return lerLinhas(tipo, tab, casarColunas(tipo, tab[0]!));
};
async function api(l: ReturnType<typeof loja>, quem = 'dono') {
  const { app } = await criarApp(l.bd);
  const f = async (url: string, corpo: unknown, cookie = '') => { const r = await app.inject({ method: 'POST', url: `/api${url}`, headers: { 'x-app': '1', cookie }, payload: corpo as any }); return { status: r.statusCode, j: r.json(), cookie: r.headers['set-cookie']?.toString().split(';')[0] ?? '' }; };
  const { cookie } = await f('/entrar', { codigo: quem, senha: 'senha-forte' });
  return (url: string, corpo: unknown) => f(url, corpo, cookie);
}

test('planilha: ida e volta sem perder código de barras, centavos, data nem acento', () => {
  const l = [{ codigo: '007', ean: '7891000100103', nome: 'Ração & "Cão" <10 kg>', preco: 123_456, custo4: 1_234_567, estoque: 1_250, validade: '2027-02-28', lote: '=1+1' }];
  const [r] = ida('produtos', l);
  assert.deepEqual({ ...r }, l[0]);
});

test('planilha feita no Excel: texto compartilhado, número, data, célula pulada e CPF sem o zero', () => {
  const x = (s: string) => strToU8(s);
  const z = zipSync({
    'xl/workbook.xml': x('<workbook xmlns:r="r"><sheets><sheet name="A" sheetId="1" r:id="rId7"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': x('<Relationships><Relationship Id="rId7" Target="worksheets/sheet3.xml"/></Relationships>'),
    'xl/sharedStrings.xml': x('<sst><si><t>Nome</t></si><si><r><t>Zé </t></r><r><t>da Silva</t></r></si><si><t>CPF</t></si><si><t>Nascimento</t></si><si><t>Limite</t></si></sst>'),
    'xl/styles.xml': x('<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>'),
    'xl/worksheets/sheet3.xml': x('<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c><c r="E1" t="s"><v>4</v></c></row><row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2"><v>1234567890</v></c><c r="C2" s="1"/><c r="D2" s="1"><v>36526</v></c><c r="E2"><v>1500.5</v></c></row></sheetData></worksheet>'),
  });
  const tab = lerXlsx(z);
  assert.deepEqual(tab[1], ['Zé da Silva', '1234567890', '', '01/01/2000', '1500,5']);
  assert.deepEqual(lerLinhas('clientes', tab, casarColunas('clientes', tab[0]!)), [{ nome: 'Zé da Silva', doc: '01234567890', nascimento: '2000-01-01', limite: 150_050 }]);
  assert.equal(lerDoc('12.345'), '12345');
  assert.throws(() => lerXlsx(x('isto não é planilha')), /Não foi possível abrir/);
});

test('exportar de uma loja e importar em outra: clientes, produtos com embalagem e contas', async () => {
  const a = loja();
  a.bd.inserir('clientes', { nome: 'João Souza', busca: 'joao souza', doc: '52998224725', telefone: '65999990000', limite: 50_000, criado_em: '2026-01-01 00:00:00' });
  a.bd.inserir('clientes', { nome: 'Sem Documento', busca: 'sem documento', criado_em: '2026-01-01 00:00:00' });
  a.prod({ nome: 'Milho', codigo: '55', unidade: 'KG', fracionado: true, preco: 250, embalagens: [{ nome: 'Saco 25 kg', unidade: 'SC', fator: 25_000, preco: 5_500, ean: '7891000100103' }, { nome: 'Saco 50 kg', unidade: 'SC', fator: 50_000, preco: null, ean: null }] }, 100_500, 15_000);
  const forn = a.bd.inserir('fornecedores', { nome: 'Agro Norte', doc: '11222333000181', busca: 'agro norte', criado_em: '2026-01-01 00:00:00' });
  const cat = (n: string) => a.bd.valor('SELECT id FROM categorias_fin WHERE nome = ?', n);
  const t = { emissao: '2026-01-01', criado_em: '2026-01-01 00:00:00' };
  a.bd.inserir('titulos', { ...t, tipo: 'pagar', fornecedor_id: forn, categoria_id: cat('Outras despesas'), descricao: 'Ração', documento: '900', parcela: '1/2', vencimento: '2027-01-10', valor: 100_000, pago: 30_000 });
  a.bd.inserir('titulos', { ...t, tipo: 'receber', cliente_id: 1, categoria_id: cat('Venda a prazo'), descricao: 'Venda 9', documento: '9', vencimento: '2027-01-15', valor: 7_550 });
  a.bd.inserir('titulos', { ...t, tipo: 'receber', cliente_id: 1, categoria_id: cat('Venda a prazo'), descricao: 'Venda 8', documento: '8', vencimento: '2026-01-15', valor: 1_000, pago: 1_000, status: 'pago' });
  const arquivo = (tipo: TipoDado, tudo = false) => ida(tipo, exportar(a.dono, tipo, tudo));
  assert.equal(arquivo('receber').length, 1);
  assert.equal(a.bd.valor(`SELECT COUNT(*) FROM auditoria WHERE acao = 'dados.exportar'`), 1);

  const b = loja();
  const chamar = await api(b);
  // Conta a receber antes dos clientes: erro que diz o que fazer.
  assert.match(importarContas(b.dono, 'receber', arquivo('receber'), true).erros[0]!.erro, /CPF ou CNPJ|Importe os clientes/);
  for (const tipo of ['clientes', 'produtos'] as const) {
    const linhas = arquivo(tipo);
    const teste = (await chamar(`/${tipo}/importar`, { simular: true, linhas })).j;
    assert.deepEqual([teste.erros, teste.novos], [[], linhas.length]);
    assert.equal(b.bd.valor(`SELECT COUNT(*) FROM ${tipo}`), 0);
    await chamar(`/${tipo}/importar`, { simular: false, linhas });
    const de_novo = (await chamar(`/${tipo}/importar`, { simular: false, linhas })).j;
    assert.deepEqual([de_novo.novos, de_novo.atualizados], [0, linhas.length]);
  }
  const milho = b.bd.um(`SELECT * FROM produtos WHERE codigo = '55'`)!;
  assert.deepEqual([milho.nome, milho.unidade, milho.fracionado, milho.preco, milho.estoque, milho.custo4], ['Milho', 'KG', 1, 250, 100_500, 15_000]);
  assert.deepEqual(b.bd.todos('SELECT nome, unidade, fator, preco, ean FROM produto_embalagens ORDER BY fator').map((x) => Object.values(x)), [['Saco 25 kg', 'SC', 25_000, 5_500, '7891000100103'], ['Saco 50 kg', 'SC', 50_000, null, null]]);
  for (const tipo of ['pagar', 'receber'] as const) {
    const linhas = arquivo(tipo, true);
    const r1 = importarContas(b.dono, tipo, linhas, false);
    assert.deepEqual([r1.erros, r1.novos, r1.pulados], [[], 1, tipo === 'pagar' ? 0 : 1]);
    const r2 = importarContas(b.dono, tipo, linhas, false);
    assert.deepEqual([r2.novos, r2.atualizados], [0, 1]);
  }
  const p = b.bd.um(`SELECT t.*, f.nome AS fornecedor FROM titulos t JOIN fornecedores f ON f.id = t.fornecedor_id WHERE t.tipo = 'pagar'`)!;
  assert.deepEqual([p.valor, p.pago, p.vencimento, p.parcela, p.fornecedor], [70_000, 0, '2027-01-10', '1/2', 'Agro Norte']);
  assert.equal(b.bd.valor(`SELECT c.nome FROM titulos t JOIN clientes c ON c.id = t.cliente_id WHERE t.tipo = 'receber'`), 'João Souza');
  b.conferir();
});

test('importar contas: linhas ruins dizem o motivo, as boas entram, e contas iguais no arquivo contam em dobro', () => {
  const l = loja();
  const boa = { descricao: 'Aluguel', vencimento: '2027-01-05', valor: 50_000 };
  const linhas = [boa, boa, { ...boa, vencimento: '31/02' }, { ...boa, valor: null }, { ...boa, categoria: 'Inexistente' }, { ...boa, pessoa: 'Novo Ltda', doc: '123' }, { ...boa, situacao: 'Quitado' }, { ...boa, codigo_barras: '123' }];
  const teste = importarContas(l.dono, 'pagar', linhas, true);
  assert.equal(l.bd.valor('SELECT COUNT(*) FROM titulos'), 0);
  const r = importarContas(l.dono, 'pagar', linhas, false);
  assert.deepEqual(r, teste);
  assert.deepEqual([r.novos, r.pulados, r.total, r.erros.map((e) => e.linha)], [2, 1, 100_000, [4, 5, 6, 7, 9]]);
  assert.deepEqual([importarContas(l.dono, 'pagar', linhas, false).novos, l.bd.valor('SELECT COUNT(*) FROM titulos')], [0, 2]);
});

test('cliente sem CPF: mesmo nome e telefone não duplica, mesmo com acento ou maiúscula diferente', async () => {
  const l = loja();
  const chamar = await api(l);
  await chamar('/clientes/importar', { simular: false, linhas: [{ nome: 'JOSÉ ANTÔNIO', telefone: '(65) 99999-0000' }] });
  const r = (await chamar('/clientes/importar', { simular: false, linhas: [{ nome: 'José Antônio', telefone: '65999990000' }, { nome: 'José Antônio', telefone: '65988887777' }] })).j;
  assert.deepEqual([r.novos, r.atualizados], [1, 1]);
});

test('exportar respeita as permissões: sem custo e sem limite para quem não vê, e bloqueado para vendedor', async () => {
  const l = loja();
  l.prod({ nome: 'Enxada' }, 1_000, 30_000);
  l.cliente();
  const f = usuario(l.bd, 'Fábio', 'Vendedor');
  const c = new Contexto(l.bd, { ...f, permissoes: new Set([...f.permissoes, 'dados.exportar'] as any) });
  assert.ok(!('custo4' in exportar(c, 'produtos', false)[0]!));
  assert.ok(!('limite' in exportar(c, 'clientes', false)[0]!));
  assert.throws(() => exportar(c, 'pagar', false));
  usuario(l.bd, 'Bruno', 'Vendedor');
  assert.equal((await (await api(l, 'bruno'))('/exportar', { tipo: 'clientes' })).status, 403);
});
