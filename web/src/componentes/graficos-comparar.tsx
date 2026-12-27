import { Fragment } from 'react';

const curto = (v: number) => (v >= 1e8 ? `${(v / 1e8).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi` : v >= 1e5 ? `${(v / 1e5).toLocaleString('pt-BR', { maximumFractionDigits: v < 1e6 ? 1 : 0 })} mil` : (v / 100).toLocaleString('pt-BR', { maximumFractionDigits: 0 }));
/** Número redondo logo acima do maior valor, para a escala ficar fácil de ler. */
function teto(max: number) {
  const p = 10 ** Math.floor(Math.log10(Math.max(1, max)));
  return ([1, 2, 2.5, 5, 10].find((x) => x * p >= max) ?? 10) * p;
}
export type Serie = { nome: string; cor: string };
/** Colunas lado a lado, uma cor por série. A tabela com os números fica sempre logo abaixo. */
export function Colunas({ grupos, series, texto, dinheiro, rotulo }: { grupos: { chave: string; nome: string; valores: (number | null)[]; obs?: string }[]; series: Serie[]; texto: (v: number) => string; dinheiro: boolean; rotulo: string }) {
  const max = teto(Math.max(1, ...grupos.flatMap((g) => g.valores.map((v) => v ?? 0))));
  const marca = (v: number) => (dinheiro ? curto(v) : v.toLocaleString('pt-BR', { maximumFractionDigits: 1 }));
  return (
    <div>
      {series.length > 1 && <div className="legenda">{series.map((s) => <span key={s.nome}><i style={{ background: s.cor }} />{s.nome}</span>)}</div>}
      <div className="colunas" role="group" aria-label={rotulo}>
        <div className="escala num" aria-hidden="true">{[1, 0.5, 0].map((f) => <span key={f}>{marca(max * f)}</span>)}</div>
        <div className="area">
          {grupos.map((g) => (
            <div key={g.chave} className="grupo-col" tabIndex={0} aria-label={`${g.nome}: ${series.map((s, i) => `${s.nome}, ${g.valores[i] === null ? 'sem vendas' : texto(g.valores[i]!)}`).join('; ')}`}>
              <div className="pares">{series.map((s, i) => <i key={s.nome} style={{ height: `${((g.valores[i] ?? 0) / max) * 100}%`, background: s.cor }} />)}</div>
              <span className="nome-col">{g.nome}</span>
              <span className="dica num">{series.map((s, i) => <Fragment key={s.nome}><b><i style={{ background: s.cor }} />{g.valores[i] === null ? '–' : texto(g.valores[i]!)}</b><span>{s.nome}</span></Fragment>)}{g.obs && <em>{g.obs}</em>}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
