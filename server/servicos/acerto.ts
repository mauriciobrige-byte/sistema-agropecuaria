import { ehPrazo } from '../../shared/regras.ts';
import type { Banco } from '../banco.ts';
import { type Contexto, naoAchou } from '../nucleo.ts';

/*
 * Acerto com os funcionários só pelo que a loja recebeu. A comissão cai no mês em que o cliente pagou, não no da venda.
 * Pagou em partes, cai em partes. Devolução, cancelamento e pagamento desfeito descontam no mês em que acontecem: o que já foi acertado não muda.
 * Juros e multa não contam, nem frete. O percentual é o que a pessoa tinha no dia da venda.
 */
type Tipo = 'venda' | 'troca' | 'conta' | 'desfeito' | 'devolucao' | 'cancelamento';
const ORDEM: Tipo[] = ['venda', 'troca', 'conta', 'desfeito', 'devolucao', 'cancelamento'];
type Bruto = { tipo: Tipo; data: string; valor: number; devolvido?: number; forma?: string | null; parcela?: string | null; lancado?: string };
type Evento = { tipo: Tipo; data: string; forma: string | null; parcela: string | null; lancado: string; recebido: number; comissao: number };
type Venda = { id: number; vendedor_id: number; status: string; concluida_em: string; cliente: string | null; pct: number; eventos: Evento[]; falta: number; falta_comissao: number };

const dia = (t: string) => t.slice(0, 10);
const VISTA = (f: string) => !ehPrazo(f);

