import { BarChart3, ChevronRight, Download, HandCoins, ListOrdered, Printer } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { dataBr, dataHoraBr, pct, qtd, reais, reaisCusto } from '../../../shared/numeros.ts';
import { nomeForma } from '../../../shared/regras.ts';
import { Estado, Faixa, Pagina, Periodo, periodoPadrao, Tabela, useDados, Vazio } from '../componentes/base.tsx';
import { baixarArquivo, consulta, paraCsv } from '../lib/api.ts';

const Destaque = ({ para, icone, nome, dica }: { para: string; icone: React.ReactNode; nome: string; dica: string }) => <Link to={para} className="cartao dentro linha fixa" style={{ textDecoration: 'none', color: 'inherit' }}>{icone}<span className="cresce"><b>{nome}</b><div className="mini fraco">{dica}</div></span><ChevronRight size={17} color="var(--tinta3)" /></Link>;
export function Relatorios() {
  const q = useDados<any[]>('/relatorios');
  const grupos = Object.entries(Object.groupBy(q.data ?? [], (r: any) => String(r.grupo)));
  return <Pagina titulo="Relatórios" sub="Todos podem ser impressos ou abertos no Excel."><div className="grade dois"><Destaque para="/comparar" icone={<BarChart3 size={22} color="var(--verde)" />} nome="Comparar vendas" dica="Mês a mês e ano a ano, em números e gráfico, por vendedor ou categoria." /><Destaque para="/abc" icone={<ListOrdered size={22} color="var(--verde)" />} nome="Produtos ABC" dica="Quais produtos sustentam a loja, por faturamento, lucro ou vezes vendido." /><Destaque para="/comissoes" icone={<HandCoins size={22} color="var(--verde)" />} nome="Comissões e acerto" dica="Quanto pagar a cada pessoa, só pelo que os clientes já pagaram. Só aparece para quem vê relatórios." /></div><Estado q={q}><div className="grade dois">{grupos.map(([g, l]) => <section key={g} className="cartao"><header><h2>{g}</h2></header>{l!.map((r) => <Link key={r.id} to={`/relatorios/${r.id}`} className="linha fixa" style={{ padding: '12px 18px', borderBottom: '1px solid var(--linha)', textDecoration: 'none', color: 'inherit' }}><span className="cresce"><b>{r.nome}</b><div className="mini fraco">{r.descricao}</div></span><ChevronRight size={17} color="var(--tinta3)" /></Link>)}</section>)}</div></Estado></Pagina>;
}
type Col = { chave: string; titulo: string; tipo: string; soma?: boolean };
const mostrar = (c: Col, l: any) => {
  const v = l[c.chave];
  if (v === null || v === undefined) return c.chave === 'cliente' ? 'Consumidor' : '';
  if (c.chave === 'forma') return nomeForma(v);
  if (c.tipo === 'venda') return <Link to={`/vendas/${v}`}>{v}</Link>;
  if (c.tipo === 'formas') return String(v).split(',').map(nomeForma).join(' + ');
  switch (c.tipo) { case 'dinheiro': return reais(v); case 'custo': return reaisCusto(v); case 'qtd': return qtd(v); case 'pct': return pct(Math.round(v / 10) * 10); case 'data': return String(v).length > 10 ? dataHoraBr(v) : dataBr(v); default: return String(v); }
};
const planilha = (c: Col, l: any) => { const v = l[c.chave]; if (v === null || v === undefined) return ''; const n = { dinheiro: 100, pct: 100, qtd: 1000, custo: 10_000 }[c.tipo]; return n ? (v / n).toFixed(c.tipo === 'qtd' ? 3 : c.tipo === 'custo' ? 4 : 2).replace('.', ',') : c.tipo === 'venda' ? String(v) : mostrar(c, l) as string; };
export function Relatorio({ fixo }: { fixo?: string }) {
  const { nome } = useParams();
  const id = fixo ?? nome!;
  const [p, setP] = useState(periodoPadrao(id === 'cancelamentos' || id.startsWith('alteracoes_') ? 'hoje' : id === 'correcoes_estoque' ? '30d' : 'mes'));
  const q = useDados<any>(`/relatorios/${id}${consulta(p)}`);
  const d = q.data?.id === id ? q.data : null;
  const dir = (c: Col) => (['texto', 'data', 'venda', 'formas'].includes(c.tipo) ? '' : 'dir num');
  return (
    <Pagina titulo={d?.nome ?? 'Relatório'} sub={d?.descricao} acoes={d && <span className="linha nao-imprime"><button className="bt" onClick={() => window.print()}><Printer size={16} />Imprimir</button><button className="bt" onClick={() => baixarArquivo(`${id}-${p.de}-${p.ate}.csv`, paraCsv([d.colunas.map((c: Col) => c.titulo), ...d.linhas.map((l: any) => d.colunas.map((c: Col) => planilha(c, l)))]))}><Download size={16} />Abrir no Excel</button></span>}>
      {d?.periodo !== false && <div className="nao-imprime"><Periodo valor={p} aoMudar={setP} /></div>}
      {id === 'controlados' && <Faixa>Reúne o que a loja precisa mostrar em uma fiscalização: lote, saldo, receita e comprador. O envio oficial ao MAPA (SIPEAGRO) continua sendo feito pelo responsável técnico.</Faixa>}
      <Estado q={q}>{d && <section className="cartao">{d.linhas.length ? <Tabela><table><thead><tr>{d.colunas.map((c: Col) => <th key={c.chave} className={dir(c)}>{c.titulo}</th>)}</tr></thead><tbody>{d.linhas.map((l: any, i: number) => <tr key={i}>{d.colunas.map((c: Col) => <td key={c.chave} className={dir(c)}>{mostrar(c, l)}</td>)}</tr>)}</tbody>{d.colunas.some((c: Col) => c.soma) && <tfoot><tr>{d.colunas.map((c: Col, i: number) => <td key={c.chave} className={dir(c)}>{c.soma ? mostrar(c, { [c.chave]: d.linhas.reduce((s: number, l: any) => s + (l[c.chave] ?? 0), 0) }) : i === 0 ? 'Total' : ''}</td>)}</tr></tfoot>}</table></Tabela> : <Vazio>Nada para mostrar neste período.</Vazio>}</section>}</Estado>
    </Pagina>
  );
}
