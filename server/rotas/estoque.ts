import { z } from 'zod';
import { somaDias } from '../../shared/numeros.ts';
import type { Rotas } from '../app.ts';
import { lerConfig } from '../config.ts';
import { agora, hoje, naoAchou } from '../nucleo.ts';
import * as compras from '../servicos/compras.ts';
import * as estoque from '../servicos/estoque.ts';
import { bool, curto, data, int, opc, periodo, pos, texto } from './comum.ts';

export function rotasEstoque({ bd, rota }: Rotas) {
  rota('POST', '/estoque/ajuste', 'estoque.ajustar', ({ c, corpo }) => estoque.ajustar(c, corpo), z.object({ produto_id: int, motivo: z.enum(Object.keys(estoque.MOTIVOS_AJUSTE) as [string, ...string[]]), quantidade: int, lote: opc, validade: data.nullish(), lote_id: int.nullish(), obs: curto.optional() }));
  rota('POST', '/estoque/abrir-saco', 'estoque.ajustar', ({ c, corpo }) => bd.transacao(() => {
    estoque.abrirSaco(c, corpo.produto_id, corpo.sacos);
    c.auditar('estoque.abertura', 'produto', corpo.produto_id, { sacos: corpo.sacos });
  }), z.object({ produto_id: int, sacos: int.min(1).max(1000) }));
  rota('GET', '/estoque/movimentos', 'produtos.ver', ({ c, q }) => {
    const { de, ate } = periodo(q);
    return bd.todos(`SELECT m.*, p.nome AS produto, p.unidade, l.lote, u.nome AS usuario FROM movimentos m JOIN produtos p ON p.id = m.produto_id LEFT JOIN lotes l ON l.id = m.lote_id LEFT JOIN usuarios u ON u.id = m.usuario_id WHERE m.quando BETWEEN ? AND ? ${q.tipo ? 'AND m.tipo = ?' : ''} ORDER BY m.id DESC LIMIT 500`, de, `${ate} 23:59:59`, ...(q.tipo ? [q.tipo] : [])).map((m) => { if (!c.pode('produtos.ver_custo')) delete m.custo4; return m; });
  });
  rota('GET', '/estoque/validade', 'produtos.ver', ({ q }) => bd.todos(`SELECT l.*, p.nome AS produto, p.unidade, p.preco, p.local FROM lotes l JOIN produtos p ON p.id = l.produto_id WHERE l.quantidade > 0 AND l.validade IS NOT NULL AND l.validade <= ? ORDER BY l.validade LIMIT 500`, somaDias(hoje(), Number(q.dias) || lerConfig(bd).estoque.alerta_validade_dias)));
  /** Recolhimento de lote (recall): quem comprou este lote. */
  rota('GET', '/lotes/:id/rastreio', 'clientes.ver', ({ id }) => bd.todos(`SELECT v.id AS venda, v.concluida_em, c.nome AS cliente, c.telefone, x.quantidade - x.devolvido AS quantidade FROM venda_item_lotes x JOIN venda_itens i ON i.id = x.item_id JOIN vendas v ON v.id = i.venda_id LEFT JOIN clientes c ON c.id = v.cliente_id WHERE x.lote_id = ? AND v.status = 'concluida' ORDER BY v.id DESC`, id));
  rota('GET', '/estoque/sugestao', 'compras.gerir', ({ c, q }) => estoque.sugestaoCompra(c, Math.min(Math.max(Number(q.dias) || 60, 7), 365), Math.min(Math.max(Number(q.cobertura) || 15, 1), 180)));

  rota('GET', '/inventarios', 'estoque.inventario', () => bd.todos('SELECT i.*, c.nome AS categoria, u.nome AS usuario, (SELECT COUNT(*) FROM inventario_itens x WHERE x.inventario_id = i.id) AS contados FROM inventarios i LEFT JOIN categorias c ON c.id = i.categoria_id LEFT JOIN usuarios u ON u.id = i.usuario_id ORDER BY i.id DESC LIMIT 50'));
  rota('POST', '/inventarios', 'estoque.inventario', ({ c, corpo }) => ({ id: bd.inserir('inventarios', { ...corpo, criado_em: agora(), usuario_id: c.usuario.id }) }), z.object({ nome: curto.min(2), categoria_id: int.nullish() }));
  rota('GET', '/inventarios/:id', 'estoque.inventario', ({ c, id }) => {
    const i = bd.um('SELECT i.*, c.nome AS categoria FROM inventarios i LEFT JOIN categorias c ON c.id = i.categoria_id WHERE i.id = ?', id);
    if (!i) throw naoAchou('Inventário');
    const cat = i.categoria_id ? 'AND p.categoria_id = ?' : '';
    return {
      ...i,
      itens: bd.todos('SELECT x.*, p.nome, p.codigo, p.unidade, p.custo4 FROM inventario_itens x JOIN produtos p ON p.id = x.produto_id WHERE x.inventario_id = ? ORDER BY x.contado_em DESC', id).map((x) => { if (!c.pode('produtos.ver_custo')) delete x.custo4; return x; }),
      faltam: bd.todos(`SELECT p.id, p.codigo, p.nome, p.local, p.unidade FROM produtos p WHERE p.ativo = 1 AND p.controla_estoque = 1 ${cat} AND NOT EXISTS (SELECT 1 FROM inventario_itens x WHERE x.inventario_id = ? AND x.produto_id = p.id) ORDER BY p.local IS NULL, p.local, p.nome LIMIT 1000`, ...(i.categoria_id ? [i.categoria_id, id] : [id])),
    };
  });
  rota('POST', '/inventarios/:id/contagem', 'estoque.inventario', ({ c, id, corpo }) => estoque.contarInventario(c, id, corpo.produto_id, corpo.contado), z.object({ produto_id: int, contado: pos }));
  rota('POST', '/inventarios/:id/concluir', 'estoque.inventario', ({ c, id }) => estoque.concluirInventario(c, id));
  rota('DELETE', '/inventarios/:id', 'estoque.inventario', ({ id }) => bd.exec(`DELETE FROM inventarios WHERE id = ? AND status = 'aberto'`, id));

  /* Compras */
  rota('GET', '/compras', 'compras.gerir', () => bd.todos('SELECT k.id, k.numero, k.chave, k.emissao, k.entrada_em, k.total, k.status, f.nome AS fornecedor, (SELECT COUNT(*) FROM compra_itens i WHERE i.compra_id = k.id) AS itens FROM compras k JOIN fornecedores f ON f.id = k.fornecedor_id ORDER BY k.id DESC LIMIT 300'));
  rota('GET', '/compras/:id', 'compras.gerir', ({ id }) => {
    const k = bd.um('SELECT k.*, f.nome AS fornecedor FROM compras k JOIN fornecedores f ON f.id = k.fornecedor_id WHERE k.id = ?', id);
    if (!k) throw naoAchou('Compra');
    delete k.xml;
    return { ...k, itens: bd.todos('SELECT i.*, p.nome, p.unidade, l.lote, l.validade FROM compra_itens i JOIN produtos p ON p.id = i.produto_id LEFT JOIN lotes l ON l.id = i.lote_id WHERE i.compra_id = ?', id), parcelas: bd.todos('SELECT * FROM titulos WHERE compra_id = ? ORDER BY vencimento', id) };
  });
  rota('POST', '/compras/ler-xml', 'compras.gerir', ({ c, corpo }) => {
    const n = compras.lerXml(c, corpo.xml);
    return { ...n, itens: n.itens.map((i) => ({ ...i, produto: i.produto_id ? bd.um('SELECT p.id, p.codigo, p.nome, p.unidade, p.preco, p.custo4, p.ultimo_custo4, p.controla_lote, COALESCE(p.margem, c.margem) AS margem FROM produtos p LEFT JOIN categorias c ON c.id = p.categoria_id WHERE p.id = ?', i.produto_id) : null })) };
  }, z.object({ xml: z.string().min(50).max(5_000_000) }));
  const novo = z.object({ nome: curto.min(2), codigo: opc, ean: opc, unidade: curto, ncm: opc, cest: opc, origem: z.string().regex(/^[0-8]$/).default('0'), categoria_id: int.nullish(), perfil_fiscal_id: int.nullish(), preco: pos.default(0), controla_lote: bool.default(false), fracionado: bool.default(false), exige_receita: z.string().default('nao') });
  rota('POST', '/compras', 'compras.gerir', ({ c, corpo }) => compras.lancar(c, corpo), z.object({
    fornecedor_id: int.nullish(), fornecedor: z.object({ nome: curto, fantasia: opc, doc: opc, ie: opc, telefone: opc, municipio: opc, uf: opc }).nullish(), numero: curto.optional(), serie: curto.optional(), chave: curto.nullish(), emissao: data.optional(), frete: pos.optional(), desconto: pos.optional(), obs: texto.optional(), xml: z.string().max(5_000_000).nullish(),
    itens: z.array(z.object({ produto_id: int.nullish(), novo: novo.nullish(), codigo_fornecedor: curto.nullish(), quantidade: int.min(1), fator: int.min(1).optional(), valor: pos, acrescimo: pos.optional(), desconto: pos.optional(), lote: opc, validade: data.nullish(), preco_novo: pos.nullish() })).min(1).max(1000),
    parcelas: z.array(z.object({ vencimento: data, valor: pos, documento: curto.optional(), paga: z.boolean().optional() })).max(60).optional(),
  }));
  rota('POST', '/compras/:id/cancelar', 'compras.gerir', ({ c, id, corpo }) => compras.cancelar(c, id, corpo.motivo), z.object({ motivo: curto.min(5, 'explique o motivo') }));
}
