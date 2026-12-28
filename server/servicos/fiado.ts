import { diasEntre, reais, somaMeses } from '../../shared/numeros.ts';
import { ehPrazo, encargos, type Forma } from '../../shared/regras.ts';
import type { Banco } from '../banco.ts';
import { lerConfig } from '../config.ts';
import { agora, type Contexto, Erro, hoje, naoAchou } from '../nucleo.ts';
import { exigirCaixa, lancar } from './caixa.ts';
import { conferirPix, usarPix } from './pix.ts';

/** Títulos em aberto do cliente, do mais antigo ao mais novo, com multa e juros de hoje. */
export function titulosAbertos(bd: Banco, cliente_id: number) {
  const cfg = lerConfig(bd).financeiro;
  return bd.todos(`SELECT t.*, t.valor - t.pago AS saldo, (SELECT b.status FROM boletos b WHERE b.titulo_id = t.id AND b.status IN ('pendente','registrado','recusado','cancelando')) AS boleto FROM titulos t WHERE t.tipo='receber' AND t.status='aberto' AND t.cliente_id=? ORDER BY t.vencimento, t.id`, cliente_id)
    .map((t) => {
      const atraso = Math.max(0, diasEntre(t.vencimento, hoje()));
      return { ...t, saldo: t.saldo as number, id: t.id as number, atraso, juros: encargos(t.saldo, atraso, cfg) };
    });
}

/** Quem recebe a conta precisa saber o valor dela. */
export const veFiado = (c: Contexto) => c.pode('clientes.ver_fiado') || c.pode('clientes.receber');

export function situacao(bd: Banco, cliente_id: number) {
  const cli = bd.um('SELECT * FROM clientes WHERE id = ?', cliente_id);
  if (!cli) throw naoAchou('Cliente');
  const ts = titulosAbertos(bd, cliente_id);
  const devendo = ts.reduce((s, t) => s + t.saldo, 0);
  return {
    limite: cli.limite as number, devendo, juros: ts.reduce((s, t) => s + t.juros, 0), vencido: ts.filter((t) => t.atraso > 0).reduce((s, t) => s + t.saldo, 0),
    maior_atraso: Math.max(0, ...ts.map((t) => t.atraso)), disponivel: Math.max(0, cli.limite - devendo), bloqueado: !!cli.bloqueado, credito: cli.credito as number, titulos: ts,
  };
}

export function verificarCredito(c: Contexto, cliente_id: number, valor: number) {
  const s = situacao(c.bd, cliente_id);
  const limiteDias = lerConfig(c.bd).vendas.dias_atraso_bloqueio;
  if (s.bloqueado) c.exigir('vendas.acima_limite', 'Este cliente está bloqueado para compras a prazo.');
  const ve = veFiado(c);
  if (s.devendo + valor > s.limite) {
    c.exigir('vendas.acima_limite', !ve ? 'A compra passa do limite do cliente.' : `A compra passa do limite do cliente. Limite ${reais(s.limite)}, já deve ${reais(s.devendo)}.`);
  }
  if (limiteDias > 0 && s.maior_atraso > limiteDias) {
    c.exigir('vendas.acima_limite', !ve ? 'O cliente tem conta vencida.' : `O cliente tem conta vencida há ${s.maior_atraso} dias (${reais(s.vencido)}).`);
  }
}

/**
 * Recebe um valor e quita as contas da mais antiga para a mais nova (ou só as escolhidas).
 * Em cada conta, paga primeiro os juros e depois o principal.
 */
export function receber(c: Contexto, d: { cliente_id: number; valor: number; forma: Forma; dispensar_juros?: boolean; titulos?: number[]; pix_id?: number | null }) {
  c.exigir('clientes.receber');
  if (ehPrazo(d.forma) || d.forma === 'vale') throw new Erro('Escolha uma forma de pagamento à vista.');
  if (d.valor <= 0) throw new Erro('Informe o valor recebido.');
  if (d.dispensar_juros) c.exigir('clientes.perdoar_juros');
  conferirPix(c, [d]);
  const cx = exigirCaixa(c);
  return c.bd.transacao(() => {
    let ts = titulosAbertos(c.bd, d.cliente_id);
    if (d.titulos?.length) ts = ts.filter((t) => d.titulos!.includes(t.id));
    const divida = ts.reduce((s, t) => s + t.saldo + (d.dispensar_juros ? 0 : t.juros), 0);
    if (!ts.length) throw new Erro('Este cliente não tem contas em aberto.');
    if (d.valor > divida) throw new Erro(`O valor é maior que a dívida (${reais(divida)}).`);
    const rid = c.bd.inserir('recebimentos', { cliente_id: d.cliente_id, quando: agora(), valor: d.valor, forma: d.forma, usuario_id: c.usuario.id, saldo_depois: 0 });
    let resto = d.valor;
    for (const t of ts) {
      if (resto <= 0) break;
      const devido = d.dispensar_juros ? 0 : t.juros;
      const juros = Math.min(resto, devido);
      const principal = Math.min(resto - juros, t.saldo);
      resto -= juros + principal;
      baixar(c, t.id, { principal, juros, forma: d.forma, caixa_id: cx.id, recebimento_id: rid });
    }
    lancar(c, cx.id, 'recebimento', d.forma, d.valor, { tipo: 'recebimento', id: rid });
    if (d.forma === 'pix') usarPix(c, d, { recebimento_id: rid });
    const saldo = situacao(c.bd, d.cliente_id).devendo;
    c.bd.atualizar('recebimentos', rid, { saldo_depois: saldo });
    if (d.dispensar_juros) c.auditar('fiado.juros_dispensados', 'cliente', d.cliente_id, { valor: d.valor });
    return { id: rid, saldo };
  });
}

export function baixar(c: Contexto, titulo_id: number, b: { principal: number; juros?: number; desconto?: number; forma: string; caixa_id?: number | null; recebimento_id?: number; data?: string }) {
  const t = c.bd.um('SELECT * FROM titulos WHERE id = ?', titulo_id);
  if (!t) throw naoAchou('Conta');
  if (t.status !== 'aberto') throw new Erro('Esta conta não está em aberto.');
  const abate = b.principal + (b.desconto ?? 0);
  if (abate < 0 || abate > t.valor - t.pago) throw new Erro('O valor é maior que o saldo da conta.');
  c.bd.inserir('baixas', { titulo_id, recebimento_id: b.recebimento_id, quando: agora(), data: b.data ?? hoje(), principal: b.principal, juros: b.juros ?? 0, desconto: b.desconto ?? 0, forma: b.forma, caixa_id: b.caixa_id, usuario_id: c.usuario.id });
  const pago = t.pago + abate;
  c.bd.atualizar('titulos', titulo_id, { pago, status: pago >= t.valor ? 'pago' : 'aberto' });
  // Conta que se repete: ao quitar, por onde for, já nasce a do mês seguinte. Desfazer e pagar de novo não cria outra.
  if (t.recorrente && pago >= t.valor) {
    const { id: _i, pago: _p, status: _s, venda_id: _v, compra_id: _k, codigo_barras: _b, ...n } = t;
    const vencimento = somaMeses(t.vencimento, 1);
    if (!c.bd.um(`SELECT 1 FROM titulos WHERE recorrente = 1 AND tipo = ? AND descricao = ? AND vencimento = ? AND cliente_id IS ? AND fornecedor_id IS ? AND status <> 'cancelado'`, t.tipo, t.descricao, vencimento, t.cliente_id, t.fornecedor_id))
      c.bd.inserir('titulos', { ...n, vencimento, emissao: hoje(), criado_em: agora() });
  }
}
