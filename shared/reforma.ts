import { aplicaPct } from './numeros.ts';

/*
 * Reforma tributária do consumo (LC 214/2025) na NF-e e na NFC-e.
 * - 2026: CBS 0,9% e IBS 0,1%, só informados. Não entram no total.
 * - 2027: PIS e Cofins acabam. CBS de 10,4% (Resolução do Senado 61/2026: 10,5% menos 0,1) e IBS de 0,1%.
 * - O imposto é "por fora": o valor do produto na nota vai sem ele, e o total que o cliente paga vai com ele (NT 2026.008 v1.01).
 * - Simples Nacional: IBS e CBS dentro do DAS, em campos próprios, obrigatórios na nota de mercadoria em 01/03/2027 (NT 2026.005).
 * Percentuais em centésimos de 1% (10,4% = 1040), como no resto do sistema.
 */
export type Classe = { nome: string; cst: string; reducao: number; adiado?: boolean };
export const CLASSES: Record<string, Classe> = {
  '000001': { nome: 'Tributação normal', cst: '000', reducao: 0 },
  '200038': { nome: 'Insumo agropecuário: 60% de redução', cst: '200', reducao: 60 },
  '200036': { nome: 'Produto do campo, in natura: 60% de redução', cst: '200', reducao: 60 },
  '200003': { nome: 'Cesta básica: imposto zero', cst: '200', reducao: 100 },
};
/** Insumo do Anexo IX vendido a produtor rural não contribuinte: o recolhimento fica para depois (LC 214, art. 138). */
export const ADIADO = '515001';
export const classe = (cod: string): Classe | undefined => (cod === ADIADO ? { nome: 'Insumo para produtor rural: imposto adiado', cst: '515', reducao: 60, adiado: true } : CLASSES[cod]);

const ANEXO_IX = ['31', '3808', '2301', '2302', '2303', '2304', '2305', '2306', '2307', '2308', '230990', '3002', '3004', '0511', '0601', '0602', '10', '12'];
const PET = /\b(c[aã]es|c[aã]o|gatos?|felinos?|caninos?|pet|dog|cat|filhotes?|aqu[aá]rio)\b/i;
/** Palpite pelo NCM e pelo nome, para o contador conferir. Animal doméstico não tem a redução. */
export function sugerirClasse(ncm: string | null, nome: string): string {
  return ncm && ANEXO_IX.some((p) => ncm.startsWith(p)) && !PET.test(nome) ? '200038' : '000001';
}

export type Aliquotas = { cbs: number; uf: number; mun: number };
export function aliquotas(ano: number, cbsInformada = 0): Aliquotas | null {
  if (ano <= 2026) return { cbs: 90, uf: 10, mun: 0 };
  if (ano > 2028) return null;
  const cbs = cbsInformada || (ano === 2027 ? 1040 : 0); // a de 2028 ainda será fixada
  return cbs ? { cbs, uf: 5, mun: 5 } : null;
}

/** Como esta loja informa IBS e CBS em uma nota desta data. `null`: ainda não informa. */
export function modoIbsCbs(regime: string, f: { simples_ibscbs: string; enviar_ibscbs: boolean }, dia: string): 'regular' | 'simples' | null {
  if (regime === '4') return null; // o MEI não preenche
  if (regime === '3') return dia >= '2026-08-03' ? 'regular' : null;
  if (f.simples_ibscbs === 'regular') return dia >= '2027-01-01' ? 'regular' : null;
  return dia >= '2027-03-01' || (f.enviar_ibscbs && dia >= '2027-01-01') ? 'simples' : null;
}

const parte = (base: number, aliq: number, cl: Classe) => Math.round((base * aliq * (100 - cl.reducao)) / 1_000_000);
export type Conta = { valor: number; icms: number; base: number; cbs: number; uf: number; mun: number };
/** Do que o cliente paga para o valor do produto sem IBS e CBS. O ICMS fica dentro do valor e fora da base dos novos impostos. */
export function separar(pago: number, icmsPct: number, icmsReducao: number, al: Aliquotas, cl: Classe): Conta {
  const conta = (valor: number): Conta => {
    const icms = icmsPct ? aplicaPct(valor - aplicaPct(valor, icmsReducao), icmsPct) : 0;
    const base = valor - icms;
    return cl.adiado ? { valor, icms, base, cbs: 0, uf: 0, mun: 0 } : { valor, icms, base, cbs: parte(base, al.cbs, cl), uf: parte(base, al.uf, cl), mun: parte(base, al.mun, cl) };
  };
  const soma = (c: Conta) => c.valor + c.cbs + c.uf + c.mun;
  const t = cl.adiado ? 0 : ((al.cbs + al.uf + al.mun) * (100 - cl.reducao)) / 1_000_000;
  const i = (icmsPct / 10_000) * (1 - icmsReducao / 10_000);
  let c = conta(Math.round(pago / (1 + (1 - i) * t)));
  while (soma(c) > pago && c.valor > 0) c = conta(c.valor - 1);
  while (soma(conta(c.valor + 1)) <= pago && c.valor < pago) c = conta(c.valor + 1);
  // Às vezes nenhum valor em centavos fecha: o que sobra (até 3 centavos) entra um em cada imposto, dentro da tolerância da SEFAZ.
  let sobra = pago - soma(c);
  c = { ...c };
  for (const k of ['cbs', 'uf', 'mun'] as const) if (sobra > 0) { c[k]++; sobra--; }
  c.valor += sobra;
  return c;
}
/** Em 2026 os novos impostos são só informados: a base tira ICMS, PIS e Cofins e o total não muda. */
export const informar = (base: number, al: Aliquotas, cl: Classe) => (cl.adiado ? { cbs: 0, uf: 0, mun: 0 } : { cbs: parte(base, al.cbs, cl), uf: parte(base, al.uf, cl), mun: parte(base, al.mun, cl) });
