import { limpaDoc, docValido } from '../../shared/documentos.ts';
import { custoTotal, diasEntre, pct, ratear, reais, somaDias, totalItem } from '../../shared/numeros.ts';
import { ehPrazo, type Embalagem, type Forma, FORMAS, nomeForma, paraEstoque, precoAutomatico, precoVenda, type Promocao, RECEITAS, folgaDesconto, repartirDesconto, textoTrava } from '../../shared/regras.ts';
import type { Banco, Linha } from '../banco.ts';
import { lerConfig } from '../config.ts';
import { agora, type Contexto, Erro, hoje, naoAchou } from '../nucleo.ts';
import { caixaOuProximo, exigirCaixa, exigirDinheiro, lancar } from './caixa.ts';
import { avisarVendedor, escrever } from './chat.ts';
import * as estoque from './estoque.ts';
import { boletosDaVenda } from './boletos.ts';
import { conferirPix, usarPix } from './pix.ts';
import { baixar, situacao, verificarCredito } from './fiado.ts';

/** Com embalagem, `quantidade` e `preco` são de embalagens. */
export type ItemVenda = { produto_id: number; embalagem_id?: number | null; quantidade: number; preco?: number | null; receita?: number | null };
export type Receita = { tipo: string; numero: string; emissao: string; profissional: string; registro: string; uf?: string; art?: string; comprador?: string; comprador_doc?: string; propriedade?: string; alvo?: string; area?: string; obs?: string; retida?: boolean };
export type Pagamento = { forma: Forma; valor: number; parcelas?: number; vencimentos?: { data: string; valor: number }[]; detalhe?: string; /** Pix que o banco já confirmou. */ pix_id?: number | null };
export type DadosVenda = {
  chave?: string; cliente_id?: number | null; vendedor_id?: number | null; itens: ItemVenda[]; receitas?: Receita[]; desconto?: number; frete?: number;
  pagamentos?: Pagamento[]; obs?: string; retirado_por?: string; doc_nota?: string; orcamento_id?: number | null;
  /** Venda que o vendedor mandou e o caixa está aceitando (ou que voltou para correção). */
  pedido_id?: number | null;
  entrega?: { data?: string; endereco: string } | null;
};

export function promocaoVigente(bd: Banco, p: Linha): Promocao | null {
  const l = bd.todos(`SELECT tipo, valor FROM promocoes WHERE ativo = 1 AND inicio <= ? AND fim >= ? AND (produto_id = ? OR categoria_id = ?)`, hoje(), hoje(), p.id, p.categoria_id);
  let melhor: Promocao | null = null;
  let menor = Infinity;
  for (const x of l as Promocao[]) {
    const v = precoAutomatico({ preco: p.preco, promocao: x }, 0).preco;
    if (v < menor) [menor, melhor] = [v, x];
  }
  return melhor;
}

const mesmoItem = (produto_id: number, emb: number | null | undefined, quantidade: number) => `${produto_id}/${emb ?? 0}/${quantidade}`;
/** O orçamento ou a venda enviada ao caixa já passou pelo limite de quem fez (ou pelo master). Fechado igual e dentro da validade, não pede liberação de novo. */
function orcamentoAprovado(c: Contexto, d: DadosVenda) {
  const v = d.pedido_id ? c.bd.um(`SELECT * FROM vendas WHERE id = ? AND status IN ('aguardando','recusada')`, d.pedido_id)
    : d.orcamento_id && c.bd.um(`SELECT * FROM vendas WHERE id = ? AND status = 'orcamento' AND valido_ate >= ?`, d.orcamento_id, hoje());
  if (!v || (v.cliente_id && v.cliente_id !== d.cliente_id)) return null;
  const itens = c.bd.todos('SELECT * FROM venda_itens WHERE venda_id = ?', v.id);
  const antes = itens.map((i) => mesmoItem(i.produto_id, i.embalagem_id, i.emb_fator ? (i.quantidade / i.emb_fator) * 1000 : i.quantidade)).sort();
  if (JSON.stringify(antes) !== JSON.stringify(d.itens.map((i) => mesmoItem(i.produto_id, i.embalagem_id, i.quantidade)).sort())) return null;
  return { precos: new Set(itens.map((i) => `${i.produto_id}/${i.embalagem_id ?? 0}/${i.preco}`)), liquido: v.subtotal - v.desconto };
}

/** Calcula tudo no servidor. O que a tela manda é só intenção: produto, quantidade, preço pedido e desconto. */
function montar(c: Contexto, d: DadosVenda) {
  if (!d.itens.length) throw new Erro('Adicione pelo menos um produto.');
  const orc = orcamentoAprovado(c, d);
  const itens = d.itens.map((i) => {
    const p = estoque.produto(c, i.produto_id);
    if (!p.ativo) throw new Erro(`"${p.nome}" está inativo.`);
    if (i.quantidade <= 0) throw new Erro(`Quantidade inválida em "${p.nome}".`);
    const e = i.embalagem_id ? c.bd.um('SELECT * FROM produto_embalagens WHERE id = ? AND produto_id = ? AND ativo = 1', i.embalagem_id, p.id) as Embalagem | undefined : null;
    if (e === undefined) throw new Erro(`"${p.nome}" não é mais vendido nesta embalagem.`);
    if ((e || !p.fracionado) && i.quantidade % 1000 !== 0) throw new Erro(`"${p.nome}"${e ? ` (${e.nome})` : ''} não pode ser vendido fracionado. Autorize no cadastro do produto.`);
    const auto = precoVenda({ ...(p as any), promocao: promocaoVigente(c.bd, p) }, e, i.quantidade).preco;
    let preco = auto;
    if (i.preco !== undefined && i.preco !== null && i.preco !== auto) {
      if (i.preco < 0) throw new Erro('Preço inválido.');
      if (!orc?.precos.has(`${p.id}/${e?.id ?? 0}/${i.preco}`)) c.exigir('vendas.alterar_preco', `Alterar o preço de "${p.nome}" precisa de autorização.`);
      preco = i.preco;
    }
    if (preco === 0) throw new Erro(`"${p.nome}" está sem preço de venda.`);
    return { p, e, vendida: i.quantidade, quantidade: paraEstoque(e, i.quantidade), preco_tabela: auto, preco, bruto: totalItem(preco, i.quantidade), receita: i.receita ?? null };
  });
  const subtotal = itens.reduce((s, i) => s + i.bruto, 0);
  const desconto = d.desconto ?? 0;
  const frete = d.frete ?? 0;
  if (desconto < 0 || frete < 0 || desconto >= subtotal && desconto > 0) throw new Erro('Desconto ou frete inválido.');
  // O limite considera o desconto geral mais o abatimento feito nos preços dos itens.
  const cheio = itens.reduce((s, i) => s + totalItem(Math.max(i.preco_tabela, i.preco), i.vendida), 0);
  const abatido = cheio - (subtotal - desconto);
  const geral = lerConfig(c.bd).vendas.desconto_maximo, limite = Math.min(c.usuario.desconto_max, geral);
  const jaLiberado = !!orc && subtotal - desconto >= orc.liquido;
  if (abatido * 10_000 > cheio * limite && !jaLiberado) {
    c.exigirMaster(`Desconto acima do permitido. ${geral <= c.usuario.desconto_max ? `A loja trava em ${pct(geral)}` : `O desconto passa do limite de ${pct(limite)}`}. Só o acesso master pode liberar.`);
  }
  // Produto com trava não recebe mais desconto do que aceita: a parte dele vai para os outros.
  const folgas = itens.map((i) => ({ bruto: i.bruto, folga: folgaDesconto(i.p as any, { cheio: totalItem(Math.max(i.preco_tabela, i.preco), i.vendida), bruto: i.bruto, estoque: i.quantidade }) }));
  const passou = itens.filter((_, k) => folgas[k]!.folga < 0);
  let partes = repartirDesconto(desconto, folgas);
  if ((passou.length || !partes) && !jaLiberado) {
    const presos = passou.length ? passou : itens.filter((i) => i.p.desconto_max !== null || i.p.preco_min);
    c.exigirMaster(`Desconto acima do permitido: ${presos.map((i) => `${i.p.nome} ${textoTrava(i.p as any, reais)}`).join('; ')}. Só o acesso master pode liberar.`);
  }
  partes ??= ratear(desconto, itens.map((i) => i.bruto));
  return { itens: itens.map((i, k) => ({ ...i, desconto: partes[k]!, total: i.bruto - partes[k]! })), subtotal, desconto, frete, total: subtotal - desconto + frete };
}

