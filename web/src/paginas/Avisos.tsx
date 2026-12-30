import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { dataBr, margemDe, pct, qtd, reais, reaisCusto, somaDias } from '../../../shared/numeros.ts';
import { avisar, Campo, Estado, Faixa, hojeIso, JanelaForm, Numero, Pagina, Segmento, Tabela, Texto, useDados, useGravar, Vazio } from '../componentes/base.tsx';
import { EfeitoPromo, PrecoMargem } from '../componentes/preco.tsx';
import { usePode } from '../lib/sessao.tsx';

/** Margem baixa e mercadoria parada, com o que fazer em cada caso. */
export function AvisosPreco() {
  const pode = usePode()('produtos.editar');
  const [ps, setPs] = useSearchParams();
  const ver = ps.get('ver') === 'parados' ? 'parados' : 'margem';
  const q = useDados<{ margem: any[]; parados: any[]; minima: number; dias: number }>('/avisos-preco');
  const d = q.data;
  const [preco, setPreco] = useState<any>(null);
  const [promo, setPromo] = useState<any>(null);
  const [fora, setFora] = useState<Set<number>>(new Set());
  const [prazo, setPrazo] = useState<number | null>(15);
  const g = useGravar('Feito.', () => { setPreco(null); setPromo(null); });
  const lote = useGravar<{ feitas: number }>(null, (r) => avisar(r.feitas === 1 ? '1 promoção criada.' : `${r.feitas} promoções criadas.`));
  const deixar = (x: any, tipo: string) => <button className="bt p leve" disabled={g.isPending} onClick={() => confirm(`Deixar ${x.nome} como está? O aviso volta em 30 dias.`) && g.mutate(['POST', `/avisos-preco/${x.id}/dispensar`, { tipo }])}>Deixar assim</button>;
  const escolhidos = (d?.parados ?? []).filter((x) => x.desconto && !fora.has(x.id));
  const troca = (id: number) => setFora((s) => { const r = new Set(s); if (!r.delete(id)) r.add(id); return r; });
  return (
    <Pagina voltar="/produtos" titulo="Avisos de preço" sub="Produtos com margem muito baixa e produtos parados, para você corrigir o preço ou fazer promoção." acoes={<Link className="bt" to="/promocoes">Ver promoções</Link>}>
      <Estado q={q}>{d && <>
        <Segmento valor={ver} aoMudar={(v) => setPs({ ver: v })} opcoes={[['margem', `Margem baixa (${d.margem.length})`], ['parados', `Parados (${d.parados.length})`]]} />
        {ver === 'margem' ? <>
          <p className="fraco">{d.minima ? `Margem abaixo de ${pct(d.minima)}, pelo custo da última compra.` : 'O aviso de margem está desligado.'} O limite muda em Configurações, Balança e estoque.</p>
          <section className="cartao">{d.margem.length ? <Tabela><table><thead><tr><th>Produto</th><th className="dir">Custo</th><th className="dir">Preço</th><th className="dir">Margem</th><th className="dir">Preço sugerido</th><th /></tr></thead><tbody>{d.margem.map((x) => <tr key={`${x.id}${x.onde}${x.embalagem_id}`}><td className="forte"><Link to={`/produtos/${x.id}`}>{x.nome}</Link><div className="mini fraco">{x.rotulo}</div></td><td className="dir num">{reaisCusto(x.custo4)}</td><td className="dir num">{reais(x.preco)}</td><td className="dir num"><span className={x.margem < 0 ? 'ruim forte' : 'alerta forte'}>{pct(Math.round(x.margem / 10) * 10)}</span>{x.margem < 0 && <div className="mini ruim">Prejuízo</div>}</td><td className="dir num forte">{reais(x.sugerido)}</td><td className="dir">{pode && <div className="linha" style={{ justifyContent: 'flex-end', gap: 6 }}><button className="bt p pri" onClick={() => setPreco({ ...x, novo: x.sugerido })}>Mudar preço</button>{deixar(x, 'margem')}</div>}</td></tr>)}</tbody></table></Tabela> : <Vazio>Nenhum produto com margem baixa.</Vazio>}</section>
        </> : <>
          <p className="fraco">{d.dias ? `Têm estoque e não vendem há ${d.dias} dias ou mais.` : 'O aviso de produto parado está desligado.'} Mercadoria que chegou há menos tempo não aparece. {d.parados.length > 0 && <>Dinheiro parado: <b className="num">{reais(d.parados.reduce((s, x) => s + x.valor, 0))}</b>.</>}</p>
          {pode && d.parados.length > 0 && <div className="linha"><button className="bt pri" disabled={!escolhidos.length || !prazo || lote.isPending} onClick={() => confirm(`Criar promoção para ${escolhidos.length} ${escolhidos.length === 1 ? 'produto' : 'produtos'}, por ${prazo} dias?`) && lote.mutate(['POST', '/avisos-preco/promocoes', { ids: escolhidos.map((x) => x.id), dias: prazo }])}>Criar {escolhidos.length === 1 ? 'a promoção sugerida' : `as ${escolhidos.length} promoções sugeridas`}</button><span>por</span><div style={{ width: 80 }}><Numero casas={0} valor={prazo} aoMudar={setPrazo} aria-label="Dias de promoção" /></div><span>dias</span></div>}
          <section className="cartao">{d.parados.length ? <Tabela><table><thead><tr><th aria-label="Escolher" /><th>Produto</th><th>Última venda</th><th className="dir">Estoque</th><th className="dir">Valor parado</th><th>Promoção sugerida</th><th /></tr></thead><tbody>{d.parados.map((x) => { const novo = Math.round(x.preco * (1 - x.desconto / 10_000)); return <tr key={x.id}><td>{pode && x.desconto > 0 && <input type="checkbox" aria-label={`Escolher ${x.nome}`} checked={!fora.has(x.id)} onChange={() => troca(x.id)} />}</td><td className="forte"><Link to={`/produtos/${x.id}`}>{x.nome}</Link><div className="mini fraco">{x.categoria}</div></td><td>{x.ultima_venda ? dataBr(x.ultima_venda) : 'Nunca vendeu'}<div className="mini fraco">parado há {x.dias} dias</div></td><td className="dir num">{qtd(x.estoque)} {x.unidade}{x.validade && <div className="mini fraco">vence {dataBr(x.validade)}</div>}</td><td className="dir num">{reais(x.valor)}</td>
            <td>{x.desconto ? <><b className="num">{pct(x.desconto)}</b> de desconto<div className="mini fraco num">de {reais(x.preco)} por {reais(novo)}{x.custo4 > 0 && `, margem ${pct(Math.round(margemDe(novo, x.custo4) / 10) * 10)}`}</div></> : <span className="fraco">Sem espaço para desconto: a margem já é baixa</span>}</td><td className="dir">{pode && <div className="linha" style={{ justifyContent: 'flex-end', gap: 6 }}><button className="bt p" onClick={() => setPromo({ ...x, tipo: 'percentual', desc: x.desconto || null, fim: somaDias(hojeIso(), prazo || 15) })}>Fazer promoção</button>{deixar(x, 'parado')}</div>}</td></tr>; })}</tbody></table></Tabela> : <Vazio>Nenhum produto parado.</Vazio>}</section>
        </>}
      </>}</Estado>
      {preco && <JanelaForm titulo={`Preço de ${preco.nome}`} botao="Mudar preço" aoFechar={() => setPreco(null)} gravando={g.isPending} aoGravar={() => g.mutate(['POST', `/produtos/${preco.id}/preco`, { preco: preco.novo, onde: preco.onde, embalagem_id: preco.embalagem_id }])}><div className="form"><p className="num">{preco.rotulo}. Custo {reaisCusto(preco.custo4)}, preço de hoje {reais(preco.preco)}.</p><PrecoMargem preco={preco.novo} custo4={preco.custo4} aoMudar={(v) => setPreco({ ...preco, novo: v ?? 0 })} minima={d?.minima ?? 0} unidade={preco.unidade} rotulo="Novo preço" classe="c6" /></div></JanelaForm>}
      {promo && <JanelaForm titulo={`Promoção de ${promo.nome}`} botao="Criar promoção" aoFechar={() => setPromo(null)} gravando={g.isPending} aoGravar={() => g.mutate(['POST', '/promocoes', { nome: `Oferta ${promo.nome}`.slice(0, 120), produto_id: promo.id, categoria_id: null, tipo: promo.tipo, valor: promo.desc ?? 0, inicio: hojeIso(), fim: promo.fim }])}><div className="form">
        <div style={{ gridColumn: '1 / -1' }}><Segmento valor={promo.tipo} aoMudar={(tipo: string) => setPromo({ ...promo, tipo, desc: null })} opcoes={[['percentual', 'Desconto em %'], ['preco', 'Preço especial']]} /></div>
        <Campo rotulo={promo.tipo === 'preco' ? 'Preço' : 'Desconto (%)'} classe="c6"><Numero key={promo.tipo} valor={promo.desc} aoMudar={(desc) => setPromo({ ...promo, desc })} required autoFocus /></Campo><Campo rotulo="Vale até" classe="c6"><Texto type="date" min={hojeIso()} valor={promo.fim} aoMudar={(fim) => setPromo({ ...promo, fim })} required /></Campo>
        <EfeitoPromo p={promo} tipo={promo.tipo} valor={promo.desc} /><Faixa>O preço volta ao normal sozinho no fim do prazo.</Faixa></div></JanelaForm>}
    </Pagina>
  );
}
