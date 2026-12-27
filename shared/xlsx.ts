import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type { TipoCel } from './planilha.ts';

/**
 * Planilha do Excel sem intermediário. Em CSV, o Excel transforma código de barras em 7,89E+12 e come o zero do CPF;
 * aqui o texto fica texto, e dinheiro e data continuam sendo número e data.
 */
const xml = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const letra = (n: number): string => (n >= 26 ? letra(Math.floor(n / 26) - 1) : '') + String.fromCharCode(65 + (n % 26));
const DIA0 = Date.UTC(1899, 11, 30);
const serial = (iso: string) => Math.round((Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) - DIA0) / 86_400_000);
const ESTILO: Record<TipoCel, number> = { texto: 0, dinheiro: 2, custo: 5, qtd: 4, data: 3, inteiro: 6 };
const ESCALA: Partial<Record<TipoCel, number>> = { dinheiro: 100, custo: 10_000, qtd: 1000, inteiro: 1 };
const CAB = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

export function paraXlsx(aba: string, colunas: { nome: string; tipo?: TipoCel }[], linhas: unknown[][]): Uint8Array<ArrayBuffer> {
  const texto = (ref: string, v: string, s: number) => `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
  const celula = (v: unknown, c: number, r: number) => {
    if (v === null || v === undefined || v === '') return '';
    const ref = `${letra(c)}${r}`;
    const tipo = colunas[c]!.tipo ?? 'texto';
    if (tipo === 'data' && /^\d{4}-\d{2}-\d{2}/.test(String(v))) return `<c r="${ref}" s="3"><v>${serial(String(v))}</v></c>`;
    const e = ESCALA[tipo];
    return e && typeof v === 'number' ? `<c r="${ref}" s="${ESTILO[tipo]}"><v>${v / e}</v></c>` : texto(ref, String(v), 0);
  };
  const larg = colunas.map((c, i) => Math.min(45, Math.max(c.nome.length, ...linhas.slice(0, 200).map((l) => (l[i] === null || l[i] === undefined ? 0 : String(l[i]).length))) + 3));
  const folha = `${CAB}<worksheet xmlns="${NS}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${larg.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1" style="${ESTILO[colunas[i]!.tipo ?? 'texto']}"/>`).join('')}</cols><sheetData><row r="1">${colunas.map((c, i) => texto(`${letra(i)}1`, c.nome, 1)).join('')}</row>${linhas.map((l, k) => `<row r="${k + 2}">${l.map((v, i) => celula(v, i, k + 2)).join('')}</row>`).join('')}</sheetData></worksheet>`;
  const T = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  const arq: Record<string, string> = {
    '[Content_Types].xml': `${CAB}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${T}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${T}.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${T}.styles+xml"/></Types>`,
    '_rels/.rels': `${CAB}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `${CAB}<workbook xmlns="${NS}" xmlns:r="${REL}"><sheets><sheet name="${xml(aba.slice(0, 31))}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `${CAB}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': `${CAB}<styleSheet xmlns="${NS}"><numFmts count="3"><numFmt numFmtId="164" formatCode="#,##0.###"/><numFmt numFmtId="165" formatCode="#,##0.0000"/><numFmt numFmtId="166" formatCode="dd/mm/yyyy"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="7"><xf numFmtId="49" applyNumberFormat="1"/><xf numFmtId="49" fontId="1" applyFont="1" applyNumberFormat="1"/><xf numFmtId="4" applyNumberFormat="1"/><xf numFmtId="166" applyNumberFormat="1"/><xf numFmtId="164" applyNumberFormat="1"/><xf numFmtId="165" applyNumberFormat="1"/><xf numFmtId="1" applyNumberFormat="1"/></cellXfs></styleSheet>`,
    'xl/worksheets/sheet1.xml': folha,
  };
  return zipSync(Object.fromEntries(Object.entries(arq).map(([k, v]) => [k, strToU8(v)]))) as Uint8Array<ArrayBuffer>;
}

