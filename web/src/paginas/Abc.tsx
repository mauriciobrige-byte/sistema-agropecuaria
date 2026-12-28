import { Download, Printer } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { dataBr, pct, qtd, reais, somaDias } from '../../../shared/numeros.ts';
import { Estado, Faixa, hojeIso, Lista, Pagina, Periodo, Segmento, Tabela, useDados, Vazio } from '../componentes/base.tsx';
import { baixarArquivo, consulta, paraCsv } from '../lib/api.ts';
import { usePode } from '../lib/sessao.tsx';

const CLASSE: Record<string, { cor: string; nome: string; faz: string }> = {
  A: { cor: 'bom', nome: 'Os que sustentam a loja', faz: 'Nunca deixe faltar. Conte com mais frequência e negocie melhor com o fornecedor.' },
  B: { cor: 'info', nome: 'Importantes', faz: 'Mantenha um estoque razoável e acompanhe o preço.' },
  C: { cor: '', nome: 'Pouco peso', faz: 'Compre em pouca quantidade. Os que não giram servem para promoção.' },
};
type Por = 'faturamento' | 'lucro' | 'vezes';
type Ver = '' | 'A' | 'B' | 'C' | 'sem';

export function CurvaAbc() {
  const pode = usePode(), custo = pode('produtos.ver_custo');
  const [p, setP] = useState({ de: somaDias(hojeIso(), -90), ate: hojeIso() });
  const [por, setPor] = useState<Por>('faturamento');
  const [cat, setCat] = useState('');
  const [ver, setVer] = useState<Ver>('');
  const cats = useDados<any[]>('/categorias');
  const q = useDados<any>(`/abc${consulta({ ...p, por, categoria: cat })}`);
  const d = q.data;
  const valor = (v: number) => (por === 'vezes' ? `${v} ${v === 1 ? 'venda' : 'vendas'}` : reais(v));
  const l: any[] = !d ? [] : ver === 'sem' ? d.sem_venda : d.linhas.filter((x: any) => !ver || x.classe === ver);
  const n2 = (v: number, k: number, c = 2) => (v / k).toFixed(c).replace('.', ',');
  const excel = () => baixarArquivo(`abc-${por}-${p.de}-${p.ate}.csv`, paraCsv([['Classe', 'Código', 'Produto', 'Categoria', 'Quantidade', 'Un.', 'Vezes vendido', 'Faturamento', ...(custo ? ['Lucro'] : []), '% do total', '% acumulado', 'Estoque', ...(custo ? ['Valor em estoque'] : [])],
    ...d.linhas.map((x: any) => [x.classe, x.codigo, x.nome, x.categoria ?? '', n2(x.quantidade, 1000, 3), x.unidade, x.vezes, n2(x.total, 100), ...(custo ? [n2(x.lucro, 100)] : []), n2(x.parte, 100), n2(x.acumulado, 100), n2(x.estoque, 1000, 3), ...(custo ? [n2(x.valor_estoque, 100)] : [])]),
    ...d.sem_venda.map((x: any) => ['Sem venda', x.codigo, x.nome, x.categoria ?? '', '0', x.unidade, 0, '0', ...(custo ? ['0'] : []), '0', '', n2(x.estoque, 1000, 3), ...(custo ? [n2(x.valor_estoque, 100)] : [])])]));
  return (
    <Pagina titulo="Produtos ABC" sub={`Quais produtos sustentam a loja, de ${dataBr(p.de)} a ${dataBr(p.ate)}, por ${{ faturamento: 'faturamento', lucro: 'lucro', vezes: 'número de vendas' }[por]}.`} acoes={d && <span className="linha nao-imprime"><button className="bt" onClick={() => window.print()}><Printer size={16} />Imprimir</button><button className="bt" onClick={excel}><Download size={16} />Abrir no Excel</button></span>}>
      <div className="linha nao-imprime"><Segmento valor={por} aoMudar={setPor} opcoes={[['faturamento', 'Faturamento'], ...(custo ? [['lucro', 'Lucro'] as const] : []), ['vezes', 'Vezes vendido']]} /><div style={{ width: 220 }}><Lista aria-label="Categoria" vazio="Todas as categorias" valor={cat} aoMudar={setCat} opcoes={(cats.data ?? []).map((c) => [c.id, c.nome])} /></div></div>
      <div className="nao-imprime"><Periodo valor={p} aoMudar={setP} /></div>
      <Estado q={q}>{d && <>
        <div className="grade">{d.resumo.map((r: any) => <button key={r.classe} className="cartao dado" style={{ textAlign: 'left', cursor: 'pointer', font: 'inherit', color: 'inherit', ...(ver === r.classe ? { outline: '2px solid var(--verde)' } : {}) }} aria-pressed={ver === r.classe} onClick={() => setVer(ver === r.classe ? '' : r.classe)}>
          <span><span className={`selo ${CLASSE[r.classe]!.cor}`}>Classe {r.classe}</span> <span className="fraco">{CLASSE[r.classe]!.nome}</span></span>
          <b className="num">{pct(Math.round(r.parte / 10) * 10)}</b><span className="num">{r.n} {r.n === 1 ? 'produto' : 'produtos'}, {valor(r.valor)}</span>{r.falta > 0 && <span className={r.classe === 'A' ? 'ruim forte' : 'fraco'}>{r.falta} sem estoque</span>}<span className="mini fraco">{CLASSE[r.classe]!.faz}</span></button>)}</div>
        <div className="nao-imprime"><Segmento valor={ver} aoMudar={setVer} opcoes={[['', 'Todos'], ['A', 'A'], ['B', 'B'], ['C', 'C'], ['sem', `Sem venda (${d.sem_venda.length})`]]} /></div>
        {ver === 'sem' && d.sem_venda.length > 0 && <Faixa tipo="alerta">Têm estoque e não venderam nada neste período{d.sem_venda_valor ? `: ${reais(d.sem_venda_valor)} parados` : ''}. {custo && <Link to="/avisos-preco?ver=parados">Ver promoções sugeridas</Link>}</Faixa>}
        <section className="cartao">{l.length ? <Tabela>{ver === 'sem' ? <table><thead><tr><th>Produto</th><th>Categoria</th><th className="dir">Estoque</th>{custo && <th className="dir">Valor parado</th>}</tr></thead><tbody>{l.map((x) => <tr key={x.id}><td className="forte"><Link to={`/produtos/${x.id}`}>{x.nome}</Link></td><td>{x.categoria}</td><td className="dir num">{qtd(x.estoque)} {x.unidade}</td>{custo && <td className="dir num">{reais(x.valor_estoque)}</td>}</tr>)}</tbody></table>
          : <table><thead><tr><th>Classe</th><th>Produto</th><th className="dir">Vendido</th><th className="dir">Faturamento</th>{custo && <th className="dir">Lucro</th>}<th className="dir">% do total</th><th className="dir">Acumulado</th><th className="dir">Estoque</th></tr></thead><tbody>{l.map((x) => <tr key={x.id}><td><span className={`selo ${CLASSE[x.classe]!.cor}`}>{x.classe}</span></td><td className="forte"><Link to={`/produtos/${x.id}`}>{x.nome}</Link><div className="mini fraco">{x.categoria}</div></td><td className="dir num">{qtd(x.quantidade)} {x.unidade}<div className="mini fraco">em {x.vezes} {x.vezes === 1 ? 'venda' : 'vendas'}</div></td><td className="dir num">{reais(x.total)}</td>{custo && <td className={`dir num ${x.lucro < 0 ? 'ruim forte' : ''}`}>{reais(x.lucro)}</td>}<td className="dir num forte">{pct(Math.round(x.parte / 10) * 10)}</td><td className="dir num">{pct(Math.round(x.acumulado / 10) * 10)}</td><td className="dir num">{x.falta ? <span className={x.classe === 'A' ? 'ruim forte' : 'fraco'}>Sem estoque</span> : `${qtd(x.estoque)} ${x.unidade}`}</td></tr>)}</tbody></table>}</Tabela> : <Vazio>{ver ? 'Nenhum produto aqui.' : 'Nenhuma venda neste período.'}</Vazio>}</section>
        <p className="fraco mini">Classe A soma os primeiros 80% do resultado, B vai até 95% e C é o resto. Vendas canceladas e devoluções não contam.</p>
      </>}</Estado>
    </Pagina>
  );
}
