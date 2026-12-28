import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { criarApp } from '../server/app.ts';
import { Banco } from '../server/banco.ts';
import { gravarConfig, gravarNota, lerConfig } from '../server/config.ts';
import { popularDemo } from '../server/demo.ts';
import { agora, Contexto, hoje } from '../server/nucleo.ts';
import { enderecos } from '../server/rotas/seguranca.ts';
import * as caixa from '../server/servicos/caixa.ts';
import { avisos } from '../server/servicos/chat.ts';
import { alertaCopia, copiarAgora, estadoCopia, rotinaCopia, SUBPASTA, validarPasta } from '../server/servicos/copia.ts';
import * as estoque from '../server/servicos/estoque.ts';
import { fechar, relatorioDia } from '../server/servicos/fechamento.ts';
import { receber } from '../server/servicos/fiado.ts';
import { Asaas } from '../server/servicos/boletos.ts';
import { Pix, pixSoltos, resolverPix } from '../server/servicos/pix.ts';
import { gerar } from '../server/servicos/relatorios.ts';
import { lerTrilha, porPessoa, verificar } from '../server/servicos/seguranca.ts';
import * as vendas from '../server/servicos/vendas.ts';
import { loja, segundoCaixa, usuario } from './ajuda.ts';

const acoes = (bd: Banco, area: 'caixa' | 'estoque', x = {}) => lerTrilha(bd, { area, de: hoje(), ate: hoje(), custo: true, ...x });
const ruins = (bd: Banco) => verificar(bd).itens.filter((i) => !i.ok).map((i) => i.nome);
async function api(bd: Banco, op = {}) {
  const { app } = await criarApp(bd, op);
  const chamar = async (cookie: string, metodo: string, url: string, corpo?: unknown, cab: Record<string, string> = {}) => {
    const r = await app.inject({ method: metodo as 'POST', url: `/api${url}`, headers: { 'x-app': '1', cookie, ...cab }, payload: corpo as any });
    return { status: r.statusCode, j: r.json(), cookie: r.headers['set-cookie']?.toString().split(';')[0] ?? '' };
  };
  return { chamar, entrar: async (codigo: string) => (await chamar('', 'POST', '/entrar', { codigo, senha: 'senha-forte' })).cookie };
}

