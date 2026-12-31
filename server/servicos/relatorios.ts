import { asaasParado, semConfirmar } from './boletos.ts';
import { podeAtualizar, temNova } from './atualizacao.ts';
import { quantosAvisos } from './oportunidades.ts';
import { esquecidas, ladoDe } from './chat.ts';
import { alertaCopia } from './copia.ts';
import { pixSoltos } from './pix.ts';
import { lerTrilha, ultimaConferencia } from './seguranca.ts';
import { aplicaPct, somaDias, somaMeses } from '../../shared/numeros.ts';
import { CAUSAS } from '../../shared/regras.ts';
import type { Permissao } from '../../shared/permissoes.ts';
import type { Banco, Linha } from '../banco.ts';
import { lerConfig } from '../config.ts';
import { agora, type Contexto, Erro, hoje } from '../nucleo.ts';
import { sugestaoCompra } from './estoque.ts';
import { SQL_CANCELADAS } from './fechamento.ts';
import { metas } from './metas.ts';

const fim = (d: string) => `${d} 23:59:59`;
export const V = `v.status = 'concluida' AND v.concluida_em BETWEEN ? AND ?`;
/** Receita e custo do item já sem o que foi devolvido. */
export const LIQ = `ROUND(i.total * (i.quantidade - i.devolvido) * 1.0 / i.quantidade)`;
export const CUS = `ROUND(i.custo4 * (i.quantidade - i.devolvido) / 100000.0)`;

/** O percentual fica gravado em cada venda: mudar a comissão de alguém não altera os meses passados. */
const BASE = '(v.total - v.frete - v.devolvido)';
const COM = `ROUND(${BASE} * COALESCE(v.comissao_pct, 0) / 10000.0)`;
const FIADO = `(SELECT COALESCE(SUM(t.valor - t.pago), 0) FROM titulos t WHERE t.venda_id = v.id AND t.status = 'aberto')`;
export const porVendedor = (bd: Banco, de: string, ate: string, id: number | null = null) =>
  bd.todos(`SELECT u.id, u.nome, COUNT(*) AS n, SUM(v.desconto) AS desconto, SUM(v.devolvido) AS devolvido, SUM(${BASE}) AS total, SUM(${FIADO}) AS em_aberto, SUM(${COM}) AS comissao FROM vendas v JOIN usuarios u ON u.id=v.vendedor_id WHERE ${V} ${id ? 'AND u.id = ?' : ''} GROUP BY u.id ORDER BY total DESC`, de, fim(ate), ...(id ? [id] : []))
    .map((x): Linha => ({ ...x, pct: x.total ? Math.round((x.comissao / x.total) * 10_000) : 0 }));

export const comissoes = (c: Contexto, de: string, ate: string) => ({ linhas: porVendedor(c.bd, de, ate, null) });
export function comissoesDe(c: Contexto, id: number, de: string, ate: string) {
  c.exigir('relatorios.ver');
  const u = c.bd.um('SELECT id, nome, comissao FROM usuarios WHERE id = ?', id);
  if (!u) throw new Erro('Vendedor não encontrado.', 404);
  return { ...u, resumo: porVendedor(c.bd, de, ate, id)[0] ?? null, vendas: c.bd.todos(`SELECT v.id, v.concluida_em, c.nome AS cliente, v.total, v.frete, v.devolvido, ${BASE} AS base, v.comissao_pct AS pct, ${FIADO} AS em_aberto, ${COM} AS comissao FROM vendas v LEFT JOIN clientes c ON c.id = v.cliente_id WHERE ${V} AND v.vendedor_id = ? ORDER BY v.id`, de, fim(ate), id) };
}

/** Vendas mês a mês, de todos os anos. O mês corrente ainda não fechou: vai junto o mesmo trecho dos períodos anteriores. */
export function compararVendas(c: Contexto, f: { vendedor_id: number | null; categoria_id: number | null }) {
  const filtro = `${f.vendedor_id ? 'AND v.vendedor_id = ?' : ''} ${f.categoria_id ? 'AND p.categoria_id = ?' : ''}`;
  const args = [f.vendedor_id, f.categoria_id].filter((x): x is number => !!x);
  const custo = c.pode('produtos.ver_custo');
  const buscar = (grupo: string, de: string, ate: string) => (f.categoria_id
    ? c.bd.todos(`SELECT ${grupo} AS mes, COUNT(DISTINCT v.id) AS n, SUM(${LIQ}) AS total, SUM(${CUS}) AS custo FROM venda_itens i JOIN vendas v ON v.id=i.venda_id JOIN produtos p ON p.id=i.produto_id WHERE ${V} ${filtro} GROUP BY mes ORDER BY mes`, de, fim(ate), ...args)
    : c.bd.todos(`SELECT ${grupo} AS mes, COUNT(*) AS n, SUM(v.total-v.devolvido) AS total, SUM(v.custo) AS custo FROM vendas v WHERE ${V} ${filtro} GROUP BY mes ORDER BY mes`, de, fim(ate), ...args)
  ).map(({ custo: k, ...x }): Linha => ({ ...x, lucro: custo ? x.total - k : null }));
  const h = hoje();
  const trecho = (ate: string) => buscar(`'x'`, `${ate.slice(0, 7)}-01`, ate)[0] ?? { n: 0, total: 0, lucro: custo ? 0 : null };
  const ano = h.slice(0, 4);
  const anoAte = (a: string, ate: string) => buscar(`'x'`, `${a}-01-01`, ate)[0] ?? { n: 0, total: 0, lucro: custo ? 0 : null };
  return {
    hoje: h, com_lucro: custo, meses: buscar('substr(v.concluida_em,1,7)', '0000-01-01', h),
    ate_hoje: { mes: trecho(h), mes_anterior: trecho(somaMeses(h, -1)), ano_passado: trecho(somaMeses(h, -12)), ano: anoAte(ano, h), ano_anterior: anoAte(String(Number(ano) - 1), somaMeses(h, -12)) },
  };
}

