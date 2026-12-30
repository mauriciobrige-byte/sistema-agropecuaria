import { dataHoraBr, reais } from '../../shared/numeros.ts';
import type { Banco, Linha } from '../banco.ts';
import { lerConfig } from '../config.ts';
import { agora, type Contexto, Erro, naoAchou } from '../nucleo.ts';

/** O caixa aberto da loja. Só há um por vez; o dono ou o gerente que recebe uma venda lança no mesmo. */
export const caixaAberto = (c: Contexto) => c.bd.um('SELECT * FROM caixas WHERE usuario_id = ? AND fechado_em IS NULL', c.dono_caixa)
  ?? (c.pode('caixa.operar') || c.pode('vendas.aceitar') ? c.bd.um('SELECT * FROM caixas WHERE fechado_em IS NULL ORDER BY id LIMIT 1') : undefined);
export function exigirCaixa(c: Contexto): Linha {
  const cx = caixaAberto(c);
  if (!cx) throw new Erro('Abra o caixa antes de continuar.', 409, 'CAIXA_FECHADO');
  return cx;
}

/** Ninguém está com o caixa aberto na loja: a venda vale e fica para o próximo que abrir. Com um caixa aberto por outra pessoa, não. */
export function caixaOuProximo(c: Contexto): Linha | null {
  const cx = caixaAberto(c);
  if (!cx && c.bd.um('SELECT 1 FROM caixas WHERE fechado_em IS NULL')) return exigirCaixa(c);
  return cx ?? null;
}
/** Vendas feitas sem caixa aberto, esperando o próximo. */
export function semCaixa(bd: Banco) {
  const vendas = bd.todos(`SELECT id, total, concluida_em FROM vendas WHERE status = 'concluida' AND espera_caixa = 1 ORDER BY id`);
  const formas = bd.todos<{ forma: string; valor: number }>(`SELECT p.forma, SUM(p.valor) AS valor FROM venda_pagamentos p JOIN vendas v ON v.id = p.venda_id WHERE v.status = 'concluida' AND v.espera_caixa = 1 GROUP BY p.forma`);
  return { n: vendas.length, total: vendas.reduce((s, v) => s + v.total, 0), dinheiro: formas.find((f) => f.forma === 'dinheiro')?.valor ?? 0, formas, vendas };
}
/** Quem só envia vendas ao caixa não fica com o dinheiro das que foram feitas sem ele. */
export const recebeSemCaixa = (c: Contexto) => c.pode('vendas.aceitar') || !lerConfig(c.bd).vendas.aceite_caixa;
function adotar(c: Contexto, caixa_id: number) {
  const { vendas } = semCaixa(c.bd);
  for (const v of vendas) {
    c.bd.atualizar('vendas', v.id, { caixa_id, espera_caixa: 0 });
    for (const p of c.bd.todos('SELECT forma, valor FROM venda_pagamentos WHERE venda_id = ? ORDER BY id', v.id)) lancar(c, caixa_id, 'venda', p.forma, p.valor, { tipo: 'venda', id: v.id, obs: `Vendida sem caixa aberto em ${dataHoraBr(v.concluida_em)}` });
  }
  return vendas.length;
}

/** `valor` já estava na gaveta. `troco` é colocado agora e fica registrado como suprimento. */
export function abrir(c: Contexto, valor: number, troco = 0) {
  c.exigir('caixa.operar');
  if (valor < 0 || troco < 0) throw new Erro('O valor não pode ser negativo.');
  return c.bd.transacao(() => {
    const ja = c.bd.um('SELECT x.aberto_em, x.usuario_id, u.nome FROM caixas x JOIN usuarios u ON u.id = x.usuario_id WHERE x.fechado_em IS NULL ORDER BY x.usuario_id = ? DESC LIMIT 1', c.dono_caixa);
    if (ja) throw new Erro(ja.usuario_id === c.dono_caixa ? 'Este caixa já está aberto.' : `O caixa já foi aberto por ${ja.nome}, em ${dataHoraBr(ja.aberto_em)}. Só pode haver um caixa aberto por vez.`, 409, 'CAIXA_ABERTO');
    const id = c.bd.inserir('caixas', { usuario_id: c.dono_caixa, aberto_em: agora(), abertura: valor });
    const vendas = recebeSemCaixa(c) ? adotar(c, id) : 0;
    if (troco) {
      lancar(c, id, 'suprimento', 'dinheiro', troco, { obs: 'Troco' });
      c.auditar('caixa.suprimento', 'caixa', id, { valor: troco, obs: 'Troco' });
    }
    c.auditar('caixa.abertura', 'caixa', id, { valor, ...(vendas ? { vendas_sem_caixa: vendas } : {}) });
    return id;
  });
}

export function lancar(c: Contexto, caixa_id: number, tipo: string, forma: string, valor: number, ref: { tipo?: string; id?: number; obs?: string } = {}) {
  if (valor) c.bd.inserir('caixa_movimentos', { caixa_id, quando: agora(), tipo, forma, valor, ref_tipo: ref.tipo, ref_id: ref.id, obs: ref.obs, usuario_id: c.usuario.id });
}

export function resumo(c: Contexto, id: number): Linha {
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
    conferencias: c.bd.todos('SELECT id, tipo, quando, diferenca, obs FROM caixa_conferencias WHERE caixa_id = ? ORDER BY id', id),
    movimentos: c.bd.todos(`SELECT * FROM caixa_movimentos WHERE caixa_id = ? ORDER BY id DESC LIMIT 300`, id),
  };
}

export function movimentar(c: Contexto, tipo: 'sangria' | 'suprimento', valor: number, obs: string) {
  c.exigir('caixa.sangria');
  if (valor <= 0) throw new Erro('Informe um valor maior que zero.');
  if (obs.trim().length < 4) throw new Erro('Diga o motivo, para a conferência do caixa.');
  const cx = exigirCaixa(c);
  const limite = lerConfig(c.bd).seguranca.sangria_limite;
  if (tipo === 'sangria' && limite && valor > limite) c.exigirOutraPessoa('caixa.sangria', `Sangria acima de ${reais(limite)} precisa que outra pessoa confira o dinheiro e libere.`);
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
