import type { Banco, Linha } from '../banco.ts';
import { type Contexto, Erro } from '../nucleo.ts';
import { CUS, LIQ, V } from './relatorios.ts';

export const CRITERIOS = { faturamento: 'Faturamento', lucro: 'Lucro', vezes: 'Vezes vendido' } as const;
export type Criterio = keyof typeof CRITERIOS;
export type Classe = 'A' | 'B' | 'C';

/** A: os que somam os primeiros 80%. B: até 95%. C: o resto. Quem deu prejuízo ou nada é sempre C. */
export function classificar<T extends { valor: number }>(l: T[]): (T & { classe: Classe; parte: number; acumulado: number })[] {
  const ordem = [...l].sort((a, b) => b.valor - a.valor);
  const total = ordem.reduce((s, x) => s + Math.max(0, x.valor), 0);
  let soma = 0;
  return ordem.map((x) => {
    const antes = total ? soma / total : 1;
    soma += Math.max(0, x.valor);
    return { ...x, classe: x.valor <= 0 || antes >= 0.95 ? 'C' : antes >= 0.8 ? 'B' : 'A', parte: total ? Math.round((Math.max(0, x.valor) / total) * 10_000) : 0, acumulado: total ? Math.round((soma / total) * 10_000) : 0 };
  });
}

export function curvaAbc(c: Contexto, d: { por: Criterio; de: string; ate: string; categoria_id?: number | null }) {
  c.exigir('relatorios.ver');
  if (d.de > d.ate) throw new Erro('A data inicial é maior que a final.');
  const custo = c.pode('produtos.ver_custo');
  if (d.por === 'lucro' && !custo) c.exigir('produtos.ver_custo');
  const bd: Banco = c.bd, cat = d.categoria_id ? `AND p.categoria_id = ${Number(d.categoria_id)}` : '';
  const vendidos = bd.todos(`SELECT p.id, p.codigo, p.nome, p.unidade, p.ativo, p.estoque, p.controla_estoque, k.nome AS categoria, ROUND(MAX(p.estoque, 0) * p.custo4 / 100000.0) AS valor_estoque,
      SUM(i.quantidade - i.devolvido) AS quantidade, SUM(${LIQ}) AS total, SUM(${LIQ}) - SUM(${CUS}) AS lucro, COUNT(DISTINCT v.id) AS vezes
    FROM venda_itens i JOIN vendas v ON v.id = i.venda_id JOIN produtos p ON p.id = i.produto_id LEFT JOIN categorias k ON k.id = p.categoria_id WHERE ${V} ${cat} GROUP BY p.id HAVING quantidade > 0`, d.de, `${d.ate} 23:59:59`);
  const linhas = classificar(vendidos.map((x): Linha & { valor: number } => ({ ...x, valor: d.por === 'lucro' ? x.lucro : d.por === 'vezes' ? x.vezes : x.total })))
    // Produto que sustenta a loja e está em falta é venda perdida.
    .map((x): Linha => ({ ...x, falta: !!x.ativo && !!x.controla_estoque && x.estoque <= 0 }));
  const vistos = new Set(linhas.map((x) => x.id));
  const sem = bd.todos(`SELECT p.id, p.codigo, p.nome, p.unidade, p.estoque, k.nome AS categoria, ROUND(p.estoque * p.custo4 / 100000.0) AS valor_estoque FROM produtos p LEFT JOIN categorias k ON k.id = p.categoria_id WHERE p.ativo = 1 AND p.controla_estoque = 1 AND p.estoque > 0 ${cat} ORDER BY valor_estoque DESC`).filter((x) => !vistos.has(x.id));
  const soma = (l: Linha[], k: string) => l.reduce((s, x) => s + x[k], 0);
  const resumo = (['A', 'B', 'C'] as const).map((k) => { const l = linhas.filter((x) => x.classe === k); return { classe: k, n: l.length, valor: soma(l, 'valor'), parte: soma(l, 'parte'), total: soma(l, 'total'), falta: l.filter((x) => x.falta).length, estoque: custo ? soma(l, 'valor_estoque') : null }; });
  if (!custo) for (const x of [...linhas, ...sem]) { delete x.lucro; delete x.valor_estoque; }
  return { por: d.por, custo, linhas, resumo, sem_venda: sem, sem_venda_valor: custo ? soma(sem, 'valor_estoque') : null };
}
