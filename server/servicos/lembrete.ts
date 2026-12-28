import { agora, type Contexto, Erro, hoje } from '../nucleo.ts';

/** Contas de empresa ou com código de barras: salário e retirada do dono não. */
export const DE_EMPRESA = `t.tipo = 'pagar' AND (t.codigo_barras IS NOT NULL OR t.fornecedor_id IS NOT NULL)`;
const meu = (c: Contexto) => c.bd.um('SELECT * FROM lembretes_boletos WHERE usuario_id = ?', c.usuario.id);
export const horaLembrete = (c: Contexto) => ({ hora: (meu(c)?.hora ?? null) as string | null });

/** Chegou a hora marcada, ainda há boleto de hoje em aberto e a pessoa não disse que já enviou. */
export function lembreteBoletos(c: Contexto, momento = agora()) {
  if (!c.pode('contas.boletos')) return null;
  const l = meu(c), dia = momento.slice(0, 10);
  if (!l || momento.slice(11, 16) < l.hora || l.feito_em === dia || (l.adiado_ate && momento < l.adiado_ate)) return null;
  const b = c.bd.um(`SELECT COUNT(*) AS n, COALESCE(SUM(t.valor - t.pago), 0) AS total FROM titulos t WHERE ${DE_EMPRESA} AND t.status = 'aberto' AND t.vencimento <= ?`, dia)!;
  return b.n ? { hora: l.hora as string, n: b.n as number, total: b.total as number } : null;
}
export function marcarHora(c: Contexto, hora: string | null) {
  if (hora === null) c.bd.exec('DELETE FROM lembretes_boletos WHERE usuario_id = ?', c.usuario.id);
  else if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(hora)) throw new Erro('Informe a hora do lembrete.');
  else c.bd.exec('INSERT INTO lembretes_boletos (usuario_id, hora) VALUES (?, ?) ON CONFLICT (usuario_id) DO UPDATE SET hora = excluded.hora, feito_em = NULL, adiado_ate = NULL', c.usuario.id, hora);
}
/** `adiar`: volta daqui a tantos minutos. Sem ele, só amanhã. */
export function responderLembrete(c: Contexto, adiar?: number | null) {
  if (!meu(c)) return;
  if (!adiar) { c.bd.exec('UPDATE lembretes_boletos SET feito_em = ?, adiado_ate = NULL WHERE usuario_id = ?', hoje(), c.usuario.id); c.auditar('boletos.enviados', undefined, null, { dia: hoje() }); return; }
  c.bd.exec('UPDATE lembretes_boletos SET adiado_ate = ? WHERE usuario_id = ?', agora(adiar), c.usuario.id);
}