function cabecalho(c: Contexto, d: DadosVenda, m: ReturnType<typeof montar>) {
  if (d.cliente_id && !c.bd.um('SELECT 1 FROM clientes WHERE id = ? AND ativo = 1', d.cliente_id)) throw naoAchou('Cliente');
  // Orçamento ou venda fechada no caixa continua sendo de quem atendeu, a não ser que o caixa troque.
  const origem = d.pedido_id ?? d.orcamento_id;
  const doOrcamento = origem ? c.bd.um('SELECT vendedor_id FROM vendas WHERE id = ?', origem)?.vendedor_id : null;
  const pedido = d.vendedor_id ?? doOrcamento ?? c.usuario.id;
  if (pedido !== c.usuario.id && pedido !== doOrcamento && !c.pode('vendas.aceitar')) c.exigir('vendas.ver_todas', 'Para vender no nome de outra pessoa, ela precisa se identificar com o código e a senha dela.');
  const u = c.bd.um('SELECT id, comissao FROM usuarios WHERE id = ? AND ativo = 1', pedido) ?? c.bd.um('SELECT id, comissao FROM usuarios WHERE id = ?', c.usuario.id)!;
  return {
    cliente_id: d.cliente_id, vendedor_id: u.id as number, comissao_pct: u.comissao as number, usuario_id: c.usuario.id, subtotal: m.subtotal, desconto: m.desconto, frete: m.frete, total: m.total,
    obs: d.obs || null, retirado_por: d.retirado_por || null,
    entrega_status: d.entrega ? 'pendente' : null, entrega_data: d.entrega?.data || (d.entrega ? hoje() : null), entrega_endereco: d.entrega?.endereco || null,
  };
}
const gravarItem = (c: Contexto, venda_id: number, i: ReturnType<typeof montar>['itens'][number], receita_id: number | null) =>
  c.bd.inserir('venda_itens', {
    venda_id, produto_id: i.p.id, nome: i.p.nome, unidade: i.p.unidade, quantidade: i.quantidade, preco_tabela: i.preco_tabela, preco: i.preco,
    bruto: i.bruto, desconto: i.desconto, total: i.total, custo4: i.p.custo4, receita_id,
    embalagem_id: i.e?.id ?? null, emb_nome: i.e?.nome ?? null, emb_unidade: i.e?.unidade ?? null, emb_fator: i.e?.fator ?? null,
  });

export function salvarOrcamento(c: Contexto, d: DadosVenda, id?: number) {
  c.exigir('vendas.criar');
  return c.bd.transacao(() => {
    const m = montar(c, { ...d, orcamento_id: id ?? null });
    const cab = { ...cabecalho(c, id ? { ...d, orcamento_id: id } : d, m), entrega_status: null, valido_ate: somaDias(hoje(), lerConfig(c.bd).vendas.orcamento_dias) };
    if (id) {
      const v = c.bd.um('SELECT * FROM vendas WHERE id = ?', id);
      if (v?.status !== 'orcamento') throw new Erro('Este orçamento não pode mais ser alterado.');
      c.bd.atualizar('vendas', id, cab);
      c.bd.exec('DELETE FROM venda_itens WHERE venda_id = ?', id);
    } else id = c.bd.inserir('vendas', { ...cab, status: 'orcamento', criado_em: agora() });
    for (const i of m.itens) gravarItem(c, id, i, null);
    return id;
  });
}

function validarReceitas(c: Contexto, d: DadosVenda, m: ReturnType<typeof montar>) {
  const cfg = lerConfig(c.bd).vendas;
  for (const i of m.itens) {
    const tipo = i.p.exige_receita as keyof typeof RECEITAS;
    if (tipo === 'nao') continue;
    const r = i.receita === null ? undefined : d.receitas?.[i.receita];
    const falta = (m: string) => new Erro(`"${i.p.nome}": ${m}`, 422, 'RECEITA', { produto_id: i.p.id, tipo });
    if (!r) throw falta(`a venda exige ${RECEITAS[tipo].toLowerCase()}.`);
    if (r.tipo !== tipo) throw falta(`o documento informado não serve; é preciso ${RECEITAS[tipo].toLowerCase()}.`);
    if (!r.numero?.trim() || !r.profissional?.trim() || !r.registro?.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(r.emissao)) throw falta('preencha número, data, profissional e registro da receita.');
    if (r.emissao > hoje()) throw falta('a data da receita está no futuro.');
    const idade = diasEntre(r.emissao, hoje());
    if (tipo === 'controle_especial') {
      if (idade > cfg.validade_notificacao_dias) throw falta(`a notificação venceu (validade de ${cfg.validade_notificacao_dias} dias).`);
      if (!r.retida) throw falta('confirme que a notificação ficou retida na loja.');
    }
    if (tipo === 'agronomica') {
      if (cfg.validade_agronomica_dias && idade > cfg.validade_agronomica_dias) throw falta('a receita agronômica está fora do prazo.');
      if (!r.propriedade?.trim() || !r.alvo?.trim()) throw falta('informe a propriedade e a cultura/alvo.');
    }
    if (tipo !== 'veterinaria' && !d.cliente_id) throw falta('identifique o cliente.');
  }
}

