import { aplicaPct, totalItem, ratear } from './numeros.ts';

export type Promocao = { tipo: 'preco' | 'percentual'; valor: number };
type BasePreco = { preco: number; preco_atacado?: number | null; qtd_atacado?: number | null; promocao?: Promocao | null };

/** Melhor preço automático: tabela, atacado (pela quantidade) ou promoção vigente. */
export function precoAutomatico(p: BasePreco, qtdMil: number): { preco: number; motivo: 'tabela' | 'atacado' | 'promocao' } {
  let r: { preco: number; motivo: 'tabela' | 'atacado' | 'promocao' } = { preco: p.preco, motivo: 'tabela' };
  if (p.preco_atacado && p.qtd_atacado && qtdMil >= p.qtd_atacado && p.preco_atacado < r.preco) r = { preco: p.preco_atacado, motivo: 'atacado' };
  if (p.promocao) {
    const v = p.promocao.tipo === 'preco' ? p.promocao.valor : p.preco - aplicaPct(p.preco, p.promocao.valor);
    if (v > 0 && v < r.preco) r = { preco: v, motivo: 'promocao' };
  }
  return r;
}

/** Jeito de vender um produto: saco de 25 KG, fardo com 10, caixa com 12. `fator` é quanto sai do estoque, em milésimos da unidade do produto. */
export type Embalagem = { id: number; nome: string; unidade: string; fator: number; preco: number | null; ean: string | null };
/** Preço do que está sendo vendido. Sem preço próprio, a embalagem custa o proporcional, com atacado e promoção do produto. */
export function precoVenda(p: BasePreco, e: Pick<Embalagem, 'fator' | 'preco'> | null | undefined, qtdMil: number): ReturnType<typeof precoAutomatico> {
  if (!e) return precoAutomatico(p, qtdMil);
  if (e.preco === null) {
    const r = precoAutomatico(p, paraEstoque(e, qtdMil));
    return { ...r, preco: Math.round((r.preco * e.fator) / 1000) };
  }
  // Promoção em % vale para todos os tamanhos; a de preço fixo é só da unidade do produto.
  return precoAutomatico({ preco: e.preco, promocao: p.promocao?.tipo === 'percentual' ? p.promocao : null }, qtdMil);
}
/** "Me vê 15 reais de milho": a maior quantidade que não passa do valor, já com atacado e promoção. `fixo` é o preço que a pessoa mudou. */
export function quantidadePorValor(p: BasePreco, valor: number, fixo?: number | null): number {
  const preco = (q: number) => fixo ?? precoVenda(p, null, q).preco;
  let q = 0;
  // A quantidade pode alcançar o preço de atacado, que rende mais: refaz a conta com ele.
  for (let vez = 0; vez < 3; vez++) {
    const u = preco(q);
    if (!(u > 0) || !(valor > 0)) return 0;
    const nova = Math.round((valor * 1000) / u);
    if (nova === q) break;
    q = nova;
  }
  while (q > 0 && totalItem(preco(q), q) > valor) q--;
  return q;
}
/** Embalagens vendidas para a unidade do estoque: 3 sacos de 25 viram 75 KG. */
export const paraEstoque = (e: Pick<Embalagem, 'fator'> | null | undefined, qtdMil: number) => (e ? Math.round((qtdMil * e.fator) / 1000) : qtdMil);
/** Como mostrar um item gravado: "3 SC, Ração (Saco 25 kg)". Pedaço de embalagem (devolução parcial) volta para a unidade do produto. */
export function comoVendido(i: { nome: string; unidade?: string; quantidade: number; emb_nome?: string | null; emb_unidade?: string | null; emb_fator?: number | null }) {
  const nome = i.emb_nome ? `${i.nome} (${i.emb_nome})` : i.nome;
  const inteira = !!i.emb_fator && i.quantidade % i.emb_fator === 0;
  return { nome, inteira, quantidade: inteira ? (i.quantidade / i.emb_fator!) * 1000 : i.quantidade, unidade: (inteira ? i.emb_unidade : i.unidade) ?? '' };
}

/** Etiqueta de balança: 2 + código (n dígitos) + valor ou peso + dígito verificador. */
export function lerEtiquetaBalanca(ean: string, cfg: { digitos_codigo: number; conteudo: 'preco' | 'peso' }) {
  if (!/^2\d{12}$/.test(ean)) return null;
  const n = cfg.digitos_codigo;
  const codigo = ean.slice(1, 1 + n).replace(/^0+(?=\d)/, '');
  const valor = Number(ean.slice(1 + n, 12));
  return cfg.conteudo === 'peso' ? { codigo, peso: valor, preco: null } : { codigo, peso: null, preco: valor };
}

export const FORMAS = {
  dinheiro: { nome: 'Dinheiro', sefaz: '01' },
  pix: { nome: 'Pix', sefaz: '20' },
  debito: { nome: 'Cartão de débito', sefaz: '04' },
  credito: { nome: 'Cartão de crédito', sefaz: '03' },
  carteira: { nome: 'Carteira', sefaz: '05' },
  /** Só em vendas antigas. Hoje a pessoa escolhe boleto ou carteira. */
  prazo: { nome: 'A prazo', sefaz: '05' },
  vale: { nome: 'Crédito do cliente', sefaz: '21' },
  cheque: { nome: 'Cheque', sefaz: '02' },
  boleto: { nome: 'Boleto', sefaz: '15' },
  transferencia: { nome: 'Transferência', sefaz: '18' },
} as const;
export type Forma = keyof typeof FORMAS;
/** O cliente paga depois: não entra na gaveta e vira conta a receber. */
export const ehPrazo = (f: string) => f === 'boleto' || f === 'carteira' || f === 'prazo';
export const nomeForma = (f: string) => (FORMAS as Record<string, { nome: string }>)[f]?.nome ?? f;

