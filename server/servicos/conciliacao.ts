import { lerExtrato } from '../../shared/extrato.ts';
import { aplicaPct, dataBr, diasEntre, reais, somaDias } from '../../shared/numeros.ts';
import { nomeForma } from '../../shared/regras.ts';
import type { Banco, Linha } from '../banco.ts';
import { lerConfig } from '../config.ts';
import { agora, type Contexto, Erro, hoje, naoAchou } from '../nucleo.ts';
import { baixar } from './fiado.ts';

type Lanc = { ref: string; data: string; valor: number; descricao: string; pessoa: string | null; aprox?: boolean };

/** Tudo o que o sistema diz que passou por conta de banco. Dinheiro da gaveta não entra, só a sangria, que pode virar depósito. */
export function lancamentos(bd: Banco, de: string, ate: string): Lanc[] {
  const f = lerConfig(bd).financeiro, fim = `${ate} 23:59:59`;
  const vendas = bd.todos(`SELECT v.id, substr(v.concluida_em, 1, 10) AS data, SUM(p.valor) AS valor, c.nome AS pessoa FROM venda_pagamentos p JOIN vendas v ON v.id = p.venda_id LEFT JOIN clientes c ON c.id = v.cliente_id WHERE p.forma IN ('pix','transferencia') AND v.status = 'concluida' AND v.concluida_em BETWEEN ? AND ? GROUP BY v.id`, de, fim)
    .map((x) => ({ ref: `venda:${x.id}`, data: x.data, valor: x.valor, descricao: `Venda ${x.id}, Pix`, pessoa: x.pessoa }));
  // A maquininha deposita o dia somado, já sem a taxa.
  const cartao = bd.todos(`SELECT substr(v.concluida_em, 1, 10) AS data, p.forma, SUM(p.valor) AS valor, COUNT(*) AS n FROM venda_pagamentos p JOIN vendas v ON v.id = p.venda_id WHERE p.forma IN ('debito','credito') AND v.status = 'concluida' AND v.concluida_em BETWEEN ? AND ? GROUP BY 1, 2`, de, fim)
    .map((x) => ({ ref: `cartao:${x.data}/${x.forma}`, data: x.data, valor: x.valor - aplicaPct(x.valor, x.forma === 'debito' ? f.taxa_debito : f.taxa_credito), descricao: `${nomeForma(x.forma)} do dia ${dataBr(x.data)}, ${x.n} ${x.n === 1 ? 'venda' : 'vendas'}, já sem a taxa`, pessoa: null, aprox: true }));
  const recebidos = bd.todos(`SELECT r.id, substr(r.quando, 1, 10) AS data, r.valor, r.forma, c.nome AS pessoa FROM recebimentos r JOIN clientes c ON c.id = r.cliente_id WHERE r.forma IN ('pix','transferencia','cheque') AND r.quando BETWEEN ? AND ?`, de, fim)
    .map((x) => ({ ref: `recebimento:${x.id}`, data: x.data, valor: x.valor, descricao: `Conta recebida, ${nomeForma(x.forma).toLowerCase()}`, pessoa: x.pessoa }));
  const contas = bd.todos(`SELECT b.id, b.data, t.tipo, t.descricao, t.parcela, b.forma, b.principal + b.juros AS valor, COALESCE(c.nome, f.nome) AS pessoa FROM baixas b JOIN titulos t ON t.id = b.titulo_id LEFT JOIN clientes c ON c.id = t.cliente_id LEFT JOIN fornecedores f ON f.id = t.fornecedor_id
      WHERE b.estornada = 0 AND b.recebimento_id IS NULL AND b.forma NOT IN ('dinheiro','devolucao','vale') AND b.principal + b.juros > 0 AND b.data BETWEEN ? AND ?`, de, ate)
    .map((x) => ({ ref: `baixa:${x.id}`, data: x.data, valor: x.tipo === 'pagar' ? -x.valor : x.valor, descricao: `${x.descricao}${x.parcela ? ` ${x.parcela}` : ''}, ${nomeForma(x.forma).toLowerCase()}`, pessoa: x.pessoa }));
  const sangrias = bd.todos(`SELECT id, substr(quando, 1, 10) AS data, -valor AS valor, obs FROM caixa_movimentos WHERE tipo = 'sangria' AND quando BETWEEN ? AND ?`, de, fim)
    .map((x) => ({ ref: `sangria:${x.id}`, data: x.data, valor: x.valor, descricao: `Sangria: ${x.obs ?? ''}`, pessoa: null }));
  return [...vendas, ...cartao, ...recebidos, ...contas, ...sangrias];
}
const usados = (bd: Banco) => new Set(bd.todos('SELECT ref FROM conciliacoes').map((x) => x.ref as string));

