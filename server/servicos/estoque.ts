import { custoTotal, qtd as fmtQtd, reais } from '../../shared/numeros.ts';
import type { Banco, Linha } from '../banco.ts';
import { lerConfig } from '../config.ts';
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
  c.bd.movimento(() => {
    if (lote_id) c.bd.exec('UPDATE lotes SET quantidade = quantidade + ? WHERE id = ?', quantidade, lote_id);
    c.bd.exec('UPDATE produtos SET estoque = estoque + ? WHERE id = ?', quantidade, p.id);
  });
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

/** Quanto já foi vendido e espera o caixa. Sai do que se mostra na hora do envio e só volta se o caixa não receber, liberar a edição ou alguém cancelar. */
export const reservado = (bd: Banco, produto_id: number, exceto: number | null = null) =>
  bd.valor(`SELECT COALESCE(SUM(i.quantidade), 0) FROM vendas v JOIN venda_itens i ON i.venda_id = v.id WHERE v.status = 'aguardando' AND i.produto_id = ? AND v.id <> ?`, produto_id, exceto ?? 0);
/** O mesmo, de todos os produtos de uma vez, para as listas. */
export const NA_FILA = `(SELECT i.produto_id, SUM(i.quantidade) AS quantidade FROM vendas v JOIN venda_itens i ON i.venda_id = v.id WHERE v.status = 'aguardando' GROUP BY i.produto_id)`;
/** Granel vendido além do que está solto vai abrir saco ao receber: esses sacos também já têm dono. */
const sacosPrometidos = (bd: Banco, saco_id: number, exceto: number | null) => bd.todos('SELECT id, estoque, granel_fator FROM produtos WHERE granel_origem_id = ? AND granel_fator > 0', saco_id)
  .reduce((s, g) => s + Math.ceil(Math.max(0, reservado(bd, g.id, exceto) - Math.max(0, g.estoque)) / g.granel_fator) * 1000, 0);
/** Quanto dá para vender agora, contando os sacos fechados que podem ser abertos. */
export function livre(bd: Banco, p: Linha, exceto: number | null = null) {
  const lotes = p.controla_lote ? bd.valor('SELECT COALESCE(SUM(quantidade), 0) FROM lotes WHERE produto_id = ? AND (validade IS NULL OR validade >= ?)', p.id, hoje()) : p.estoque;
  const s = p.granel_origem_id && p.granel_fator ? bd.um('SELECT id, estoque FROM produtos WHERE id = ?', p.granel_origem_id) : null;
  const sacos = s ? Math.floor(Math.max(0, s.estoque - reservado(bd, s.id, exceto)) / 1000) * p.granel_fator : 0;
  return { tem: (lotes + sacos) as number, reservado: reservado(bd, p.id, exceto) + sacosPrometidos(bd, p.id, exceto) };
}
/** A mercadoria separada para a venda de um colega não sai para outra, a não ser que alguém libere. */
export function respeitarReserva(c: Contexto, itens: { produto_id: number; quantidade: number }[], exceto: number | null) {
  const soma = new Map<number, number>();
  for (const i of itens) soma.set(i.produto_id, (soma.get(i.produto_id) ?? 0) + i.quantidade);
  for (const [id, quer] of soma) {
    const p = produto(c, id);
    if (!p.controla_estoque) continue;
    const l = livre(c.bd, p, exceto);
    // Falta de estoque mesmo sem reserva é avisada na saída.
    if (!l.reservado || quer > l.tem || quer <= l.tem - l.reservado) continue;
    const v = c.bd.todos(`SELECT DISTINCT v.id FROM vendas v JOIN venda_itens i ON i.venda_id = v.id WHERE v.status = 'aguardando' AND i.produto_id IN (SELECT ? UNION SELECT id FROM produtos WHERE granel_origem_id = ?) AND v.id <> ? ORDER BY v.id LIMIT 4`, id, id, exceto ?? 0).map((x) => x.id);
    c.exigir('vendas.estoque_negativo', `"${p.nome}": ${l.tem - l.reservado > 0 ? `só ${fmtQtd(l.tem - l.reservado)} ${p.unidade} livre(s)` : 'nada livre'}. ${fmtQtd(l.reservado)} ${p.unidade} já estão separados para a venda ${v.join(', ')}, que espera o caixa.`);
  }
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
  if (!d.obs?.trim()) throw new Erro('Explique o motivo: ele aparece no relatório de alterações do estoque.');
  const p = produto(c, d.produto_id);
  const limite = lerConfig(c.bd).seguranca.ajuste_limite;
  const valor = p.custo4 ? custoTotal(p.custo4, Math.abs(d.quantidade)) : Math.round((p.preco * Math.abs(d.quantidade)) / 1000);
  if (limite && valor > limite) c.exigirOutraPessoa('estoque.divergencias', `Este ajuste vale ${reais(valor)}. Acima de ${reais(limite)}, outra pessoa precisa conferir e liberar.`);
  const ref = { tipo: 'ajuste', obs: d.obs };
  c.bd.transacao(() => {
    if (d.quantidade > 0) entrar(c, d.produto_id, d.motivo, d, ref);
    else sair(c, d.produto_id, d.motivo, -d.quantidade, ref, { lote_id: d.lote_id ?? undefined, aceitaVencido: true });
    c.auditar('estoque.ajuste', 'produto', d.produto_id, { motivo: d.motivo, quantidade: d.quantidade, obs: d.obs });
  });
}

