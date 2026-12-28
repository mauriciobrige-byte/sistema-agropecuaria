import { esperandoProduto } from './autorizacao-compra.ts';
/**
 * Conferência rotativa às cegas, para achar desvio cedo:
 *  - o sistema escolhe poucos produtos por dia (quem conta não escolhe), misturando risco, atraso e sorteio;
 *  - quem conta não vê o saldo nem a diferença;
 *  - diferença grande volta para uma segunda contagem, feita por outra pessoa;
 *  - quem contou não acerta o próprio estoque: outra pessoa analisa, diz a causa e decide.
 */
import { custoTotal, diasEntre, somaDias } from '../../shared/numeros.ts';
import { comEmbalagens, embalagensDe } from './compras.ts';
import { CAUSAS } from '../../shared/regras.ts';
import type { Banco, Linha } from '../banco.ts';
import { lerConfig } from '../config.ts';
import { montarUsuario, SQL_USUARIO } from '../autenticacao.ts';
import type { Permissao } from '../../shared/permissoes.ts';
import { agora, Contexto, Erro, hoje, naoAchou, SISTEMA } from '../nucleo.ts';
import { acertarContagem, produto } from './estoque.ts';

type Causa = keyof typeof CAUSAS;
const VIVA = `status IN ('pendente','recontar','analise')`;
const ESPERA_DIFERENCA = 7; // dias até conferir de novo um produto que deu diferença
/** Todas as contagens, da conferência e do inventário já concluído. */
const CONTAGENS = `SELECT produto_id, contado, sistema, quando, usuario_id, custo4 FROM conferencia_contagens
  UNION ALL SELECT x.produto_id, x.contado, x.sistema, x.contado_em, x.usuario_id, p.custo4 FROM inventario_itens x JOIN inventarios i ON i.id = x.inventario_id JOIN produtos p ON p.id = x.produto_id WHERE i.status = 'concluido'`;

const valorDe = (p: Linha, dif: number) => custoTotal(p.custo4 || p.preco * 100, dif);
/** Vale a pena contar de novo? Olha o dinheiro e a proporção, para um parafuso a menos não travar a loja. */
function grande(bd: Banco, p: Linha, dif: number, sistema: number) {
  const { conferencia_valor: v, conferencia_pct: pct } = lerConfig(bd).estoque;
  const valor = Math.abs(valorDe(p, dif));
  return valor >= v || (valor >= v / 5 && Math.abs(dif) * 10_000 >= pct * Math.max(Math.abs(sistema), 1));
}

