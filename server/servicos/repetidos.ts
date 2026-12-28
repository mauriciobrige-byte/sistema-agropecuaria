import { nomeBase, nomeEmbalagem, nomeLimpo, tamanhoDe } from '../../shared/repetidos.ts';
import { type Embalagem, UNIDADES, UNIDADES_FRACIONADAS } from '../../shared/regras.ts';
import { qtd, reais } from '../../shared/numeros.ts';
import { type Banco, type Linha, normaliza } from '../banco.ts';
import { agora, type Contexto, Erro, naoAchou } from '../nucleo.ts';
import { embalagensDe, salvarProduto } from './compras.ts';

type Item = { id: number; fator: number; nome?: string | null };
export type Juncao = { principal: { id?: number | null; nome?: string | null; unidade?: string; preco?: number }; itens: Item[] };

/** Acha o produto por um código de cadastro que foi juntado a outro. O tamanho antigo vira a embalagem certa. */
export function porCodigoAntigo(bd: Banco, codigo: string, campo: 'qualquer' | 'ean' | 'balanca' = 'qualquer'): { produto: Linha; embalagem_id?: number; fator: number } | null {
  const onde = campo === 'balanca' ? 'd.codigo_balanca = ?1' : campo === 'ean' ? 'd.ean = ?1' : '(d.ean = ?1 OR d.codigo = ?1)';
  const a = bd.um(`SELECT d.unido_id AS id, d.unido_fator AS fator FROM produtos d JOIN produtos p ON p.id = d.unido_id WHERE ${onde} AND p.ativo = 1`, codigo)
    ?? (campo === 'balanca' ? undefined : bd.um('SELECT d.unido_id AS id, ROUND(e.fator * d.unido_fator / 1000.0) AS fator FROM produto_embalagens e JOIN produtos d ON d.id = e.produto_id JOIN produtos p ON p.id = d.unido_id WHERE e.ean = ? AND p.ativo = 1', codigo));
  if (!a) return null;
  const produto = bd.um('SELECT * FROM produtos WHERE id = ?', a.id)!;
  if (a.fator === 1000) return { produto, fator: 1000 };
  // Se alguém tirou aquele tamanho do cadastro, o código não pode virar "1 kg solto".
  const e = embalagensDe(bd, a.id).find((x) => x.fator === a.fator);
  return e ? { produto, embalagem_id: e.id, fator: e.fator } : null;
}

const COLUNAS = 'id, codigo, nome, unidade, fracionado, preco, estoque, exige_receita, granel_origem_id, granel_fator, controla_estoque, ean';
const unidadeKg = (p: Linha) => p.unidade === 'KG';

/** Sugere quem fica e quanto cabe em cada um. A pessoa confere antes de juntar. */
export function sugerir(l: Linha[]) {
  const tam = new Map(l.map((p) => [p.id, unidadeKg(p) ? null : tamanhoDe(p.nome)]));
  const tamanhos = new Set([...tam.values()].map((t) => t?.fator ?? 1000));
  const emKg = [...tam.values()].some((t) => t?.tipo === 'kg') || l.some(unidadeKg);
  // Mesmo tamanho em todos: é o mesmo cadastro digitado duas vezes.
  const iguais = tamanhos.size === 1 && !l.some((p) => p.granel_origem_id);
  const solto = iguais ? l[0] : l.find((p) => (emKg ? unidadeKg(p) : !tam.get(p.id) && p.unidade === 'UN')) ?? (emKg ? undefined : l.find((p) => !tam.get(p.id)));
  const base = solto?.unidade ?? (emKg ? 'KG' : 'UN');
  const fator = (p: Linha) => {
    if (iguais || p.id === solto?.id) return 1000;
    const granel = l.find((g) => g.granel_origem_id === p.id && g.granel_fator);
    return granel?.granel_fator ?? tam.get(p.id)?.fator ?? (p.unidade === base ? 1000 : null);
  };
  const itens = l.map((p) => { const f = fator(p) as number | null; return { ...p, fator: f, embalagem: f && f !== 1000 ? nomeEmbalagem(p.nome, p.unidade, f, base) : null }; });
  // Sem um cadastro solto, o preço por kg sugerido é o do menor tamanho, que costuma ser o mais caro por quilo.
  const menor = itens.filter((p) => p.fator).sort((a, b) => a.fator! - b.fator!)[0] as (Linha & { fator: number }) | undefined;
  return { principal_id: (solto?.id ?? null) as number | null, novo: { nome: nomeLimpo(l[0]?.nome ?? ''), unidade: base as string, preco: menor ? Math.round((menor.preco * 1000) / menor.fator) : 0 }, itens };
}

