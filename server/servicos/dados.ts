import { z } from 'zod';
import { docValido, limpaDoc } from '../../shared/documentos.ts';
import { textoEmbalagens, type TipoDado } from '../../shared/planilha.ts';
import { lerBoleto } from '../../shared/boleto.ts';
import { type Linha, normaliza } from '../banco.ts';
import { agora, type Contexto, Erro, hoje } from '../nucleo.ts';
import { curto, data, explicar, opc, pos, texto } from '../rotas/comum.ts';
import { embalagensDe } from './compras.ts';
import { veFiado } from './fiado.ts';

export function exportar(c: Contexto, tipo: TipoDado, tudo: boolean): Linha[] {
  c.exigir('dados.exportar');
  const linhas = ler(c, tipo, tudo);
  c.auditar('dados.exportar', undefined, null, { tipo, linhas: linhas.length });
  return linhas;
}
function ler(c: Contexto, tipo: TipoDado, tudo: boolean): Linha[] {
  if (tipo === 'clientes') {
    c.exigir('clientes.ver');
    const l = c.bd.todos('SELECT nome, apelido, doc, ie, indicador_ie, telefone, email, cep, logradouro, numero, complemento, bairro, municipio, uf, propriedade, atividade, autorizados, nascimento, limite, prazo_dias, obs FROM clientes WHERE ativo = 1 ORDER BY nome');
    if (!veFiado(c)) for (const x of l) { delete x.limite; delete x.prazo_dias; }
    return l;
  }
  if (tipo === 'produtos') {
    c.exigir('produtos.ver');
    return c.bd.todos(`SELECT p.id, p.codigo, p.ean, p.nome, k.nome AS categoria, p.marca, p.unidade, p.preco, p.custo4, p.estoque, p.estoque_min, p.preco_atacado, p.qtd_atacado, p.fracionado, p.ncm, p.cest, p.local, p.exige_receita, p.registro_mapa, p.principio_ativo, p.controla_lote
      FROM produtos p LEFT JOIN categorias k ON k.id = p.categoria_id WHERE p.ativo = 1 AND p.unido_id IS NULL ORDER BY p.nome`).map(({ id, controla_lote, ...p }) => {
      if (!c.pode('produtos.ver_custo')) delete p.custo4;
      // Com mais de um lote na prateleira não cabe em uma linha: sai só o saldo.
      const lotes = controla_lote ? c.bd.todos('SELECT lote, validade FROM lotes WHERE produto_id = ? AND quantidade > 0 LIMIT 2', id) : [];
      return { ...p, fracionado: p.fracionado ? 'Sim' : null, exige_receita: p.exige_receita === 'nao' ? null : p.exige_receita, embalagens: textoEmbalagens(embalagensDe(c.bd, id) as any) || null, ...(lotes.length === 1 ? lotes[0] : {}) };
    });
  }
  c.exigir('financeiro.ver');
  return c.bd.todos(`SELECT t.descricao, COALESCE(c.nome, f.nome) AS pessoa, COALESCE(c.doc, f.doc) AS doc, t.documento, t.parcela, k.nome AS categoria, t.emissao, t.vencimento, t.valor, t.pago, CASE t.status WHEN 'pago' THEN 'Paga' ELSE 'Em aberto' END AS situacao, t.codigo_barras, t.obs
    FROM titulos t LEFT JOIN clientes c ON c.id = t.cliente_id LEFT JOIN fornecedores f ON f.id = t.fornecedor_id LEFT JOIN categorias_fin k ON k.id = t.categoria_id WHERE t.tipo = ? AND t.status IN (${tudo ? `'aberto','pago'` : `'aberto'`}) ORDER BY t.vencimento, t.id`, tipo);
}

const linhaConta = z.object({
  descricao: opc, pessoa: opc, doc: opc, documento: opc, parcela: opc, categoria: opc, emissao: data.nullish(), vencimento: data, valor: pos.min(1, 'informe o valor'), pago: pos.nullish(),
  situacao: curto.nullish(), codigo_barras: opc, obs: texto.nullish(),
});
type Resultado = { novos: number; atualizados: number; pulados: number; criados: string[]; total: number; erros: { linha: number; erro: string }[] };