export type Candidato = { id: number; motivo: string; pontos: number };
/** Analisa todos os produtos e diz quais já deviam ser conferidos, do mais arriscado para o menos. */
export function analisarRisco(bd: Banco) {
  const cfg = lerConfig(bd).estoque;
  const h = hoje();
  const contagens = new Map<number, Linha[]>();
  for (const l of bd.todos(`SELECT * FROM (${CONTAGENS}) ORDER BY quando DESC`)) {
    const a = contagens.get(l.produto_id);
    if (!a) contagens.set(l.produto_id, [l]);
    else if (a.length < 3) a.push(l);
  }
  const ps = bd.todos(`SELECT p.id, p.nome, p.estoque, p.custo4, p.preco,
      COALESCE((SELECT -SUM(m.quantidade) FROM movimentos m WHERE m.produto_id = p.id AND m.tipo IN ('venda','devolucao','cancelamento') AND m.quando >= ?), 0) AS giro
    FROM produtos p WHERE p.ativo = 1 AND p.controla_estoque = 1`, somaDias(h, -90)) as (Linha & { id: number })[];
  // Curva ABC pelo dinheiro que gira somado ao que está parado na prateleira.
  const peso = new Map(ps.map((p) => [p.id, Math.max(0, valorDe(p, p.giro)) + Math.max(0, valorDe(p, p.estoque))]));
  const total = [...peso.values()].reduce((a, b) => a + b, 0) || 1;
  let soma = 0;
  const classe = new Map<number, 'A' | 'B' | 'C'>();
  for (const p of [...ps].sort((a, b) => peso.get(b.id)! - peso.get(a.id)!)) {
    classe.set(p.id, soma < total * 0.8 ? 'A' : soma < total * 0.95 ? 'B' : 'C');
    soma += peso.get(p.id)!;
  }
  const manuais = new Map(bd.todos(`SELECT m.produto_id, COUNT(*) AS n, SUM(ABS(m.quantidade)) AS q FROM movimentos m WHERE m.tipo IN ('ajuste','correcao','perda','uso') AND m.quando >= ?
      AND m.quando > COALESCE((SELECT MAX(k.quando) FROM conferencia_contagens k WHERE k.produto_id = m.produto_id), '') GROUP BY m.produto_id`, somaDias(h, -60)).map((x) => [x.produto_id as number, x]));
  const ciclo = { A: cfg.conferencia_a, B: cfg.conferencia_b, C: cfg.conferencia_c };
  const extra = { A: 200, B: 100, C: 0 };
  const devidos: Candidato[] = [];
  const emDia: number[] = [];
  let nunca = 0;
  let atrasados = 0;
  for (const p of ps) {
    const [ult, ...antes] = contagens.get(p.id) ?? [];
    const k = classe.get(p.id)!;
    const dias = ult ? diasEntre(ult.quando.slice(0, 10), h) : null;
    const dif = ult ? ult.contado - ult.sistema : 0;
    const repete = dif !== 0 && antes.some((x) => x.contado !== x.sistema && diasEntre(x.quando.slice(0, 10), ult!.quando.slice(0, 10)) > 0);
    const m = manuais.get(p.id);
    if (dias === null) nunca++;
    else if (dias >= ciclo[k]) atrasados++;
    const usar = (motivo: string, pontos: number) => devidos.push({ id: p.id, motivo, pontos: pontos + extra[k] });
    if (ult && dif && dias! >= ESPERA_DIFERENCA && (repete || grande(bd, p, dif, ult.sistema))) usar('diferenca', 1000 + Math.min(500, Math.abs(valorDe(p, dif)) / 100));
    else if (p.estoque < 0) usar('negativo', 900);
    else if (m && (m.n >= 3 || Math.abs(valorDe(p, m.q)) >= cfg.conferencia_valor)) usar('ajustes', 700);
    else if (dias === null) usar('nunca', p.estoque || p.giro ? 350 : 50);
    else if (dias >= ciclo[k]) usar('tempo', 200 * Math.min(3, dias / ciclo[k]));
    else if (dias >= ESPERA_DIFERENCA && p.estoque > 0) emDia.push(p.id);
  }
  devidos.sort((a, b) => b.pontos - a.pontos);
  return { devidos, emDia, total: ps.length, nunca, atrasados };
}

/** Completa a lista até `quantos` produtos. Um em cada cinco é sorteado, para ninguém saber o que vai ser conferido. */
export function gerar(c: Contexto, quantos: number) {
  return c.bd.transacao(() => {
    const vivos = new Set(c.bd.todos(`SELECT produto_id FROM conferencias WHERE ${VIVA}`).map((x) => x.produto_id as number));
    const faltam = quantos - c.bd.valor(`SELECT COUNT(*) FROM conferencias WHERE status IN ('pendente','recontar')`);
    if (faltam <= 0) return { novos: 0 };
    const r = analisarRisco(c.bd);
    const fila = r.devidos.filter((x) => !vivos.has(x.id));
    const sorteio = (l: { id: number }[], n: number) => l.map((x) => ({ x, s: Math.random() })).sort((a, b) => a.s - b.s).slice(0, n).map((o) => o.x.id);
    const surpresa = Math.floor(faltam / 5);
    const certos = fila.slice(0, faltam - surpresa);
    const tomados = new Set(certos.map((x) => x.id));
    const resto = [...fila.filter((x) => !tomados.has(x.id)), ...r.emDia.filter((id) => !vivos.has(id)).map((id) => ({ id }))];
    const novos = [...certos, ...sorteio(resto, faltam - certos.length).map((id) => ({ id, motivo: 'surpresa' }))];
    for (const n of novos) c.bd.inserir('conferencias', { produto_id: n.id, motivo: n.motivo, criada_em: agora(), criada_por: c.usuario.id });
    return { novos: novos.length };
  });
}
/** Todo dia, a lista se completa sozinha. O que ficou sem contar continua nela, sem acumular. */
export function rotinaDiaria(bd: Banco) {
  const n = lerConfig(bd).estoque.conferencia_por_dia;
  if (n > 0 && bd.valor('SELECT COUNT(*) FROM usuarios')) gerar(new Contexto(bd, SISTEMA), n);
}
export function incluir(c: Contexto, produto_id: number) {
  c.exigir('estoque.inventario');
  const p = produto(c, produto_id);
  if (!p.ativo || !p.controla_estoque) throw new Erro('Este produto não tem estoque controlado.');
  if (c.bd.um(`SELECT 1 FROM conferencias WHERE produto_id = ? AND ${VIVA}`, p.id)) throw new Erro('Este produto já está na conferência.');
  return { id: c.bd.inserir('conferencias', { produto_id: p.id, motivo: 'pedido', criada_em: agora(), criada_por: c.usuario.id }) };
}

