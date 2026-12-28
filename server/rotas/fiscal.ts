import { strToU8, zipSync } from 'fflate';
import { z } from 'zod';
import { CLASSES, sugerirClasse } from '../../shared/reforma.ts';
import { OPERACOES_NOTA, type OperacaoNota } from '../../shared/regras.ts';
import type { Rotas } from '../app.ts';
import { filtroBusca } from '../banco.ts';
import { Erro, naoAchou } from '../nucleo.ts';
import { exigirVer } from '../servicos/vendas.ts';
import { curto, int, opc, periodo, pos } from './comum.ts';

const COLUNAS = 'n.pendencia, n.tributos, n.id, n.modelo, n.finalidade, n.venda_id, n.provedor, n.ambiente, n.status, n.numero, n.serie, n.chave, n.protocolo, n.mensagem, n.url_danfe, n.url_xml, n.url_qrcode, n.url_consulta, n.url_cce, n.valor, n.tentativas, n.destinatario, n.criada_em, n.autorizada_em, n.cancelada_em, n.xml IS NOT NULL AS tem_xml';

export function rotasFiscal({ bd, rota, fiscal }: Rotas) {
  rota('GET', '/notas', 'fiscal.emitir', ({ q }) => {
    const { de, ate } = periodo(q);
    const f = q.situacao === 'problema' ? `(n.status IN ('rejeitada','pendente','processando') OR n.pendencia IS NOT NULL)` : `n.status <> 'descartada' AND n.criada_em BETWEEN ? AND ?`;
    return bd.todos(`SELECT ${COLUNAS}, COALESCE(c.nome, n.destinatario) AS cliente FROM notas n LEFT JOIN vendas v ON v.id = n.venda_id LEFT JOIN clientes c ON c.id = v.cliente_id WHERE ${f} ORDER BY n.id DESC LIMIT 500`, ...(q.situacao === 'problema' ? [] : [de, `${ate} 23:59:59`]));
  });
  rota('GET', '/notas/:id', null, ({ c, id }) => {
    if (!c.pode('fiscal.emitir')) c.exigir('vendas.criar');
    const n = bd.um(`SELECT ${COLUNAS} FROM notas n WHERE n.id = ?`, id);
    if (!n) throw naoAchou('Nota');
    if (!c.pode('fiscal.emitir')) {
      const v = n.venda_id && bd.um('SELECT * FROM vendas WHERE id = ?', n.venda_id);
      if (v) exigirVer(c, v);
      else c.exigir('fiscal.emitir');
    }
    return n;
  });
  const resumo = (n: any) => ({ id: n.id, status: n.status, mensagem: n.mensagem, url_danfe: n.url_danfe });
  rota('POST', '/notas', 'fiscal.emitir', async ({ c, corpo }) => resumo(await fiscal.enviar(fiscal.criar(c, corpo.venda_id, corpo.modelo, corpo.devolucao_id ?? undefined))), z.object({ venda_id: int, modelo: z.enum(['65', '55']), devolucao_id: int.nullish() }));
  /** Vendas dos últimos dias que ainda não têm nota. */
  rota('GET', '/notas/vendas-sem-nota', 'fiscal.emitir', ({ c, q }) => {
    const onde = [`v.status = 'concluida'`, 'v.devolvido = 0', `NOT EXISTS (SELECT 1 FROM notas n WHERE n.venda_id = v.id AND n.finalidade = 'venda' AND n.status NOT IN ('cancelada','descartada'))`];
    const args: (string | number)[] = [];
    if (/^\d+$/.test(q.q ?? '')) { onde.push('v.id = ?'); args.push(Number(q.q)); }
    else if (q.q) { const f = filtroBusca('c.busca', q.q); onde.push(f.sql); args.push(...f.args); }
    if (!c.pode('vendas.ver_todas')) { onde.push('(v.vendedor_id = ? OR v.usuario_id = ?)'); args.push(c.usuario.id, c.usuario.id); }
    return bd.todos(`SELECT v.id, v.concluida_em, v.total, c.nome AS cliente, c.doc FROM vendas v LEFT JOIN clientes c ON c.id = v.cliente_id WHERE ${onde.join(' AND ')} ORDER BY v.id DESC LIMIT 60`, ...args);
  });
  rota('POST', '/notas/avulsa', 'fiscal.gerir', async ({ c, corpo }) => resumo(await fiscal.enviar(fiscal.criarAvulsa(c, corpo))), z.object({
    operacao: z.enum(Object.keys(OPERACOES_NOTA) as [OperacaoNota, ...OperacaoNota[]]), natureza: curto.max(60).optional(), cliente_id: int.nullish(), fornecedor_id: int.nullish(), chave_ref: opc, obs: opc, frete: pos.optional(), icms_cst: opc.refine((v) => !v || /^\d{2,3}$/.test(v), 'use 2 ou 3 números'), baixar_estoque: z.boolean(),
    itens: z.array(z.object({ produto_id: int, quantidade: int.min(1), total: int.min(1, 'informe o valor'), cfop: opc })).min(1, 'adicione um produto').max(500),
  }));
  rota('POST', '/compras/:id/devolver', 'compras.gerir', async ({ c, id, corpo }) => resumo(await fiscal.enviar(fiscal.devolverCompra(c, id, corpo))), z.object({
    itens: z.array(z.object({ item_id: int, quantidade: int.min(1) })).min(1, 'escolha o que vai devolver').max(500), motivo: curto.min(5, 'explique o motivo'), outras: pos.nullish(), frete: pos.optional(),
    fornecedor: z.object({ ie: opc, cep: opc, logradouro: opc, numero: opc, bairro: opc, municipio: opc, uf: opc }).nullish(),
  }));
  rota('POST', '/notas/:id/descartar', 'fiscal.gerir', ({ c, id }) => fiscal.descartar(c, id));
  rota('POST', '/notas/:id/reenviar', 'fiscal.emitir', async ({ id }) => resumo(await fiscal.enviar(id)));
  /** Quem pode cancelar a venda também cancela a nota dela. Nota sem venda ou de devolução, só quem cuida das notas. */
  rota('POST', '/notas/:id/cancelar', null, ({ c, id, corpo }) => {
    const n = bd.um('SELECT venda_id, finalidade FROM notas WHERE id = ?', id);
    const daVenda = n?.finalidade === 'venda' && c.pode('vendas.cancelar') && !c.pode('fiscal.gerir');
    if (daVenda) exigirVer(c, bd.um('SELECT * FROM vendas WHERE id = ?', n.venda_id)!);
    return fiscal.cancelar(c, id, corpo.justificativa, daVenda);
  }, z.object({ justificativa: z.string().max(255) }));
  rota('POST', '/notas/:id/corrigir', 'fiscal.gerir', ({ c, id, corpo }) => fiscal.corrigir(c, id, corpo.texto), z.object({ texto: z.string().max(1000) }));
  rota('POST', '/notas/inutilizar', 'fiscal.gerir', ({ c, corpo }) => fiscal.inutilizar(c, corpo), z.object({ modelo: z.enum(['65', '55']), serie: curto.min(1), inicial: int.min(1), final: int.min(1), justificativa: z.string().max(255) }));

  /** Pacote do mês para o contador: XML das vendas e das compras. */
  rota('GET', '/notas/exportar', 'fiscal.gerir', async ({ q, res }) => {
    const { de, ate } = periodo(q);
    await fiscal.processarFila();
    const fim = `${ate} 23:59:59`;
    const saidas = bd.todos(`SELECT modelo, chave, status, xml, numero FROM notas WHERE provedor <> 'simulado' AND status IN ('autorizada','cancelada') AND criada_em BETWEEN ? AND ?`, de, fim);
    const entradas = bd.todos(`SELECT chave, xml FROM compras WHERE status='concluida' AND xml IS NOT NULL AND entrada_em BETWEEN ? AND ?`, de, fim);
    const z: Record<string, Uint8Array> = {};
    const faltam: string[] = [];
    for (const n of saidas) {
      if (n.xml) z[`saidas/${n.modelo === '65' ? 'nfce' : 'nfe'}/${n.status === 'cancelada' ? 'canceladas/' : ''}${n.chave}.xml`] = strToU8(n.xml);
      else faltam.push(`${n.modelo} n. ${n.numero} chave ${n.chave}`);
    }
    for (const e of entradas) z[`entradas/${e.chave}.xml`] = strToU8(e.xml);
    if (faltam.length) z['ATENCAO-xml-faltando.txt'] = strToU8(faltam.join('\r\n'));
    if (!Object.keys(z).length) throw new Erro('Não há XML de notas reais neste período. Notas simuladas não entram no pacote do contador.', 404);
    res.header('content-type', 'application/zip').header('content-disposition', `attachment; filename="notas-${de}-a-${ate}.zip"`);
    return res.send(Buffer.from(zipSync(z)));
  });

  /** O contador já acertou por fora: o aviso sai da lista. */
  rota('POST', '/notas/:id/resolvida', 'fiscal.gerir', ({ c, id }) => { bd.atualizar('notas', id, { pendencia: null }); c.auditar('nota.resolvida', 'nota', id); });

  /** Reforma tributária: produtos que ainda não têm classificação confirmada, com o palpite do sistema. */
  rota('GET', '/reforma/produtos', 'produtos.editar', () => bd.todos(`SELECT p.id, p.codigo, p.nome, p.ncm, k.nome AS categoria FROM produtos p LEFT JOIN categorias k ON k.id = p.categoria_id LEFT JOIN perfis_fiscais f ON f.id = p.perfil_fiscal_id WHERE p.ativo = 1 AND p.ibscbs_classificacao IS NULL AND COALESCE(f.ibscbs_classificacao, '') = '' ORDER BY p.nome LIMIT 2000`).map((p) => ({ ...p, sugestao: sugerirClasse(p.ncm, p.nome) })));
  rota('POST', '/reforma/produtos', 'produtos.editar', ({ c, corpo }) => bd.transacao(() => {
    for (const x of corpo.itens) bd.atualizar('produtos', x.id, { ibscbs_classificacao: x.classe });
    c.auditar('fiscal.reforma', undefined, null, { produtos: corpo.itens.length });
    return { produtos: corpo.itens.length };
  }), z.object({ itens: z.array(z.object({ id: int, classe: z.enum(Object.keys(CLASSES) as [string, ...string[]]) })).min(1).max(2000) }));

  const cod = z.string().trim();
  const perfil = z.object({
    nome: curto.min(2), cfop: cod.regex(/^5\d{3}$/, 'CFOP dentro do estado começa com 5'), cfop_fora: cod.regex(/^6\d{3}$/, 'CFOP fora do estado começa com 6'), icms_cst: cod.regex(/^\d{2,3}$/), icms_aliquota: pos.max(10_000), icms_reducao: pos.max(10_000), codigo_beneficio: opc,
    pis_cst: cod.regex(/^\d{2}$/), pis_aliquota: pos.max(10_000), cofins_cst: cod.regex(/^\d{2}$/), cofins_aliquota: pos.max(10_000), ibscbs_cst: opc, ibscbs_classificacao: opc, ibs_uf_aliquota: pos.max(10_000), ibs_mun_aliquota: pos.max(10_000), cbs_aliquota: pos.max(10_000),
  });
  rota('GET', '/perfis-fiscais', null, ({ c }) => {
    if (!c.pode('config.gerir') && !c.pode('compras.gerir')) c.exigir('produtos.editar');
    return bd.todos('SELECT f.*, (SELECT COUNT(*) FROM produtos p WHERE p.perfil_fiscal_id = f.id) AS produtos FROM perfis_fiscais f ORDER BY f.id');
  });
  rota('POST', '/perfis-fiscais', 'config.gerir', ({ corpo }) => ({ id: bd.inserir('perfis_fiscais', corpo) }), perfil);
  rota('PUT', '/perfis-fiscais/:id', 'config.gerir', ({ c, id, corpo }) => {
    bd.atualizar('perfis_fiscais', id, corpo);
    c.auditar('fiscal.perfil', 'perfil_fiscal', id, corpo);
  }, perfil);
  /** Aplica o grupo de tributação de uma vez aos produtos que ainda não têm. */
  rota('POST', '/perfis-fiscais/:id/aplicar', 'produtos.editar', ({ c, id, corpo }) => {
    const r = bd.exec(`UPDATE produtos SET perfil_fiscal_id = ? WHERE perfil_fiscal_id IS NULL ${corpo.categoria_id ? 'AND categoria_id = ?' : ''}`, id, ...(corpo.categoria_id ? [corpo.categoria_id] : []));
    c.auditar('fiscal.aplicar', 'perfil_fiscal', id, { produtos: r.alteradas });
    return { produtos: r.alteradas };
  }, z.object({ categoria_id: int.nullish() }));
}