/** Toda venda a prazo gera boleto, e o banco não registra boleto sem CPF ou CNPJ. */
function exigirPagador(c: Contexto, d: DadosVenda) {
  const ps = d.pagamentos ?? [];
  if (ps.some((p) => ehPrazo(p.forma) || p.forma === 'vale') && !d.cliente_id) throw new Erro('Identifique o cliente para vender no boleto, na carteira ou usar crédito.');
  if (!ps.some((p) => ehPrazo(p.forma))) return;
  const cli = c.bd.um('SELECT nome, doc FROM clientes WHERE id = ?', d.cliente_id);
  if (!cli?.doc || !docValido(cli.doc)) throw new Erro(`Cadastre o CPF ou CNPJ de ${cli?.nome ?? 'quem compra'}: sem ele o banco não registra o boleto.`, 422, 'BOLETO', { cliente_id: d.cliente_id });
}
/** "A prazo" é como as versões antigas mandavam. Vale como carteira. */
const semAntigas = (d: DadosVenda): DadosVenda => (d.pagamentos?.some((p) => p.forma === 'prazo') ? { ...d, pagamentos: d.pagamentos.map((p) => (p.forma === 'prazo' ? { ...p, forma: 'carteira' as Forma } : p)) } : d);

/** Vale tanto para quem envia ao caixa quanto para quem conclui. Devolve o documento da nota já limpo. */
function validar(c: Contexto, d: DadosVenda, m: ReturnType<typeof montar>) {
  const minimo = lerConfig(c.bd).vendas.exigir_cliente_acima;
  const doc = limpaDoc(d.doc_nota);
  if (doc && !docValido(doc)) throw new Erro('CPF/CNPJ na nota inválido.');
  if (minimo > 0 && m.total >= minimo && !d.cliente_id) throw new Erro(`Vendas a partir de ${reais(minimo)} precisam de cliente identificado.`);
  validarReceitas(c, d, m);
  return doc;
}