/** Existe outra pessoa ativa que possa fazer isso? Em loja de uma pessoa só, a regra das duas pessoas não trava o trabalho. */
const haOutra = (bd: Banco, permissao: Permissao, ...menos: number[]) =>
  bd.todos(`${SQL_USUARIO} WHERE u.ativo = 1`).map(montarUsuario).some((u) => !menos.includes(u.id) && u.permissoes.has(permissao));
const contagensDe = (bd: Banco, id: number) => bd.todos('SELECT k.*, u.nome AS usuario FROM conferencia_contagens k LEFT JOIN usuarios u ON u.id = k.usuario_id WHERE k.conferencia_id = ? ORDER BY k.id', id);

/** O que a pessoa tem para contar agora. Não traz saldo, diferença nem o motivo real quando ele daria uma pista. */
export function paraContar(c: Contexto) {
  const itens = c.bd.todos(`SELECT x.id, x.produto_id, x.motivo, x.status, x.criada_em, p.nome, p.codigo, p.ean, p.unidade, p.local, p.fracionado, p.controla_lote, k.nome AS categoria,
      (SELECT usuario_id FROM conferencia_contagens t WHERE t.conferencia_id = x.id ORDER BY t.id DESC LIMIT 1) AS contou
    FROM conferencias x JOIN produtos p ON p.id = x.produto_id LEFT JOIN categorias k ON k.id = p.categoria_id WHERE x.status IN ('pendente','recontar') ORDER BY p.local IS NULL, p.local, p.nome`);
  return comEmbalagens(c.bd, itens, 'produto_id').map(({ contou, motivo, ...x }: Linha) => ({ ...x, motivo: c.pode('estoque.divergencias') ? motivo : null, de_outra: x.status === 'recontar' && contou === c.usuario.id && haOutra(c.bd, 'estoque.inventario', contou) }));
}