test('trilha: toda mudança em estoque, preço e caixa aparece com quem fez, quem liberou, antes e depois', async () => {
  const l = loja();
  usuario(l.bd, 'Ana', 'Caixa');
  usuario(l.bd, 'Carla', 'Estoquista');
  const id = l.prod({ nome: 'Ração', preco: 10_000 }, 50_000, 500_000);
  const { chamar, entrar } = await api(l.bd);
  const [a, c, d] = [await entrar('ana'), await entrar('carla'), await entrar('dono')];
  gravarConfig(l.bd, 'vendas', { ...lerConfig(l.bd).vendas, aceite_caixa: false }); // aqui o assunto não é a fila do caixa
  segundoCaixa(l.bd, 'Ana', 20_000);
  const p = l.p(id);
  assert.equal((await chamar(c, 'PUT', `/produtos/${id}`, { nome: 'Ração', unidade: 'UN', preco: 9_000 })).status, 200);
  assert.equal((await chamar(c, 'POST', '/estoque/ajuste', { produto_id: id, motivo: 'perda', quantidade: -1_000, obs: 'Saco rasgado' })).status, 200);
  const v = (await chamar(a, 'POST', '/vendas', { itens: [{ produto_id: id, quantidade: 1_000 }], pagamentos: [{ forma: 'dinheiro', valor: 9_000 }] })).j.id;
  assert.equal((await chamar(a, 'POST', `/vendas/${v}/cancelar`, { motivo: 'Lançada errada' })).status, 200);
  // A Ana não faz sangria: o dono libera, e os dois nomes ficam.
  assert.equal((await chamar(a, 'POST', '/caixa/movimento', { tipo: 'sangria', valor: 5_000, obs: 'Cofre' })).status, 403);
  assert.equal((await chamar(a, 'POST', '/caixa/movimento', { tipo: 'sangria', valor: 5_000, obs: 'Cofre' }, { 'x-autorizacao': 'dono:senha-forte' })).status, 200);

  const e = acoes(l.bd, 'estoque').filter((x) => x.produto_id === id).reverse();
  const preco = e.find((x) => x.acao === 'produto.preco')!;
  assert.deepEqual([preco.quem, preco.antes, preco.depois, preco.atencao].map((x) => typeof x === 'string' ? x.replace(/\s/g, ' ') : x), ['Carla', 'R$ 100,00', 'R$ 90,00', true]);
  const perda = e.find((x) => x.acao === 'mov.perda')!;
  assert.deepEqual([perda.quem, perda.antes, perda.depois, perda.valor, perda.detalhe], ['Carla', '50 UN', '49 UN', '-1 UN', 'Saco rasgado']);
  assert.deepEqual(e.filter((x) => x.venda_id === v).map((x) => [x.acao, x.quem]), [['mov.venda', 'Ana'], ['mov.cancelamento', 'Ana']]);
  const cx = acoes(l.bd, 'caixa').reverse();
  const s = cx.find((x) => x.acao === 'cx.sangria')!;
  assert.deepEqual([s.quem, s.autorizou, s.detalhe], ['Ana', 'Dono', 'Dinheiro. Cofre']);
  assert.ok(['caixa.abertura', 'cx.venda', 'venda.cancelada', 'cx.cancelamento'].every((k) => cx.some((x) => x.acao === k && x.quem === 'Ana')));
  assert.deepEqual(porPessoa(l.bd, hoje(), hoje()).map((x) => [x.nome, x.cancelamentos, x.correcoes, x.precos, x.sangrias, x.liberados]).sort(), [['Ana', 1, 0, 0, 5_000, 1], ['Carla', 0, 1, 1, 0, 0]]);
  // Os relatórios trazem tudo; o resumo do dia, só o que merece atenção.
  assert.equal(gerar(l.dono, 'alteracoes_estoque', hoje(), hoje()).linhas.length, acoes(l.bd, 'estoque').length);
  assert.ok(gerar(l.dono, 'alteracoes_caixa', hoje(), hoje()).linhas.length > 4);
  assert.deepEqual(relatorioDia(l.dono, hoje()).alteracoes.estoque.map((x: any) => x.acao), ['produto.preco', 'mov.perda']);
  assert.equal((await chamar(a, 'GET', `/seguranca/trilha?area=caixa`)).status, 403);
  assert.equal((await chamar(d, 'GET', `/seguranca/trilha?area=caixa`)).status, 200);
  assert.deepEqual(ruins(l.bd), []);
  assert.equal(p.id, id);
});