export const RECEITAS = {
  nao: 'Não exige',
  veterinaria: 'Receita veterinária',
  controle_especial: 'Controle especial (notificação retida)',
  agronomica: 'Receituário agronômico (defensivo)',
} as const;
export type TipoReceita = keyof typeof RECEITAS;

export const UNIDADES = ['UN', 'KG', 'G', 'SC', 'CX', 'PCT', 'L', 'ML', 'FR', 'DS', 'M', 'M2', 'M3', 'RL', 'PAR', 'FD', 'TON', 'BD', 'GL', 'CT'] as const;
export const UNIDADES_FRACIONADAS = ['KG', 'G', 'L', 'ML', 'M', 'M2', 'M3', 'TON'];

/** Multa e juros simples por atraso, em centavos. */
export function encargos(saldo: number, diasAtraso: number, cfg: { multa: number; juros_mes: number; carencia_dias: number }): number {
  if (diasAtraso <= cfg.carencia_dias || saldo <= 0) return 0;
  return aplicaPct(saldo, cfg.multa) + Math.round((saldo * cfg.juros_mes * diasAtraso) / (10_000 * 30));
}

/** Notas emitidas sem venda. CFOP dentro do estado; fora dele troca o primeiro número por 6. */
export const OPERACOES_NOTA = {
  devolucao_compra: { nome: 'Devolver ao fornecedor', natureza: 'Devolucao de compra para comercializacao', cfop: '5202', cfop_st: '5411', finalidade: 4, sai_estoque: true, dica: 'Mercadoria errada, vencida ou com defeito. Informe a chave da nota do fornecedor.' },
  bonificacao: { nome: 'Brinde ou bonificação', natureza: 'Remessa em bonificacao, doacao ou brinde', cfop: '5910', cfop_st: '5910', finalidade: 1, sai_estoque: true, dica: 'Entrega sem cobrar.' },
  conserto: { nome: 'Enviar para conserto', natureza: 'Remessa para conserto ou reparo', cfop: '5915', cfop_st: '5915', finalidade: 1, sai_estoque: false, dica: 'Equipamento que vai à assistência e volta.' },
  demonstracao: { nome: 'Enviar para demonstração', natureza: 'Remessa para demonstracao', cfop: '5912', cfop_st: '5912', finalidade: 1, sai_estoque: false, dica: 'O produto continua sendo da loja.' },
  outra: { nome: 'Outra saída', natureza: 'Outra saida de mercadoria', cfop: '5949', cfop_st: '5949', finalidade: 1, sai_estoque: true, dica: 'Confirme o CFOP com o contador.' },
} as const;
export type OperacaoNota = keyof typeof OPERACOES_NOTA;

/** Por que a contagem não bateu com o sistema. */
export const CAUSAS = { perda: 'Quebra, vazamento ou perda', venda: 'Saiu sem registrar a venda', entrada: 'Erro na entrada da nota', cadastro: 'Erro de unidade ou cadastro', lugar: 'Estava em outro lugar', desvio: 'Suspeita de desvio', desconhecida: 'Não descobrimos' } as const;

/** Quantas das palavras digitadas aparecem no nome. "25kg" também acha "Saco 25 kg". */
export function palavrasNoNome(nome: string, texto: string): number {
  const limpa = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const n = limpa(nome);
  const junto = n.replaceAll(' ', '');
  return limpa(texto).split(' ').filter((w) => w && (n.includes(w) || junto.includes(w))).length;
}

/** Motivos prontos de sangria e suprimento. "Outro" pede para escrever. */
export const MOTIVOS_CAIXA = {
  sangria: ['Levado ao cofre', 'Depósito no banco', 'Pagamento de despesa', 'Compra para a loja', 'Vale para funcionário', 'Retirada do dono'],
  suprimento: ['Troco', 'Dinheiro vindo do cofre', 'Dinheiro vindo do banco', 'Devolução de vale ou sobra de compra'],
} as const;

/* ---------- Trava de desconto por produto ---------- */
export type TravaDesconto = { desconto_max?: number | null; preco_min?: number | null };
/** Até quanto o item ainda pode cair, em centavos. Negativo: já passou do permitido. `cheio` é o valor pela tabela. */
export function folgaDesconto(p: TravaDesconto, i: { cheio: number; bruto: number; estoque: number }): number {
  const pct = p.desconto_max ?? null;
  const minimo = Math.max(pct === null ? 0 : i.cheio - aplicaPct(i.cheio, pct), p.preco_min ? totalItem(p.preco_min, i.estoque) : 0);
  return i.bruto - Math.min(minimo, i.cheio);
}
/** Divide o desconto da venda só entre os itens que aceitam, sem passar da trava de nenhum. Não coube: null. */
export function repartirDesconto(desconto: number, itens: { bruto: number; folga: number }[]): number[] | null {
  const partes = itens.map(() => 0);
  let resto = desconto;
  while (resto > 0) {
    const cabe = itens.map((i, k) => Math.max(0, i.folga - partes[k]!));
    if (!cabe.some((x) => x > 0)) return null;
    ratear(resto, itens.map((i, k) => (cabe[k] ? i.bruto : 0))).forEach((x, k) => { const y = Math.min(x, cabe[k]!); partes[k]! += y; resto -= y; });
  }
  return partes;
}
export const textoTrava = (p: TravaDesconto, reais: (v: number) => string) => (p.desconto_max === 0 ? 'não entra em desconto' : [p.desconto_max != null && `aceita até ${String(p.desconto_max / 100).replace('.', ',')}%`, p.preco_min && `preço mínimo de ${reais(p.preco_min)}`].filter(Boolean).join(', '));
