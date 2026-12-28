import { XMLParser } from 'fast-xml-parser';
import { lerBoleto } from '../../shared/boleto.ts';
import { chaveValida, eanValido, limpaDoc, cnpjValido, cpfValido, lerChave } from '../../shared/documentos.ts';
import { precoPorMargem, ratear, reais } from '../../shared/numeros.ts';
import type { Embalagem } from '../../shared/regras.ts';
import { type Banco, type Linha, normaliza } from '../banco.ts';
import { lerConfig } from '../config.ts';
import { agora, type Contexto, Erro, hoje, naoAchou } from '../nucleo.ts';
import * as estoque from './estoque.ts';
import { porCodigoAntigo } from './repetidos.ts';

const lista = <T,>(x: T | T[] | undefined): T[] => (x === undefined || x === null ? [] : Array.isArray(x) ? x : [x]);
const txt = (v: unknown) => (v === undefined || v === null || v === '' ? null : String(v));
const cent = (v: unknown) => Math.round(Number(v ?? 0) * 100) || 0;
const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', parseTagValue: false, processEntities: { enabled: true, maxTotalExpansions: 5000 } });

/** Qual produto da loja é este item da nota. O código pode ser o do saco ou o do fardo: já entra convertido para a unidade do estoque. */
export function casarItem(c: Contexto, fornecedor_id: number | null, codigo: string | null, ean: string | null): { produto_id: number; fator: number } | null {
  const v = fornecedor_id && codigo && c.bd.um('SELECT produto_id, fator FROM fornecedor_produtos WHERE fornecedor_id = ? AND codigo = ?', fornecedor_id, codigo);
  if (v) return v as { produto_id: number; fator: number };
  if (!ean) return null;
  const e = c.bd.um('SELECT id, 1000 AS fator FROM produtos WHERE ean = ? AND unido_id IS NULL', ean) ?? c.bd.um('SELECT produto_id AS id, fator FROM produto_embalagens WHERE ean = ? AND ativo = 1', ean);
  if (e) return { produto_id: e.id, fator: e.fator };
  const x = porCodigoAntigo(c.bd, ean, 'ean');
  return x ? { produto_id: x.produto.id as number, fator: x.fator } : null;
}

/** Lê o XML da NF-e do fornecedor e já sugere o produto correspondente de cada item. Não grava nada. */
export function lerXml(c: Contexto, xml: string) {
  c.exigir('compras.gerir');
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Erro('Arquivo XML não permitido.');
  let doc: any;
  try {
    doc = parser.parse(xml);
  } catch {
    throw new Erro('Não consegui ler este arquivo. Ele é mesmo o XML da nota?');
  }
  const nfe = (doc.nfeProc?.NFe ?? doc.NFe)?.infNFe;
  if (!nfe) throw new Erro('Este arquivo não é um XML de NF-e.');
  const chave = String(nfe['@Id'] ?? '').replace(/^NFe/, '');
  const cnpjLoja = limpaDoc(lerConfig(c.bd).empresa.cnpj);
  const dest = limpaDoc(nfe.dest?.CNPJ ?? nfe.dest?.CPF);
  const avisos: string[] = [];
  if (cnpjLoja && dest && dest !== cnpjLoja) avisos.push('Atenção: esta nota foi emitida para outro CNPJ, não o da sua loja.');
  if (!doc.nfeProc?.protNFe) avisos.push('Este XML não traz o protocolo de autorização da SEFAZ. Peça ao fornecedor o arquivo autorizado.');
  if (chave && c.bd.um(`SELECT 1 FROM compras WHERE chave = ? AND status <> 'cancelada'`, chave)) throw new Erro('Esta nota já foi lançada.', 409, 'DUPLICADA');

  const e = nfe.emit ?? {};
  const docForn = limpaDoc(e.CNPJ ?? e.CPF);
  const forn = c.bd.um('SELECT * FROM fornecedores WHERE doc = ?', docForn);
  const itens = lista<any>(nfe.det).map((d, n) => {
    const p = d.prod;
    const ean = [p.cEAN, p.cEANTrib].find((x: string) => x && eanValido(String(x))) ?? null;
    const casa = casarItem(c, forn?.id ?? null, String(p.cProd), ean);
    const imposto = JSON.stringify(d.imposto ?? {});
    const soma = (tag: string) => cent(new RegExp(`"${tag}":"([\\d.]+)"`).exec(imposto)?.[1]);
    const r = lista<any>(p.rastro)[0];
    return {
      n: n + 1, codigo: String(p.cProd), nome: String(p.xProd), ean, ncm: String(p.NCM ?? ''), cest: p.CEST ? String(p.CEST) : null, unidade: String(p.uCom ?? 'UN').toUpperCase().slice(0, 6),
      quantidade: Math.round(Number(p.qCom) * 1000), valor: cent(p.vProd), acrescimo: cent(p.vFrete) + cent(p.vSeg) + cent(p.vOutro) + soma('vIPI') + soma('vICMSST') + soma('vFCPST'), desconto: cent(p.vDesc),
      lote: r?.nLote ? String(r.nLote) : null, validade: r?.dVal ? String(r.dVal).slice(0, 10) : null, varios_lotes: lista(p.rastro).length > 1,
      origem: /"orig":"(\d)"/.exec(imposto)?.[1] ?? '0', produto_id: casa?.produto_id ?? null, fator: casa?.fator ?? 1000,
    };
  });
  const ide = nfe.ide ?? {};
  const total = cent(nfe.total?.ICMSTot?.vNF);
  const dups = lista<any>(nfe.cobr?.dup).map((d) => ({ documento: String(d.nDup ?? ''), vencimento: String(d.dVenc ?? hoje()).slice(0, 10), valor: cent(d.vDup) }));
  return {
    avisos, chave, numero: String(ide.nNF ?? ''), serie: String(ide.serie ?? ''), emissao: String(ide.dhEmi ?? ide.dEmi ?? '').slice(0, 10), total, itens,
    parcelas: dups, fornecedor: { id: forn?.id ?? null, nome: String(e.xNome ?? ''), fantasia: e.xFant ? String(e.xFant) : null, doc: docForn, ie: e.IE ? String(e.IE) : null, telefone: e.enderEmit?.fone ? String(e.enderEmit.fone) : null, cep: txt(e.enderEmit?.CEP), logradouro: txt(e.enderEmit?.xLgr), numero: txt(e.enderEmit?.nro), bairro: txt(e.enderEmit?.xBairro), municipio: txt(e.enderEmit?.xMun), uf: txt(e.enderEmit?.UF) },
  };
}