test('nada do que já aconteceu pode ser apagado ou trocado, e a conferência acha quem mexeu por fora', () => {
  const pasta = mkdtempSync(path.join(tmpdir(), 'loja-'));
  const arq = path.join(pasta, 'loja.db');
  try {
    const bd = new Banco(arq);
    const dono = new Contexto(bd, usuario(bd, 'Dono', 'Administrador'));
    caixa.abrir(dono, 10_000);
    const id = bd.inserir('produtos', { codigo: '1', nome: 'Milho', busca: 'milho', preco: 220, criado_em: agora(), atualizado_em: agora() });
    estoque.entrar(dono, id, 'compra', { quantidade: 10_000, custo4: 10_000 });
    caixa.movimentar(dono, 'sangria', 5_000, 'Cofre');
    fechar(dono, { dinheiro: 5_000 }, '');
    for (const sql of ['DELETE FROM caixa_movimentos', 'UPDATE caixa_movimentos SET valor = 1', 'DELETE FROM movimentos', 'UPDATE movimentos SET quantidade = 1', 'DELETE FROM trilha', "UPDATE trilha SET texto = 'x'", 'DELETE FROM auditoria', 'UPDATE caixas SET diferenca = 0', 'DELETE FROM caixas', 'DELETE FROM produtos', 'UPDATE caixa_conferencias SET diferenca = 9']) {
      assert.throws(() => bd.exec(sql), /Registro protegido/, sql);
    }
    assert.deepEqual(ruins(bd), []);
    // Mudar o saldo sem movimento, mesmo por dentro, fica na trilha e na conferência.
    bd.exec('UPDATE produtos SET estoque = 3000 WHERE id = ?', id);
    assert.equal(acoes(bd, 'estoque')[0]!.acao, 'saldo.direto');
    assert.deepEqual(ruins(bd), ['Saldo dos produtos']);
    bd.exec('UPDATE produtos SET estoque = 10000 WHERE id = ?', id);
    assert.deepEqual(ruins(bd), []);
    bd.fechar();

    // Um programa de fora nem consegue gravar.
    const fora = new DatabaseSync(arq);
    assert.throws(() => fora.exec('UPDATE produtos SET preco = 1'), /no such function/);
    assert.throws(() => fora.exec('DELETE FROM caixa_movimentos'), /no such function/);
    // Quem entende de banco pode arrancar as proteções. A conferência mostra.
    const gatilhos = fora.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger'").all() as { name: string; sql: string }[];
    for (const g of gatilhos) fora.exec(`DROP TRIGGER ${g.name}`);
    fora.exec('UPDATE produtos SET preco = 1');
    fora.exec("DELETE FROM caixa_movimentos WHERE tipo = 'sangria'");
    fora.exec("DELETE FROM trilha WHERE acao = 'cx.sangria'");
    fora.close();
    const b2 = new Banco(arq);
    assert.deepEqual(ruins(b2), ['Proteções do banco', 'Corrente de registros', 'Preços', 'Caixas fechados']);
    b2.fechar();
    // Mesmo repondo as proteções e apagando só o fim da trilha.
    const f3 = new DatabaseSync(arq);
    f3.exec('DELETE FROM trilha WHERE id = (SELECT MAX(id) FROM trilha)');
    for (const g of gatilhos) f3.exec(g.sql);
    f3.close();
    const b3 = new Banco(arq);
    assert.ok(ruins(b3).includes('Corrente de registros') && !ruins(b3).includes('Proteções do banco'));
    b3.fechar();
  } finally { rmSync(pasta, { recursive: true, force: true }); }
});

test('ajuste e sangria grandes precisam de outra pessoa, e todo ajuste pede motivo', () => {
  const l = loja();
  const carla = usuario(l.bd, 'Carla', 'Estoquista');
  const gil = usuario(l.bd, 'Gil', 'Gerente');
  const id = l.prod({ nome: 'Vacina' }, 50_000, 500_000); // R$ 50,00 cada
  const aj = (c: Contexto, n: number, obs = 'Quebrou') => estoque.ajustar(c, { produto_id: id, motivo: 'perda', quantidade: -n * 1000, obs });
  assert.throws(() => aj(l.dono, 1, ' '), /motivo/);
  aj(new Contexto(l.bd, carla), 4); // R$ 200,00: no limite
  assert.throws(() => aj(new Contexto(l.bd, carla), 5), /outra pessoa/);
  assert.throws(() => aj(new Contexto(l.bd, gil), 5), /outra pessoa/);
  assert.throws(() => aj(new Contexto(l.bd, gil, gil), 5), /própria ação/);
  assert.throws(() => aj(new Contexto(l.bd, gil, carla), 5), /outra pessoa/); // a Carla não tem essa permissão
  aj(new Contexto(l.bd, carla, gil), 5);
  aj(l.dono, 5);
  const g = new Contexto(l.bd, gil);
  segundoCaixa(l.bd, g.usuario.nome, 100_000);
  caixa.movimentar(g, 'sangria', 50_000, 'Cofre');
  assert.throws(() => caixa.movimentar(g, 'sangria', 50_001, 'Cofre'), /outra pessoa/);
  gravarConfig(l.bd, 'seguranca', { ...lerConfig(l.bd).seguranca, sangria_limite: 0 });
  assert.throws(() => caixa.movimentar(g, 'sangria', 50_001, 'Cofre'), /dinheiro suficiente/);
});