/** Refaz a história de recebimento de cada venda e diz quanto de comissão nasceu em cada dia. */
function historia(bd: Banco, ids: number[]): Venda[] {
  const j = JSON.stringify(ids);
  const por = (sql: string) => Map.groupBy(bd.todos(sql, j), (x) => x.venda_id as number);
  const dentro = 'IN (SELECT value FROM json_each(?))';
  const pags = por(`SELECT venda_id, forma, valor FROM venda_pagamentos WHERE venda_id ${dentro} ORDER BY id`);
  const trocas = por(`SELECT venda_id, quando, diferenca FROM venda_trocas WHERE venda_id ${dentro}`);
  const devs = por(`SELECT venda_id, quando, total FROM devolucoes WHERE venda_id ${dentro}`);
  const abertas = por(`SELECT venda_id, SUM(valor - pago) AS valor FROM titulos WHERE status = 'aberto' AND venda_id ${dentro} GROUP BY venda_id`);
  const baixas = por(`SELECT t.venda_id, t.parcela, b.data, b.quando, b.principal, b.desconto, b.forma, b.estornada, b.estornada_em FROM baixas b JOIN titulos t ON t.id = b.titulo_id WHERE t.venda_id ${dentro}`);
  return bd.todos(`SELECT v.id, v.vendedor_id, v.status, v.concluida_em, v.cancelada_em, v.total, v.frete, COALESCE(v.comissao_pct, 0) AS pct, c.nome AS cliente FROM vendas v LEFT JOIN clientes c ON c.id = v.cliente_id WHERE v.id ${dentro} AND v.concluida_em IS NOT NULL AND v.status IN ('concluida','cancelada') ORDER BY v.id`, j).map((v) => {
    const vista = (pags.get(v.id) ?? []).filter((p) => VISTA(p.forma)), tr = trocas.get(v.id) ?? [];
    const agora = vista.reduce((s, p) => s + p.valor, 0), trocado = tr.reduce((s, t) => s + t.diferenca, 0);
    const formas = [...new Set(vista.map((p) => p.forma))].join(',') || null;
    const l: Bruto[] = [{ tipo: 'venda', data: dia(v.concluida_em), valor: agora - trocado, forma: trocado ? null : formas }];
    for (const t of tr) l.push({ tipo: 'troca', data: dia(t.quando), valor: t.diferenca, forma: formas });
    for (const b of baixas.get(v.id) ?? []) {
      // Conta abatida pela devolução não é dinheiro: só anula, na conta da devolução, o que o cliente ainda não tinha pago.
      if (b.forma === 'devolucao') l.push({ tipo: 'devolucao', data: dia(b.quando), valor: b.desconto });
      else if (!b.estornada || b.estornada_em) {
        l.push({ tipo: 'conta', data: b.data, valor: b.principal, forma: b.forma, parcela: b.parcela, lancado: dia(b.quando) });
        if (b.estornada) l.push({ tipo: 'desfeito', data: dia(b.estornada_em), valor: -b.principal, forma: b.forma, parcela: b.parcela });
      }
    }
    for (const d of devs.get(v.id) ?? []) l.push({ tipo: 'devolucao', data: dia(d.quando), valor: -d.total, devolvido: d.total });
    if (v.status === 'cancelada') l.push({ tipo: 'cancelamento', data: dia(v.cancelada_em), valor: 0 });
    // A devolução e o abatimento dela são um acontecimento só.
    const juntos: Bruto[] = [];
    for (const e of l) {
      const x = e.tipo === 'devolucao' ? juntos.find((y) => y.tipo === 'devolucao' && y.data === e.data) : undefined;
      if (x) { x.valor += e.valor; x.devolvido = (x.devolvido ?? 0) + (e.devolvido ?? 0); } else juntos.push({ ...e });
    }
    juntos.sort((a, b) => a.data.localeCompare(b.data) || ORDEM.indexOf(a.tipo) - ORDEM.indexOf(b.tipo));

    let entrou = 0, devolvido = 0, base = 0, comissao = 0;
    const eventos: Evento[] = [];
    // Sempre pelo acumulado: em quantas partes for, a soma dá exatamente a comissão da venda inteira.
    const conta = (recebido: number, dev: number) => {
      const liquido = v.total - dev;
      const b = liquido > 0 ? Math.round((Math.min(Math.max(0, recebido), liquido) * Math.max(0, liquido - v.frete)) / liquido) : 0;
      return { b, c: Math.round((b * v.pct) / 10_000) };
    };
    for (const e of juntos) {
      entrou = e.tipo === 'cancelamento' ? 0 : entrou + e.valor;
      devolvido += e.devolvido ?? 0;
      const n = conta(entrou, devolvido);
      if (n.b !== base || n.c !== comissao) eventos.push({ tipo: e.tipo, data: e.data, forma: e.forma ?? null, parcela: e.parcela ?? null, lancado: e.lancado ?? e.data, recebido: n.b - base, comissao: n.c - comissao });
      base = n.b; comissao = n.c;
    }
    // Só o que ainda está em aberto: desconto dado ao receber é valor que não entra mais.
    const cheia = v.status === 'cancelada' ? { b: base, c: comissao } : conta(entrou + (abertas.get(v.id)?.[0]?.valor ?? 0), devolvido);
    return { id: v.id, vendedor_id: v.vendedor_id, status: v.status, concluida_em: v.concluida_em, cliente: v.cliente, pct: v.pct, eventos, falta: cheia.b - base, falta_comissao: cheia.c - comissao };
  });
}

