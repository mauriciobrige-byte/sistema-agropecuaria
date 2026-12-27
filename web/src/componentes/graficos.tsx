import { useState } from 'react';
import { dataBr, reais, somaDias } from '../../../shared/numeros.ts';

/** Barras por dia (uma série). Passe o mouse ou use Tab para ver o valor; há também a tabela. */
export function BarrasPorDia({ dados, de, ate }: { dados: { dia: string; total: number; n: number }[]; de: string; ate: string }) {
  const [tabela, setTabela] = useState(false);
  const dias: { dia: string; total: number; n: number }[] = [];
  for (let d = de; d <= ate; d = somaDias(d, 1)) dias.push(dados.find((x) => x.dia === d) ?? { dia: d, total: 0, n: 0 });
  const max = Math.max(1, ...dias.map((d) => d.total));
  const maior = dias.find((d) => d.total === max);
  return (
    <div>
      {tabela ? <div className="rolagem" style={{ maxHeight: 215, overflowY: 'auto' }}><table><thead><tr><th>Dia</th><th className="dir">Vendas</th><th className="dir">Total</th></tr></thead><tbody>{dias.filter((d) => d.n).reverse().map((d) => <tr key={d.dia}><td>{dataBr(d.dia)}</td><td className="dir num">{d.n}</td><td className="dir num">{reais(d.total)}</td></tr>)}</tbody></table></div> : <>
        <div className="mini fraco" style={{ marginBottom: 8 }}>{maior ? <>Melhor dia: {dataBr(maior.dia)}, com <span className="forte num">{reais(maior.total)}</span></> : 'Sem vendas no período'}</div>
        <div className="barras" role="img" aria-label={`Vendas por dia de ${dataBr(de)} a ${dataBr(ate)}`}>
          {dias.map((d) => <div key={d.dia} className="col" tabIndex={d.n ? 0 : -1}><i style={{ height: `${(d.total / max) * 100}%`, ...(d.n ? {} : { background: 'var(--linha2)' }) }} /><span className="dica num">{dataBr(d.dia)}: {reais(d.total)} em {d.n} {d.n === 1 ? 'venda' : 'vendas'}</span></div>)}
        </div>
        <div className="eixo num"><span>{dataBr(de).slice(0, 5)}</span><span>{dataBr(dias[Math.floor(dias.length / 2)]!.dia).slice(0, 5)}</span><span>{dataBr(ate).slice(0, 5)}</span></div>
      </>}
      <button className="bt leve p" style={{ marginTop: 6, marginLeft: -10 }} onClick={() => setTabela(!tabela)}>{tabela ? 'Ver gráfico' : 'Ver tabela'}</button>
    </div>
  );
}
export function BarrasLista({ dados }: { dados: { chave: string | number; nome: React.ReactNode; valor: number; texto: string }[] }) {
  const max = Math.max(1, ...dados.map((d) => d.valor));
  return <div>{dados.map((d) => <div key={d.chave} className="hbar"><div className="linha fixa entre mini"><span className="corta">{d.nome}</span><span className="num forte" style={{ whiteSpace: 'nowrap' }}>{d.texto}</span></div><i style={{ width: `${(d.valor / max) * 100}%` }} /></div>)}</div>;
}