test('venda enviada ao caixa separa a mercadoria até o caixa resolver, e não atrapalha ela mesma', () => {
  const l = loja();
  const [bruno, vera] = ['Bruno', 'Vera'].map((n) => new Contexto(l.bd, usuario(l.bd, n, 'Vendedor'))) as [Contexto, Contexto];
  const ana = new Contexto(l.bd, usuario(l.bd, 'Ana', 'Caixa'));
  segundoCaixa(l.bd, 'Ana');
  const id = l.prod({ nome: 'Enxada', preco: 4_500 }, 3_000, 10_000);
  const pede = (n: number, x = {}) => ({ itens: [{ produto_id: id, quantidade: n * 1000 }], ...x });
  const v = vendas.enviarAoCaixa(bruno, pede(2));
  assert.equal(l.p(id).estoque, 3_000);
  assert.throws(() => vendas.enviarAoCaixa(vera, pede(2)), new RegExp(`só 1 UN livre.*separados para a venda ${v}`));
  assert.throws(() => vendas.finalizar(ana, pede(2, { pagamentos: [{ forma: 'pix', valor: 9_000 }] })), /separados/);
  const v2 = vendas.enviarAoCaixa(vera, pede(1));
  assert.throws(() => vendas.enviarAoCaixa(vera, pede(1)), /nada livre/);
  // Editar a própria venda, depois de liberada, conta com o que está livre.
  vendas.recusar(ana, v, 'Mudou a quantidade');
  vendas.enviarAoCaixa(bruno, pede(2, { pedido_id: v }));
  vendas.recusar(ana, v2, 'Cliente desistiu');
  vendas.recusar(ana, v, 'Quer mais uma');
  vendas.enviarAoCaixa(bruno, pede(3, { pedido_id: v }));
  vendas.finalizar(ana, pede(3, { pedido_id: v, pagamentos: [{ forma: 'pix', valor: 13_500 }] }));
  assert.equal(l.p(id).estoque, 0);
  // Venda esquecida de ontem avisa e continua segurando a mercadoria, até o caixa não receber.
  const o = l.prod({ nome: 'Foice', preco: 3_000 }, 1_000, 10_000);
  const velha = vendas.enviarAoCaixa(bruno, { itens: [{ produto_id: o, quantidade: 1_000 }] });
  assert.equal(avisos(ana).esquecidas, 0);
  l.bd.exec('UPDATE vendas SET enviada_em = ? WHERE id = ?', '2020-01-01 10:00:00', velha);
  assert.deepEqual([avisos(ana).esquecidas, avisos(bruno).esquecidas, avisos(vera).esquecidas], [1, 1, 0]);
  assert.throws(() => vendas.enviarAoCaixa(vera, { itens: [{ produto_id: o, quantidade: 1_000 }] }), /nada livre/);
  vendas.recusar(ana, velha, 'Cliente não voltou');
  vendas.enviarAoCaixa(vera, { itens: [{ produto_id: o, quantidade: 1_000 }] });
  l.conferir();
});

/** O bastante do Asaas para o Pix. */
function asaasPix() {
  const s = { qr: [] as any[], pagos: [] as any[], semChave: false, fora: false };
  const buscar = (async (url: string, o: any) => {
    if (s.fora) throw new Error('rede');
    const u = new URL(url);
    const json = (j: unknown, status = 200) => new Response(JSON.stringify(j), { status });
    const p = u.pathname.replace('/v3', '');
    if (p === '/pix/addressKeys') return json({ data: s.semChave ? [] : [{ key: 'chave-da-loja', status: 'ACTIVE' }] });
    if (p === '/pix/qrCodes/static') { const b = JSON.parse(o.body); assert.deepEqual([b.addressKey, b.allowsMultiplePayments], ['chave-da-loja', false]); s.qr.push(b); return json({ id: `QR${s.qr.length}`, payload: `000201-${s.qr.length}` }); }
    if (p.startsWith('/pix/qrCodes/static/')) { s.qr[Number(p.split('QR')[1]) - 1].morto = true; return json({ deleted: true }); }
    if (p === '/payments') return json({ data: s.pagos.filter((x) => x.pixQrCodeId === u.searchParams.get('pixQrCodeId')) });
    return json({}, 404);
  }) as unknown as typeof fetch;
  return { s, criar: (bd: Banco) => { const p = new Pix(bd, () => { const a = new Asaas('producao', 'k', false, buscar); return { criar: (d) => a.criar(d), consultar: (x) => a.consultarPix(x), cancelar: (x) => a.cancelarPix(x) }; }); p.intervalo = 0; return p; } };
}

