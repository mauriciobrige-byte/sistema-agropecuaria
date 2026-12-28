import assert from 'node:assert/strict';
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { criarApp } from '../server/app.ts';
import { cifrar } from '../server/autenticacao.ts';
import { Banco } from '../server/banco.ts';
import { agora, Contexto } from '../server/nucleo.ts';
import * as conf from '../server/servicos/conferencia.ts';
import { ajustar } from '../server/servicos/estoque.ts';
import { finalizar } from '../server/servicos/vendas.ts';
import { loja, usuario } from './ajuda.ts';

async function api(bd: Banco) {
  const { app } = await criarApp(bd);
  const chamar = async (metodo: string, url: string, corpo?: unknown, cab: Record<string, string> = {}) => {
    const r = await app.inject({ method: metodo as 'GET', url: `/api${url}`, headers: { 'x-app': '1', ...cab }, payload: corpo as any });
    return { status: r.statusCode, j: r.headers['content-type']?.toString().includes('json') ? r.json() : null, cookie: r.headers['set-cookie']?.toString().split(';')[0] ?? '' };
  };
  const entrar = async (codigo: string | number, senha = 'senha-forte') => ({ cookie: (await chamar('POST', '/entrar', { codigo: String(codigo), senha })).cookie });
  return { chamar, entrar };
}
const semNada = (bd: Banco) => bd.inserir('perfis', { nome: 'Nada', permissoes: '[]', desconto_max: 0 });

test('banco antigo ganha códigos e permissões novas sem trancar ninguém', () => {
  const arq = path.join(tmpdir(), `migra-${process.pid}.db`);
  const velho = new DatabaseSync(arq);
  velho.exec(readFileSync(new URL('../server/esquema.sql', import.meta.url), 'utf8'));
  velho.exec(readFileSync(new URL('../server/esquema-2.sql', import.meta.url), 'utf8'));
  velho.exec(`INSERT INTO perfis (id, nome, permissoes, sistema) VALUES (1,'Administrador','["clientes.ver","clientes.receber","estoque.inventario","relatorios.ver"]',1),(2,'Vendedor','["vendas.criar","clientes.ver"]',0),(3,'Caixa','["clientes.ver","vendas.prazo"]',0);
    INSERT INTO usuarios (nome, login, senha, perfil_id, criado_em) VALUES ('Dona','dona','x',1,'2026'),('Dez','1010','x',2,'2026'),('Ana','ana','x',3,'2026'); PRAGMA user_version = 2;`);
  velho.close();
  const bd = new Banco(arq);
  assert.deepEqual(bd.todos('SELECT login, codigo FROM usuarios ORDER BY id').map((x) => [x.login, x.codigo]), [['dona', 1011], ['1010', 1010], ['ana', 1012]]);
  const p = bd.todos('SELECT permissoes FROM perfis ORDER BY id').map((x) => JSON.parse(x.permissoes) as string[]);
  assert.ok(['clientes.ver_fiado', 'estoque.divergencias', 'config.backup'].every((x) => p[0]!.includes(x)));
  assert.deepEqual([p[1]!.includes('clientes.ver_fiado'), p[2]!.includes('clientes.ver_fiado'), p[2]!.includes('config.backup')], [false, true, false]);
  bd.fechar();
  for (const s of ['', '-wal', '-shm']) rmSync(arq + s, { force: true });
});

