import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cnpjValido, cpfValido, eanValido } from '../shared/documentos.ts';
import { lerQtd, lerReais, precoPorMargem, ratear, somaMeses, totalItem } from '../shared/numeros.ts';
import { crc16, pixCopiaECola } from '../shared/pix.ts';
import { encargos, lerEtiquetaBalanca, precoAutomatico } from '../shared/regras.ts';

test('leitura de números no padrão brasileiro', () => {
  assert.equal(lerReais('1.234,56'), 123456);
  assert.equal(lerReais('R$ 12,5'), 1250);
  assert.equal(lerReais('1.500'), 150000);
  assert.equal(lerReais('12.50'), 1250);
  assert.equal(lerQtd('1.500'), 1500);
  assert.equal(lerQtd('0,25'), 250);
  assert.equal(lerReais('abc'), null);
  assert.equal(lerReais(''), null);
});
test('totais e rateio não perdem centavos', () => {
  assert.equal(totalItem(890, 1235), 1099);
  for (const v of [1, 100, 999, 12345]) assert.equal(ratear(v, [333, 333, 334, 1]).reduce((a, b) => a + b), v);
  assert.equal(precoPorMargem(700_000, 3000), 10_000);
});
test('datas: fim de mês', () => {
  assert.equal(somaMeses('2027-01-31', 1), '2027-02-28');
  assert.equal(somaMeses('2026-12-15', 1), '2027-01-15');
});
test('documentos, inclusive CNPJ alfanumérico', () => {
  assert.ok(cpfValido('529.982.247-25'));
  assert.ok(!cpfValido('111.111.111-11'));
  assert.ok(cnpjValido('11.222.333/0001-81'));
  assert.ok(cnpjValido('12.ABC.345/01DE-35')); // exemplo da Receita Federal
  assert.ok(!cnpjValido('12.ABC.345/01DE-36'));
  assert.ok(eanValido('7891000315507'));
  assert.ok(!eanValido('7891000315508'));
});
test('Pix: CRC do padrão e campos', () => {
  assert.equal(crc16('123456789'), '29B1'); // vetor padrão CRC-16/CCITT-FALSE
  const c = pixCopiaECola({ chave: 'loja@x.com', nome: 'Agropecuária São José', cidade: 'Cuiabá', valor: 1050, txid: 'V1' });
  assert.match(c, /540510\.50/);
  assert.match(c, /AGRO|Agropecuaria Sao Jose/);
  assert.equal(crc16(c.slice(0, -4)), c.slice(-4));
});
test('preço automático: atacado e promoção', () => {
  const p = { preco: 1000, preco_atacado: 900, qtd_atacado: 10_000 };
  assert.equal(precoAutomatico(p, 9_000).preco, 1000);
  assert.equal(precoAutomatico(p, 10_000).preco, 900);
  assert.equal(precoAutomatico({ ...p, promocao: { tipo: 'percentual', valor: 2000 } }, 10_000).preco, 800);
});
test('etiqueta de balança', () => {
  assert.deepEqual(lerEtiquetaBalanca('2001010012502', { digitos_codigo: 5, conteudo: 'preco' }), { codigo: '101', peso: null, preco: 1250 });
  assert.equal(lerEtiquetaBalanca('7891000315507', { digitos_codigo: 5, conteudo: 'preco' }), null);
});
test('multa e juros respeitam a carência', () => {
  const cfg = { multa: 200, juros_mes: 100, carencia_dias: 3 };
  assert.equal(encargos(10_000, 3, cfg), 0);
  assert.equal(encargos(10_000, 30, cfg), 300);
});