test('Pix automático: só vale o dinheiro que caiu, no valor certo e uma vez só', async () => {
  const l = loja();
  const { s, criar } = asaasPix();
  const pix = criar(l.bd);
  const ana = new Contexto(l.bd, usuario(l.bd, 'Ana', 'Caixa'));
  segundoCaixa(l.bd, 'Ana');
  const id = l.prod({ nome: 'Ração', preco: 10_000 }, 50_000, 10_000);
  const cli = l.cliente();
  const venda = (pix_id?: number, valor = 10_000, c = ana) => vendas.finalizar(c, { itens: [{ produto_id: id, quantidade: 1_000 }], pagamentos: [{ forma: 'pix', valor, pix_id }] });
  await assert.rejects(pix.cobrar(ana, { valor: 100, chave: 'carrinho-0' }), /desligado/);
  assert.ok(venda()); // no modo manual continua como era
  gravarConfig(l.bd, 'pix', { modo: 'asaas' });
  assert.throws(() => venda(), /ainda não confirmou/);

  const q = await pix.cobrar(ana, { valor: 10_000, chave: 'carrinho-1' });
  assert.equal(s.qr[0].value, 100);
  assert.equal((await pix.cobrar(ana, { valor: 10_000, chave: 'carrinho-1' })).id, q.id); // reabrir a janela não gera outro
  assert.equal((await pix.conferir(q.id)).status, 'aguardando');
  assert.throws(() => venda(q.id), /ainda não confirmou/);
  // Pagamento em análise de risco não é dinheiro na conta.
  s.pagos.push({ id: 'pay_1', status: 'CONFIRMED', value: 100, pixQrCodeId: 'QR1' });
  assert.equal((await pix.conferir(q.id)).status, 'analise');
  assert.throws(() => venda(q.id), /ainda não confirmou/);
  s.pagos[0].status = 'RECEIVED';
  assert.equal((await pix.conferir(q.id)).status, 'pago');
  assert.throws(() => vendas.finalizar(ana, { itens: [{ produto_id: id, quantidade: 2_000 }], pagamentos: [{ forma: 'pix', valor: 20_000, pix_id: q.id }] }), /recebido foi de/);
  assert.throws(() => vendas.finalizar(ana, { itens: [{ produto_id: id, quantidade: 2_000 }], pagamentos: [{ forma: 'pix', valor: 10_000, pix_id: q.id }, { forma: 'pix', valor: 10_000, pix_id: q.id }] }), /já foi usado/);
  const v = venda(q.id);
  assert.deepEqual([pix.um(q.id).status, pix.um(q.id).venda_id], ['usado', v]);
  assert.throws(() => venda(q.id), /já foi usado/);

  // Mudou o valor: o QR antigo deixa de aceitar pagamento.
  await pix.cobrar(ana, { valor: 5_000, chave: 'carrinho-2' });
  const novo = await pix.cobrar(ana, { valor: 6_000, chave: 'carrinho-2' });
  assert.equal(s.qr[1].morto, true);
  // Pagou depois que a janela fechou: a rotina acha, e fica pendente até alguém resolver.
  s.pagos.push({ id: 'pay_2', status: 'RECEIVED', value: 60, pixQrCodeId: 'QR3' });
  await pix.rotina();
  assert.equal(pix.um(novo.id).status, 'pago');
  l.bd.exec('UPDATE pix_cobrancas SET paga_em = ? WHERE id = ?', '2020-01-01 10:00:00', novo.id);
  assert.deepEqual(pixSoltos(l.bd).map((x) => x.valor), [6_000]);
  resolverPix(l.dono, novo.id, 'Devolvido ao cliente');
  assert.equal(pixSoltos(l.bd).length, 0);

  // Fiado recebido por Pix segue a mesma regra.
  vendas.finalizar(l.dono, { cliente_id: cli, itens: [{ produto_id: id, quantidade: 1_000 }], pagamentos: [{ forma: 'carteira', valor: 10_000 }] });
  assert.throws(() => receber(ana, { cliente_id: cli, valor: 10_000, forma: 'pix' }), /ainda não confirmou/);
  // Sem internet, quem tem permissão libera, e o registro mostra.
  s.fora = true;
  await assert.rejects(pix.cobrar(ana, { valor: 10_000, chave: 'carrinho-3' }), /conexão/);
  receber(new Contexto(l.bd, ana.usuario, l.dono.usuario), { cliente_id: cli, valor: 10_000, forma: 'pix' });
  const m = acoes(l.bd, 'caixa').find((x) => x.acao === 'pix.manual')!;
  assert.deepEqual([m.quem, m.autorizou, m.atencao], ['Ana', 'Dono', true]);
  s.fora = false; s.semChave = true;
  await assert.rejects(pix.cobrar(ana, { valor: 10_000, chave: 'carrinho-4' }), /chave Pix/);
  assert.deepEqual(ruins(l.bd), []);
});