const deXml = (s: string) => s.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) => (e[0] === '#' ? String.fromCodePoint(e[1]!.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[e.toLowerCase()]!));
const atributo = (tag: string, nome: string) => new RegExp(`\\s(?:\\w+:)?${nome}="([^"]*)"`).exec(tag)?.[1];
const textos = (s: string) => [...s.replace(/<(?:\w+:)?rPh[\s>][\s\S]*?<\/(?:\w+:)?rPh>/g, '').matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)].map((m) => deXml(m[1]!)).join('');
const coluna = (ref: string) => [...ref.replace(/\d/g, '')].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

/** Primeira aba da planilha, como texto do jeito que se lê em português: "12,5" e "27/12/2026". */
export function lerXlsx(arquivo: Uint8Array): string[][] {
  let z: Record<string, Uint8Array>;
  try { z = unzipSync(arquivo, { filter: (f) => /^xl\/(workbook\.xml|_rels\/|sharedStrings|styles|worksheets\/[^/]+\.xml)/.test(f.name) && f.originalSize < 200_000_000 }); } catch { throw new Error('Não foi possível abrir a planilha. Salve de novo pelo Excel e tente outra vez.'); }
  const ler = (n: string) => (z[n] ? strFromU8(z[n]) : '');
  const id = atributo(/<(?:\w+:)?sheet\s[^>]*>/.exec(ler('xl/workbook.xml'))?.[0] ?? '', 'id');
  const alvo = [...ler('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\s[^>]*>/g)].map((m) => m[0]).find((r) => atributo(r, 'Id') === id);
  const caminho = (alvo && atributo(alvo, 'Target')?.replace(/^\/?(xl\/)?/, 'xl/')) || 'xl/worksheets/sheet1.xml';
  const folha = ler(caminho) || ler('xl/worksheets/sheet1.xml');
  if (!folha) throw new Error('A planilha não tem nenhuma aba com dados.');
  const strs = [...ler('xl/sharedStrings.xml').matchAll(/<(?:\w+:)?si(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?si>/g)].map((m) => textos(m[1]!));
  const est = ler('xl/styles.xml');
  const formatos = new Map([...est.matchAll(/<(?:\w+:)?numFmt\s[^>]*>/g)].map((m) => [Number(atributo(m[0], 'numFmtId')), deXml(atributo(m[0], 'formatCode') ?? '')]));
  const ehData = [...(/<(?:\w+:)?cellXfs[\s\S]*?<\/(?:\w+:)?cellXfs>/.exec(est)?.[0] ?? '').matchAll(/<(?:\w+:)?xf(?:\s[^>]*)?>/g)].map((m) => {
    const n = Number(atributo(m[0], 'numFmtId') ?? 0);
    return (n >= 14 && n <= 17) || n === 22 || /[dy]/i.test((formatos.get(n) ?? '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, ''));
  });
  const linhas: string[][] = [];
  for (const l of folha.matchAll(/<(?:\w+:)?row(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?row>/g)) {
    const r: string[] = [];
    for (const m of l[1]!.matchAll(/<(?:\w+:)?c((?:\s[^>]*?)?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      const ref = atributo(m[1]!, 'r');
      const i = ref ? coluna(ref) : r.length;
      const t = atributo(m[1]!, 't');
      const v = /<(?:\w+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?v>/.exec(m[2] ?? '')?.[1] ?? '';
      let s = '';
      if (t === 'inlineStr') s = textos(m[2] ?? '');
      else if (t === 's') s = strs[Number(v)] ?? '';
      else if (t === 'b') s = v === '1' ? 'Sim' : 'Não';
      else if (t === 'str' || t === 'd') s = deXml(v);
      else if (t !== 'e' && v !== '') {
        const n = Number(v);
        if (ehData[Number(atributo(m[1]!, 's') ?? 0)] && n > 0) s = new Date(DIA0 + Math.floor(n) * 86_400_000).toISOString().slice(0, 10).split('-').reverse().join('/');
        else s = String(Number(n.toPrecision(15))).replace('.', ',');
      }
      while (r.length < i) r.push('');
      r[i] = s;
    }
    linhas.push(r);
  }
  return linhas.filter((x) => x.some((y) => y.trim()));
}