export type ItemCompra = {
  precos_embalagens?: { id: number; preco: number }[]; produto_id?: number | null; novo?: Linha | null; codigo_fornecedor?: string | null; quantidade: number; fator?: number;
  valor: number; acrescimo?: number; desconto?: number; lote?: string | null; validade?: string | null; preco_novo?: number | null;
};
export type DadosCompra = {
  fornecedor_id?: number | null; fornecedor?: Linha | null; numero?: string; serie?: string; chave?: string | null; emissao?: string; frete?: number; desconto?: number;
  itens: ItemCompra[]; parcelas?: Parcela[]; xml?: string | null; obs?: string;
  /** true: exige os dados da nota. false: entrada sem nota fiscal. */ com_nota?: boolean; total_nota?: number | null; fornecedor_doc?: string | null;
};

/** Com nota fiscal, nada fica em branco: diz de uma vez tudo o que falta, e confere com a chave, que tem os números oficiais. */
export function conferirNota(c: Contexto, d: DadosCompra) {
  if (d.com_nota === false && limpaDoc(d.chave)) throw new Erro('Esta entrada tem chave de nota. Lance como “Com nota fiscal”.');
  if (!d.com_nota) return;
  const forn = d.fornecedor_id ? c.bd.um('SELECT nome, doc FROM fornecedores WHERE id = ?', d.fornecedor_id) : d.fornecedor;
  const doc = limpaDoc(forn?.doc) || limpaDoc(d.fornecedor_doc), k = lerChave(d.chave ?? '');
  const falta = [
    !limpaDoc(d.chave) ? 'chave de acesso (44 números)' : !k && 'chave de acesso correta', !d.numero?.trim() && 'número', !d.serie?.trim() && 'série', !d.emissao && 'data de emissão',
    !forn?.nome && 'fornecedor', !(cnpjValido(doc) || cpfValido(doc)) && 'CNPJ ou CPF do fornecedor', !d.xml && !d.total_nota && 'valor total da nota',
    ...d.itens.filter((i) => !i.produto_id && !/^\d{8}$/.test(limpaDoc(i.novo?.ncm))).map((i) => `NCM de “${i.novo?.nome ?? 'produto novo'}”`),
  ].filter(Boolean);
  if (falta.length) throw new Erro(`Para lançar com nota fiscal, falta: ${falta.join(', ')}.`, 422, 'NOTA', { falta });
  const difere = (o: string) => { throw new Erro(`${o} não é o mesmo da chave de acesso. Confira com o papel.`, 422, 'NOTA'); };
  if (Number(d.numero) !== Number(k!.numero)) difere('O número');
  if (Number(d.serie) !== Number(k!.serie)) difere('A série');
  if (d.emissao!.slice(0, 7) !== k!.mes) difere('O mês da emissão');
  if (d.emissao! > hoje()) throw new Erro('A data de emissão está no futuro.');
  // Nas séries 890 a 899 quem assina é a Secretaria da Fazenda: o documento da chave não é o do vendedor.
  if (!(Number(k!.serie) >= 890 && Number(k!.serie) <= 899) && doc.padStart(14, '0') !== k!.cnpj) difere('O CNPJ do fornecedor');
  if (!d.xml) {
    const soma = d.itens.reduce((s, i) => s + i.valor + (i.acrescimo ?? 0) - (i.desconto ?? 0), 0) - (d.desconto ?? 0);
    // O frete pode estar no total da nota ou ter sido pago à parte.
    if (![soma, soma + (d.frete ?? 0)].some((x) => Math.abs(x - d.total_nota!) <= 5)) throw new Erro(`Os itens somam ${reais(soma)}, mas a nota é de ${reais(d.total_nota!)}. Falta item, imposto ou desconto.`, 422, 'NOTA');
  }
}
/** Quanto de cada item desta entrada já voltou para o fornecedor, em nota que vale ou ainda vai sair. */
export const devolvidoDaCompra = (bd: Banco, compra_id: number) => new Map(bd.todos(`SELECT json_extract(i.value, '$.item_id') AS item, SUM(json_extract(i.value, '$.quantidade')) AS q FROM notas n, json_each(n.dados, '$.itens') i
  WHERE n.finalidade = 'avulsa' AND n.status NOT IN ('cancelada','descartada') AND json_extract(n.dados, '$.compra_id') = ? GROUP BY 1`, compra_id).map((x) => [x.item as number, x.q as number]));