export function repetidos(bd: Banco) {
  const g = new Map<string, Linha[]>();
  const l = bd.todos(`SELECT ${COLUNAS} FROM produtos WHERE ativo = 1 ORDER BY estoque > 0 DESC, id`);
  const porId = new Map(l.map((p) => [p.id, p]));
  for (const p of l) {
    // O granel ligado a um saco é o mesmo produto, mesmo com outro nome.
    const base = nomeBase((porId.get(p.granel_origem_id) ?? p).nome);
    if (base.length < 3) continue;
    const k = `${base}|${p.exige_receita}|${p.controla_estoque}`;
    g.set(k, [...(g.get(k) ?? []), p]);
  }
  return [...g.values()].filter((x) => x.length > 1).map((x) => ({ nome: nomeLimpo(x[0]!.nome) || x[0]!.nome, ...sugerir(x) })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}
/** Aviso no cadastro novo: já existe este produto em outro tamanho. */
export function parecido(bd: Banco, nome: string) {
  const base = nomeBase(nome);
  if (base.length < 3) return null;
  return bd.todos('SELECT id, nome, unidade FROM produtos WHERE ativo = 1').find((p) => nomeBase(p.nome) === base) ?? null;
}
export const paraJuntar = (bd: Banco, ids: number[]) => {
  const l = ids.map((id) => bd.um(`SELECT ${COLUNAS} FROM produtos WHERE id = ? AND ativo = 1`, id)).filter((x) => !!x);
  if (l.length < 2) throw new Erro('Escolha pelo menos dois produtos ativos.');
  return { nome: nomeLimpo(l[0]!.nome) || l[0]!.nome, ...sugerir(l) };
};

const CANCELA = Symbol();
/** Junta os cadastros em um só. Com `simular`, faz tudo, conta o resultado e desfaz. */
export const juntar = (c: Contexto, d: Juncao, simular: boolean) => c.bd.destravar(() => juntarTudo(c, d, simular));
function juntarTudo(c: Contexto, d: Juncao, simular: boolean) {
  c.exigir('produtos.editar');
  if (!simular) c.exigir('estoque.ajustar', 'Juntar cadastros muda o estoque dos produtos.');
  let r!: ReturnType<typeof executar>;
  if (!simular) c.bd.backup(agora().replace(/\D/g, '').slice(0, 12), 'antes-de-juntar', 10);
  try {
    c.bd.transacao(() => {
      r = executar(c, d);
      if (simular) throw CANCELA;
    });
  } catch (e) {
    if (e !== CANCELA) throw e;
  }
  return r;
}

const COMPLETA = ['categoria_id', 'marca', 'margem', 'local', 'registro_mapa', 'principio_ativo', 'classe', 'carencia', 'indicacao', 'ciclo_dias', 'ciclo_texto', 'ncm', 'cest', 'perfil_fiscal_id', 'ibscbs_classificacao'];

function executar(c: Contexto, d: Juncao) {
  const bd = c.bd;
  const ids = d.itens.map((i) => i.id).filter((id) => id !== d.principal.id);
  if (new Set(ids).size !== ids.length) throw new Erro('Há um produto repetido na lista.');
  if (ids.length < (d.principal.id ? 1 : 2)) throw new Erro('Escolha pelo menos dois produtos para juntar.');
  const ler = (id: number) => {
    const p = bd.um('SELECT * FROM produtos WHERE id = ?', id);
    if (!p) throw naoAchou('Produto');
    if (p.unido_id) throw new Erro(`"${p.nome}" já foi juntado a outro cadastro.`);
    return p;
  };
  const velhos = ids.map(ler);
  let id = d.principal.id ?? 0;
  if (!id) {
    if (!d.principal.nome?.trim() || !d.principal.preco) throw new Erro('Informe o nome e o preço do cadastro que vai ficar.');
    const v = velhos[0]!;
    const un = d.principal.unidade ?? 'KG';
    id = salvarProduto(c, { ...Object.fromEntries([...COMPLETA, 'origem', 'exige_receita', 'controla_estoque', 'controla_lote'].map((k) => [k, v[k]])), margem: null, nome: d.principal.nome.trim(), unidade: un, preco: d.principal.preco, fracionado: UNIDADES_FRACIONADAS.includes(un) ? 1 : 0 });
  }
  const p = ler(id);
  if (!p.ativo) throw new Erro(`"${p.nome}" está inativo. Escolha outro cadastro para ficar.`);
  // "Ração X (granel)" deixa de ser só o granel: o nome pode perder o tamanho.
  if (d.principal.id && d.principal.nome?.trim()) p.nome = d.principal.nome.trim();
  const avisos: string[] = [];
  const todos = [p, ...velhos];
  const marcas = todos.map(() => '?').join(',');
  const tids = todos.map((x) => x.id);

  // Nada pela metade: o que está em andamento precisa ser resolvido antes.
  const inv = bd.um(`SELECT p.nome FROM inventario_itens i JOIN inventarios n ON n.id = i.inventario_id AND n.status = 'aberto' JOIN produtos p ON p.id = i.produto_id WHERE i.produto_id IN (${marcas})`, ...tids);
  if (inv) throw new Erro(`"${inv.nome}" já foi contado em um inventário aberto. Conclua o inventário antes de juntar.`);
  const dif = bd.um(`SELECT p.nome FROM conferencias x JOIN produtos p ON p.id = x.produto_id WHERE x.status IN ('analise','recontar') AND x.produto_id IN (${marcas})`, ...tids);
  if (dif) throw new Erro(`"${dif.nome}" tem uma diferença de estoque em análise na Conferência. Resolva a diferença antes de juntar.`);
  const fora = bd.um(`SELECT g.nome, s.nome AS saco FROM produtos g JOIN produtos s ON s.id = g.granel_origem_id WHERE g.ativo = 1 AND s.id IN (${velhos.map(() => '?').join(',')}) AND g.id NOT IN (${marcas})`, ...ids, ...tids);
  if (fora) throw new Erro(`"${fora.nome}" é o granel de "${fora.saco}". Inclua esse cadastro também.`);

  for (const v of velhos) {
    if (v.granel_origem_id && !tids.includes(v.granel_origem_id)) throw new Erro(`"${v.nome}" abre sacos de "${bd.valor('SELECT nome FROM produtos WHERE id = ?', v.granel_origem_id)}". Inclua esse cadastro também.`);
    const fator = d.itens.find((i) => i.id === v.id)!.fator;
    if (!(fator > 0)) throw new Erro(`Informe quantos ${p.unidade} tem em "${v.nome}".`);
    if (v.exige_receita !== p.exige_receita) throw new Erro(`"${v.nome}" e "${p.nome}" têm exigência de receita diferente. Acerte o cadastro antes de juntar.`);
    if (v.controla_estoque !== p.controla_estoque) throw new Erro(`Só um entre "${v.nome}" e "${p.nome}" controla estoque. Acerte o cadastro antes de juntar.`);
    if (!p.fracionado && (v.fracionado || fator % 1000)) throw new Erro(`"${p.nome}" é vendido inteiro. Deixe como principal o que é vendido por KG.`);
    if (v.ncm && p.ncm && v.ncm !== p.ncm) avisos.push(`${v.nome} tem NCM ${v.ncm}. Fica o NCM ${p.ncm}, de ${p.nome}.`);
    if (v.estoque < 0) avisos.push(`${v.nome} está com estoque negativo (${qtd(v.estoque)} ${v.unidade}), que entra na soma.`);
  }

  const lote = todos.some((x) => x.controla_lote);
  const antes = todos.map((x) => ({ id: x.id, nome: x.nome, estoque: x.estoque, unidade: x.unidade }));
  let valor = Math.max(0, p.estoque) * p.custo4;
  let base = Math.max(0, p.estoque);
  const completa: Linha = {};
  let min = p.estoque_min;
  let max = p.estoque_max;

  for (const v of velhos) {
    const { fator, nome } = d.itens.find((i) => i.id === v.id)!;
    const q = (col: string) => `CAST(ROUND(${col} * ${fator} / 1000.0) AS INTEGER)`;
    const cu = (col: string) => `CAST(ROUND(${col} * 1000.0 / ${fator}) AS INTEGER)`;
    if (v.estoque > 0) {
      valor += v.estoque * v.custo4;
      base += Math.round((v.estoque * fator) / 1000);
    }
    min += Math.round((v.estoque_min * fator) / 1000);
    if (max && v.estoque_max) max += Math.round((v.estoque_max * fator) / 1000);
    for (const k of COMPLETA) if ((p[k] ?? completa[k]) == null && v[k] != null) completa[k] = v[k];
    if (v.favorito) completa.favorito = 1;

    // Embalagens: a do próprio cadastro antigo e as que ele já tinha.
    const garantir = (f: number, x: { nome: string; unidade: string; preco: number | null; ean: string | null }): Embalagem | null => {
      if (f === 1000) return null;
      const es = embalagensDe(bd, id);
      const e = es.find((y) => y.fator === f);
      if (e) {
        if (!e.ean && x.ean) bd.atualizar('produto_embalagens', e.id, { ean: x.ean });
        const preco = e.preco ?? Math.round((p.preco * e.fator) / 1000);
        if (x.preco && x.preco !== preco) avisos.push(`${x.nome} estava a ${reais(x.preco)} em ${v.nome}. Fica ${reais(preco)}.`);
        return embalagensDe(bd, id).find((y) => y.id === e.id)!;
      }
      if (es.some((y) => normaliza(y.nome) === normaliza(x.nome))) throw new Erro(`Já existe a embalagem “${x.nome}” com outra quantidade. Dê outro nome para ${v.nome}.`);
      const novo = bd.inserir('produto_embalagens', { produto_id: id, nome: x.nome, unidade: x.unidade, fator: f, preco: x.preco || null, ean: x.ean });
      return embalagensDe(bd, id).find((y) => y.id === novo)!;
    };
    const un = v.unidade === p.unidade || !(UNIDADES as readonly string[]).includes(v.unidade) ? (p.unidade === 'KG' ? 'SC' : 'CX') : v.unidade;
    bd.atualizar('produtos', v.id, { ean: null, codigo_balanca: null });
    const emb = garantir(fator, { nome: nome?.trim() || nomeEmbalagem(v.nome, v.unidade, fator, p.unidade), unidade: un, preco: v.preco, ean: v.ean });
    if (!emb && v.preco !== p.preco) avisos.push(`${v.nome} estava a ${reais(v.preco)}. Fica o preço de ${p.nome}: ${reais(p.preco)}.`);
    if (v.preco_atacado) avisos.push(`O preço de atacado de ${v.nome} não passa para o cadastro que fica.`);
    // O código de barras que não couber no cadastro que fica continua guardado no antigo e segue valendo no leitor.
    const eanUsado = emb ? emb.ean === v.ean : !p.ean && !completa.ean && !!v.ean && ((completa.ean = v.ean), true);
    const balancaUsada = !emb && !p.codigo_balanca && !completa.codigo_balanca && !!v.codigo_balanca && ((completa.codigo_balanca = v.codigo_balanca), true);
    const troca = new Map<number, Embalagem | null>();
    for (const e of embalagensDe(bd, v.id)) {
      bd.atualizar('produto_embalagens', e.id, { ativo: 0, ean: null });
      const nova = garantir(Math.round((e.fator * fator) / 1000), { ...e, preco: e.preco ?? Math.round((v.preco * e.fator) / 1000) });
      if (e.ean && nova?.ean !== e.ean) bd.atualizar('produto_embalagens', e.id, { ean: e.ean });
      troca.set(e.id, nova);
    }

    // Vendas, orçamentos e devoluções: a quantidade passa para a unidade do que fica; o valor cobrado não muda.
    const vendidos = new Set<number>();
    for (const i of bd.todos('SELECT * FROM venda_itens WHERE produto_id = ?', v.id)) {
      vendidos.add(i.id);
      const quantidade = Math.round((i.quantidade * fator) / 1000);
      let como: Linha = { emb_fator: i.emb_fator && Math.round((i.emb_fator * fator) / 1000), embalagem_id: i.embalagem_id && (troca.get(i.embalagem_id)?.id ?? null) };
      if (!i.emb_fator && emb) {
        como = i.quantidade % 1000 === 0
          ? { embalagem_id: emb.id, emb_nome: emb.nome, emb_unidade: emb.unidade, emb_fator: fator, nome: p.nome }
          : { nome: p.nome, preco: Math.round((i.preco * 1000) / fator), preco_tabela: Math.round((i.preco_tabela * 1000) / fator) };
      }
      bd.atualizar('venda_itens', i.id, { ...como, produto_id: id, unidade: p.unidade, quantidade, devolvido: Math.round((i.devolvido * fator) / 1000), custo4: Math.round((i.custo4 * 1000) / fator) });
      for (const x of bd.todos('SELECT id, itens FROM devolucoes WHERE venda_id = ?', i.venda_id)) {
        const itens = (JSON.parse(x.itens) as Linha[]).map((y) => (y.item_id === i.id ? { ...y, produto_id: id, unidade: p.unidade, quantidade: Math.round((y.quantidade * fator) / 1000), nome: como.nome ?? y.nome, emb_nome: como.emb_nome ?? y.emb_nome, emb_unidade: como.emb_unidade ?? y.emb_unidade, emb_fator: como.emb_fator ?? null } : y));
        bd.atualizar('devolucoes', x.id, { itens: JSON.stringify(itens) });
      }
      bd.exec(`UPDATE venda_item_lotes SET quantidade = ${q('quantidade')}, devolvido = ${q('devolvido')} WHERE item_id = ?`, i.id);
    }

    // Lotes: o mesmo lote do saco e do granel vira um só.
    const lotes = new Map<number, number>();
    for (const l of bd.todos('SELECT * FROM lotes WHERE produto_id = ?', v.id)) {
      const quantidade = Math.round((l.quantidade * fator) / 1000);
      const igual = bd.um('SELECT * FROM lotes WHERE produto_id = ? AND lote = ?', id, l.lote);
      if (igual && (!igual.validade || !l.validade || igual.validade === l.validade)) {
        bd.atualizar('lotes', igual.id, { quantidade: igual.quantidade + quantidade, validade: igual.validade ?? l.validade });
        bd.atualizar('lotes', l.id, { quantidade: 0 });
        lotes.set(l.id, igual.id);
        for (const t of ['venda_item_lotes', 'movimentos', 'compra_itens']) bd.exec(`UPDATE ${t} SET lote_id = ? WHERE lote_id = ?`, igual.id, l.id);
      } else bd.atualizar('lotes', l.id, { produto_id: id, quantidade, ...(igual ? { lote: `${l.lote} (${v.codigo})` } : {}) });
    }
    for (const n of bd.todos('SELECT id, dados FROM notas WHERE dados IS NOT NULL')) {
      const x = JSON.parse(n.dados);
      if (!x.itens?.some((i: Linha) => i.produto_id === v.id)) continue;
      x.itens = x.itens.map((i: Linha) => (i.produto_id !== v.id ? i : { ...i, produto_id: id, quantidade: Math.round((i.quantidade * fator) / 1000), partes: i.partes?.map((y: Linha) => ({ lote_id: lotes.get(y.lote_id) ?? y.lote_id, quantidade: Math.round((y.quantidade * fator) / 1000) })) }));
      bd.atualizar('notas', n.id, { dados: JSON.stringify(x) });
    }

    bd.exec(`UPDATE movimentos SET produto_id = ?, quantidade = ${q('quantidade')}, custo4 = ${cu('custo4')} WHERE produto_id = ?`, id, v.id);
    bd.exec(`UPDATE compra_itens SET produto_id = ?, quantidade = ${q('quantidade')}, custo4 = ${cu('custo4')} WHERE produto_id = ?`, id, v.id);
    bd.exec(`UPDATE fornecedor_produtos SET produto_id = ?, fator = ${q('fator')}, ultimo_custo4 = ${cu('ultimo_custo4')} WHERE produto_id = ?`, id, v.id);
    bd.exec('UPDATE lembretes SET produto_id = ? WHERE produto_id = ?', id, v.id);
    for (const x of bd.todos('SELECT * FROM pedidos_estoque WHERE produto_id = ?', v.id)) {
      const quantidade = Math.round((x.quantidade * fator) / 1000);
      const vivo = ['sinalizado', 'pedido'].includes(x.status) && bd.um(`SELECT * FROM pedidos_estoque WHERE produto_id = ? AND status IN ('sinalizado','pedido')`, id);
      if (vivo) {
        bd.atualizar('pedidos_estoque', vivo.id, { quantidade: vivo.quantidade + quantidade, urgente: Math.max(vivo.urgente, x.urgente) });
        bd.atualizar('pedidos_estoque', x.id, { status: 'cancelado', fechado_em: agora() });
      } else bd.atualizar('pedidos_estoque', x.id, { produto_id: id, quantidade });
    }
    for (const m of bd.todos('SELECT id, nome FROM promocoes WHERE produto_id = ? AND ativo = 1 AND fim >= ?', v.id, agora().slice(0, 10))) {
      bd.atualizar('promocoes', m.id, { ativo: 0 });
      avisos.push(`A promoção “${m.nome}”, de ${v.nome}, termina. Crie outra no cadastro que fica, se quiser.`);
    }
    // O que já tinha sido juntado ao antigo passa a apontar para o que fica.
    bd.exec(`UPDATE produtos SET unido_id = ?, unido_fator = ${q('unido_fator')} WHERE unido_id = ?`, id, v.id);
    bd.atualizar('produtos', v.id, { ativo: 0, favorito: 0, estoque: 0, estoque_min: 0, granel_origem_id: null, granel_fator: null, unido_id: id, unido_fator: fator, ean: eanUsado ? null : v.ean, codigo_balanca: balancaUsada ? null : v.codigo_balanca, atualizado_em: agora() });
  }

  bd.exec(`UPDATE conferencias SET status = 'retirado', fechada_em = ?, fechada_por = ?, obs = 'Cadastros juntados' WHERE status = 'pendente' AND produto_id IN (${marcas})`, agora(), c.usuario.id, ...tids);
  // O saldo é a soma das movimentações, refeita na ordem em que aconteceram.
  bd.exec('UPDATE movimentos SET saldo = s.saldo FROM (SELECT id, SUM(quantidade) OVER (ORDER BY id) AS saldo FROM movimentos WHERE produto_id = ?) s WHERE s.id = movimentos.id', id);
  const estoque = (bd.valor('SELECT COALESCE(SUM(quantidade), 0) FROM movimentos WHERE produto_id = ?', id) ?? 0) as number;
  if (lote) {
    const sobra = estoque - ((bd.valor('SELECT COALESCE(SUM(quantidade), 0) FROM lotes WHERE produto_id = ?', id) ?? 0) as number);
    if (sobra < 0) throw new Erro('Há estoque negativo entre estes cadastros. Acerte o estoque antes de juntar.');
    if (sobra > 0) {
      const l = bd.um(`SELECT id FROM lotes WHERE produto_id = ? AND lote = 'SEM LOTE'`, id)?.id ?? bd.inserir('lotes', { produto_id: id, lote: 'SEM LOTE', quantidade: 0, criado_em: agora() });
      bd.exec('UPDATE lotes SET quantidade = quantidade + ? WHERE id = ?', sobra, l);
    }
  }
  const custo4 = base ? Math.round(valor / base) : p.custo4;
  bd.atualizar('produtos', id, {
    estoque, controla_lote: lote ? 1 : 0, custo4, ...(tids.includes(p.granel_origem_id) ? { granel_origem_id: null, granel_fator: null } : {}),
    ultimo_custo4: bd.um('SELECT i.custo4 FROM compra_itens i JOIN compras k ON k.id = i.compra_id WHERE i.produto_id = ? AND k.status = ? ORDER BY i.id DESC LIMIT 1', id, 'concluida')?.custo4 ?? (p.ultimo_custo4 || custo4),
  });
  salvarProduto(c, { ...completa, nome: p.nome, estoque_min: min, estoque_max: max }, id);
  if (p.controla_estoque) bd.inserir('conferencias', { produto_id: id, motivo: 'juntado', criada_em: agora(), criada_por: c.usuario.id });
  c.auditar('produto.juntar', 'produto', id, { nome: p.nome, cadastros: velhos.map((v) => `${v.codigo} ${v.nome} (${qtd(v.estoque)} ${v.unidade})`), estoque });
  return { id, nome: p.nome as string, unidade: p.unidade as string, preco: p.preco as number, antes, estoque, embalagens: embalagensDe(bd, id), avisos: [...new Set(avisos)] };
}
