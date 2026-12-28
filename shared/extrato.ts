/* Leitura do extrato do banco: OFX (o mais seguro) ou CSV. */
export type LinhaExtrato = { chave: string; data: string; valor: number; descricao: string };
export type Extrato = { conta: string; saldo: number | null; linhas: LinhaExtrato[] };

const dataIso = (t: string): string | null => {
  const s = t.trim();
  const a = /^(\d{4})-?(\d{2})-?(\d{2})/.exec(s), b = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})\b/.exec(s);
  const [y, m, d] = a ? [a[1]!, a[2]!, a[3]!] : b ? [b[3]!.length === 2 ? `20${b[3]}` : b[3]!, b[2]!.padStart(2, '0'), b[1]!.padStart(2, '0')] : ['', '', ''];
  return y && Number(m) >= 1 && Number(m) <= 12 && Number(d) >= 1 && Number(d) <= 31 ? `${y}-${m}-${d}` : null;
};
/** "1.234,56", "-1234.56", "R$ 10,00 D" ou "(10,00)" para centavos. */
export function valorExtrato(t: string): number | null {
  let s = t.replace(/R\$|\s|"/g, '');
  const menos = /^-|-$|^\(.*\)$|D$/i.test(s);
  s = s.replace(/[^\d.,]/g, '');
  if (!/\d/.test(s)) return null;
  const v = s.lastIndexOf(','), p = s.lastIndexOf('.');
  // O separador decimal é o último; "1.234" sem vírgula é milhar.
  if (v > p) s = s.replaceAll('.', '').replace(',', '.');
  else if (p > v) s = v >= 0 || s.indexOf('.') !== p ? s.replaceAll(',', '').replace(/\.(?=.*\.)/g, '') : s.length - p - 1 === 3 ? s.replace('.', '') : s;
  const n = Math.round(Number(s) * 100);
  return Number.isFinite(n) ? (menos ? -n : n) : null;
}
/** O mesmo lançamento importado duas vezes tem a mesma chave; dois iguais no mesmo dia, não. */
function semCodigo(ls: Omit<LinhaExtrato, 'chave'>[]): LinhaExtrato[] {
  const vistos = new Map<string, number>();
  return ls.map((l) => { const k = `${l.data}|${l.valor}|${l.descricao}`; const n = (vistos.get(k) ?? 0) + 1; vistos.set(k, n); return { ...l, chave: `${k}|${n}` }; });
}
const desfaz = (s: string) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));

function lerOfx(t: string): Extrato {
  // No OFX antigo as etiquetas não fecham: o valor vai até a próxima ou até o fim da linha.
  const campo = (b: string, k: string) => desfaz(new RegExp(`<${k}>([^<\\r\\n]*)`, 'i').exec(b)?.[1]?.trim() ?? '');
  const linhas: LinhaExtrato[] = [];
  const soltas: Omit<LinhaExtrato, 'chave'>[] = [];
  const ids = new Set<string>();
  for (const b of t.split(/<STMTTRN>/i).slice(1)) {
    const data = dataIso(campo(b, 'DTPOSTED')), valor = valorExtrato(campo(b, 'TRNAMT'));
    if (!data || !valor) continue;
    const descricao = [campo(b, 'NAME'), campo(b, 'MEMO')].filter((x, i, a) => x && a.indexOf(x) === i).join(' - ').replace(/\s+/g, ' ') || 'Sem descrição';
    const id = campo(b, 'FITID');
    // Há banco que repete o código em lançamentos diferentes.
    const chave = id && `${id}|${data}|${valor}`;
    if (chave && !ids.has(chave)) { ids.add(chave); linhas.push({ chave, data, valor, descricao }); } else soltas.push({ data, valor, descricao });
  }
  const saldo = /<LEDGERBAL>([\s\S]*?)(?:<\/LEDGERBAL>|<AVAILBAL>|$)/i.exec(t)?.[1];
  return { conta: [campo(t, 'BANKID'), campo(t, 'ACCTID')].filter(Boolean).join(' / ') || 'Conta', saldo: saldo ? valorExtrato(campo(saldo, 'BALAMT')) : null, linhas: [...linhas, ...semCodigo(soltas)] };
}
function lerCsv(t: string): Extrato {
  const sep = [';', '\t', ','].map((s) => [s, t.split(/\r?\n/).slice(0, 30).reduce((n, l) => n + l.split(s).length - 1, 0)] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const cols = (l: string) => { const r: string[] = []; let a = '', q = false; for (const c of l) { if (c === '"') q = !q; else if (c === sep && !q) { r.push(a); a = ''; } else a += c; } return [...r, a].map((x) => x.trim()); };
  const ls = t.split(/\r?\n/).filter((l) => l.trim()).map(cols);
  const limpo = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const cab = ls.findIndex((l) => l.some((c) => /^data/.test(limpo(c))) && l.some((c) => /valor|credito|debito|entrada|saida/.test(limpo(c))));
  if (cab < 0) throw new Error('Não achei as colunas de data e valor. Baixe o extrato em OFX no site do banco.');
  const h = ls[cab]!.map(limpo);
  const ach = (r: RegExp) => h.findIndex((c) => r.test(c));
  const iData = ach(/^data/), iValor = ach(/^valor(?!.*saldo)/), iC = ach(/credito|entrada/), iD = ach(/debito|saida/), iTipo = ach(/^tipo$|^d\/c$|^natureza/);
  const iDesc = h.map((c, i) => (/descri|historico|lancamento|titulo|detalhe|favorecido|nome|memo|transacao/.test(c) && i !== iData && i !== iValor ? i : -1)).filter((i) => i >= 0);
  const soltas = ls.slice(cab + 1).flatMap((l) => {
    const data = dataIso(l[iData] ?? '');
    let valor = iValor >= 0 ? valorExtrato(l[iValor] ?? '') : null;
    if (valor === null) { const c = iC >= 0 ? valorExtrato(l[iC] ?? '') : null, d = iD >= 0 ? valorExtrato(l[iD] ?? '') : null; valor = c ? Math.abs(c) : d ? -Math.abs(d) : null; }
    if (valor !== null && valor > 0 && iTipo >= 0 && /^d|saida/.test(limpo(l[iTipo] ?? ''))) valor = -valor;
    const descricao = iDesc.map((i) => l[i]).filter(Boolean).join(' - ').replace(/\s+/g, ' ') || 'Sem descrição';
    return data && valor && !/^saldo/i.test(descricao) ? [{ data, valor, descricao }] : [];
  });
  return { conta: 'Conta', saldo: null, linhas: semCodigo(soltas) };
}
export function lerExtrato(t: string): Extrato {
  const r = /<OFX>|<STMTTRN>/i.test(t) ? lerOfx(t) : lerCsv(t);
  if (!r.linhas.length) throw new Error('Não achei nenhum lançamento neste arquivo.');
  return r;
}