type Parcela = { vencimento: string; valor: number; documento?: string; paga?: boolean; codigo_barras?: string | null };
type Cabecalho = Pick<DadosCompra, 'fornecedor_id' | 'fornecedor' | 'numero' | 'serie' | 'chave' | 'emissao' | 'parcelas' | 'xml'>;

function acharFornecedor(c: Contexto, d: Cabecalho): number {
  if (d.fornecedor_id) return d.fornecedor_id;
  const f = d.fornecedor;
  if (!f?.nome) throw new Erro('Informe o fornecedor.');
  const doc = limpaDoc(f.doc) || null;
  const endereco = { cep: f.cep, logradouro: f.logradouro, numero: f.numero, bairro: f.bairro };
  const ja = doc && c.bd.um('SELECT id, logradouro FROM fornecedores WHERE doc = ?', doc);
  if (ja) {
    // O XML traz o endereço, que faz falta para emitir uma devolução a este fornecedor.
    if (!ja.logradouro && f.logradouro) c.bd.atualizar('fornecedores', ja.id, { ...endereco, municipio: f.municipio, uf: f.uf });
    return ja.id;
  }
  return c.bd.inserir('fornecedores', { nome: f.nome, fantasia: f.fantasia, doc, ie: f.ie, telefone: f.telefone, ...endereco, municipio: f.municipio, uf: f.uf, busca: normaliza(f.nome, f.fantasia, doc), criado_em: agora() });
}
function completarDoc(c: Contexto, id: number, doc?: string | null) {
  const d = limpaDoc(doc);
  if (!d || c.bd.valor('SELECT doc FROM fornecedores WHERE id = ?', id)) return;
  const outro = c.bd.um('SELECT nome FROM fornecedores WHERE doc = ?', d);
  if (outro) throw new Erro(`Este CNPJ já é do fornecedor ${outro.nome}. Escolha ele na lista.`);
  c.bd.atualizar('fornecedores', id, { doc: d });
}
/** A mesma nota não entra duas vezes; uma cancelada pode ser relançada. */
function liberarChave(c: Contexto, chave?: string | null) {
  const antiga = chave && c.bd.um('SELECT id, status FROM compras WHERE chave = ?', chave);
  if (antiga && antiga.status !== 'cancelada') throw new Erro('Esta nota já foi lançada.', 409, 'DUPLICADA');
  if (antiga) c.bd.atualizar('compras', antiga.id, { chave: null });
}
function gerarParcelas(c: Contexto, compra_id: number, fornecedor_id: number, categoria_id: number, descricao: string, d: Cabecalho) {
  const parcelas = d.parcelas ?? [];
  parcelas.forEach((p, k) => {
    if (p.valor <= 0) throw new Erro('Há parcela com valor inválido.');
    const t = c.bd.inserir('titulos', {
      tipo: 'pagar', fornecedor_id, categoria_id, descricao, documento: p.documento || d.numero, parcela: parcelas.length > 1 || d.numero ? `${k + 1}/${parcelas.length}` : null, emissao: d.emissao || hoje(), vencimento: p.vencimento,
      valor: p.valor, pago: p.paga ? p.valor : 0, status: p.paga ? 'pago' : 'aberto', compra_id, codigo_barras: conferirCodigo(c, p.codigo_barras), criado_em: agora(),
    });
    if (p.paga) c.bd.inserir('baixas', { titulo_id: t, quando: agora(), data: hoje(), principal: p.valor, forma: 'transferencia', usuario_id: c.usuario.id });
  });
}
/** Guarda sempre a linha digitável. O mesmo boleto não entra em duas contas. */
export function conferirCodigo(c: Contexto, texto?: string | null, titulo_id = 0): string | null {
  if (!texto?.trim()) return null;
  const b = lerBoleto(texto, hoje());
  if ('erro' in b) throw new Erro(b.erro);
  const ja = c.bd.um(`SELECT descricao FROM titulos WHERE codigo_barras = ? AND status <> 'cancelado' AND id <> ?`, b.linha, titulo_id);
  if (ja) throw new Erro(`Este boleto já foi lançado em "${ja.descricao}".`, 409, 'DUPLICADA');
  return b.linha;
}

