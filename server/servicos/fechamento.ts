import { ehPrazo } from '../../shared/regras.ts';
import type { Banco, Linha } from '../banco.ts';
import { agora, type Contexto, Erro, naoAchou } from '../nucleo.ts';
import { exigirCaixa, resumo } from './caixa.ts';
import { lerTrilha } from './seguranca.ts';

type Escopo = { caixa: Linha } | { dia: string };

/** Vendas canceladas. Orçamento e venda que o caixa nem aceitou não entram: nunca foram venda. */
export const SQL_CANCELADAS = `SELECT v.id, v.concluida_em, v.cancelada_em, v.total, v.cancelamento AS motivo, c.nome AS cliente, u.nome AS vendedor, k.nome AS cancelou,
    (SELECT x.nome FROM auditoria a JOIN usuarios x ON x.id = a.autorizador_id WHERE a.acao = 'venda.cancelamento' AND a.entidade_id = v.id ORDER BY a.id DESC LIMIT 1) AS autorizou,
    (SELECT GROUP_CONCAT(DISTINCT p.forma) FROM venda_pagamentos p WHERE p.venda_id = v.id) AS formas
  FROM vendas v LEFT JOIN clientes c ON c.id = v.cliente_id JOIN usuarios u ON u.id = v.vendedor_id LEFT JOIN usuarios k ON k.id = v.cancelada_por WHERE v.status = 'cancelada' AND v.concluida_em IS NOT NULL`;