/** Livro-caixa: tudo que entrou e saiu de verdade, no caixa ou no banco. Venda a prazo só aparece quando é paga. */
export function livroCaixa(c: Contexto, de: string, ate: string) {
  const l = c.bd.todos(`
    SELECT substr(m.quando,1,10) AS dia, m.tipo, m.forma, COUNT(*) AS n, SUM(m.valor) AS valor, NULL AS descricao, NULL AS pessoa FROM caixa_movimentos m
      WHERE m.quando BETWEEN ? AND ? AND m.forma NOT IN ('prazo','boleto','carteira','vale') AND m.tipo IN ('venda','cancelamento','devolucao','recebimento') GROUP BY 1, 2, 3
    UNION ALL SELECT substr(m.quando,1,10), 'pagamento', m.forma, 1, m.valor, m.obs, f.nome FROM caixa_movimentos m LEFT JOIN titulos t ON m.ref_tipo = 'titulo' AND t.id = m.ref_id LEFT JOIN fornecedores f ON f.id = t.fornecedor_id WHERE m.quando BETWEEN ? AND ? AND m.tipo = 'pagamento'
    UNION ALL SELECT b.data, CASE t.tipo WHEN 'pagar' THEN 'pagamento' ELSE 'recebimento' END, b.forma, 1, (b.principal + b.juros) * CASE t.tipo WHEN 'pagar' THEN -1 ELSE 1 END, t.descricao || COALESCE(' ' || t.parcela, ''), COALESCE(c.nome, f.nome)
      FROM baixas b JOIN titulos t ON t.id = b.titulo_id LEFT JOIN clientes c ON c.id = t.cliente_id LEFT JOIN fornecedores f ON f.id = t.fornecedor_id WHERE b.caixa_id IS NULL AND b.estornada = 0 AND b.forma NOT IN ('devolucao','vale') AND b.principal + b.juros > 0 AND b.data BETWEEN ? AND ?
    UNION ALL SELECT o.pago_em, 'recebimento', 'boleto', 1, o.excedente, 'Boleto pago em duplicidade (virou crédito)', c.nome FROM boletos o JOIN clientes c ON c.id = o.cliente_id WHERE o.excedente > 0 AND o.pago_em BETWEEN ? AND ?
    ORDER BY 1 DESC, 2, 3`, de, fim(ate), de, fim(ate), de, ate, de, ate);
  return { linhas: l, entrou: l.reduce((s, x) => s + Math.max(0, x.valor), 0), saiu: -l.reduce((s, x) => s + Math.min(0, x.valor), 0) };
}

export type Coluna = { chave: string; titulo: string; tipo: 'texto' | 'venda' | 'formas' | 'dinheiro' | 'qtd' | 'numero' | 'data' | 'pct' | 'custo'; soma?: boolean; custo?: boolean };
type Relatorio = { nome: string; descricao: string; grupo: string; periodo: boolean; permissao?: Permissao | Permissao[]; /** Exigida além da permissão de relatórios. */ tambem?: Permissao; colunas: Coluna[]; dados: (bd: Banco, de: string, ate: string, c: Contexto) => Linha[] };
const col = (chave: string, titulo: string, tipo: Coluna['tipo'] = 'texto', o: Partial<Coluna> = {}): Coluna => ({ chave, titulo, tipo, soma: tipo === 'dinheiro', ...o });
const lucro = [col('custo', 'Custo', 'dinheiro', { custo: true }), col('lucro', 'Lucro bruto', 'dinheiro', { custo: true }), col('margem', 'Margem', 'pct', { custo: true })];
const comMargem = (l: Linha[]) => l.map((x) => ({ ...x, lucro: x.total - x.custo, margem: x.total ? Math.round(((x.total - x.custo) / x.total) * 10_000) : 0 }));

const ALTERACOES = [col('quando', 'Quando', 'data'), col('nome', 'O que foi'), col('item', 'Produto, venda ou caixa'), col('antes', 'Antes'), col('depois', 'Depois'), col('valor', 'Mudança'), col('detalhe', 'Motivo e detalhes'), col('quem', 'Quem fez'), col('autorizou', 'Quem liberou')];