export function lancarDespesa(c: Contexto, d: Cabecalho & { categoria_id: number; descricao: string; valor: number }) {
  c.exigir('compras.gerir');
  const cat = c.bd.um('SELECT * FROM categorias_fin WHERE id = ?', d.categoria_id);
  if (!cat || cat.tipo !== 'pagar' || cat.grupo === 'mercadoria') throw new Erro('Escolha uma categoria de despesa.');
  if (d.chave && !d.xml && !chaveValida(d.chave)) throw new Erro('A chave de acesso não confere. Revise os 44 números.');
  if ((d.parcelas ?? []).reduce((s, p) => s + p.valor, 0) !== d.valor) throw new Erro('A soma das parcelas não bate com o valor da nota.');
  return c.bd.transacao(() => {
    const forn = acharFornecedor(c, d);
    liberarChave(c, d.chave);
    const id = c.bd.inserir('compras', { tipo: 'despesa', categoria_id: cat.id, fornecedor_id: forn, numero: d.numero || null, serie: d.serie || null, chave: d.chave || null, emissao: d.emissao || hoje(), entrada_em: agora(), total: d.valor, usuario_id: c.usuario.id, obs: d.descricao, xml: d.xml || null });
    gerarParcelas(c, id, forn, cat.id, d.descricao, d);
    c.auditar('compra.lancamento', 'compra', id, { total: d.valor, despesa: d.descricao });
    return { id, total: d.valor };
  });
}

export function proximoCodigo(c: Contexto): string {
  const n = c.bd.valor<number | null>(`SELECT MAX(CAST(codigo AS INTEGER)) FROM produtos WHERE codigo NOT GLOB '*[^0-9]*' AND LENGTH(codigo) <= 6`);
  return String((n ?? 0) + 1);
}