/**
 * Acerta o saldo para o que há de verdade, sem dizer que entrou ou saiu mercadoria: não conta como compra, venda nem perda.
 * Fica registrado quem mudou, de quanto para quanto e por quê. Com lote, a pessoa diz quanto há de cada um.
 */
export function corrigirSaldo(c: Contexto, d: { produto_id: number; saldo?: number | null; lotes?: { lote_id: number; quantidade: number }[]; lote_novo?: { lote: string; validade?: string | null; quantidade: number } | null; motivo: string }) {
  c.exigir('estoque.ajustar');
  c.exigir('estoque.divergencias', 'Mudar o saldo do estoque precisa da autorização de quem confere as diferenças.');
  const p = produto(c, d.produto_id);
  if (!p.controla_estoque) throw new Erro('Este produto não controla estoque.');
  if (p.unido_id) throw new Erro('Este cadastro foi juntado a outro. Corrija por lá.');
  const passos: { q: number; lote_id?: number; lote?: string; validade?: string | null }[] = [];
  if (p.controla_lote) {
    const atuais = new Map(c.bd.todos('SELECT id, lote, validade, quantidade FROM lotes WHERE produto_id = ?', p.id).map((l) => [l.id as number, l]));
    for (const x of d.lotes ?? []) {
      const l = atuais.get(x.lote_id);
      if (!l) throw naoAchou('Lote');
      passos.push({ q: x.quantidade - l.quantidade, lote_id: l.id, lote: l.lote, validade: l.validade });
    }
    if (d.lote_novo?.quantidade) passos.push({ q: d.lote_novo.quantidade, lote: d.lote_novo.lote, validade: d.lote_novo.validade });
  } else {
    if (d.saldo === null || d.saldo === undefined) throw new Erro('Informe quanto há no estoque.');
    if (!p.fracionado && d.saldo % 1000) throw new Erro(`"${p.nome}" é contado inteiro.`);
    passos.push({ q: d.saldo - p.estoque });
  }
  const mudou = passos.filter((x) => x.q);
  if (!mudou.length) throw new Erro('O saldo já é esse. Nada mudou.');
  const valor = custoTotal(p.custo4 || p.preco * 100, mudou.reduce((s, x) => s + Math.abs(x.q), 0));
  const limite = lerConfig(c.bd).seguranca.ajuste_limite;
  if (limite && valor > limite) c.exigirOutraPessoa('estoque.divergencias', `Esta correção vale ${reais(valor)}. Acima de ${reais(limite)}, outra pessoa precisa conferir e liberar.`);
  return c.bd.transacao(() => {
    for (const x of mudou) {
      const ref = { tipo: 'correcao', obs: d.motivo };
      if (x.q > 0) entrar(c, p.id, 'correcao', { quantidade: x.q, lote: x.lote, validade: x.validade }, ref);
      else sair(c, p.id, 'correcao', -x.q, ref, { lote_id: x.lote_id, aceitaVencido: true });
    }
    const depois = produto(c, p.id).estoque;
    c.auditar('estoque.correcao', 'produto', p.id, { produto: p.nome, de: `${fmtQtd(p.estoque)} ${p.unidade}`, para: `${fmtQtd(depois)} ${p.unidade}`, motivo: d.motivo });
    return { de: p.estoque, para: depois };
  });
}

