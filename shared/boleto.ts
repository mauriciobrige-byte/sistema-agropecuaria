import { somaDias } from './numeros.ts';

/* Boleto brasileiro: 44 dígitos no código de barras, 47 na linha digitável (bancos) ou 48 (água, luz, tributos). */
const mod10 = (s: string) => {
  let t = 0;
  [...s].reverse().forEach((d, i) => { const n = Number(d) * (i % 2 ? 1 : 2); t += n > 9 ? n - 9 : n; });
  return String((10 - (t % 10)) % 10);
};
const soma11 = (s: string) => [...s].reverse().reduce((t, d, i) => t + Number(d) * ((i % 8) + 2), 0) % 11;
const dvBanco = (s: string) => { const r = 11 - soma11(s); return r > 9 ? '1' : String(r); };
const dvConvenio = (s: string) => { const r = soma11(s); return r < 2 ? '0' : String(r === 10 ? 1 : 11 - r); };

export type BoletoLido = { tipo: 'banco' | 'convenio'; barras: string; linha: string; valor: number | null; vencimento: string | null };

/** O fator de vencimento chegou a 9999 em 21/02/2025 e voltou a 1000 no dia seguinte: vale a data mais perto de hoje. */
function vencimentoDoFator(fator: number, hoje: string): string | null {
  if (!fator) return null;
  const antigo = somaDias('1997-10-07', fator);
  if (fator < 1000) return antigo;
  const novo = somaDias('2025-02-22', fator - 1000);
  const longe = (d: string) => Math.abs(Date.parse(d) - Date.parse(hoje));
  return longe(novo) <= longe(antigo) ? novo : antigo;
}
export const linhaDoBoleto = (b: string) => {
  const livre = b.slice(19);
  const c = [b.slice(0, 4) + livre.slice(0, 5), livre.slice(5, 15), livre.slice(15, 25)];
  return `${c.map((x) => x + mod10(x)).join('')}${b[4]}${b.slice(5, 19)}`;
};
/** Monta um código de barras bancário válido. */
export function montarBarras(banco: string, vencimento: string, valor: number, livre: string) {
  const fator = 1000 + (((Math.round((Date.parse(vencimento) - Date.parse('2025-02-22')) / 86_400_000) % 9000) + 9000) % 9000);
  const sem = `${banco}9${String(fator).padStart(4, '0')}${String(valor).padStart(10, '0')}${livre}`;
  return sem.slice(0, 4) + dvBanco(sem) + sem.slice(4);
}

/** Aceita o que o leitor lê, a linha digitável copiada ou digitada. Devolve o motivo quando não confere. */
export function lerBoleto(texto: string, hoje: string): BoletoLido | { erro: string } {
  const n = texto.replace(/\D/g, '');
  const conv = n[0] === '8';
  if (n.length === 47 && !conv) {
    const b = `${n.slice(0, 4)}${n.slice(32)}${n.slice(4, 9)}${n.slice(10, 20)}${n.slice(21, 31)}`;
    if (linhaDoBoleto(b) !== n) return { erro: 'A linha digitável não confere. Revise os números.' };
    return lerBoleto(b, hoje);
  }
  if (n.length === 48 && conv) {
    const dv = '67'.includes(n[2]!) ? mod10 : dvConvenio;
    const blocos = [0, 12, 24, 36].map((i) => n.slice(i, i + 12));
    if (blocos.some((x) => dv(x.slice(0, 11)) !== x[11])) return { erro: 'A linha digitável não confere. Revise os números.' };
    return lerBoleto(blocos.map((x) => x.slice(0, 11)).join(''), hoje);
  }
  if (n.length !== 44) return { erro: `São 44, 47 ou 48 números; aqui há ${n.length}.` };
  if (conv) {
    const dv = '67'.includes(n[2]!) ? mod10 : dvConvenio;
    if (dv(n.slice(0, 3) + n.slice(4)) !== n[3]) return { erro: 'O código de barras não confere.' };
    const linha = [0, 11, 22, 33].map((i) => n.slice(i, i + 11)).map((x) => x + dv(x)).join('');
    // Só os tipos 6 e 8 trazem o valor em reais.
    return { tipo: 'convenio', barras: n, linha, valor: '68'.includes(n[2]!) ? Number(n.slice(4, 15)) || null : null, vencimento: null };
  }
  if (dvBanco(n.slice(0, 4) + n.slice(5)) !== n[4]) return { erro: 'O código de barras não confere.' };
  return { tipo: 'banco', barras: n, linha: linhaDoBoleto(n), valor: Number(n.slice(9, 19)) || null, vencimento: vencimentoDoFator(Number(n.slice(5, 9)), hoje) };
}
export const formataLinha = (l: string | null | undefined) => {
  if (!l) return '';
  if (l.length === 47) return l.replace(/(.{5})(.{5})(.{5})(.{6})(.{5})(.{6})(.)(.{14})/, '$1.$2 $3.$4 $5.$6 $7 $8');
  if (l.length === 48) return l.replace(/(.{11})(.)/g, '$1-$2 ').trim();
  return l;
};

/** Barras do padrão Intercalado 2 de 5, usado nos boletos. Devolve larguras alternando barra e espaço. */
export function barrasItf(numero: string): { x: number; w: number }[] {
  const P = ['00110', '10001', '01001', '11000', '00101', '10100', '01100', '00011', '10010', '01010'];
  const larguras = [1, 1, 1, 1];
  for (let i = 0; i < numero.length; i += 2) {
    const a = P[Number(numero[i])]!, b = P[Number(numero[i + 1])]!;
    for (let k = 0; k < 5; k++) larguras.push(a[k] === '1' ? 3 : 1, b[k] === '1' ? 3 : 1);
  }
  larguras.push(3, 1, 1);
  let x = 0;
  return larguras.flatMap((w, i) => { const r = { x, w }; x += w; return i % 2 ? [] : [r]; });
}