/* ---------- Venda que espera o caixa aceitar ---------- */
/** Toda venda vai primeiro para o caixa, de quem quer que seja. Só conclui quem está recebendo uma que já está na fila. */
export function precisaAceite(c: Contexto, pedido_id?: number | null) {
  if (!lerConfig(c.bd).vendas.aceite_caixa) return false;
  if (!pedido_id || !c.pode('vendas.aceitar')) return true;
  const v = c.bd.um('SELECT status, usuario_id FROM vendas WHERE id = ?', pedido_id);
  return v?.status === 'recusada' && v.usuario_id === c.usuario.id;
}
const semAceite = (c: Contexto, ped: Linha) => ped.usuario_id === c.usuario.id && !lerConfig(c.bd).vendas.aceite_caixa;
function pedidoVivo(c: Contexto, id: number): Linha {
  const v = c.bd.um('SELECT * FROM vendas WHERE id = ?', id);
  if (!v) throw naoAchou('Venda');
  exigirVer(c, v);
  if (v.status !== 'aguardando' && v.status !== 'recusada') throw new Erro(v.status === 'concluida' ? `A venda ${id} já foi aceita.` : `A venda ${id} não está mais esperando o caixa.`, 409, 'JA_ACEITA');
  return v;
}
/** No aceite o caixa só confere e recebe. Produto, preço, desconto, frete, entrega e cliente são de quem vendeu. */
function soReceber(c: Contexto, ped: Linha, d: DadosVenda): DadosVenda {
  if (semAceite(c, ped)) return d;
  if (ped.status === 'recusada') throw new Erro(`A edição da venda ${ped.id} está liberada para quem vendeu. Espere ela voltar para o caixa.`, 409, 'LIBERADA');
  if ((d.cliente_id ?? null) !== ped.cliente_id || (d.desconto ?? 0) !== ped.desconto || (d.frete ?? 0) !== ped.frete || !orcamentoAprovado(c, d)) throw new Erro('No aceite, o caixa não muda produtos, desconto nem cliente. Libere a edição para quem vendeu ajustar e enviar de novo.', 409, 'SO_VENDEDOR');
  return { ...d, entrega: ped.entrega_status ? { data: ped.entrega_data, endereco: ped.entrega_endereco } : null };
}
/** Confere tudo o que a venda exige, mas não mexe em estoque, caixa, contas nem relatórios. */
export function enviarAoCaixa(c: Contexto, d: DadosVenda): number {
  c.exigir('vendas.criar');
  d = semAntigas(d);
  const repetida = d.chave && c.bd.um('SELECT id FROM vendas WHERE chave = ?', d.chave);
  if (repetida) return repetida.id;
  return c.bd.transacao(() => {
    const ped = d.pedido_id ? pedidoVivo(c, d.pedido_id) : null;
    if (ped?.status === 'aguardando') throw new Erro('Esta venda está com o caixa. Peça para liberar a edição antes de mudar.', 409, 'COM_O_CAIXA');
    const m = montar(c, d);
    const doc = validar(c, d, m);
    const soma = (d.pagamentos ?? []).reduce((s, p) => s + p.valor, 0);
    if (d.pagamentos?.length && soma !== m.total) throw new Erro('O valor da forma de pagamento não bate com o total.');
    exigirPagador(c, d);
    estoque.respeitarReserva(c, m.itens.map((i) => ({ produto_id: i.p.id, quantidade: i.quantidade })), d.pedido_id ?? null);
    // Faz a saída do estoque e desfaz: assim o vendedor já sabe na hora se falta produto.
    const DESFAZ = Symbol();
    try {
      c.bd.transacao(() => { for (const i of m.itens) estoque.sair(c, i.p.id, 'venda', i.quantidade); throw DESFAZ; });
    } catch (e) { if (e !== DESFAZ) throw e; }
    if (!ped && d.orcamento_id && c.bd.um('SELECT status FROM vendas WHERE id = ?', d.orcamento_id)?.status !== 'orcamento') throw new Erro('Este orçamento já virou venda ou foi cancelado.');
    // Quem volta depois de editar entra no fim da fila.
    const enviada_em = agora();
    const cab = { ...cabecalho(c, d, m), chave: d.chave, enviada_em, status: 'aguardando', doc_nota: doc || null, pedido: JSON.stringify({ pagamentos: d.pagamentos ?? [], receitas: d.receitas ?? [], receita_do_item: d.itens.map((i) => i.receita ?? null) }) };
    let id: number;
    if (ped) {
      id = ped.id;
      c.bd.atualizar('vendas', id, { ...cab, usuario_id: ped.usuario_id, cancelada_em: null, cancelada_por: null, cancelamento: null, pediu_edicao: null });
      c.bd.exec('DELETE FROM venda_itens WHERE venda_id = ?', id);
    } else {
      id = c.bd.inserir('vendas', { ...cab, criado_em: agora(), orcamento_id: d.orcamento_id });
      if (d.orcamento_id) c.bd.atualizar('vendas', d.orcamento_id, { status: 'convertido' });
    }
    for (const i of m.itens) gravarItem(c, id, i, null);
    if (c.autorizador) c.auditar('venda.autorizada', 'venda', id, { total: m.total, desconto: m.desconto });
    return id;
  });
}
/** Quem vendeu pede; o caixa vê o aviso na fila e no chat. */
export function pedirEdicao(c: Contexto, id: number) {
  c.exigir('vendas.criar');
  const v = pedidoVivo(c, id);
  if (v.status === 'recusada') throw new Erro('A edição já está liberada. Abra a venda e ajuste.');
  if (v.vendedor_id !== c.usuario.id && v.usuario_id !== c.usuario.id) throw new Erro('Só quem fez a venda pede para editar.', 403);
  if (v.pediu_edicao) throw new Erro('O pedido já foi feito. Espere o caixa liberar.');
  c.bd.transacao(() => {
    c.bd.atualizar('vendas', id, { pediu_edicao: agora() });
    escrever(c, { texto: `Preciso ajustar a venda ${id}. Pode liberar a edição?`, venda_id: id });
    c.auditar('venda.pediu_edicao', 'venda', id);
  });
}
/** Libera a edição: a venda volta para quem vendeu acrescentar ou retirar produtos e mandar de novo. */
export function recusar(c: Contexto, id: number, motivo: string) {
  c.exigir('vendas.aceitar');
  c.bd.transacao(() => {
    const v = pedidoVivo(c, id);
    if (v.status !== 'aguardando') throw new Erro('A edição desta venda já está liberada.');
    c.bd.atualizar('vendas', id, { status: 'recusada', cancelada_em: agora(), cancelada_por: c.usuario.id, cancelamento: motivo, pediu_edicao: null });
    avisarVendedor(c, v.vendedor_id, `Edição da venda ${id} liberada: ${motivo}`, id);
    c.auditar('venda.recusada', 'venda', id, { total: v.total, motivo });
  });
}
const auditarVendedor = (c: Contexto, venda: number, de: number, para: number) => {
  const nome = (id: number) => c.bd.valor<string>('SELECT nome FROM usuarios WHERE id = ?', id);
  c.auditar('venda.vendedor', 'venda', venda, { de: nome(de), para: nome(para) });
};
/** A comissão e a meta passam a contar para o novo vendedor, com o percentual dele. */
export function trocarVendedor(c: Contexto, id: number, vendedor_id: number) {
  c.exigir('vendas.aceitar');
  c.bd.transacao(() => {
    const v = c.bd.um('SELECT * FROM vendas WHERE id = ?', id);
    if (!v) throw naoAchou('Venda');
    exigirVer(c, v);
    if (v.status !== 'concluida') throw new Erro('Só dá para trocar o vendedor de uma venda concluída.');
    // A comissão do mês fechado pode já ter sido paga.
    if (v.concluida_em.slice(0, 7) < hoje().slice(0, 7)) c.exigir('vendas.ver_todas', 'Esta venda é de um mês que já fechou. Trocar o vendedor precisa de autorização.');
    const u = c.bd.um('SELECT id, comissao FROM usuarios WHERE id = ? AND ativo = 1', vendedor_id);
    if (!u) throw naoAchou('Vendedor');
    if (u.id === v.vendedor_id) return;
    c.bd.atualizar('vendas', id, { vendedor_id: u.id, comissao_pct: u.comissao });
    auditarVendedor(c, id, v.vendedor_id, u.id);
  });
}

