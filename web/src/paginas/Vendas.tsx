import { AbrirCaixa } from './Pdv.tsx';
import { FileText, MessageCircle, Printer, RotateCcw, ScanBarcode, ShoppingCart, Undo2, UserRound, Wallet, XCircle } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { formataDoc, linkWhats } from '../../../shared/documentos.ts';
import { dataBr, dataHoraBr, qtd, reais } from '../../../shared/numeros.ts';
import { comoVendido, ehPrazo, nomeForma, RECEITAS } from '../../../shared/regras.ts';
import { avisar, avisarErro, Campo, CampoBusca, Cartao, Estado, Faixa, hojeIso, JanelaForm, Lista, Marcar, Numero, Pagina, PedirMotivo, Periodo, periodoPadrao, Segmento, Selo, Tabela, Texto, useAtraso, useDados, useGravar, Vazio } from '../componentes/base.tsx';
import { abrirChat } from '../componentes/chat.tsx';
import { consulta, imprimir } from '../lib/api.ts';
import { usePode, useSessao } from '../lib/sessao.tsx';
import { BoletosDaVenda, GerarBoletos } from './Boletos.tsx';
import { CancelarVenda, TrocarPagamento } from './Corrigir.tsx';

export function Vendas() {
  const [p, setP] = useState(periodoPadrao('hoje'));
  const [t, setT] = useState('');
  const nav = useNavigate();
  const q = useDados<any[]>(`/vendas${consulta({ ...p, q: useAtraso(t) })}`);
  const ok = q.data?.filter((v) => v.status === 'concluida') ?? [];
  return (
    <Pagina titulo="Vendas" acoes={<Link className="bt pri" to="/vender"><ShoppingCart size={17} />Nova venda</Link>}>
      <NoCaixa />
      <div className="linha"><CampoBusca valor={t} aoMudar={setT} placeholder="Cliente ou número da venda" /><Periodo valor={p} aoMudar={setP} /></div>
      <Estado q={q}><section className="cartao rolagem">
        {q.data?.length ? <table><thead><tr><th>Venda</th><th>Quando</th><th>Cliente</th><th>Vendedor</th><th>Pagamento</th><th>Nota</th><th className="dir">Total</th></tr></thead>
          <tbody>{q.data.map((v) => { const [s, m] = (v.nota ?? '').split(':'); return <tr key={v.id} className="toca" onClick={() => nav(`/vendas/${v.id}`)}><td><Link to={`/vendas/${v.id}`} onClick={(e) => e.stopPropagation()}>{v.id}</Link></td><td className="num">{dataHoraBr(v.concluida_em)}</td><td>{v.cliente ?? 'Consumidor'}</td><td>{v.vendedor}</td><td>{v.formas?.split(',').map(nomeForma).join(' + ')}</td><td>{s ? <Selo s={s} texto={m === '65' ? (s === 'autorizada' ? 'NFC-e' : undefined) : s === 'autorizada' ? 'NF-e' : undefined} /> : <span className="fraco">Sem nota</span>}</td><td className="dir num forte">{v.status === 'cancelada' ? <Selo s="cancelada" /> : <>{reais(v.total - v.devolvido)}{v.devolvido > 0 && <div className="mini fraco">devolvido {reais(v.devolvido)}</div>}</>}</td></tr>; })}</tbody>
          <tfoot><tr><td colSpan={6}>{ok.length} {ok.length === 1 ? 'venda' : 'vendas'}</td><td className="dir num">{reais(ok.reduce((s, v) => s + v.total - v.devolvido, 0))}</td></tr></tfoot></table>
          : <Vazio>Nenhuma venda neste período.</Vazio>}
      </section></Estado>
    </Pagina>
  );
}

