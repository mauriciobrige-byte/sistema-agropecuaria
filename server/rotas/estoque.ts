import { lerTrilha } from '../servicos/seguranca.ts';
import * as fila from '../servicos/autorizacao-compra.ts';
import { explicar, responderNota } from '../servicos/motivos.ts';
import { lerFoto } from '../servicos/nota-foto.ts';
import { pdfContagem } from '../servicos/pdf-contagem.ts';
import { z } from 'zod';
import { somaDias } from '../../shared/numeros.ts';
import type { Rotas } from '../app.ts';
import { filtroBusca } from '../banco.ts';
import { lerConfig } from '../config.ts';
import { agora, hoje, naoAchou, type Contexto } from '../nucleo.ts';
import * as conferencia from '../servicos/conferencia.ts';
import * as compras from '../servicos/compras.ts';
import * as estoque from '../servicos/estoque.ts';
import { bool, curto, data, int, opc, periodo, pos, texto } from './comum.ts';

export function rotasEstoque({ bd, rota, ia, fiscal }: Rotas) {
  rota('POST', '/estoque/ajuste', 'estoque.ajustar', ({ c, corpo }) => estoque.ajustar(c, corpo), z.object({ produto_id: int, motivo: z.enum(Object.keys(estoque.MOTIVOS_AJUSTE) as [string, ...string[]]), quantidade: int, lote: opc, validade: data.nullish(), lote_id: int.nullish(), obs: curto.optional() }));
  rota('POST', '/estoque/corrigir', 'estoque.ajustar', ({ c, corpo }) => estoque.corrigirSaldo(c, corpo), z.object({ produto_id: int, saldo: pos.nullish(), lotes: z.array(z.object({ lote_id: int, quantidade: pos })).max(500).optional(), lote_novo: z.object({ lote: curto.min(1, 'informe o lote'), validade: data.nullish(), quantidade: pos }).nullish(), motivo: curto.min(5, 'explique o motivo') }));
  rota('POST', '/estoque/abrir-saco', 'estoque.ajustar', ({ c, corpo }) => bd.transacao(() => {
    estoque.abrirSaco(c, corpo.produto_id, corpo.sacos);
    c.auditar('estoque.abertura', 'produto', corpo.produto_id, { sacos: corpo.sacos });
  }), z.object({ produto_id: int, sacos: int.min(1).max(1000) }));
  rota('GET', '/produtos/:id/movimentacao', 'produtos.ver', ({ c, q, id }) => {
    const { de, ate } = periodo(q);
    const verTrilha = c.pode('relatorios.ver') || c.pode('auditoria.ver');
    return { ...estoque.movimentacao(c, id, de, ate), mudancas: verTrilha ? lerTrilha(bd, { area: 'estoque', de, ate, custo: c.pode('produtos.ver_custo'), produto_id: id, semMovimento: true }) : null };
  });
  rota('GET', '/estoque/movimentos', 'produtos.ver', ({ c, q }) => {
    const { de, ate } = periodo(q);
    return bd.todos(`SELECT m.*, p.nome AS produto, p.unidade, l.lote, u.nome AS usuario FROM movimentos m JOIN produtos p ON p.id = m.produto_id LEFT JOIN lotes l ON l.id = m.lote_id LEFT JOIN usuarios u ON u.id = m.usuario_id WHERE m.quando BETWEEN ? AND ? ${q.tipo ? 'AND m.tipo = ?' : ''} ORDER BY m.id DESC LIMIT 500`, de, `${ate} 23:59:59`, ...(q.tipo ? [q.tipo] : [])).map((m) => { if (!c.pode('produtos.ver_custo')) delete m.custo4; return m; });
  });
  rota('GET', '/estoque/validade', 'produtos.ver', ({ q }) => bd.todos(`SELECT l.*, p.nome AS produto, p.unidade, p.preco, p.local FROM lotes l JOIN produtos p ON p.id = l.produto_id WHERE l.quantidade > 0 AND l.validade IS NOT NULL AND l.validade <= ? ORDER BY l.validade LIMIT 500`, somaDias(hoje(), Number(q.dias) || lerConfig(bd).estoque.alerta_validade_dias)));
  /** Recolhimento de lote (recall): quem comprou este lote. */
  rota('GET', '/lotes/:id/rastreio', 'clientes.ver', ({ id }) => bd.todos(`SELECT v.id AS venda, v.concluida_em, c.nome AS cliente, c.telefone, x.quantidade - x.devolvido AS quantidade FROM venda_item_lotes x JOIN venda_itens i ON i.id = x.item_id JOIN vendas v ON v.id = i.venda_id LEFT JOIN clientes c ON c.id = v.cliente_id WHERE x.lote_id = ? AND v.status = 'concluida' ORDER BY v.id DESC`, id));
  rota('GET', '/estoque/sugestao', 'compras.gerir', ({ c, q }) => estoque.sugestaoCompra(c, Math.min(Math.max(Number(q.dias) || 60, 7), 365), Math.min(Math.max(Number(q.cobertura) || 15, 1), 180)));

  rota('GET', '/estoque/baixo', 'produtos.ver', ({ c }) => estoque.estoqueBaixo(c));
  rota('GET', '/pedidos-estoque', 'produtos.ver', ({ c, q }) => estoque.listaPedidos(c, q.fechados === '1'));
  rota('POST', '/pedidos-estoque', null, ({ c, corpo }) => bd.transacao(() => ({ ids: corpo.itens.map((i) => estoque.sinalizar(c, i)) })),
    z.object({ itens: z.array(z.object({ produto_id: int, quantidade: pos, urgente: z.boolean().optional(), obs: curto.nullish() })).min(1).max(500) }));
  rota('POST', '/pedidos-estoque/marcar', 'compras.gerir', ({ c, corpo }) => estoque.marcarPedido(c, corpo), z.object({ produto_id: int, quantidade: pos, pedido: z.boolean() }));
  rota('PUT', '/pedidos-estoque', null, ({ c, corpo }) => estoque.mudarPedido(c, corpo.ids, corpo.status), z.object({ ids: z.array(int).min(1).max(500), status: z.enum(['sinalizado', 'pedido', 'cancelado']) }));

  /* Conferência rotativa */
  /* Contagem do dia: lançamento, diferenças e PDF para o grupo da loja */
  rota('GET', '/contagens', null, ({ c, q }) => conferencia.contagensDoDia(c, data.parse(q.dia || hoje())));
  rota('POST', '/contagens', 'estoque.inventario', ({ c, corpo }) => conferencia.lancar(c, corpo.produto_id, corpo.contado), z.object({ produto_id: int, contado: pos }));
  rota('GET', '/contagens/pdf', 'estoque.divergencias', async ({ c, q, res }) => {
    const dia = data.parse(q.dia || hoje());
    const pdf = await pdfContagem(conferencia.contagensDoDia(c, dia), lerConfig(bd).empresa.nome || 'Minha loja', q.valores === '1');
    c.auditar('estoque.pdf', undefined, null, { dia });
    res.header('content-type', 'application/pdf').header('content-disposition', `attachment; filename="contagem-estoque-${dia.split('-').reverse().join('-')}.pdf"`);
    return res.send(pdf);
  });
  rota('GET', '/conferencias', 'estoque.inventario', ({ c }) => conferencia.paraContar(c));
  rota('POST', '/conferencias/gerar', 'estoque.inventario', ({ c }) => conferencia.gerar(c, lerConfig(bd).estoque.conferencia_por_dia || 10));
  rota('POST', '/conferencias', 'estoque.inventario', ({ c, corpo }) => conferencia.incluir(c, corpo.produto_id), z.object({ produto_id: int }));
  rota('POST', '/conferencias/:id/contagem', 'estoque.inventario', ({ c, id, corpo }) => conferencia.contar(c, id, corpo.contado), z.object({ contado: pos }));
  rota('GET', '/conferencias/diferencas', 'estoque.divergencias', ({ c }) => conferencia.paraAnalisar(c));
  rota('GET', '/conferencias/resultados', 'estoque.divergencias', ({ c, q }) => { const p = periodo(q); return conferencia.resultados(c, p.de, p.ate); });
  rota('GET', '/conferencias/:id', 'estoque.divergencias', ({ c, id }) => conferencia.detalhe(c, id));
  rota('POST', '/conferencias/:id/motivo', 'estoque.divergencias', ({ c, id, corpo }) => explicar(c, ia, id, corpo.motivo), z.object({ motivo: z.string().trim().min(5, 'escreva o motivo').max(500) }));
  /** Pergunta a quem fez a última contagem, quando sobrou muito. */
  rota('POST', '/conferencias/:id/nota', 'estoque.inventario', ({ c, id, corpo }) => responderNota(c, ia, id, corpo.resposta, corpo.texto), z.object({ resposta: z.enum(['sim', 'nao', 'nao_sei']), texto: z.string().trim().max(400).default('') }));
  rota('POST', '/conferencias/:id/decidir', 'estoque.divergencias', ({ c, id, corpo }) => conferencia.decidir(c, id, corpo), z.object({ acao: z.enum(['acertar', 'manter', 'recontar', 'retirar']), causa: curto.nullish(), obs: curto.nullish() }));

  /** Quem só conta não vê o saldo do sistema ao lado da contagem. */
  const asCegas = (c: Contexto, x: any) => { if (!c.pode('estoque.divergencias')) delete x.sistema; if (!c.pode('produtos.ver_custo')) delete x.custo4; return x; };
  rota('GET', '/inventarios', 'estoque.inventario', () => bd.todos('SELECT i.*, c.nome AS categoria, u.nome AS usuario, (SELECT COUNT(*) FROM inventario_itens x WHERE x.inventario_id = i.id) AS contados FROM inventarios i LEFT JOIN categorias c ON c.id = i.categoria_id LEFT JOIN usuarios u ON u.id = i.usuario_id ORDER BY i.id DESC LIMIT 50'));
  rota('POST', '/inventarios', 'estoque.inventario', ({ c, corpo }) => ({ id: bd.inserir('inventarios', { ...corpo, criado_em: agora(), usuario_id: c.usuario.id }) }), z.object({ nome: curto.min(2), categoria_id: int.nullish() }));
  rota('GET', '/inventarios/:id', 'estoque.inventario', ({ c, id }) => {
    const i = bd.um('SELECT i.*, c.nome AS categoria FROM inventarios i LEFT JOIN categorias c ON c.id = i.categoria_id WHERE i.id = ?', id);
    if (!i) throw naoAchou('Inventário');
    const cat = i.categoria_id ? 'AND p.categoria_id = ?' : '';
    return {
      ...i,
      itens: bd.todos('SELECT x.*, p.nome, p.codigo, p.unidade, p.custo4 FROM inventario_itens x JOIN produtos p ON p.id = x.produto_id WHERE x.inventario_id = ? ORDER BY x.contado_em DESC', id).map((x) => asCegas(c, x)),
      faltam: compras.comEmbalagens(bd, bd.todos(`SELECT p.id, p.codigo, p.nome, p.local, p.unidade FROM produtos p WHERE p.ativo = 1 AND p.controla_estoque = 1 ${cat} AND NOT EXISTS (SELECT 1 FROM inventario_itens x WHERE x.inventario_id = ? AND x.produto_id = p.id) ORDER BY p.local IS NULL, p.local, p.nome LIMIT 1000`, ...(i.categoria_id ? [i.categoria_id, id] : [id]))),
    };
  });
  rota('POST', '/inventarios/:id/contagem', 'estoque.inventario', ({ c, id, corpo }) => estoque.contarInventario(c, id, corpo.produto_id, corpo.contado), z.object({ produto_id: int, contado: pos }));
  rota('POST', '/inventarios/:id/concluir', 'estoque.inventario', ({ c, id }) => estoque.concluirInventario(c, id));
  rota('DELETE', '/inventarios/:id', 'estoque.inventario', ({ id }) => bd.exec(`DELETE FROM inventarios WHERE id = ? AND status = 'aberto'`, id));

  /* Compras */
  rota('GET', '/compras', 'compras.gerir', ({ q }) => {
    const onde = ['1=1'];
    const args: string[] = [];
    if (q.de && q.ate) { const p = periodo(q); onde.push('k.entrada_em BETWEEN ? AND ?'); args.push(p.de, `${p.ate} 23:59:59`); }
    if (q.tipo === 'mercadoria' || q.tipo === 'despesa') { onde.push('k.tipo = ?'); args.push(q.tipo); }
    if (q.q) { const f = filtroBusca(`f.busca || ' ' || COALESCE(k.numero,'') || ' ' || COALESCE(k.chave,'')`, q.q), g = filtroBusca('p.busca', q.q); onde.push(`((${f.sql}) OR k.id IN (SELECT i.compra_id FROM compra_itens i JOIN produtos p ON p.id = i.produto_id WHERE ${g.sql}))`); args.push(...f.args, ...g.args); }
    return bd.todos(`SELECT k.id, k.tipo, k.numero, k.chave, k.emissao, k.entrada_em, k.total, k.status, k.sem_nota, k.xml IS NOT NULL AS tem_xml, f.nome AS fornecedor, x.nome AS categoria, (SELECT COUNT(*) FROM compra_itens i WHERE i.compra_id = k.id) AS itens
      FROM compras k JOIN fornecedores f ON f.id = k.fornecedor_id LEFT JOIN categorias_fin x ON x.id = k.categoria_id WHERE ${onde.join(' AND ')} ORDER BY k.id DESC LIMIT 500`, ...args);
  });
  rota('GET', '/compras/:id/xml', 'compras.gerir', ({ id, res }) => {
    const k = bd.um('SELECT chave, xml FROM compras WHERE id = ?', id);
    if (!k?.xml) throw naoAchou('XML');
    return res.header('content-type', 'application/xml; charset=utf-8').header('content-disposition', `attachment; filename="${k.chave || `nota-${id}`}.xml"`).send(k.xml);
  });
  rota('GET', '/compras/:id', 'compras.gerir', ({ id }) => {
    const k = bd.um('SELECT k.*, k.xml IS NOT NULL AS tem_xml, f.nome AS fornecedor, x.nome AS categoria FROM compras k JOIN fornecedores f ON f.id = k.fornecedor_id LEFT JOIN categorias_fin x ON x.id = k.categoria_id WHERE k.id = ?', id);
    if (!k) throw naoAchou('Compra');
    delete k.xml;
    const voltou = compras.devolvidoDaCompra(bd, id);
    return { ...k, fornecedor_cadastro: bd.um('SELECT id, nome, doc, ie, cep, logradouro, numero, bairro, municipio, uf FROM fornecedores WHERE id = ?', k.fornecedor_id), devolucoes: bd.todos(`SELECT id, status, numero, valor, criada_em FROM notas WHERE finalidade = 'avulsa' AND json_extract(dados, '$.compra_id') = ? AND status <> 'descartada' ORDER BY id`, id), itens: bd.todos('SELECT i.*, p.nome, p.unidade, p.fracionado, p.controla_lote, CASE WHEN i.lote_id IS NULL THEN p.estoque ELSE l.quantidade END AS tem, l.lote, l.validade FROM compra_itens i JOIN produtos p ON p.id = i.produto_id LEFT JOIN lotes l ON l.id = i.lote_id WHERE i.compra_id = ?', id).map((i) => ({ ...i, devolvido: voltou.get(i.id) ?? 0 })), parcelas: bd.todos('SELECT * FROM titulos WHERE compra_id = ? ORDER BY vencimento', id) };
  });
  const comProduto = <T extends { itens: { produto_id: number | null }[] }>(n: T) => ({ ...n, itens: n.itens.map((i) => ({ ...i, produto: i.produto_id ? compras.comEmbalagens(bd, [bd.um('SELECT p.id, p.codigo, p.nome, p.unidade, p.preco, p.custo4, p.ultimo_custo4, p.controla_lote, COALESCE(p.margem, c.margem) AS margem FROM produtos p LEFT JOIN categorias c ON c.id = p.categoria_id WHERE p.id = ?', i.produto_id)!])[0] : null })) });
  rota('POST', '/compras/ler-foto', 'compras.gerir', async ({ c, corpo }) => comProduto(await lerFoto(c, ia, fiscal, corpo.imagens)), z.object({ imagens: z.array(z.string().max(6_000_000, 'foto grande demais')).min(1, 'escolha a foto').max(6, 'mande até 6 fotos por vez') }));
  rota('POST', '/compras/ler-xml', 'compras.gerir', ({ c, corpo }) => {
    const n = compras.lerXml(c, corpo.xml);
    return comProduto(n);
  }, z.object({ xml: z.string().min(50).max(5_000_000) }));
  const novo = z.object({ nome: curto.min(2), codigo: opc, ean: opc, unidade: curto, ncm: opc, cest: opc, origem: z.string().regex(/^[0-8]$/).default('0'), categoria_id: int.nullish(), perfil_fiscal_id: int.nullish(), preco: pos.default(0), controla_lote: bool.default(false), fracionado: bool.default(false), exige_receita: z.string().default('nao') });
  const fornecedor = z.object({ nome: curto, fantasia: opc, doc: opc, ie: opc, telefone: opc, cep: opc, logradouro: opc, numero: opc, bairro: opc, municipio: opc, uf: opc });
  const compra = z.object({
    pendente_id: int.nullish(), com_nota: z.boolean().optional(), total_nota: pos.nullish(), fornecedor_doc: opc,
    fornecedor_id: int.nullish(), fornecedor: fornecedor.nullish(), numero: curto.optional(), serie: curto.optional(), chave: curto.nullish(), emissao: data.optional(), frete: pos.optional(), desconto: pos.optional(), obs: texto.optional(), xml: z.string().max(5_000_000).nullish(),
    itens: z.array(z.object({ produto_id: int.nullish(), novo: novo.nullish(), codigo_fornecedor: curto.nullish(), quantidade: int.min(1), fator: int.min(1).optional(), valor: pos, acrescimo: pos.optional(), desconto: pos.optional(), lote: opc, validade: data.nullish(), preco_novo: pos.nullish(), precos_embalagens: z.array(z.object({ id: int, preco: pos })).max(20).optional() })).min(1).max(1000),
    parcelas: z.array(z.object({ vencimento: data, valor: pos, documento: curto.optional(), paga: z.boolean().optional(), codigo_barras: curto.nullish() })).max(60).optional(),
  });
  /* Fila de autorização */
  rota('GET', '/compras/pendentes', 'compras.gerir', ({ c }) => fila.listar(c));
  rota('GET', '/compras/pendentes/:id', 'compras.gerir', ({ c, id }) => { const p = fila.abrir(c, id); return p; });
  rota('POST', '/compras/pendentes', 'compras.gerir', ({ c, corpo }) => fila.enviar(c, corpo), z.object({
    id: int.nullish(), numero: curto.optional(), fornecedor: curto.min(1, 'informe o fornecedor'), chave: curto.nullish(), itens: int.min(1), total: pos,
    tela: z.object({ n: z.record(z.string(), z.unknown()), itens: z.array(z.unknown()).min(1).max(1000), parc: z.array(z.unknown()).max(60) }), fotos: z.array(z.string().startsWith('data:image/', 'foto inválida').max(6_000_000)).max(6).default([]), compra: compra.optional(),
  }));
  rota('POST', '/compras/pendentes/:id/recusar', 'compras.gerir', ({ c, id, corpo }) => fila.recusar(c, id, corpo.motivo), z.object({ motivo: curto.min(5, 'explique o motivo') }));
  rota('POST', '/compras/pendentes/:id/descartar', 'compras.gerir', ({ c, id }) => fila.descartar(c, id));
  rota('POST', '/compras', 'compras.gerir', ({ c, corpo }) => fila.autorizar(c, corpo), compra);
  /** Luz, frete, conserto, material de escritório: nota que vira conta a pagar e não mexe no estoque. */
  rota('POST', '/compras/despesa', 'compras.gerir', ({ c, corpo }) => compras.lancarDespesa(c, corpo), z.object({
    fornecedor_id: int.nullish(), fornecedor: fornecedor.nullish(), numero: curto.optional(), serie: curto.optional(), chave: curto.nullish(), emissao: data.optional(), categoria_id: int, descricao: curto.min(2, 'descreva a despesa'), valor: int.min(1, 'informe o valor'), xml: z.string().max(5_000_000).nullish(),
    parcelas: z.array(z.object({ vencimento: data, valor: int.min(1), documento: curto.optional(), paga: z.boolean().optional(), codigo_barras: curto.nullish() })).min(1, 'informe quando vence').max(60),
  }));
  rota('POST', '/compras/:id/cancelar', 'compras.gerir', ({ c, id, corpo }) => compras.cancelar(c, id, corpo.motivo), z.object({ motivo: curto.min(5, 'explique o motivo') }));
}
