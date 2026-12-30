import { criarPromocoes, dispensar, margensBaixas, mudarPrecoDe, parados, refazerConta } from '../servicos/oportunidades.ts';
import { analisar, aplicarSugestoes, historico, mudarLimite } from '../servicos/credito.ts';
import { CLASSES } from '../../shared/reforma.ts';
import { z } from 'zod';
import { docValido, limpaDoc, UFS } from '../../shared/documentos.ts';
import { lerEtiquetaBalanca, RECEITAS, UNIDADES } from '../../shared/regras.ts';
import type { Rotas } from '../app.ts';
import { filtroBusca, type Linha, normaliza } from '../banco.ts';
import { lerConfig } from '../config.ts';
import { agora, type Contexto, Erro, hoje, naoAchou } from '../nucleo.ts';
import { comEmbalagens, embalagensDe, importarProdutos, proximoCodigo, mudarPrecoEDescricao, salvarProduto } from '../servicos/compras.ts';
import * as estoque from '../servicos/estoque.ts';
import { entrar } from '../servicos/estoque.ts';
import { juntar, paraJuntar, parecido, porCodigoAntigo, repetidos } from '../servicos/repetidos.ts';
import { situacao, veFiado } from '../servicos/fiado.ts';
import { promocaoVigente } from '../servicos/vendas.ts';
import { bool, curto, data, int, opc, pagina, pos, texto, explicar } from './comum.ts';