/** Tudo o que se movimentou em um caixa ou em um dia inteiro. */
export function movimentacao(bd: Banco, e: Escopo): Linha {
  const cx = 'caixa' in e ? e.caixa : null;
  const de = cx ? cx.aberto_em : (e as { dia: string }).dia;
  const ate = cx ? cx.fechado_em ?? agora() : `${(e as { dia: string }).dia} 23:59:59`;
  // Vendas e dinheiro pertencem à gaveta; o resto, ao operador no tempo em que ela esteve aberta.
  const [V, M, aV] = cx ? ['v.caixa_id = ?', 'm.caixa_id = ?', [cx.id]] : ['v.concluida_em BETWEEN ? AND ?', 'm.quando BETWEEN ? AND ?', [de, ate]];
  const quem = (campo: string) => (cx ? `AND ${campo} = ${Number(cx.usuario_id)}` : '');
  const ok = `v.status = 'concluida' AND ${V}`;
  const vendas = bd.um(`SELECT COUNT(*) AS n, COALESCE(SUM(v.subtotal),0) AS subtotal, COALESCE(SUM(v.desconto),0) AS desconto, COALESCE(SUM(v.frete),0) AS frete, COALESCE(SUM(v.total),0) AS total FROM vendas v WHERE ${ok}`, ...aV)!;
  const entradas = bd.todos(`SELECT m.id, m.quando, m.tipo, m.forma, m.valor, m.ref_tipo, m.ref_id, m.obs, u.nome AS usuario, COALESCE(cv.nome, cr.nome) AS cliente, vv.nome AS vendedor
    FROM caixa_movimentos m LEFT JOIN usuarios u ON u.id = m.usuario_id
    LEFT JOIN vendas v ON m.ref_tipo = 'venda' AND v.id = m.ref_id LEFT JOIN clientes cv ON cv.id = v.cliente_id LEFT JOIN usuarios vv ON vv.id = v.vendedor_id
    LEFT JOIN recebimentos r ON m.ref_tipo = 'recebimento' AND r.id = m.ref_id LEFT JOIN clientes cr ON cr.id = r.cliente_id WHERE ${M} ORDER BY m.id`, ...aV);
  const tipos = new Map<string, Linha>();
  for (const m of entradas) {
    const k = `${m.tipo}/${m.forma}`;
    const t = tipos.get(k) ?? { tipo: m.tipo, forma: m.forma, n: 0, valor: 0 };
    tipos.set(k, { ...t, n: t.n + 1, valor: t.valor + m.valor });
  }
  const prazo = bd.todos(`SELECT v.id, v.concluida_em AS quando, c.nome AS cliente, c.telefone, u.nome AS vendedor, v.retirado_por, v.total, SUM(p.valor) AS valor, GROUP_CONCAT(DISTINCT p.forma) AS formas FROM vendas v JOIN venda_pagamentos p ON p.venda_id = v.id AND p.forma IN ('boleto','carteira','prazo') LEFT JOIN clientes c ON c.id = v.cliente_id JOIN usuarios u ON u.id = v.vendedor_id WHERE ${ok} GROUP BY v.id ORDER BY v.id`, ...aV)
    .map((v): Linha => ({ ...v, parcelas: bd.todos(`SELECT parcela, vencimento, valor FROM titulos WHERE venda_id = ? AND status <> 'cancelado' ORDER BY vencimento`, v.id) }));
  return {
    de, ate, emitido: agora(), vendas,
    formas: bd.todos(`SELECT p.forma, COUNT(*) AS n, SUM(p.valor) AS valor FROM venda_pagamentos p JOIN vendas v ON v.id = p.venda_id WHERE ${ok} GROUP BY p.forma ORDER BY valor DESC`, ...aV),
    vendedores: bd.todos(`SELECT u.nome, COUNT(*) AS n, SUM(v.total) AS total FROM vendas v JOIN usuarios u ON u.id = v.vendedor_id WHERE ${ok} GROUP BY u.id ORDER BY total DESC`, ...aV),
    prazo, tipos: [...tipos.values()], entradas,
    canceladas: cx
      ? bd.todos(`${SQL_CANCELADAS} AND (v.caixa_id = ? OR EXISTS (SELECT 1 FROM caixa_movimentos m WHERE m.caixa_id = ? AND m.tipo = 'cancelamento' AND m.ref_tipo = 'venda' AND m.ref_id = v.id)) ORDER BY v.cancelada_em`, cx.id, cx.id)
      : bd.todos(`${SQL_CANCELADAS} AND v.cancelada_em BETWEEN ? AND ? ORDER BY v.cancelada_em`, de, ate),
    devolucoes: bd.todos(`SELECT d.venda_id, d.quando, d.total, d.destino, d.motivo, c.nome AS cliente, u.nome AS usuario FROM devolucoes d JOIN vendas v ON v.id = d.venda_id LEFT JOIN clientes c ON c.id = v.cliente_id LEFT JOIN usuarios u ON u.id = d.usuario_id WHERE d.quando BETWEEN ? AND ? ${quem('d.usuario_id')} ORDER BY d.id`, de, ate),
    trocas: bd.todos(`SELECT a.quando, a.entidade_id AS venda_id, a.detalhes, u.nome AS usuario FROM auditoria a LEFT JOIN usuarios u ON u.id = a.usuario_id WHERE a.acao = 'venda.vendedor' AND a.quando BETWEEN ? AND ? ${quem('a.usuario_id')} ORDER BY a.id`, de, ate).map(({ detalhes, ...t }): Linha => ({ ...t, ...JSON.parse(detalhes) })),
    pagamentos: bd.todos(`SELECT a.quando, a.entidade_id AS venda_id, a.detalhes, u.nome AS usuario FROM auditoria a LEFT JOIN usuarios u ON u.id = a.usuario_id WHERE a.acao = 'venda.pagamento' AND a.quando BETWEEN ? AND ? ${quem('a.usuario_id')} ORDER BY a.id`, de, ate).map(({ detalhes, ...t }): Linha => ({ ...t, ...JSON.parse(detalhes) })),
    recusadas: bd.valor(`SELECT COUNT(*) FROM auditoria a WHERE a.acao = 'venda.recusada' AND a.quando BETWEEN ? AND ? ${quem('a.usuario_id')}`, de, ate),
  };
}

