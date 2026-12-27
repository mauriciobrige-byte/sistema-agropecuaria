import { qtd as fmtQtd } from '../../shared/numeros.ts';
import type { Linha } from '../banco.ts';
import { agora, type Contexto, Erro, hoje, naoAchou } from '../nucleo.ts';

export type Ref = { tipo?: string; id?: number; obs?: string };
type Parte = { lote_id: number; quantidade: number };

export const produto = (c: Contexto, id: number): Linha => {
  const p = c.bd.um('SELECT * FROM produtos WHERE id = ?', id);
  if (!p) throw naoAchou('Produto');
  return p;
};

/** Único lugar que altera saldo. `quantidade` é positiva (entrada) ou negativa (saída). */
function mover(c: Contexto, p: Linha, tipo: string, quantidade: number, lote_id: number | null, custo4: number, ref: Ref) {
  if (quantidade === 0) return;
  if (lote_id) c.bd.exec('UPDATE lotes SET quantidade = quantidade + ? WHERE id = ?', quantidade, lote_id);
  c.bd.exec('UPDATE produtos SET estoque = estoque + ? WHERE id = ?', quantidade, p.id);
  const saldo = c.bd.valor('SELECT estoque FROM produtos WHERE id = ?', p.id);
  c.bd.inserir('movimentos', {
    quando: agora(), produto_id: p.id, lote_id, tipo, quantidade, saldo, custo4, ref_tipo: ref.tipo, ref_id: ref.id, usuario_id: c.usuario.id, obs: ref.obs,
  });
}

function acharOuCriarLote(c: Contexto, produto_id: number, lote: string, validade: string | null): number {
  const n = lote.trim().toUpperCase();
  const l = c.bd.um('SELECT * FROM lotes WHERE produto_id = ? AND lote = ?', produto_id, n);
  if (!l) return c.bd.inserir('lotes', { produto_id, lote: n, validade, quantidade: 0, criado_em: agora() });
  if (validade && l.validade !== validade) {
    if (l.validade && l.quantidade > 0) throw new Erro(`O lote ${n} já existe com outra validade. Confira a embalagem.`);
    c.bd.exec('UPDATE lotes SET validade = ? WHERE id = ?', validade, l.id);
  }
  return l.id;
}

export type Entrada = { quantidade: number; custo4?: number; lote?: string | null; validade?: string | null };

/** Entrada de mercadoria. Com custo informado, recalcula o custo médio ponderado. */
export function entrar(c: Contexto, produto_id: number, tipo: string, e: Entrada, ref: Ref = {}): number | null {
  if (e.quantidade <= 0) throw new Erro('A quantidade de entrada deve ser maior que zero.');
  const p = produto(c, produto_id);
  if (e.custo4 !== undefined) {
    const base = Math.max(p.estoque, 0);
    const medio = Math.round((base * p.custo4 + e.quantidade * e.custo4) / (base + e.quantidade));
    c.bd.exec('UPDATE produtos SET custo4 = ?, ultimo_custo4 = ? WHERE id = ?', medio, e.custo4, p.id);
  }
  let lote_id: number | null = null;
  if (p.controla_lote) {
    if (!e.lote?.trim()) throw new Erro(`Informe o lote de "${p.nome}".`);
    lote_id = acharOuCriarLote(c, p.id, e.lote, e.validade || null);
  }
  mover(c, p, tipo, e.quantidade, lote_id, e.custo4 ?? p.custo4, ref);
  return lote_id;
}

/** Saída por lote: sai primeiro o que vence primeiro (FEFO). Lote vencido nunca vai para a venda. */
export function sair(c: Contexto, produto_id: number, tipo: string, quantidade: number, ref: Ref = {}, o: { lote_id?: number; aceitaVencido?: boolean } = {}): Parte[] {
  if (quantidade <= 0) throw new Erro('A quantidade de saída deve ser maior que zero.');
  let p = produto(c, produto_id);
  if (!p.controla_estoque) return [];
  if (p.estoque < quantidade && p.granel_origem_id) {
    abrirSacosPara(c, p, quantidade - p.estoque);
    p = produto(c, produto_id);
  }
  if (!p.controla_lote) {
    if (p.estoque < quantidade) {
      c.exigir('vendas.estoque_negativo', `Estoque insuficiente de "${p.nome}": há ${fmtQtd(p.estoque)} ${p.unidade}.`);
    }
    mover(c, p, tipo, -quantidade, null, p.custo4, ref);
    return [];
  }
  const lotes = c.bd.todos(
    `SELECT * FROM lotes WHERE produto_id = ? AND quantidade > 0 ${o.lote_id ? 'AND id = ?' : ''} ORDER BY validade IS NULL, validade, id`,
    ...(o.lote_id ? [p.id, o.lote_id] : [p.id]));
  const validos = o.aceitaVencido ? lotes : lotes.filter((l) => !l.validade || l.validade >= hoje());
  const disponivel = validos.reduce((s, l) => s + l.quantidade, 0);
  if (disponivel < quantidade) {
    const vencido = lotes.reduce((s, l) => s + l.quantidade, 0) - disponivel;
    throw new Erro(
      `Estoque insuficiente de "${p.nome}": há ${fmtQtd(disponivel)} ${p.unidade} dentro da validade` +
      (vencido > 0 ? ` e ${fmtQtd(vencido)} vencido(s), que não podem ser vendidos.` : '.'), 409, 'ESTOQUE');
  }
  const partes: Parte[] = [];
  let falta = quantidade;
  for (const l of validos) {
    const q = Math.min(falta, l.quantidade);
    mover(c, p, tipo, -q, l.id, p.custo4, ref);
    partes.push({ lote_id: l.id, quantidade: q });
    falta -= q;
    if (!falta) break;
  }
  return partes;
}