export function contar(c: Contexto, id: number, contado: number) {
  c.exigir('estoque.inventario');
  return c.bd.transacao(() => {
    const x = c.bd.um('SELECT * FROM conferencias WHERE id = ?', id);
    if (!x) throw naoAchou('Conferência');
    if (!['pendente', 'recontar'].includes(x.status)) throw new Erro('Este produto já foi contado.');
    const antes = contagensDe(c.bd, id);
    if (x.status === 'recontar' && antes.at(-1)?.usuario_id === c.usuario.id && haOutra(c.bd, 'estoque.inventario', c.usuario.id)) throw new Erro('A segunda contagem precisa ser feita por outra pessoa.', 403);
    const p = produto(c, x.produto_id);
    const dif = contado - p.estoque;
    c.bd.inserir('conferencia_contagens', { conferencia_id: id, produto_id: p.id, contado, sistema: p.estoque, custo4: p.custo4, movimento_id: c.bd.valor('SELECT COALESCE(MAX(id),0) FROM movimentos'), quando: agora(), usuario_id: c.usuario.id });
    // No granel, 1% é diferença normal de pesagem. Como o saldo não muda, um sumiço aos poucos acaba passando disso.
    // Um saco inteiro nunca passa por diferença de pesagem.
    const menor = embalagensDe(c.bd, p.id)[0]?.fator ?? Infinity;
    const certo = dif === 0 || (!!p.fracionado && Math.abs(dif) < menor && Math.abs(dif) * 100 <= Math.abs(p.estoque));
    const status = certo ? 'conferido' : !antes.length && grande(c.bd, p, dif, p.estoque) ? 'recontar' : 'analise';
    c.bd.atualizar('conferencias', id, { status, diferenca: dif, valor: valorDe(p, dif), ...(certo ? { fechada_em: agora(), fechada_por: c.usuario.id } : {}) });
    c.auditar('estoque.contagem', 'produto', p.id, { produto: p.nome, contado: contado / 1000, diferenca_qtd: dif / 1000, vez: antes.length + 1 });
    // Quem conta não fica sabendo se bateu. A exceção é a sobra grande, já na última contagem: aí a pergunta é se falta lançar uma nota.
    if (status === 'analise' && dif > 0 && grande(c.bd, p, dif, p.estoque)) return { ok: true, pergunta: { conferencia_id: id, nome: p.nome } };
    return { ok: true };
  });
}

/** Sobrou muito, a contagem acabou e quem contou ainda não respondeu sobre a nota. */
export function perguntaAberta(c: Contexto, id: number) {
  const x = c.bd.um(`SELECT * FROM conferencias WHERE id = ? AND status = 'analise' AND diferenca > 0`, id);
  const k = x && contagensDe(c.bd, id).at(-1);
  if (!x || !k || k.usuario_id !== c.usuario.id || c.bd.um('SELECT 1 FROM conferencia_motivos WHERE conferencia_id = ? AND nota IS NOT NULL', id)) return false;
  return grande(c.bd, produto(c, x.produto_id), x.diferenca, k.sistema);
}
const motivosDe = (bd: Banco, id: number) => bd.todos('SELECT m.*, u.nome AS usuario FROM conferencia_motivos m LEFT JOIN usuarios u ON u.id = m.usuario_id WHERE m.conferencia_id = ? ORDER BY m.id DESC', id);
/** O que mudou o saldo desde a contagem anterior e merece atenção. */
export function detalhe(c: Contexto, id: number) {
  const bd = c.bd;
  const x = bd.um('SELECT x.*, p.nome, p.codigo, p.unidade, p.estoque, p.local FROM conferencias x JOIN produtos p ON p.id = x.produto_id WHERE x.id = ?', id);
  if (!x) throw naoAchou('Conferência');
  const contagens = contagensDe(bd, id);
  const primeira = contagens[0]?.quando ?? agora();
  const anteriores = bd.todos(`SELECT t.*, u.nome AS usuario FROM (${CONTAGENS}) t LEFT JOIN usuarios u ON u.id = t.usuario_id WHERE t.produto_id = ? AND t.quando < ? ORDER BY t.quando DESC LIMIT 6`, x.produto_id, primeira);
  const desde = anteriores[0]?.quando ?? somaDias(hoje(), -90);
  const pistas = bd.todos(`SELECT m.tipo, u.nome AS usuario, COUNT(*) AS n, SUM(m.quantidade) AS quantidade FROM movimentos m LEFT JOIN usuarios u ON u.id = m.usuario_id
    WHERE m.produto_id = ? AND m.quando > ? AND m.tipo IN ('ajuste','correcao','perda','uso','vencido','cancelamento','devolucao','inventario') GROUP BY m.tipo, m.usuario_id ORDER BY n DESC LIMIT 12`, x.produto_id, desde);
  const vendido = bd.valor(`SELECT COALESCE(-SUM(quantidade),0) FROM movimentos WHERE produto_id = ? AND quando > ? AND tipo = 'venda'`, x.produto_id, desde);
  const entrou = bd.valor(`SELECT COALESCE(SUM(quantidade),0) FROM movimentos WHERE produto_id = ? AND quando > ? AND tipo IN ('compra','abertura') AND quantidade > 0`, x.produto_id, desde);
  if (!c.pode('produtos.ver_custo')) { x.valor = null; for (const l of [...contagens, ...anteriores]) delete l.custo4; }
  return { ...x, motivos: motivosDe(bd, id), notas_esperando: x.diferenca > 0 ? esperandoProduto(c, x.produto_id) : [], contagens, anteriores, desde, pistas, vendido, entrou, pode_decidir: !contouEHaOutra(c, contagens) };
}
const contouEHaOutra = (c: Contexto, contagens: Linha[]) => contagens.some((k) => k.usuario_id === c.usuario.id) && haOutra(c.bd, 'estoque.divergencias', c.usuario.id);