/** Tudo o que aconteceu com um produto no período: quanto tinha, o que entrou, saiu e foi corrigido, e quanto ficou. */
export function movimentacao(c: Contexto, id: number, de: string, ate: string) {
  const p = c.bd.um('SELECT id, codigo, nome, unidade, estoque FROM produtos WHERE id = ?', id);
  if (!p) throw naoAchou('Produto');
  if (de > ate) throw new Erro('A data inicial é maior que a final.');
  const fim = `${ate} 23:59:59`, verCliente = c.pode('clientes.ver');
  const linhas = c.bd.todos(`SELECT m.id, m.quando, m.tipo, m.quantidade, m.saldo, m.obs, m.ref_tipo, m.ref_id, l.lote, u.nome AS usuario, k.numero AS nota, f.nome AS fornecedor, x.nome AS cliente
    FROM movimentos m LEFT JOIN lotes l ON l.id = m.lote_id LEFT JOIN usuarios u ON u.id = m.usuario_id LEFT JOIN compras k ON m.ref_tipo = 'compra' AND k.id = m.ref_id LEFT JOIN fornecedores f ON f.id = k.fornecedor_id
    LEFT JOIN vendas v ON m.ref_tipo = 'venda' AND v.id = m.ref_id LEFT JOIN clientes x ON x.id = v.cliente_id WHERE m.produto_id = ? AND m.quando BETWEEN ? AND ? ORDER BY m.id DESC`, id, de, fim)
    .map((m): Linha => ({ ...m, cliente: verCliente ? m.cliente : null, grupo: ['correcao', 'ajuste', 'inventario'].includes(m.tipo) ? 'corrigido' : m.quantidade > 0 ? 'entrou' : 'saiu' }));
  const soma = (g: string) => linhas.reduce((s, m) => s + (m.grupo === g ? m.quantidade : 0), 0);
  const inicio = c.bd.valor('SELECT COALESCE(SUM(quantidade), 0) FROM movimentos WHERE produto_id = ? AND quando < ?', id, de) as number;
  const entrou = soma('entrou'), saiu = soma('saiu'), corrigido = soma('corrigido');
  // Venda que o caixa ainda não recebeu não é saída de verdade, mas já tirou a mercadoria do que se vê. Aqui aparece para onde ela foi e se voltou.
  const fila = c.bd.todos(`SELECT v.id, v.enviada_em, v.status, v.cancelada_em, v.cancelamento, SUM(i.quantidade) AS quantidade, u.nome AS vendedor, k.nome AS quem FROM vendas v JOIN venda_itens i ON i.venda_id = v.id JOIN usuarios u ON u.id = v.vendedor_id LEFT JOIN usuarios k ON k.id = v.cancelada_por
    WHERE i.produto_id = ? AND v.enviada_em IS NOT NULL AND v.concluida_em IS NULL AND v.status IN ('aguardando','recusada','cancelada') AND (v.status = 'aguardando' OR v.enviada_em BETWEEN ? AND ?) GROUP BY v.id ORDER BY v.enviada_em DESC LIMIT 200`, id, de, fim)
    .map(({ status, ...v }): Linha => ({ ...v, situacao: status === 'aguardando' ? 'esperando' : status === 'recusada' ? 'editando' : 'voltou' }));
  return { produto: { ...p, reservado: reservado(c.bd, id) }, inicio, entrou, saiu, corrigido, fim: inicio + entrou + saiu + corrigido, linhas, fila };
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

/** Leva o saldo para o que foi contado, sem mexer no que aconteceu depois da contagem. */
export function acertarContagem(c: Contexto, p: Linha, dif: number, ref: Ref) {
  if (dif > 0) {
    const l = p.controla_lote ? c.bd.um('SELECT lote FROM lotes WHERE produto_id = ? ORDER BY quantidade > 0 DESC, validade DESC LIMIT 1', p.id) : null;
    entrar(c, p.id, 'inventario', { quantidade: dif, lote: l?.lote ?? 'INVENTARIO' }, ref);
  } else if (p.controla_lote) {
    const q = Math.min(-dif, p.estoque);
    if (q > 0) sair(c, p.id, 'inventario', q, ref, { aceitaVencido: true });
  } else mover(c, p, 'inventario', dif, null, p.custo4, ref);
}

export function concluirInventario(c: Contexto, id: number) {
  c.exigir('estoque.divergencias', 'O inventário vai mudar o estoque. Quem confere as diferenças precisa liberar.');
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
      acertarContagem(c, p, dif, { tipo: 'inventario', id, obs: inv.nome });
    }
    c.bd.atualizar('inventarios', id, { status: 'concluido', concluido_em: agora() });
    c.auditar('estoque.inventario', 'inventario', id, { ajustes });
    return { ajustes };
  });
}