/** Quanto este lançamento parece ser a linha do banco. Null: não pode ser. */
function perto(l: Linha, x: Lanc): number | null {
  if (Math.sign(l.valor) !== Math.sign(x.valor)) return null;
  const dias = diasEntre(x.data, l.data); // o banco vem no dia ou depois
  if (x.aprox) {
    const credito = x.ref.endsWith('/credito');
    if (dias < 0 || dias > (credito ? 35 : 5) || Math.abs(l.valor - x.valor) > Math.max(100, Math.abs(x.valor) * 0.02)) return null;
    return 10 + Math.abs(l.valor - x.valor) / 100 + (credito ? Math.abs(dias - 30) / 10 : dias);
  }
  return l.valor === x.valor && dias >= -1 && dias <= 5 ? Math.abs(dias) : null;
}

export function painelConciliacao(c: Contexto, conta: string | null, de: string, ate: string) {
  const bd = c.bd;
  const contas = bd.todos('SELECT conta, MAX(ate) AS ate, MIN(de) AS de, MAX(importado_em) AS importado_em FROM extratos GROUP BY conta ORDER BY MAX(id) DESC');
  const atual = conta && contas.some((x) => x.conta === conta) ? conta : contas[0]?.conta ?? null;
  const linhas = atual ? bd.todos('SELECT l.*, u.nome AS usuario FROM extrato_linhas l LEFT JOIN usuarios u ON u.id = l.usuario_id WHERE l.conta = ? AND l.data BETWEEN ? AND ? ORDER BY l.data DESC, l.id DESC', atual, de, ate) : [];
  const tomados = usados(bd);
  const todos = lancamentos(bd, somaDias(de, -40), somaDias(ate, 2));
  const livres = todos.filter((x) => !tomados.has(x.ref));
  const abertas = linhas.filter((l) => l.status === 'aberta').reverse(); // da mais antiga para a mais nova
  // Primeiro o que só tem um par possível; o que tem mais de um a pessoa escolhe.
  const pares = new Map<number, { ref: string; certa: boolean }>();
  const candidatos = new Map(abertas.map((l) => [l.id as number, livres.map((x) => ({ x, p: perto(l, x) })).filter((y) => y.p !== null).sort((a, b) => a.p! - b.p!)]));
  const disputa = new Map<string, number>();
  for (const cs of candidatos.values()) for (const { x } of cs) disputa.set(x.ref, (disputa.get(x.ref) ?? 0) + 1);
  const pegos = new Set<string>();
  for (const l of [...abertas].sort((a, b) => candidatos.get(a.id)!.length - candidatos.get(b.id)!.length)) {
    const cs = candidatos.get(l.id)!.filter(({ x }) => !pegos.has(x.ref));
    if (!cs.length) continue;
    pegos.add(cs[0]!.x.ref);
    pares.set(l.id, { ref: cs[0]!.x.ref, certa: cs.length === 1 && disputa.get(cs[0]!.x.ref) === 1 && !cs[0]!.x.aprox });
  }
  const por = new Map(todos.map((x) => [x.ref, x]));
  const conc = new Map<number, Linha[]>();
  for (const k of bd.todos(`SELECT k.* FROM conciliacoes k JOIN extrato_linhas l ON l.id = k.linha_id WHERE l.conta = ? AND l.data BETWEEN ? AND ?`, atual ?? '', de, ate)) conc.set(k.linha_id, [...(conc.get(k.linha_id) ?? []), k]);
  const titulos = bd.todos(`SELECT t.id, t.tipo, t.descricao, t.parcela, t.vencimento, t.valor - t.pago AS saldo, COALESCE(c.nome, f.nome) AS pessoa FROM titulos t LEFT JOIN clientes c ON c.id = t.cliente_id LEFT JOIN fornecedores f ON f.id = t.fornecedor_id WHERE t.status = 'aberto'`);
  const saida = linhas.map((l): Linha => {
    if (l.status !== 'aberta') return { ...l, refs: (conc.get(l.id) ?? []).map((k) => { const x = por.get(k.ref); return { ref: k.ref, valor: k.valor, descricao: x?.descricao ?? k.ref.replace(':', ' '), pessoa: x?.pessoa ?? null, sumiu: !x && !k.ref.startsWith('cartao:') || (!!x && !x.aprox && x.valor !== k.valor) }; }) };
    const s = pares.get(l.id);
    return { ...l, sugestao: s ? { ...por.get(s.ref)!, certa: s.certa } : null, titulos: s ? [] : titulos.filter((t) => (t.tipo === 'pagar') === (l.valor < 0) && t.saldo === Math.abs(l.valor)).slice(0, 5) };
  });
  const primeira = contas.find((x) => x.conta === atual)?.de, ultima = contas.find((x) => x.conta === atual)?.ate;
  // Só cobra o banco pelo período que o extrato cobre, com folga para o dinheiro cair. Cartão de crédito demora um mês.
  const faltando = !atual ? [] : livres.filter((x) => !x.ref.startsWith('sangria:') && !pegos.has(x.ref) && x.data >= (de > primeira ? de : primeira) && x.data <= ate && x.data <= somaDias(ultima, x.ref.endsWith('/credito') ? -35 : -3)).sort((a, b) => b.data.localeCompare(a.data));
  return {
    contas, conta: atual, linhas: saida, faltando, saldo: atual ? bd.um('SELECT saldo, ate FROM extratos WHERE conta = ? AND saldo IS NOT NULL ORDER BY ate DESC, id DESC', atual) ?? null : null,
    resumo: { total: linhas.length, conciliadas: linhas.filter((l) => l.status !== 'aberta').length, certas: [...pares.values()].filter((p) => p.certa).length, entrou: linhas.filter((l) => l.valor > 0).reduce((s, l) => s + l.valor, 0), saiu: linhas.filter((l) => l.valor < 0).reduce((s, l) => s - l.valor, 0) },
  };
}