function vendasDo(bd: Banco, de: string, ate: string, vendedor: number | null) {
  const f = `${ate} 23:59:59`;
  const ids = bd.todos(`SELECT x.id FROM (
      SELECT id FROM vendas WHERE concluida_em BETWEEN ? AND ?
      UNION SELECT id FROM vendas WHERE status = 'cancelada' AND cancelada_em BETWEEN ? AND ?
      UNION SELECT venda_id FROM devolucoes WHERE quando BETWEEN ? AND ?
      UNION SELECT venda_id FROM venda_trocas WHERE quando BETWEEN ? AND ?
      UNION SELECT t.venda_id FROM baixas b JOIN titulos t ON t.id = b.titulo_id WHERE t.venda_id IS NOT NULL AND (b.data BETWEEN ? AND ? OR b.quando BETWEEN ? AND ? OR b.estornada_em BETWEEN ? AND ?)
      UNION SELECT venda_id FROM titulos WHERE tipo = 'receber' AND status = 'aberto' AND venda_id IS NOT NULL
    ) x ${vendedor ? 'JOIN vendas v ON v.id = x.id WHERE v.vendedor_id = ?' : ''}`, de, f, de, f, de, f, de, f, de, ate, de, f, de, f, ...(vendedor ? [vendedor] : [])).map((x) => x.id as number);
  return historia(bd, ids).map((v) => {
    const doPeriodo = v.eventos.filter((e) => e.data >= de && e.data <= ate);
    // Vendeu e cancelou dentro do mesmo acerto: não há o que mostrar.
    const nada = v.status === 'cancelada' && !doPeriodo.reduce((s, e) => s + e.recebido, 0) && doPeriodo.length === v.eventos.length;
    return { ...v, no_periodo: nada ? [] : doPeriodo, atrasados: v.eventos.filter((e) => e.data < de && e.lancado >= de && e.lancado <= ate) };
  });
}

const soma = <T>(l: T[], k: (x: T) => number) => l.reduce((s, x) => s + k(x), 0);
function resumir(vs: ReturnType<typeof vendasDo>) {
  const ev = vs.flatMap((v) => v.no_periodo), at = vs.flatMap((v) => v.atrasados), recebido = soma(ev, (e) => e.recebido), comissao = soma(ev, (e) => e.comissao);
  return { vendas: vs.filter((v) => v.no_periodo.length).length, recebido, comissao, pct: recebido > 0 ? Math.round((comissao / recebido) * 10_000) : 0, falta: soma(vs, (v) => v.falta), falta_comissao: soma(vs, (v) => v.falta_comissao), atrasados: soma(at, (e) => e.comissao) };
}

export function acerto(c: Contexto, de: string, ate: string) {
  c.exigir('relatorios.ver');
  const nomes = new Map(c.bd.todos('SELECT id, nome FROM usuarios').map((u) => [u.id, u.nome]));
  return { linhas: [...Map.groupBy(vendasDo(c.bd, de, ate, null), (v) => v.vendedor_id)]
    .map(([id, vs]) => ({ id, nome: nomes.get(id) as string, ...resumir(vs) }))
    .filter((x) => x.vendas || x.falta || x.atrasados).sort((a, b) => b.comissao - a.comissao || b.recebido - a.recebido) };
}

export function acertoDe(c: Contexto, id: number, de: string, ate: string) {
  c.exigir('relatorios.ver');
  const u = c.bd.um('SELECT id, nome, comissao FROM usuarios WHERE id = ?', id);
  if (!u) throw naoAchou('Vendedor');
  const vs = vendasDo(c.bd, de, ate, id);
  const linha = (v: Venda, e: Evento) => ({ venda_id: v.id, vendida_em: v.concluida_em, cliente: v.cliente, pct: v.pct, ...e });
  const ordem = (a: { data: string; venda_id: number }, b: { data: string; venda_id: number }) => a.data.localeCompare(b.data) || a.venda_id - b.venda_id;
  const venc = new Map(c.bd.todos(`SELECT venda_id, MIN(vencimento) AS v FROM titulos WHERE status = 'aberto' AND venda_id IS NOT NULL GROUP BY venda_id`).map((t) => [t.venda_id, t.v]));
  return {
    ...u, resumo: resumir(vs),
    recebidos: vs.flatMap((v) => v.no_periodo.map((e) => linha(v, e))).sort(ordem),
    atrasados: vs.flatMap((v) => v.atrasados.map((e) => linha(v, e))).sort(ordem),
    abertos: vs.filter((v) => v.falta > 0).map((v) => ({ venda_id: v.id, vendida_em: v.concluida_em, cliente: v.cliente, pct: v.pct, falta: v.falta, comissao: v.falta_comissao, vencimento: venc.get(v.id) ?? null })),
  };
}
