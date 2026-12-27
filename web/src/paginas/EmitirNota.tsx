import { FileText, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { formataDoc } from '../../../shared/documentos.ts';
import { custoTotal, dataHoraBr, reais, totalItem } from '../../../shared/numeros.ts';
import { OPERACOES_NOTA, type OperacaoNota } from '../../../shared/regras.ts';
import { avisar, avisarErro, Campo, CampoBusca, Cartao, Escolher, Estado, Faixa, Marcar, Numero, Pagina, Segmento, Texto, useAtraso, useDados, useGravar, Vazio } from '../componentes/base.tsx';
import { CampoChave } from '../componentes/documentos.tsx';
import { usePode, useSessao } from '../lib/sessao.tsx';

export function EmitirNota() {
  const pode = usePode();
  const { eu } = useSessao();
  const [de, setDe] = useState<'venda' | 'avulsa'>('venda');
  return (
    <Pagina titulo="Emitir nota" acoes={<Link className="bt" to="/notas">Voltar</Link>}>
      {eu.config.fiscal.provedor === 'simulado' && <Faixa tipo="alerta">Modo de teste: as notas não têm valor fiscal.</Faixa>}
      {pode('fiscal.gerir') && <div><Segmento valor={de} aoMudar={setDe} opcoes={[['venda', 'De uma venda'], ['avulsa', 'Sem venda (devolução ao fornecedor, brinde, conserto)']]} /></div>}
      {de === 'venda' ? <DeVenda /> : <Avulsa />}
    </Pagina>
  );
}
function DeVenda() {
  const [t, setT] = useState('');
  const q = useDados<any[]>(`/notas/vendas-sem-nota?q=${encodeURIComponent(useAtraso(t))}`);
  const g = useGravar<any>(null, (r) => (r.status === 'autorizada' ? avisar('Nota autorizada.') : avisarErro(r.mensagem ?? `Situação: ${r.status}`)));
  return <><CampoBusca valor={t} aoMudar={setT} placeholder="Cliente ou número da venda" />
    <Estado q={q}><section className="cartao rolagem">{q.data?.length ? <table><thead><tr><th>Venda</th><th>Quando</th><th>Cliente</th><th className="dir">Total</th><th /></tr></thead><tbody>{q.data.map((v) => <tr key={v.id}><td><Link to={`/vendas/${v.id}`}>{v.id}</Link></td><td className="num">{dataHoraBr(v.concluida_em)}</td><td>{v.cliente ?? <span className="fraco">Não identificado</span>}<div className="mini fraco num">{formataDoc(v.doc)}</div></td><td className="dir num forte">{reais(v.total)}</td><td><div className="linha fixa" style={{ justifyContent: 'flex-end' }}><button className="bt p" disabled={g.isPending} onClick={() => g.mutate(['POST', '/notas', { venda_id: v.id, modelo: '65' }])}><FileText size={15} />NFC-e</button><button className="bt p" disabled={g.isPending || !v.cliente} title={v.cliente ? '' : 'NF-e precisa de cliente identificado'} onClick={() => g.mutate(['POST', '/notas', { venda_id: v.id, modelo: '55' }])}><FileText size={15} />NF-e</button></div></td></tr>)}</tbody></table> : <Vazio>Nenhuma venda sem nota.</Vazio>}</section></Estado></>;
}

type It = { k: number; p: any; quantidade: number | null; total: number | null; cfop: string };
let seq = 0;
function Avulsa() {
  const nav = useNavigate();
  const [op, setOp] = useState<OperacaoNota>('devolucao_compra');
  const o = OPERACOES_NOTA[op];
  const [quem, setQuem] = useState<'fornecedor' | 'cliente'>('fornecedor');
  const [d, setD] = useState({ pessoa: null as any, chave: '', natureza: '', obs: '', icms: '', frete: 0, baixa: true as boolean });
  const [itens, setItens] = useState<It[]>([{ k: ++seq, p: null, quantidade: 1000, total: null, cfop: '' }]);
  const muda = (k: number, x: Partial<It>) => setItens(itens.map((i) => (i.k === k ? { ...i, ...x } : i)));
  // Devolução sai pelo custo; as outras, pelo preço de venda.
  const valorDe = (p: any, n: number | null) => (!p || !n ? null : op === 'devolucao_compra' && p.ultimo_custo4 ? custoTotal(p.ultimo_custo4, n) : totalItem(p.preco, n));
  const g = useGravar<any>(null, (r) => { if (r.status === 'autorizada') avisar('Nota autorizada.'); else avisarErro(r.mensagem ?? 'A nota ficou pendente.'); nav('/notas'); });
  const total = itens.reduce((s, i) => s + (i.total ?? 0), 0) + d.frete;
  const trocar = (x: OperacaoNota) => { setOp(x); setD({ ...d, baixa: OPERACOES_NOTA[x].sai_estoque, natureza: '', pessoa: x === 'devolucao_compra' && quem === 'cliente' ? null : d.pessoa }); if (x === 'devolucao_compra') setQuem('fornecedor'); };
  const enviar = () => {
    if (!d.pessoa) return avisarErro(`Escolha o ${quem}.`);
    if (itens.some((i) => !i.p || !i.quantidade || !i.total)) return avisarErro('Complete produto, quantidade e valor de cada item.');
    g.mutate(['POST', '/notas/avulsa', { operacao: op, natureza: d.natureza || undefined, [`${quem}_id`]: d.pessoa.id, chave_ref: d.chave || null, obs: d.obs || null, frete: d.frete, icms_cst: d.icms || null, baixar_estoque: d.baixa, itens: itens.map((i) => ({ produto_id: i.p.id, quantidade: i.quantidade, total: i.total, cfop: i.cfop || null })) }]);
  };
  return (
    <form className="pilha" onSubmit={(e) => { e.preventDefault(); enviar(); }}>
      <div className="nomes" role="group" aria-label="Tipo da nota">{(Object.entries(OPERACOES_NOTA) as [OperacaoNota, (typeof OPERACOES_NOTA)[OperacaoNota]][]).map(([k, x]) => <button key={k} type="button" className={`bt ${op === k ? 'on' : ''}`} aria-pressed={op === k} onClick={() => trocar(k)}>{x.nome}</button>)}</div>
      <p className="fraco">{o.dica}</p>
      <Cartao><div className="form">
        {op !== 'devolucao_compra' && <div><Segmento valor={quem} aoMudar={(x) => { setQuem(x); setD({ ...d, pessoa: null }); }} opcoes={[['fornecedor', 'Para fornecedor'], ['cliente', 'Para cliente']]} /></div>}
        <Campo rotulo={quem === 'fornecedor' ? 'Fornecedor' : 'Cliente'} classe="c6" dica="Precisa de documento e endereço completo no cadastro."><Escolher key={quem} url={quem === 'fornecedor' ? '/fornecedores' : '/clientes'} placeholder="Buscar" valor={d.pessoa?.nome} aoEscolher={(pessoa) => setD({ ...d, pessoa })} /></Campo>
        <CampoChave classe="c6" rotulo={op === 'devolucao_compra' ? 'Chave da nota do fornecedor' : 'Chave de nota relacionada (opcional)'} valor={d.chave} aoMudar={(chave) => setD({ ...d, chave })} />
        <Campo rotulo="Natureza da operação" classe="c6"><Texto valor={d.natureza || o.natureza} aoMudar={(natureza) => setD({ ...d, natureza })} maxLength={60} /></Campo>
        <Campo rotulo="Frete" classe="c3"><Numero valor={d.frete} aoMudar={(v) => setD({ ...d, frete: v ?? 0 })} /></Campo>
        <Campo rotulo="CSOSN ou CST do ICMS" classe="c3" dica="Vazio usa o do produto"><Texto valor={d.icms} aoMudar={(icms) => setD({ ...d, icms })} inputMode="numeric" maxLength={3} /></Campo>
        <Campo rotulo="Observação na nota"><Texto valor={d.obs} aoMudar={(obs) => setD({ ...d, obs })} /></Campo>
        <Marcar valor={d.baixa} aoMudar={(baixa) => setD({ ...d, baixa })} dica="Se a nota for cancelada ou descartada, a mercadoria volta.">Tirar a mercadoria do estoque</Marcar>
      </div></Cartao>
      <Cartao titulo="Produtos" acoes={<button type="button" className="bt p" onClick={() => setItens([...itens, { k: ++seq, p: null, quantidade: 1000, total: null, cfop: '' }])}><Plus size={15} />Produto</button>}>
        <div className="pilha">{itens.map((i) => <div key={i.k} className="form" style={{ alignItems: 'start' }}>
          <Campo rotulo="Produto" classe="c5"><Escolher url="/produtos" placeholder="Código ou nome" valor={i.p?.nome} aoEscolher={(p) => muda(i.k, { p, total: valorDe(p, i.quantidade) })} /></Campo>
          <Campo rotulo={`Quantidade ${i.p ? `(${i.p.unidade})` : ''}`} classe="c2"><Numero casas={3} valor={i.quantidade} aoMudar={(quantidade) => muda(i.k, { quantidade, total: valorDe(i.p, quantidade) })} /></Campo>
          <Campo rotulo="Valor total" classe="c2"><Numero valor={i.total} aoMudar={(v) => muda(i.k, { total: v })} /></Campo>
          <Campo rotulo="CFOP" classe="c2" dica="Vazio: automático"><Texto valor={i.cfop} aoMudar={(cfop) => muda(i.k, { cfop })} placeholder={o.cfop} inputMode="numeric" maxLength={4} /></Campo>
          {itens.length > 1 && <button type="button" className="bt leve" style={{ gridColumn: 'span 1', marginTop: 24 }} aria-label="Tirar produto" onClick={() => setItens(itens.filter((x) => x !== i))}><Trash2 size={16} /></button>}
        </div>)}</div>
      </Cartao>
      <Faixa tipo="alerta">CFOP e imposto deste tipo de nota mudam conforme o estado e o produto. Confirme com o contador na primeira vez.</Faixa>
      <div className="cartao dentro linha entre" style={{ position: 'sticky', bottom: 0 }}><span>Total da nota <b className="num" style={{ fontSize: 20 }}>{reais(total)}</b></span><button className="bt pri" disabled={g.isPending}>{g.isPending ? 'Enviando…' : 'Emitir NF-e'}</button></div>
    </form>
  );
}
