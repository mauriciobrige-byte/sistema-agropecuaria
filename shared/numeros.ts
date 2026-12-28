/**
 * Convenções numéricas do sistema (nada de ponto flutuante em dinheiro):
 *  - preços e totais: inteiro em CENTAVOS            (R$ 12,50  -> 1250)
 *  - quantidades:     inteiro em MILÉSIMOS           (1,250 kg  -> 1250)
 *  - custos (custo4): inteiro com 4 CASAS DECIMAIS   (R$ 0,1234 -> 1234)
 *  - percentuais:     inteiro em centésimos de %     (12,50%    -> 1250)
 */
export const totalItem = (precoCent: number, qtdMil: number) => Math.round((precoCent * qtdMil) / 1000);
/** Custo total em centavos de uma quantidade. */
export const custoTotal = (custo4: number, qtdMil: number) => Math.round((custo4 * qtdMil) / 100_000);
export const aplicaPct = (valor: number, pct: number) => Math.round((valor * pct) / 10_000);

const nfReais = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const nfQtd = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 });
const nfNum = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const reais = (cent: number | null | undefined) => nfReais.format((cent ?? 0) / 100);
export const reaisCusto = (c4: number | null | undefined) => nfReais.format((c4 ?? 0) / 10_000);
export const numero2 = (cent: number | null | undefined) => nfNum.format((cent ?? 0) / 100);
export const qtd = (mil: number | null | undefined) => nfQtd.format((mil ?? 0) / 1000);
export const pct = (p: number | null | undefined) => `${nfQtd.format((p ?? 0) / 100)}%`;

/** Lê "1.234,56", "1234.56", "12,5" ou "R$ 3" e devolve inteiro com `casas` decimais. Inválido -> null. */
export function lerNumero(texto: string | number | null | undefined, casas: number): number | null {
  if (texto === null || texto === undefined) return null;
  let s = String(texto).replace(/[R$\s%]/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  // "1.500" em dinheiro é mil e quinhentos; em peso (3 casas) é um quilo e meio.
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(s) && (casas === 2 || s.split('.').length > 2)) s = s.replace(/\./g, '');
  if (!/^-?\d*\.?\d*$/.test(s) || !/\d/.test(s)) return null;
  const n = Math.round(Number(s) * 10 ** casas);
  return Number.isSafeInteger(n) ? n : null;
}
export const lerReais = (t: string | number | null | undefined) => lerNumero(t, 2);
export const lerQtd = (t: string | number | null | undefined) => lerNumero(t, 3);
/** Quantidade com a medida junto: em um produto por KG, "200g", "0,2kg" e "0,2" dão o mesmo. Medida que não serve para a unidade: null. */
export function lerMedida(t: string | null | undefined, unidade: string): number | null {
  const m = /^\s*([\d.,]+)\s*(kg|g|l|ml)?\s*$/i.exec(t ?? '');
  if (!m) return null;
  const de = m[2]?.toUpperCase();
  if (!de || de === unidade) return lerQtd(m[1]);
  const menor = de === 'G' && unidade === 'KG' || de === 'ML' && unidade === 'L', maior = de === 'KG' && unidade === 'G' || de === 'L' && unidade === 'ML';
  // Mil gramas em um quilo: o milésimo de quilo guardado no sistema é um grama.
  return menor ? lerNumero(m[1], 0) : maior ? (lerNumero(m[1], 3) ?? 0) * 1000 || null : null;
}
export const lerCusto = (t: string | number | null | undefined) => lerNumero(t, 4);

/** Divide `valor` proporcionalmente aos `pesos`, sem perder nem criar centavos. */
export function ratear(valor: number, pesos: number[]): number[] {
  const soma = pesos.reduce((a, b) => a + b, 0);
  if (soma <= 0) return pesos.map(() => 0);
  let acumPeso = 0;
  let acumValor = 0;
  return pesos.map((p) => {
    acumPeso += p;
    const alvo = Math.round((valor * acumPeso) / soma);
    const parte = alvo - acumValor;
    acumValor = alvo;
    return parte;
  });
}

/** Preço de venda (centavos) para atingir a margem de lucro sobre a VENDA. margem em centésimos de %. */
export const precoPorMargem = (custo4: number, margem: number) =>
  margem >= 10_000 ? 0 : Math.round(custo4 / 100 / (1 - margem / 10_000));
export const margemDe = (preco: number, custo4: number) =>
  preco > 0 ? Math.round(((preco - custo4 / 100) / preco) * 10_000) : 0;

export function dataBr(iso: string | null | undefined): string {
  if (!iso) return '';
  const [a, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${a}`;
}
export const dataHoraBr = (iso: string | null | undefined) => (iso ? `${dataBr(iso)} ${iso.slice(11, 16)}` : '');
export function somaDias(iso: string, dias: number): string {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}
export function somaMeses(iso: string, meses: number): string {
  const [a, m, d] = iso.slice(0, 10).split('-').map(Number) as [number, number, number];
  const ultimo = new Date(Date.UTC(a, m - 1 + meses + 1, 0)).getUTCDate();
  return new Date(Date.UTC(a, m - 1 + meses, Math.min(d, ultimo))).toISOString().slice(0, 10);
}
export const diasEntre = (de: string, ate: string) =>
  Math.round((Date.parse(`${ate.slice(0, 10)}T12:00:00Z`) - Date.parse(`${de.slice(0, 10)}T12:00:00Z`)) / 86_400_000);
/** Lucro sobre a venda, em centésimos de %. */
export const margemPct = (lucro: number, venda: number) => (venda > 0 ? Math.round((lucro / venda) * 10_000) : 0);
