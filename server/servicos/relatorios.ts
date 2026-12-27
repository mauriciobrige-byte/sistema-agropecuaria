import { aplicaPct, somaDias, somaMeses } from '../../shared/numeros.ts';
import type { Banco, Linha } from '../banco.ts';
import { lerConfig } from '../config.ts';
import { type Contexto, Erro, hoje } from '../nucleo.ts';
import { sugestaoCompra } from './estoque.ts';

const fim = (d: string) => `${d} 23:59:59`;
const V = `v.status = 'concluida' AND v.concluida_em BETWEEN ? AND ?`;
/** Receita e custo do item já sem o que foi devolvido. */
const LIQ = `ROUND(i.total * (i.quantidade - i.devolvido) * 1.0 / i.quantidade)`;
const CUS = `ROUND(i.custo4 * (i.quantidade - i.devolvido) / 100000.0)`;

export type Coluna = { chave: string; titulo: string; tipo: 'texto' | 'dinheiro' | 'qtd' | 'numero' | 'data' | 'pct' | 'custo'; soma?: boolean; custo?: boolean };
type Relatorio = { nome: string; descricao: string; grupo: string; periodo: boolean; permissao?: 'receitas.ver'; colunas: Coluna[]; dados: (bd: Banco, de: string, ate: string) => Linha[] };
const col = (chave: string, titulo: string, tipo: Coluna['tipo'] = 'texto', o: Partial<Coluna> = {}): Coluna => ({ chave, titulo, tipo, soma: tipo === 'dinheiro', ...o });
const lucro = [col('custo', 'Custo', 'dinheiro', { custo: true }), col('lucro', 'Lucro bruto', 'dinheiro', { custo: true }), col('margem', 'Margem', 'pct', { custo: true })];
const comMargem = (l: Linha[]) => l.map((x) => ({ ...x, lucro: x.total - x.custo, margem: x.total ? Math.round(((x.total - x.custo) / x.total) * 10_000) : 0 }));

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
  vendas_categoria: { nome: 'Vendas por categoria', descricao: 'Faturamento e margem por setor da loja', grupo: 'Vendas', periodo: true,
    colunas: [col('nome', 'Categoria'), col('total', 'Total', 'dinheiro'), ...lucro],
    dados: (bd, de, ate) => comMargem(bd.todos(`SELECT COALESCE(c.nome,'Sem categoria') AS nome, SUM(${LIQ}) AS total, SUM(${CUS}) AS custo FROM venda_itens i JOIN vendas v ON v.id=i.venda_id JOIN produtos p ON p.id=i.produto_id LEFT JOIN categorias c ON c.id=p.categoria_id WHERE ${V} GROUP BY c.id ORDER BY total DESC`, de, fim(ate))) },
  comissoes: { nome: 'Vendedores e comissões', descricao: 'Vendas e comissão a pagar por vendedor', grupo: 'Vendas', periodo: true,
    colunas: [col('nome', 'Vendedor'), col('n', 'Vendas', 'numero', { soma: true }), col('desconto', 'Descontos dados', 'dinheiro'), col('total', 'Total vendido', 'dinheiro'), col('pct', 'Comissão', 'pct'), col('comissao', 'A pagar', 'dinheiro')],
    dados: (bd, de, ate) => bd.todos(`SELECT u.nome, u.comissao AS pct, COUNT(*) AS n, SUM(v.desconto) AS desconto, SUM(v.total-v.frete-v.devolvido) AS total FROM vendas v JOIN usuarios u ON u.id=v.vendedor_id WHERE ${V} GROUP BY u.id ORDER BY total DESC`, de, fim(ate)).map((x) => ({ ...x, comissao: aplicaPct(x.total, x.pct) })) },
  formas: { nome: 'Formas de pagamento', descricao: 'Quanto entrou em dinheiro, Pix, cartão e fiado', grupo: 'Vendas', periodo: true,
    colunas: [col('forma', 'Forma'), col('n', 'Pagamentos', 'numero', { soma: true }), col('total', 'Total', 'dinheiro')],
    dados: (bd, de, ate) => bd.todos(`SELECT p.forma, COUNT(*) AS n, SUM(p.valor) AS total FROM venda_pagamentos p JOIN vendas v ON v.id=p.venda_id WHERE ${V} GROUP BY p.forma ORDER BY total DESC`, de, fim(ate)) },
  clientes: { nome: 'Melhores clientes', descricao: 'Quem mais compra e quando comprou pela última vez', grupo: 'Clientes', periodo: true,
    colunas: [col('nome', 'Cliente'), col('telefone', 'Telefone'), col('n', 'Compras', 'numero', { soma: true }), col('total', 'Total', 'dinheiro'), col('ultima', 'Última compra', 'data')],
    dados: (bd, de, ate) => bd.todos(`SELECT c.nome, c.telefone, COUNT(*) AS n, SUM(v.total-v.devolvido) AS total, MAX(v.concluida_em) AS ultima FROM vendas v JOIN clientes c ON c.id=v.cliente_id WHERE ${V} GROUP BY c.id ORDER BY total DESC LIMIT 200`, de, fim(ate)) },
  fiado: { nome: 'Fiado em aberto', descricao: 'Quanto cada cliente deve e o que já venceu', grupo: 'Clientes', periodo: false,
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
  controlados: { nome: 'Livro de controlados e receituários', descricao: 'Entradas e saídas de produtos que exigem receita, com lote e documento', grupo: 'Fiscal e receituário', periodo: true, permissao: 'receitas.ver',
    colunas: [col('quando', 'Data', 'data'), col('produto', 'Produto'), col('registro_mapa', 'Reg. MAPA'), col('principio_ativo', 'Princípio ativo'), col('lote', 'Lote'), col('operacao', 'Operação'), col('entrada', 'Entrada', 'qtd'), col('saida', 'Saída', 'qtd'), col('saldo', 'Saldo', 'qtd'), col('documento', 'Receita / NF'), col('profissional', 'Profissional'), col('pessoa', 'Cliente / fornecedor'), col('doc', 'CPF/CNPJ')],
    dados: (bd, de, ate) => bd.todos(`SELECT m.quando, p.nome AS produto, p.registro_mapa, p.principio_ativo, l.lote, CASE m.tipo WHEN 'venda' THEN 'Venda' WHEN 'compra' THEN 'Compra' WHEN 'implantacao' THEN 'Estoque inicial' WHEN 'cancelamento' THEN 'Venda cancelada' WHEN 'cancelamento_compra' THEN 'Compra cancelada' WHEN 'devolucao' THEN 'Devolução' WHEN 'ajuste' THEN 'Correção' WHEN 'perda' THEN 'Perda' WHEN 'vencido' THEN 'Descarte por validade' WHEN 'uso' THEN 'Uso interno' WHEN 'inventario' THEN 'Inventário' WHEN 'bonificacao' THEN 'Bonificação' WHEN 'abertura' THEN 'Abertura de embalagem' ELSE m.tipo END AS operacao, MAX(m.quantidade,0) AS entrada, MAX(-m.quantidade,0) AS saida, m.saldo,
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
  c.exigir(r.permissao ?? 'relatorios.ver');
  if (de > ate) throw new Erro('A data inicial é maior que a final.');
  const colunas = r.colunas.filter((x) => !x.custo || c.pode('produtos.ver_custo'));
  const linhas = r.dados(c.bd, de, ate).map((l) => Object.fromEntries(colunas.map((x) => [x.chave, l[x.chave] ?? null])));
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
  const outras = bd.valor(`SELECT COALESCE(SUM(t.valor),0) FROM titulos t WHERE t.tipo='receber' AND t.venda_id IS NULL AND t.status<>'cancelado' AND t.vencimento BETWEEN ? AND ?`, de, ate);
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
  const r: Linha = {
    geral, hoje: vendas(h, fim(h)), semana_passada: vendas(somaDias(h, -7), fim(somaDias(h, -7))), mes: vendas(inicioMes, fim(h)),
    // Compara com o mesmo trecho do mês anterior, não com o mês cheio.
    mes_anterior: vendas(antes, fim(somaMeses(h, -1))),
    dias: bd.todos(`SELECT substr(v.concluida_em,1,10) AS dia, SUM(v.total-v.devolvido) AS total, COUNT(*) AS n FROM vendas v WHERE ${V} ${meu} GROUP BY dia`, somaDias(h, -29), fim(h)),
    entregas: bd.valor(`SELECT COUNT(*) FROM vendas WHERE entrega_status IN ('pendente','em_rota') AND status='concluida'`),
    lembretes: bd.valor(`SELECT COUNT(*) FROM lembretes WHERE status='pendente' AND data <= ?`, h),
  };
  if (geral) {
    r.top = bd.todos(`SELECT i.produto_id AS id, i.nome, SUM(${LIQ}) AS total FROM venda_itens i JOIN vendas v ON v.id=i.venda_id WHERE ${V} GROUP BY i.produto_id ORDER BY total DESC LIMIT 6`, inicioMes, fim(h));
    r.formas = bd.todos(`SELECT p.forma, SUM(p.valor) AS total FROM venda_pagamentos p JOIN vendas v ON v.id=p.venda_id WHERE ${V} GROUP BY p.forma ORDER BY total DESC`, inicioMes, fim(h));
  }
  if (!c.pode('produtos.ver_custo')) for (const k of ['hoje', 'semana_passada', 'mes', 'mes_anterior']) delete r[k].custo;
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
  if (c.pode('fiscal.emitir')) r.notas_problema = bd.valor(`SELECT COUNT(*) FROM notas WHERE status IN ('rejeitada','pendente')`);
  return r;
}