export function finalizar(c: Contexto, d: DadosVenda) {
  c.exigir('vendas.criar');
  d = semAntigas(d);
  // Mesmo pedido enviado duas vezes (duplo clique, rede lenta) não vira duas vendas.
  const repetida = d.chave && c.bd.um('SELECT id FROM vendas WHERE chave = ?', d.chave);
  if (repetida) return repetida.id as number;
  // Sem nenhum caixa aberto na loja, a venda vale agora e o dinheiro entra no próximo caixa que abrir.
  // Venda da fila só é recebida com o caixa aberto.
  const cx = d.pedido_id && lerConfig(c.bd).vendas.aceite_caixa ? exigirCaixa(c) : caixaOuProximo(c);

  return c.bd.transacao(() => {
    const ped = d.pedido_id ? pedidoVivo(c, d.pedido_id) : null;
    if (ped) d = soReceber(c, ped, d);
    const m = montar(c, d);
    const doc = validar(c, d, m);
    if (ped && !semAceite(c, ped) && m.total !== ped.total) throw new Erro('O total mudou desde o envio. Libere a edição para quem vendeu conferir.', 409, 'SO_VENDEDOR');

    /* Pagamentos */
    const pags = (d.pagamentos ?? []).filter((p) => p.valor > 0);
    if (pags.some((p) => !(p.forma in FORMAS))) throw new Erro('Forma de pagamento inválida.');
    const pago = pags.reduce((s, p) => s + p.valor, 0);
    const dinheiro = pags.filter((p) => p.forma === 'dinheiro').reduce((s, p) => s + p.valor, 0);
    if (pago < m.total) throw new Erro(`Falta receber ${reais(m.total - pago)}.`);
    const troco = pago - m.total;
    if (troco > dinheiro) throw new Erro('O troco só pode sair de pagamento em dinheiro.');
    const prazo = pags.filter((p) => ehPrazo(p.forma)).reduce((s, p) => s + p.valor, 0);
    const vale = pags.filter((p) => p.forma === 'vale').reduce((s, p) => s + p.valor, 0);
    exigirPagador(c, d);
    if (prazo) {
      c.exigir('vendas.prazo');
      verificarCredito(c, d.cliente_id!, prazo);
    }
    if (vale && situacao(c.bd, d.cliente_id!).credito < vale) throw new Erro('O cliente não tem crédito suficiente.');

    conferirPix(c, pags);
    estoque.respeitarReserva(c, m.itens.map((i) => ({ produto_id: i.p.id, quantidade: i.quantidade })), d.pedido_id ?? null);

    /* Venda, receitas, itens e estoque */
    if (ped) d = { ...d, orcamento_id: null };
    if (d.orcamento_id && c.bd.um('SELECT status FROM vendas WHERE id = ?', d.orcamento_id)?.status !== 'orcamento') throw new Erro('Este orçamento já virou venda ou foi cancelado.');
    const cab = { ...cabecalho(c, d, m), chave: d.chave, status: 'concluida', caixa_id: cx?.id ?? null, espera_caixa: Number(!cx), doc_nota: doc || null, concluida_em: agora() };
    let venda: number;
    if (ped) {
      // O número é o mesmo que o vendedor viu ao enviar.
      venda = ped.id;
      c.bd.atualizar('vendas', venda, { ...cab, usuario_id: ped.usuario_id, aceita_por: c.usuario.id, pedido: null, cancelada_em: null, cancelada_por: null, cancelamento: null });
      c.bd.exec('DELETE FROM venda_itens WHERE venda_id = ?', venda);
      c.auditar('venda.aceite', 'venda', venda, { total: m.total, ...(m.total !== ped.total ? { enviado: ped.total } : {}) });
      if (cab.vendedor_id !== ped.vendedor_id) auditarVendedor(c, venda, ped.vendedor_id, cab.vendedor_id);
    } else venda = c.bd.inserir('vendas', { ...cab, criado_em: agora(), orcamento_id: d.orcamento_id });
    if (d.orcamento_id) c.bd.atualizar('vendas', d.orcamento_id, { status: 'convertido' });
    const receitas = (d.receitas ?? []).map((r, k) => m.itens.some((i) => i.receita === k && i.p.exige_receita !== 'nao')
      ? c.bd.inserir('receitas', { tipo: r.tipo, numero: r.numero.trim(), emissao: r.emissao, profissional: r.profissional.trim(), registro: r.registro.trim(), uf: r.uf, art: r.art, comprador: r.comprador, comprador_doc: limpaDoc(r.comprador_doc) || null, propriedade: r.propriedade, alvo: r.alvo, area: r.area, obs: r.obs, retida: r.retida ? 1 : 0, venda_id: venda, cliente_id: d.cliente_id, criado_em: agora() })
      : null);
    let custo = 0;
    for (const i of m.itens) {
      const item = gravarItem(c, venda, i, i.receita === null ? null : receitas[i.receita] ?? null);
      for (const l of estoque.sair(c, i.p.id, 'venda', i.quantidade, { tipo: 'venda', id: venda })) c.bd.inserir('venda_item_lotes', { item_id: item, ...l });
      // A abertura automática de saco pode ter mudado o custo do granel: usa o custo já atualizado.
      const custo4 = estoque.produto(c, i.p.id).custo4;
      c.bd.atualizar('venda_itens', item, { custo4 });
      custo += custoTotal(custo4, i.quantidade);
      if (i.p.ciclo_dias && d.cliente_id) {
        c.bd.exec(`DELETE FROM lembretes WHERE cliente_id = ? AND produto_id = ? AND status = 'pendente'`, d.cliente_id, i.p.id);
        c.bd.inserir('lembretes', { cliente_id: d.cliente_id, produto_id: i.p.id, venda_id: venda, data: somaDias(hoje(), i.p.ciclo_dias), texto: i.p.ciclo_texto || `Hora de repor ${i.p.nome}`, criado_em: agora() });
      }
    }
    c.bd.atualizar('vendas', venda, { custo });

    /* Dinheiro */
    let trocoResta = troco;
    for (const p of pags) {
      const t = p.forma === 'dinheiro' ? Math.min(trocoResta, p.valor) : 0;
      trocoResta -= t;
      c.bd.inserir('venda_pagamentos', { venda_id: venda, forma: p.forma, valor: p.valor - t, troco: t, parcelas: Math.max(1, p.parcelas ?? 1), detalhe: p.detalhe });
      if (cx) lancar(c, cx.id, 'venda', p.forma, p.valor - t, { tipo: 'venda', id: venda });
      if (ehPrazo(p.forma)) criarParcelas(c, d.cliente_id!, venda, p);
      if (p.forma === 'pix') usarPix(c, p, { venda_id: venda });
    }
    if (prazo) boletosDaVenda(c, venda);
    if (vale) c.bd.exec('UPDATE clientes SET credito = credito - ? WHERE id = ?', vale, d.cliente_id);
    if (c.autorizador) c.auditar('venda.autorizada', 'venda', venda, { total: m.total, desconto: m.desconto });
    return venda;
  });
}

function criarParcelas(c: Contexto, cliente_id: number, venda_id: number, p: Pagamento) {
  const cli = c.bd.um('SELECT nome, prazo_dias FROM clientes WHERE id = ?', cliente_id)!;
  const venc = p.vencimentos?.length ? p.vencimentos : [{ data: somaDias(hoje(), cli.prazo_dias), valor: p.valor }];
  if (venc.reduce((s, v) => s + v.valor, 0) !== p.valor || venc.some((v) => v.valor <= 0)) throw new Erro('A soma das parcelas não bate com o valor a prazo.');
  if (venc.some((v) => v.data < hoje())) throw new Erro('Há parcela com vencimento no passado.');
  const cat = c.bd.valor(`SELECT id FROM categorias_fin WHERE nome = 'Venda a prazo'`);
  venc.forEach((v, k) => c.bd.inserir('titulos', {
    tipo: 'receber', cliente_id, categoria_id: cat, descricao: `Venda ${venda_id}`, documento: String(venda_id), parcela: `${k + 1}/${venc.length}`,
    emissao: hoje(), vencimento: v.data, valor: v.valor, venda_id, forma: p.forma, criado_em: agora(),
  }));
}

const lotesDoItem = (c: Contexto, item_id: number) => c.bd.todos('SELECT * FROM venda_item_lotes WHERE item_id = ? ORDER BY id DESC', item_id);

