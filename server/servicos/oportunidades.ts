import { diasEntre, margemDe, precoPorMargem, somaDias } from '../../shared/numeros.ts';
import type { Banco, Linha } from '../banco.ts';
import { lerConfig } from '../config.ts';
import { agora, type Contexto, Erro, hoje, naoAchou } from '../nucleo.ts';
import { embalagensDe, mudarPreco } from './compras.ts';
import { promocaoVigente } from './vendas.ts';

/* Dois avisos para o dono: preço que deixa pouca margem e mercadoria que não sai da prateleira. */
export type MargemBaixa = { id: number; nome: string; onde: 'produto' | 'atacado' | 'embalagem'; embalagem_id: number | null; rotulo: string; unidade: string; preco: number; custo4: number; margem: number; sugerido: number };
export type Parado = { id: number; nome: string; unidade: string; categoria: string | null; estoque: number; preco: number; custo4: number; valor: number; ultima_venda: string | null; dias: number; validade: string | null; desconto: number };

const dispensados = (bd: Banco, tipo: string) => new Set(bd.todos('SELECT produto_id FROM avisos_dispensados WHERE tipo = ? AND ate >= ?', tipo, hoje()).map((x) => x.produto_id as number));
/** O custo da última compra é quanto custa repor. Sem compra, vale o custo médio. */
const custoDe = (p: Linha) => (p.ultimo_custo4 || p.custo4) as number;
/** Todos os preços do produto: o normal, o de atacado e o de cada embalagem com preço próprio. */
function precos(bd: Banco, p: Linha): Omit<MargemBaixa, 'margem' | 'sugerido'>[] {
  const custo = custoDe(p), base = { id: p.id, nome: p.nome };
  return [
    { ...base, onde: 'produto', embalagem_id: null, rotulo: `Por ${p.unidade}`, unidade: p.unidade, preco: p.preco, custo4: custo },
    ...(p.preco_atacado ? [{ ...base, onde: 'atacado' as const, embalagem_id: null, rotulo: 'Atacado', unidade: p.unidade, preco: p.preco_atacado as number, custo4: custo }] : []),
    ...embalagensDe(bd, p.id).filter((e) => e.preco !== null).map((e) => ({ ...base, onde: 'embalagem' as const, embalagem_id: e.id, rotulo: e.nome, unidade: e.unidade, preco: e.preco!, custo4: Math.round((custo * e.fator) / 1000) })),
  ];
}

export function margensBaixas(bd: Banco): MargemBaixa[] {
  const min = lerConfig(bd).estoque.margem_minima;
  if (!min) return [];
  const fora = dispensados(bd, 'margem');
  return bd.todos(`SELECT p.*, COALESCE(p.margem, c.margem) AS desejada FROM produtos p LEFT JOIN categorias c ON c.id = p.categoria_id WHERE p.ativo = 1 AND p.preco > 0 AND (p.ultimo_custo4 > 0 OR p.custo4 > 0)`)
    .filter((p) => !fora.has(p.id)).flatMap((p) => precos(bd, p).map((x) => ({ ...x, margem: margemDe(x.preco, x.custo4), sugerido: precoPorMargem(x.custo4, Math.max(p.desejada ?? 0, min)) })))
    .filter((x) => x.margem < min).sort((a, b) => a.margem - b.margem);
}

/** Quanto dá para baixar sem vender no prejuízo: sobra pelo menos metade da margem mínima em todos os tamanhos. */
function descontoPossivel(bd: Banco, p: Linha, dias: number, limite: number, min: number) {
  const quero = dias >= limite * 3 ? 2000 : dias >= limite * 2 ? 1500 : 1000;
  const teto = Math.min(...precos(bd, p).filter((x) => x.custo4 > 0).map((x) => Math.floor((1 - precoPorMargem(x.custo4, Math.floor(min / 2)) / x.preco) * 100) * 100), quero);
  return teto >= 300 ? teto : 0;
}
export function parados(bd: Banco, produto_id?: number): Parado[] {
  const cfg = lerConfig(bd).estoque, limite = cfg.dias_parado;
  if (!limite) return [];
  const h = hoje(), corte = somaDias(h, -limite), fora = dispensados(bd, 'parado');
  // Mercadoria que acabou de chegar ainda não teve chance de vender: conta do que for mais recente, a última saída ou a última entrada.
  return bd.todos(`SELECT p.*, c.nome AS categoria, m.saiu, m.entrou, (SELECT MIN(validade) FROM lotes l WHERE l.produto_id = p.id AND l.quantidade > 0 AND l.validade >= ?) AS validade
      FROM produtos p LEFT JOIN categorias c ON c.id = p.categoria_id JOIN (SELECT produto_id, MAX(CASE WHEN quantidade < 0 AND tipo IN ('venda','abertura') THEN quando END) AS saiu, MAX(CASE WHEN quantidade > 0 AND tipo IN ('compra','implantacao','bonificacao') THEN quando END) AS entrou FROM movimentos GROUP BY produto_id) m ON m.produto_id = p.id
      WHERE p.ativo = 1 AND p.controla_estoque = 1 AND p.estoque > 0 AND p.preco > 0 AND COALESCE(m.saiu, '') < ? AND COALESCE(m.entrou, '') < ? ${produto_id ? `AND p.id = ${Number(produto_id)}` : ''}`, h, corte, corte)
    .filter((p) => !fora.has(p.id) && !promocaoVigente(bd, p)).map((p): Parado => {
      const dias = diasEntre([p.saiu, p.entrou].filter(Boolean).sort().at(-1)!.slice(0, 10), h);
      return { id: p.id, nome: p.nome, unidade: p.unidade, categoria: p.categoria, estoque: p.estoque, preco: p.preco, custo4: custoDe(p), valor: Math.round((p.estoque * p.custo4) / 100_000), ultima_venda: p.saiu, dias, validade: p.validade, desconto: descontoPossivel(bd, p, dias, limite, cfg.margem_minima) };
    }).sort((a, b) => b.valor - a.valor);
}

