export const soDigitos = (s: string | null | undefined) => (s ?? '').replace(/\D/g, '');
/** CPF/CNPJ sem pontuação. Mantém letras por causa do CNPJ alfanumérico (a partir de jul/2026). */
export const limpaDoc = (s: string | null | undefined) => (s ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');

export function cpfValido(cpf: string): boolean {
  const c = limpaDoc(cpf);
  if (!/^\d{11}$/.test(c) || /^(\d)\1+$/.test(c)) return false;
  for (const n of [9, 10]) {
    let s = 0;
    for (let i = 0; i < n; i++) s += Number(c[i]) * (n + 1 - i);
    if (((s * 10) % 11) % 10 !== Number(c[n])) return false;
  }
  return true;
}

export function cnpjValido(cnpj: string): boolean {
  const c = limpaDoc(cnpj);
  if (!/^[0-9A-Z]{12}\d{2}$/.test(c) || /^(\d)\1+$/.test(c)) return false;
  const dv = (n: number) => {
    let s = 0;
    let peso = 2;
    for (let i = n - 1; i >= 0; i--) {
      s += (c.charCodeAt(i) - 48) * peso;
      peso = peso === 9 ? 2 : peso + 1;
    }
    const r = s % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return dv(12) === Number(c[12]) && dv(13) === Number(c[13]);
}

export const docValido = (d: string) => {
  const c = limpaDoc(d);
  return c.length === 11 ? cpfValido(c) : cnpjValido(c);
};

export function formataDoc(d: string | null | undefined): string {
  const c = limpaDoc(d);
  if (c.length === 11) return c.replace(/(.{3})(.{3})(.{3})(.{2})/, '$1.$2.$3-$4');
  if (c.length === 14) return c.replace(/(.{2})(.{3})(.{3})(.{4})(.{2})/, '$1.$2.$3/$4-$5');
  return c;
}
export function formataFone(f: string | null | undefined): string {
  const c = soDigitos(f);
  if (c.length === 11) return c.replace(/(\d{2})(\d{5})(\d{4})/, '($1) $2-$3');
  if (c.length === 10) return c.replace(/(\d{2})(\d{4})(\d{4})/, '($1) $2-$3');
  return f ?? '';
}
export function linkWhats(fone: string | null | undefined, texto: string): string {
  let c = soDigitos(fone);
  if (c.length === 10 || c.length === 11) c = `55${c}`;
  return `https://wa.me/${c}?text=${encodeURIComponent(texto)}`;
}

export function dvEan(corpo: string): number {
  let s = 0;
  for (let i = 0; i < corpo.length; i++) s += Number(corpo[corpo.length - 1 - i]) * (i % 2 === 0 ? 3 : 1);
  return (10 - (s % 10)) % 10;
}
export const eanValido = (e: string) => /^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(e) && dvEan(e.slice(0, -1)) === Number(e.slice(-1));

export const UFS = ['AC','AL','AM','AP','BA','CE','DF','ES','GO','MA','MG','MS','MT','PA','PB','PE','PI','PR','RJ','RN','RO','RR','RS','SC','SE','SP','TO'] as const;

/** Dígito verificador da chave de acesso da nota (44 posições). Aceita o CNPJ alfanumérico. */
export function chaveValida(chave: string): boolean {
  const c = limpaDoc(chave);
  if (!/^\d{6}[0-9A-Z]{12}\d{26}$/.test(c)) return false;
  let s = 0;
  for (let i = 0; i < 43; i++) s += (c.charCodeAt(42 - i) - 48) * ((i % 8) + 2);
  const r = s % 11;
  return Number(c[43]) === (r < 2 ? 0 : 11 - r);
}
/** O que dá para saber só com a chave impressa no DANFE. */
export function lerChave(chave: string) {
  const c = limpaDoc(chave);
  if (!chaveValida(c)) return null;
  return { chave: c, mes: `20${c.slice(2, 4)}-${c.slice(4, 6)}`, cnpj: c.slice(6, 20), modelo: c.slice(20, 22), serie: String(Number(c.slice(22, 25))), numero: String(Number(c.slice(25, 34))) };
}
