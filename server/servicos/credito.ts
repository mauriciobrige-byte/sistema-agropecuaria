import { dataBr, diasEntre, reais, somaDias } from '../../shared/numeros.ts';
import type { Banco, Linha } from '../banco.ts';
import { lerConfig, lerNota, gravarNota } from '../config.ts';
import { agora, Contexto, Erro, hoje, naoAchou, SISTEMA } from '../nucleo.ts';

/*
 * Limite de crédito pelo comportamento do cliente, com regras que dá para explicar:
 * olha o que venceu nos últimos 12 meses, quanto atrasa, quanto está vencido agora e quanto compra por mês.
 */
export type Sugestao = {
  id: number; nome: string; telefone: string | null; limite: number; devendo: number; vencido: number; maior_atraso: number; nota: number; pagas: number; em_dia: number; atraso_medio: number; compra_mes: number; bloqueado: number;
  acao: 'aumentar' | 'reduzir' | 'retirar' | 'manter' | 'observar'; sugerido: number; motivo: string;
};
const redondo = (v: number) => Math.round(v / 5000) * 5000; // de 50 em 50 reais

export function analisar(bd: Banco, cliente_id?: number): Sugestao[] {
  const h = hoje(), ano = somaDias(h, -365), so = cliente_id ? `AND c.id = ${Number(cliente_id)}` : '';
  const trava = lerConfig(bd).vendas.dias_atraso_bloqueio || 30;
  const clientes = bd.todos(`SELECT c.id, c.nome, c.telefone, c.limite, c.bloqueado, c.criado_em FROM clientes c WHERE c.ativo = 1 ${so}`);
  const contas = new Map<number, Linha[]>();
  // Conta que vence hoje ainda não atrasou. A que foi abatida por devolução não diz nada sobre pagar em dia.
  for (const t of bd.todos(`SELECT t.cliente_id, t.valor, t.pago, t.status, t.vencimento, (SELECT MAX(b.data) FROM baixas b WHERE b.titulo_id = t.id AND b.estornada = 0 AND b.forma <> 'devolucao') AS pago_em
    FROM titulos t JOIN clientes c ON c.id = t.cliente_id WHERE t.tipo = 'receber' AND t.status IN ('aberto','pago') AND (t.status = 'aberto' OR t.vencimento >= ?) ${so}`, ano)) contas.set(t.cliente_id, [...(contas.get(t.cliente_id) ?? []), t]);
  const compras = new Map(bd.todos(`SELECT v.cliente_id, SUM(v.total - v.devolvido) AS total, MIN(v.concluida_em) AS desde FROM vendas v JOIN clientes c ON c.id = v.cliente_id WHERE v.status = 'concluida' AND v.concluida_em >= ? ${so} GROUP BY v.cliente_id`, somaDias(h, -180)).map((v) => [v.cliente_id as number, v]));

  // Uma mudança de cada vez: sem isso, no automático o limite cairia pela metade (ou dobraria) todo dia.
  const recente = new Map(bd.todos('SELECT cliente_id, de, para, quando FROM limites WHERE quando >= ? ORDER BY id', somaDias(h, -30)).map((x) => [x.cliente_id as number, x]));

  return clientes.map((c): Sugestao => {
    const ts = contas.get(c.id) ?? [];
    const abertas = ts.filter((t) => t.status === 'aberto'), pagas = ts.filter((t) => t.status === 'pago' && t.pago_em);
    const devendo = abertas.reduce((s, t) => s + t.valor - t.pago, 0);
    const vencidas = abertas.filter((t) => t.vencimento < h);
    const vencido = vencidas.reduce((s, t) => s + t.valor - t.pago, 0);
    const maior_atraso = Math.max(0, ...vencidas.map((t) => diasEntre(t.vencimento, h)));
    const atrasos = pagas.map((t) => Math.max(0, diasEntre(t.vencimento, t.pago_em)));
    const atraso_medio = atrasos.length ? Math.round(atrasos.reduce((a, b) => a + b, 0) / atrasos.length) : 0;
    const em_dia = atrasos.length ? Math.round((atrasos.filter((d) => d <= 3).length / atrasos.length) * 100) : 0;
    const k = compras.get(c.id);
    const compra_mes = k ? Math.round(k.total / Math.max(1, Math.min(6, Math.ceil(diasEntre(k.desde.slice(0, 10), h) / 30)))) : 0;
    const nota = !atrasos.length && !maior_atraso ? 50 : Math.max(0, Math.min(100, Math.round((atrasos.length ? em_dia : 40) - atraso_medio - maior_atraso * 1.5 + Math.min(10, atrasos.length))));
    const base = { id: c.id, nome: c.nome, telefone: c.telefone, limite: c.limite, bloqueado: c.bloqueado, devendo, vencido, maior_atraso, nota, pagas: pagas.length, em_dia, atraso_medio, compra_mes } as const;
    const diz = (acao: Sugestao['acao'], sugerido: number, motivo: string): Sugestao => ({ ...base, acao, sugerido, motivo });

    if (maior_atraso > trava) return c.limite ? diz('retirar', 0, `Tem ${reais(vencido)} vencidos há ${maior_atraso} dias.`) : diz('observar', 0, `Já está sem limite. Deve ${reais(vencido)} vencidos há ${maior_atraso} dias.`);
    if (c.limite && pagas.length >= 3 && (atraso_medio > trava || em_dia < 30)) return diz('retirar', 0, `Pagou em dia só ${em_dia}% das ${pagas.length} contas do último ano, com ${atraso_medio} dias de atraso em média.`);
    const ultima = recente.get(c.id);
    if (ultima && ultima.para < ultima.de && c.limite) return diz('manter', c.limite, `O limite já foi reduzido em ${dataBr(ultima.quando)}. Nova avaliação 30 dias depois.`);
    if (c.limite && (maior_atraso > 5 || (pagas.length >= 3 && (em_dia < 70 || atraso_medio > 10)))) {
      const novo = redondo(c.limite / 2);
      if (novo < c.limite) return diz('reduzir', novo, maior_atraso > 5 ? `Tem conta vencida há ${maior_atraso} dias (${reais(vencido)}).` : `Pagou em dia ${em_dia}% das ${pagas.length} contas, com ${atraso_medio} dias de atraso em média.`);
    }
    if (ultima) return diz('manter', c.limite, `O limite já mudou em ${dataBr(ultima.quando)}. Nova avaliação 30 dias depois.`);
    if (!vencido && !c.bloqueado && pagas.length >= 3 && em_dia >= 90 && atraso_medio <= 3) {
      // Cresce aos poucos: até um mês e meio de compras e nunca mais que o dobro de uma vez.
      const teto = c.limite ? Math.min(c.limite * 2, Math.round(compra_mes * 1.5)) : Math.round(compra_mes / 2);
      const novo = redondo(teto);
      if (novo >= Math.max(5000, c.limite * 1.15)) return diz('aumentar', novo, `Pagou em dia ${em_dia}% das ${pagas.length} contas do último ano e compra cerca de ${reais(compra_mes)} por mês.`);
    }
    return diz('manter', c.limite, pagas.length < 3 ? 'Ainda há poucas contas pagas para avaliar.' : `Pagou em dia ${em_dia}% das ${pagas.length} contas. O limite atual está adequado.`);
  });
}