export const paraAnalisar = (c: Contexto) => c.bd.todos(`SELECT x.*, p.nome, p.codigo, p.unidade, k.contado, k.sistema, k.quando, u.nome AS contou, (SELECT COUNT(*) FROM conferencia_contagens t WHERE t.conferencia_id = x.id) AS vezes
  FROM conferencias x JOIN produtos p ON p.id = x.produto_id JOIN conferencia_contagens k ON k.id = (SELECT MAX(id) FROM conferencia_contagens t WHERE t.conferencia_id = x.id) LEFT JOIN usuarios u ON u.id = k.usuario_id
  WHERE x.status IN ('analise','recontar') ORDER BY x.status, ABS(x.valor) DESC`).map((x) => (c.pode('produtos.ver_custo') ? x : { ...x, valor: null }));

export function decidir(c: Contexto, id: number, d: { acao: 'acertar' | 'manter' | 'recontar' | 'retirar'; causa?: string | null; obs?: string | null }) {
  c.exigir('estoque.divergencias');
  return c.bd.transacao(() => {
    const x = c.bd.um('SELECT * FROM conferencias WHERE id = ?', id);
    if (!x) throw naoAchou('Conferência');
    if (!['pendente', 'recontar', 'analise'].includes(x.status)) throw new Erro('Esta conferência já foi encerrada.');
    const p = produto(c, x.produto_id);
    const fim = { fechada_em: agora(), fechada_por: c.usuario.id, obs: d.obs || null };
    const contagens = contagensDe(c.bd, id);
    if (d.acao === 'retirar') {
      if (contagens.length) throw new Erro('Já houve contagem: analise a diferença em vez de tirar da lista.');
      c.bd.atualizar('conferencias', id, { status: 'retirado', ...fim });
    } else {
      if (x.status !== 'analise') throw new Erro('Falta contar este produto antes de decidir.');
      if (contouEHaOutra(c, contagens)) throw new Erro('Quem contou não pode decidir sobre a diferença. Peça para outra pessoa.', 403);
      if (d.acao === 'recontar') c.bd.atualizar('conferencias', id, { status: 'recontar' });
      else if (d.acao === 'manter') {
        if (!d.obs || d.obs.length < 5) throw new Erro('Explique por que o saldo do sistema está certo.');
        c.bd.atualizar('conferencias', id, { status: 'mantido', causa: null, ...fim });
      } else {
        if (!d.causa || !Object.hasOwn(CAUSAS, d.causa)) throw new Erro('Diga o que causou a diferença.');
        const k = contagens.at(-1)!;
        // Venda e compra feitas depois não atrapalham (vale a diferença). Outro acerto, sim: seria corrigir duas vezes.
        if (c.bd.um(`SELECT 1 FROM movimentos WHERE produto_id = ? AND id > ? AND tipo IN ('ajuste','correcao','perda','uso','vencido','inventario','bonificacao')`, p.id, k.movimento_id)) throw new Erro('O estoque deste produto foi ajustado depois da contagem. Peça uma nova contagem.', 409);
        acertarContagem(c, p, k.contado - k.sistema, { tipo: 'conferencia', id, obs: `Conferência: ${CAUSAS[d.causa as Causa]}` });
        c.bd.atualizar('conferencias', id, { status: 'acertado', causa: d.causa, ...fim });
      }
    }
    c.auditar('estoque.conferencia', 'produto', p.id, { produto: p.nome, decisao: { acertar: 'estoque acertado', manter: 'saldo mantido', recontar: 'nova contagem', retirar: 'tirado da lista' }[d.acao], diferenca_qtd: contagens.length ? x.diferenca / 1000 : null, causa: d.causa ? CAUSAS[d.causa as Causa] : null, obs: d.obs });
  });
}