/** A nota autorizada precisa ser cancelada antes (rota cuida disso). Aqui desfaz estoque, contas e dinheiro. */
const DESFAZER = Symbol();
/** Faz tudo e desfaz: descobre o que impediria, antes de mexer na nota, que não tem volta. */
export function ensaiar(c: Contexto, fn: () => unknown) {
  try { c.bd.transacao(() => { fn(); throw DESFAZER; }); } catch (e) { if (e !== DESFAZER) throw e; }
}
/** `comNota`: a SEFAZ não aceitou cancelar a nota, e a pessoa decidiu desfazer a venda mesmo assim. */
export function cancelar(c: Contexto, id: number, motivo: string, comNota = false) {
  const v = c.bd.um('SELECT * FROM vendas WHERE id = ?', id);
  if (!v) throw naoAchou('Venda');
  const esperando = v.status === 'aguardando' || v.status === 'recusada';
  // Desistir da própria venda antes de o caixa aceitar não precisa de permissão.
  if (!(esperando && c.usuario.id === v.vendedor_id)) c.exigir('vendas.cancelar');
  exigirVer(c, v);
  if (motivo.trim().length < 5) throw new Erro('Explique o motivo do cancelamento.');
  c.bd.transacao(() => {
    if (esperando) {
      c.bd.atualizar('vendas', id, { status: 'cancelada', cancelada_em: agora(), cancelada_por: c.usuario.id, cancelamento: motivo });
      if (v.orcamento_id) c.bd.exec(`UPDATE vendas SET status = 'orcamento' WHERE id = ? AND status = 'convertido'`, v.orcamento_id);
      return;
    }
    if (v.status === 'orcamento') {
      c.bd.atualizar('vendas', id, { status: 'cancelada', cancelada_em: agora(), cancelada_por: c.usuario.id, cancelamento: motivo });
      return;
    }
    if (v.status !== 'concluida') throw new Erro('Esta venda não pode ser cancelada.');
    if (v.devolvido > 0) throw new Erro('Esta venda já teve devolução. Devolva os itens restantes em vez de cancelar.');
    if (comNota) c.bd.exec(`UPDATE notas SET pendencia = 'cancelada' WHERE venda_id = ? AND finalidade = 'venda' AND status = 'autorizada'`, id);
    if (c.bd.um(`SELECT 1 FROM notas WHERE venda_id = ? AND finalidade = 'venda' AND status IN ('processando'${comNota ? '' : `,'autorizada'`})`, id)) throw new Erro('Cancele a nota fiscal antes de cancelar a venda.', 409, 'NOTA');
    if (c.bd.valor(`SELECT COUNT(*) FROM titulos WHERE venda_id = ? AND pago > 0`, id)) throw new Erro('Já houve pagamento de parcela desta venda. Faça uma devolução em vez de cancelar.');
    for (const i of c.bd.todos('SELECT * FROM venda_itens WHERE venda_id = ?', id)) {
      estoque.devolver(c, i.produto_id, 'cancelamento', i.quantidade, lotesDoItem(c, i.id) as any, { tipo: 'venda', id });
    }
    c.bd.exec(`UPDATE titulos SET status = 'cancelado' WHERE venda_id = ?`, id);
    c.bd.exec(`UPDATE lembretes SET status = 'cancelado' WHERE venda_id = ? AND status = 'pendente'`, id);
    c.bd.exec(`UPDATE notas SET status = 'descartada' WHERE venda_id = ? AND status IN ('pendente','rejeitada')`, id);
    const pags = c.bd.todos('SELECT * FROM venda_pagamentos WHERE venda_id = ?', id);
    // Venda que ainda espera um caixa não entrou em nenhum: não há o que tirar.
    const origem = v.caixa_id ? c.bd.um('SELECT * FROM caixas WHERE id = ?', v.caixa_id)! : null;
    const destino = !origem ? null : origem.fechado_em ? exigirCaixa(c).id : origem.id;
    for (const p of pags) {
      if (p.forma === 'vale') c.bd.exec('UPDATE clientes SET credito = credito + ? WHERE id = ?', p.valor, v.cliente_id);
      if (!destino) continue;
      if (p.forma === 'dinheiro') exigirDinheiro(c, destino, p.valor);
      lancar(c, destino, 'cancelamento', p.forma, -p.valor, { tipo: 'venda', id });
    }
    c.bd.atualizar('vendas', id, { status: 'cancelada', cancelada_em: agora(), cancelada_por: c.usuario.id, cancelamento: motivo, entrega_status: null });
    c.auditar('venda.cancelamento', 'venda', id, { total: v.total, motivo, ...(comNota ? { nota: 'continua autorizada' } : {}) });
  });
}

export type TrocaPagamento = { venda_id: number; cliente_id?: number | null; pagamentos: Pagamento[]; motivo: string };
/**
 * Corrige a forma de recebimento de uma venda já aceita. O valor da venda não muda.
 * Caixa aberto: a gaveta acompanha. Caixa já fechado: a contagem daquele dia fica como foi conferida, e só quem confere caixas pode trocar.
 */
