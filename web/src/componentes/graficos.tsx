import { useState } from 'react';
import { dataBr, reais, somaDias } from '../../../shared/numeros.ts';

/** Barras por dia (uma série). Passe o mouse ou use Tab para ver o valor; há também a tabela. */
export function BarrasPorDia({ dados, de, ate, semValor }: { /** Mostra só o desenho; o valor fica na tabela. */ semValor?: boolean; dados: { dia: string; total: number; n: number }[]; de: string; ate: string }) {
  const [tabela, setTabela] = useState(false);
  const dias: { dia: string; total: number; n: number }[] = [];
  for (let d = de; d <= ate; d = somaDias(d, 1)) dias.push(dados.find((x) => x.dia === d) ?? { dia: d, total: 0, n: 0 });
  const max = Math.max(1, ...dias.map((d) => d.total));
  const maior = dias.find((d) => d.total === max);
  return (
    <div>
      {tabela ? <div className="rolagem" style={{ maxHeight: 215, overflowY: 'auto' }}><table><thead><tr><th>Dia</th><th className="dir">Vendas</th><th className="dir">Total</th></tr></thead><tbody>{dias.filter((d) => d.n).reverse().map((d) => <tr key={d.dia}><td>{dataBr(d.dia)}</td><td className="dir num">{d.n}</td><td className="dir num">{reais(d.total)}</td></tr>)}</tbody></table></div> : <>
        <div className="mini fraco" style={{ marginBottom: 8 }}>{maior ? <>Melhor dia: {dataBr(maior.dia)}{!semValor && <>, com <span className="forte num">{reais(maior.total)}</span></>}</> : 'Sem vendas no período'}</div>
        <div className="barras" role="img" aria-label={`Vendas por dia de ${dataBr(de)} a ${dataBr(ate)}`}>
          {dias.map((d) => <div key={d.dia} className="col" tabIndex={d.n ? 0 : -1}><i style={{ height: `${(d.total / max) * 100}%`, ...(d.n ? {} : { background: 'var(--linha2)' }) }} /><span className="dica num">{dataBr(d.dia)}: {!semValor && `${reais(d.total)} em `}{d.n} {d.n === 1 ? 'venda' : 'vendas'}</span></div>)}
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

/** Anel de progresso. O traço marca onde já deveria estar hoje. */
export function Anel({ pct, ritmo, rotulo, tam = 170 }: { pct: number; ritmo?: number; rotulo: string; tam?: number }) {
  const r = 42, volta = 2 * Math.PI * r, p = Math.max(0, Math.min(100, pct / 100)), a = ((ritmo ?? 0) / 10_000) * 2 * Math.PI - Math.PI / 2;
  return <svg viewBox="0 0 100 100" width={tam} height={tam} role="img" aria-label={`${rotulo}: ${Math.floor(pct / 100)}%`} style={{ display: 'block', maxWidth: '100%' }}>
    <circle cx="50" cy="50" r={r} fill="none" stroke="var(--linha)" strokeWidth="10" />
    {p > 0 && <circle cx="50" cy="50" r={r} fill="none" stroke="var(--verde)" strokeWidth="10" strokeLinecap={p < 100 ? 'round' : 'butt'} strokeDasharray={`${(p / 100) * volta} ${volta}`} transform="rotate(-90 50 50)" />}
    {!!ritmo && ritmo < 10_000 && <line x1={50 + 35 * Math.cos(a)} y1={50 + 35 * Math.sin(a)} x2={50 + 49 * Math.cos(a)} y2={50 + 49 * Math.sin(a)} stroke="var(--tinta)" strokeWidth="1.6" />}
    <text x="50" y="50" textAnchor="middle" dominantBaseline="central" fontSize="21" fontWeight="700" fill="var(--tinta)">{Math.floor(pct / 100)}%</text>
  </svg>;
}
/** Dois períodos lado a lado, sem valores: o que importa é qual é maior. */
export function DuasBarras({ agora, antes }: { agora: { nome: string; valor: number }; antes: { nome: string; valor: number } }) {
  const max = Math.max(1, agora.valor, antes.valor);
  return <div>{[{ ...agora, cor: 'var(--verde)' }, { ...antes, cor: 'var(--tinta3)' }].map((x) => <div key={x.nome} className="hbar"><span className="mini">{x.nome}</span><i style={{ width: `${(x.valor / max) * 100}%`, background: x.cor, height: 16 }} /></div>)}</div>;
}
/** Média de cada dia da semana. */
export function DiasDaSemana({ dados, de, ate }: { dados: { dia: string; total: number }[]; de: string; ate: string }) {
  const NOMES = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'], LONGO = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
  const soma = Array(7).fill(0) as number[], vezes = Array(7).fill(0) as number[];
  const total = new Map(dados.map((x) => [x.dia, x.total]));
  for (let d = de; d <= ate; d = somaDias(d, 1)) { const k = new Date(`${d}T12:00:00Z`).getUTCDay(); soma[k]! += total.get(d) ?? 0; vezes[k]!++; }
  const l = [1, 2, 3, 4, 5, 6, 0].map((k) => ({ k, media: soma[k]! / Math.max(1, vezes[k]!) })).filter((x) => x.k !== 0 || x.media > 0);
  const max = Math.max(...l.map((x) => x.media));
  if (!max) return <p className="fraco">Ainda sem vendas.</p>;
  const melhor = l.find((x) => x.media === max)!;
  return <div><div className="mini fraco" style={{ marginBottom: 8 }}>Dia mais forte: <span className="forte">{LONGO[melhor.k]}</span></div>
    <div className="barras" role="img" aria-label={`Média por dia da semana. Mais forte: ${LONGO[melhor.k]}`}>{l.map((x) => <div key={x.k} className="col" tabIndex={0}><i style={{ height: `${(x.media / max) * 100}%`, maxWidth: 38, ...(x === melhor ? {} : { opacity: .45 }) }} /><span className="dica">{LONGO[x.k]}: {Math.round((x.media / max) * 100)}% do melhor dia</span></div>)}</div>
    <div style={{ display: 'flex', gap: 2 }}>{l.map((x) => <span key={x.k} className="mini fraco" style={{ flex: 1, textAlign: 'center', marginTop: 4 }}>{NOMES[x.k]}</span>)}</div></div>;
}
