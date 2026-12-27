import type { Linha } from '../banco.ts';
import { agora, type Contexto, Erro, naoAchou } from '../nucleo.ts';

export const caixaAberto = (c: Contexto) => c.bd.um('SELECT * FROM caixas WHERE usuario_id = ? AND fechado_em IS NULL', c.usuario.id);
export function exigirCaixa(c: Contexto): Linha {
  const cx = caixaAberto(c);
  if (!cx) throw new Erro('Abra o caixa antes de continuar.', 409, 'CAIXA_FECHADO');
  return cx;
}

export function abrir(c: Contexto, valor: number) {
  c.exigir('caixa.operar');
  if (valor < 0) throw new Erro('O fundo de troco não pode ser negativo.');
  if (caixaAberto(c)) throw new Erro('Você já tem um caixa aberto.');
  const id = c.bd.inserir('caixas', { usuario_id: c.usuario.id, aberto_em: agora(), abertura: valor });
  c.auditar('caixa.abertura', 'caixa', id, { valor });
  return id;
}

export function lancar(c: Contexto, caixa_id: number, tipo: string, forma: string, valor: number, ref: { tipo?: string; id?: number; obs?: string } = {}) {
  if (valor) c.bd.inserir('caixa_movimentos', { caixa_id, quando: agora(), tipo, forma, valor, ref_tipo: ref.tipo, ref_id: ref.id, obs: ref.obs, usuario_id: c.usuario.id });
}

export function resumo(c: Contexto, id: number) {
  const cx = c.bd.um('SELECT cx.*, u.nome AS operador FROM caixas cx JOIN usuarios u ON u.id = cx.usuario_id WHERE cx.id = ?', id);
  if (!cx) throw naoAchou('Caixa');
  if (cx.usuario_id !== c.usuario.id) c.exigir('caixa.ver_todos');
  const formas = c.bd.todos<{ forma: string; valor: number }>('SELECT forma, SUM(valor) AS valor FROM caixa_movimentos WHERE caixa_id = ? GROUP BY forma', id);
  const esperado: Record<string, number> = { dinheiro: cx.abertura };
  for (const f of formas) esperado[f.forma] = (esperado[f.forma] ?? 0) + f.valor;
  return {
    ...(cx as Linha), diferenca: cx.diferenca as number | null, contagem: cx.contagem ? JSON.parse(cx.contagem) : null, esperado: cx.fechado_em ? JSON.parse(cx.esperado) : esperado,
    tipos: c.bd.todos('SELECT tipo, forma, SUM(valor) AS valor, COUNT(*) AS n FROM caixa_movimentos WHERE caixa_id = ? GROUP BY tipo, forma ORDER BY tipo', id),
    vendas: c.bd.um(`SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS total FROM vendas WHERE caixa_id = ? AND status = 'concluida'`, id),
    movimentos: c.bd.todos(`SELECT * FROM caixa_movimentos WHERE caixa_id = ? ORDER BY id DESC LIMIT 300`, id),
  };
}

export function movimentar(c: Contexto, tipo: 'sangria' | 'suprimento', valor: number, obs: string) {
  c.exigir('caixa.sangria');
  if (valor <= 0) throw new Erro('Informe um valor maior que zero.');
  if (!obs.trim()) throw new Erro('Diga o motivo, para a conferência do caixa.');
  const cx = exigirCaixa(c);
  if (tipo === 'sangria') exigirDinheiro(c, cx.id, valor);
  c.bd.transacao(() => {
    lancar(c, cx.id, tipo, 'dinheiro', tipo === 'sangria' ? -valor : valor, { obs });
    c.auditar(`caixa.${tipo}`, 'caixa', cx.id, { valor, obs });
  });
}
export function exigirDinheiro(c: Contexto, caixa_id: number, valor: number) {
  const tem = c.bd.valor(`SELECT abertura + COALESCE((SELECT SUM(valor) FROM caixa_movimentos WHERE caixa_id = cx.id AND forma = 'dinheiro'), 0) FROM caixas cx WHERE cx.id = ?`, caixa_id);
  if (tem < valor) throw new Erro('Não há dinheiro suficiente no caixa para essa saída.');
}

/** Fechamento às cegas: quem não pode conferir caixas informa a contagem sem ver o esperado. */
export function fechar(c: Contexto, contagem: Record<string, number>, obs: string) {
  const cx = exigirCaixa(c);
  const r = resumo(c, cx.id);
  let diferenca = 0;
  for (const f of new Set([...Object.keys(r.esperado), ...Object.keys(contagem)])) {
    if (f === 'prazo' || f === 'vale') continue;
    diferenca += (contagem[f] ?? 0) - (r.esperado[f] ?? 0);
  }
  c.bd.transacao(() => {
    c.bd.atualizar('caixas', cx.id, { fechado_em: agora(), contagem: JSON.stringify(contagem), esperado: JSON.stringify(r.esperado), diferenca, obs });
    c.auditar('caixa.fechamento', 'caixa', cx.id, { diferenca });
  });
  return resumo(c, cx.id);
}
