import { Check, FileDown, MessageCircle } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { dataBr, qtd, reais, somaDias } from '../../../shared/numeros.ts';
import { avisar, Campo, Cartao, Escolher, Estado, Faixa, hojeIso, Janela, Marcar, Pagina, Tabela, useDados, useGravar, Vazio } from '../componentes/base.tsx';
import { QtdEstoque } from '../componentes/embalagens.tsx';
import { EscreverMotivo, MotivoAvaliado, PerguntaNota } from './Conferencia.tsx';
import { usePode, useSessao } from '../lib/sessao.tsx';

const SIT: Record<string, [string, string]> = { certo: ['Certo', 'bom'], pesagem: ['Certo (pesagem)', 'bom'], recontar: ['Falta a 2ª contagem', 'alerta'], analise: ['Para analisar', 'ruim'], acertado: ['Estoque acertado', 'info'], mantido: ['Saldo mantido', 'info'], inventario: ['Inventário em aberto', 'alerta'] };

/** Lança as contagens e mostra as diferenças do dia, com o PDF para o grupo da loja. */
export function ContagemDia() {
  const pode = usePode();
  const { eu } = useSessao();
  const h = hojeIso();
  const [dia, setDia] = useState(h);
  const [valores, setValores] = useState(false);
  const [motivo, setMotivo] = useState<any>(null);
  const [perg, setPerg] = useState<any>(null);
  const [feito, setFeito] = useState<any>(null);
  const fecha = () => { setMotivo(null); setFeito(null); };
  const q = useDados<any>(`/contagens?dia=${dia}`, { cada: dia === h ? 30_000 : undefined });
  const d = q.data?.dia === dia ? q.data : null;
  const r = d?.resumo;
  const resumo = () => [`*Contagem de estoque ${dataBr(dia)}*`, eu.config.empresa.nome, '', `Contados: ${r.contados}`, `Certos: ${r.certos}`, `Com falta: ${r.faltas}`, `Com sobra: ${r.sobras}`,
    ...(r.recontar ? [`Esperando a 2ª contagem: ${r.recontar}`] : []), ...(r.faltas + r.sobras ? ['', ...d.itens.filter((i: any) => i.diferenca && i.situacao !== 'pesagem').slice(0, 25).map((i: any) => `• ${i.nome}: ${i.diferenca > 0 ? '+' : ''}${qtd(i.diferenca)} ${i.unidade}`)] : [])].filter((x, i) => x || i > 1).join('\n');
  return (
    <Pagina titulo="Contagem do dia" sub="Lance o que foi contado na prateleira e veja a diferença de estoque do dia."
      acoes={d?.ve && d.itens.length > 0 && <><a className="bt" target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(resumo())}`}><MessageCircle size={16} />Resumo no WhatsApp</a><a className="bt pri" href={`/api/contagens/pdf?dia=${dia}${valores ? '&valores=1' : ''}`} download onClick={() => avisar('Baixando o PDF. Depois é só anexar no grupo.')}><FileDown size={17} />Baixar PDF</a></>}>
      {pode('estoque.inventario') && dia === h && <Lancar />}
      <div className="linha"><div className="seg">{[['Hoje', h], ['Ontem', somaDias(h, -1)]].map(([n, x]) => <button key={n} className={dia === x ? 'on' : ''} aria-pressed={dia === x} onClick={() => setDia(x!)}>{n}</button>)}</div><input type="date" className="ent" style={{ width: 160 }} aria-label="Dia" max={h} value={dia} onChange={(e) => e.target.value && setDia(e.target.value)} />
        {d?.custo && <Marcar valor={valores} aoMudar={setValores}>Mostrar valores em R$, também no PDF</Marcar>}</div>
      <Estado q={q}>{d && <>
        {r && <div className="grade">
          <div className="cartao dado"><span className="fraco">Contados</span><b className="num">{r.contados}</b>{r.recontar > 0 && <span className="mini fraco">{r.recontar} {r.recontar === 1 ? 'espera' : 'esperam'} a segunda contagem</span>}</div>
          <div className="cartao dado"><span className="fraco">Certos</span><b className="num bom">{r.certos}</b></div>
          <div className="cartao dado"><span className="fraco">Com falta</span><b className={`num ${r.faltas ? 'ruim' : ''}`}>{r.faltas}</b>{valores && <span className="mini num">{reais(r.valor_falta)}</span>}</div>
          <div className="cartao dado"><span className="fraco">Com sobra</span><b className={`num ${r.sobras ? 'alerta' : ''}`}>{r.sobras}</b>{valores && <span className="mini num">{reais(r.valor_sobra)}</span>}</div>
        </div>}
        <section className="cartao">{d.itens.length ? <Tabela><table><thead><tr><th>Produto</th>{d.ve && <th className="dir">Sistema</th>}<th className="dir">Contado</th>{d.ve && <><th className="dir">Diferença</th>{valores && <th className="dir">Valor</th>}<th>Situação</th><th>Motivo da diferença</th></>}<th>Quem contou</th></tr></thead><tbody>
          {d.itens.map((i: any) => <tr key={i.produto_id}><td className="forte">{d.ve && pode('produtos.ver') ? <Link to={`/produtos/${i.produto_id}`}>{i.nome}</Link> : i.nome}</td>{d.ve && <td className="dir num">{i.sistema === undefined ? '' : `${qtd(i.sistema)} ${i.unidade}`}</td>}<td className="dir num">{i.contado === null ? '' : `${qtd(i.contado)} ${i.unidade}`}</td>
            {d.ve && <><td className={`dir num forte ${!i.diferenca || i.situacao === 'pesagem' ? 'bom' : i.diferenca < 0 ? 'ruim' : 'alerta'}`}>{i.diferenca === undefined ? '' : i.diferenca === 0 ? '0' : `${i.diferenca > 0 ? '+' : ''}${qtd(i.diferenca)} ${i.unidade}`}</td>{valores && <td className="dir num">{i.valor ? reais(i.valor) : ''}</td>}<td><span className={`selo ${SIT[i.situacao]?.[1]}`}>{SIT[i.situacao]?.[0]}</span>{i.causa && <div className="mini fraco">{i.causa}</div>}</td><td style={{ minWidth: 190 }}>{i.motivo && <MotivoAvaliado m={i.motivo} curto />}{i.situacao === 'analise' && i.conferencia_id && <button className="bt p" onClick={() => setMotivo(i)}>{i.motivo ? 'Outro motivo' : 'Dizer o motivo'}</button>}</td></>}
            <td>{i.pergunta && <button className="bt p" onClick={() => setPerg(i)}>Falta lançar nota?</button>}{i.contou}<div className="mini fraco num">{i.quando.slice(11, 16)}{i.vezes > 1 && `, ${i.vezes} contagens`}</div></td></tr>)}
        </tbody></table></Tabela> : <Vazio>{dia === h ? 'Nada foi contado hoje ainda.' : 'Nada foi contado neste dia.'}</Vazio>}</section>
        {!d.ve ? <Faixa>Você vê o que anotou. Quem confere as diferenças gera o PDF.</Faixa> : r.faltas + r.sobras > 0 && <p className="fraco">O estoque não muda com a contagem. Para dizer a causa e acertar o saldo, abra <Link to="/estoque?aba=conferencia&ver=diferencas">Diferenças</Link>.</p>}
      </>}</Estado>
      {perg && <PerguntaNota id={perg.pergunta} nome={perg.nome} aoFechar={() => setPerg(null)} />}
      {motivo && <Janela titulo={motivo.nome} aoFechar={fecha} rodape={<button className="bt pri" onClick={fecha}>{feito ? 'Pronto' : 'Fechar'}</button>}><div className="pilha"><p className="num">{motivo.diferenca < 0 ? 'Faltam' : 'Sobram'} {qtd(Math.abs(motivo.diferenca))} {motivo.unidade}.</p>{feito && <MotivoAvaliado m={feito} />}<EscreverMotivo id={motivo.conferencia_id} tem={!!feito} aoFeito={setFeito} /></div></Janela>}
    </Pagina>
  );
}

function Lancar() {
  const [p, setP] = useState<any>(null);
  const [n, setN] = useState<number | null>(null);
  const [vez, setVez] = useState(0);
  const [perg, setPerg] = useState<any>(null);
  const g = useGravar<any>(null, (r) => { if (r?.pergunta) setPerg(r.pergunta); avisar(`${p.nome}: anotado.`); setP(null); setN(null); setVez((x) => x + 1); });
  const espera = useDados<any[]>('/conferencias', { cada: 60_000 });
  const faltam = (espera.data ?? []).filter((x) => !x.de_outra).length;
  return (
    <Cartao titulo="Lançar contagem" acoes={faltam > 0 && <Link className="bt p" to="/estoque?aba=conferencia&ver=contar">Lista de hoje: {faltam} para contar</Link>}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); if (p && n !== null) g.mutate(['POST', '/contagens', { produto_id: p.id, contado: n }]); }}>
        <Campo rotulo="Produto" classe="c6" dica="Leia o código de barras ou digite o nome"><Escolher key={vez} url="/produtos" autoFocus={vez > 0} placeholder="Código ou nome" detalhe={() => ''} valor={p?.nome} aoEscolher={(x) => { setP(x); setN(null); }} /></Campo>
        <Campo rotulo="Quantidade contada" classe="c4" dica="Se não há nenhum, digite 0"><QtdEstoque key={p?.id ?? 0} p={p} valor={n} aoMudar={setN} autoFocus={!!p} /></Campo>
        <div className="c2" style={{ alignSelf: 'center' }}><button className="bt pri larga" disabled={!p || n === null || g.isPending}><Check size={16} />Anotar</button></div>
      </form>
      {perg && <PerguntaNota id={perg.conferencia_id} nome={perg.nome} aoFechar={() => setPerg(null)} />}
    </Cartao>
  );
}