export const RELATORIOS: Record<string, Relatorio> = {
  vendas_dia: { nome: 'Vendas por dia', descricao: 'Total, ticket médio e lucro de cada dia', grupo: 'Vendas', periodo: true,
    colunas: [col('dia', 'Dia', 'data'), col('n', 'Vendas', 'numero', { soma: true }), col('total', 'Total', 'dinheiro'), col('ticket', 'Ticket médio', 'dinheiro', { soma: false }), ...lucro],
    dados: (bd, de, ate) => comMargem(bd.todos(`SELECT substr(v.concluida_em,1,10) AS dia, COUNT(*) AS n, SUM(v.total-v.devolvido) AS total, SUM(v.custo) AS custo, ROUND(SUM(v.total-v.devolvido)*1.0/COUNT(*)) AS ticket FROM vendas v WHERE ${V} GROUP BY dia ORDER BY dia`, de, fim(ate))) },
  vendas_produto: { nome: 'Vendas por produto (curva ABC)', descricao: 'O que mais vende e quanto cada item pesa no faturamento', grupo: 'Vendas', periodo: true,
    colunas: [col('classe', 'ABC'), col('codigo', 'Código'), col('nome', 'Produto'), col('quantidade', 'Qtd.', 'qtd'), col('unidade', 'Un.'), col('total', 'Total', 'dinheiro'), col('parte', '% do total', 'pct'), ...lucro],
    dados: (bd, de, ate) => {
      const l = comMargem(bd.todos(`SELECT p.codigo, p.nome, p.unidade, SUM(i.quantidade-i.devolvido) AS quantidade, SUM(${LIQ}) AS total, SUM(${CUS}) AS custo FROM venda_itens i JOIN vendas v ON v.id=i.venda_id JOIN produtos p ON p.id=i.produto_id WHERE ${V} GROUP BY p.id HAVING quantidade > 0 ORDER BY total DESC`, de, fim(ate))) as Linha[];
      const t = l.reduce((s, x) => s + x.total, 0) || 1;
      let ac = 0;
      return l.map((x) => { const antes = ac / t; ac += x.total; return { ...x, parte: Math.round((x.total / t) * 10_000), classe: antes < 0.8 ? 'A' : antes < 0.95 ? 'B' : 'C' }; });
    } },
  vendas_embalagem: { nome: 'Vendas por embalagem', descricao: 'Quanto de cada produto saiu solto, em saco, fardo ou caixa', grupo: 'Vendas', periodo: true,
    colunas: [col('nome', 'Produto'), col('embalagem', 'Como foi vendido'), col('vendidas', 'Vendidas', 'qtd'), col('quantidade', 'Saiu do estoque', 'qtd'), col('unidade', 'Un.'), col('total', 'Total', 'dinheiro'), ...lucro],
    dados: (bd, de, ate) => comMargem(bd.todos(`SELECT p.nome, COALESCE(i.emb_nome, 'Solto (' || p.unidade || ')') AS embalagem, SUM((i.quantidade-i.devolvido)*1000.0/COALESCE(i.emb_fator, 1000)) AS vendidas, SUM(i.quantidade-i.devolvido) AS quantidade, p.unidade, SUM(${LIQ}) AS total, SUM(${CUS}) AS custo
      FROM venda_itens i JOIN vendas v ON v.id=i.venda_id JOIN produtos p ON p.id=i.produto_id WHERE ${V} AND EXISTS (SELECT 1 FROM produto_embalagens e WHERE e.produto_id = p.id) GROUP BY p.id, embalagem HAVING quantidade > 0 ORDER BY p.nome, total DESC`, de, fim(ate))) },
  vendas_categoria: { nome: 'Vendas por categoria', descricao: 'Faturamento e margem por setor da loja', grupo: 'Vendas', periodo: true,
    colunas: [col('nome', 'Categoria'), col('total', 'Total', 'dinheiro'), ...lucro],
    dados: (bd, de, ate) => comMargem(bd.todos(`SELECT COALESCE(c.nome,'Sem categoria') AS nome, SUM(${LIQ}) AS total, SUM(${CUS}) AS custo FROM venda_itens i JOIN vendas v ON v.id=i.venda_id JOIN produtos p ON p.id=i.produto_id LEFT JOIN categorias c ON c.id=p.categoria_id WHERE ${V} GROUP BY c.id ORDER BY total DESC`, de, fim(ate))) },
  comissoes: { nome: 'Vendas por vendedor', descricao: 'Total, descontos dados e comissão de cada pessoa', grupo: 'Vendas', periodo: true,
    colunas: [col('nome', 'Vendedor'), col('n', 'Vendas', 'numero', { soma: true }), col('desconto', 'Descontos dados', 'dinheiro'), col('total', 'Total vendido', 'dinheiro'), col('pct', 'Comissão', 'pct'), col('comissao', 'Comissão pela data da venda', 'dinheiro')],
    dados: (bd, de, ate) => porVendedor(bd, de, ate) },
  formas: { nome: 'Formas de pagamento', descricao: 'Quanto foi vendido em dinheiro, Pix, cartão, boleto e carteira', grupo: 'Vendas', periodo: true,
    colunas: [col('forma', 'Forma'), col('n', 'Pagamentos', 'numero', { soma: true }), col('total', 'Total', 'dinheiro')],
    dados: (bd, de, ate) => bd.todos(`SELECT p.forma, COUNT(*) AS n, SUM(p.valor) AS total FROM venda_pagamentos p JOIN vendas v ON v.id=p.venda_id WHERE ${V} GROUP BY p.forma ORDER BY total DESC`, de, fim(ate)) },
  cancelamentos: { nome: 'Cancelamentos', descricao: 'Vendas canceladas no período, pelo dia do cancelamento: valor, motivo, quem cancelou e quem autorizou', grupo: 'Vendas', periodo: true, permissao: ['relatorios.ver', 'vendas.cancelar'],
    colunas: [col('cancelada_em', 'Cancelada em', 'data'), col('id', 'Venda', 'venda'), col('concluida_em', 'Vendida em', 'data'), col('cliente', 'Cliente'), col('vendedor', 'Vendedor'), col('formas', 'Pagamento', 'formas'), col('total', 'Valor', 'dinheiro'), col('motivo', 'Motivo'), col('cancelou', 'Quem cancelou'), col('autorizou', 'Quem autorizou')],
    dados: (bd, de, ate) => bd.todos(`${SQL_CANCELADAS} AND v.cancelada_em BETWEEN ? AND ? ORDER BY v.cancelada_em`, de, fim(ate)) },
  clientes: { nome: 'Melhores clientes', descricao: 'Quem mais compra e quando comprou pela última vez', grupo: 'Clientes', periodo: true,
    colunas: [col('nome', 'Cliente'), col('telefone', 'Telefone'), col('n', 'Compras', 'numero', { soma: true }), col('total', 'Total', 'dinheiro'), col('ultima', 'Última compra', 'data')],
    dados: (bd, de, ate) => bd.todos(`SELECT c.nome, c.telefone, COUNT(*) AS n, SUM(v.total-v.devolvido) AS total, MAX(v.concluida_em) AS ultima FROM vendas v JOIN clientes c ON c.id=v.cliente_id WHERE ${V} GROUP BY c.id ORDER BY total DESC LIMIT 200`, de, fim(ate)) },
  fiado: { nome: 'Contas de clientes em aberto', descricao: 'Quanto cada cliente deve e o que já venceu', grupo: 'Clientes', periodo: false, tambem: 'clientes.ver_fiado',
    colunas: [col('nome', 'Cliente'), col('telefone', 'Telefone'), col('limite', 'Limite', 'dinheiro', { soma: false }), col('devendo', 'Deve', 'dinheiro'), col('vencido', 'Vencido', 'dinheiro'), col('mais_antigo', 'Venc. mais antigo', 'data')],
    dados: (bd) => bd.todos(`SELECT c.nome, c.telefone, c.limite, SUM(t.valor-t.pago) AS devendo, SUM(CASE WHEN t.vencimento < ? THEN t.valor-t.pago ELSE 0 END) AS vencido, MIN(t.vencimento) AS mais_antigo FROM titulos t JOIN clientes c ON c.id=t.cliente_id WHERE t.tipo='receber' AND t.status='aberto' GROUP BY c.id ORDER BY vencido DESC, devendo DESC`, hoje()) },
  estoque: { nome: 'Posição de estoque', descricao: 'Saldo e valor parado em cada produto', grupo: 'Estoque', periodo: false,
    colunas: [col('codigo', 'Código'), col('nome', 'Produto'), col('categoria', 'Categoria'), col('estoque', 'Saldo', 'qtd'), col('unidade', 'Un.'), col('custo4', 'Custo médio', 'custo', { custo: true }), col('valor_custo', 'Valor (custo)', 'dinheiro', { custo: true }), col('valor_venda', 'Valor (venda)', 'dinheiro')],
    dados: (bd) => bd.todos(`SELECT p.codigo, p.nome, p.unidade, c.nome AS categoria, p.estoque, p.custo4, ROUND(p.estoque*p.custo4/100000.0) AS valor_custo, ROUND(p.estoque*p.preco/1000.0) AS valor_venda FROM produtos p LEFT JOIN categorias c ON c.id=p.categoria_id WHERE p.ativo=1 AND p.controla_estoque=1 ORDER BY valor_custo DESC`) },
  parados: { nome: 'Produtos parados', descricao: 'Tem no estoque, mas não vendeu no período', grupo: 'Estoque', periodo: true,
    colunas: [col('codigo', 'Código'), col('nome', 'Produto'), col('estoque', 'Saldo', 'qtd'), col('unidade', 'Un.'), col('valor_custo', 'Valor parado', 'dinheiro', { custo: true }), col('ultima', 'Última venda', 'data')],
    dados: (bd, de, ate) => bd.todos(`SELECT p.codigo, p.nome, p.unidade, p.estoque, ROUND(p.estoque*p.custo4/100000.0) AS valor_custo, (SELECT MAX(quando) FROM movimentos m WHERE m.produto_id=p.id AND m.tipo IN ('venda','abertura')) AS ultima FROM produtos p WHERE p.ativo=1 AND p.estoque>0 AND NOT EXISTS (SELECT 1 FROM movimentos m WHERE m.produto_id=p.id AND m.tipo IN ('venda','abertura') AND m.quantidade<0 AND m.quando BETWEEN ? AND ?) ORDER BY valor_custo DESC`, de, fim(ate)) },
  perdas: { nome: 'Perdas e ajustes', descricao: 'Quebras, vencidos, uso interno e correções', grupo: 'Estoque', periodo: true,
    colunas: [col('quando', 'Data', 'data'), col('nome', 'Produto'), col('tipo', 'Motivo'), col('quantidade', 'Qtd.', 'qtd'), col('valor', 'Valor', 'dinheiro', { custo: true }), col('usuario', 'Quem lançou'), col('obs', 'Observação')],
    dados: (bd, de, ate) => bd.todos(`SELECT m.quando, p.nome, m.tipo, m.quantidade, ROUND(m.quantidade*m.custo4/100000.0) AS valor, u.nome AS usuario, m.obs FROM movimentos m JOIN produtos p ON p.id=m.produto_id LEFT JOIN usuarios u ON u.id=m.usuario_id WHERE m.tipo IN ('ajuste','perda','vencido','uso','inventario','bonificacao') AND m.quando BETWEEN ? AND ? ORDER BY m.id DESC`, de, fim(ate)) },
  conferencias: { nome: 'Conferências de estoque', descricao: 'O que foi contado, a diferença, a causa e quem decidiu', grupo: 'Estoque', periodo: true, permissao: 'estoque.divergencias',
    colunas: [col('fechada_em', 'Data', 'data'), col('nome', 'Produto'), col('sistema', 'Sistema', 'qtd'), col('contado', 'Contado', 'qtd'), col('diferenca', 'Diferença', 'qtd'), col('valor', 'Valor', 'dinheiro', { custo: true }), col('situacao', 'Situação'), col('causa', 'Causa'), col('contou', 'Quem contou'), col('decidiu', 'Quem decidiu'), col('obs', 'Observação')],
    dados: (bd, de, ate) => bd.todos(`SELECT x.fechada_em, p.nome, k.sistema, k.contado, x.diferenca, x.valor, CASE x.status WHEN 'conferido' THEN 'Certo' WHEN 'acertado' THEN 'Estoque acertado' ELSE 'Saldo mantido' END AS situacao, x.causa,
        (SELECT GROUP_CONCAT(DISTINCT u.nome) FROM conferencia_contagens t JOIN usuarios u ON u.id = t.usuario_id WHERE t.conferencia_id = x.id) AS contou, CASE x.status WHEN 'conferido' THEN NULL ELSE d.nome END AS decidiu, x.obs
      FROM conferencias x JOIN produtos p ON p.id = x.produto_id JOIN conferencia_contagens k ON k.id = (SELECT MAX(id) FROM conferencia_contagens t WHERE t.conferencia_id = x.id) LEFT JOIN usuarios d ON d.id = x.fechada_por
      WHERE x.status IN ('conferido','acertado','mantido') AND x.fechada_em BETWEEN ? AND ? ORDER BY x.id DESC`, de, fim(ate)).map((l) => ({ ...l, causa: l.causa && CAUSAS[l.causa as keyof typeof CAUSAS] })) },
  alteracoes_estoque: { nome: 'Alterações do estoque', descricao: 'Toda entrada, saída, correção e mudança de preço ou cadastro, com quem fez e quem liberou', grupo: 'Segurança', periodo: true, permissao: ['relatorios.ver', 'auditoria.ver'],
    colunas: ALTERACOES, dados: (bd, de, ate, c) => lerTrilha(bd, { area: 'estoque', de, ate, custo: c.pode('produtos.ver_custo') }) },
  correcoes_estoque: { nome: 'Correções do estoque', descricao: 'Todo saldo corrigido à mão ou acertado na contagem: quanto era, quanto ficou, o motivo, quem fez e quem liberou', grupo: 'Estoque', periodo: true, permissao: ['relatorios.ver', 'auditoria.ver'],
    colunas: [col('quando', 'Quando', 'data'), col('item', 'Produto'), col('nome', 'O que foi'), col('antes', 'Era'), col('depois', 'Ficou'), col('valor', 'Diferença'), col('detalhe', 'Motivo'), col('quem', 'Quem fez'), col('autorizou', 'Quem liberou')],
    dados: (bd, de, ate, c) => lerTrilha(bd, { area: 'estoque', de, ate, custo: c.pode('produtos.ver_custo'), acoes: ['mov.correcao', 'mov.ajuste', 'mov.inventario'] }) },
  alteracoes_caixa: { nome: 'Alterações do caixa', descricao: 'Todo valor que entrou, saiu, foi cancelado, devolvido ou mudado, com quem fez e quem liberou', grupo: 'Segurança', periodo: true, permissao: ['relatorios.ver', 'auditoria.ver'],
    colunas: ALTERACOES, dados: (bd, de, ate, c) => lerTrilha(bd, { area: 'caixa', de, ate, custo: c.pode('produtos.ver_custo') }) },
  controlados: { nome: 'Livro de controlados e receituários', descricao: 'Entradas e saídas de produtos que exigem receita, com lote e documento', grupo: 'Fiscal e receituário', periodo: true, permissao: 'receitas.ver',
    colunas: [col('quando', 'Data', 'data'), col('produto', 'Produto'), col('registro_mapa', 'Reg. MAPA'), col('principio_ativo', 'Princípio ativo'), col('lote', 'Lote'), col('operacao', 'Operação'), col('entrada', 'Entrada', 'qtd'), col('saida', 'Saída', 'qtd'), col('saldo', 'Saldo', 'qtd'), col('documento', 'Receita / NF'), col('profissional', 'Profissional'), col('pessoa', 'Cliente / fornecedor'), col('doc', 'CPF/CNPJ')],
    dados: (bd, de, ate) => bd.todos(`SELECT m.quando, p.nome AS produto, p.registro_mapa, p.principio_ativo, l.lote, CASE m.tipo WHEN 'correcao' THEN 'Correção de saldo' WHEN 'venda' THEN 'Venda' WHEN 'compra' THEN 'Compra' WHEN 'implantacao' THEN 'Estoque inicial' WHEN 'cancelamento' THEN 'Venda cancelada' WHEN 'cancelamento_compra' THEN 'Compra cancelada' WHEN 'devolucao' THEN 'Devolução' WHEN 'ajuste' THEN 'Correção' WHEN 'perda' THEN 'Perda' WHEN 'vencido' THEN 'Descarte por validade' WHEN 'uso' THEN 'Uso interno' WHEN 'inventario' THEN 'Inventário' WHEN 'nota_saida' THEN 'Saída com nota' WHEN 'nota_cancelada' THEN 'Nota cancelada' WHEN 'bonificacao' THEN 'Bonificação' WHEN 'abertura' THEN 'Abertura de embalagem' ELSE m.tipo END AS operacao, MAX(m.quantidade,0) AS entrada, MAX(-m.quantidade,0) AS saida, m.saldo,
        COALESCE(r.numero, 'NF ' || k.numero) AS documento, r.profissional || ' (' || r.registro || COALESCE('/'||r.uf,'') || ')' AS profissional, COALESCE(c.nome, f.nome) AS pessoa, COALESCE(c.doc, f.doc) AS doc
      FROM movimentos m JOIN produtos p ON p.id=m.produto_id LEFT JOIN lotes l ON l.id=m.lote_id
      LEFT JOIN vendas v ON m.ref_tipo='venda' AND v.id=m.ref_id LEFT JOIN clientes c ON c.id=v.cliente_id
      LEFT JOIN receitas r ON r.id=(SELECT i.receita_id FROM venda_itens i WHERE i.venda_id=v.id AND i.produto_id=p.id AND i.receita_id IS NOT NULL LIMIT 1)
      LEFT JOIN compras k ON m.ref_tipo='compra' AND k.id=m.ref_id LEFT JOIN fornecedores f ON f.id=k.fornecedor_id
      WHERE p.exige_receita <> 'nao' AND m.quando BETWEEN ? AND ? ORDER BY m.id`, de, fim(ate)) },
  notas: { nome: 'Notas emitidas', descricao: 'Lista de NFC-e e NF-e para conferência do contador', grupo: 'Fiscal e receituário', periodo: true,
    colunas: [col('criada_em', 'Data', 'data'), col('modelo', 'Modelo'), col('numero', 'Número'), col('serie', 'Série'), col('status', 'Situação'), col('finalidade', 'Finalidade'), col('valor', 'Valor', 'dinheiro'), col('chave', 'Chave')],
    dados: (bd, de, ate) => bd.todos(`SELECT criada_em, CASE modelo WHEN '65' THEN 'NFC-e' ELSE 'NF-e' END AS modelo, numero, serie, status, finalidade, valor, chave FROM notas WHERE status <> 'descartada' AND criada_em BETWEEN ? AND ? ORDER BY id`, de, fim(ate)) },
};