const semContagem = (f: string) => ehPrazo(f) || f === 'vale';
function comparar(esperado: Record<string, number>, contagem: Record<string, number>, formas: Iterable<string>) {
  let d = 0;
  for (const f of new Set(formas)) if (!semContagem(f)) d += (contagem[f] ?? 0) - (esperado[f] ?? 0);
  return d;
}
function guardar(c: Contexto, tipo: 'parcial' | 'fechamento', r: ReturnType<typeof resumo>, contagem: Record<string, number>, diferenca: number, obs: string) {
  const quando = agora();
  const caixa = { id: r.id, operador: r.operador, aberto_em: r.aberto_em, fechado_em: tipo === 'fechamento' ? quando : null, abertura: r.abertura, esperado: r.esperado, contagem, diferenca, obs };
  const relatorio = { tipo, caixa, ...movimentacao(c.bd, { caixa: { ...r, fechado_em: tipo === 'fechamento' ? quando : null } }) };
  return c.bd.inserir('caixa_conferencias', { caixa_id: r.id, tipo, quando, usuario_id: c.usuario.id, contagem: JSON.stringify(contagem), esperado: JSON.stringify(r.esperado), diferenca, obs: obs || null, relatorio: JSON.stringify(relatorio) });
}

/** Fechamento parcial: confere no meio do dia, sem fechar. Só compara as formas que foram contadas. */
export function conferir(c: Contexto, contagem: Record<string, number>, obs: string) {
  c.exigir('caixa.operar');
  if (!('dinheiro' in contagem)) throw new Erro('Conte o dinheiro da gaveta.');
  const cx = exigirCaixa(c);
  return c.bd.transacao(() => {
    const r = resumo(c, cx.id);
    const diferenca = comparar(r.esperado, contagem, Object.keys(contagem));
    const id = guardar(c, 'parcial', r, contagem, diferenca, obs);
    c.auditar('caixa.parcial', 'caixa', cx.id, { diferenca });
    return { id, caixa_id: cx.id, diferenca };
  });
}

/** Vendas do caixa aberto, para corrigir o que foi aceito errado. Só depois de contar a gaveta, como o relatório. */
export function vendasDoCaixa(c: Contexto, id: number) {
  const r = resumo(c, id);
  if (!r.fechado_em && !c.pode('caixa.ver_todos') && !r.conferencias.length) throw new Erro('Conte a gaveta primeiro, no fechamento parcial.', 403);
  return c.bd.todos(`SELECT v.id, v.status, v.concluida_em, v.total, v.devolvido, c.nome AS cliente, u.nome AS vendedor,
      (SELECT GROUP_CONCAT(p.forma || ':' || p.valor) FROM venda_pagamentos p WHERE p.venda_id = v.id) AS pagamentos,
      (SELECT n.status || ':' || n.modelo || ':' || COALESCE(n.numero, '') || ':' || COALESCE(n.pendencia, '') FROM notas n WHERE n.venda_id = v.id AND n.finalidade = 'venda' AND n.status <> 'descartada' ORDER BY n.id DESC LIMIT 1) AS nota
    FROM vendas v LEFT JOIN clientes c ON c.id = v.cliente_id JOIN usuarios u ON u.id = v.vendedor_id WHERE v.caixa_id = ? AND v.status IN ('concluida','cancelada') ORDER BY v.concluida_em DESC, v.id DESC`, id)
    .map(({ pagamentos, nota, ...v }): Linha => { const [s, m, n, p] = (nota ?? '').split(':'); return { ...v, pagamentos: (pagamentos ?? '').split(',').filter(Boolean).map((x: string) => { const [forma, valor] = x.split(':'); return { forma, valor: Number(valor) }; }), nota: s ? { status: s, modelo: m, numero: n, pendencia: p || null } : null }; });
}