export const historico = (bd: Banco, cliente_id: number) => bd.todos('SELECT l.*, u.nome AS usuario FROM limites l LEFT JOIN usuarios u ON u.id = l.usuario_id WHERE l.cliente_id = ? ORDER BY l.id DESC LIMIT 20', cliente_id);

export function mudarLimite(c: Contexto, cliente_id: number, para: number, motivo: string, sozinho = false) {
  if (!sozinho) c.exigir('clientes.limite');
  const cli = c.bd.um('SELECT nome, limite FROM clientes WHERE id = ?', cliente_id);
  if (!cli) throw naoAchou('Cliente');
  if (cli.limite === para) return false;
  c.bd.transacao(() => {
    c.bd.atualizar('clientes', cliente_id, { limite: para });
    c.bd.inserir('limites', { cliente_id, quando: agora(), de: cli.limite, para, motivo, sozinho: Number(sozinho), usuario_id: sozinho ? null : c.usuario.id });
    c.auditar('cliente.limite', 'cliente', cliente_id, { cliente: cli.nome, de: cli.limite, para, motivo, ...(sozinho ? { quem: 'o sistema, sozinho' } : {}) });
  });
  return true;
}
/** Recalcula na hora: a tela pode estar aberta há tempo e o cliente já ter pago. */
export function aplicarSugestoes(c: Contexto, ids: number[]) {
  c.exigir('clientes.limite');
  let n = 0;
  for (const id of ids) {
    const s = analisar(c.bd, id)[0];
    if (!s) throw new Erro('Cliente não encontrado.');
    if (['aumentar', 'reduzir', 'retirar'].includes(s.acao) && mudarLimite(c, id, s.sugerido, s.motivo)) n++;
  }
  return { mudados: n };
}
/** Uma vez por dia, se o dono ligou. Aumentar sozinho exige a opção mais aberta. */
export function rotinaCredito(bd: Banco) {
  const modo = lerConfig(bd).vendas.credito_sozinho;
  if (modo === 'nao' || lerNota(bd, 'credito_dia') === hoje()) return;
  const c = new Contexto(bd, SISTEMA);
  for (const s of analisar(bd)) if (s.acao === 'retirar' || (modo === 'tudo' && (s.acao === 'reduzir' || s.acao === 'aumentar'))) mudarLimite(c, s.id, s.sugerido, s.motivo, true);
  gravarNota(bd, 'credito_dia', hoje());
}