/** O painel pergunta a cada minuto em cada computador: a conta fica guardada por um minuto. */
const conta = new WeakMap<Banco, { ate: number; n: number }>();
export function quantosAvisos(bd: Banco) {
  const k = conta.get(bd);
  if (k && k.ate > Date.now()) return k.n;
  const n = new Set([...margensBaixas(bd), ...parados(bd)].map((x) => x.id)).size;
  conta.set(bd, { ate: Date.now() + 60_000, n });
  return n;
}
export const refazerConta = (bd: Banco) => { conta.delete(bd); };

export function mudarPrecoDe(c: Contexto, id: number, d: { preco: number; onde: MargemBaixa['onde']; embalagem_id?: number | null }) {
  c.exigir('produtos.preco', 'Mudar o valor de venda precisa de autorização.');
  c.bd.transacao(() => {
    const p = c.bd.um('SELECT * FROM produtos WHERE id = ?', id);
    if (!p) throw naoAchou('Produto');
    if (d.onde === 'produto') mudarPreco(c, id, d.preco, 'Aviso de margem baixa');
    else if (d.onde === 'atacado') {
      if (d.preco > p.preco) throw new Erro('O preço de atacado não pode passar do preço normal. Mude o preço normal primeiro.');
      c.bd.atualizar('produtos', id, { preco_atacado: d.preco, atualizado_em: agora() });
      c.auditar('produto.preco', 'produto', id, { de: p.preco_atacado, para: d.preco, origem: 'Atacado, aviso de margem baixa' });
    } else {
      const e = c.bd.um('SELECT * FROM produto_embalagens WHERE id = ? AND produto_id = ? AND ativo = 1', d.embalagem_id ?? 0, id);
      if (!e) throw naoAchou('Embalagem');
      c.bd.atualizar('produto_embalagens', e.id, { preco: d.preco });
      c.auditar('produto.preco', 'produto', id, { de: e.preco, para: d.preco, origem: `${e.nome}, aviso de margem baixa` });
    }
  });
  refazerConta(c.bd);
}
export function dispensar(c: Contexto, id: number, tipo: 'margem' | 'parado') {
  c.exigir('produtos.editar');
  if (!c.bd.um('SELECT 1 FROM produtos WHERE id = ?', id)) throw naoAchou('Produto');
  c.bd.exec('INSERT INTO avisos_dispensados (produto_id, tipo, ate, quando, usuario_id) VALUES (?,?,?,?,?) ON CONFLICT(produto_id, tipo) DO UPDATE SET ate = excluded.ate, quando = excluded.quando, usuario_id = excluded.usuario_id', id, tipo, somaDias(hoje(), 30), agora(), c.usuario.id);
  c.auditar('aviso.dispensado', 'produto', id, { aviso: tipo === 'margem' ? 'margem baixa' : 'produto parado', dias: 30 });
  refazerConta(c.bd);
}
/** Cria as promoções sugeridas. A conta é refeita aqui: o preço ou o custo pode ter mudado desde que a tela abriu. */
export function criarPromocoes(c: Contexto, ids: number[], dias: number) {
  c.exigir('produtos.editar');
  const r = c.bd.transacao(() => {
    let feitas = 0;
    for (const id of new Set(ids)) {
      const p = parados(c.bd, id)[0];
      if (!p?.desconto) continue;
      const d = { nome: `Oferta ${p.nome}`.slice(0, 120), produto_id: id, categoria_id: null, tipo: 'percentual', valor: p.desconto, inicio: hoje(), fim: somaDias(hoje(), dias), ativo: 1 };
      c.auditar('promocao.criar', 'promocao', c.bd.inserir('promocoes', d), d);
      feitas++;
    }
    return { feitas };
  });
  refazerConta(c.bd);
  return r;
}
