import { DE_EMPRESA, horaLembrete, marcarHora, responderLembrete } from '../servicos/lembrete.ts';
import { saude } from '../servicos/saude.ts';
import { type Criterio, CRITERIOS, curvaAbc } from '../servicos/abc.ts';
import { z } from 'zod';
import { pct, reais, somaDias, somaMeses } from '../../shared/numeros.ts';
import { FORMAS } from '../../shared/regras.ts';
import type { Rotas } from '../app.ts';
import { filtroBusca, normaliza } from '../banco.ts';
import { lerConfig } from '../config.ts';
import { agora, type Contexto, Erro, hoje, naoAchou } from '../nucleo.ts';
import { caixaAberto, exigirDinheiro, lancar } from '../servicos/caixa.ts';
import { baixar } from '../servicos/fiado.ts';
import { conferirCodigo } from '../servicos/compras.ts';
import { exportar, importarContas } from '../servicos/dados.ts';
import { definirMeta, metas } from '../servicos/metas.ts';
import { acerto, acertoDe } from '../servicos/acerto.ts';
import { comissoes, comissoesDe, compararVendas, fluxo, gerar, livroCaixa, painel, RELATORIOS, resultado } from '../servicos/relatorios.ts';
import { curto, data, int, periodo, pos, texto } from './comum.ts';