export function gerar(c: Contexto, id: string, de: string, ate: string) {
  const r = Object.hasOwn(RELATORIOS, id) ? RELATORIOS[id] : undefined;
  if (!r) throw new Erro('Relatório não encontrado.', 404);
  const ps = [r.permissao ?? 'relatorios.ver'].flat();
  if (!ps.some((p) => c.pode(p))) c.exigir(ps[0]!);
  if (r.tambem) c.exigir(r.tambem);
  if (de > ate) throw new Erro('A data inicial é maior que a final.');
  const colunas = r.colunas.filter((x) => !x.custo || c.pode('produtos.ver_custo'));
  const linhas = r.dados(c.bd, de, ate, c).map((l) => Object.fromEntries(colunas.map((x) => [x.chave, l[x.chave] ?? null])));
  return { id, nome: r.nome, descricao: r.descricao, periodo: r.periodo, colunas, linhas };
}

/** Resultado do período (DRE simplificada). Vendas por competência; despesas pelo vencimento. */
export function resultado(c: Contexto, de: string, ate: string) {
  c.exigir('financeiro.ver');
  const bd = c.bd;
  const cfg = lerConfig(bd).financeiro;
  const v = bd.um(`SELECT COUNT(*) AS n, COALESCE(SUM(subtotal+frete),0) AS bruto, COALESCE(SUM(desconto),0) AS desconto, COALESCE(SUM(devolvido),0) AS devolvido, COALESCE(SUM(custo),0) AS custo FROM vendas v WHERE ${V}`, de, fim(ate))!;
  const cartao = (f: string) => bd.valor(`SELECT COALESCE(SUM(p.valor),0) FROM venda_pagamentos p JOIN vendas v ON v.id=p.venda_id WHERE p.forma=? AND ${V}`, f, de, fim(ate));
  const taxas = aplicaPct(cartao('debito'), cfg.taxa_debito) + aplicaPct(cartao('credito'), cfg.taxa_credito);
  const juros = bd.valor(`SELECT COALESCE(SUM(b.juros),0) FROM baixas b JOIN titulos t ON t.id=b.titulo_id WHERE t.tipo='receber' AND b.estornada=0 AND b.data BETWEEN ? AND ?`, de, ate);
  const outras = bd.valor(`SELECT COALESCE(SUM(t.valor),0) FROM titulos t WHERE t.tipo='receber' AND t.venda_id IS NULL AND t.status<>'cancelado' AND t.categoria_id IS NOT (SELECT id FROM categorias_fin WHERE nome = 'Venda a prazo') AND t.vencimento BETWEEN ? AND ?`, de, ate);
  const perdas = -bd.valor(`SELECT COALESCE(ROUND(SUM(quantidade*custo4)/100000.0),0) FROM movimentos WHERE tipo IN ('perda','vencido','uso','inventario','ajuste') AND quando BETWEEN ? AND ?`, de, fim(ate));
  const porGrupo = (g: string) => bd.todos(`SELECT c.nome, SUM(t.valor) AS valor FROM titulos t JOIN categorias_fin c ON c.id=t.categoria_id WHERE t.tipo='pagar' AND t.status<>'cancelado' AND c.grupo=? AND t.vencimento BETWEEN ? AND ? GROUP BY c.id ORDER BY valor DESC`, g, de, ate);
  const despesas = porGrupo('despesa');
  const lancados = porGrupo('imposto').reduce((s, x) => s + x.valor, 0);
  const liquida = v.bruto - v.desconto - v.devolvido;
  // Se os impostos já foram lançados como conta, não soma a estimativa por cima.
  const impostos = lancados || aplicaPct(liquida, cfg.imposto_venda);
  const lucroBruto = liquida - v.custo;
  const soma = despesas.reduce((s, x) => s + x.valor, 0);
  return { vendas: v.n, bruto: v.bruto, desconto: v.desconto, devolvido: v.devolvido, liquida, custo: v.custo, lucro_bruto: lucroBruto, taxas, impostos, impostos_estimados: !lancados, perdas, despesas, total_despesas: soma, juros_recebidos: juros, outras_receitas: outras, resultado: lucroBruto - taxas - impostos - perdas - soma + juros + outras, retiradas: porGrupo('retirada').reduce((s, x) => s + x.valor, 0) };
}