/** Quanto a contagem bate com o sistema, quanto sumiu e em quais produtos isso se repete. */
export function resultados(c: Contexto, de: string, ate: string) {
  const bd = c.bd;
  const per = [de, `${ate} 23:59:59`] as const;
  const F = `x.status IN ('conferido','acertado','mantido') AND x.fechada_em BETWEEN ? AND ?`;
  const r = bd.um(`SELECT COUNT(*) AS conferidos, COALESCE(SUM(x.status <> 'acertado'),0) AS certos, COALESCE(SUM(CASE WHEN x.status='acertado' AND x.valor < 0 THEN x.valor END),0) AS falta, COALESCE(SUM(CASE WHEN x.status='acertado' AND x.valor > 0 THEN x.valor END),0) AS sobra FROM conferencias x WHERE ${F}`, ...per)!;
  const { total, nunca, atrasados } = analisarRisco(bd);
  // Valor dividido por quantidade é o custo: só para quem pode vê-lo.
  const custo = c.pode('produtos.ver_custo');
  const semValor = (l: Linha): Linha => (custo ? l : { ...l, valor: null });
  return {
    ...r, ...(custo ? {} : { falta: null, sobra: null }), total, nunca, atrasados,
    causas: bd.todos(`SELECT x.causa, COUNT(*) AS n, SUM(x.valor) AS valor FROM conferencias x WHERE ${F} AND x.status = 'acertado' GROUP BY x.causa ORDER BY SUM(x.valor)`, ...per).map((x) => semValor({ ...x, nome: CAUSAS[x.causa as Causa] })),
    produtos: bd.todos(`SELECT p.id, p.nome, p.unidade, COUNT(*) AS n, SUM(x.status = 'acertado') AS erros, SUM(CASE WHEN x.status = 'acertado' THEN x.diferenca ELSE 0 END) AS diferenca, SUM(CASE WHEN x.status = 'acertado' THEN x.valor ELSE 0 END) AS valor FROM conferencias x JOIN produtos p ON p.id = x.produto_id WHERE ${F} GROUP BY p.id HAVING erros > 0 ORDER BY valor, erros DESC LIMIT 30`, ...per).map(semValor),
  };
}

/* ---------- Contagem do dia ---------- */
/** Lança a contagem de qualquer produto, esteja ou não na lista do dia. Segue as mesmas regras: às cegas e com segunda contagem. */
export function lancar(c: Contexto, produto_id: number, contado: number) {
  c.exigir('estoque.inventario');
  return c.bd.transacao(() => {
    const x = c.bd.um(`SELECT id, status FROM conferencias WHERE produto_id = ? AND ${VIVA}`, produto_id);
    if (x?.status === 'analise') throw new Erro('Este produto já foi contado e espera a análise de quem confere as diferenças.', 409);
    return contar(c, x?.id ?? incluir(c, produto_id).id, contado);
  });
}

