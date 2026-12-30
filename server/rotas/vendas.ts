import QRCode from 'qrcode';
import { z } from 'zod';
import { pixCopiaECola } from '../../shared/pix.ts';
import { FORMAS } from '../../shared/regras.ts';
import type { Rotas } from '../app.ts';
import { filtroBusca } from '../banco.ts';
import { lerConfig } from '../config.ts';
import { agora, Contexto, Erro, hoje, naoAchou } from '../nucleo.ts';
import * as caixa from '../servicos/caixa.ts';
import { pedirCopia } from '../servicos/copia.ts';
import * as chat from '../servicos/chat.ts';
import * as fechamento from '../servicos/fechamento.ts';
import * as fiado from '../servicos/fiado.ts';
import * as vendas from '../servicos/vendas.ts';
import { curto, data, int, opc, periodo, pos, texto } from './comum.ts';

const forma = z.enum(Object.keys(FORMAS) as [keyof typeof FORMAS, ...(keyof typeof FORMAS)[]]);
const venda = z.object({
  chave: z.string().max(64).optional(), cliente_id: int.nullish(), vendedor_id: int.nullish(), orcamento_id: int.nullish(), pedido_id: int.nullish(), desconto: pos.optional(), frete: pos.optional(), obs: texto.optional(), retirado_por: curto.optional(), doc_nota: curto.optional(),
  itens: z.array(z.object({ produto_id: int, embalagem_id: int.nullish(), quantidade: int.min(1), preco: pos.nullish(), receita: pos.nullish() })).min(1, 'adicione um produto').max(500),
  receitas: z.array(z.object({ tipo: curto, numero: curto, emissao: data, profissional: curto, registro: curto, uf: curto.optional(), art: curto.optional(), comprador: curto.optional(), comprador_doc: curto.optional(), propriedade: curto.optional(), alvo: curto.optional(), area: curto.optional(), obs: curto.optional(), retida: z.boolean().optional() })).max(50).optional(),
  pagamentos: z.array(z.object({ forma, valor: int.min(1), parcelas: int.min(1).max(48).optional(), detalhe: curto.optional(), pix_id: int.nullish(), vencimentos: z.array(z.object({ data, valor: int.min(1) })).max(48).optional() })).max(10).optional(),
  entrega: z.object({ data: data.optional(), endereco: curto.min(3, 'informe o endereço da entrega') }).nullish(),
});

