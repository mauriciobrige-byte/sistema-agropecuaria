import { dataBr, qtd, reais, reaisCusto } from '../../shared/numeros.ts';
import { nomeForma } from '../../shared/regras.ts';
import { Banco, elo, type Linha } from '../banco.ts';
import { gravarNota, lerNota } from '../config.ts';
import { agora, hoje } from '../nucleo.ts';

/* Leitura e conferência da trilha que o próprio banco escreve (esquema-7.sql). */
export type Area = 'caixa' | 'estoque';
type Tipo = 'dinheiro' | 'qtd' | 'custo' | 'fator' | 'sim' | 'pessoa' | 'nada';
/** nome, como mostrar de/para/valor, e se merece atenção do dono. */
export const ACOES: Record<string, [string, Tipo, boolean?]> = {
  'mov.venda': ['Venda', 'qtd'], 'mov.compra': ['Compra', 'qtd'], 'mov.implantacao': ['Estoque inicial', 'qtd'], 'mov.abertura': ['Abertura de embalagem', 'qtd'],
  'mov.cancelamento': ['Volta de venda cancelada', 'qtd'], 'mov.cancelamento_compra': ['Compra cancelada', 'qtd', true], 'mov.devolucao': ['Devolução de cliente', 'qtd'],
  'mov.correcao': ['Saldo corrigido', 'qtd', true], 'mov.ajuste': ['Correção manual', 'qtd', true], 'mov.perda': ['Perda, quebra ou furto', 'qtd', true], 'mov.vencido': ['Descarte por validade', 'qtd', true], 'mov.uso': ['Uso na própria loja', 'qtd', true],
  'mov.bonificacao': ['Bonificação recebida', 'qtd', true], 'mov.inventario': ['Acerto de contagem', 'qtd', true], 'mov.nota_saida': ['Saída com nota avulsa', 'qtd', true], 'mov.nota_cancelada': ['Nota avulsa cancelada', 'qtd'],
  'saldo.direto': ['Saldo alterado sem movimento', 'qtd', true], 'lote.direto': ['Lote alterado sem movimento', 'qtd', true], 'lote.validade': ['Validade do lote alterada', 'nada', true],
  'produto.novo': ['Produto cadastrado', 'dinheiro'], 'produto.preco': ['Preço alterado', 'dinheiro', true], 'produto.atacado': ['Preço de atacado alterado', 'dinheiro', true], 'produto.custo': ['Custo alterado', 'custo'],
  'produto.trava': ['Trava de desconto alterada', 'nada', true], 'produto.minimo': ['Estoque mínimo alterado', 'qtd'], 'produto.ativo': ['Produto ativado ou desativado', 'sim', true], 'produto.controla': ['Controle de estoque ligado ou desligado', 'sim', true], 'produto.nome': ['Nome alterado', 'nada'], 'produto.indicacao': ['Descrição alterada', 'nada'],
  'embalagem.nova': ['Embalagem cadastrada', 'dinheiro'], 'embalagem.preco': ['Preço da embalagem alterado', 'dinheiro', true], 'embalagem.fator': ['Conteúdo da embalagem alterado', 'fator', true],
  'promocao.nova': ['Promoção criada', 'nada', true], 'promocao.excluida': ['Promoção excluída', 'nada'],
  'caixa.abertura': ['Caixa aberto', 'dinheiro'], 'caixa.parcial': ['Fechamento parcial', 'dinheiro'], 'caixa.fechamento': ['Caixa fechado', 'dinheiro'],
  'cx.venda': ['Venda recebida', 'dinheiro'], 'cx.recebimento': ['Conta de cliente recebida', 'dinheiro'], 'cx.sangria': ['Sangria', 'dinheiro', true], 'cx.suprimento': ['Suprimento', 'dinheiro', true], 'cx.devolucao': ['Dinheiro devolvido', 'dinheiro', true],
  'cx.cancelamento': ['Pagamento desfeito', 'dinheiro', true], 'cx.pagamento': ['Conta paga com dinheiro do caixa', 'dinheiro', true],
  'venda.aguardando': ['Venda enviada ao caixa', 'dinheiro'], 'venda.concluida': ['Venda aceita', 'dinheiro'], 'venda.recusada': ['Edição da venda liberada', 'dinheiro'], 'venda.cancelada': ['Venda cancelada', 'dinheiro', true],
  'cx.troca': ['Forma de recebimento trocada', 'dinheiro'], 'venda.pagamento': ['Forma de recebimento trocada', 'nada', true],
  'venda.total': ['Valor da venda alterado', 'dinheiro', true], 'venda.vendedor': ['Vendedor trocado', 'pessoa', true], 'venda.desconto': ['Desconto dado', 'dinheiro', true],
  'conta.valor': ['Valor da conta alterado', 'dinheiro', true], 'conta.vencimento': ['Vencimento alterado', 'nada', true], 'conta.cancelada': ['Conta cancelada', 'dinheiro', true], 'conta.baixa': ['Conta baixada fora do caixa', 'dinheiro'],
  'conta.desconto': ['Desconto em conta', 'dinheiro', true], 'conta.estorno': ['Baixa estornada', 'dinheiro', true],
  'pix.manual': ['Pix aceito sem confirmação do banco', 'dinheiro', true],
};
const ATENCAO = Object.entries(ACOES).filter(([, a]) => a[2]).map(([k]) => k);
const lista = (l: string[]) => l.map((x) => `'${x}'`).join(',');
const EXIGE_ATENCAO = `(t.acao IN (${lista(ATENCAO)}) OR (t.acao IN ('caixa.fechamento','caixa.parcial') AND t.valor <> 0))`;