test('a permissão de desconto livre sai de quem já tinha, sem mexer no resto', () => {
  const arq = path.join(tmpdir(), `migra4-${process.pid}.db`);
  const velho = new DatabaseSync(arq);
  for (const n of ['', '-2', '-3']) velho.exec(readFileSync(new URL(`../server/esquema${n}.sql`, import.meta.url), 'utf8'));
  velho.exec(`INSERT INTO perfis (id, nome, permissoes, sistema) VALUES (1,'Gerente','["vendas.criar","vendas.desconto_livre","relatorios.ver"]',0);
    INSERT INTO usuarios (nome, login, codigo, senha, perfil_id, ajustes, criado_em) VALUES
      ('A','101',101,'x',1,'{"mais":["vendas.desconto_livre"],"menos":[]}','2026'),('B','102',102,'x',1,'{"mais":["estoque.ajustar"],"menos":["vendas.desconto_livre","relatorios.ver"]}','2026'),('C','103',103,'x',1,NULL,'2026');
    INSERT INTO produtos (codigo, nome, busca, criado_em, atualizado_em) VALUES (1,'Milho','milho','2026','2026'); PRAGMA user_version = 3;`);
  velho.close();
  const bd = new Banco(arq);
  assert.equal(bd.valor('SELECT permissoes FROM perfis'), '["vendas.criar","relatorios.ver"]');
  assert.deepEqual(bd.todos('SELECT ajustes FROM usuarios ORDER BY id').map((x) => x.ajustes), [null, '{"mais":["estoque.ajustar"],"menos":["relatorios.ver"]}', null]);
  assert.equal(bd.valor('SELECT COUNT(*) FROM produtos'), 1);
  bd.fechar();
  for (const s of ['', '-wal', '-shm']) rmSync(arq + s, { force: true });
});

test('cada pessoa entra com código e senha; o nome antigo continua valendo', async () => {
  const l = loja();
  const ana = usuario(l.bd, 'Ana', 'Vendedor');
  const { chamar, entrar } = await api(l.bd);
  assert.deepEqual([l.dono.usuario.codigo, ana.codigo], [101, 102]);
  assert.equal((await chamar('POST', '/entrar', { codigo: '102', senha: 'errada' })).status, 401);
  const eu = (await chamar('GET', '/eu', undefined, await entrar(102))).j;
  assert.deepEqual([eu.nome, eu.codigo], ['Ana', 102]);
  assert.equal((await chamar('GET', '/eu', undefined, await entrar('ana'))).j.id, ana.id);

  const dono = await entrar(101);
  const novo = { nome: 'Rui', senha: 'provisoria1', perfil_id: l.bd.valor(`SELECT id FROM perfis WHERE nome = 'Vendedor'`) };
  assert.match((await chamar('POST', '/usuarios', { ...novo, codigo: 102 }, dono)).j.erro, /já é de Ana/);
  assert.equal((await chamar('POST', '/usuarios', novo, dono)).j.codigo, 103);
  // Com a senha provisória só dá para criar a própria senha.
  const rui = await entrar(103, 'provisoria1');
  assert.equal((await chamar('GET', '/produtos', undefined, rui)).j.codigo, 'PROVISORIA');
  assert.equal((await chamar('POST', '/vendedor', { codigo: '103', senha: 'provisoria1' }, dono)).j.codigo, 'PROVISORIA');
  assert.equal((await chamar('POST', '/eu/senha', { atual: 'provisoria1', nova: 'só minha: çã%:1' }, rui)).status, 200);
  assert.equal((await chamar('GET', '/produtos', undefined, rui)).status, 200);
  assert.equal((await chamar('POST', '/vendedor', { codigo: '103', senha: 'só minha: çã%:1' }, dono)).status, 200);
});