export function rotasVendas({ bd, rota, fiscal, boletos }: Rotas) {
  rota('POST', '/vendas', 'vendas.criar', async ({ c, corpo }) => {
    const { emitir, ...d } = corpo;
    if (vendas.precisaAceite(c, d.pedido_id)) return { id: vendas.enviarAoCaixa(c, d), aguardando: true };
    const id = vendas.finalizar(c, d);
    // O boleto já está gravado com a venda; o registro no banco não segura o caixa. Se falhar, a rotina tenta de novo.
    void boletos.registrarVenda(id).catch((e) => console.error('Boleto da venda', id, e));
    let nota = null;
    let aviso: string | null = null;
    if (emitir) {
      // A venda já está gravada: problema na nota nunca desfaz a venda.
      try {
        nota = await fiscal.enviar(fiscal.criar(c.pode('fiscal.emitir') ? c : new Contexto(bd, c.logado, c.autorizador), id, emitir === 'auto' ? fiscal.modeloDa(id) : emitir));
      } catch (e) {
        if (!(e instanceof Erro)) throw e;
        aviso = e.message;
      }
    }
    return { id, nota: nota && { id: nota.id, status: nota.status, mensagem: nota.mensagem }, aviso };
  }, venda.extend({ emitir: z.enum(['auto', '65', '55']).nullish() }));

  rota('GET', '/vendas', 'vendas.criar', ({ c, q }) => {
    const { de, ate } = periodo(q);
    const onde = ['v.concluida_em BETWEEN ? AND ?', q.status === 'cancelada' ? `v.status = 'cancelada'` : `v.status IN ('concluida','cancelada')`];
    const args: (string | number)[] = [de, `${ate} 23:59:59`];
    if (!c.pode('vendas.ver_todas')) { onde.push(`(v.vendedor_id = ? OR v.usuario_id = ?${c.pode('vendas.aceitar') ? ' OR v.caixa_id IN (SELECT id FROM caixas WHERE usuario_id = ?)' : ''})`); args.push(c.usuario.id, c.usuario.id, ...(c.pode('vendas.aceitar') ? [c.usuario.id] : [])); }
    if (/^\d+$/.test(q.q ?? '')) { onde.push('v.id = ?'); args.push(Number(q.q)); onde.splice(0, 1); args.splice(0, 2); }
    else if (q.q) { const f = filtroBusca('c.busca', q.q); onde.push(f.sql); args.push(...f.args); }
    return bd.todos(`SELECT v.id, v.status, v.concluida_em, v.total, v.devolvido, v.desconto, v.entrega_status, c.nome AS cliente, u.nome AS vendedor,
      (SELECT GROUP_CONCAT(DISTINCT p.forma) FROM venda_pagamentos p WHERE p.venda_id = v.id) AS formas, (SELECT n.status || ':' || n.modelo FROM notas n WHERE n.venda_id = v.id AND n.finalidade='venda' AND n.status <> 'descartada' ORDER BY n.id DESC LIMIT 1) AS nota
      FROM vendas v LEFT JOIN clientes c ON c.id = v.cliente_id JOIN usuarios u ON u.id = v.vendedor_id WHERE ${onde.join(' AND ')} ORDER BY v.id DESC LIMIT 500`, ...args);
  });
  rota('GET', '/vendas/:id', null, ({ c, id }) => {
    if (!c.pode('entregas.gerir')) c.exigir('vendas.criar');
    return vendas.detalhe(c, id);
  });
  /** Vendas que esperam o caixa. Quem só vende acompanha as próprias, inclusive as que voltaram. */
  /** `meus`: o que a própria pessoa enviou. Sem ele, quem recebe vê a fila inteira. */
  rota('GET', '/aceites', 'vendas.criar', ({ c, q }) => {
    const caixa = c.pode('vendas.aceitar'), todas = caixa && q.meus !== '1';
    const onde = todas ? `v.status = 'aguardando'` : `v.status IN (${caixa ? '' : `'aguardando',`}'recusada') AND ${c.usuario.id} IN (v.vendedor_id, v.usuario_id)`;
    return bd.todos(`SELECT v.id, v.status, v.criado_em, v.enviada_em, v.total, v.desconto, v.cancelamento, v.pedido, v.vendedor_id, v.pediu_edicao, c.nome AS cliente, u.nome AS vendedor, k.nome AS recusou
      FROM vendas v LEFT JOIN clientes c ON c.id = v.cliente_id JOIN usuarios u ON u.id = v.vendedor_id LEFT JOIN usuarios k ON k.id = v.cancelada_por WHERE ${onde} ORDER BY v.status = 'recusada' DESC, v.enviada_em, v.id LIMIT 200`).map(({ pedido, ...v }) => ({ ...v, itens: bd.todos('SELECT id, nome, unidade, quantidade, total, emb_nome, emb_unidade, emb_fator FROM venda_itens WHERE venda_id = ? ORDER BY id', v.id), fala: chat.ehVendedor(c, v.vendedor_id), formas: JSON.parse(pedido ?? '{}').pagamentos?.map((p: any) => p.forma) ?? [] }));
  });
  rota('POST', '/vendas/:id/pedir-edicao', 'vendas.criar', ({ c, id }) => vendas.pedirEdicao(c, id));
  rota('POST', '/vendas/:id/recusar', 'vendas.aceitar', ({ c, id, corpo }) => vendas.recusar(c, id, corpo.motivo), z.object({ motivo: curto.min(5, 'explique o motivo') }));
  rota('POST', '/vendas/:id/vendedor', 'vendas.aceitar', ({ c, id, corpo }) => vendas.trocarVendedor(c, id, corpo.vendedor_id), z.object({ vendedor_id: int }));
  const notaDa = (id: number) => bd.um(`SELECT id, modelo, status FROM notas WHERE venda_id = ? AND finalidade = 'venda' AND status IN ('autorizada','processando') ORDER BY id DESC`, id);
  const notaRecusada = (e: unknown) => e instanceof Erro && ['NOTA_RECUSADA', 'SEM_CONEXAO'].includes(e.codigo ?? '');
  rota('POST', '/vendas/:id/cancelar', null, async ({ c, id, corpo }) => {
    const nota = notaDa(id);
    let comNota = false;
    if (nota?.status === 'autorizada') {
      vendas.ensaiar(c, () => vendas.cancelar(c, id, corpo.motivo, true));
      try {
        await fiscal.cancelar(c, nota.id, corpo.motivo, true);
      } catch (e) {
        if (!corpo.mesmo_assim || !notaRecusada(e)) throw e;
        comNota = true;
      }
    }
    vendas.cancelar(c, id, corpo.motivo, comNota);
    return { nota_pendente: comNota };
  }, z.object({ motivo: curto.min(5, 'explique o motivo'), mesmo_assim: z.boolean().optional() }));
  /** Troca a forma de recebimento. A nota é cancelada e sai outra; se a SEFAZ não aceitar, a troca vale assim mesmo e a nota fica marcada para o contador. */
  rota('POST', '/vendas/:id/pagamento', null, async ({ c, id, corpo }) => {
    const { refazer_nota, ...d } = corpo;
    const nota = notaDa(id);
    if (nota?.status === 'processando') throw new Erro('A SEFAZ ainda está respondendo sobre a nota desta venda. Espere um instante e tente de novo.');
    vendas.ensaiar(c, () => vendas.trocarPagamento(c, { ...d, venda_id: id }));
    let aviso: string | null = null;
    let cancelada = false;
    if (nota && refazer_nota) {
      try {
        await fiscal.cancelar(c, nota.id, d.motivo.trim().length < 15 ? `Forma de pagamento errada: ${d.motivo.trim()}` : d.motivo, true);
        cancelada = true;
      } catch (e) {
        if (!notaRecusada(e)) throw e;
        aviso = (e as Erro).message;
      }
    }
    vendas.trocarPagamento(c, { ...d, venda_id: id });
    void boletos.registrarVenda(id).catch((e) => console.error('Boleto da venda', id, e));
    if (nota && !cancelada) bd.atualizar('notas', nota.id, { pendencia: 'pagamento' });
    if (!cancelada) return { nota: nota ? 'pendente' : null, aviso };
    try {
      const n = await fiscal.enviar(fiscal.criar(c.pode('fiscal.emitir') ? c : new Contexto(bd, c.logado, c.autorizador), id, nota!.modelo as '65' | '55'));
      return { nota: n.status, aviso: n.status === 'autorizada' ? null : n.mensagem };
    } catch (e) {
      if (!(e instanceof Erro)) throw e;
      return { nota: 'sem', aviso: e.message };
    }
  }, z.object({ pagamentos: venda.shape.pagamentos.unwrap().min(1), cliente_id: int.nullish(), motivo: curto.min(5, 'explique o motivo'), refazer_nota: z.boolean().default(true) }));
  rota('POST', '/vendas/:id/devolver', 'vendas.devolver', async ({ c, id, corpo }) => {
    const r = vendas.devolverVenda(c, { ...corpo, venda_id: id });
    if (!corpo.emitir_nota) return r;
    try {
      const n = await fiscal.enviar(fiscal.criar(c, id, '55', r.id));
      return { ...r, nota: { id: n.id, status: n.status, mensagem: n.mensagem } };
    } catch (e) {
      if (!(e instanceof Erro)) throw e;
      return { ...r, aviso: e.message };
    }
  }, z.object({ itens: z.array(z.object({ item_id: int, quantidade: pos, volta_estoque: z.boolean() })).min(1), destino: z.enum(['dinheiro', 'credito', 'abater']), motivo: curto.min(3, 'explique o motivo'), emitir_nota: z.boolean().default(false) }));

  /* Chat entre o caixa e os vendedores */
  rota('GET', '/avisos', null, ({ c }) => chat.avisos(c));
  rota('GET', '/chat', null, ({ c }) => chat.conversas(c));
  rota('GET', '/chat/:id', null, ({ c, id }) => chat.ler(c, id));
  /* Direto de uma pessoa para outra */
  rota('GET', '/chat/pessoa/:id', null, ({ c, id }) => chat.lerPessoa(c, id));
  rota('POST', '/chat/pessoa/:id', null, ({ c, id, corpo }) => chat.escreverPessoa(c, id, corpo.texto), z.object({ texto: z.string().trim().min(1, 'escreva a mensagem').max(1000) }));
  rota('POST', '/chat/pessoa/:id/visto', null, ({ c, id, corpo }) => chat.dispensarPessoa(c, id, corpo.ate), z.object({ ate: int }));
  rota('POST', '/chat', null, ({ c, corpo }) => chat.escrever(c, corpo), z.object({ vendedor_id: int.nullish(), venda_id: int.nullish(), texto: z.string().trim().min(1, 'escreva a mensagem').max(1000) }));
  rota('POST', '/chat/:id/visto', null, ({ c, id, corpo }) => chat.dispensar(c, id, corpo.ate), z.object({ ate: int }));

  /* Orçamentos */
  rota('GET', '/orcamentos', 'vendas.criar', ({ c, q }) => bd.todos(`SELECT v.id, v.criado_em, v.valido_ate, v.total, v.status, c.nome AS cliente, c.telefone, u.nome AS vendedor FROM vendas v LEFT JOIN clientes c ON c.id = v.cliente_id JOIN usuarios u ON u.id = v.vendedor_id WHERE v.status ${q.todos === '1' ? `IN ('orcamento','convertido')` : `= 'orcamento'`} ${c.pode('vendas.ver_todas') || c.pode('caixa.operar') ? '' : `AND v.vendedor_id = ${c.usuario.id}`} ORDER BY v.id DESC LIMIT 300`));
  rota('POST', '/orcamentos', 'vendas.criar', ({ c, corpo }) => ({ id: vendas.salvarOrcamento(c, corpo) }), venda);
  rota('PUT', '/orcamentos/:id', 'vendas.criar', ({ c, corpo, id }) => ({ id: vendas.salvarOrcamento(c, corpo, id) }), venda);

  /* Entregas */
  rota('GET', '/entregas', null, ({ c, q }) => {
    if (!c.pode('entregas.gerir')) c.exigir('vendas.criar');
    return bd.todos(`SELECT v.id, v.total, v.frete, v.vendedor_id, v.entrega_status, v.entrega_data, v.entrega_endereco, v.entregador, v.entregue_em, v.obs, c.nome AS cliente, c.telefone, c.propriedade,
      (SELECT GROUP_CONCAT(printf('%g', i.quantidade*1.0/COALESCE(i.emb_fator, 1000)) || ' ' || COALESCE(i.emb_unidade, i.unidade) || ' ' || i.nome || COALESCE(' (' || i.emb_nome || ')', ''), char(10)) FROM venda_itens i WHERE i.venda_id = v.id) AS itens
      FROM vendas v LEFT JOIN clientes c ON c.id = v.cliente_id WHERE v.status='concluida' ${c.pode('entregas.gerir') ? '' : `AND ${c.usuario.id} IN (v.vendedor_id, v.usuario_id)`} AND ${q.feitas === '1' ? `v.entrega_status = 'entregue'` : `v.entrega_status IN ('pendente','em_rota')`} ORDER BY ${q.feitas === '1' ? 'v.entregue_em DESC' : 'v.entrega_data, v.id'} LIMIT 200`).map((v) => { if (!c.pode('vendas.ver_todas') && v.vendedor_id !== c.usuario.id) delete v.total; return v; });
  });
  rota('PUT', '/entregas/:id', 'entregas.gerir', ({ c, id, corpo }) => {
    if (!bd.um('SELECT 1 FROM vendas WHERE id = ? AND entrega_status IS NOT NULL AND status = \'concluida\'', id)) throw naoAchou('Entrega');
    bd.atualizar('vendas', id, { entrega_status: corpo.status, entregador: corpo.entregador ?? undefined, entrega_data: corpo.data, entregue_em: corpo.status === 'entregue' ? agora() : null });
    c.auditar('entrega.situacao', 'venda', id, corpo);
  }, z.object({ status: z.enum(['pendente', 'em_rota', 'entregue']), entregador: opc.optional(), data: data.optional() }));

  /* Pix copia e cola + QR */
  rota('GET', '/pix', 'vendas.criar', async ({ q }) => {
    const cfg = lerConfig(bd);
    if (!cfg.vendas.pix_chave) throw new Erro('Cadastre a chave Pix da loja em Configurações › Vendas.', 422, 'PIX');
    const codigo = pixCopiaECola({ chave: cfg.vendas.pix_chave, nome: cfg.empresa.nome, cidade: cfg.empresa.municipio, valor: Number(q.valor) || 0, txid: q.txid });
    return { codigo, imagem: await QRCode.toDataURL(codigo, { margin: 1, width: 360 }) };
  });
  rota('GET', '/qrcode', null, async ({ q }) => ({ imagem: await QRCode.toDataURL((q.texto ?? '').slice(0, 1500) || ' ', { margin: 1, width: 300 }) }));

  /* Caixa */
  /** Às cegas: enquanto o caixa está aberto, só quem confere caixas vê quanto deveria haver. O operador conta primeiro e vê o resultado depois. */
  const cego = (c: Contexto, r: any) => (c.pode('caixa.ver_todos') || r.fechado_em ? r : { ...r, esperado: null, diferenca: null, tipos: [], vendas: { n: r.vendas.n, total: null }, movimentos: r.movimentos.filter((m: any) => ['sangria', 'suprimento'].includes(m.tipo)) });
  rota('GET', '/caixa', null, ({ c }) => {
    const cx = caixa.caixaAberto(c);
    // Quem vende com o próprio código usa a gaveta de quem está logado, sem ver os valores dela.
    if (cx && cx.usuario_id !== c.usuario.id && !c.pode('caixa.ver_todos')) return { aberto: { id: cx.id, aberto_em: cx.aberto_em, operador: bd.valor('SELECT nome FROM usuarios WHERE id = ?', cx.usuario_id), de_outro: true } };
    if (cx) return { aberto: cego(c, caixa.resumo(c, cx.id)) };
    // Ninguém com o caixa aberto: dá para vender assim mesmo.
    const outro = !!bd.um('SELECT 1 FROM caixas WHERE fechado_em IS NULL');
    const { vendas: _v, ...espera } = caixa.semCaixa(bd);
    return { aberto: null, vende_sem: !outro, espera: c.pode('caixa.operar') && caixa.recebeSemCaixa(c) && espera.n ? espera : null };
  });
  rota('POST', '/caixa/abrir', 'caixa.operar', ({ c, corpo }) => ({ id: caixa.abrir(c, corpo.valor, corpo.troco) }), z.object({ valor: pos, troco: pos.default(0) }));
  rota('POST', '/caixa/movimento', 'caixa.sangria', ({ c, corpo }) => caixa.movimentar(c, corpo.tipo, corpo.valor, corpo.obs), z.object({ tipo: z.enum(['sangria', 'suprimento']), valor: int.min(1), obs: curto.min(4, 'diga o motivo') }));
  rota('POST', '/caixa/fechar', 'caixa.operar', ({ c, corpo }) => { const r = cego(c, fechamento.fechar(c, corpo.contagem, corpo.obs)); pedirCopia(); return r; }, z.object({ contagem: z.record(z.string(), pos), obs: texto.default('') }));
  rota('POST', '/caixa/conferir', 'caixa.operar', ({ c, corpo }) => fechamento.conferir(c, corpo.contagem, corpo.obs), z.object({ contagem: z.record(z.string(), pos), obs: texto.default('') }));
  rota('PUT', '/caixas/conferencias/:id', 'caixa.operar', ({ c, id, corpo }) => fechamento.marcar(c, id, corpo.itens), z.object({ itens: z.array(z.object({ forma: z.enum(Object.keys(FORMAS) as [string, ...string[]]), bateu: z.boolean(), obs: texto.nullish() })).min(1).max(20) }));
  rota('GET', '/caixas/:id/vendas', null, ({ c, id }) => fechamento.vendasDoCaixa(c, id));
  rota('GET', '/caixas/:id/relatorio', null, ({ c, id, q }) => fechamento.relatorioCaixa(c, id, q.conferencia ? int.parse(Number(q.conferencia)) : null));
  rota('GET', '/fechamento-do-dia', null, ({ c, q }) => {
    if (!c.pode('caixa.ver_todos')) c.exigir('relatorios.ver');
    return fechamento.relatorioDia(c, data.parse(q.dia || hoje()));
  });
  rota('GET', '/caixas', null, ({ c, q }) => {
    const todos = c.pode('caixa.ver_todos');
    if (!todos) c.exigir('caixa.operar');
    const { de, ate } = periodo(q);
    return bd.todos('SELECT cx.id, cx.aberto_em, cx.fechado_em, cx.abertura, cx.diferenca, cx.obs, u.nome AS operador, (SELECT COALESCE(SUM(total),0) FROM vendas v WHERE v.caixa_id = cx.id AND v.status=\'concluida\') AS vendas FROM caixas cx JOIN usuarios u ON u.id = cx.usuario_id WHERE (cx.fechado_em IS NULL OR cx.aberto_em BETWEEN ? AND ?) AND (? OR cx.usuario_id = ?) ORDER BY cx.id DESC LIMIT 300', de, `${ate} 23:59:59`, todos ? 1 : 0, c.usuario.id)
      .map((x) => (todos || x.fechado_em ? x : { ...x, vendas: null }));
  });
  rota('GET', '/caixas/:id', null, ({ c, id }) => cego(c, caixa.resumo(c, id)));

  /* Fiado */
  rota('GET', '/clientes/:id/situacao', 'clientes.ver_fiado', ({ id }) => fiado.situacao(bd, id));
  rota('POST', '/clientes/:id/receber', 'clientes.receber', ({ c, id, corpo }) => fiado.receber(c, { ...corpo, cliente_id: id }), z.object({ valor: int.min(1), forma, dispensar_juros: z.boolean().optional(), titulos: z.array(int).optional(), pix_id: int.nullish() }));
  rota('GET', '/recebimentos/:id', 'clientes.ver', ({ c, id }) => {
    if (!fiado.veFiado(c)) c.exigir('clientes.ver_fiado');
    const r = bd.um('SELECT r.*, c.nome AS cliente, c.doc, c.telefone, u.nome AS usuario FROM recebimentos r JOIN clientes c ON c.id = r.cliente_id LEFT JOIN usuarios u ON u.id = r.usuario_id WHERE r.id = ?', id);
    if (!r) throw naoAchou('Recebimento');
    return { ...r, baixas: bd.todos('SELECT b.*, t.descricao, t.parcela, t.vencimento, t.valor - t.pago AS falta FROM baixas b JOIN titulos t ON t.id = b.titulo_id WHERE b.recebimento_id = ? ORDER BY b.id', id), emitido: hoje() };
  });
}