/** Sugestão de compra: consumo médio diário x (prazo do fornecedor + dias de cobertura) - saldo. */
function analisar(c: Contexto, dias: number, cobertura: number): (Linha & { sugerido: number; acaba_em: number | null; prazo: number })[] {
  const desde = c.bd.valor<string>(`SELECT date(?, ?)`, hoje(), `-${dias} days`);
  const linhas = c.bd.todos(`
    SELECT p.id, p.codigo, p.nome, p.unidade, p.estoque - COALESCE(r.quantidade, 0) AS estoque, p.estoque_min, p.estoque_max, p.ultimo_custo4, p.granel_origem_id,
      COALESCE((SELECT -SUM(m.quantidade) FROM movimentos m WHERE m.produto_id = p.id AND m.tipo IN ('venda','abertura','devolucao','cancelamento') AND m.quando >= ?), 0) AS saida,
      f.id AS fornecedor_id, f.nome AS fornecedor, f.telefone, COALESCE(f.prazo_entrega, 7) AS prazo
    FROM produtos p LEFT JOIN ${NA_FILA} r ON r.produto_id = p.id
    LEFT JOIN fornecedores f ON f.id = (SELECT fp.fornecedor_id FROM fornecedor_produtos fp WHERE fp.produto_id = p.id ORDER BY fp.ultima_compra DESC LIMIT 1)
    WHERE p.ativo = 1 AND p.controla_estoque = 1 AND p.granel_origem_id IS NULL`, desde);
  return linhas.map((l) => {
    const diario = Math.max(l.saida, 0) / dias;
    let sugerido = Math.ceil((diario * (l.prazo + cobertura) + l.estoque_min - l.estoque) / 1000);
    if (l.estoque_max) sugerido = Math.min(sugerido, Math.ceil((l.estoque_max - l.estoque) / 1000));
    const acaba = diario > 0 ? Math.max(0, Math.floor(l.estoque / diario)) : null;
    return { ...(l as Linha), estoque: l.estoque as number, estoque_min: l.estoque_min as number, prazo: l.prazo as number, media_dia: Math.round(diario), acaba_em: acaba, sugerido: Math.max(0, sugerido) * 1000 };
  });
}
const porUrgencia = (a: { acaba_em: number | null }, b: { acaba_em: number | null }) => (a.acaba_em ?? 999) - (b.acaba_em ?? 999);
/** O que já foi pedido ao fornecedor não é sugerido de novo. */
export const sugestaoCompra = (c: Contexto, dias: number, cobertura: number) =>
  analisar(c, dias, cobertura).filter((l) => l.sugerido > 0 && !c.bd.um(`SELECT 1 FROM pedidos_estoque WHERE produto_id = ? AND status = 'pedido'`, l.id) && (l.estoque <= l.estoque_min || (l.acaba_em !== null && l.acaba_em <= l.prazo + 7))).sort(porUrgencia);

/** Tudo que acabou, está abaixo do mínimo ou acaba logo pelo ritmo de venda, com o que já foi sinalizado. */
export function estoqueBaixo(c: Contexto) {
  const vivos = new Map(c.bd.todos(`SELECT * FROM pedidos_estoque WHERE status IN ('sinalizado','pedido')`).map((p) => [p.produto_id as number, p]));
  return analisar(c, 60, 15).flatMap((l: Linha) => {
    const nivel = l.estoque <= 0 && (l.estoque_min > 0 || l.saida > 0) ? 'acabou' : l.estoque_min > 0 && l.estoque <= l.estoque_min ? 'baixo' : l.acaba_em !== null && l.acaba_em <= l.prazo + 7 ? 'acabando' : null;
    if (!nivel) return [];
    const p = vivos.get(l.id);
    if (!c.pode('produtos.ver_custo')) delete l.ultimo_custo4;
    return { ...l, nivel, pedido: p ? { id: p.id, status: p.status, quantidade: p.quantidade } : null };
  }).sort((a: any, b: any) => ['acabou', 'baixo', 'acabando'].indexOf(a.nivel) - ['acabou', 'baixo', 'acabando'].indexOf(b.nivel) || porUrgencia(a, b));
}