test('Pix de teste não existe em loja de verdade', async () => {
  const l = loja();
  const { chamar, entrar } = await api(l.bd);
  const d = await entrar('dono');
  assert.equal((await chamar(d, 'PUT', '/config/pix', { modo: 'teste' })).status, 400);
  assert.match((await chamar(d, 'PUT', '/config/pix', { modo: 'asaas' })).j.erro, /chave de API/);
  gravarConfig(l.bd, 'pix', { modo: 'teste' }); // nem gravando por fora da tela
  assert.equal((await chamar(d, 'POST', '/pix/cobrar', { valor: 100, chave: 'carrinho' })).status, 422);
  gravarNota(l.bd, 'loja_ficticia', true);
  const q = (await chamar(d, 'POST', '/pix/cobrar', { valor: 100, chave: 'carrinho' })).j;
  assert.ok(q.teste && q.imagem.startsWith('data:image'));
  assert.equal((await chamar(d, 'POST', `/pix/cobrancas/${q.id}/simular`, {})).j.status, 'pago');
  assert.equal((await chamar(d, 'GET', `/pix/cobrancas/${q.id}`)).j.status, 'pago');
});

test('cópia no Google Drive: confere, guarda as antigas e avisa quando falha', async () => {
  const base = mkdtempSync(path.join(tmpdir(), 'copia-'));
  try {
    const bd = new Banco(path.join(base, 'sistema', 'loja.db'));
    const dono = new Contexto(bd, usuario(bd, 'Dono', 'Administrador'));
    const drive = path.join(base, 'Meu Drive');
    assert.equal(alertaCopia(bd), 'sem_pasta');
    assert.throws(() => validarPasta(bd, drive), /não foi encontrada/);
    mkdirSync(path.join(drive, SUBPASTA), { recursive: true });
    assert.throws(() => validarPasta(bd, '\\\\servidor\\x'), /rede/);
    assert.throws(() => validarPasta(bd, 'Meu Drive'), /caminho completo/);
    assert.throws(() => validarPasta(bd, path.join(base, 'sistema', 'backups', '..')), /fora da pasta/);
    gravarConfig(bd, 'copia', { pasta: validarPasta(bd, drive) });
    for (let i = 1; i <= 28; i++) for (const m of ['01', '02']) writeFileSync(path.join(drive, SUBPASTA, `loja-2020-${m}-${String(i).padStart(2, '0')}.db`), 'x');
    writeFileSync(path.join(drive, SUBPASTA, 'foto.jpg'), 'x');
    caixa.abrir(dono, 1234);
    await rotinaCopia(bd);
    const e = estadoCopia(bd);
    assert.equal(e.erro, null);
    const fotos = readdirSync(path.join(drive, SUBPASTA));
    assert.ok(fotos.includes('foto.jpg') && fotos.includes('loja-2020-01-28.db') && !fotos.includes('loja-2020-01-27.db') && !fotos.some((f) => f.endsWith('.enviando')));
    // A cópia abre sozinha e tem o que foi lançado.
    const c = new Banco(e.arquivo!);
    assert.equal(c.valor('SELECT abertura FROM caixas'), 1234);
    assert.deepEqual(ruins(c), []);
    c.fechar();
    // Google Drive fechado: avisa sem perder a cópia boa, e o aviso só vira alerta depois de um dia sem cópia.
    gravarConfig(bd, 'copia', { pasta: path.join(base, 'sumiu') });
    assert.match((await copiarAgora(bd)).erro!, /Google Drive/);
    assert.equal(alertaCopia(bd), null);
    gravarNota(bd, 'copia_estado', { ...estadoCopia(bd), ultima: '2020-01-01 10:00:00' });
    assert.equal(alertaCopia(bd), 'falhou');
    assert.ok(existsSync(e.arquivo!));
    bd.fechar();
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('endereço para o celular: rede da loja primeiro, placas virtuais por último', () => {
  const i = (address: string, x = {}) => [{ address, family: 'IPv4', internal: false, ...x }] as any;
  assert.deepEqual(enderecos({ 'vEthernet (WSL)': i('172.18.0.1'), 'Loopback': i('127.0.0.1', { internal: true }), Ethernet: i('169.254.3.4'), 'Wi-Fi': i('192.168.0.10'), Tailscale: i('100.101.7.8'), 'VirtualBox Host-Only': i('192.168.56.1') }, 3333),
{ loja: ['http://192.168.0.10:3333', 'http://192.168.56.1:3333', 'http://172.18.0.1:3333'], fora: ['http://100.101.7.8:3333'] });
});

test('a loja fictícia nasce com a trilha em ordem', () => {
  const l = loja();
  fechar(l.dono, { dinheiro: 10_000 }, '');
  popularDemo(l.bd, l.dono.usuario.id);
  assert.deepEqual(verificar(l.bd).itens.filter((i) => !i.ok), []);
  assert.ok(acoes(l.bd, 'caixa').length > 5);
});

test('acesso de fora: HTTPS protege o acesso, e ninguém da rede finge ser o repassador', async () => {
  const l = loja();
  const { app } = await criarApp(l.bd);
  const entra = async (remoteAddress: string, h: Record<string, string> = {}) => (await app.inject({ method: 'POST', url: '/api/entrar', remoteAddress, headers: { 'x-app': '1', ...h }, payload: { codigo: 'dono', senha: 'senha-forte' } })).headers['set-cookie']!.toString();
  assert.doesNotMatch(await entra('192.168.0.20'), /Secure/);
  assert.match(await entra('127.0.0.1', { 'x-forwarded-proto': 'https', 'x-forwarded-for': '100.101.7.9' }), /Secure/);
  assert.equal(l.bd.valor<string>('SELECT ip FROM sessoes ORDER BY rowid DESC LIMIT 1'), '100.101.7.9');
  await entra('192.168.0.20', { 'x-forwarded-for': '1.2.3.4' });
  assert.equal(l.bd.valor<string>('SELECT ip FROM sessoes ORDER BY rowid DESC LIMIT 1'), '192.168.0.20');
  const { chamar, entrar } = await api(l.bd);
  const d = await entrar('dono');
  assert.equal((await chamar(d, 'PUT', '/config/acesso', { externo: 'javascript:alert(1)' })).status, 400);
  assert.equal((await chamar(d, 'PUT', '/config/acesso', { externo: 'https://loja.rede.ts.net/' })).status, 200);
  assert.deepEqual((await chamar(d, 'GET', '/conectar')).j.fora.map((x: any) => x.url), ['https://loja.rede.ts.net']);
});
