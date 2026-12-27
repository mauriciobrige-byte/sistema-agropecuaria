import { XMLParser } from 'fast-xml-parser';
import { eanValido, limpaDoc } from '../../shared/documentos.ts';
import { precoPorMargem, ratear } from '../../shared/numeros.ts';
import { type Linha, normaliza } from '../banco.ts';
import { lerConfig } from '../config.ts';
import { agora, type Contexto, Erro, hoje, naoAchou } from '../nucleo.ts';
import * as estoque from './estoque.ts';

const lista = <T,>(x: T | T[] | undefined): T[] => (x === undefined || x === null ? [] : Array.isArray(x) ? x : [x]);
const cent = (v: unknown) => Math.round(Number(v ?? 0) * 100) || 0;
const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', parseTagValue: false, processEntities: { enabled: true, maxTotalExpansions: 5000 } });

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
    const vinculo = forn && c.bd.um('SELECT produto_id, fator FROM fornecedor_produtos WHERE fornecedor_id = ? AND codigo = ?', forn.id, String(p.cProd));
    const porEan = !vinculo && ean ? c.bd.um('SELECT id FROM produtos WHERE ean = ?', ean) : null;
    const imposto = JSON.stringify(d.imposto ?? {});
    const soma = (tag: string) => cent(new RegExp(`"${tag}":"([\\d.]+)"`).exec(imposto)?.[1]);
    const r = lista<any>(p.rastro)[0];
    return {
      n: n + 1, codigo: String(p.cProd), nome: String(p.xProd), ean, ncm: String(p.NCM ?? ''), cest: p.CEST ? String(p.CEST) : null, unidade: String(p.uCom ?? 'UN').toUpperCase().slice(0, 6),
      quantidade: Math.round(Number(p.qCom) * 1000), valor: cent(p.vProd), acrescimo: cent(p.vFrete) + cent(p.vSeg) + cent(p.vOutro) + soma('vIPI') + soma('vICMSST') + soma('vFCPST'), desconto: cent(p.vDesc),
      lote: r?.nLote ? String(r.nLote) : null, validade: r?.dVal ? String(r.dVal).slice(0, 10) : null, varios_lotes: lista(p.rastro).length > 1,
      origem: /"orig":"(\d)"/.exec(imposto)?.[1] ?? '0', produto_id: (vinculo?.produto_id ?? porEan?.id ?? null) as number | null, fator: (vinculo?.fator ?? 1000) as number,
    };
  });
  const ide = nfe.ide ?? {};
  const total = cent(nfe.total?.ICMSTot?.vNF);
  const dups = lista<any>(nfe.cobr?.dup).map((d) => ({ documento: String(d.nDup ?? ''), vencimento: String(d.dVenc ?? hoje()).slice(0, 10), valor: cent(d.vDup) }));
  return {
    avisos, chave, numero: String(ide.nNF ?? ''), serie: String(ide.serie ?? ''), emissao: String(ide.dhEmi ?? ide.dEmi ?? '').slice(0, 10), total, itens,
    parcelas: dups, fornecedor: { id: forn?.id ?? null, nome: String(e.xNome ?? ''), fantasia: e.xFant ? String(e.xFant) : null, doc: docForn, ie: e.IE ? String(e.IE) : null, telefone: e.enderEmit?.fone ? String(e.enderEmit.fone) : null, municipio: e.enderEmit?.xMun ?? null, uf: e.enderEmit?.UF ?? null },
  };
}

export type ItemCompra = {
  produto_id?: number | null; novo?: Linha | null; codigo_fornecedor?: string | null; quantidade: number; fator?: number;
  valor: number; acrescimo?: number; desconto?: number; lote?: string | null; validade?: string | null; preco_novo?: number | null;
};
export type DadosCompra = {
  fornecedor_id?: number | null; fornecedor?: Linha | null; numero?: string; serie?: string; chave?: string | null; emissao?: string; frete?: number; desconto?: number;
  itens: ItemCompra[]; parcelas?: { vencimento: string; valor: number; documento?: string; paga?: boolean }[]; xml?: string | null; obs?: string;
};

export function proximoCodigo(c: Contexto): string {
  const n = c.bd.valor<number | null>(`SELECT MAX(CAST(codigo AS INTEGER)) FROM produtos WHERE codigo NOT GLOB '*[^0-9]*' AND LENGTH(codigo) <= 6`);
  return String((n ?? 0) + 1);
}