export function lancar(c: Contexto, d: DadosCompra) {
  c.exigir('compras.gerir');
  if (!d.itens.length) throw new Erro('A compra não tem itens.');
  return c.bd.transacao(() => {
    conferirNota(c, d);
    const forn = acharFornecedor(c, d);
    completarDoc(c, forn, d.fornecedor_doc);
    liberarChave(c, d.chave);
    const produtos = d.itens.reduce((s, i) => s + i.valor, 0);
    const fretes = ratear(d.frete ?? 0, d.itens.map((i) => i.valor));
    const descs = ratear(d.desconto ?? 0, d.itens.map((i) => i.valor));
    const custos = d.itens.map((i, k) => i.valor + (i.acrescimo ?? 0) - (i.desconto ?? 0) + fretes[k]! - descs[k]!);
    const total = custos.reduce((a, b) => a + b, 0);
    const compra = c.bd.inserir('compras', {
      fornecedor_id: forn, numero: d.numero, serie: d.serie, chave: d.chave || null, emissao: d.emissao || hoje(), entrada_em: agora(), produtos,
      acrescimos: d.itens.reduce((s, i) => s + (i.acrescimo ?? 0), 0) + (d.frete ?? 0), desconto: d.itens.reduce((s, i) => s + (i.desconto ?? 0), 0) + (d.desconto ?? 0),
      total, usuario_id: c.usuario.id, obs: d.obs, xml: d.xml || null, sem_nota: Number(d.com_nota === false),
    });
    d.itens.forEach((i, k) => {
      let pid = i.produto_id ?? null;
      if (!pid) {
        if (!i.novo?.nome) throw new Erro(`Item ${k + 1}: escolha o produto ou cadastre um novo.`);
        // Dois itens da mesma nota podem trazer o mesmo código de barras (lotes diferentes).
        pid = (i.novo.ean && c.bd.um('SELECT id FROM produtos WHERE ean = ? AND unido_id IS NULL', i.novo.ean)?.id) || salvarProduto(c, { ...i.novo, codigo: i.novo.codigo || proximoCodigo(c) });
      }
      const fator = i.fator || 1000;
      const quantidade = Math.round((i.quantidade * fator) / 1000);
      if (quantidade <= 0) throw new Erro(`Item ${k + 1}: quantidade inválida.`);
      const custo4 = Math.round((custos[k]! * 100_000) / quantidade);
      const lote_id = estoque.entrar(c, pid!, 'compra', { quantidade, custo4, lote: i.lote, validade: i.validade }, { tipo: 'compra', id: compra });
      c.bd.inserir('compra_itens', { compra_id: compra, produto_id: pid, quantidade, custo4, total: custos[k], lote_id, valor: i.valor - (i.desconto ?? 0) - descs[k]!, outras: i.acrescimo ?? 0 });
      if (i.codigo_fornecedor) {
        c.bd.exec(`INSERT INTO fornecedor_produtos (fornecedor_id, codigo, produto_id, fator, ultimo_custo4, ultima_compra) VALUES (?,?,?,?,?,?)
          ON CONFLICT(fornecedor_id, codigo) DO UPDATE SET produto_id=excluded.produto_id, fator=excluded.fator, ultimo_custo4=excluded.ultimo_custo4, ultima_compra=excluded.ultima_compra`, forn, i.codigo_fornecedor, pid, fator, custo4, hoje());
      }
      estoque.pedidoRecebido(c, pid!);
      for (const e of i.precos_embalagens ?? []) {
        const v = c.bd.um('SELECT * FROM produto_embalagens WHERE id = ? AND produto_id = ? AND ativo = 1', e.id, pid);
        if (!v || v.preco === e.preco || !(e.preco > 0)) continue;
        c.bd.atualizar('produto_embalagens', e.id, { preco: e.preco });
        c.auditar('produto.preco', 'produto', pid, { de: v.preco, para: e.preco, origem: `${v.nome}, compra ${d.numero ?? compra}` });
      }
      if (i.preco_novo && i.preco_novo > 0) mudarPreco(c, pid!, i.preco_novo, `Compra ${d.numero ?? compra}`);
    });
    const cat = c.bd.valor(`SELECT id FROM categorias_fin WHERE nome = 'Compra de mercadorias'`);
    gerarParcelas(c, compra, forn, cat, `Compra NF ${d.numero || compra}`, d);
    c.auditar('compra.lancamento', 'compra', compra, { total, itens: d.itens.length });
    return { id: compra, total };
  });
}

export function cancelar(c: Contexto, id: number, motivo: string) {
  c.exigir('compras.gerir');
  c.bd.transacao(() => {
    const k = c.bd.um('SELECT * FROM compras WHERE id = ?', id);
    if (!k) throw naoAchou('Compra');
    if (k.status === 'cancelada') throw new Erro('Esta compra já foi cancelada.');
    if (devolvidoDaCompra(c.bd, id).size) throw new Erro('Parte desta mercadoria já foi devolvida ao fornecedor. Cancele antes a nota de devolução.');
    if (c.bd.valor(`SELECT COUNT(*) FROM titulos WHERE compra_id = ? AND pago > 0`, id)) throw new Erro('Há parcela paga. Estorne o pagamento antes.');
    for (const i of c.bd.todos('SELECT * FROM compra_itens WHERE compra_id = ?', id)) {
      estoque.sair(c, i.produto_id, 'cancelamento_compra', i.quantidade, { tipo: 'compra', id, obs: motivo }, { lote_id: i.lote_id ?? undefined, aceitaVencido: true });
    }
    c.bd.exec(`UPDATE titulos SET status = 'cancelado' WHERE compra_id = ?`, id);
    c.bd.atualizar('compras', id, { status: 'cancelada', obs: k.obs ? `${k.obs}. Cancelada: ${motivo}` : motivo });
    c.auditar('compra.cancelamento', 'compra', id, { motivo });
  });
}