/** Tudo o que foi contado em um dia, uma linha por produto. Quem só conta vê o que anotou, sem saber se bateu. */
export function contagensDoDia(c: Contexto, dia: string) {
  const ve = c.pode('estoque.divergencias');
  if (!ve) c.exigir('estoque.inventario');
  const custo = ve && c.pode('produtos.ver_custo');
  const linhas = c.bd.todos(`SELECT t.*, p.nome, p.codigo, p.unidade, p.custo4 AS custo_hoje, p.preco, u.nome AS contou FROM (
      SELECT k.produto_id, k.contado, k.sistema, k.quando, k.usuario_id, k.custo4, x.status, x.causa, x.id AS conferencia_id, 'conferencia' AS origem FROM conferencia_contagens k JOIN conferencias x ON x.id = k.conferencia_id WHERE k.quando BETWEEN ? AND ?
      UNION ALL SELECT i.produto_id, i.contado, i.sistema, i.contado_em, i.usuario_id, NULL, CASE v.status WHEN 'aberto' THEN 'inventario' ELSE 'acertado' END, NULL, NULL, 'inventario' FROM inventario_itens i JOIN inventarios v ON v.id = i.inventario_id WHERE i.contado_em BETWEEN ? AND ?
    ) t JOIN produtos p ON p.id = t.produto_id LEFT JOIN usuarios u ON u.id = t.usuario_id ${ve ? '' : `WHERE t.usuario_id = ${c.usuario.id}`} ORDER BY t.quando`, dia, `${dia} 23:59:59`, dia, `${dia} 23:59:59`);
  // Fica a última contagem de cada produto. A quantidade de vezes mostra que houve segunda contagem.
  const porProduto = new Map<number, Linha>();
  for (const l of linhas) porProduto.set(l.produto_id, { ...l, vezes: (porProduto.get(l.produto_id)?.vezes ?? 0) + 1 });
  const itens = [...porProduto.values()].map((l): Linha => {
    const base = { produto_id: l.produto_id, nome: l.nome, codigo: l.codigo, unidade: l.unidade, contado: l.contado, quando: l.quando, contou: l.contou, vezes: l.vezes };
    if (l.conferencia_id && l.usuario_id === c.usuario.id && perguntaAberta(c, l.conferencia_id)) Object.assign(base, { pergunta: l.conferencia_id });
    if (!ve) return base;
    // Revelar a diferença antes da segunda contagem tiraria o valor dela.
    if (l.status === 'recontar') return { ...base, contado: null, situacao: 'recontar' };
    const dif = l.contado - l.sistema;
    const situacao = dif === 0 ? 'certo' : l.status === 'conferido' ? 'pesagem' : l.status === 'acertado' ? 'acertado' : l.status === 'mantido' ? 'mantido' : l.status === 'inventario' ? 'inventario' : 'analise';
    return { ...base, sistema: l.sistema, diferenca: dif, valor: custo ? custoTotal((l.custo4 ?? l.custo_hoje) || l.preco * 100, dif) : null, situacao, causa: l.causa ? CAUSAS[l.causa as Causa] : null, conferencia_id: l.conferencia_id, motivo: dif && l.conferencia_id ? motivosDe(c.bd, l.conferencia_id)[0] ?? null : null };
  });
  if (!ve) return { dia, ve, custo, itens: itens.reverse(), resumo: null };
  const com = itens.filter((i) => i.diferenca && i.situacao !== 'pesagem');
  // Primeiro o que falta, do maior valor para o menor; depois o que sobra, o que espera e o que bateu.
  const ordem = (i: Linha) => (i.situacao === 'recontar' ? 2 : !com.includes(i) ? 3 : i.diferenca < 0 ? 0 : 1);
  itens.sort((a, b) => ordem(a) - ordem(b) || Math.abs(b.valor ?? 0) - Math.abs(a.valor ?? 0) || a.nome.localeCompare(b.nome, 'pt-BR'));
  const soma = (f: (i: Linha) => boolean) => (custo ? com.filter(f).reduce((s, i) => s + i.valor, 0) : null);
  return {
    dia, ve, custo, itens,
    resumo: {
      contados: itens.length, certos: itens.filter((i) => i.situacao === 'certo' || i.situacao === 'pesagem').length, recontar: itens.filter((i) => i.situacao === 'recontar').length,
      faltas: com.filter((i) => i.diferenca < 0).length, sobras: com.filter((i) => i.diferenca > 0).length, valor_falta: soma((i) => i.diferenca < 0), valor_sobra: soma((i) => i.diferenca > 0),
    },
  };
}