export function trocarPagamento(c: Contexto, d: TrocaPagamento) {
  c.exigir('vendas.cancelar', 'Trocar a forma de recebimento de uma venda aceita precisa de autorização.');
  if (d.motivo.trim().length < 5) throw new Erro('Explique o motivo da troca.');
  c.bd.transacao(() => {
    const v = c.bd.um('SELECT * FROM vendas WHERE id = ?', d.venda_id);
    if (!v) throw naoAchou('Venda');
    exigirVer(c, v);
    if (v.status !== 'concluida') throw new Erro('Só dá para trocar o pagamento de uma venda concluída.');
    if (v.devolvido > 0) throw new Erro('Esta venda já teve devolução. A forma de recebimento não pode mais mudar.');
    if (c.bd.valor('SELECT COUNT(*) FROM titulos WHERE venda_id = ? AND pago > 0', v.id)) throw new Erro('O cliente já pagou parte desta venda. Estorne o recebimento antes de trocar.');
    const cx = v.caixa_id ? c.bd.um('SELECT * FROM caixas WHERE id = ?', v.caixa_id)! : null;
    if (cx?.fechado_em) c.exigir('caixa.ver_todos', 'O caixa desta venda já foi fechado. Trocar o pagamento agora precisa de autorização de quem confere os caixas.');

    const pags = semAntigas({ itens: [], pagamentos: d.pagamentos } as DadosVenda).pagamentos!.filter((p) => p.valor > 0);
    if (pags.some((p) => !(p.forma in FORMAS))) throw new Erro('Forma de pagamento inválida.');
    if (pags.reduce((s, p) => s + p.valor, 0) !== v.total) throw new Erro(`A soma precisa dar ${reais(v.total)}, o valor da venda.`);
    const antes = c.bd.todos('SELECT * FROM venda_pagamentos WHERE venda_id = ? ORDER BY id', v.id);
    const por = (l: { forma: string; valor: number }[], f: string) => l.filter((p) => p.forma === f).reduce((s, p) => s + p.valor, 0);
    const formas = [...new Set([...antes, ...pags].map((p) => p.forma as string))];
    const cliente_id = v.cliente_id ?? d.cliente_id ?? null;
    if (cliente_id !== v.cliente_id) c.bd.atualizar('vendas', v.id, { cliente_id });
    exigirPagador(c, { itens: [], cliente_id, pagamentos: pags } as DadosVenda);
    // O que o banco confirmou como Pix entrou como Pix: isso não se troca.
    const confirmado = c.bd.valor(`SELECT COALESCE(SUM(valor_pago), 0) FROM pix_cobrancas WHERE venda_id = ? AND status = 'usado'`, v.id) as number;
    if (por(pags, 'pix') < confirmado) throw new Erro(`O banco confirmou ${reais(confirmado)} em Pix nesta venda. Esse valor precisa continuar como Pix.`);
    const pixNovo = por(pags, 'pix') - Math.max(confirmado, por(antes as any, 'pix'));
    if (pixNovo > 0) conferirPix(c, [{ forma: 'pix', valor: pixNovo }]);

    // Desfaz o que era a prazo e o crédito usado, para o limite ser conferido sem contar a mesma compra duas vezes.
    c.bd.exec(`UPDATE titulos SET status = 'cancelado' WHERE venda_id = ? AND status = 'aberto'`, v.id);
    const vale = por(pags, 'vale') - por(antes as any, 'vale');
    if (vale > 0 && situacao(c.bd, cliente_id!).credito < vale) throw new Erro('O cliente não tem crédito suficiente.');
    if (vale) c.bd.exec('UPDATE clientes SET credito = credito - ? WHERE id = ?', vale, cliente_id);
    const prazo = pags.filter((p) => ehPrazo(p.forma)).reduce((s, p) => s + p.valor, 0);
    if (prazo) { c.exigir('vendas.prazo'); verificarCredito(c, cliente_id!, prazo); }

    if (cx && !cx.fechado_em) for (const f of formas) {
      const dif = por(pags, f) - por(antes as any, f);
      if (f === 'dinheiro' && dif < 0) exigirDinheiro(c, cx.id, -dif);
      lancar(c, cx.id, 'troca', f, dif, { tipo: 'venda', id: v.id, obs: d.motivo.trim() });
    }
    c.bd.destravar(() => c.bd.exec('DELETE FROM venda_pagamentos WHERE venda_id = ?', v.id));
    for (const p of pags) {
      c.bd.inserir('venda_pagamentos', { venda_id: v.id, forma: p.forma, valor: p.valor, troco: 0, parcelas: Math.max(1, p.parcelas ?? 1), detalhe: p.detalhe });
      if (ehPrazo(p.forma)) criarParcelas(c, cliente_id!, v.id, p);
    }
    if (prazo) boletosDaVenda(c, v.id);
    // Para o acerto com os funcionários: a parte à vista passa a contar, ou deixa de contar, no dia da troca.
    const aVista = (l: { forma: string; valor: number }[]) => l.reduce((s, p) => s + (ehPrazo(p.forma) ? 0 : p.valor), 0), diferenca = aVista(pags) - aVista(antes as any);
    if (diferenca) c.bd.inserir('venda_trocas', { venda_id: v.id, quando: agora(), diferenca });
    const texto = (l: { forma: string; valor: number }[]) => l.map((p) => `${nomeForma(p.forma)} ${reais(p.valor)}`).join(' e ');
    const de = texto(antes as any), para = texto(pags);
    c.bd.inserir('trilha', { quando: agora(), area: 'caixa', acao: 'venda.pagamento', caixa_id: cx?.id ?? null, ref_tipo: 'venda', ref_id: v.id, texto: `De ${de} para ${para}. ${d.motivo.trim()}`, usuario_id: c.usuario.id, autorizador_id: c.autorizador?.id });
    c.auditar('venda.pagamento', 'venda', v.id, { de, para, motivo: d.motivo.trim() });
  });
}

export type Devolucao = { venda_id: number; itens: { item_id: number; quantidade: number; volta_estoque: boolean }[]; destino: 'dinheiro' | 'credito' | 'abater'; motivo: string };