test('quem não tem nenhuma permissão não recebe dado de nenhuma consulta', async () => {
  const l = loja();
  const p = l.prod({ nome: 'Enxada' }, 5000, 5000);
  const cli = l.cliente({ nome: 'Cliente Secreto', busca: 'cliente secreto' });
  finalizar(l.dono, { cliente_id: cli, itens: [{ produto_id: p, quantidade: 1000 }], pagamentos: [{ forma: 'carteira', valor: 1000 }] });
  const vazio = usuario(l.bd, 'Vazio', 'Caixa', { perfil_id: semNada(l.bd) });
  assert.equal(vazio.permissoes.size, 0);
  const { chamar, entrar } = await api(l.bd);
  const cookie = await entrar('vazio');
  const pasta = new URL('../server/rotas/', import.meta.url);
  const rotas = readdirSync(pasta).flatMap((f) => [...readFileSync(new URL(f, pasta), 'utf8').matchAll(/rota\('GET', '([^']+)'/g)].map((m) => m[1]!));
  assert.ok(rotas.length > 50);
  const livres = new Set(['/eu', '/painel', '/busca', '/relatorios', '/qrcode', '/caixa', '/avisos', '/chat', '/chat/pessoa/:id', '/logo', '/mudancas', '/conectar', '/autorizadores/:permissao']);
  for (const r of rotas) {
    const res = await chamar('GET', `${r.replace(':permissao', 'vendas.criar').replace(':nome', 'vendas_dia').replace(':id', '1')}?q=e`, undefined, cookie);
    if (livres.has(r)) {
      assert.equal(res.status, 200, r);
      assert.doesNotMatch(JSON.stringify(res.j), /Enxada|Secreto|total|juros|multa|token/, r);
    } else assert.equal(res.status, 403, `${r}: ${res.status}`);
  }
});

test('permissão concedida ou retirada de uma pessoa só, valendo na hora', async () => {
  const l = loja();
  const ana = usuario(l.bd, 'Ana', 'Vendedor');
  const bia = usuario(l.bd, 'Bia', 'Vendedor');
  const { chamar, entrar } = await api(l.bd);
  const dono = await entrar(101);
  const dela = await entrar('ana');
  const base = { nome: 'Ana', perfil_id: l.bd.valor(`SELECT id FROM perfis WHERE nome = 'Vendedor'`) };
  assert.equal((await chamar('GET', '/clientes', undefined, dela)).status, 200);
  assert.equal((await chamar('GET', '/relatorios/vendas_dia', undefined, dela)).status, 403);
  const permissoes = [...ana.permissoes].filter((x) => x !== 'clientes.ver').concat('relatorios.ver');
  assert.equal((await chamar('PUT', `/usuarios/${ana.id}`, { ...base, permissoes }, dono)).status, 200);
  assert.equal((await chamar('GET', '/clientes', undefined, dela)).status, 403);
  assert.equal((await chamar('GET', '/relatorios/vendas_dia', undefined, dela)).status, 200);
  assert.equal((await chamar('GET', '/clientes', undefined, await entrar('bia'))).status, 200);
  const u = (await chamar('GET', '/usuarios', undefined, dono)).j.usuarios.find((x: any) => x.id === ana.id);
  assert.deepEqual(u.ajustes, { mais: ['relatorios.ver'], menos: ['clientes.ver'] });
  // Mudar só o nome mantém os ajustes; trocar de perfil sem dizer as permissões volta ao padrão dele.
  await chamar('PUT', `/usuarios/${ana.id}`, { ...base, nome: 'Ana M' }, dono);
  assert.equal((await chamar('GET', '/clientes', undefined, dela)).status, 403);
  await chamar('PUT', `/usuarios/${ana.id}`, { ...base, perfil_id: l.bd.valor(`SELECT id FROM perfis WHERE nome = 'Caixa'`) }, dono);
  assert.equal((await chamar('GET', '/clientes', undefined, dela)).status, 200);
  assert.equal(bia.permissoes.has('relatorios.ver'), false);
});

test('quem cuida dos usuários não consegue dar a si nem a outros mais do que tem', async () => {
  const l = loja();
  const perfil = l.bd.inserir('perfis', { nome: 'RH', permissoes: '["usuarios.gerir","vendas.criar","produtos.ver"]', desconto_max: 500 });
  const rh = usuario(l.bd, 'Rh', 'Caixa', { perfil_id: perfil });
  const caixa = usuario(l.bd, 'Caixa', 'Caixa');
  const { chamar, entrar } = await api(l.bd);
  const c = await entrar('rh');
  const id = (n: string) => l.bd.valor('SELECT id FROM perfis WHERE nome = ?', n);
  const nega = async (r: Promise<{ status: number }>) => assert.equal((await r).status, 403);
  await nega(chamar('PUT', `/usuarios/${rh.id}`, { nome: 'Rh', perfil_id: 1 }, c));
  await nega(chamar('PUT', `/usuarios/${rh.id}`, { nome: 'Rh', perfil_id: perfil, comissao: 5000 }, c));
  await nega(chamar('PUT', `/usuarios/${l.dono.usuario.id}`, { nome: 'Dono', perfil_id: 1, senha: 'tomei-conta' }, c));
  await nega(chamar('PUT', `/usuarios/${caixa.id}`, { nome: 'Caixa', perfil_id: id('Caixa'), senha: 'tomei-conta' }, c));
  await nega(chamar('POST', '/usuarios', { nome: 'Novo', senha: 'senha-nova', perfil_id: id('Gerente') }, c));
  await nega(chamar('POST', '/usuarios', { nome: 'Novo', senha: 'senha-nova', perfil_id: perfil, permissoes: ['produtos.ver_custo'] }, c));
  await nega(chamar('POST', '/usuarios', { nome: 'Novo', senha: 'senha-nova', perfil_id: perfil, desconto_max: 9000 }, c));
  await nega(chamar('PUT', `/perfis/${perfil}`, { nome: 'RH', permissoes: ['usuarios.gerir'], desconto_max: 500 }, c));
  await nega(chamar('POST', '/perfis', { nome: 'Tudo', permissoes: ['financeiro.ver'], desconto_max: 0 }, c));
  assert.equal((await chamar('POST', '/usuarios', { nome: 'Novo', senha: 'senha-nova', perfil_id: perfil, permissoes: ['vendas.criar'] }, c)).status, 200);
  assert.equal((await chamar('PUT', `/usuarios/${rh.id}`, { nome: 'Rh da Loja', perfil_id: perfil }, c)).status, 200);
});

test('vendedor não vê dívida de cliente, venda de colega nem configuração da loja', async () => {
  const l = loja();
  const p = l.prod({ preco: 10_000 }, 50_000, 50_000);
  const cli = l.cliente({ limite: 77_700 });
  const doDono = finalizar(l.dono, { cliente_id: cli, itens: [{ produto_id: p, quantidade: 1000 }], pagamentos: [{ forma: 'carteira', valor: 10_000 }], entrega: { endereco: 'Fazenda Boa' } });
  usuario(l.bd, 'Vera', 'Vendedor');
  const { chamar, entrar } = await api(l.bd);
  const c = await entrar('vera');
  const lista = JSON.stringify((await chamar('GET', '/clientes?filtro=devendo', undefined, c)).j);
  assert.doesNotMatch(lista, /devendo|vencido|limite|77700/);
  const ficha = (await chamar('GET', `/clientes/${cli}`, undefined, c)).j;
  assert.deepEqual([ficha.situacao, ficha.limite, ficha.vendas.length, ficha.recebimentos.length], [null, undefined, 0, 0]);
  // Ela organiza entregas: vê o que levar e para onde, sem os valores.
  const v = (await chamar('GET', `/vendas/${doDono}`, undefined, c)).j;
  assert.deepEqual([v.so_entrega, v.entrega_endereco, v.total, v.pagamentos.length, v.itens[0].preco, v.itens[0].quantidade], [true, 'Fazenda Boa', undefined, 0, undefined, 1000]);
  l.bd.exec('UPDATE vendas SET entrega_status = NULL WHERE id = ?', doDono);
  assert.equal((await chamar('GET', `/vendas/${doDono}`, undefined, c)).status, 403);
  const eu = (await chamar('GET', '/eu', undefined, c)).j;
  assert.deepEqual(Object.keys(eu.config).sort(), ['boletos', 'empresa', 'fiscal', 'le_foto', 'loja_ficticia', 'margem_minima', 'pix_automatico', 'vendas']);
  assert.equal((await chamar('GET', '/vendedores', undefined, c)).status, 403);
  assert.equal((await chamar('GET', '/categorias', undefined, c)).j[0].margem, undefined);
});

/* ---------- Conferência ---------- */
const em = (bd: Banco, id: number) => bd.um('SELECT * FROM conferencias WHERE id = ?', id)!;
const doProduto = (bd: Banco, p: number) => bd.valor(`SELECT id FROM conferencias WHERE produto_id = ? ORDER BY id DESC LIMIT 1`, p);

test('conferência: contagem às cegas, segunda pessoa e acerto por quem não contou', async () => {
  const l = loja();
  const caro = l.prod({ nome: 'Vacina', preco: 20_000 }, 20_000, 1_000_000); // custo R$ 100
  const barato = l.prod({ nome: 'Prego', preco: 100 }, 100_000, 5_000); // custo R$ 0,50
  const a = usuario(l.bd, 'Zeca', 'Estoquista');
  const b = usuario(l.bd, 'Caio', 'Estoquista');
  const ger = usuario(l.bd, 'Gil', 'Gerente');
  const cx = (u: any) => new Contexto(l.bd, u);
  assert.equal(conf.gerar(cx(a), 10).novos, 2);
  assert.equal(conf.gerar(cx(a), 10).novos, 0, 'não duplica quem já está na lista');
  const { chamar, entrar } = await api(l.bd);
  const zeca = await entrar('zeca');
  const tela = (await chamar('GET', '/conferencias', undefined, zeca)).j;
  assert.doesNotMatch(JSON.stringify(tela), /estoque|sistema|20000|100000|diferenca/);
  for (const u of ['/conferencias/diferencas', '/conferencias/resultados', '/conferencias/1', '/relatorios/conferencias']) assert.equal((await chamar('GET', u, undefined, zeca)).status, 403, u);

  const id = doProduto(l.bd, caro);
  assert.deepEqual((await chamar('POST', `/conferencias/${id}/contagem`, { contado: 17_000 }, zeca)).j, { ok: true });
  assert.equal(em(l.bd, id).status, 'recontar');
  assert.equal(l.p(caro).estoque, 20_000, 'contar não muda o estoque');
  assert.throws(() => conf.contar(cx(a), id, 20_000), /outra pessoa/);
  assert.throws(() => conf.decidir(cx(ger), id, { acao: 'acertar', causa: 'perda' }), /Falta contar/);
  finalizar(l.dono, { itens: [{ produto_id: caro, quantidade: 1000 }], pagamentos: [{ forma: 'pix', valor: 20_000 }] });
  conf.contar(cx(b), id, 16_000);
  assert.deepEqual([em(l.bd, id).status, em(l.bd, id).diferenca, em(l.bd, id).valor], ['analise', -3000, -30_000]);
  assert.throws(() => conf.decidir(cx(b), id, { acao: 'acertar', causa: 'perda' }), /permissão/);
  // Venda depois da contagem não atrapalha: vale a diferença.
  finalizar(l.dono, { itens: [{ produto_id: caro, quantidade: 2000 }], pagamentos: [{ forma: 'pix', valor: 40_000 }] });
  assert.throws(() => conf.decidir(cx(ger), id, { acao: 'acertar' }), /causou/);
  conf.decidir(cx(ger), id, { acao: 'acertar', causa: 'desvio' });
  assert.equal(l.p(caro).estoque, 14_000);
  assert.throws(() => conf.decidir(cx(ger), id, { acao: 'acertar', causa: 'desvio' }), /encerrada/);

  // Um prego a menos não pede segunda contagem; vai direto para análise.
  const pr = doProduto(l.bd, barato);
  conf.contar(cx(ger), pr, 99_000);
  assert.equal(em(l.bd, pr).status, 'analise');
  assert.throws(() => conf.decidir(cx(ger), pr, { acao: 'acertar', causa: 'perda' }), /Quem contou/);
  ajustar(l.dono, { produto_id: barato, motivo: 'perda', quantidade: -1000, obs: 'Quebrou' });
  assert.throws(() => conf.decidir(l.dono, pr, { acao: 'acertar', causa: 'perda' }), /ajustado depois/);
  conf.decidir(l.dono, pr, { acao: 'recontar' });
  conf.contar(cx(a), pr, 99_000);
  assert.equal(em(l.bd, pr).status, 'conferido');
  l.conferir();
  const r = conf.resultados(cx(ger), '2020-01-01', '2099-01-01') as any;
  assert.deepEqual([r.conferidos, r.certos, r.falta, r.produtos.length, r.causas[0].causa], [2, 1, -30_000, 1, 'desvio']);
  assert.equal((await chamar('GET', '/relatorios/conferencias', undefined, await entrar('gil'))).j.linhas.length, 2);
});

test('conferência: puxa diferença grande, ajuste manual, nunca contado e tempo vencido', () => {
  const l = loja();
  const nomes = ['deu', 'pequena', 'ajustado', 'nunca', 'velho', 'emdia', 'negativo'];
  const id = Object.fromEntries(nomes.map((n) => [n, l.prod({ nome: n, preco: 5000 }, 50_000, 200_000)])) as Record<string, number>;
  const contou = (p: number, dias: number, dif: number) => {
    const quando = agora(-dias * 1440);
    const c = l.bd.inserir('conferencias', { produto_id: p, motivo: 'tempo', status: 'conferido', criada_em: quando, fechada_em: quando });
    l.bd.inserir('conferencia_contagens', { conferencia_id: c, produto_id: p, contado: 50_000 + dif, sistema: 50_000, custo4: 200_000, quando, usuario_id: l.dono.usuario.id });
  };
  contou(id.deu!, 8, -10_000); contou(id.pequena!, 8, -100); contou(id.ajustado!, 10, 0); contou(id.velho!, 200, 0); contou(id.emdia!, 8, 0); contou(id.negativo!, 8, 0);
  for (let i = 0; i < 3; i++) ajustar(l.dono, { produto_id: id.ajustado!, motivo: 'perda', quantidade: -10, obs: 'Quebrou' });
  l.bd.exec('UPDATE produtos SET estoque = -1000 WHERE id = ?', id.negativo!);
  const r = conf.analisarRisco(l.bd);
  assert.deepEqual(r.devidos.map((x) => [nomes.find((n) => id[n] === x.id), x.motivo]), [['deu', 'diferenca'], ['negativo', 'negativo'], ['ajustado', 'ajustes'], ['velho', 'tempo'], ['nunca', 'nunca']].sort((a, b) => r.devidos.findIndex((x) => x.id === id[a[0]!]) - r.devidos.findIndex((x) => x.id === id[b[0]!])));
  assert.equal(r.devidos[0]!.id, id.deu);
  assert.deepEqual([r.total, r.nunca, r.atrasados], [7, 1, 1]);
  // Diferença pequena que se repete também volta: é assim que some aos poucos.
  contou(id.pequena!, 20, -100);
  assert.ok(conf.analisarRisco(l.bd).devidos.some((x) => x.id === id.pequena && x.motivo === 'diferenca'));
  // Um em cada cinco é sorteado, inclusive entre os que estão em dia.
  conf.gerar(l.dono, 5);
  assert.equal(l.bd.valor(`SELECT COUNT(*) FROM conferencias WHERE status = 'pendente' AND motivo = 'surpresa'`), 1);
});

test('conferência: loja de uma pessoa só não trava, e a lista diária não acumula', () => {
  const l = loja();
  for (let i = 0; i < 15; i++) l.prod({ nome: `P${i}` }, 10_000, 1_000_000);
  conf.rotinaDiaria(l.bd);
  conf.rotinaDiaria(l.bd);
  assert.equal(l.bd.valor('SELECT COUNT(*) FROM conferencias'), 10);
  const [x] = conf.paraContar(l.dono) as any[];
  conf.contar(l.dono, x.id, 0);
  conf.contar(l.dono, x.id, 0);
  conf.decidir(l.dono, x.id, { acao: 'acertar', causa: 'desconhecida' });
  assert.equal(l.p(x.produto_id).estoque, 0);
});

test('inventário: quem conta não vê a diferença e o acerto precisa de liberação', async () => {
  const l = loja();
  const p = l.prod({}, 10_000);
  usuario(l.bd, 'Zeca', 'Estoquista');
  const { chamar, entrar } = await api(l.bd);
  const c = await entrar('zeca');
  const { id } = (await chamar('POST', '/inventarios', { nome: 'Geral' }, c)).j;
  await chamar('POST', `/inventarios/${id}/contagem`, { produto_id: p, contado: 8000 }, c);
  assert.equal((await chamar('GET', `/inventarios/${id}`, undefined, c)).j.itens[0].sistema, undefined);
  assert.equal((await chamar('POST', `/inventarios/${id}/concluir`, undefined, c)).j.codigo, 'AUTORIZACAO');
  l.bd.exec('UPDATE usuarios SET senha = ? WHERE codigo = 101', cifrar('ação: 100%'));
  assert.equal((await chamar('POST', `/inventarios/${id}/concluir`, undefined, { ...c, 'x-autorizacao': `101:${encodeURIComponent('ação: 100%')}` })).status, 200);
  assert.equal(l.p(p).estoque, 8000);
});
