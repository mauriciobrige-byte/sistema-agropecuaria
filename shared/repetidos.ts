/** Reconhece o mesmo produto cadastrado várias vezes, uma por tamanho: "Ração X 10kg", "Ração X 25 kg", "Ração X (granel)". */
const limpa = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const KG = /(\d+(?:[.,]\d+)?)\s*(?:kgs?|kilos?|quilos?)\b/;
const PACOTE = /\b(?:fardo|fd|caixa|cx|pacote|pct|display|engradado)\s*(?:com|c\/|de|x)?\s*(\d+)\s*(?:unidades|unid|und|uni|un)?\b/;
const SOLTO = /\b(?:a\s+)?granel\b|\bsolt[oa]\b|\bavuls[oa]\b|\bfracionad[oa]\b|\bpor\s+(?:kg|kilo|quilo|unidade)\b/g;

/** Nome sem o tamanho. ml, g e litro ficam: frasco de 50 ml e de 500 ml são produtos diferentes. "10 a 20kg" é o peso do animal, não o do saco. */
export function nomeBase(nome: string) {
  const n = limpa(nome);
  if (/\d\s*(?:a|ate|-)\s*\d+(?:[.,]\d+)?\s*(?:kg|kilo|quilo)/.test(n)) return n.replace(/[^a-z0-9]+/g, ' ').trim();
  return n.replace(PACOTE, ' ').replace(KG, ' ').replace(SOLTO, ' ').replace(/\b(?:saco|sc|saca|sacaria|fardo|caixa|unidade)\b/g, ' ').replace(/[^a-z0-9%]+/g, ' ').trim();
}
/** Quanto tem em cada um, pelo nome, em milésimos: "Saco 25kg" → 25.000. */
export function tamanhoDe(nome: string): { fator: number; tipo: 'kg' | 'un' } | null {
  const n = limpa(nome);
  const kg = KG.exec(n);
  if (kg) return { fator: Math.round(Number(kg[1]!.replace(',', '.')) * 1000), tipo: 'kg' };
  const p = PACOTE.exec(n);
  return p && Number(p[1]) > 0 ? { fator: Number(p[1]) * 1000, tipo: 'un' } : null;
}
/** Nome para mostrar no cadastro que fica, com acentos e maiúsculas do original. */
export function nomeLimpo(nome: string) {
  return nome.replace(/\(\s*(?:a\s+)?granel\s*\)/gi, ' ').replace(/\b(?:a\s+)?granel\b/gi, ' ')
    .replace(/\b(?:fardo|fd|caixa|cx|pacote|pct|display)\s*(?:com|c\/|de|x)?\s*\d+\s*(?:unidades|unid|und|uni|un)?\b/gi, ' ')
    .replace(/\b(?:saco|sc|saca)?\s*(?:de\s+)?\d+(?:[.,]\d+)?\s*(?:kgs?|kilos?|quilos?)\b/gi, ' ').replace(/\b(?:solt[oa]|avuls[oa])\b/gi, ' ')
    .replace(/\(\s*\)/g, ' ').replace(/\s+/g, ' ').replace(/[\s,\-–/]+$/, '').trim();
}
const NOMES: Record<string, string> = { SC: 'Saco', FD: 'Fardo', CX: 'Caixa', PCT: 'Pacote', BD: 'Balde', GL: 'Galão', DZ: 'Dúzia' };
export const nomeEmbalagem = (nome: string, unidade: string, fator: number, base: string) => {
  const q = String(fator / 1000).replace('.', ',');
  if (base === 'KG') return `Saco ${q} kg`;
  const tipo = NOMES[unidade] ?? (/\b(fardo|fd)\b/i.test(nome) ? 'Fardo' : /\b(pacote|pct)\b/i.test(nome) ? 'Pacote' : 'Caixa');
  return `${tipo} com ${q}`;
};
