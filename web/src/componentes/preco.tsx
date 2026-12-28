import { margemDe, pct, precoPorMargem, reais } from '../../../shared/numeros.ts';
import { Campo, Numero } from './base.tsx';

/** Preço e margem ligados: mudou um, o outro é calculado. A margem é o lucro sobre o preço de venda. */
export function PrecoMargem({ preco, custo4, aoMudar, minima, unidade, rotulo = 'Preço de venda', classe = 'c3', dica }: { preco: number; custo4: number; aoMudar: (v: number | null) => void; minima: number; unidade: string; rotulo?: string; classe?: string; dica?: React.ReactNode }) {
  const m = margemDe(preco, custo4), lucro = preco - Math.round(custo4 / 100);
  const baixa = preco > 0 && custo4 > 0 && m < minima;
  return <>
    <Campo rotulo={rotulo} classe={classe} dica={dica}><Numero valor={preco} aoMudar={aoMudar} aria-label={rotulo} /></Campo>
    {custo4 > 0 && <Campo rotulo="Margem (%)" classe={classe} dica={preco > 0 && <span className={`num ${lucro < 0 ? 'ruim forte' : baixa ? 'alerta forte' : ''}`}>{lucro < 0 ? `Prejuízo de ${reais(-lucro)} por ${unidade}` : `${baixa ? 'Margem baixa. ' : ''}Lucro de ${reais(lucro)} por ${unidade}, ${pct(Math.round((lucro / (custo4 / 100)) * 1000) * 10)} sobre o custo`}</span>}>
      <Numero valor={preco > 0 ? Math.round(m / 10) * 10 : null} aria-label={`Margem de ${rotulo.toLowerCase()}`} aoMudar={(v) => { if (v !== null && v < 9_900) aoMudar(precoPorMargem(custo4, v)); }} /></Campo>}
  </>;
}
/** Como fica o preço com a promoção, antes de salvar. */
export function EfeitoPromo({ p, tipo, valor }: { p: { preco: number; custo4?: number; ultimo_custo4?: number }; tipo: string; valor: number | null }) {
  if (!valor) return null;
  const fica = tipo === 'preco' ? valor : Math.round(p.preco * (1 - valor / 10_000));
  const custo = p.ultimo_custo4 || p.custo4 || 0, m = margemDe(fica, custo);
  return <p className="num">De {reais(p.preco)} por <b>{reais(fica)}</b>.{custo > 0 && <> {m < 0 ? <b className="ruim">Fica abaixo do custo: prejuízo.</b> : <>Margem de {pct(Math.round(m / 10) * 10)}.</>}</>}</p>;
}