export function importar(c: Contexto, d: { texto: string; arquivo: string; conta?: string | null }) {
  c.exigir('financeiro.editar');
  let e;
  try { e = lerExtrato(d.texto); } catch (x) { throw new Erro((x as Error).message); }
  const conta = d.conta?.trim() || e.conta;
  return c.bd.transacao(() => {
    const datas = e.linhas.map((l) => l.data).sort();
    const id = c.bd.inserir('extratos', { conta, arquivo: d.arquivo.slice(0, 200), de: datas[0], ate: datas.at(-1), saldo: e.saldo, importado_em: agora(), usuario_id: c.usuario.id });
    let novas = 0;
    for (const l of e.linhas) if (!c.bd.um('SELECT 1 FROM extrato_linhas WHERE conta = ? AND chave = ?', conta, l.chave)) { c.bd.inserir('extrato_linhas', { extrato_id: id, conta, ...l, descricao: l.descricao.slice(0, 300) }); novas++; }
    c.auditar('extrato.importar', undefined, null, { conta, arquivo: d.arquivo, lancamentos: novas, repetidos: e.linhas.length - novas });
    return { conta, novas, repetidas: e.linhas.length - novas, de: datas[0]!, ate: datas.at(-1)! };
  });
}

function linhaAberta(c: Contexto, id: number) {
  const l = c.bd.um('SELECT * FROM extrato_linhas WHERE id = ?', id);
  if (!l) throw naoAchou('Lançamento do extrato');
  if (l.status !== 'aberta') throw new Erro('Este lançamento já foi conciliado.');
  return l;
}
const fechar = (c: Contexto, id: number, status: 'conciliada' | 'ignorada', obs: string | null = null) => c.bd.atualizar('extrato_linhas', id, { status, obs, quando: agora(), usuario_id: c.usuario.id });