/** Devolve ao mesmo lote de onde saiu (venda cancelada ou devolvida). */
export function devolver(c: Contexto, produto_id: number, tipo: string, quantidade: number, partes: Parte[], ref: Ref = {}) {
  const p = produto(c, produto_id);
  if (!p.controla_estoque) return;
  if (partes.length) for (const x of partes) mover(c, p, tipo, x.quantidade, x.lote_id, p.custo4, ref);
  else if (p.controla_lote) mover(c, p, tipo, quantidade, acharOuCriarLote(c, p.id, 'SEM LOTE', null), p.custo4, ref);
  else mover(c, p, tipo, quantidade, null, p.custo4, ref);
}

/** Abre `sacos` do produto fechado e joga o conteúdo no produto a granel. */
export function abrirSaco(c: Contexto, granel_id: number, sacos: number) {
  const g = produto(c, granel_id);
  if (!g.granel_origem_id || !g.granel_fator) throw new Erro(`"${g.nome}" não está ligado a uma embalagem fechada.`);
  if (sacos < 1 || !Number.isInteger(sacos)) throw new Erro('Informe quantas embalagens abrir.');
  const s = produto(c, g.granel_origem_id);
  if (s.estoque < sacos * 1000) throw new Erro(`Não há ${s.unidade} fechado de "${s.nome}" suficiente para abrir.`, 409, 'ESTOQUE');
  const ref: Ref = { tipo: 'granel', id: g.id, obs: `Aberto ${sacos} ${s.unidade} para granel` };
  const partes = sair(c, s.id, 'abertura', sacos * 1000, ref);
  const custo4 = Math.round((s.custo4 * 1000) / g.granel_fator);
  const entradas = partes.length
    ? partes.map((x) => ({ ...c.bd.um('SELECT lote, validade FROM lotes WHERE id = ?', x.lote_id)!, quantidade: Math.round((x.quantidade * g.granel_fator) / 1000) }))
    : [{ lote: 'GRANEL', validade: null, quantidade: sacos * g.granel_fator }];
  for (const e of entradas as Entrada[]) entrar(c, g.id, 'abertura', { ...e, custo4 }, ref);
}

function abrirSacosPara(c: Contexto, g: Linha, falta: number) {
  const s = produto(c, g.granel_origem_id);
  const sacos = Math.ceil(falta / g.granel_fator);
  if (s.estoque >= sacos * 1000) abrirSaco(c, g.id, sacos);
}

export const MOTIVOS_AJUSTE = { ajuste: 'Correção', perda: 'Perda ou quebra', vencido: 'Descarte por validade', uso: 'Uso interno', bonificacao: 'Bonificação recebida' } as const;

export function ajustar(c: Contexto, d: { produto_id: number; motivo: string; quantidade: number; lote?: string | null; validade?: string | null; lote_id?: number | null; obs?: string }) {
  c.exigir('estoque.ajustar');
  if (d.quantidade === 0) throw new Erro('Informe a quantidade.');
  if (d.quantidade < 0 && !d.obs?.trim() && d.motivo === 'ajuste') throw new Erro('Explique o motivo da correção.');
  const ref = { tipo: 'ajuste', obs: d.obs };
  c.bd.transacao(() => {
    if (d.quantidade > 0) entrar(c, d.produto_id, d.motivo, d, ref);
    else sair(c, d.produto_id, d.motivo, -d.quantidade, ref, { lote_id: d.lote_id ?? undefined, aceitaVencido: true });
    c.auditar('estoque.ajuste', 'produto', d.produto_id, { motivo: d.motivo, quantidade: d.quantidade, obs: d.obs });
  });
}

