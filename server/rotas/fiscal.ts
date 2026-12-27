import { strToU8, zipSync } from 'fflate';
import { z } from 'zod';
import type { Rotas } from '../app.ts';
import { Erro, naoAchou } from '../nucleo.ts';
import { curto, int, opc, periodo, pos } from './comum.ts';

const COLUNAS = 'n.id, n.modelo, n.finalidade, n.venda_id, n.provedor, n.ambiente, n.status, n.numero, n.serie, n.chave, n.protocolo, n.mensagem, n.url_danfe, n.url_xml, n.url_qrcode, n.url_consulta, n.url_cce, n.valor, n.tentativas, n.criada_em, n.autorizada_em, n.cancelada_em, n.xml IS NOT NULL AS tem_xml';

export function rotasFiscal({ bd, rota, fiscal }: Rotas) {
  rota('GET', '/notas', 'fiscal.emitir', ({ q }) => {
    const { de, ate } = periodo(q);
    const f = q.situacao === 'problema' ? `n.status IN ('rejeitada','pendente','processando')` : `n.status <> 'descartada' AND n.criada_em BETWEEN ? AND ?`;
    return bd.todos(`SELECT ${COLUNAS}, c.nome AS cliente FROM notas n LEFT JOIN vendas v ON v.id = n.venda_id LEFT JOIN clientes c ON c.id = v.cliente_id WHERE ${f} ORDER BY n.id DESC LIMIT 500`, ...(q.situacao === 'problema' ? [] : [de, `${ate} 23:59:59`]));
  });
  rota('GET', '/notas/:id', null, ({ c, id }) => {
    if (!c.pode('fiscal.emitir')) c.exigir('vendas.criar');
    const n = bd.um(`SELECT ${COLUNAS} FROM notas n WHERE n.id = ?`, id);
    if (!n) throw naoAchou('Nota');
    return n;
  });
  const resumo = (n: any) => ({ id: n.id, status: n.status, mensagem: n.mensagem, url_danfe: n.url_danfe });
  rota('POST', '/notas', 'fiscal.emitir', async ({ c, corpo }) => resumo(await fiscal.enviar(fiscal.criar(c, corpo.venda_id, corpo.modelo, corpo.devolucao_id ?? undefined))), z.object({ venda_id: int, modelo: z.enum(['65', '55']), devolucao_id: int.nullish() }));
  rota('POST', '/notas/:id/reenviar', 'fiscal.emitir', async ({ id }) => resumo(await fiscal.enviar(id)));
  rota('POST', '/notas/:id/cancelar', 'fiscal.gerir', ({ c, id, corpo }) => fiscal.cancelar(c, id, corpo.justificativa), z.object({ justificativa: z.string().max(255) }));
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

  const cod = z.string().trim();
  const perfil = z.object({
    nome: curto.min(2), cfop: cod.regex(/^5\d{3}$/, 'CFOP dentro do estado começa com 5'), cfop_fora: cod.regex(/^6\d{3}$/, 'CFOP fora do estado começa com 6'), icms_cst: cod.regex(/^\d{2,3}$/), icms_aliquota: pos.max(10_000), icms_reducao: pos.max(10_000), codigo_beneficio: opc,
    pis_cst: cod.regex(/^\d{2}$/), pis_aliquota: pos.max(10_000), cofins_cst: cod.regex(/^\d{2}$/), cofins_aliquota: pos.max(10_000), ibscbs_cst: opc, ibscbs_classificacao: opc, ibs_uf_aliquota: pos.max(10_000), ibs_mun_aliquota: pos.max(10_000), cbs_aliquota: pos.max(10_000),
  });
  rota('GET', '/perfis-fiscais', null, () => bd.todos('SELECT f.*, (SELECT COUNT(*) FROM produtos p WHERE p.perfil_fiscal_id = f.id) AS produtos FROM perfis_fiscais f ORDER BY f.id'));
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