export function Venda() {
  const { id } = useParams();
  const pode = usePode();
  const { eu } = useSessao();
  const nav = useNavigate();
  const q = useDados<any>(`/vendas/${id}`, { manter: false });
  const [tela, setTela] = useState<null | 'cancelar' | 'devolver' | 'boleto' | 'recusar' | 'vendedor' | 'pagamento'>(null);
  const cancelar = useGravar('Venda cancelada.', () => setTela(null));
  const emitir = useGravar<any>(null, (r) => (r.status === 'autorizada' ? avisar('Nota autorizada.') : avisarErro(`Nota ${r.status}: ${r.mensagem ?? ''}`)));
  const [cancelarNota, setCancelarNota] = useState<any>(null);
  const cn = useGravar('Nota cancelada.', () => setCancelarNota(null));
  const v = q.data;
  if (!v) return <Estado q={q}>{null}</Estado>;
  const nota = v.notas.find((n: any) => n.finalidade === 'venda' && !['cancelada', 'descartada'].includes(n.status));
  const orc = v.status === 'orcamento' || v.status === 'convertido';
  const espera = v.status === 'aguardando' || v.status === 'recusada';
  const caixa = pode('vendas.aceitar');
  return (
    <Pagina titulo={<>{orc ? 'Orçamento' : 'Venda'} {v.id} <Selo s={v.status} /></>} sub={`${dataHoraBr(v.concluida_em ?? v.criado_em)}, atendido por ${v.vendedor}${v.aceitou ? `, aceita no caixa por ${v.aceitou}` : ''}`} acoes={<>
      {espera && <>
        <button className="bt perigo" onClick={() => setTela('cancelar')}><XCircle size={16} />{caixa ? 'Cancelar' : 'Desistir da venda'}</button>
        {caixa && v.status === 'aguardando' && <button className="bt" onClick={() => setTela('recusar')}>Liberar edição</button>}
        {caixa && !(v.status === 'recusada' && v.usuario_id === eu.id) ? v.status === 'aguardando' && <Link className="bt pri" to={`/vender?pedido=${v.id}`}>Receber</Link> : v.status === 'recusada' ? <Link className="bt pri" to={`/vender?pedido=${v.id}`}>Editar produtos</Link> : <PedirEdicao v={v} />}</>}
      {!espera && !orc && !v.so_entrega && <button className="bt" onClick={() => imprimir(`folha/${v.id}`)}><Printer size={16} />Imprimir venda</button>}
      {!espera && <button className="bt" onClick={() => imprimir(orc ? `orcamento/${v.id}` : v.so_entrega ? `entrega/${v.id}` : `venda/${v.id}`)}><Printer size={16} />{orc || v.so_entrega ? 'Imprimir' : 'Emitir cupom'}</button>}
      {v.status === 'orcamento' && <Link className="bt pri" to={`/vender?orcamento=${v.id}`}>Transformar em venda</Link>}
      {!orc && !espera && !v.so_entrega && <button className="bt" onClick={() => nav(`/vender?repetir=${v.id}`)}><RotateCcw size={16} />Repetir compra</button>}
      {v.status === 'concluida' && !v.so_entrega && <>
        {pode('clientes.receber') && v.titulos.some((t: any) => t.status === 'aberto' && !t.forma) && <button className="bt" onClick={() => setTela('boleto')}><ScanBarcode size={16} />Gerar boleto</button>}
        {pode('vendas.devolver') && v.itens.some((i: any) => i.devolvido < i.quantidade) && <button className="bt" onClick={() => setTela('devolver')}><Undo2 size={16} />Troca ou devolução</button>}
        {caixa && v.devolvido === 0 && <button className="bt" onClick={() => setTela('pagamento')}><Wallet size={16} />Trocar pagamento</button>}
        {caixa && <button className="bt" onClick={() => setTela('vendedor')}><UserRound size={16} />Trocar vendedor</button>}
        <button className="bt perigo" onClick={() => setTela('cancelar')}><XCircle size={16} />Cancelar</button></>}
    </>}>
      {v.status === 'aguardando' && <Faixa tipo="alerta">Esperando o caixa aceitar. Ainda não saiu do estoque nem entrou em nenhum relatório.{v.pedido?.pagamentos.length > 0 && ` Combinado com o cliente: ${v.pedido.pagamentos.map((p: any) => `${nomeForma(p.forma).toLowerCase()} ${reais(p.valor)}`).join(' e ')}.`}</Faixa>}
      {v.cancelamento && <Faixa tipo={v.status === 'recusada' ? 'info' : 'ruim'}>{v.status === 'recusada' ? 'Liberada para editar' : 'Cancelada'} em {dataHoraBr(v.cancelada_em)}{v.cancelou && ` por ${v.cancelou}`}: {v.cancelamento}</Faixa>}
      <div className="grade dois">
        <section className="cartao rolagem" style={{ gridColumn: '1 / -1' }}><table><thead><tr><th>Produto</th><th className="dir">Quantidade</th>{!v.so_entrega && <><th className="dir">Preço</th><th className="dir">Total</th></>}</tr></thead><tbody>
          {v.itens.map((i: any) => <tr key={i.id}><td><Link to={`/produtos/${i.produto_id}`}>{comoVendido(i).nome}</Link><div className="mini fraco">Cód. {i.codigo}{i.lotes && ` · Lote ${i.lotes}`}{i.devolvido > 0 && <span className="ruim"> · Devolvido {qtd(i.devolvido)} {i.unidade}</span>}</div></td><td className="dir num">{qtd(comoVendido(i).quantidade)} {comoVendido(i).unidade}{i.emb_fator && <div className="mini fraco">{qtd(i.quantidade)} {i.unidade}</div>}</td>{!v.so_entrega && <><td className="dir num">{reais(i.preco)}{i.preco < i.preco_tabela && <div className="mini fraco"><s>{reais(i.preco_tabela)}</s></div>}</td><td className="dir num forte">{reais(i.bruto)}</td></>}</tr>)}
        </tbody></table></section>
        {!v.so_entrega && <Cartao titulo="Valores"><div className="lista-def num">
          <div><span>Subtotal</span><span>{reais(v.subtotal)}</span></div>{v.desconto > 0 && <div><span>Desconto</span><span>−{reais(v.desconto)}</span></div>}{v.frete > 0 && <div><span>Frete</span><span>{reais(v.frete)}</span></div>}
          <div className="total"><span>Total</span><span>{reais(v.total)}</span></div>
          {v.pagamentos.map((p: any) => <div key={p.id} className="sub"><span>{nomeForma(p.forma)}{p.parcelas > 1 && ` em ${p.parcelas}x`}{p.troco > 0 && ` (troco ${reais(p.troco)})`}</span><span>{reais(p.valor)}</span></div>)}
          {v.devolvido > 0 && <div><span>Devolvido</span><span className="ruim">−{reais(v.devolvido)}</span></div>}
          {v.custo !== undefined && !orc && !espera && <div><span className="fraco">Lucro bruto</span><span className="fraco">{reais(v.total - v.devolvido - v.custo)}</span></div>}
        </div></Cartao>}
        <Cartao titulo="Cliente e entrega">
          <div className="lista-def"><div><span>Cliente</span><span>{v.cliente ? <Link to={`/clientes/${v.cliente_id}`}>{v.cliente}</Link> : 'Consumidor'}</span></div>{v.cliente_doc && <div><span>CPF/CNPJ</span><span>{formataDoc(v.cliente_doc)}</span></div>}{v.retirado_por && <div><span>Retirado por</span><span>{v.retirado_por}</span></div>}{v.entrega_status && <div><span>Entrega em {dataBr(v.entrega_data)}</span><span>{v.entrega_endereco} <Selo s={v.entrega_status} /></span></div>}{v.obs && <div><span>Observação</span><span>{v.obs}</span></div>}{v.valido_ate && <div><span>Válido até</span><span>{dataBr(v.valido_ate)}</span></div>}
            {v.titulos.map((t: any) => <div key={t.id}><span>Parcela {t.parcela}, vence {dataBr(t.vencimento)}</span><span className="num">{reais(t.valor)} <Selo s={t.status} /></span></div>)}
            {v.receitas.map((r: any) => <div key={r.id}><span>{RECEITAS[r.tipo as 'agronomica']}</span><span>N. {r.numero}, {r.profissional} ({r.registro})</span></div>)}</div>
          {v.titulos.some((t: any) => t.forma) && <div style={{ marginTop: 12 }}><BoletosDaVenda venda={v.id} /></div>}
          {v.status === 'orcamento' && v.cliente_fone && <a className="bt" style={{ marginTop: 12 }} target="_blank" rel="noreferrer" href={linkWhats(v.cliente_fone, `Olá, ${v.cliente.split(' ')[0]}! Segue o orçamento ${v.id} da ${eu.config.empresa.nome}:\n\n${v.itens.map((i: any) => { const u = comoVendido(i); return `${qtd(u.quantidade)} ${u.unidade} ${u.nome}: ${reais(i.bruto)}`; }).join('\n')}\n${v.desconto ? `Desconto: ${reais(v.desconto)}\n` : ''}\nTotal: ${reais(v.total)}\nVálido até ${dataBr(v.valido_ate)}`)}><MessageCircle size={17} />Enviar no WhatsApp</a>}
        </Cartao>
        {!orc && !espera && !v.so_entrega && <Cartao titulo="Nota fiscal">
          <div className="pilha">
            {v.notas.filter((n: any) => n.status !== 'descartada').map((n: any) => <div key={n.id} className="pilha p"><div className="linha"><b>{n.modelo === '65' ? 'NFC-e' : 'NF-e'} {n.numero}</b>{n.finalidade === 'devolucao' && <span className="selo">Devolução</span>}<Selo s={n.status} />{n.ambiente !== 'producao' && <span className="selo alerta">Sem valor fiscal</span>}</div>{n.mensagem && <span className="mini fraco">{n.mensagem}</span>}{n.pendencia && <Faixa tipo="ruim">{n.pendencia === 'cancelada' ? 'A venda foi cancelada, mas esta nota continua valendo na SEFAZ. Acerte com o contador.' : 'A forma de recebimento mudou depois desta nota. Avise o contador.'}</Faixa>}<Tributos n={n} /><div className="linha">{n.url_danfe && <a className="bt p" href={n.url_danfe} target="_blank" rel="noreferrer">Abrir DANFE</a>}{n.status === 'autorizada' && n.finalidade === 'venda' && (pode('fiscal.gerir') || pode('vendas.cancelar')) && <button className="bt p" onClick={() => setCancelarNota(n)}><XCircle size={14} />Cancelar nota</button>}{['pendente', 'rejeitada', 'processando'].includes(n.status) && pode('fiscal.emitir') && <button className="bt p" disabled={emitir.isPending} onClick={() => emitir.mutate(['POST', `/notas/${n.id}/reenviar`])}>Tentar de novo</button>}</div></div>)}
            {!nota && v.status === 'concluida' && (pode('fiscal.emitir') ? <div className="linha"><button className="bt" disabled={emitir.isPending} onClick={() => emitir.mutate(['POST', '/notas', { venda_id: v.id, modelo: '65' }])}><FileText size={16} />Emitir NFC-e</button><button className="bt" disabled={emitir.isPending} onClick={() => emitir.mutate(['POST', '/notas', { venda_id: v.id, modelo: '55' }])}><FileText size={16} />Emitir NF-e</button></div> : <span className="fraco">Sem nota emitida.</span>)}
          </div>
        </Cartao>}
        {v.devolucoes.length > 0 && <Cartao titulo="Devoluções"><div className="lista-def">{v.devolucoes.map((d: any) => <div key={d.id}><span>{dataHoraBr(d.quando)}: {JSON.parse(d.itens).map((i: any) => { const u = comoVendido(i); return `${qtd(u.quantidade)} ${u.unidade} ${u.nome}`; }).join(', ')}<div className="mini fraco">{d.motivo}</div></span><span className="num">{reais(d.total)}</span></div>)}</div></Cartao>}
      </div>
      {tela === 'cancelar' && !orc && <CancelarVenda v={v} nota={nota} espera={espera} aoFechar={() => setTela(null)} />}
      {tela === 'pagamento' && <TrocarPagamento venda={v.id} aoFechar={() => setTela(null)} />}
      {cancelarNota && <PedirMotivo titulo={`Cancelar a nota ${cancelarNota.numero}?`} minimo={15} gravando={cn.isPending} botao="Cancelar nota" aoFechar={() => setCancelarNota(null)} texto="Cancela só a nota; a venda continua valendo, e você pode emitir outra. Em geral, o prazo é de 30 minutos para NFC-e e 24 horas para NF-e." aoConfirmar={(justificativa) => cn.mutate(['POST', `/notas/${cancelarNota.id}/cancelar`, { justificativa }])} />}
      {tela === 'cancelar' && orc && <PedirMotivo titulo={`Cancelar ${orc ? 'orçamento' : 'venda'} ${v.id}?`} minimo={nota?.status === 'autorizada' ? 15 : 5} gravando={cancelar.isPending} botao="Cancelar venda" aoFechar={() => setTela(null)} texto={espera || orc ? 'Nada saiu do estoque nem entrou no caixa, então não há o que desfazer.' : <>A mercadoria volta ao estoque, as contas são canceladas e o dinheiro sai do caixa. O cancelamento aparece no relatório do dia.{nota?.status === 'autorizada' && ' A nota fiscal também será cancelada na SEFAZ, por isso o motivo precisa ter ao menos 15 letras.'}</>} aoConfirmar={(motivo) => cancelar.mutate(['POST', `/vendas/${v.id}/cancelar`, { motivo }])} />}
      {tela === 'recusar' && <Recusar v={v} aoFechar={() => setTela(null)} />}
      {tela === 'vendedor' && <TrocarVendedor v={v} aoFechar={() => setTela(null)} />}
      {tela === 'boleto' && <GerarBoletos filtro={`venda=${v.id}`} aoFechar={() => setTela(null)} />}
      {tela === 'devolver' && <Devolver v={v} temNota={nota?.status === 'autorizada'} aoFechar={() => setTela(null)} />}
    </Pagina>
  );
}