/* ---------- Produtos ---------- */
export function mudarPreco(c: Contexto, id: number, preco: number, origem: string) {
  const antes = c.bd.valor('SELECT preco FROM produtos WHERE id = ?', id);
  if (antes === preco) return;
  c.bd.atualizar('produtos', id, { preco, atualizado_em: agora() });
  c.auditar('produto.preco', 'produto', id, { de: antes, para: preco, origem });
}

const CAMPOS_PRODUTO = ['codigo', 'ean', 'nome', 'categoria_id', 'marca', 'unidade', 'preco', 'preco_atacado', 'qtd_atacado', 'desconto_max', 'preco_min', 'margem', 'estoque_min', 'estoque_max', 'local', 'controla_estoque', 'controla_lote', 'fracionado', 'codigo_balanca', 'granel_origem_id', 'granel_fator', 'exige_receita', 'registro_mapa', 'principio_ativo', 'classe', 'carencia', 'indicacao', 'ciclo_dias', 'ciclo_texto', 'ncm', 'cest', 'origem', 'perfil_fiscal_id', 'ibscbs_classificacao', 'favorito', 'ativo', 'obs'];

const semEspaco = (s: string) => s.replace(/\s+/g, '');
export const embalagensDe = (bd: Banco, produto_id: number) => bd.todos('SELECT id, nome, unidade, fator, preco, ean FROM produto_embalagens WHERE produto_id = ? AND ativo = 1 ORDER BY fator, id', produto_id) as Embalagem[];
/** Junta as embalagens numa lista de produtos sem uma consulta por linha. */
export function comEmbalagens<T extends Linha>(bd: Banco, l: T[], chave = 'id'): (T & { embalagens: Embalagem[] })[] {
  const por = new Map<number, Embalagem[]>();
  for (const { produto_id, ...e } of l.length ? bd.todos('SELECT produto_id, id, nome, unidade, fator, preco, ean FROM produto_embalagens WHERE ativo = 1 ORDER BY fator, id') : []) por.set(produto_id, [...(por.get(produto_id) ?? []), e as Embalagem]);
  return l.map((x) => ({ ...x, embalagens: por.get(x[chave]) ?? [] }));
}
function salvarEmbalagens(c: Contexto, p: Linha, lista: Partial<Embalagem>[]) {
  const antes = new Map(embalagensDe(c.bd, p.id).map((e) => [e.id, e]));
  const nomes = new Set<string>();
  // Primeiro tira as que saíram: o código de barras fica livre para outra.
  for (const id of antes.keys()) if (!lista.some((e) => e.id === id)) c.bd.atualizar('produto_embalagens', id, { ativo: 0, ean: null });
  for (const x of lista) {
    const nome = x.nome?.trim() ?? '';
    if (!nome) throw new Erro('Dê um nome para cada embalagem, como “Saco 25 kg”.');
    if (nomes.has(normaliza(nome))) throw new Erro(`A embalagem “${nome}” está repetida.`);
    nomes.add(normaliza(nome));
    if (!x.fator || x.fator <= 0) throw new Erro(`Informe quantos ${p.unidade} tem em “${nome}”.`);
    if (!p.fracionado && x.fator % 1000 !== 0) throw new Erro(`“${nome}” precisa ter uma quantidade inteira de ${p.unidade}.`);
    if (x.preco === 0) x.preco = null;
    const ean = x.ean?.trim() || null;
    const o = ean && (c.bd.um('SELECT nome, unido_id FROM produtos WHERE ean = ?', ean) ?? c.bd.um('SELECT p.nome, NULL AS unido_id FROM produto_embalagens e JOIN produtos p ON p.id = e.produto_id WHERE e.ean = ? AND e.id <> ?', ean, x.id ?? 0));
    if (o && o.unido_id === p.id) c.bd.exec('UPDATE produtos SET ean = NULL WHERE ean = ?', ean);
    else if (o) throw new Erro(`O código de barras de “${nome}” já está em ${o.nome}.`);
    const v = x.id ? antes.get(x.id) : undefined;
    if (x.id && !v) throw naoAchou('Embalagem');
    const d = { nome, unidade: x.unidade ?? 'UN', fator: x.fator, preco: x.preco ?? null, ean };
    if (v) {
      c.bd.atualizar('produto_embalagens', v.id, d);
      const valor = (e: { preco: number | null; fator: number }) => e.preco ?? Math.round((p.preco * e.fator) / 1000);
      if (v.preco !== d.preco) c.auditar('produto.preco', 'produto', p.id, { de: valor(v), para: valor(d), origem: nome });
    } else c.bd.inserir('produto_embalagens', { produto_id: p.id, ...d });
  }
}