const dia = (t: string | null) => t?.replace(/\d{4}-\d{2}-\d{2}/g, (d) => dataBr(d)) ?? null;
export type Filtro = { area: Area; de: string; ate: string; usuario?: number | null; atencao?: boolean; limite?: number; custo: boolean; produto_id?: number; /** Só estas ações. */ acoes?: string[]; /** Tudo menos entrada e saída de mercadoria. */ semMovimento?: boolean };
export function lerTrilha(bd: Banco, f: Filtro) {
  const onde = ['t.area = ?', 't.quando BETWEEN ? AND ?'];
  const args: (string | number)[] = [f.area, f.de, `${f.ate} 23:59:59`];
  if (f.usuario) { onde.push('(t.usuario_id = ? OR t.autorizador_id = ?)'); args.push(f.usuario, f.usuario); }
  if (f.atencao) onde.push(EXIGE_ATENCAO);
  if (f.produto_id) { onde.push('t.produto_id = ?'); args.push(f.produto_id); }
  if (f.acoes) onde.push(`t.acao IN (${lista(f.acoes)})`);
  if (f.semMovimento) onde.push(`t.acao NOT LIKE 'mov.%'`);
  if (!f.custo) onde.push(`t.acao <> 'produto.custo'`);
  const pessoas = new Map(bd.todos('SELECT id, nome FROM usuarios').map((u) => [u.id as number, u.nome as string]));
  return bd.todos(`SELECT t.*, p.nome AS produto, p.unidade, k.nome AS caixa_de, c.nome AS cliente, ${EXIGE_ATENCAO} AS atencao FROM trilha t LEFT JOIN produtos p ON p.id = t.produto_id
    LEFT JOIN caixas x ON x.id = t.caixa_id LEFT JOIN usuarios k ON k.id = x.usuario_id LEFT JOIN vendas v ON t.ref_tipo = 'venda' AND v.id = t.ref_id LEFT JOIN clientes c ON c.id = v.cliente_id
    WHERE ${onde.join(' AND ')} ORDER BY t.id DESC ${f.limite ? `LIMIT ${Number(f.limite)}` : ''}`, ...args).map((t): Linha => {
    const [nome, tipo] = ACOES[t.acao] ?? [t.acao, 'nada' as Tipo];
    const ver = (v: number | null) => v === null ? null : tipo === 'dinheiro' ? reais(v) : tipo === 'custo' ? reaisCusto(v) : tipo === 'qtd' || tipo === 'fator' ? `${qtd(v)} ${t.unidade ?? ''}`.trim() : tipo === 'sim' ? (v ? 'Sim' : 'Não') : tipo === 'pessoa' ? pessoas.get(v) ?? '' : null;
    const mais = tipo === 'qtd' && (t.valor ?? 0) > 0 ? '+' : '';
    return {
      id: t.id, quando: t.quando, acao: t.acao, nome, atencao: !!t.atencao, produto_id: t.produto_id, venda_id: t.ref_tipo === 'venda' ? t.ref_id : null, caixa_id: t.caixa_id,
      item: t.produto ?? (t.ref_tipo === 'venda' ? `Venda ${t.ref_id}${t.cliente ? `, ${t.cliente}` : ''}` : t.caixa_de ? `Caixa de ${t.caixa_de}` : null),
      antes: ver(t.de), depois: ver(t.para),
      valor: t.valor === null ? null : t.acao === 'caixa.fechamento' || t.acao === 'caixa.parcial' ? (t.valor ? `${t.valor < 0 ? 'Falta' : 'Sobra'} ${reais(Math.abs(t.valor))}` : 'Certo') : mais + ver(t.valor),
      detalhe: [t.forma && nomeForma(t.forma), dia(t.texto), t.ref_tipo === 'venda' && t.produto ? `Venda ${t.ref_id}` : null].filter(Boolean).join('. ') || null,
      quem: pessoas.get(t.usuario_id) ?? 'Sistema', autorizou: t.autorizador_id && t.autorizador_id !== t.usuario_id ? pessoas.get(t.autorizador_id) ?? null : null,
    };
  });
}

