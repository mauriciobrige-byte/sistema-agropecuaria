import { margemPct, somaDias, somaMeses } from '../../shared/numeros.ts';
import { lerConfig } from '../config.ts';
import { type Contexto, hoje } from '../nucleo.ts';
import { curvaAbc } from './abc.ts';
import { parados } from './oportunidades.ts';
import { resultado, V } from './relatorios.ts';

export type Situacao = 'bom' | 'atencao' | 'ruim' | 'sem';
export type Indicador = { chave: string; situacao: Situacao; dados: Record<string, number | null> };
const fim = (d: string) => `${d} 23:59:59`;
/** Dias de loja aberta: segunda a sábado, como nas metas. */
export function diasAbertos(de: string, ate: string) {
  let n = 0;
  for (let d = de; d <= ate; d = somaDias(d, 1)) if (new Date(`${d}T12:00:00Z`).getUTCDay() !== 0) n++;
  return n;
}
/** Sobe é bom: abaixo de `ruim` é ruim, abaixo de `bom` é atenção. */
const nota = (v: number, bom: number, ruim: number): Situacao => (v >= bom ? 'bom' : v >= ruim ? 'atencao' : 'ruim');
/** Sobe é ruim. */
const notaMenos = (v: number, bom: number, ruim: number): Situacao => (v <= bom ? 'bom' : v <= ruim ? 'atencao' : 'ruim');

