import { margemDe, pct, precoPorMargem, reais } from '../../../shared/numeros.ts';
import { Campo, Marcar, Numero } from './base.tsx';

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

/** A caixinha que trava o desconto. Zero por cento: o produto não entra em desconto nenhum. */
export function TravarDesconto({ max, minimo, unidade, aoMudar }: { max: number | null; minimo: number | null; unidade: string; aoMudar: (x: { desconto_max: number | null; preco_min: number | null }) => void }) {
  const on = max !== null || !!minimo;
  return <><Marcar valor={on} aoMudar={(v) => aoMudar(v ? { desconto_max: 0, preco_min: null } : { desconto_max: null, preco_min: null })} dica="Acima da trava, só o administrador libera, com a senha.">Travar o desconto deste produto</Marcar>
    {on && <><Campo rotulo="Desconto máximo (%)" classe="c6" dica={max === 0 ? 'Zero: não entra em desconto' : 'Vazio: vale só o preço mínimo'}><Numero valor={max} aoMudar={(v) => aoMudar({ desconto_max: v === null ? (minimo ? null : 0) : Math.min(v, 10_000), preco_min: minimo })} /></Campo>
      <Campo rotulo={`Preço mínimo por ${unidade} (R$)`} classe="c6" dica="Se quiser: nunca vender abaixo disto"><Numero valor={minimo} aoMudar={(v) => aoMudar({ desconto_max: max, preco_min: v || null })} /></Campo></>}</>;
}