/** Quem cuida do estoque avisa o que precisa pedir. Sinalizar de novo só atualiza a quantidade. */
export function sinalizar(c: Contexto, d: { produto_id: number; quantidade: number; urgente?: boolean; obs?: string | null }) {
  if (!c.pode('compras.gerir')) c.exigir('estoque.ajustar', 'Só quem cuida do estoque pode sinalizar o que pedir.');
  const p = produto(c, d.produto_id);
  if (!p.ativo) throw new Erro('Este produto está inativo.');
  const ja = c.bd.um(`SELECT * FROM pedidos_estoque WHERE produto_id = ? AND status IN ('sinalizado','pedido')`, p.id);
  if (ja?.status === 'pedido') throw new Erro(`"${p.nome}" já foi pedido em ${ja.pedido_em.slice(0, 10).split('-').reverse().join('/')} e ainda não chegou.`);
  const dados = { quantidade: d.quantidade, urgente: d.urgente ? 1 : 0, obs: d.obs || null };
  if (ja) { c.bd.atualizar('pedidos_estoque', ja.id, dados); return ja.id as number; }
  return c.bd.inserir('pedidos_estoque', { ...dados, produto_id: p.id, criado_em: agora(), usuario_id: c.usuario.id });
}
export function listaPedidos(c: Contexto, fechados = false) {
  return c.bd.todos(`SELECT x.*, p.codigo, p.nome, p.unidade, p.estoque - COALESCE(r.quantidade, 0) AS estoque, p.estoque_min, ${c.pode('produtos.ver_custo') ? 'p.ultimo_custo4' : 'NULL AS ultimo_custo4'}, u.nome AS usuario, q.nome AS comprador, f.id AS fornecedor_id, f.nome AS fornecedor, f.telefone
    FROM pedidos_estoque x JOIN produtos p ON p.id = x.produto_id LEFT JOIN ${NA_FILA} r ON r.produto_id = p.id LEFT JOIN usuarios u ON u.id = x.usuario_id LEFT JOIN usuarios q ON q.id = x.pedido_por
    LEFT JOIN fornecedores f ON f.id = (SELECT fp.fornecedor_id FROM fornecedor_produtos fp WHERE fp.produto_id = p.id ORDER BY fp.ultima_compra DESC LIMIT 1)
    WHERE x.status ${fechados ? `IN ('recebido','cancelado') ORDER BY x.fechado_em DESC LIMIT 200` : `IN ('sinalizado','pedido') ORDER BY x.urgente DESC, x.id`}`);
}
/** A caixinha na frente do produto: marcado, já foi pedido ao fornecedor. Se ainda não estava na lista, entra. */
export function marcarPedido(c: Contexto, d: { produto_id: number; quantidade: number; pedido: boolean }) {
  c.exigir('compras.gerir');
  c.bd.transacao(() => {
    const x = c.bd.um(`SELECT id, status FROM pedidos_estoque WHERE produto_id = ? AND status IN ('sinalizado','pedido')`, d.produto_id);
    if (!d.pedido) { if (x?.status === 'pedido') mudarPedido(c, [x.id], 'sinalizado'); return; }
    if (x?.status === 'pedido') return;
    if (!d.quantidade) throw new Erro('Informe a quantidade pedida.');
    if (x) c.bd.atualizar('pedidos_estoque', x.id, { quantidade: d.quantidade });
    mudarPedido(c, [x ? x.id : sinalizar(c, d)], 'pedido');
  });
}
export function mudarPedido(c: Contexto, ids: number[], status: 'sinalizado' | 'pedido' | 'cancelado') {
  if (status === 'cancelado' && !c.pode('compras.gerir')) c.exigir('estoque.ajustar');
  if (status !== 'cancelado') c.exigir('compras.gerir');
  c.bd.transacao(() => ids.forEach((id) => {
    const x = c.bd.um('SELECT * FROM pedidos_estoque WHERE id = ?', id);
    if (!x) throw naoAchou('Item da lista');
    if (!['sinalizado', 'pedido'].includes(x.status)) throw new Erro('Este item já saiu da lista.');
    c.bd.atualizar('pedidos_estoque', id, { status, pedido_em: status === 'pedido' ? agora() : status === 'sinalizado' ? null : undefined, pedido_por: status === 'pedido' ? c.usuario.id : status === 'sinalizado' ? null : undefined, ...(status === 'cancelado' ? { fechado_em: agora() } : {}) });
  }));
}
/** A mercadoria chegou: o item sai da lista sozinho. */
export const pedidoRecebido = (c: Contexto, produto_id: number) =>
  c.bd.exec(`UPDATE pedidos_estoque SET status = 'recebido', fechado_em = ? WHERE produto_id = ? AND status IN ('sinalizado','pedido')`, agora(), produto_id);