/** IBS e CBS da reforma, como saíram na nota. */
function Tributos({ n }: { n: any }) {
  const t = n.tributos && JSON.parse(n.tributos);
  return t && (t.cbs > 0 || t.ibs > 0) ? <span className="mini fraco num">{t.simples ? 'Dentro do Simples: ' : 'Dentro do valor pago: '}CBS {reais(Math.round(t.cbs * 100))}, IBS {reais(Math.round(t.ibs * 100))}</span> : null;
}
function Recusar({ v, aoFechar }: { v: any; aoFechar: () => void }) {
  const g = useGravar('Edição liberada. A venda voltou para quem vendeu.', aoFechar);
  return <PedirMotivo titulo={`Liberar a edição da venda ${v.id}?`} botao="Liberar edição" gravando={g.isPending} aoFechar={aoFechar} texto={`A venda sai da sua fila. ${v.vendedor} ajusta e manda de novo.`} aoConfirmar={(motivo) => g.mutate(['POST', `/vendas/${v.id}/recusar`, { motivo }])} />;
}
/** Depois de enviada, a venda é do caixa: quem vendeu só mexe se ele liberar. */
function PedirEdicao({ v, p = '' }: { v: any; p?: string }) {
  const g = useGravar('Pedido enviado. Você recebe um aviso quando o caixa liberar.');
  return <button className={`bt ${p}`} disabled={g.isPending || !!v.pediu_edicao} onClick={() => g.mutate(['POST', `/vendas/${v.id}/pedir-edicao`])}>{v.pediu_edicao ? 'Esperando o caixa liberar' : 'Pedir para editar'}</button>;
}
/** Um produto por linha: quantidade, nome e valor. */
const ListaItens = ({ itens }: { itens: any[] }) => <ul className="itens-venda">{itens.map((i) => { const x = comoVendido(i); return <li key={i.id}><b className="num">{qtd(x.quantidade)} {x.unidade}</b><span>{x.nome}</span><span className="num">{reais(i.total)}</span></li>; })}</ul>;
function TrocarVendedor({ v, aoFechar }: { v: any; aoFechar: () => void }) {
  const q = useDados<any[]>('/vendedores');
  const [quem, setQuem] = useState('');
  const g = useGravar('Vendedor trocado.', aoFechar);
  return <JanelaForm titulo={`Quem vendeu a venda ${v.id}?`} botao="Trocar vendedor" gravando={g.isPending} aoFechar={aoFechar} aoGravar={() => (quem ? g.mutate(['POST', `/vendas/${v.id}/vendedor`, { vendedor_id: Number(quem) }]) : avisarErro('Escolha quem vendeu.'))}><Campo rotulo="Vendedor" dica="A comissão e a meta desta venda passam para essa pessoa. A troca fica registrada."><Lista vazio={`Hoje está com ${v.vendedor}`} valor={quem} aoMudar={setQuem} opcoes={(q.data ?? []).filter((x) => x.id !== v.vendedor_id).map((x) => [x.id, x.nome])} /></Campo></JanelaForm>;
}