export function rotasCadastros({ bd, rota }: Rotas) {
  const semCusto = <T extends Linha>(c: Contexto, l: T) => {
    if (!c.pode('produtos.ver_custo')) for (const k of ['custo4', 'ultimo_custo4', 'margem']) delete (l as Linha)[k];
    return l;
  };
  /** Sem essa permissão, a pessoa atende o cliente sem saber quanto ele deve. O limite continua sendo conferido na venda. */
  const semDivida = (c: Contexto, l: Linha) => {
    if (!veFiado(c)) for (const k of ['devendo', 'vencido', ...(c.pode('clientes.limite') ? [] : ['limite', 'prazo_dias'])]) delete l[k];
    return l;
  };
  const paraVenda = (c: Contexto, p: Linha, pedido: number | null = null) => {
    const separado = estoque.reservado(bd, p.id, pedido);
    const s = p.granel_origem_id ? bd.um('SELECT id, nome, unidade, estoque FROM produtos WHERE id = ?', p.granel_origem_id) : null;
    if (s) s.estoque -= estoque.reservado(bd, s.id, pedido);
    return {
      ...semCusto(c, p), promocao: promocaoVigente(bd, p), fechado: s, embalagens: embalagensDe(bd, p.id),
      reservado: separado,
      disponivel: p.estoque - separado + (s && p.granel_fator ? Math.floor(Math.max(0, s.estoque) / 1000) * p.granel_fator : 0),
      proximo_lote: p.controla_lote ? bd.um('SELECT lote, validade, quantidade FROM lotes WHERE produto_id = ? AND quantidade > 0 AND (validade IS NULL OR validade >= ?) ORDER BY validade IS NULL, validade LIMIT 1', p.id, hoje()) : null,
    };
  };

  /** Busca do caixa: código exato, código de barras, etiqueta de balança ou parte do nome. */
  rota('GET', '/produtos/busca', 'produtos.ver', ({ c, q }) => {
    const t = (q.q ?? '').trim();
    const ped = Number(q.pedido) || null;
    if (!t) return { exato: false, itens: bd.todos('SELECT * FROM produtos WHERE ativo = 1 AND favorito = 1 ORDER BY nome LIMIT 24').map((p) => paraVenda(c, p, ped)) };
    const bal = lerEtiquetaBalanca(t, lerConfig(bd).balanca);
    const pb = bal && bd.um('SELECT * FROM produtos WHERE codigo_balanca = ? AND ativo = 1', bal.codigo);
    if (pb) {
      const quantidade = bal.peso ?? (pb.preco ? Math.round((bal.preco! * 1000) / pb.preco) : 0);
      return { exato: true, quantidade, itens: [paraVenda(c, pb, ped)] };
    }
    const velho = bal && porCodigoAntigo(bd, bal.codigo, 'balanca');
    if (velho) return { exato: true, quantidade: bal.peso !== null ? Math.round((bal.peso * velho.fator) / 1000) : velho.produto.preco ? Math.round((bal.preco! * 1000) / velho.produto.preco) : 0, itens: [paraVenda(c, velho.produto, ped)] };
    const ex = bd.um('SELECT * FROM produtos WHERE ativo = 1 AND (ean = ? OR codigo = ?) ORDER BY ean = ? DESC LIMIT 1', t, t, t);
    if (ex) return { exato: true, itens: [paraVenda(c, ex, ped)] };
    const emb = bd.um('SELECT e.id, e.produto_id FROM produto_embalagens e JOIN produtos p ON p.id = e.produto_id WHERE e.ean = ? AND e.ativo = 1 AND p.ativo = 1', t);
    if (emb) return { exato: true, embalagem_id: emb.id, itens: [paraVenda(c, bd.um('SELECT * FROM produtos WHERE id = ?', emb.produto_id)!, ped)] };
    const antigo = porCodigoAntigo(bd, t);
    if (antigo) return { exato: true, embalagem_id: antigo.embalagem_id, itens: [paraVenda(c, antigo.produto, ped)] };
    const f = filtroBusca('busca', t);
    return { exato: false, itens: bd.todos(`SELECT * FROM produtos WHERE ativo = 1 AND ${f.sql} ORDER BY favorito DESC, busca LIKE ? DESC, estoque > 0 DESC, nome LIMIT 30`, ...f.args, `${normaliza(t)}%`).map((p) => paraVenda(c, p, ped)) };
  });

  rota('GET', '/produtos', 'produtos.ver', ({ c, q }) => {
    const f = filtroBusca('p.busca', q.q ?? '');
    const onde = [f.sql, q.inativos === '1' ? 'p.unido_id IS NULL AND p.ativo = 0' : 'p.ativo = 1'];
    const args: (string | number)[] = [...f.args];
    if (q.categoria) { onde.push('p.categoria_id = ?'); args.push(Number(q.categoria)); }
    if (q.filtro === 'baixo') onde.push(`p.controla_estoque = 1 AND p.estoque - COALESCE((SELECT quantidade FROM ${estoque.NA_FILA} WHERE produto_id = p.id), 0) <= p.estoque_min`);
    if (q.filtro === 'zerado') onde.push(`p.controla_estoque = 1 AND p.estoque - COALESCE((SELECT quantidade FROM ${estoque.NA_FILA} WHERE produto_id = p.id), 0) <= 0`);
    if (q.filtro === 'receita') onde.push(`p.exige_receita <> 'nao'`);
    if (q.filtro === 'sem_fiscal') onde.push('(p.ncm IS NULL OR p.perfil_fiscal_id IS NULL)');
    if (q.filtro === 'fracionados') onde.push('p.fracionado = 1');
    if (q.filtro === 'sem_preco') onde.push('p.preco = 0');
    const { limite, pular } = pagina(q, Number(q.tam) || 60);
    const w = onde.join(' AND ');
    return {
      total: bd.valor(`SELECT COUNT(*) FROM produtos p WHERE ${w}`, ...args),
      itens: comEmbalagens(bd, bd.todos(`SELECT p.*, c.nome AS categoria, COALESCE(r.quantidade, 0) AS reservado FROM produtos p LEFT JOIN categorias c ON c.id = p.categoria_id LEFT JOIN ${estoque.NA_FILA} r ON r.produto_id = p.id WHERE ${w} ORDER BY p.nome LIMIT ? OFFSET ?`, ...args, Math.min(limite, 1000), pular).map((p) => semCusto(c, p))),
    };
  });
  rota('GET', '/produtos/proximo-codigo', 'produtos.editar', ({ c }) => ({ codigo: proximoCodigo(c) }));
  /* Cadastros repetidos: o mesmo produto digitado uma vez para cada tamanho */
  const semCustoLista = (c: Contexto, g: { itens: Linha[] }) => ({ ...g, itens: g.itens.map((x) => semCusto(c, x)) });
  rota('GET', '/produtos/repetidos', 'produtos.editar', ({ c }) => repetidos(bd).map((g) => semCustoLista(c, g)));
  rota('GET', '/produtos/juntar', 'produtos.editar', ({ c, q }) => semCustoLista(c, paraJuntar(bd, (q.ids ?? '').split(',').map(Number).filter(Boolean).slice(0, 30))));
  rota('GET', '/produtos/parecido', 'produtos.editar', ({ q }) => ({ produto: parecido(bd, q.nome ?? '') }));
  rota('POST', '/produtos/juntar', 'produtos.editar', ({ c, corpo: { simular, ...d } }) => juntar(c, d, simular), z.object({
    simular: z.boolean(), principal: z.object({ id: int.nullish(), nome: curto.nullish(), unidade: z.enum(UNIDADES).optional(), preco: pos.optional() }),
    itens: z.array(z.object({ id: int, fator: int.min(1, 'informe quanto tem em cada um'), nome: curto.nullish() })).min(1).max(30),
  }));
  /** Produto parado sai da venda e das listas, mas o histórico fica. Vale para a ficha e para as duas telas de alterar. */
  const mudarAtivo = (c: Contexto, id: number, ativo: boolean) => {
    const p = bd.um('SELECT nome, unidade, ativo, unido_id FROM produtos WHERE id = ?', id);
    if (!p) throw naoAchou('Produto');
    if (!!p.ativo === ativo) return;
    c.exigir('produtos.editar');
    if (p.unido_id) throw new Erro('Este cadastro foi juntado a outro. Mude por lá.');
    // O caixa não conseguiria receber uma venda com produto desativado.
    if (!ativo && estoque.reservado(bd, id)) throw new Erro(`Há venda com "${p.nome}" esperando o caixa. Receba ou cancele a venda antes de desativar.`);
    bd.transacao(() => {
      bd.atualizar('produtos', id, { ativo: Number(ativo), atualizado_em: agora() });
      if (!ativo) bd.exec(`UPDATE conferencias SET status = 'retirado', fechada_em = ?, fechada_por = ?, obs = 'Produto desativado' WHERE produto_id = ? AND status = 'pendente'`, agora(), c.usuario.id, id);
      c.auditar(ativo ? 'produto.reativado' : 'produto.desativado', 'produto', id, { produto: p.nome });
    });
  };
  rota('POST', '/produtos/:id/ativo', 'produtos.editar', ({ c, id, corpo }) => mudarAtivo(c, id, corpo.ativo), z.object({ ativo: z.boolean() }));
  rota('GET', '/produtos/:id', 'produtos.ver', ({ c, id }) => {
    const p = bd.um('SELECT p.*, c.nome AS categoria, o.nome AS granel_origem FROM produtos p LEFT JOIN categorias c ON c.id = p.categoria_id LEFT JOIN produtos o ON o.id = p.granel_origem_id WHERE p.id = ?', id);
    if (!p) throw naoAchou('Produto');
    return {
      ...paraVenda(c, p),
      unido: p.unido_id ? bd.um('SELECT id, nome FROM produtos WHERE id = ?', p.unido_id) : null,
      unidos: bd.todos('SELECT codigo, nome, ean FROM produtos WHERE unido_id = ? ORDER BY unido_fator', id),
      lotes: bd.todos('SELECT * FROM lotes WHERE produto_id = ? AND quantidade > 0 ORDER BY validade IS NULL, validade', id),
      movimentos: bd.todos('SELECT m.*, l.lote, u.nome AS usuario FROM movimentos m LEFT JOIN lotes l ON l.id = m.lote_id LEFT JOIN usuarios u ON u.id = m.usuario_id WHERE m.produto_id = ? ORDER BY m.id DESC LIMIT 100', id).map((m) => { if (!c.pode('produtos.ver_custo')) delete m.custo4; return m; }),
      granel_de: bd.todos('SELECT id, nome, estoque, unidade, granel_fator FROM produtos WHERE granel_origem_id = ? AND ativo = 1', id),
      precos: bd.todos(`SELECT a.quando, a.detalhes, u.nome AS usuario FROM auditoria a LEFT JOIN usuarios u ON u.id = a.usuario_id WHERE a.acao = 'produto.preco' AND a.entidade_id = ? ORDER BY a.id DESC LIMIT 20`, id).map((a) => ({ ...a, ...JSON.parse(a.detalhes), detalhes: undefined })),
      fornecedores: c.pode('compras.gerir') ? bd.todos('SELECT f.id, f.nome, x.codigo, x.ultimo_custo4, x.ultima_compra FROM fornecedor_produtos x JOIN fornecedores f ON f.id = x.fornecedor_id WHERE x.produto_id = ? ORDER BY x.ultima_compra DESC', id) : [],
    };
  });
  const produto = z.object({
    codigo: opc, ean: opc, nome: curto.min(2, 'informe o nome'), categoria_id: int.nullish(), marca: opc, unidade: z.enum(UNIDADES), preco: pos, preco_atacado: pos.nullish(), qtd_atacado: pos.nullish(), desconto_max: pos.max(10_000).nullish(), preco_min: pos.nullish(), margem: pos.max(9900).nullish(),
    estoque_min: pos.default(0), estoque_max: pos.nullish(), local: opc, controla_estoque: bool.default(true), controla_lote: bool.default(false), fracionado: bool.default(false), codigo_balanca: opc,
    granel_origem_id: int.nullish(), granel_fator: pos.nullish(), exige_receita: z.enum(Object.keys(RECEITAS) as [string, ...string[]]).default('nao'), registro_mapa: opc, principio_ativo: opc, classe: opc, carencia: opc, indicacao: texto.nullish(),
    ciclo_dias: pos.nullish(), ciclo_texto: opc, ncm: opc, cest: opc, origem: z.string().regex(/^[0-8]$/).default('0'), perfil_fiscal_id: int.nullish(), ibscbs_classificacao: opc.refine((v) => !v || v in CLASSES, 'classificação desconhecida'), favorito: bool.default(false), ativo: bool.optional(), obs: texto.nullish(),
    custo4: pos.optional(), estoque_inicial: pos.optional(), lote: opc, validade: data.nullish(),
    embalagens: z.array(z.object({ id: int.nullish(), nome: curto, unidade: z.enum(UNIDADES), fator: pos, preco: pos.nullish(), ean: opc })).max(20).optional(),
  });
  rota('POST', '/produtos', 'produtos.editar', ({ c, corpo }) => bd.transacao(() => {
    const { custo4, estoque_inicial, lote, validade, ...p } = corpo;
    const id = salvarProduto(c, p);
    if (estoque_inicial) {
      c.exigir('estoque.ajustar');
      entrar(c, id, 'implantacao', { quantidade: estoque_inicial, custo4: custo4 ?? 0, lote, validade }, { tipo: 'cadastro' });
    } else if (custo4) bd.atualizar('produtos', id, { custo4, ultimo_custo4: custo4 });
    c.auditar('produto.criar', 'produto', id, { nome: p.nome });
    return { id };
  }), produto);
  rota('PUT', '/produtos/:id', 'produtos.editar', ({ c, corpo, id }) => bd.transacao(() => {
    const { custo4, estoque_inicial: _e, lote: _l, validade: _v, ativo, ...p } = corpo;
    if (!c.pode('produtos.ver_custo')) delete p.margem;
    salvarProduto(c, p, id);
    if (ativo !== undefined) mudarAtivo(c, id, !!ativo);
    if (custo4 !== undefined && c.pode('produtos.ver_custo')) {
      const antes = bd.valor('SELECT custo4 FROM produtos WHERE id = ?', id);
      if (antes !== custo4) {
        bd.atualizar('produtos', id, { custo4 });
        c.auditar('produto.custo', 'produto', id, { de: antes, para: custo4 });
      }
    }
    return { id };
  }), produto);

  const linhaImport = z.object({ codigo: opc, ean: opc, nome: curto.min(2, 'preencha este campo'), categoria: opc, marca: opc, unidade: z.string().trim().toUpperCase().transform((u) => ((UNIDADES as readonly string[]).includes(u) ? u : 'UN')).default('UN'), preco: pos.default(0), custo4: pos.optional(), estoque: pos.optional(), estoque_min: pos.optional(), ncm: opc, cest: opc, local: opc, lote: opc, validade: data.nullish(), registro_mapa: opc, principio_ativo: opc, fracionado: bool.optional(), preco_atacado: pos.optional(), qtd_atacado: pos.optional(),
    exige_receita: z.enum(Object.keys(RECEITAS) as [string, ...string[]]).optional(), embalagens: z.array(z.object({ nome: curto.min(1), unidade: z.enum(UNIDADES), fator: int.min(1, 'informe quanto cabe na embalagem'), preco: pos.nullish(), ean: opc })).max(20).optional() });
  rota('POST', '/produtos/importar', 'produtos.editar', ({ c, corpo }) => {
    const ok: Linha[] = [];
    const erros: { linha: number; erro: string }[] = [];
    const posicao: number[] = [];
    corpo.linhas.forEach((l, k) => {
      const r = linhaImport.safeParse(l);
      if (r.success) {
        // Só envia o que veio preenchido, para não apagar dados de produtos já cadastrados.
        ok.push(Object.fromEntries(Object.entries({ ...r.data, unidade: l.unidade ? r.data.unidade : undefined, preco: l.preco === undefined ? undefined : r.data.preco }).filter(([, v]) => v !== null && v !== undefined)));
        posicao.push(k + 2);
      } else erros.push({ linha: k + 2, erro: explicar(r.error) });
    });
    const r = importarProdutos(c, ok, corpo.simular);
    return { ...r, erros: [...erros, ...r.erros.map((e) => ({ ...e, linha: posicao[e.linha - 2]! }))].sort((a, b) => a.linha - b.linha) };
  }, z.object({ simular: z.boolean(), linhas: z.array(z.record(z.string(), z.any())).min(1).max(20_000) }));

  rota('GET', '/categorias', null, ({ c }) => {
    if (!c.pode('relatorios.ver')) c.exigir('produtos.ver');
    return bd.todos('SELECT c.*, (SELECT COUNT(*) FROM produtos p WHERE p.categoria_id = c.id AND p.ativo = 1) AS produtos FROM categorias c ORDER BY nome').map((x) => semCusto(c, x));
  });
  const categoria = z.object({ nome: curto.min(2), margem: pos.max(9900).nullish() });
  rota('POST', '/categorias', 'produtos.editar', ({ corpo }) => {
    if (bd.um('SELECT 1 FROM categorias WHERE nome = ?', corpo.nome)) throw new Erro('Esta categoria já existe.');
    return { id: bd.inserir('categorias', corpo) };
  }, categoria);
  rota('PUT', '/categorias/:id', 'produtos.editar', ({ corpo, id }) => bd.atualizar('categorias', id, corpo), categoria);
  rota('DELETE', '/categorias/:id', 'produtos.editar', ({ id }) => {
    if (bd.valor('SELECT COUNT(*) FROM produtos WHERE categoria_id = ?', id)) throw new Erro('Há produtos nesta categoria.');
    bd.exec('DELETE FROM categorias WHERE id = ?', id);
  });

  rota('GET', '/promocoes', 'produtos.ver', () => bd.todos('SELECT m.*, p.nome AS produto, p.preco, c.nome AS categoria FROM promocoes m LEFT JOIN produtos p ON p.id = m.produto_id LEFT JOIN categorias c ON c.id = m.categoria_id ORDER BY m.fim DESC LIMIT 200'));
  const promocao = z.object({ nome: curto.min(2), produto_id: int.nullish(), categoria_id: int.nullish(), tipo: z.enum(['preco', 'percentual']), valor: int.min(1), inicio: data, fim: data, ativo: bool.default(true) })
    .refine((p) => !!p.produto_id !== !!p.categoria_id, 'escolha um produto ou uma categoria').refine((p) => p.inicio <= p.fim, 'o fim é antes do início').refine((p) => p.tipo === 'preco' ? !!p.produto_id : p.valor < 10_000, 'valor da promoção inválido');
  /* Avisos de preço: margem baixa e produto parado. Mostram custo, então só para quem pode ver custo. */
  rota('GET', '/avisos-preco', 'produtos.ver_custo', () => { const e = lerConfig(bd).estoque; return { margem: margensBaixas(bd), parados: parados(bd), minima: e.margem_minima, dias: e.dias_parado }; });
  rota('POST', '/avisos-preco/promocoes', 'produtos.editar', ({ c, corpo }) => criarPromocoes(c, corpo.ids, corpo.dias), z.object({ ids: z.array(int).min(1).max(1000), dias: int.min(1).max(180) }));
  rota('POST', '/avisos-preco/:id/dispensar', 'produtos.editar', ({ c, id, corpo }) => dispensar(c, id, corpo.tipo), z.object({ tipo: z.enum(['margem', 'parado']) }));
  rota('POST', '/produtos/:id/rapido', 'produtos.ver', ({ c, id, corpo: { ativo, ...corpo } }) => { bd.transacao(() => { mudarPrecoEDescricao(c, id, corpo); if (ativo !== undefined) mudarAtivo(c, id, ativo); }); refazerConta(bd); }, z.object({ ativo: z.boolean().optional(), nome: curto.min(2, 'informe o nome'), indicacao: texto.nullish(), preco: int.min(1, 'informe o valor de venda'), preco_atacado: int.min(1).nullish(), desconto_max: pos.max(10_000).nullish(), preco_min: pos.nullish(), embalagens: z.array(z.object({ id: int, preco: int.min(1, 'informe o valor da embalagem') })).max(20).optional() }));
  rota('POST', '/produtos/:id/preco', 'produtos.ver', ({ c, id, corpo }) => mudarPrecoDe(c, id, corpo), z.object({ preco: int.min(1, 'informe o preço'), onde: z.enum(['produto', 'atacado', 'embalagem']), embalagem_id: int.nullish() }));
  rota('POST', '/promocoes', 'produtos.editar', ({ c, corpo }) => {
    refazerConta(bd);
    const id = bd.inserir('promocoes', { ...corpo, ativo: Number(corpo.ativo) });
    c.auditar('promocao.criar', 'promocao', id, corpo);
    return { id };
  }, promocao);
  rota('DELETE', '/promocoes/:id', 'produtos.editar', ({ c, id }) => {
    bd.exec('DELETE FROM promocoes WHERE id = ?', id);
    c.auditar('promocao.excluir', 'promocao', id);
  });

  /* Clientes */
  rota('GET', '/clientes', 'clientes.ver', ({ c, q }) => {
    const f = filtroBusca('c.busca', q.q ?? '');
    const { limite, pular } = pagina(q, Number(q.tam) || 60);
    const ve = veFiado(c);
    const so = !ve ? '' : q.filtro === 'devendo' ? 'AND devendo > 0' : q.filtro === 'vencido' ? 'AND vencido > 0' : '';
    const base = `SELECT * FROM (SELECT c.id, c.nome, c.apelido, c.doc, c.telefone, c.municipio, c.uf, c.propriedade, c.atividade, c.limite, c.prazo_dias, c.bloqueado, c.credito, c.autorizados,
      COALESCE((SELECT SUM(valor-pago) FROM titulos t WHERE t.cliente_id=c.id AND t.tipo='receber' AND t.status='aberto'),0) AS devendo,
      COALESCE((SELECT SUM(valor-pago) FROM titulos t WHERE t.cliente_id=c.id AND t.tipo='receber' AND t.status='aberto' AND t.vencimento < ?),0) AS vencido
      FROM clientes c WHERE c.ativo = 1 AND ${f.sql}) WHERE 1=1 ${so}`;
    return { total: bd.valor(`SELECT COUNT(*) FROM (${base})`, hoje(), ...f.args), itens: bd.todos(`${base} ORDER BY ${ve && q.filtro ? 'vencido DESC, devendo DESC' : 'nome COLLATE NOCASE'} LIMIT ? OFFSET ?`, hoje(), ...f.args, Math.min(limite, 1000), pular).map((l) => semDivida(c, l)) };
  });
  /* Limite de crédito pelo histórico do cliente */
  rota('GET', '/credito', 'clientes.limite', () => { const l = analisar(bd); const p = { retirar: 0, reduzir: 1, aumentar: 2, observar: 3, manter: 4 }; return l.filter((x) => x.acao !== 'manter' || x.limite).sort((a, b) => p[a.acao] - p[b.acao] || b.vencido - a.vencido || b.compra_mes - a.compra_mes); });
  rota('POST', '/credito/aplicar', 'clientes.limite', ({ c, corpo }) => aplicarSugestoes(c, corpo.ids), z.object({ ids: z.array(int).min(1).max(5000) }));
  rota('GET', '/clientes/:id/credito', 'clientes.limite', ({ id }) => ({ ...(analisar(bd, id)[0] ?? {}), historico: historico(bd, id) }));
  rota('POST', '/clientes/:id/limite', 'clientes.limite', ({ c, id, corpo }) => { mudarLimite(c, id, corpo.limite, corpo.motivo); }, z.object({ limite: pos, motivo: curto.min(5, 'explique o motivo') }));
  rota('GET', '/clientes/:id', 'clientes.ver', ({ c, id }) => {
    const cli = bd.um('SELECT * FROM clientes WHERE id = ?', id);
    if (!cli) throw naoAchou('Cliente');
    const ve = veFiado(c);
    return {
      ...semDivida(c, cli), situacao: ve ? situacao(bd, id) : null,
      vendas: bd.todos(`SELECT id, concluida_em, total, devolvido, status, retirado_por FROM vendas WHERE cliente_id = ? AND status IN ('concluida','cancelada') ${c.pode('vendas.ver_todas') ? '' : `AND ${c.usuario.id} IN (vendedor_id, usuario_id)`} ORDER BY id DESC LIMIT 50`, id),
      recebimentos: ve ? bd.todos('SELECT * FROM recebimentos WHERE cliente_id = ? ORDER BY id DESC LIMIT 50', id) : [],
      mais_comprados: bd.todos(`SELECT i.produto_id, i.nome, i.unidade, SUM(i.quantidade - i.devolvido) AS quantidade, MAX(v.concluida_em) AS ultima, COUNT(*) AS vezes FROM venda_itens i JOIN vendas v ON v.id = i.venda_id WHERE v.cliente_id = ? AND v.status = 'concluida' GROUP BY i.produto_id ORDER BY vezes DESC, ultima DESC LIMIT 12`, id),
      lembretes: bd.todos(`SELECT * FROM lembretes WHERE cliente_id = ? AND status = 'pendente' ORDER BY data`, id),
    };
  });
  const cliente = z.object({
    nome: curto.min(2, 'informe o nome'), apelido: opc, doc: opc, ie: opc, indicador_ie: z.enum(['1', '2', '9']).default('9'), telefone: opc, email: opc, cep: opc, logradouro: opc, numero: opc, complemento: opc, bairro: opc, municipio: opc, uf: z.enum(UFS).nullish(),
    propriedade: opc, atividade: opc, autorizados: texto.nullish(), obs: texto.nullish(), nascimento: data.nullish(), limite: pos.optional(), prazo_dias: pos.max(720).optional(), bloqueado: bool.optional(), ativo: bool.optional(), produtor_adiado: bool.optional(),
  });
  const salvarCliente = (c: Contexto, d: z.infer<typeof cliente>, id?: number) => {
    const doc = limpaDoc(d.doc) || null;
    if (doc && !docValido(doc)) throw new Erro('CPF ou CNPJ inválido.');
    if (d.indicador_ie === '1' && !d.ie) throw new Erro('Informe a inscrição estadual do contribuinte.');
    const o = doc && bd.um('SELECT nome FROM clientes WHERE doc = ? AND id <> ?', doc, id ?? 0);
    if (o) throw new Erro(`Já existe um cliente com este documento: ${o.nome}.`);
    const antes = id ? bd.um('SELECT * FROM clientes WHERE id = ?', id) : { limite: 0, prazo_dias: 30, bloqueado: 0 };
    if (!antes) throw naoAchou('Cliente');
    const { bloqueado, ativo, produtor_adiado, ...r } = d;
    const dados: Linha = { ...r, doc, busca: normaliza(d.nome, d.apelido, doc, d.telefone?.replace(/\D/g, ''), d.propriedade, d.municipio), ...(bloqueado === undefined ? {} : { bloqueado: Number(bloqueado) }), ...(produtor_adiado === undefined ? {} : { produtor_adiado: Number(produtor_adiado) }), ...(ativo === undefined ? {} : { ativo: Number(ativo) }) };
    const credito = ['limite', 'prazo_dias', 'bloqueado'].filter((k) => dados[k] !== undefined && dados[k] !== antes[k]);
    if (credito.length) {
      c.exigir('clientes.limite');
      c.auditar('cliente.credito', 'cliente', id, Object.fromEntries(credito.map((k) => [k, { de: antes[k], para: dados[k] }])));
    }
    if (id) bd.atualizar('clientes', id, dados);
    else id = bd.inserir('clientes', { ...dados, criado_em: agora() });
    if (credito.includes('limite')) bd.inserir('limites', { cliente_id: id, quando: agora(), de: antes.limite, para: dados.limite, motivo: 'Alterado no cadastro', usuario_id: c.usuario.id });
    return { id };
  };
  rota('POST', '/clientes', 'clientes.editar', ({ c, corpo }) => salvarCliente(c, corpo), cliente);
  rota('PUT', '/clientes/:id', 'clientes.editar', ({ c, corpo, id }) => salvarCliente(c, corpo, id), cliente);
  rota('POST', '/clientes/importar', 'clientes.editar', ({ c, corpo }) => {
    const r = { novos: 0, atualizados: 0, erros: [] as { linha: number; erro: string }[] };
    const CANCELA = Symbol();
    const mesmo = (x: Linha) => `${normaliza(x.nome)}|${x.telefone?.replace(/\D/g, '') ?? ''}`;
    const conhecidos = new Set(bd.todos('SELECT nome, telefone FROM clientes').map(mesmo));
    try {
      bd.transacao(() => {
        corpo.linhas.forEach((l, k) => {
          try {
            bd.transacao(() => {
            const { saldo, ...resto } = l;
            const d = cliente.parse(resto);
            const ex = d.doc && bd.um('SELECT id FROM clientes WHERE doc = ?', limpaDoc(d.doc));
            if (ex) { r.atualizados++; return; }
            // Sem CPF nem CNPJ, o mesmo nome com o mesmo telefone é a mesma pessoa.
            const eu = mesmo(d);
            if (!d.doc && conhecidos.has(eu)) { r.atualizados++; return; }
            const { id } = salvarCliente(c, d);
            if (saldo) {
              const v = pos.parse(saldo);
              bd.inserir('titulos', { tipo: 'receber', cliente_id: id, categoria_id: bd.valor(`SELECT id FROM categorias_fin WHERE nome = 'Venda a prazo'`), descricao: 'Saldo do sistema anterior', emissao: hoje(), vencimento: hoje(), valor: v, venda_id: null, criado_em: agora() });
            }
            r.novos++;
            conhecidos.add(eu);
            });
          } catch (e) {
            if (e instanceof Erro) r.erros.push({ linha: k + 2, erro: e.message });
            else if (e instanceof z.ZodError) r.erros.push({ linha: k + 2, erro: explicar(e) });
            else throw e;
          }
        });
        if (corpo.simular) throw CANCELA;
        c.auditar('cliente.importacao', undefined, null, { novos: r.novos });
      });
    } catch (e) {
      if (e !== CANCELA) throw e;
    }
    return r;
  }, z.object({ simular: z.boolean(), linhas: z.array(z.record(z.string(), z.any())).min(1).max(20_000) }));

  /* Fornecedores */
  rota('GET', '/fornecedores', 'compras.gerir', ({ q }) => {
    const f = filtroBusca('f.busca', q.q ?? '');
    return bd.todos(`SELECT f.*, (SELECT MAX(entrada_em) FROM compras k WHERE k.fornecedor_id = f.id AND k.status='concluida') AS ultima_compra, (SELECT COALESCE(SUM(valor-pago),0) FROM titulos t WHERE t.fornecedor_id = f.id AND t.status='aberto') AS a_pagar FROM fornecedores f WHERE f.ativo = 1 AND ${f.sql} ORDER BY f.nome LIMIT 300`, ...f.args);
  });
  const fornecedor = z.object({ nome: curto.min(2), fantasia: opc, doc: opc, ie: opc, telefone: opc, email: opc, vendedor: opc, cep: opc, logradouro: opc, numero: opc, bairro: opc, municipio: opc, uf: z.enum(UFS).nullish(), prazo_entrega: pos.max(365).default(7), obs: texto.nullish(), ativo: bool.default(true) });
  const salvarForn = (d: z.infer<typeof fornecedor>, id?: number) => {
    const doc = limpaDoc(d.doc) || null;
    if (doc && !docValido(doc)) throw new Erro('CPF ou CNPJ inválido.');
    if (doc && bd.um('SELECT 1 FROM fornecedores WHERE doc = ? AND id <> ?', doc, id ?? 0)) throw new Erro('Já existe um fornecedor com este documento.');
    const dados = { ...d, doc, ativo: Number(d.ativo), busca: normaliza(d.nome, d.fantasia, doc, d.vendedor) };
    if (id) bd.atualizar('fornecedores', id, dados);
    else id = bd.inserir('fornecedores', { ...dados, criado_em: agora() });
    return { id };
  };
  rota('POST', '/fornecedores', 'compras.gerir', ({ corpo }) => salvarForn(corpo), fornecedor);
  rota('PUT', '/fornecedores/:id', 'compras.gerir', ({ corpo, id }) => salvarForn(corpo, id), fornecedor);

  /* Lembretes de pós-venda (repor ração, repetir vermífugo, reforço de vacina...) */
  rota('GET', '/lembretes', 'clientes.ver', ({ q }) => bd.todos(`SELECT l.*, c.nome AS cliente, c.telefone, p.nome AS produto FROM lembretes l JOIN clientes c ON c.id = l.cliente_id LEFT JOIN produtos p ON p.id = l.produto_id WHERE l.status = 'pendente' ${q.todos === '1' ? '' : 'AND l.data <= ?'} ORDER BY l.data LIMIT 300`, ...(q.todos === '1' ? [] : [hoje()])));
  rota('POST', '/lembretes', 'clientes.ver', ({ corpo }) => ({ id: bd.inserir('lembretes', { ...corpo, criado_em: agora() }) }), z.object({ cliente_id: int, data, texto: curto.min(3) }));
  rota('PUT', '/lembretes/:id', 'clientes.ver', ({ corpo, id }) => bd.atualizar('lembretes', id, corpo), z.object({ status: z.enum(['feito', 'cancelado']) }));
}