/** Alteração rápida, direto da lista de produtos: só valor de venda, nome e descrição. */
export function mudarPrecoEDescricao(c: Contexto, id: number, d: { nome: string; indicacao?: string | null; preco: number; preco_atacado?: number | null; desconto_max?: number | null; preco_min?: number | null; embalagens?: { id: number; preco: number }[] }) {
  c.exigir('produtos.preco', 'Mudar o valor de venda, o nome ou a descrição do produto precisa de autorização.');
  const atual = c.bd.um('SELECT * FROM produtos WHERE id = ?', id);
  if (!atual) throw naoAchou('Produto');
  const atacado = d.preco_atacado ?? atual.preco_atacado;
  if (atacado && atacado > d.preco) throw new Erro('O preço de atacado não pode passar do preço normal.');
  c.bd.transacao(() => {
    salvarProduto(c, { nome: d.nome, indicacao: d.indicacao?.trim() || null, preco: d.preco, ...(d.preco_atacado ? { preco_atacado: d.preco_atacado } : {}), desconto_max: d.desconto_max, preco_min: d.preco_min }, id);
    for (const x of d.embalagens ?? []) {
      const e = c.bd.um('SELECT * FROM produto_embalagens WHERE id = ? AND produto_id = ? AND ativo = 1', x.id, id);
      if (!e) throw naoAchou('Embalagem');
      if (e.preco === null || e.preco === x.preco) continue;
      c.bd.atualizar('produto_embalagens', e.id, { preco: x.preco });
      c.auditar('produto.preco', 'produto', id, { de: e.preco, para: x.preco, origem: e.nome });
    }
  });
}
export function salvarProduto(c: Contexto, d: Linha, id?: number): number {
  const atual = id ? c.bd.um('SELECT * FROM produtos WHERE id = ?', id) : undefined;
  if (id && !atual) throw naoAchou('Produto');
  if (atual?.unido_id) throw new Erro(`Este cadastro foi juntado a "${c.bd.valor('SELECT nome FROM produtos WHERE id = ?', atual.unido_id)}". Altere por lá.`);
  const p: Linha = Object.fromEntries(CAMPOS_PRODUTO.filter((k) => d[k] !== undefined).map((k) => [k, typeof d[k] === 'boolean' ? Number(d[k]) : d[k] === '' ? null : d[k]]));
  const m: Linha = { ...atual, ...p };
  m.codigo = p.codigo = m.codigo ? String(m.codigo).trim() : proximoCodigo(c);
  if (!m.nome?.trim()) throw new Erro('Informe o nome do produto.');
  if ((m.preco ?? 0) < 0) throw new Erro('O preço não pode ser negativo.');
  if (m.preco_min && m.preco_min > m.preco) throw new Erro('O preço mínimo não pode passar do valor de venda.');
  if (m.ncm && !/^\d{8}$/.test(m.ncm)) throw new Erro('O NCM deve ter 8 números.');
  if (m.preco_atacado && !m.qtd_atacado) throw new Erro('Informe a partir de qual quantidade vale o preço de atacado.');
  if (m.granel_origem_id) {
    if (m.granel_origem_id === id) throw new Erro('O produto não pode ser granel dele mesmo.');
    if (!(m.granel_fator > 0)) throw new Erro('Informe quanto rende cada embalagem fechada.');
    if (c.bd.um('SELECT granel_origem_id FROM produtos WHERE id = ?', m.granel_origem_id)?.granel_origem_id) throw new Erro('A embalagem fechada não pode ser outro produto a granel.');
  }
  const naEmbalagem = m.ean && c.bd.um('SELECT e.nome, e.produto_id, p.nome AS produto FROM produto_embalagens e JOIN produtos p ON p.id = e.produto_id WHERE e.ean = ?', m.ean);
  if (naEmbalagem && !(naEmbalagem.produto_id === id && d.embalagens)) throw new Erro(`Este código de barras já é da embalagem “${naEmbalagem.nome}” de ${naEmbalagem.produto}.`);
  for (const [campo, rotulo] of [['codigo', 'código'], ['ean', 'código de barras'], ['codigo_balanca', 'código de balança']] as const) {
    const o = m[campo] && c.bd.um(`SELECT id, nome, unido_id FROM produtos WHERE ${campo} = ? AND id <> ?`, m[campo], id ?? 0);
    // Código guardado de um cadastro já juntado a este: agora é dele.
    if (o && id && o.unido_id === id && campo !== 'codigo') c.bd.atualizar('produtos', o.id, { [campo]: null });
    else if (o) throw new Erro(`Já existe outro produto com este ${rotulo}: ${o.nome}.`);
  }
  if (atual && Number(m.controla_lote) !== atual.controla_lote && atual.estoque !== 0) throw new Erro('Zere o estoque antes de ligar ou desligar o controle de lote.');
  // Achar por “ração 25kg” ou pelo código do saco, mesmo com um cadastro só.
  const embs: Partial<Embalagem>[] = d.embalagens ?? (id ? embalagensDe(c.bd, id) : []);
  p.busca = normaliza(m.nome, m.codigo, m.ean, m.marca, m.principio_ativo, m.registro_mapa, ...embs.flatMap((e) => [e.nome, semEspaco(e.nome ?? ''), e.ean]),
    ...(id ? c.bd.todos('SELECT nome, codigo, ean FROM produtos WHERE unido_id = ?', id).flatMap((x) => [x.nome, x.codigo, x.ean]) : []));
  if (atual) {
    const mudou = ['preco', 'preco_atacado', 'nome', 'indicacao', 'desconto_max', 'preco_min'].some((k) => p[k] !== undefined && (p[k] ?? null) !== (atual[k] ?? null));
    const precos = new Map((id ? embalagensDe(c.bd, id) : []).map((e) => [e.id, e.preco ?? null]));
    if (mudou || d.embalagens?.some((e: Linha) => e.id && precos.has(e.id) && precos.get(e.id) !== (e.preco ?? null))) c.exigir('produtos.preco', 'Mudar o valor de venda, o nome ou a descrição do produto precisa de autorização.');
  }
  p.atualizado_em = agora();
  if (!id) {
    const novo = c.bd.inserir('produtos', { ...p, criado_em: agora() });
    if (embs.length) salvarEmbalagens(c, { ...m, id: novo }, embs);
    return novo;
  }
  c.bd.atualizar('produtos', id, p);
  if (d.embalagens || !m.fracionado) salvarEmbalagens(c, { ...m, id }, embs);
  if (p.preco !== undefined && p.preco !== atual!.preco) c.auditar('produto.preco', 'produto', id, { de: atual!.preco, para: p.preco, origem: 'Cadastro' });
  return id;
}