/** Fechamento às cegas: quem não pode conferir caixas informa a contagem sem ver o esperado. Depois de fechado, vê o relatório. */
export function fechar(c: Contexto, contagem: Record<string, number>, obs: string) {
  const cx = exigirCaixa(c);
  c.bd.transacao(() => {
    const r = resumo(c, cx.id);
    const diferenca = comparar(r.esperado, contagem, [...Object.keys(r.esperado), ...Object.keys(contagem)]);
    guardar(c, 'fechamento', r, contagem, diferenca, obs);
    c.bd.atualizar('caixas', cx.id, { fechado_em: agora(), contagem: JSON.stringify(contagem), esperado: JSON.stringify(r.esperado), diferenca, obs });
    c.auditar('caixa.fechamento', 'caixa', cx.id, { diferenca });
  });
  return resumo(c, cx.id);
}

export function relatorioCaixa(c: Contexto, id: number, conferencia: number | null): Linha {
  const r = resumo(c, id); // já confere se a pessoa pode ver este caixa
  const g = conferencia
    ? c.bd.um('SELECT id, relatorio FROM caixa_conferencias WHERE id = ? AND caixa_id = ?', conferencia, id)
    : r.fechado_em && c.bd.um(`SELECT id, relatorio FROM caixa_conferencias WHERE caixa_id = ? AND tipo = 'fechamento'`, id);
  if (g) return JSON.parse(g.relatorio);
  if (conferencia) throw naoAchou('Conferência');
  if (!r.fechado_em && !c.pode('caixa.ver_todos')) throw new Erro('Conte a gaveta primeiro: faça a conferência parcial ou feche o caixa.', 403);
  // Caixa aberto visto por quem confere, ou fechado antes de o relatório existir.
  const caixa = { id: r.id, operador: r.operador, aberto_em: r.aberto_em, fechado_em: r.fechado_em, abertura: r.abertura, esperado: r.esperado, contagem: r.contagem, diferenca: r.diferenca, obs: r.obs };
  return { tipo: r.fechado_em ? 'fechamento' : 'andamento', caixa, ...movimentacao(c.bd, { caixa: r }) };
}

/** O dia inteiro da loja, somando todos os caixas e o que entrou ou saiu pelo banco. */
export function relatorioDia(c: Contexto, dia: string): Linha {
  return {
    tipo: 'dia', dia, ...movimentacao(c.bd, { dia }),
    caixas: c.bd.todos('SELECT cx.id, u.nome AS operador, cx.aberto_em, cx.fechado_em, cx.abertura, cx.diferenca, cx.obs FROM caixas cx JOIN usuarios u ON u.id = cx.usuario_id WHERE cx.aberto_em BETWEEN ? AND ? OR cx.fechado_em BETWEEN ? AND ? ORDER BY cx.id', dia, `${dia} 23:59:59`, dia, `${dia} 23:59:59`),
    banco: c.bd.todos(`SELECT t.tipo, t.descricao, t.parcela, b.forma, b.principal + b.juros AS valor, COALESCE(c.nome, f.nome) AS pessoa FROM baixas b JOIN titulos t ON t.id = b.titulo_id LEFT JOIN clientes c ON c.id = t.cliente_id LEFT JOIN fornecedores f ON f.id = t.fornecedor_id WHERE b.caixa_id IS NULL AND b.estornada = 0 AND b.forma NOT IN ('devolucao','vale') AND b.principal + b.juros > 0 AND b.data = ? ORDER BY t.tipo, b.id`, dia),
    aguardando: c.bd.valor(`SELECT COUNT(*) FROM vendas WHERE status = 'aguardando'`),
    alteracoes: { estoque: lerTrilha(c.bd, { area: 'estoque', de: dia, ate: dia, atencao: true, custo: false }).reverse(), caixa: lerTrilha(c.bd, { area: 'caixa', de: dia, ate: dia, atencao: true, custo: false }).filter((x) => !['cx.cancelamento', 'venda.cancelada', 'venda.vendedor', 'caixa.parcial', 'venda.pagamento'].includes(x.acao)).reverse() },
  };
}