/** Entradas e saídas previstas em aberto, dia a dia. */
export function fluxo(c: Contexto, dias: number) {
  c.exigir('financeiro.ver');
  const h = hoje();
  const l = c.bd.todos(`SELECT CASE WHEN vencimento < ? THEN ? ELSE vencimento END AS dia, SUM(CASE WHEN tipo='receber' THEN valor-pago ELSE 0 END) AS entra, SUM(CASE WHEN tipo='pagar' THEN valor-pago ELSE 0 END) AS sai FROM titulos WHERE status='aberto' AND vencimento <= ? GROUP BY dia ORDER BY dia`, h, h, somaDias(h, dias));
  let ac = 0;
  return l.map((x) => ({ ...x, saldo: (ac += x.entra - x.sai) }));
}

export function painel(c: Contexto) {
  const bd = c.bd;
  const h = hoje();
  const geral = c.pode('relatorios.ver');
  const meu = geral ? '' : `AND v.vendedor_id = ${c.usuario.id}`;
  const vendas = (de: string, ate: string) => bd.um(`SELECT COUNT(*) AS n, COALESCE(SUM(v.total-v.devolvido),0) AS total, COALESCE(SUM(v.custo),0) AS custo FROM vendas v WHERE ${V} ${meu}`, de, ate)!;
  const inicioMes = `${h.slice(0, 8)}01`;
  const antes = somaMeses(inicioMes, -1);
  const cfg = lerConfig(bd);
  const r: Linha = { geral };
  if (geral || c.pode('vendas.criar')) Object.assign(r, {
    hoje: vendas(h, fim(h)), semana_passada: vendas(somaDias(h, -7), `${somaDias(h, -7)} ${agora().slice(11)}`), mes: vendas(inicioMes, fim(h)),
    // Compara com o mesmo trecho do mês anterior, não com o mês cheio.
    mes_anterior: vendas(antes, fim(somaMeses(h, -1))),
    dias: bd.todos(`SELECT substr(v.concluida_em,1,10) AS dia, SUM(v.total-v.devolvido) AS total, COUNT(*) AS n FROM vendas v WHERE ${V} ${meu} GROUP BY dia`, somaDias(h, -29), fim(h)),
  });
  if (geral || c.pode('vendas.criar')) {
    const m = metas(c);
    r.metas = m.linhas.filter((x) => x.meta > 0);
    r.ritmo = m.ritmo;
    r.top = bd.todos(`SELECT i.produto_id AS id, i.nome, SUM(${LIQ}) AS total FROM venda_itens i JOIN vendas v ON v.id=i.venda_id WHERE ${V} ${meu} GROUP BY i.produto_id ORDER BY total DESC LIMIT 6`, inicioMes, fim(h));
    r.formas = bd.todos(`SELECT p.forma, SUM(p.valor) AS total FROM venda_pagamentos p JOIN vendas v ON v.id=p.venda_id WHERE ${V} ${meu} GROUP BY p.forma ORDER BY total DESC`, inicioMes, fim(h));
  }
  if (c.pode('entregas.gerir')) r.entregas = bd.valor(`SELECT COUNT(*) FROM vendas WHERE entrega_status IN ('pendente','em_rota') AND status='concluida'`);
  if (c.pode('clientes.ver')) r.lembretes = bd.valor(`SELECT COUNT(*) FROM lembretes WHERE status='pendente' AND data <= ?`, h);
  if (!c.pode('produtos.ver_custo')) for (const k of ['hoje', 'semana_passada', 'mes', 'mes_anterior']) delete r[k]?.custo;
  if (c.pode('produtos.ver_custo') && c.pode('produtos.editar')) r.avisos_preco = quantosAvisos(bd);
  if (c.pode('produtos.ver')) {
    r.acabando = c.pode('compras.gerir') ? sugestaoCompra(c, 60, 15).length : null;
    r.vencidos = bd.valor(`SELECT COUNT(*) FROM lotes WHERE quantidade > 0 AND validade < ?`, h);
    r.vencendo = bd.valor(`SELECT COUNT(*) FROM lotes WHERE quantidade > 0 AND validade BETWEEN ? AND ?`, h, somaDias(h, cfg.estoque.alerta_validade_dias));
  }
  if (c.pode('financeiro.ver')) {
    const soma = (tipo: string, cond: string, ...a: string[]) => bd.um(`SELECT COUNT(*) AS n, COALESCE(SUM(valor-pago),0) AS total FROM titulos WHERE tipo=? AND status='aberto' AND ${cond}`, tipo, ...a);
    r.receber_vencido = soma('receber', 'vencimento < ?', h);
    r.pagar_hoje = soma('pagar', 'vencimento <= ?', h);
    r.pagar_semana = soma('pagar', 'vencimento > ? AND vencimento <= ?', h, somaDias(h, 7));
  }
  if (c.pode('contas.boletos')) r.boletos_hoje = bd.valor(`SELECT COUNT(*) FROM titulos WHERE tipo = 'pagar' AND status = 'aberto' AND vencimento <= ? AND (codigo_barras IS NOT NULL OR fornecedor_id IS NOT NULL)`, h);
  if (c.pode('estoque.inventario')) r.a_conferir = bd.valor(`SELECT COUNT(*) FROM conferencias WHERE status IN ('pendente','recontar')`);
  if (c.pode('estoque.divergencias')) r.diferencas = bd.valor(`SELECT COUNT(*) FROM conferencias WHERE status = 'analise'`);
  if (c.pode('compras.gerir')) r.notas_autorizar = c.pode('compras.autorizar') ? bd.valor(`SELECT COUNT(*) FROM compras_pendentes WHERE status = 'esperando'`) : bd.valor(`SELECT COUNT(*) FROM compras_pendentes WHERE status = 'recusada' AND usuario_id = ?`, c.usuario.id);
  if (c.pode('compras.gerir')) r.a_pedir = bd.valor(`SELECT COUNT(*) FROM pedidos_estoque WHERE status = 'sinalizado'`);
  if (c.pode('clientes.receber')) r.boletos_problema = bd.valor(`SELECT COUNT(*) FROM boletos WHERE status = 'recusado'`) + semConfirmar(bd) + Number(asaasParado(bd));
  const lado = ladoDe(c.usuario);
  if (lado) r.esquecidas = esquecidas(c, lado);
  if (c.pode('config.gerir')) r.atualizacao = temNova(bd) && podeAtualizar(bd) ? 1 : 0;
  if (c.pode('caixa.ver_todos')) {
    r.pix_soltos = pixSoltos(bd).length;
    r.quebras = cfg.seguranca.quebra_alerta ? bd.valor('SELECT COUNT(*) FROM caixas WHERE fechado_em >= ? AND ABS(diferenca) >= ?', somaDias(h, -6), cfg.seguranca.quebra_alerta) : 0;
  }
  if (c.pode('auditoria.ver')) r.seguranca_problema = ultimaConferencia(bd)?.ok === false;
  if (c.pode('config.backup')) r.copia = alertaCopia(bd);
  if (c.pode('fiscal.emitir')) r.notas_problema = bd.valor(`SELECT COUNT(*) FROM notas WHERE status IN ('rejeitada','pendente')`);
  return r;
}