export function devolverVenda(c: Contexto, d: Devolucao) {
  c.exigir('vendas.devolver');
  return c.bd.transacao(() => {
    const v = c.bd.um('SELECT * FROM vendas WHERE id = ?', d.venda_id);
    if (!v) throw naoAchou('Venda');
    if (v.status !== 'concluida') throw new Erro('Só é possível devolver itens de uma venda concluída.');
    let total = 0;
    let custo = 0;
    const itens: Linha[] = [];
    for (const x of d.itens.filter((i) => i.quantidade > 0)) {
      const i = c.bd.um('SELECT * FROM venda_itens WHERE id = ? AND venda_id = ?', x.item_id, v.id);
      if (!i) throw naoAchou('Item');
      if (!c.bd.valor('SELECT fracionado FROM produtos WHERE id = ?', i.produto_id) && x.quantidade % 1000 !== 0) throw new Erro(`"${i.nome}" não pode ser devolvido fracionado.`);
      if (x.quantidade > i.quantidade - i.devolvido) throw new Erro(`Quantidade maior que a vendida em "${i.nome}".`);
      // Diferença entre acumulados: devolver em partes soma exatamente o total pago.
      const antes = Math.round((i.total * i.devolvido) / i.quantidade);
      const valor = Math.round((i.total * (i.devolvido + x.quantidade)) / i.quantidade) - antes;
      total += valor;
      if (x.volta_estoque) {
        const partes: { lote_id: number; quantidade: number }[] = [];
        let falta = x.quantidade;
        for (const l of lotesDoItem(c, i.id)) {
          const q = Math.min(falta, l.quantidade - l.devolvido);
          if (q <= 0) continue;
          c.bd.exec('UPDATE venda_item_lotes SET devolvido = devolvido + ? WHERE id = ?', q, l.id);
          partes.push({ lote_id: l.lote_id, quantidade: q });
          falta -= q;
        }
        estoque.devolver(c, i.produto_id, 'devolucao', x.quantidade, partes, { tipo: 'venda', id: v.id, obs: d.motivo });
        custo += custoTotal(i.custo4, x.quantidade);
      }
      c.bd.atualizar('venda_itens', i.id, { devolvido: i.devolvido + x.quantidade });
      itens.push({ item_id: i.id, produto_id: i.produto_id, nome: i.nome, unidade: i.unidade, emb_nome: i.emb_nome, emb_unidade: i.emb_unidade, emb_fator: i.emb_fator, quantidade: x.quantidade, valor, volta_estoque: x.volta_estoque });
    }
    if (!itens.length) throw new Erro('Escolha o que está sendo devolvido.');
    let resto = total;
    if (d.destino === 'abater') {
      if (!v.cliente_id) throw new Erro('A venda não tem cliente identificado.');
      // Abate primeiro as parcelas desta venda; se sobrar, vira crédito.
      for (const t of c.bd.todos(`SELECT * FROM titulos WHERE venda_id = ? AND status = 'aberto' ORDER BY vencimento DESC`, v.id)) {
        const q = Math.min(resto, t.valor - t.pago);
        if (q > 0) baixar(c, t.id, { principal: 0, desconto: q, forma: 'devolucao' });
        resto -= q;
      }
    }
    if (d.destino === 'dinheiro') {
      if (c.bd.valor(`SELECT COUNT(*) FROM titulos WHERE venda_id = ? AND status = 'aberto'`, v.id)) throw new Erro('Esta venda tem conta em aberto. Abata da conta em vez de devolver dinheiro.');
      const cx = exigirCaixa(c);
      exigirDinheiro(c, cx.id, total);
      lancar(c, cx.id, 'devolucao', 'dinheiro', -total, { tipo: 'venda', id: v.id, obs: d.motivo });
    } else if (resto > 0) {
      if (!v.cliente_id) throw new Erro('Para gerar crédito, a venda precisa ter cliente identificado.');
      c.bd.exec('UPDATE clientes SET credito = credito + ? WHERE id = ?', resto, v.cliente_id);
    }
    c.bd.exec('UPDATE vendas SET devolvido = devolvido + ?, custo = custo - ? WHERE id = ?', total, custo, v.id);
    const id = c.bd.inserir('devolucoes', { venda_id: v.id, quando: agora(), total, destino: d.destino, motivo: d.motivo, usuario_id: c.usuario.id, itens: JSON.stringify(itens) });
    c.auditar('venda.devolucao', 'venda', v.id, { total, destino: d.destino, motivo: d.motivo });
    return { id, total, credito: d.destino === 'dinheiro' ? 0 : resto };
  });
}

/** A própria venda, a de todos com permissão, a que vai entregar e o orçamento que vai receber no caixa. */
export function exigirVer(c: Contexto, v: Linha): 'tudo' | 'entrega' {
  if (v.vendedor_id === c.usuario.id || v.usuario_id === c.usuario.id || c.pode('vendas.ver_todas')) return 'tudo';
  if (v.status === 'orcamento' && c.pode('caixa.operar')) return 'tudo';
  // O caixa vê as que esperam por ele e as que passaram pela gaveta dele.
  if (c.pode('vendas.aceitar') && (v.status === 'aguardando' || v.status === 'recusada' || (v.caixa_id && c.bd.valor('SELECT usuario_id FROM caixas WHERE id = ?', v.caixa_id) === c.usuario.id))) return 'tudo';
  // Quem entrega vê os produtos e o endereço, não o dinheiro.
  if (v.entrega_status && c.pode('entregas.gerir')) return 'entrega';
  c.exigir('vendas.ver_todas');
  return 'tudo';
}
export function detalhe(c: Contexto, id: number) {
  const v = c.bd.um(`SELECT v.*, c.nome AS cliente, c.doc AS cliente_doc, c.telefone AS cliente_fone, u.nome AS vendedor, o.nome AS operador, a.nome AS aceitou, k.nome AS cancelou
    FROM vendas v LEFT JOIN clientes c ON c.id = v.cliente_id JOIN usuarios u ON u.id = v.vendedor_id JOIN usuarios o ON o.id = v.usuario_id LEFT JOIN usuarios a ON a.id = v.aceita_por LEFT JOIN usuarios k ON k.id = v.cancelada_por WHERE v.id = ?`, id);
  if (!v) throw naoAchou('Venda');
  const ve = exigirVer(c, v);
  v.pedido = v.pedido && ve === 'tudo' ? JSON.parse(v.pedido) : null;
  if (!c.pode('produtos.ver_custo')) delete v.custo;
  if (!c.pode('relatorios.ver')) delete v.comissao_pct;
  const itens = c.bd.todos(`SELECT i.*, p.codigo, p.exige_receita, p.fracionado, (SELECT GROUP_CONCAT(l.lote || COALESCE(' (val. ' || strftime('%m/%Y', l.validade) || ')', ''), ', ') FROM venda_item_lotes x JOIN lotes l ON l.id = x.lote_id WHERE x.item_id = i.id) AS lotes
    FROM venda_itens i JOIN produtos p ON p.id = i.produto_id WHERE i.venda_id = ? ORDER BY i.id`, id);
  if (!c.pode('produtos.ver_custo')) for (const i of itens) delete i.custo4;
  if (ve === 'entrega') {
    for (const k of ['subtotal', 'desconto', 'total', 'devolvido', 'comissao_pct']) delete v[k];
    return { ...v, itens: itens.map(({ preco: _p, preco_tabela: _t, bruto: _b, desconto: _d, total: _x, ...i }) => i), pagamentos: [], titulos: [], receitas: [], devolucoes: [], notas: [], so_entrega: true };
  }
  return {
    ...v, itens, cliente_cadastro: v.cliente_id ? c.bd.um('SELECT ie, propriedade, cep, logradouro, numero, complemento, bairro, municipio, uf FROM clientes WHERE id = ?', v.cliente_id) : null, pagamentos: c.bd.todos('SELECT * FROM venda_pagamentos WHERE venda_id = ?', id), titulos: c.bd.todos('SELECT * FROM titulos WHERE venda_id = ? ORDER BY vencimento', id),
    receitas: c.bd.todos('SELECT * FROM receitas WHERE venda_id = ?', id), devolucoes: c.bd.todos('SELECT * FROM devolucoes WHERE venda_id = ?', id),
    notas: c.bd.todos(`SELECT pendencia, tributos, id, modelo, finalidade, status, numero, serie, chave, protocolo, mensagem, url_danfe, url_qrcode, url_consulta, provedor, ambiente, autorizada_em FROM notas WHERE venda_id = ? ORDER BY id DESC`, id),
  };
}