/** Casa a linha do banco com um ou mais lançamentos do sistema. */
export function conciliar(c: Contexto, id: number, refs: string[]) {
  c.exigir('financeiro.editar');
  c.bd.transacao(() => {
    const l = linhaAberta(c, id);
    const tomados = usados(c.bd);
    const por = new Map(lancamentos(c.bd, somaDias(l.data, -60), somaDias(l.data, 10)).map((x) => [x.ref, x]));
    const xs = [...new Set(refs)].map((r) => { const x = por.get(r); if (!x) throw new Erro('Um dos lançamentos não existe mais. Atualize a página.'); if (tomados.has(r)) throw new Erro(`"${x.descricao}" já foi conciliado com outra linha.`); return x; });
    const soma = xs.reduce((s, x) => s + x.valor, 0), dif = Math.abs(soma - l.valor);
    const folga = xs.some((x) => x.aprox) ? Math.max(100, Math.abs(l.valor) * 0.05) : 0;
    if (dif > folga) throw new Erro(`Não bate: no banco são ${reais(l.valor)} e no sistema ${reais(soma)}.`);
    for (const x of xs) c.bd.inserir('conciliacoes', { linha_id: id, ref: x.ref, valor: x.valor });
    fechar(c, id, 'conciliada', dif ? `Diferença de ${reais(l.valor - soma)} na taxa do cartão` : null);
  });
}
/** Confirma de uma vez só o que tem um par único e valor igual. */
export function conciliarCertas(c: Contexto, conta: string, de: string, ate: string) {
  c.exigir('financeiro.editar');
  return c.bd.transacao(() => {
    const ls = painelConciliacao(c, conta, de, ate).linhas.filter((l) => l.sugestao?.certa);
    for (const l of ls) conciliar(c, l.id, [l.sugestao.ref]);
    c.auditar('extrato.conciliar', undefined, null, { conta, lancamentos: ls.length });
    return { n: ls.length };
  });
}
/** O banco mostra o pagamento de uma conta que ainda está em aberto: dá baixa com a data do banco. */
export function baixarConta(c: Contexto, id: number, titulo_id: number) {
  c.exigir('financeiro.editar');
  c.bd.transacao(() => {
    const l = linhaAberta(c, id);
    const t = c.bd.um('SELECT * FROM titulos WHERE id = ?', titulo_id);
    if (!t || t.status !== 'aberto') throw new Erro('Esta conta não está mais em aberto.');
    if ((t.tipo === 'pagar') !== (l.valor < 0) || t.valor - t.pago !== Math.abs(l.valor)) throw new Erro('O valor da conta não é igual ao do banco.');
    baixar(c, t.id, { principal: Math.abs(l.valor), forma: 'transferencia', data: l.data > hoje() ? hoje() : l.data });
    c.bd.inserir('conciliacoes', { linha_id: id, ref: `baixa:${c.bd.valor('SELECT MAX(id) FROM baixas WHERE titulo_id = ?', t.id)}`, valor: l.valor });
    fechar(c, id, 'conciliada');
    c.auditar('conta.baixa', 'titulo', t.id, { valor: Math.abs(l.valor), forma: 'transferencia', origem: 'conciliação bancária' });
  });
}
/** Tarifa, rendimento, conta que ninguém lançou: cria a conta já paga. */
export function lancarNovo(c: Contexto, id: number, d: { descricao: string; categoria_id: number }) {
  c.exigir('financeiro.editar');
  c.bd.transacao(() => {
    const l = linhaAberta(c, id), tipo = l.valor < 0 ? 'pagar' : 'receber', valor = Math.abs(l.valor);
    if (c.bd.um('SELECT tipo FROM categorias_fin WHERE id = ?', d.categoria_id)?.tipo !== tipo) throw new Erro('Escolha a categoria.');
    const t = c.bd.inserir('titulos', { tipo, categoria_id: d.categoria_id, descricao: d.descricao, emissao: l.data, vencimento: l.data, valor, criado_em: agora() });
    baixar(c, t, { principal: valor, forma: 'transferencia', data: l.data > hoje() ? hoje() : l.data });
    c.bd.inserir('conciliacoes', { linha_id: id, ref: `baixa:${c.bd.valor('SELECT MAX(id) FROM baixas WHERE titulo_id = ?', t)}`, valor: l.valor });
    fechar(c, id, 'conciliada');
    c.auditar('conta.criar', 'titulo', t, { descricao: d.descricao, valor, origem: 'conciliação bancária' });
  });
}
export function ignorar(c: Contexto, id: number, motivo: string) {
  c.exigir('financeiro.editar');
  const l = linhaAberta(c, id);
  fechar(c, id, 'ignorada', motivo);
  c.auditar('extrato.ignorar', undefined, null, { valor: l.valor, descricao: l.descricao, motivo });
}
/** Desfaz só a ligação. A conta que nasceu ou foi paga na conciliação continua: estorne em Financeiro, se for o caso. */
export function desfazer(c: Contexto, id: number) {
  c.exigir('financeiro.editar');
  c.bd.transacao(() => {
    const l = c.bd.um('SELECT * FROM extrato_linhas WHERE id = ?', id);
    if (!l) throw naoAchou('Lançamento do extrato');
    c.bd.exec('DELETE FROM conciliacoes WHERE linha_id = ?', id);
    c.bd.atualizar('extrato_linhas', id, { status: 'aberta', obs: null, quando: null, usuario_id: null });
    c.auditar('extrato.desfazer', undefined, null, { valor: l.valor, descricao: l.descricao });
  });
}
/** Para escolher à mão: o que ainda está livre perto da data, do mais parecido para o menos. */
export function opcoes(c: Contexto, id: number) {
  const l = linhaAberta(c, id), tomados = usados(c.bd);
  return lancamentos(c.bd, somaDias(l.data, -45), somaDias(l.data, 5)).filter((x) => !tomados.has(x.ref) && Math.sign(x.valor) === Math.sign(l.valor))
    .sort((a, b) => Math.abs(a.valor - l.valor) - Math.abs(b.valor - l.valor) || Math.abs(diasEntre(a.data, l.data)) - Math.abs(diasEntre(b.data, l.data))).slice(0, 200);
}