/** Só entra o que falta pagar ou receber. A mesma conta não entra duas vezes, mesmo importando o arquivo de novo. */
export function importarContas(c: Contexto, tipo: 'pagar' | 'receber', linhas: Linha[], simular: boolean): Resultado {
  c.exigir('financeiro.editar');
  const bd = c.bd;
  const r: Resultado = { novos: 0, atualizados: 0, pulados: 0, criados: [], total: 0, erros: [] };
  const tabela = tipo === 'pagar' ? 'fornecedores' : 'clientes';
  const coluna = tipo === 'pagar' ? 'fornecedor_id' : 'cliente_id';
  const porDoc = new Map<string, number>();
  const porNome = new Map<string, Set<number>>();
  const guardar = (p: Linha) => {
    if (p.doc) porDoc.set(p.doc, p.id);
    const n = normaliza(p.nome);
    porNome.set(n, (porNome.get(n) ?? new Set()).add(p.id));
  };
  bd.todos(`SELECT id, nome, doc FROM ${tabela} WHERE ativo = 1`).forEach(guardar);
  const categorias = new Map(bd.todos('SELECT id, nome FROM categorias_fin WHERE tipo = ?', tipo).map((x) => [normaliza(x.nome), x.id as number]));
  const padrao = (pessoa: number | null) => categorias.get(normaliza(tipo === 'pagar' ? 'Outras despesas' : pessoa ? 'Venda a prazo' : 'Outras receitas'));
  // Duas contas idênticas no arquivo são duas contas; a que já estava no sistema antes não entra de novo.
  const antes = new Map<string, number>();

  const pessoaDe = (d: z.infer<typeof linhaConta>): number | null => {
    const doc = limpaDoc(d.doc);
    if (doc && !docValido(doc)) throw new Erro('CPF ou CNPJ inválido.');
    if (doc && porDoc.has(doc)) return porDoc.get(doc)!;
    if (!d.pessoa) {
      if (doc) throw new Erro(`Não há ${tipo === 'pagar' ? 'fornecedor' : 'cliente'} com este CPF ou CNPJ.`);
      return null;
    }
    const mesmos = [...(porNome.get(normaliza(d.pessoa)) ?? [])];
    if (mesmos.length === 1) return mesmos[0]!;
    if (mesmos.length > 1) throw new Erro(`Há ${mesmos.length} cadastros com o nome ${d.pessoa}. Informe o CPF ou CNPJ na planilha.`);
    if (tipo === 'receber') throw new Erro(`O cliente ${d.pessoa} não está cadastrado. Importe os clientes primeiro.`);
    const id = bd.inserir('fornecedores', { nome: d.pessoa, doc: doc || null, busca: normaliza(d.pessoa, doc), criado_em: agora() });
    guardar({ id, nome: d.pessoa, doc });
    r.criados.push(d.pessoa);
    return id;
  };
  const DESFAZ = Symbol();
  try {
    bd.transacao(() => {
      linhas.forEach((l, k) => {
        const n = r.criados.length;
        try {
          bd.transacao(() => {
            const d = linhaConta.parse(l);
            const saldo = d.valor - (d.pago ?? 0);
            if (saldo <= 0 || /^(pag|receb|quit|liquid|baix|cancel)/.test(normaliza(d.situacao))) { r.pulados++; return; }
            const pessoa = pessoaDe(d);
            const descricao = d.descricao || (d.documento ? `Documento ${d.documento}` : d.pessoa ? `Conta de ${d.pessoa}` : null);
            if (!descricao || descricao.length < 2) throw new Erro('Informe a descrição, o documento ou o nome.');
            const cod = d.codigo_barras ? lerBoleto(d.codigo_barras, hoje()) : null;
            if (cod && 'erro' in cod) throw new Erro(cod.erro);
            if (cod && bd.um(`SELECT 1 FROM titulos WHERE codigo_barras = ? AND status <> 'cancelado'`, cod.linha)) { r.atualizados++; return; }
            const chave = JSON.stringify([pessoa, descricao, d.documento, d.parcela, d.vencimento, d.valor, saldo]);
            // Conta que entrou já com parte paga ficou gravada pelo saldo: por isso os dois valores.
            if (!antes.has(chave)) antes.set(chave, bd.valor(`SELECT COUNT(*) FROM titulos WHERE tipo = ? AND status <> 'cancelado' AND ${coluna} IS ? AND descricao = ? AND documento IS ? AND parcela IS ? AND vencimento = ? AND valor IN (?, ?)`, tipo, pessoa, descricao, d.documento, d.parcela, d.vencimento, d.valor, saldo));
            const resta = antes.get(chave)!;
            if (resta > 0) { antes.set(chave, resta - 1); r.atualizados++; return; }
            const cat = d.categoria ? categorias.get(normaliza(d.categoria)) : padrao(pessoa);
            if (!cat) throw new Erro(`A categoria ${d.categoria ?? 'padrão'} não existe em contas a ${tipo}.`);
            const obs = [d.obs, d.pago ? `Entrou pelo saldo. Valor original: R$ ${(d.valor / 100).toFixed(2).replace('.', ',')}.` : null].filter(Boolean).join(' ');
            bd.inserir('titulos', { tipo, [coluna]: pessoa, categoria_id: cat, descricao, documento: d.documento, parcela: d.parcela, emissao: d.emissao ?? hoje(), vencimento: d.vencimento, valor: saldo, obs: obs || null, codigo_barras: cod && 'linha' in cod ? cod.linha : null, criado_em: agora() });
            r.novos++;
            r.total += saldo;
          });
        } catch (e) {
          // O fornecedor criado nesta linha foi desfeito junto com ela.
          for (const nome of r.criados.splice(n)) { porNome.delete(normaliza(nome)); const doc = limpaDoc(l.doc); if (doc) porDoc.delete(doc); }
          if (e instanceof Erro) r.erros.push({ linha: k + 2, erro: e.message });
          else if (e instanceof z.ZodError) r.erros.push({ linha: k + 2, erro: explicar(e) });
          else throw e;
        }
      });
      if (simular) throw DESFAZ;
      c.auditar('conta.importacao', undefined, null, { tipo, novas: r.novos, total: r.total, erros: r.erros.length });
    });
  } catch (e) { if (e !== DESFAZ) throw e; }
  return r;
}
