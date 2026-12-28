import PDFDocument from 'pdfkit';
import { dataBr, dataHoraBr, qtd, reais } from '../../shared/numeros.ts';
import { CAUSAS } from '../../shared/regras.ts';
import type { Linha } from '../banco.ts';
import { agora } from '../nucleo.ts';
import type { contagensDoDia } from './conferencia.ts';

const VERDE = '#1b6b3f', TINTA = '#17231c', FRACO = '#5b6a61', RUIM = '#b3261e', SOBRA = '#8a5300', LINHA = '#d9e0db', FUNDO = '#f2f5f2';
export const SITUACAO: Record<string, string> = { certo: 'Certo', pesagem: 'Certo (pesagem)', recontar: 'Falta a 2ª contagem', analise: 'Para analisar', acertado: 'Estoque acertado', mantido: 'Saldo mantido', inventario: 'Inventário em aberto' };
/** As letras do PDF cobrem o português; o que não existe nelas não pode virar sujeira na folha. */
const limpa = (s: unknown) => String(s ?? '').replace(/[\u00a0\u202f]/g, ' ').replace(/[\u2212\u2010\u2011]/g, '-').replace(/[^\x20-\xff–—‘’“”•…€]/g, '?');

/** Folha A4 em pé, com letra grande o bastante para ler no celular, dentro do grupo. */
export function pdfContagem(d: ReturnType<typeof contagensDoDia>, loja: string, comValores: boolean): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', margin: 36, bufferPages: true, info: { Title: `Contagem de estoque ${dataBr(d.dia)}`, Author: limpa(loja) } });
  const partes: Buffer[] = [];
  doc.on('data', (b: Buffer) => partes.push(b));
  const pronto = new Promise<Buffer>((ok, erro) => { doc.on('end', () => ok(Buffer.concat(partes))); doc.on('error', erro); });
  const X = 36, L = doc.page.width - 72, FIM = doc.page.height - 60;
  const valores = comValores && d.custo;
  const r = d.resumo!;
  const t = (s: unknown, x: number, y: number, o: PDFKit.Mixins.TextOptions & { tam?: number; cor?: string; forte?: boolean } = {}) => {
    const { tam = 10.5, cor = TINTA, forte, ...x2 } = o;
    doc.font(forte ? 'Helvetica-Bold' : 'Helvetica').fontSize(tam).fillColor(cor).text(limpa(s), x, y, x2);
  };

  t(loja, X, 36, { tam: 11, cor: FRACO, width: L });
  t('Diferença de estoque do dia', X, 52, { tam: 20, forte: true, width: L });
  t(`Contagem de ${dataBr(d.dia)}`, X, 77, { tam: 13, cor: VERDE, forte: true, width: L });
  let y = 104;
  const quadros: [string, string, string, string?][] = [
    ['Contados', String(r.contados), TINTA], ['Certos', String(r.certos), VERDE],
    ['Com falta', String(r.faltas), RUIM, valores ? reais(r.valor_falta!) : undefined], ['Com sobra', String(r.sobras), SOBRA, valores ? reais(r.valor_sobra!) : undefined],
    ...(r.recontar ? [['Contar de novo', String(r.recontar), FRACO] as [string, string, string]] : []),
  ];
  const w = (L - 8 * (quadros.length - 1)) / quadros.length;
  quadros.forEach(([nome, n, cor, v], i) => {
    const x = X + i * (w + 8);
    doc.roundedRect(x, y, w, valores ? 66 : 52, 6).fill(FUNDO);
    t(nome, x + 10, y + 8, { tam: 10, cor: FRACO, width: w - 20 });
    t(n, x + 10, y + 21, { tam: 21, cor, forte: true, width: w - 20 });
    if (v) t(v, x + 10, y + 48, { tam: 10, cor, width: w - 20 });
  });
  y += valores ? 80 : 66;

  const colunas: { nome: string; w: number; dir?: boolean; de: (i: Linha) => string; cor?: (i: Linha) => string; forte?: boolean }[] = [
    { nome: 'Produto', w: 0, de: (i) => i.nome, forte: true },
    { nome: 'Sistema', w: 58, dir: true, de: (i) => (i.situacao === 'recontar' ? '' : qtd(i.sistema)) },
    { nome: 'Contado', w: 58, dir: true, de: (i) => (i.situacao === 'recontar' ? '' : qtd(i.contado)) },
    { nome: 'Diferença', w: 78, dir: true, forte: true, de: (i) => (i.situacao === 'recontar' ? '' : i.diferenca ? `${i.diferenca > 0 ? '+' : ''}${qtd(i.diferenca)} ${i.unidade}` : '0'), cor: (i) => (i.situacao === 'pesagem' || !i.diferenca ? VERDE : i.diferenca < 0 ? RUIM : SOBRA) },
    ...(valores ? [{ nome: 'Valor', w: 72, dir: true, de: (i: Linha) => (i.valor ? reais(i.valor) : '') }] : []),
    { nome: 'Situação', w: 104, de: (i) => `${SITUACAO[i.situacao]}${i.causa && i.causa !== CAUSAS.desvio ? `: ${i.causa}` : ''}` },
  ];
  // A folha vai para um grupo: suspeita de desvio fica só na tela de quem confere.
  colunas[0]!.w = L - colunas.reduce((s, c) => s + c.w, 0);
  const cabecalho = () => {
    doc.rect(X, y, L, 20).fill(VERDE);
    let x = X;
    for (const c of colunas) { t(c.nome, x + 6, y + 5.5, { tam: 9.5, cor: '#ffffff', forte: true, width: c.w - 12, align: c.dir ? 'right' : 'left', lineBreak: false }); x += c.w; }
    y += 20;
  };
  if (!d.itens.length) t('Nenhum produto foi contado neste dia.', X, y + 10, { tam: 12, cor: FRACO, width: L });
  else {
    cabecalho();
    for (const i of d.itens) {
      const quem = `Contou: ${i.contou ?? 'não informado'}, às ${i.quando.slice(11, 16)}${i.vezes > 1 ? ` (${i.vezes} contagens)` : ''}`;
      const celulas = colunas.map((c) => limpa(c.de(i)));
      const alt = Math.max(...colunas.map((c, k) => { doc.font(c.forte ? 'Helvetica-Bold' : 'Helvetica').fontSize(10.5); const h = doc.heightOfString(celulas[k] || ' ', { width: c.w - 12 }); return k ? h : h + doc.font('Helvetica').fontSize(8.5).heightOfString(limpa(quem), { width: c.w - 12 }) + 2; })) + 12;
      if (y + alt > FIM) { doc.addPage(); y = 36; cabecalho(); }
      let x = X;
      colunas.forEach((c, k) => {
        t(celulas[k], x + 6, y + 6, { width: c.w - 12, align: c.dir ? 'right' : 'left', forte: c.forte, cor: c.cor?.(i) ?? TINTA });
        if (!k) t(quem, x + 6, doc.y + 1, { tam: 8.5, cor: FRACO, width: c.w - 12 });
        x += c.w;
      });
      y += alt;
      doc.moveTo(X, y).lineTo(X + L, y).lineWidth(0.6).strokeColor(LINHA).stroke();
    }
    if (r.recontar) {
      if (y + 40 > FIM) { doc.addPage(); y = 36; }
      t(`${r.recontar === 1 ? '1 produto espera' : `${r.recontar} produtos esperam`} a segunda contagem, feita por outra pessoa. A diferença aparece depois dela.`, X, y + 10, { tam: 9.5, cor: FRACO, width: L });
    }
  }
  const pg = doc.bufferedPageRange().count;
  for (let k = 0; k < pg; k++) {
    doc.switchToPage(k);
    doc.page.margins.bottom = 0; // o rodapé fica na margem, sem criar folha nova
    t(`Emitido em ${dataHoraBr(agora())}`, X, doc.page.height - 38, { tam: 8.5, cor: FRACO, width: L / 2, lineBreak: false });
    t(`Página ${k + 1} de ${pg}`, X + L / 2, doc.page.height - 38, { tam: 8.5, cor: FRACO, width: L / 2, align: 'right', lineBreak: false });
  }
  doc.end();
  return pronto;
}