export const sugerirPreco = (custo4: number, margem: number | null) => (margem ? precoPorMargem(custo4, margem) : null);

/** Importa planilha (produtos ou clientes) de outro sistema, como o MaxData. Casa pelo código ou código de barras. */
export function importarProdutos(c: Contexto, linhas: Linha[], simular: boolean) {
  c.exigir('produtos.editar');
  const r = { novos: 0, atualizados: 0, erros: [] as { linha: number; erro: string }[] };
  const CANCELA = Symbol();
  try {
    c.bd.transacao(() => {
      linhas.forEach((l, k) => {
        try {
          c.bd.transacao(() => {
          const { categoria, estoque: saldo, custo4, lote, validade, embalagens, ...campos } = l;
          if (categoria) {
            campos.categoria_id = c.bd.um('SELECT id FROM categorias WHERE nome = ?', categoria)?.id ?? c.bd.inserir('categorias', { nome: categoria });
          }
          const ex = (campos.codigo && c.bd.um('SELECT id FROM produtos WHERE codigo = ?', campos.codigo)) || (campos.ean && c.bd.um('SELECT id FROM produtos WHERE ean = ?', campos.ean));
          const id = salvarProduto(c, { ...campos, controla_lote: ex ? undefined : lote ? 1 : campos.controla_lote, embalagens: ex ? undefined : embalagens }, ex?.id);
          if (!ex) {
            if (saldo > 0) estoque.entrar(c, id, 'implantacao', { quantidade: saldo, custo4: custo4 ?? 0, lote, validade }, { tipo: 'importacao' });
            else if (custo4) c.bd.atualizar('produtos', id, { custo4, ultimo_custo4: custo4 });
          }
          r[ex ? 'atualizados' : 'novos']++;
          });
        } catch (e) {
          if (!(e instanceof Erro)) throw e;
          r.erros.push({ linha: k + 2, erro: e.message });
        }
      });
      if (simular) throw CANCELA;
      c.auditar('produto.importacao', undefined, null, { novos: r.novos, atualizados: r.atualizados, erros: r.erros.length });
    });
  } catch (e) {
    if (e !== CANCELA) throw e;
  }
  return r;
}
