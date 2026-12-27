import { aplicaPct } from './numeros.ts';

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
  prazo: { nome: 'Fiado / a prazo', sefaz: '05' },
  vale: { nome: 'Crédito do cliente', sefaz: '21' },
  cheque: { nome: 'Cheque', sefaz: '02' },
  boleto: { nome: 'Boleto', sefaz: '15' },
  transferencia: { nome: 'Transferência', sefaz: '18' },
} as const;
export type Forma = keyof typeof FORMAS;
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