export function rotasFinanceiro({ bd, rota, boletos }: Rotas) {
  rota('GET', '/categorias-financeiras', null, ({ c }) => {
    if (!c.pode('compras.gerir')) c.exigir('financeiro.ver');
    return bd.todos('SELECT * FROM categorias_fin ORDER BY tipo, nome');
  });
  rota('POST', '/categorias-financeiras', 'financeiro.editar', ({ corpo }) => {
    if (bd.um('SELECT 1 FROM categorias_fin WHERE nome = ?', corpo.nome)) throw new Erro('Esta categoria já existe.');
    return { id: bd.inserir('categorias_fin', { ...corpo, tipo: corpo.grupo === 'receita' ? 'receber' : 'pagar' }) };
  }, z.object({ nome: curto.min(2), grupo: z.enum(['receita', 'despesa', 'imposto', 'mercadoria', 'retirada']) }));

  rota('GET', '/titulos', 'financeiro.ver', ({ q }) => {
    const tipo = q.tipo === 'receber' ? 'receber' : 'pagar';
    const onde = ['t.tipo = ?'];
    const args: string[] = [tipo];
    const h = hoje();
    if (q.situacao === 'vencidas') { onde.push(`t.status='aberto' AND t.vencimento < ?`); args.push(h); }
    else if (q.situacao === 'pagas') { onde.push(`t.status='pago' AND t.vencimento BETWEEN ? AND ?`); const p = periodo(q); args.push(p.de, p.ate); }
    else if (q.situacao === 'periodo') { onde.push(`t.status<>'cancelado' AND t.vencimento BETWEEN ? AND ?`); const p = periodo(q); args.push(p.de, p.ate); }
    else onde.push(`t.status='aberto'`);
    if (q.boletos === '1') onde.push('t.codigo_barras IS NOT NULL');
    if (q.q) {
      const f = filtroBusca(`LOWER(t.descricao || ' ' || COALESCE(c.busca,'') || ' ' || COALESCE(f.busca,''))`, q.q);
      onde.push(f.sql); args.push(...f.args);
    }
    return bd.todos(`SELECT t.*, t.valor - t.pago AS saldo, COALESCE(c.nome, f.nome) AS pessoa, COALESCE(c.telefone, f.telefone) AS telefone, k.nome AS categoria, (SELECT b.status FROM boletos b WHERE b.titulo_id = t.id AND b.status IN ('pendente','registrado','recusado','cancelando')) AS boleto FROM titulos t LEFT JOIN clientes c ON c.id=t.cliente_id LEFT JOIN fornecedores f ON f.id=t.fornecedor_id LEFT JOIN categorias_fin k ON k.id=t.categoria_id WHERE ${onde.join(' AND ')} ORDER BY t.vencimento, t.id LIMIT 1000`, ...args);
  });
  rota('POST', '/titulos/importar', 'financeiro.editar', ({ c, corpo }) => importarContas(c, corpo.tipo, corpo.linhas, corpo.simular), z.object({ tipo: z.enum(['receber', 'pagar']), simular: z.boolean(), linhas: z.array(z.record(z.string(), z.any())).min(1).max(20_000) }));
  rota('POST', '/exportar', 'dados.exportar', ({ c, corpo }) => exportar(c, corpo.tipo, corpo.tudo), z.object({ tipo: z.enum(['clientes', 'produtos', 'pagar', 'receber']), tudo: z.boolean().default(false) }));

  const categoria = (id: number, tipo: string) => { if (!bd.um('SELECT 1 FROM categorias_fin WHERE id = ? AND tipo = ?', id, tipo)) throw new Erro('Escolha a categoria da conta.'); };
  /** Empresa digitada pelo nome: usa a que já existe ou cadastra. */
  const empresaPeloNome = (nome: string): number => {
    const busca = normaliza(nome);
    const f = bd.todos('SELECT id, nome, fantasia FROM fornecedores WHERE ativo = 1').find((x) => normaliza(x.nome) === busca || (x.fantasia && normaliza(x.fantasia) === busca));
    return f?.id ?? bd.inserir('fornecedores', { nome: nome.trim(), busca, criado_em: agora() });
  };
  const conta = z.object({ tipo: z.enum(['receber', 'pagar']), descricao: curto.min(2, 'descreva a conta'), categoria_id: int, fornecedor_id: int.nullish(), empresa: curto.optional(), cliente_id: int.nullish(), boleto: z.boolean().default(false), vencimento: data, valor: int.min(1, 'informe o valor'), parcelas: int.min(1).max(120).default(1), recorrente: z.boolean().default(false), documento: curto.optional(), obs: texto.optional(), codigo_barras: curto.nullish() });
  rota('POST', '/titulos', 'financeiro.editar', ({ c, corpo }) => {
    const r = bd.transacao(() => {
      const { parcelas, recorrente, boleto, empresa, ...t } = corpo;
      categoria(t.categoria_id, t.tipo);
      if (t.tipo === 'receber' ? t.fornecedor_id || empresa : t.cliente_id) throw new Erro('Conta a pagar é de empresa, e conta a receber é de cliente.');
      if (t.cliente_id && !bd.um('SELECT 1 FROM clientes WHERE id = ?', t.cliente_id)) throw naoAchou('Cliente');
      if (empresa?.trim()) t.fornecedor_id = empresaPeloNome(empresa);
      if (t.codigo_barras && parcelas > 1) throw new Erro('Cada boleto tem o seu código. Lance uma conta por boleto.');
      t.codigo_barras = conferirCodigo(c, t.codigo_barras);
      const ids: number[] = [];
      // `forma` é o que mantém a conta sempre com boleto, igual à venda a prazo.
      for (let i = 0; i < parcelas; i++) ids.push(bd.inserir('titulos', { ...t, ...(boleto ? { forma: 'boleto' } : {}), recorrente: recorrente ? 1 : 0, parcela: parcelas > 1 ? `${i + 1}/${parcelas}` : null, vencimento: somaMeses(t.vencimento, i), emissao: hoje(), criado_em: agora() }));
      c.auditar('conta.criar', 'titulo', ids[0], { tipo: t.tipo, descricao: t.descricao, valor: t.valor, parcelas });
      return { id: ids[0]!, boletos: boleto ? boletos.criar(c, ids) : [] };
    });
    void (async () => { for (const b of r.boletos) await boletos.processar(b); })().catch((e) => console.error('Boleto da conta', r.id, e));
    return r;
  }, conta);
  rota('PUT', '/titulos/:id', 'financeiro.editar', ({ c, id, corpo }) => {
    const t = bd.um('SELECT * FROM titulos WHERE id = ?', id);
    if (!t) throw naoAchou('Conta');
    if (t.status !== 'aberto') throw new Erro('Só contas em aberto podem ser alteradas.');
    if (corpo.valor !== undefined && corpo.valor !== t.valor && (t.venda_id || t.compra_id || t.pago)) throw new Erro('O valor desta conta vem de uma venda, compra ou já tem pagamento.');
    if (corpo.codigo_barras !== undefined) corpo.codigo_barras = conferirCodigo(c, corpo.codigo_barras, id);
    if (corpo.categoria_id !== undefined) categoria(corpo.categoria_id, t.tipo);
    if (((corpo.vencimento ?? t.vencimento) !== t.vencimento || (corpo.valor ?? t.valor) !== t.valor) && bd.um(`SELECT 1 FROM boletos WHERE titulo_id = ? AND status IN ('pendente','registrado','recusado','cancelando')`, id)) throw new Erro('Esta conta tem um boleto com o cliente. Cancele o boleto antes de mudar o valor ou o vencimento.');
    bd.atualizar('titulos', id, corpo);
    c.auditar('conta.alterar', 'titulo', id, { antes: { vencimento: t.vencimento, valor: t.valor }, depois: corpo });
  }, z.object({ descricao: curto.min(2).optional(), vencimento: data.optional(), valor: int.min(1).optional(), categoria_id: int.optional(), obs: texto.optional(), codigo_barras: curto.nullish() }));

  type Baixa = { principal: number; juros: number; desconto: number; forma: string; data: string; do_caixa: boolean };
  const pagarConta = (c: Contexto, id: number, corpo: Baixa) => bd.transacao(() => {
    const t = bd.um('SELECT * FROM titulos WHERE id = ?', id);
    if (!t) throw naoAchou('Conta');
    if (t.tipo === 'receber' && t.cliente_id) throw new Erro('Receba a conta pela ficha do cliente, para sair o recibo.');
    if (corpo.data > hoje()) throw new Erro('A data do pagamento está no futuro.');
    if (t.tipo === 'receber' && corpo.desconto * 10_000 > (t.valor - t.pago) * c.usuario.desconto_max) c.exigirMaster(`O desconto passa do limite de ${pct(c.usuario.desconto_max)}. Só o acesso master pode liberar.`);
    let caixa_id: number | null = null;
    const valor = corpo.principal + corpo.juros;
    if (corpo.do_caixa) {
      const cx = caixaAberto(c);
      if (!cx) throw new Erro('Abra o caixa para pagar com o dinheiro dele.', 409, 'CAIXA_FECHADO');
      caixa_id = cx.id;
      if (t.tipo === 'pagar' && corpo.forma === 'dinheiro') exigirDinheiro(c, cx.id, valor);
      lancar(c, cx.id, t.tipo === 'pagar' ? 'pagamento' : 'recebimento', corpo.forma, t.tipo === 'pagar' ? -valor : valor, { tipo: 'titulo', id, obs: t.descricao });
    }
    baixar(c, id, { principal: corpo.principal, juros: corpo.juros, desconto: corpo.desconto, forma: corpo.forma, data: corpo.data, caixa_id });
    c.auditar('conta.baixa', 'titulo', id, { valor, forma: corpo.forma });
  });
  rota('POST', '/titulos/:id/baixar', 'financeiro.editar', ({ c, id, corpo }) => pagarConta(c, id, corpo), z.object({ principal: pos, juros: pos.default(0), desconto: pos.default(0), forma: z.enum(Object.keys(FORMAS) as [string, ...string[]]), data, do_caixa: z.boolean().default(false) }).refine((b) => b.principal + b.desconto > 0, 'informe o valor'));

  /* Boletos das empresas, para quem está no caixa. Só aparecem contas de empresa ou com código de barras: salário e retirada do dono não. */
  rota('GET', '/pagar/boletos', 'contas.boletos', ({ q }) => {
    const h = hoje();
    const [onde, ordem, ...args] = q.ver === 'pagos' ? [`t.status = 'pago' AND (SELECT MAX(data) FROM baixas b WHERE b.titulo_id = t.id AND b.estornada = 0) >= ?`, 'pago_em DESC', somaDias(h, -30)] : q.ver === 'proximos' ? [`t.status = 'aberto' AND t.vencimento > ?`, 't.vencimento', h] : [`t.status = 'aberto' AND t.vencimento <= ?`, 't.vencimento', h];
    return bd.todos(`SELECT t.id, t.descricao, t.parcela, t.vencimento, t.valor, t.valor - t.pago AS saldo, t.codigo_barras, f.nome AS empresa, (SELECT MAX(data) FROM baixas b WHERE b.titulo_id = t.id AND b.estornada = 0) AS pago_em
      FROM titulos t LEFT JOIN fornecedores f ON f.id = t.fornecedor_id WHERE ${DE_EMPRESA} AND ${onde} ORDER BY ${ordem}, t.id LIMIT 300`, ...args as string[]);
  });
  rota('GET', '/pagar/lembrete', 'contas.boletos', ({ c }) => horaLembrete(c));
  rota('PUT', '/pagar/lembrete', 'contas.boletos', ({ c, corpo }) => marcarHora(c, corpo.hora), z.object({ hora: z.string().nullable() }));
  rota('POST', '/pagar/lembrete/responder', 'contas.boletos', ({ c, corpo }) => responderLembrete(c, corpo.adiar), z.object({ adiar: z.number().int().min(1).max(240).nullish() }));
  rota('GET', '/pagar/opcoes', 'contas.boletos', () => ({ empresas: bd.todos('SELECT id, nome FROM fornecedores WHERE ativo = 1 ORDER BY nome'), categorias: bd.todos(`SELECT id, nome FROM categorias_fin WHERE tipo = 'pagar' AND grupo <> 'retirada' ORDER BY nome`) }));
  rota('POST', '/pagar/boletos', 'contas.boletos', ({ c, corpo }) => bd.transacao(() => {
    if (!bd.um(`SELECT 1 FROM categorias_fin WHERE id = ? AND tipo = 'pagar' AND grupo <> 'retirada'`, corpo.categoria_id)) throw new Erro('Escolha do que é o boleto.');
    const nome = corpo.empresa.trim(), fornecedor_id = empresaPeloNome(nome);
    const id = bd.inserir('titulos', { tipo: 'pagar', fornecedor_id, categoria_id: corpo.categoria_id, descricao: corpo.descricao.trim() || `Boleto ${nome}`, vencimento: corpo.vencimento, valor: corpo.valor, codigo_barras: conferirCodigo(c, corpo.codigo_barras), emissao: hoje(), criado_em: agora() });
    c.auditar('conta.criar', 'titulo', id, { descricao: corpo.descricao || nome, valor: corpo.valor, boleto: true });
    return { id };
  }), z.object({ empresa: curto.min(2, 'informe a empresa'), categoria_id: int, descricao: curto.default(''), valor: int.min(1, 'informe o valor'), vencimento: data, codigo_barras: curto.nullish() }));
  rota('POST', '/pagar/boletos/:id/pagar', 'contas.boletos', ({ c, id, corpo }) => {
    const t = bd.um(`SELECT t.* FROM titulos t WHERE t.id = ? AND ${DE_EMPRESA}`, id);
    if (!t) throw naoAchou('Boleto');
    if (t.status !== 'aberto') throw new Erro('Este boleto já foi pago ou cancelado.');
    const saldo = t.valor - t.pago;
    if (corpo.desconto >= saldo) throw new Erro('O desconto não pode ser maior que o boleto.');
    // Dinheiro saindo da gaveta segue a mesma regra da sangria.
    const limite = lerConfig(bd).seguranca.sangria_limite, sai = saldo - corpo.desconto + corpo.juros;
    if (corpo.do_caixa && limite && sai > limite) c.exigirOutraPessoa('caixa.sangria', `Pagar ${reais(sai)} com o dinheiro da gaveta precisa que outra pessoa confira e libere.`);
    return pagarConta(c, id, { ...corpo, principal: saldo - corpo.desconto, data: hoje() });
  }, z.object({ juros: pos.default(0), desconto: pos.default(0), forma: z.enum(['pix', 'transferencia', 'dinheiro', 'debito']), do_caixa: z.boolean().default(false) }));
  rota('POST', '/titulos/:id/estornar', 'financeiro.editar', ({ c, id }) => bd.transacao(() => {
    const bs = bd.todos('SELECT * FROM baixas WHERE titulo_id = ? AND estornada = 0 ORDER BY id DESC', id);
    const b = bs[0];
    if (!b) throw new Erro('Esta conta não tem pagamento para estornar.');
    if (bd.um(`SELECT 1 FROM boletos WHERE titulo_id = ? AND status = 'pago'`, id)) throw new Erro('Esta conta foi paga por boleto. Se a baixa foi feita à mão, desfaça em Boletos.');
    if (b.recebimento_id || b.caixa_id || b.forma === 'devolucao') throw new Erro('Este pagamento passou pelo caixa ou por uma devolução e não pode ser estornado aqui.');
    bd.atualizar('baixas', b.id, { estornada: 1, estornada_em: agora() });
    bd.exec(`UPDATE titulos SET pago = pago - ?, status = 'aberto' WHERE id = ?`, b.principal + b.desconto, id);
    c.auditar('conta.estorno', 'titulo', id, { valor: b.principal });
  }));
  rota('POST', '/titulos/:id/cancelar', 'financeiro.editar', ({ c, id }) => {
    const t = bd.um('SELECT * FROM titulos WHERE id = ?', id);
    if (!t) throw naoAchou('Conta');
    if (t.venda_id || t.compra_id) throw new Erro('Cancele a venda ou a compra que gerou esta conta.');
    if (t.pago || t.status !== 'aberto') throw new Erro('Esta conta já tem pagamento.');
    bd.atualizar('titulos', id, { status: 'cancelado' });
    c.auditar('conta.cancelar', 'titulo', id, { descricao: t.descricao, valor: t.valor });
  });

  rota('GET', '/financeiro/fluxo', 'financeiro.ver', ({ c, q }) => fluxo(c, Math.min(Number(q.dias) || 30, 365)));
  rota('GET', '/financeiro/resultado', 'financeiro.ver', ({ c, q }) => { const p = periodo(q); return resultado(c, p.de, p.ate); });
  rota('GET', '/financeiro/movimento', 'financeiro.ver', ({ c, q }) => { const p = periodo(q); return livroCaixa(c, p.de, p.ate); });
  rota('GET', '/painel', null, ({ c }) => painel(c));
  rota('GET', '/relatorios', null, ({ c }) => Object.entries(RELATORIOS).filter(([, r]) => [r.permissao ?? 'relatorios.ver'].flat().some((p) => c.pode(p)) && (!r.tambem || c.pode(r.tambem))).map(([id, r]) => ({ id, nome: r.nome, descricao: r.descricao, grupo: r.grupo, periodo: r.periodo })));
  rota('GET', '/como-vai', 'financeiro.ver', ({ c, q }) => { const h = hoje().slice(0, 7), m = q.mes ?? h; return saude(c, /^\d{4}-(0[1-9]|1[0-2])$/.test(m) && m <= h ? m : h); });
  rota('GET', '/abc', 'relatorios.ver', ({ c, q }) => { const p = periodo(q); return curvaAbc(c, { ...p, por: z.enum(Object.keys(CRITERIOS) as [Criterio, ...Criterio[]]).catch('faturamento').parse(q.por), categoria_id: Number(q.categoria) || null }); });
  rota('GET', '/relatorios/comparar', 'relatorios.ver', ({ c, q }) => compararVendas(c, { vendedor_id: Number(q.vendedor) || null, categoria_id: Number(q.categoria) || null }));
  /** Só o que foi recebido, no mês em que o cliente pagou. */
  rota('GET', '/acerto', 'relatorios.ver', ({ c, q }) => { const p = periodo(q); return acerto(c, p.de, p.ate); });
  rota('GET', '/acerto/:id', 'relatorios.ver', ({ c, id, q }) => { const p = periodo(q); return acertoDe(c, id, p.de, p.ate); });
  /** O valor da comissão é só para quem paga: o funcionário não vê, nem o dele. */
  rota('GET', '/comissoes', 'relatorios.ver', ({ c, q }) => { const p = periodo(q); return comissoes(c, p.de, p.ate); });
  rota('GET', '/comissoes/:id', 'relatorios.ver', ({ c, id, q }) => { const p = periodo(q); return comissoesDe(c, id, p.de, p.ate); });
  /** Cada pessoa vê só a própria meta; quem vê relatórios acompanha a de todos. */
  rota('GET', '/metas', 'vendas.criar', ({ c, q }) => metas(c, /^\d{4}-(0[1-9]|1[0-2])$/.test(q.mes ?? '') ? q.mes! : hoje().slice(0, 7)));
  rota('PUT', '/metas/:id', 'usuarios.gerir', ({ c, id, corpo }) => definirMeta(c, id, corpo.valor, corpo.mes), z.object({ valor: pos, mes: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'mês inválido') }));
  rota('GET', '/relatorios/:nome', null, ({ c, q, p }) => { const d = periodo(q); return gerar(c, p.nome!, d.de, d.ate); });
}
