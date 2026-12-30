import { ArrowRight, Combine, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { qtd, reais } from '../../../shared/numeros.ts';
import { type Embalagem, UNIDADES } from '../../../shared/regras.ts';
import { Campo, Cartao, Estado, Faixa, Lista, Numero, Pagina, Texto, useAtraso, useDados, useGravar, Vazio } from '../componentes/base.tsx';
import { api, consulta } from '../lib/api.ts';

/** O mesmo produto cadastrado uma vez para cada tamanho. */
export function Repetidos() {
  const q = useDados<any[]>('/produtos/repetidos');
  return (
    <Pagina voltar titulo="Produtos repetidos" sub="O mesmo produto cadastrado mais de uma vez, um para cada tamanho. Junte em um cadastro só, com um estoque só.">
      <Estado q={q}>{q.data && (q.data.length ? <section className="cartao rolagem"><table><thead><tr><th>Produto</th><th>Cadastros encontrados</th><th /></tr></thead><tbody>
        {q.data.map((g) => <tr key={g.itens[0].id}><td className="forte">{g.nome}</td><td>{g.itens.map((i: any) => <div key={i.id}>{i.nome} <span className="fraco mini num">{qtd(i.estoque)} {i.unidade} em estoque, {reais(i.preco)}</span></div>)}</td>
          <td className="dir"><Link className="bt" to={`/produtos/juntar?ids=${g.itens.map((i: any) => i.id).join(',')}&lista=1`}>Conferir e juntar</Link></td></tr>)}
      </tbody></table></section> : <section className="cartao"><Vazio>Nenhum produto repetido encontrado.</Vazio></section>)}</Estado>
      <p className="fraco mini">A lista compara os nomes sem o tamanho. Se faltar algum, marque os cadastros em <Link to="/produtos">Produtos</Link> e clique em Juntar cadastros. Frascos de tamanhos diferentes (ml, litro) não aparecem, porque são produtos diferentes.</p>
    </Pagina>
  );
}

type Item = { id: number; nome: string; unidade: string; estoque: number; preco: number; codigo: string; fator: number | null; embalagem: string | null };
type Resultado = { id: number; nome: string; unidade: string; preco: number; estoque: number; embalagens: Embalagem[]; avisos: string[] };

export function Juntar() {
  const [ps] = useSearchParams();
  const nav = useNavigate();
  const g = useGravar<Resultado>('Cadastros juntados.', (r) => nav(ps.get('lista') ? '/produtos/repetidos' : `/produtos/${r.id}`));
  const q = useDados<{ nome: string; principal_id: number | null; novo: { nome: string; unidade: string; preco: number }; itens: Item[] }>(g.isPending || g.isSuccess ? null : `/produtos/juntar${consulta({ ids: ps.get('ids') })}`, { manter: false });
  const [fica, setFica] = useState(0);
  const [novo, setNovo] = useState<{ nome: string; unidade: string; preco: number | null }>({ nome: '', unidade: 'KG', preco: null });
  const [itens, setItens] = useState<Item[]>([]);
  const [previa, setPrevia] = useState<{ r?: Resultado; erro?: string } | null>(null);
  useEffect(() => {
    if (!q.data) return;
    setFica(q.data.principal_id ?? 0);
    setNovo({ ...q.data.novo, nome: q.data.nome });
    setItens(q.data.itens);
  }, [q.data]);
  const principal = itens.find((i) => i.id === fica);
  const un = principal?.unidade ?? novo.unidade;
  const outros = itens.filter((i) => i.id !== fica);
  const pronto = outros.length >= (fica ? 1 : 2) && outros.every((i) => i.fator && i.fator > 0) && !!novo.nome.trim() && (!!fica || !!novo.preco);
  const corpo = { principal: fica ? { id: fica, nome: novo.nome } : { nome: novo.nome, unidade: novo.unidade, preco: novo.preco ?? 0 }, itens: outros.map((i) => ({ id: i.id, fator: i.fator, nome: i.fator === 1000 ? null : i.embalagem })) };
  const pedido = pronto ? JSON.stringify(corpo) : '';
  const atraso = useAtraso(pedido);
  useEffect(() => {
    setPrevia(null);
    if (!atraso) return;
    let vale = true;
    api<Resultado>('POST', '/produtos/juntar', { ...JSON.parse(atraso), simular: true }).then((r) => vale && setPrevia({ r }), (e: Error) => vale && setPrevia({ erro: e.message }));
    return () => { vale = false; };
  }, [atraso]);
  const escolher = (id: number) => {
    setFica(id);
    // Mudou a unidade do estoque: quanto cabe em cada um precisa ser informado de novo.
    const u = itens.find((i) => i.id === id)?.unidade ?? novo.unidade;
    if (u !== un) setItens(itens.map((i) => ({ ...i, fator: i.unidade === u ? 1000 : null, embalagem: null })));
  };
  const mudar = (id: number, x: Partial<Item>) => setItens(itens.map((i) => (i.id === id ? { ...i, ...x } : i)));
  const r = previa?.r;
  return (
    <Pagina voltar titulo="Juntar cadastros" sub="Confira qual cadastro fica e quanto tem em cada um dos outros.">
      <Estado q={q}>{itens.length > 0 && <div className="pilha">
        <Cartao titulo="O cadastro que fica"><div className="form">
          <Campo rotulo="Usar" classe="c6" dica="O melhor é o vendido solto, por KG ou UN"><Lista valor={fica} aoMudar={(v) => escolher(Number(v))} opcoes={[...itens.map((i) => [i.id, `${i.nome} (${i.unidade})`] as [number, string]), [0, 'Criar um cadastro novo']]} /></Campo>
          <Campo rotulo="Nome" classe="c6"><Texto valor={novo.nome} aoMudar={(nome) => setNovo({ ...novo, nome })} /></Campo>
          {!fica && <><Campo rotulo="Estoque em" classe="c3"><Lista valor={novo.unidade} aoMudar={(unidade) => { setNovo({ ...novo, unidade }); setItens(itens.map((i) => ({ ...i, fator: null, embalagem: null }))); }} opcoes={UNIDADES.map((u) => [u, u])} /></Campo>
            <Campo rotulo={`Preço do ${novo.unidade} solto`} classe="c3" dica="Confira: sugestão pelo menor tamanho"><Numero valor={novo.preco} aoMudar={(preco) => setNovo({ ...novo, preco })} /></Campo></>}
        </div></Cartao>
        <Cartao titulo="O que entra nele"><div className="pilha">{outros.map((i) => <div key={i.id} className="form embalagem">
          <div className="c4"><b>{i.nome}</b><div className="mini fraco num">Cód. {i.codigo} · {qtd(i.estoque)} {i.unidade} em estoque · {reais(i.preco)}</div></div>
          <Campo rotulo={`Quantos ${un} tem em 1 ${i.unidade}`} classe="c3"><Numero casas={3} valor={i.fator} aoMudar={(fator) => mudar(i.id, { fator, embalagem: i.embalagem && un === 'KG' && fator ? `Saco ${qtd(fator)} kg` : i.embalagem })} /></Campo>
          <Campo rotulo="Passa a ser" classe="c4" dica={!!i.fator && <span className="num">{qtd(i.estoque)} {i.unidade} = {qtd(Math.round((i.estoque * i.fator) / 1000))} {un}</span>}>{i.fator === 1000 ? <Texto valor={`O próprio produto, por ${un}`} aoMudar={() => {}} disabled /> : <Texto valor={i.embalagem} aoMudar={(embalagem) => mudar(i.id, { embalagem })} placeholder="Nome da embalagem" />}</Campo>
          <div className="c1">{itens.length > 2 && <button type="button" className="bt leve" aria-label={`Não juntar ${i.nome}`} title="Não juntar este" onClick={() => setItens(itens.filter((x) => x.id !== i.id))}><X size={16} /></button>}</div>
        </div>)}</div></Cartao>
        <Cartao titulo="Como vai ficar">{!pronto ? <p className="fraco">Preencha quanto tem em cada um para ver o resultado.</p> : previa?.erro ? <Faixa tipo="ruim">{previa.erro}</Faixa> : !r ? <p className="fraco">Calculando…</p> : <div className="pilha">
          <div><h2>{r.nome}</h2><span className="num">{qtd(r.estoque)} {r.unidade} em estoque, {reais(r.preco)} por {r.unidade}</span></div>
          {r.embalagens.map((e) => <div key={e.id} className="linha fixa"><ArrowRight size={15} /><span className="num">{e.nome}: {reais(e.preco ?? Math.round((r.preco * e.fator) / 1000))}. O estoque dá {Math.max(0, Math.floor(r.estoque / e.fator))}</span></div>)}
          {r.avisos.length > 0 && <Faixa tipo="alerta"><div>{r.avisos.map((a) => <div key={a}>{a}</div>)}</div></Faixa>}
          <p className="fraco">Vendas, compras e movimentações antigas passam para este cadastro. Os códigos antigos continuam funcionando no caixa. O sistema faz uma cópia de segurança antes, porque não dá para separar de novo pela tela.</p>
          <div className="linha"><button className="bt pri" disabled={g.isPending || atraso !== pedido} onClick={() => g.mutate(['POST', '/produtos/juntar', { ...corpo, simular: false }])}><Combine size={16} />{g.isPending ? 'Aguarde…' : `Juntar ${outros.length + (fica ? 1 : 0)} cadastros`}</button><button className="bt" onClick={() => nav(-1)}>Voltar</button></div>
        </div>}</Cartao>
      </div>}</Estado>
    </Pagina>
  );
}