/** O que o banco mostraria dos últimos dias da loja fictícia: quase tudo, mais uma tarifa e um rendimento que ninguém lançou. */
export function extratoExemplo(bd: Banco) {
  const h = hoje(), d = (x: string) => x.replaceAll('-', '');
  const ls = lancamentos(bd, somaDias(h, -45), somaDias(h, -1)).filter((x, i) => !x.ref.startsWith('sangria:') && i % 9 !== 4)
    .map((x) => ({ data: x.ref.endsWith('/credito') ? somaDias(x.data, 30) : x.aprox ? somaDias(x.data, 1) : x.data, valor: x.valor, nome: x.aprox ? 'CREDITO CARTAO MAQUININHA' : `${x.valor > 0 ? 'PIX RECEBIDO' : 'PAGAMENTO'} ${x.pessoa ?? ''}`.trim(), id: x.ref })).filter((x) => x.data >= somaDias(h, -15) && x.data < h);
  ls.push({ data: somaDias(h, -5), valor: -4990, nome: 'TARIFA PACOTE DE SERVICOS', id: 'tarifa' }, { data: somaDias(h, -2), valor: 1237, nome: 'RENDIMENTO APLICACAO', id: 'rende' });
  return `OFXHEADER:100\nDATA:OFXSGML\n<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKACCTFROM><BANKID>000<ACCTID>EXEMPLO-1</BANKACCTFROM><BANKTRANLIST>${ls.sort((a, b) => a.data.localeCompare(b.data)).map((x) => `\n<STMTTRN><TRNTYPE>${x.valor > 0 ? 'CREDIT' : 'DEBIT'}<DTPOSTED>${d(x.data)}120000<TRNAMT>${(x.valor / 100).toFixed(2)}<FITID>${x.id}<MEMO>${x.nome}</STMTTRN>`).join('')}\n</BANKTRANLIST><LEDGERBAL><BALAMT>18432.77<DTASOF>${d(h)}</LEDGERBAL></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>\n`;
}