/** O caixa vê o que chegou para aceitar; quem vende acompanha o que mandou. */
export function Aceites() {
  const q = useDados<any[]>('/aceites', { cada: 5000 });
  const cx = useDados<any>('/caixa');
  const [rec, setRec] = useState<any>(null);
  const [nao, setNao] = useState<any>(null);
  const [abrir, setAbrir] = useState(false);
  const pode = usePode();
  const gn = useGravar('Venda cancelada. Não entrou no caixa nem saiu do estoque.', () => setNao(null));
  const deOutroDia = (v: any) => v.enviada_em.slice(0, 10) < hojeIso();
  const espera = (q: string) => { const m = Math.max(0, Math.floor((Date.now() - new Date(q.replace(' ', 'T')).getTime()) / 60_000)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };
  const esquecidas = q.data?.filter(deOutroDia).length ?? 0;
  return (
    <Pagina titulo="Vendas para aceitar" sub="Na ordem em que foram enviadas: a mais antiga primeiro. A venda só entra no sistema depois que você aceitar." acoes={<Link className="bt pri" to="/vender"><ShoppingCart size={17} />Nova venda</Link>}>
      {cx.data && !cx.data.aberto && <Faixa tipo="alerta">O caixa está fechado. Dá para liberar a edição, mas para receber é preciso abrir. {pode('caixa.operar') && <button className="bt p" onClick={() => setAbrir(true)}>Abrir caixa</button>}</Faixa>}
      {abrir && <AbrirCaixa aoFechar={() => setAbrir(false)} aoAbrir={() => { void cx.refetch(); setAbrir(false); }} />}
      {!!esquecidas && <Faixa tipo="ruim">{esquecidas === 1 ? '1 venda ficou' : `${esquecidas} vendas ficaram`} sem aceite de outro dia. A mercadoria continua fora do estoque. Receba, libere a edição ou use “Não receber” em cada uma.</Faixa>}
      <Estado q={q}>{q.data?.length ? <section className="cartao"><Tabela><table><thead><tr><th>Ordem</th><th>Enviada às</th><th>Venda</th><th>Produtos</th><th>Pagamento</th><th className="dir">Total</th><th /></tr></thead><tbody>
        {q.data.map((v, i) => <tr key={v.id}>
          <td className="num forte">{i + 1}º</td>
          <td className="num"><b>{v.enviada_em.slice(11, 16)}</b><div className="mini fraco">{deOutroDia(v) ? <span className="selo ruim">Esquecida desde {dataBr(v.enviada_em)}</span> : `há ${espera(v.enviada_em)}`}</div></td>
          <td><b>{v.id}, {v.cliente ?? 'Consumidor'}</b><div className="mini fraco">Vendedor: {v.vendedor}</div>{v.pediu_edicao && <span className="selo alerta">Pediu para editar</span>}</td>
          <td className="com-itens"><ListaItens itens={v.itens} /></td>
          <td>{v.formas.length ? v.formas.map((f: string, k: number) => <span key={k} className={`selo ${ehPrazo(f) ? 'alerta' : 'info'}`} style={{ marginRight: 4 }}>{nomeForma(f)}</span>) : <span className="selo">A combinar</span>}{v.desconto > 0 && <div className="mini fraco num">Desconto {reais(v.desconto)}</div>}</td>
          <td className="dir num forte" style={{ fontSize: 18 }}>{reais(v.total)}</td>
          <td><div className="linha" style={{ justifyContent: 'flex-end' }}><Link className="bt p pri" to={`/vender?pedido=${v.id}`}>Receber</Link><button className="bt p" onClick={() => setNao(v)}>Não receber</button><button className="bt p" onClick={() => setRec(v)}>Liberar edição</button>{v.fala && <button className="bt p" aria-label={`Perguntar a ${v.vendedor}`} title={`Perguntar a ${v.vendedor}`} onClick={() => abrirChat({ vendedor_id: v.vendedor_id, venda_id: v.id })}><MessageCircle size={15} /></button>}</div></td>
        </tr>)}</tbody></table></Tabela></section> : <section className="cartao"><Vazio>Nenhuma venda esperando.</Vazio></section>}</Estado>
      {nao && <PedirMotivo titulo={`Não receber a venda ${nao.id}?`} botao="Cancelar a venda" gravando={gn.isPending} aoFechar={() => setNao(null)} texto="A venda é cancelada e a mercadoria fica livre. Se for só para corrigir, use “Liberar edição”." aoConfirmar={(motivo) => gn.mutate(['POST', `/vendas/${nao.id}/cancelar`, { motivo }])} />}
      {rec && <Recusar v={rec} aoFechar={() => setRec(null)} />}
    </Pagina>
  );
}

/** Para quem envia: só aparece quando há venda esperando ou devolvida para corrigir. */
function NoCaixa() {
  const l = useDados<any[]>('/aceites?meus=1', { cada: 5000 }).data ?? [];
  if (!l.length) return null;
  return <Cartao titulo="Vendas que você enviou" dentro={false}><Tabela><table><thead><tr><th>Situação</th><th>Venda</th><th>Produtos</th><th className="dir">Total</th><th /></tr></thead><tbody>{l.map((v) => <tr key={v.id}>
    <td><Selo s={v.status} /><div className="mini fraco num">{v.enviada_em.slice(0, 10) < hojeIso() ? `Desde ${dataBr(v.enviada_em)}` : `Às ${v.enviada_em.slice(11, 16)}`}</div>{v.status === 'recusada' && <div className="mini">{v.recusou}: {v.cancelamento}</div>}</td>
    <td><b>{v.id}, {v.cliente ?? 'Consumidor'}</b></td><td className="com-itens"><ListaItens itens={v.itens} /></td><td className="dir num forte">{reais(v.total)}</td>
    <td><div className="linha" style={{ justifyContent: 'flex-end' }}>{v.status === 'recusada' ? <Link className="bt p pri" to={`/vender?pedido=${v.id}`}>Editar produtos</Link> : <PedirEdicao v={v} p="p" />}<button className="bt p" onClick={() => abrirChat({ vendedor_id: null, venda_id: v.id })}><MessageCircle size={15} />Perguntar</button><Link className="bt p leve" to={`/vendas/${v.id}`}>Ver ou desistir</Link></div></td>
  </tr>)}</tbody></table></Tabela></Cartao>;
}

function Devolver({ v, temNota, aoFechar }: { v: any; temNota: boolean; aoFechar: () => void }) {
  const pode = usePode();
  const fiado = v.titulos.some((t: any) => t.status === 'aberto');
  const [q, setQ] = useState<Record<number, number>>({});
  const [volta, setVolta] = useState(true);
  const [destino, setDestino] = useState<'dinheiro' | 'credito' | 'abater'>(fiado ? 'abater' : v.cliente_id ? 'credito' : 'dinheiro');
  const [motivo, setMotivo] = useState('');
  const [nota, setNota] = useState(temNota && pode('fiscal.gerir') && !!v.cliente_doc);
  const total = v.itens.reduce((s: number, i: any) => s + Math.round((i.total * (i.devolvido + (q[i.id] ?? 0))) / i.quantidade) - Math.round((i.total * i.devolvido) / i.quantidade), 0);
  const g = useGravar<any>(null, (r) => { avisar(r.credito > 0 ? `Devolução feita. O cliente ficou com ${reais(r.credito)} de crédito.` : 'Devolução registrada.'); if (r.aviso) avisarErro(`Nota de devolução não emitida. ${r.aviso}`); aoFechar(); });
  return (
    <JanelaForm titulo="Troca ou devolução" tam="g" aoFechar={aoFechar} gravando={g.isPending} botao={`Devolver ${reais(total)}`} aoGravar={() => g.mutate(['POST', `/vendas/${v.id}/devolver`, { itens: v.itens.filter((i: any) => q[i.id]).map((i: any) => ({ item_id: i.id, quantidade: q[i.id], volta_estoque: volta })), destino, motivo, emitir_nota: nota }])}>
      <div className="pilha">
        <table><thead><tr><th>Produto</th><th className="dir">Pode devolver</th><th style={{ width: 130 }}>Devolver</th></tr></thead><tbody>{v.itens.filter((i: any) => i.devolvido < i.quantidade).map((i: any) => { const f = i.emb_fator ?? 1000; const un = i.emb_unidade ?? i.unidade; return <tr key={i.id}><td>{comoVendido(i).nome}</td><td className="dir num">{qtd(Math.round(((i.quantidade - i.devolvido) * 1000) / f))} {un}</td><td><Numero casas={3} valor={q[i.id] === undefined ? null : Math.round((q[i.id]! * 1000) / f)} placeholder="0" aria-label={`Devolver ${i.nome}`} aoMudar={(x) => setQ({ ...q, [i.id]: Math.min(Math.round(((x ?? 0) * f) / 1000), i.quantidade - i.devolvido) })} />{i.emb_fator && !!q[i.id] && <span className="mini fraco num">{qtd(q[i.id])} {i.unidade}</span>}</td></tr>; })}</tbody></table>
        <Campo rotulo="O que fazer com o valor"><Lista valor={destino} aoMudar={(x) => setDestino(x as 'credito')} opcoes={[...(fiado ? [['abater', 'Abater da conta desta venda'] as const] : [['dinheiro', 'Devolver em dinheiro do caixa'] as const]), ...(v.cliente_id ? [['credito', 'Deixar de crédito para a troca'] as const] : [])]} /></Campo>
        <Campo rotulo="Motivo"><Texto valor={motivo} aoMudar={setMotivo} required minLength={3} /></Campo>
        <Marcar valor={volta} aoMudar={setVolta} dica="Desmarque se o produto estiver estragado ou aberto: ele entra como perda.">A mercadoria volta para a prateleira</Marcar>
        {temNota && pode('fiscal.gerir') && <Marcar valor={nota} disabled={!v.cliente_doc} aoMudar={setNota} dica={v.cliente_doc ? 'NF-e de entrada, referenciando a nota original.' : 'Precisa de cliente com CPF/CNPJ e endereço completo.'}>Emitir nota de devolução</Marcar>}
      </div>
    </JanelaForm>
  );
}

export function Orcamentos() {
  const [todos, setTodos] = useState<'0' | '1'>('0');
  const q = useDados<any[]>(`/orcamentos?todos=${todos}`, { cada: 20_000 });
  const h = hojeIso();
  return (
    <Pagina titulo="Orçamentos" sub="Proposta para o cliente decidir. Vira venda quando ele fechar." acoes={<Link className="bt pri" to="/vender">Novo orçamento</Link>}>
      <div><Segmento valor={todos} aoMudar={setTodos} opcoes={[['0', 'Em aberto'], ['1', 'Todos']]} /></div>
      <Estado q={q}><section className="cartao rolagem">{q.data?.length ? <table><thead><tr><th>N.</th><th>Feito em</th><th>Cliente</th><th>Vendedor</th><th>Validade</th><th className="dir">Total</th><th /></tr></thead><tbody>{q.data.map((v) => <tr key={v.id}><td><Link to={`/vendas/${v.id}`}>{v.id}</Link></td><td className="num">{dataHoraBr(v.criado_em)}</td><td>{v.cliente ?? 'Consumidor'}</td><td>{v.vendedor}</td><td>{v.status === 'convertido' ? <Selo s="convertido" /> : v.valido_ate < h ? <span className="selo alerta">Venceu {dataBr(v.valido_ate)}</span> : dataBr(v.valido_ate)}</td><td className="dir num forte">{reais(v.total)}</td><td className="dir">{v.status === 'orcamento' && <Link className="bt p" to={`/vender?orcamento=${v.id}`}>Abrir no caixa</Link>}</td></tr>)}</tbody></table> : <Vazio>Nenhum orçamento em aberto.</Vazio>}</section></Estado>
    </Pagina>
  );
}

export function Entregas() {
  const [feitas, setFeitas] = useState<'0' | '1'>('0');
  const q = useDados<any[]>(`/entregas?feitas=${feitas}`);
  const pode = usePode();
  const g = useGravar('Entrega atualizada.');
  const [sai, setSai] = useState<any>(null);
  const [quem, setQuem] = useState('');
  return (
    <Pagina titulo="Entregas">
      <div><Segmento valor={feitas} aoMudar={setFeitas} opcoes={[['0', 'Para entregar'], ['1', 'Entregues']]} /></div>
      <Estado q={q}>{q.data?.length ? <div className="grade dois">{q.data.map((v) => <section key={v.id} className="cartao dentro pilha p">
        <div className="linha entre"><b>{v.cliente ?? 'Cliente não identificado'}</b><Selo s={v.entrega_status} /></div>
        <div>{v.entrega_endereco}{v.propriedade && v.propriedade !== v.entrega_endereco && `, ${v.propriedade}`}</div><div className="fraco mini pre">{v.itens}</div>{v.obs && <Faixa>{v.obs}</Faixa>}
        <div className="fraco mini">{v.entregue_em ? `Entregue em ${dataHoraBr(v.entregue_em)}` : `Marcada para ${dataBr(v.entrega_data)}`}{v.entregador && `, com ${v.entregador}`}</div>
        <div className="linha">{pode('vendas.criar') ? <Link className="bt p" to={`/vendas/${v.id}`}>Venda {v.id}</Link> : <span className="fraco mini">Venda {v.id}</span>}<button className="bt p" onClick={() => imprimir(`entrega/${v.id}`)}><Printer size={15} />Romaneio</button>{v.telefone && <a className="bt p" target="_blank" rel="noreferrer" href={linkWhats(v.telefone, 'Olá! Sua entrega está a caminho.')}><MessageCircle size={15} />Avisar</a>}
          {pode('entregas.gerir') && v.entrega_status === 'pendente' && <button className="bt p" onClick={() => { setSai(v); setQuem(v.entregador ?? ''); }}>Saiu para entrega</button>}{pode('entregas.gerir') && v.entrega_status !== 'entregue' && <button className="bt p pri" onClick={() => g.mutate(['PUT', `/entregas/${v.id}`, { status: 'entregue' }])}>Entregue</button>}</div>
      </section>)}</div> : <section className="cartao"><Vazio>Nenhuma entrega aqui. Para criar uma, marque “Entregar esta venda” na tela de venda.</Vazio></section>}</Estado>
      {sai && <JanelaForm titulo="Quem vai levar?" botao="Saiu para entrega" aoFechar={() => setSai(null)} gravando={g.isPending} aoGravar={() => g.mutate(['PUT', `/entregas/${sai.id}`, { status: 'em_rota', entregador: quem }], { onSuccess: () => setSai(null) })}><Campo rotulo="Entregador"><Texto valor={quem} aoMudar={setQuem} /></Campo></JanelaForm>}
    </Pagina>
  );
}