export function lancar(c: Contexto, d: DadosCompra) {
  c.exigir('compras.gerir');
  if (!d.itens.length) throw new Erro('A compra não tem itens.');
  return c.bd.transacao(() => {
    let forn = d.fornecedor_id ?? null;
    if (!forn) {
      const f = d.fornecedor;
      if (!f?.nome) throw new Erro('Informe o fornecedor.');
      forn = (f.doc && c.bd.um('SELECT id FROM fornecedores WHERE doc = ?', f.doc)?.id) || c.bd.inserir('fornecedores', {
        nome: f.nome, fantasia: f.fantasia, doc: f.doc || null, ie: f.ie, telefone: f.telefone, municipio: f.municipio, uf: f.uf, busca: normaliza(f.nome, f.fantasia, f.doc), criado_em: agora(),
      });
    }
    const antiga = d.chave && c.bd.um('SELECT id, status FROM compras WHERE chave = ?', d.chave);
    if (antiga && antiga.status !== 'cancelada') throw new Erro('Esta nota já foi lançada.', 409, 'DUPLICADA');
    if (antiga) c.bd.atualizar('compras', antiga.id, { chave: null });
    const produtos = d.itens.reduce((s, i) => s + i.valor, 0);
    const fretes = ratear(d.frete ?? 0, d.itens.map((i) => i.valor));
    const descs = ratear(d.desconto ?? 0, d.itens.map((i) => i.valor));
    const custos = d.itens.map((i, k) => i.valor + (i.acrescimo ?? 0) - (i.desconto ?? 0) + fretes[k]! - descs[k]!);
    const total = custos.reduce((a, b) => a + b, 0);
    const compra = c.bd.inserir('compras', {
      fornecedor_id: forn, numero: d.numero, serie: d.serie, chave: d.chave || null, emissao: d.emissao || hoje(), entrada_em: agora(), produtos,
      acrescimos: d.itens.reduce((s, i) => s + (i.acrescimo ?? 0), 0) + (d.frete ?? 0), desconto: d.itens.reduce((s, i) => s + (i.desconto ?? 0), 0) + (d.desconto ?? 0),
      total, usuario_id: c.usuario.id, obs: d.obs, xml: d.xml || null,
    });
    d.itens.forEach((i, k) => {
      let pid = i.produto_id ?? null;
      if (!pid) {
        if (!i.novo?.nome) throw new Erro(`Item ${k + 1}: escolha o produto ou cadastre um novo.`);
        // Dois itens da mesma nota podem trazer o mesmo código de barras (lotes diferentes).
        pid = (i.novo.ean && c.bd.um('SELECT id FROM produtos WHERE ean = ?', i.novo.ean)?.id) || salvarProduto(c, { ...i.novo, codigo: i.novo.codigo || proximoCodigo(c) });
      }
      const fator = i.fator || 1000;
      const quantidade = Math.round((i.quantidade * fator) / 1000);
      if (quantidade <= 0) throw new Erro(`Item ${k + 1}: quantidade inválida.`);
      const custo4 = Math.round((custos[k]! * 100_000) / quantidade);
      const lote_id = estoque.entrar(c, pid!, 'compra', { quantidade, custo4, lote: i.lote, validade: i.validade }, { tipo: 'compra', id: compra });
      c.bd.inserir('compra_itens', { compra_id: compra, produto_id: pid, quantidade, custo4, total: custos[k], lote_id });
      if (i.codigo_fornecedor) {
        c.bd.exec(`INSERT INTO fornecedor_produtos (fornecedor_id, codigo, produto_id, fator, ultimo_custo4, ultima_compra) VALUES (?,?,?,?,?,?)
          ON CONFLICT(fornecedor_id, codigo) DO UPDATE SET produto_id=excluded.produto_id, fator=excluded.fator, ultimo_custo4=excluded.ultimo_custo4, ultima_compra=excluded.ultima_compra`, forn, i.codigo_fornecedor, pid, fator, custo4, hoje());
      }
      if (i.preco_novo && i.preco_novo > 0) mudarPreco(c, pid!, i.preco_novo, `Compra ${d.numero ?? compra}`);
    });
    const parcelas = d.parcelas ?? [];
    const cat = c.bd.valor(`SELECT id FROM categorias_fin WHERE nome = 'Compra de mercadorias'`);
    parcelas.forEach((p, k) => {
      if (p.valor <= 0) throw new Erro('Há parcela com valor inválido.');
      const t = c.bd.inserir('titulos', { tipo: 'pagar', fornecedor_id: forn, categoria_id: cat, descricao: `Compra NF ${d.numero || compra}`, documento: p.documento || d.numero, parcela: `${k + 1}/${parcelas.length}`, emissao: d.emissao || hoje(), vencimento: p.vencimento, valor: p.valor, pago: p.paga ? p.valor : 0, status: p.paga ? 'pago' : 'aberto', compra_id: compra, criado_em: agora() });
      if (p.paga) c.bd.inserir('baixas', { titulo_id: t, quando: agora(), data: hoje(), principal: p.valor, forma: 'transferencia', usuario_id: c.usuario.id });
    });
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
    if (c.bd.valor(`SELECT COUNT(*) FROM titulos WHERE compra_id = ? AND pago > 0`, id)) throw new Erro('Há parcela paga. Estorne o pagamento antes.');
    for (const i of c.bd.todos('SELECT * FROM compra_itens WHERE compra_id = ?', id)) {
      estoque.sair(c, i.produto_id, 'cancelamento_compra', i.quantidade, { tipo: 'compra', id, obs: motivo }, { lote_id: i.lote_id ?? undefined, aceitaVencido: true });
    }
    c.bd.exec(`UPDATE titulos SET status = 'cancelado' WHERE compra_id = ?`, id);
    c.bd.atualizar('compras', id, { status: 'cancelada', obs: motivo });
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

const CAMPOS_PRODUTO = ['codigo', 'ean', 'nome', 'categoria_id', 'marca', 'unidade', 'preco', 'preco_atacado', 'qtd_atacado', 'margem', 'estoque_min', 'estoque_max', 'local', 'controla_estoque', 'controla_lote', 'fracionado', 'codigo_balanca', 'granel_origem_id', 'granel_fator', 'exige_receita', 'registro_mapa', 'principio_ativo', 'classe', 'carencia', 'indicacao', 'ciclo_dias', 'ciclo_texto', 'ncm', 'cest', 'origem', 'perfil_fiscal_id', 'favorito', 'ativo', 'obs'];

export function salvarProduto(c: Contexto, d: Linha, id?: number): number {
  const atual = id ? c.bd.um('SELECT * FROM produtos WHERE id = ?', id) : undefined;
  if (id && !atual) throw naoAchou('Produto');
  const p: Linha = Object.fromEntries(CAMPOS_PRODUTO.filter((k) => d[k] !== undefined).map((k) => [k, typeof d[k] === 'boolean' ? Number(d[k]) : d[k] === '' ? null : d[k]]));
  const m: Linha = { ...atual, ...p };
  m.codigo = p.codigo = m.codigo ? String(m.codigo).trim() : proximoCodigo(c);
  if (!m.nome?.trim()) throw new Erro('Informe o nome do produto.');
  if ((m.preco ?? 0) < 0) throw new Erro('O preço não pode ser negativo.');
  if (m.ncm && !/^\d{8}$/.test(m.ncm)) throw new Erro('O NCM deve ter 8 números.');
  if (m.preco_atacado && !m.qtd_atacado) throw new Erro('Informe a partir de qual quantidade vale o preço de atacado.');
  if (m.granel_origem_id) {
    if (m.granel_origem_id === id) throw new Erro('O produto não pode ser granel dele mesmo.');
    if (!(m.granel_fator > 0)) throw new Erro('Informe quanto rende cada embalagem fechada.');
    if (c.bd.um('SELECT granel_origem_id FROM produtos WHERE id = ?', m.granel_origem_id)?.granel_origem_id) throw new Erro('A embalagem fechada não pode ser outro produto a granel.');
  }
  for (const [campo, rotulo] of [['codigo', 'código'], ['ean', 'código de barras'], ['codigo_balanca', 'código de balança']] as const) {
    const o = m[campo] && c.bd.um(`SELECT id, nome FROM produtos WHERE ${campo} = ? AND id <> ?`, m[campo], id ?? 0);
    if (o) throw new Erro(`Já existe outro produto com este ${rotulo}: ${o.nome}.`);
  }
  if (atual && Number(m.controla_lote) !== atual.controla_lote && atual.estoque !== 0) throw new Erro('Zere o estoque antes de ligar ou desligar o controle de lote.');
  p.busca = normaliza(m.nome, m.codigo, m.ean, m.marca, m.principio_ativo, m.registro_mapa);
  p.atualizado_em = agora();
  if (!id) return c.bd.inserir('produtos', { ...p, criado_em: agora() });
  c.bd.atualizar('produtos', id, p);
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
          const { categoria, estoque: saldo, custo4, lote, validade, ...campos } = l;
          if (categoria) {
            campos.categoria_id = c.bd.um('SELECT id FROM categorias WHERE nome = ?', categoria)?.id ?? c.bd.inserir('categorias', { nome: categoria });
          }
          const ex = (campos.codigo && c.bd.um('SELECT id FROM produtos WHERE codigo = ?', campos.codigo)) || (campos.ean && c.bd.um('SELECT id FROM produtos WHERE ean = ?', campos.ean));
          const id = salvarProduto(c, { ...campos, controla_lote: ex ? undefined : lote ? 1 : campos.controla_lote }, ex?.id);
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