/** Quem mais cancelou, corrigiu, deu desconto... Uma pessoa muito acima das outras é o primeiro sinal de desvio. */
export function porPessoa(bd: Banco, de: string, ate: string) {
  const n = (...a: string[]) => `SUM(t.acao IN (${lista(a)}))`;
  const soma = (cond: string) => `COALESCE(SUM(CASE WHEN ${cond} THEN t.valor END), 0)`;
  return bd.todos(`SELECT u.id, u.nome, ${n('venda.cancelada')} AS cancelamentos, ${soma(`t.acao = 'venda.desconto'`)} AS descontos, ${n('mov.ajuste', 'mov.perda', 'mov.uso', 'mov.vencido', 'mov.bonificacao')} AS correcoes,
      ${n('produto.preco', 'produto.atacado', 'embalagem.preco')} AS precos, -${soma(`t.acao = 'cx.sangria'`)} AS sangrias, ${soma(`t.acao = 'caixa.fechamento'`)} AS diferenca_caixa, ${n('pix.manual')} AS pix_manual, SUM(t.autorizador_id IS NOT NULL AND t.autorizador_id <> t.usuario_id) AS liberados
    FROM trilha t JOIN usuarios u ON u.id = t.usuario_id WHERE t.quando BETWEEN ? AND ? GROUP BY u.id HAVING cancelamentos + descontos + correcoes + precos + sangrias + ABS(diferenca_caixa) + pix_manual + liberados > 0 ORDER BY cancelamentos + correcoes + precos DESC, u.nome`, de, `${ate} 23:59:59`);
}

export type Conferencia = { quando: string; ok: boolean; itens: { nome: string; ok: boolean; detalhe: string }[]; codigo: string | null };
let modelo: Map<string, string> | null = null;
const travas = (bd: Banco) => new Map(bd.todos(`SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND (name LIKE 'tr\\_%' ESCAPE '\\' OR name LIKE 'tv\\_%' ESCAPE '\\')`).map((x) => [x.name as string, x.sql as string]));