/* ---------- Inventário ---------- */
export function contarInventario(c: Contexto, inventario_id: number, produto_id: number, contado: number) {
  c.exigir('estoque.inventario');
  const inv = c.bd.um('SELECT * FROM inventarios WHERE id = ?', inventario_id);
  if (!inv) throw naoAchou('Inventário');
  if (inv.status !== 'aberto') throw new Erro('Este inventário já foi encerrado.');
  if (contado < 0) throw new Erro('A contagem não pode ser negativa.');
  const p = produto(c, produto_id);
  // O saldo é fotografado na contagem: vendas feitas depois dela não distorcem o ajuste.
  c.bd.exec(`INSERT INTO inventario_itens (inventario_id, produto_id, contado, sistema, contado_em, usuario_id) VALUES (?,?,?,?,?,?)
    ON CONFLICT(inventario_id, produto_id) DO UPDATE SET contado=excluded.contado, sistema=excluded.sistema, contado_em=excluded.contado_em, usuario_id=excluded.usuario_id`,
    inventario_id, produto_id, contado, p.estoque, agora(), c.usuario.id);
}

export function concluirInventario(c: Contexto, id: number) {
  c.exigir('estoque.inventario');
  return c.bd.transacao(() => {
    const inv = c.bd.um('SELECT * FROM inventarios WHERE id = ?', id);
    if (!inv) throw naoAchou('Inventário');
    if (inv.status !== 'aberto') throw new Erro('Este inventário já foi encerrado.');
    let ajustes = 0;
    for (const i of c.bd.todos('SELECT * FROM inventario_itens WHERE inventario_id = ?', id)) {
      const dif = i.contado - i.sistema;
      if (!dif) continue;
      ajustes++;
      const p = produto(c, i.produto_id);
      const ref = { tipo: 'inventario', id, obs: inv.nome };
      if (dif > 0) {
        const l = p.controla_lote ? c.bd.um('SELECT lote FROM lotes WHERE produto_id = ? ORDER BY quantidade > 0 DESC, validade DESC LIMIT 1', p.id) : null;
        entrar(c, p.id, 'inventario', { quantidade: dif, lote: l?.lote ?? 'INVENTARIO' }, ref);
      } else if (p.controla_lote) {
        const q = Math.min(-dif, p.estoque);
        if (q > 0) sair(c, p.id, 'inventario', q, ref, { aceitaVencido: true });
      } else mover(c, p, 'inventario', dif, null, p.custo4, ref);
    }
    c.bd.atualizar('inventarios', id, { status: 'concluido', concluido_em: agora() });
    c.auditar('estoque.inventario', 'inventario', id, { ajustes });
    return { ajustes };
  });
}

/** Sugestão de compra: consumo médio diário x (prazo do fornecedor + dias de cobertura) - saldo. */
export function sugestaoCompra(c: Contexto, dias: number, cobertura: number) {
  const desde = c.bd.valor<string>(`SELECT date(?, ?)`, hoje(), `-${dias} days`);
  const linhas = c.bd.todos(`
    SELECT p.id, p.codigo, p.nome, p.unidade, p.estoque, p.estoque_min, p.estoque_max, p.ultimo_custo4, p.granel_origem_id,
      COALESCE((SELECT -SUM(m.quantidade) FROM movimentos m WHERE m.produto_id = p.id AND m.tipo IN ('venda','abertura','devolucao','cancelamento') AND m.quando >= ?), 0) AS saida,
      f.id AS fornecedor_id, f.nome AS fornecedor, f.telefone, COALESCE(f.prazo_entrega, 7) AS prazo
    FROM produtos p
    LEFT JOIN fornecedores f ON f.id = (SELECT fp.fornecedor_id FROM fornecedor_produtos fp WHERE fp.produto_id = p.id ORDER BY fp.ultima_compra DESC LIMIT 1)
    WHERE p.ativo = 1 AND p.controla_estoque = 1 AND p.granel_origem_id IS NULL`, desde);
  return linhas.map((l) => {
    const diario = Math.max(l.saida, 0) / dias;
    let sugerido = Math.ceil((diario * (l.prazo + cobertura) + l.estoque_min - l.estoque) / 1000);
    if (l.estoque_max) sugerido = Math.min(sugerido, Math.ceil((l.estoque_max - l.estoque) / 1000));
    const acaba = diario > 0 ? Math.max(0, Math.floor(l.estoque / diario)) : null;
    return { ...(l as Linha), estoque: l.estoque as number, estoque_min: l.estoque_min as number, prazo: l.prazo as number, media_dia: Math.round(diario), acaba_em: acaba, sugerido: Math.max(0, sugerido) * 1000 };
  }).filter((l) => l.sugerido > 0 && (l.estoque <= l.estoque_min || (l.acaba_em !== null && l.acaba_em <= l.prazo + 7)))
    .sort((a, b) => (a.acaba_em ?? 999) - (b.acaba_em ?? 999));
}