/** Junta as contas que já existem no sistema e diz, uma por uma, se a loja vai bem. */
export function saude(c: Contexto, mes: string) {
  c.exigir('financeiro.ver');
  const bd = c.bd, h = hoje(), de = `${mes}-01`, ultimo = somaDias(somaMeses(de, 1), -1), corrente = de <= h && h <= ultimo, ate = corrente ? h : ultimo;
  const vendido = (a: string, b: string) => bd.valor<number>(`SELECT COALESCE(SUM(v.total - v.devolvido - v.frete), 0) FROM vendas v WHERE ${V}`, a, fim(b));
  const r = resultado(c, de, ate), tudo = corrente ? resultado(c, de, ultimo) : r;
  const despesas = tudo.total_despesas as number;
  const primeira = bd.valor<string | null>(`SELECT MIN(concluida_em) FROM vendas WHERE status = 'concluida'`)?.slice(0, 10) ?? null;
  const ind: Indicador[] = [];

  /* Quanto sobra de cada real vendido, antes das despesas fixas. No começo do mês há pouca venda: usa também os 90 dias anteriores. */
  const base = r.liquida > 0 && (!corrente || diasAbertos(de, ate) >= 7) ? r : resultado(c, somaDias(de, -90), ate);
  const sobra = base.liquida > 0 ? (base.lucro_bruto - base.taxas - base.impostos) / base.liquida : 0;
  // O ritmo não conta o dia de hoje, que ainda não acabou.
  const ontem = somaDias(h, -1), passados = corrente ? diasAbertos(de, ontem) : 0, faltam = corrente ? diasAbertos(h, ultimo) : 0;
  const ritmo = passados >= 3 ? vendido(de, ontem) / passados : vendido(somaDias(h, -30), ontem) / Math.max(1, diasAbertos(somaDias(h, -30), ontem));
  const previsto = corrente ? Math.max(r.liquida, Math.round((passados ? vendido(de, ontem) : 0) + ritmo * faltam)) : (r.liquida as number);
  const lucro = corrente ? Math.round(previsto * sobra) - despesas - r.perdas + r.juros_recebidos + r.outras_receitas : (r.resultado as number);
  const equilibrio = despesas > 0 && sobra > 0 ? Math.round(despesas / sobra) : null;
  // Loja nenhuma funciona com menos de 5% das vendas em despesas: é sinal de que falta lançar conta, e o lucro mostrado seria falso.
  const incompletas = despesas > 0 && despesas < previsto * 0.05;
  ind.push({ chave: 'lucro', situacao: !previsto || !despesas ? 'sem' : lucro < 0 ? 'ruim' : incompletas || lucro < previsto * 0.03 ? 'atencao' : 'bom', dados: { lucro, previsto, despesas, incompletas: Number(incompletas), equilibrio: incompletas ? null : equilibrio, vendido: r.liquida, por_dia: equilibrio && faltam ? Math.max(0, Math.ceil((equilibrio - r.liquida) / faltam)) : null } });

  /* Vendas: o mesmo trecho do mês passado e do ano passado, nunca o mês cheio. */
  const trecho = (n: number) => { const a = somaMeses(de, n); return vendido(a, corrente ? somaMeses(ate, n) : somaDias(somaMeses(a, 1), -1)); };
  const antes = trecho(-1), ano = trecho(-12), cresce = antes ? Math.round(((r.liquida - antes) / antes) * 10_000) : null;
  ind.push({ chave: 'vendas', situacao: cresce === null ? 'sem' : nota(cresce, -200, -1500), dados: { agora: r.liquida, antes, cresce, cresce_ano: ano ? Math.round(((r.liquida - ano) / ano) * 10_000) : null, n: r.vendas, ticket: r.vendas ? Math.round(r.liquida / r.vendas) : 0 } });

  /* Margem: contra os três meses anteriores da própria loja. */
  const tres = resultado(c, somaMeses(de, -3), somaDias(de, -1));
  const m = margemPct(r.lucro_bruto, r.liquida), m3 = tres.liquida > 0 ? margemPct(tres.lucro_bruto, tres.liquida) : null, minima = lerConfig(bd).estoque.margem_minima;
  ind.push({ chave: 'margem', situacao: r.liquida <= 0 ? 'sem' : m < minima || (m3 !== null && m < m3 - 500) ? 'ruim' : m3 !== null && m < m3 - 200 ? 'atencao' : 'bom', dados: { margem: m, antes: m3, lucro_bruto: r.lucro_bruto } });

  if (corrente) {
    /* Dinheiro dos próximos 30 dias. Conta vencida de cliente não entra: não dá para contar com ela. */
    const d30 = somaDias(h, 30);
    const t = bd.um(`SELECT COALESCE(SUM(CASE WHEN tipo = 'receber' AND vencimento >= ? THEN valor - pago END), 0) AS entra, COALESCE(SUM(CASE WHEN tipo = 'pagar' THEN valor - pago END), 0) AS sai, COALESCE(SUM(CASE WHEN tipo = 'pagar' AND vencimento < ? THEN valor - pago END), 0) AS atrasado FROM titulos WHERE status = 'aberto' AND vencimento <= ?`, h, h, d30)!;
    const vista = bd.valor<number>(`SELECT COALESCE(SUM(p.valor), 0) FROM venda_pagamentos p JOIN vendas v ON v.id = p.venda_id WHERE p.forma NOT IN ('boleto','carteira','prazo','vale') AND ${V}`, somaDias(h, -30), fim(ontem));
    const saldo = t.entra + vista - t.sai;
    ind.push({ chave: 'caixa', situacao: !t.sai && !t.entra ? 'sem' : saldo < 0 ? 'ruim' : t.atrasado > 0 || saldo < t.sai * 0.1 ? 'atencao' : 'bom', dados: { entra: t.entra, vista, sai: t.sai, saldo, atrasado: t.atrasado } });

    const rec = bd.um(`SELECT COALESCE(SUM(valor - pago), 0) AS total, COALESCE(SUM(CASE WHEN vencimento < ? THEN valor - pago END), 0) AS vencido, COUNT(DISTINCT CASE WHEN vencimento < ? THEN cliente_id END) AS clientes FROM titulos WHERE tipo = 'receber' AND status = 'aberto'`, h, h)!;
    const atraso = rec.total ? Math.round((rec.vencido / rec.total) * 10_000) : 0;
    ind.push({ chave: 'atraso', situacao: !rec.total ? 'sem' : notaMenos(atraso, 1000, 2500), dados: { ...(rec as Record<string, number>), pct: atraso } });

    /* Estoque: em quantos dias ele viraria venda, no ritmo dos últimos 90 dias. */
    const valor = bd.valor<number>('SELECT COALESCE(ROUND(SUM(estoque * custo4) / 100000.0), 0) FROM produtos WHERE ativo = 1 AND controla_estoque = 1 AND estoque > 0');
    const ini = primeira && primeira > somaDias(h, -90) ? primeira : somaDias(h, -90), dias = Math.max(1, Math.round((Date.parse(h) - Date.parse(ini)) / 864e5));
    const custo = bd.valor<number>(`SELECT COALESCE(SUM(v.custo), 0) FROM vendas v WHERE ${V}`, ini, fim(h));
    const giro = custo > 0 && primeira && dias >= 14 ? Math.round(valor / (custo / dias)) : null, par = parados(bd);
    ind.push({ chave: 'estoque', situacao: giro === null || !valor ? 'sem' : giro > 150 ? 'ruim' : giro > 90 || giro < 10 ? 'atencao' : 'bom', dados: { valor, dias: giro, parados: par.length, parado: par.reduce((s, x) => s + x.valor, 0) } });

    if (c.pode('relatorios.ver')) {
      const a = curvaAbc(c, { por: 'faturamento', de: somaDias(h, -90), ate: h }).resumo[0]!;
      ind.push({ chave: 'falta', situacao: !a.n ? 'sem' : !a.falta ? 'bom' : a.falta <= Math.max(1, a.n * 0.1) ? 'atencao' : 'ruim', dados: { falta: a.falta, total: a.n } });
    }
  }
  const perdas = Math.max(0, r.perdas), pp = r.liquida > 0 ? Math.round((perdas / r.liquida) * 10_000) : 0;
  const quebra = bd.valor<number>('SELECT COALESCE(SUM(-diferenca), 0) FROM caixas WHERE diferenca < 0 AND fechado_em BETWEEN ? AND ?', de, fim(ate));
  const pq = r.liquida > 0 ? Math.round(((perdas + quebra) / r.liquida) * 10_000) : 0;
  ind.push({ chave: 'perdas', situacao: r.liquida <= 0 ? 'sem' : notaMenos(pq, 100, 300), dados: { perdas, pct: pp, quebra } });

  const conta = (s: Situacao) => ind.filter((x) => x.situacao === s).length;
  const avaliados = ind.length - conta('sem');
  const geral: Situacao = avaliados < 3 ? 'sem' : ind[0]!.situacao === 'ruim' || conta('ruim') >= 3 ? 'ruim' : conta('ruim') || conta('atencao') >= 2 || ind[0]!.situacao !== 'bom' ? 'atencao' : 'bom';
  const meses = Array.from({ length: 6 }, (_, k) => somaMeses(de, k - 5)).map((a) => {
    const b = somaDias(somaMeses(a, 1), -1), aberto = b > h, x = resultado(c, a, aberto && a <= h ? h : b);
    return { mes: a.slice(0, 7), aberto, vendas: x.liquida as number, margem: margemPct(x.lucro_bruto, x.liquida), despesas: x.total_despesas as number, resultado: x.resultado as number };
  }).filter((x) => primeira && x.mes >= primeira.slice(0, 7));
  return { mes, corrente, geral, indicadores: ind, meses, sem_despesas: !despesas, incompletas };
}