/** Procura sinal de que alguém mexeu no banco por fora do sistema. */
export function verificar(bd: Banco): Conferencia {
  const itens: Conferencia['itens'] = [];
  const item = (nome: string, ruins: string[], bom: string) => itens.push({ nome, ok: !ruins.length, detalhe: ruins.length ? ruins.slice(0, 8).join('; ') + (ruins.length > 8 ? `; e mais ${ruins.length - 8}` : '') : bom });

  modelo ??= (() => { const m = new Banco(':memory:'); const t = travas(m); m.fechar(); return t; })();
  const tem = travas(bd);
  item('Proteções do banco', [...modelo].filter(([k, v]) => tem.get(k) !== v).map(([k]) => `proteção ${k} foi retirada ou trocada`), `${modelo.size} proteções no lugar`);

  let anterior: string | null = null;
  let n = 0;
  let quebra: string | null = null;
  for (const t of bd.con.prepare('SELECT * FROM trilha ORDER BY id').iterate() as Iterable<Linha>) {
    n++;
    if (!quebra && (t.id !== n || t.elo !== elo([anterior, t.id, t.quando, t.area, t.acao, t.produto_id, t.caixa_id, t.ref_tipo, t.ref_id, t.de, t.para, t.valor, t.forma, t.texto, t.usuario_id, t.autorizador_id]))) quebra = `o registro ${t.id}, de ${t.quando}, não encaixa no anterior`;
    anterior = t.elo;
  }
  const ultimo = bd.valor<number | undefined>(`SELECT seq FROM sqlite_sequence WHERE name = 'trilha'`) ?? 0;
  if (!quebra && ultimo !== n) quebra = `faltam registros no fim da trilha (${n} de ${ultimo})`;
  item('Corrente de registros', quebra ? [quebra] : [], `${n} registros em sequência`);

  const ini = lerNota<{ movimentos: number; caixa_movimentos: number; trilha?: number }>(bd, 'trilha_inicio') ?? { movimentos: 0, caixa_movimentos: 0 };
  const conta = (tab: 'movimentos' | 'caixa_movimentos', campo: string, pre: string, nome: string) => {
    const a = bd.um(`SELECT COUNT(*) AS n, COALESCE(SUM(${campo}), 0) AS s FROM ${tab} WHERE id > ?`, ini[tab])!;
    const b = bd.um(`SELECT COUNT(*) AS n, COALESCE(SUM(valor), 0) AS s FROM trilha WHERE acao LIKE '${pre}.%' AND id > ?`, ini.trilha ?? 0)!;
    // Juntar cadastros repetidos converte quantidades de saco em quilo: ali só a contagem de linhas vale.
    return a.n !== b.n || (tab === 'caixa_movimentos' && a.s !== b.s) ? [`${nome}: ${a.n} lançamentos, mas a trilha tem ${b.n}`] : [];
  };
  item('Lançamentos do estoque e do caixa', [...conta('movimentos', 'quantidade', 'mov', 'estoque'), ...conta('caixa_movimentos', 'valor', 'cx', 'caixa')], 'todos têm registro na trilha');

  item('Saldo dos produtos', bd.todos(`SELECT p.nome, p.unidade, p.estoque, COALESCE(m.s, 0) AS s FROM produtos p LEFT JOIN (SELECT produto_id, SUM(quantidade) AS s FROM movimentos GROUP BY produto_id) m ON m.produto_id = p.id WHERE p.estoque <> COALESCE(m.s, 0)`)
    .map((p) => `${p.nome}: saldo ${qtd(p.estoque)}, mas os movimentos somam ${qtd(p.s)} ${p.unidade}`), 'cada saldo é igual à soma dos movimentos');
  item('Lotes', bd.todos(`SELECT p.nome, p.estoque, COALESCE(l.s, 0) AS s FROM produtos p LEFT JOIN (SELECT produto_id, SUM(quantidade) AS s FROM lotes GROUP BY produto_id) l ON l.produto_id = p.id WHERE p.controla_lote = 1 AND p.ativo = 1 AND p.estoque <> COALESCE(l.s, 0)`)
    .map((p) => `${p.nome}: saldo ${qtd(p.estoque)}, mas os lotes somam ${qtd(p.s)}`), 'os lotes somam o saldo');
  item('Preços', bd.todos(`SELECT p.nome, p.preco, t.para FROM produtos p JOIN trilha t ON t.id = (SELECT MAX(id) FROM trilha WHERE produto_id = p.id AND acao IN ('produto.preco','produto.novo')) WHERE p.preco IS NOT t.para`)
    .map((p) => `${p.nome}: está a ${reais(p.preco)}, mas o último preço registrado é ${reais(p.para)}`), 'nenhum preço mudou sem registro');
  item('Caixas fechados', bd.todos(`SELECT x.id, x.fechado_em, x.esperado, x.abertura, u.nome FROM caixas x JOIN usuarios u ON u.id = x.usuario_id WHERE x.fechado_em IS NOT NULL AND x.esperado IS NOT NULL`).filter((x) => {
    const soma: Record<string, number> = { dinheiro: x.abertura };
    for (const m of bd.todos('SELECT forma, SUM(valor) AS v FROM caixa_movimentos WHERE caixa_id = ? GROUP BY forma', x.id)) soma[m.forma] = (soma[m.forma] ?? 0) + m.v;
    const e = JSON.parse(x.esperado) as Record<string, number>;
    return [...new Set([...Object.keys(e), ...Object.keys(soma)])].some((f) => (e[f] ?? 0) !== (soma[f] ?? 0));
  }).map((x) => `caixa de ${x.nome} fechado em ${x.fechado_em}`), 'os valores fechados não mudaram');

  const r = { quando: agora(), ok: itens.every((i) => i.ok), itens, codigo: anterior };
  gravarNota(bd, 'seguranca_conferencia', r);
  return r;
}
export const ultimaConferencia = (bd: Banco) => lerNota<Conferencia>(bd, 'seguranca_conferencia');
export const conferidoHoje = (bd: Banco) => ultimaConferencia(bd)?.quando.slice(0, 10) === hoje();
