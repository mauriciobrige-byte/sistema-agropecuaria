import { Check, ClipboardCheck, FileText, Flag, MessageCircle, Printer, X } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { formataFone, linkWhats } from '../../../shared/documentos.ts';
import { custoTotal, dataBr, dataHoraBr, qtd, reais, totalItem } from '../../../shared/numeros.ts';
import { Abas, avisar, avisarErro, Campo, Cartao, Escolher, Estado, Faixa, hojeIso, Janela, JanelaForm, Lista, Marcar, Numero, Pagina, Periodo, periodoPadrao, Segmento, Selo, Tabela, Texto, useDados, useGravar, Vazio } from '../componentes/base.tsx';
import { baixarArquivo, consulta, imprimir, paraCsv } from '../lib/api.ts';
import { usePode, useSessao } from '../lib/sessao.tsx';
import { QtdEstoque } from '../componentes/embalagens.tsx';
import { Conferencia } from './Conferencia.tsx';
import { NOME_MOV } from './Movimentacao.tsx';

type Aba = 'conferencia' | 'baixo' | 'pedidos' | 'validade' | 'comprar' | 'movimento' | 'inventario';
export function Estoque() {
  const pode = usePode();
  const [ps, setPs] = useSearchParams();
  const abas = ([['baixo', 'Estoque baixo', 'produtos.ver'], ['pedidos', 'Produtos a pedir', 'produtos.ver'], ['comprar', 'Sugestão de compra', 'compras.gerir'], ['validade', 'Validade', 'produtos.ver'], ['conferencia', 'Conferência', pode('estoque.inventario') ? 'estoque.inventario' : 'estoque.divergencias'], ['inventario', 'Inventário', 'estoque.inventario'], ['movimento', 'Movimentação', 'produtos.ver']] as const).filter((a) => pode(a[2]));
  const aba = (abas.some((a) => a[0] === ps.get('aba')) ? ps.get('aba') : abas[0]![0]) as Aba;
  const [ajuste, setAjuste] = useState(false);
  return (
    <Pagina titulo="Estoque" acoes={pode('estoque.ajustar') && <button className="bt" onClick={() => setAjuste(true)}>Ajustar estoque</button>}>
      <Abas valor={aba} aoMudar={(a) => setPs({ aba: a })} opcoes={abas.map((a) => [a[0], a[1]] as const)} />
      {aba === 'baixo' ? <Baixo /> : aba === 'pedidos' ? <Pedidos /> : aba === 'comprar' ? <Comprar /> : aba === 'validade' ? <Validade /> : aba === 'conferencia' ? <Conferencia /> : aba === 'inventario' ? <Inventarios /> : <Movimento />}
      {ajuste && <AjusteEstoque aoFechar={() => setAjuste(false)} />}
    </Pagina>
  );
}

const NIVEL: Record<string, [string, string]> = { acabou: ['Acabou', 'ruim'], baixo: ['Abaixo do mínimo', 'alerta'], acabando: ['Vai acabar', 'info'] };
const podeSinalizar = (pode: ReturnType<typeof usePode>) => pode('estoque.ajustar') || pode('compras.gerir');
/** A caixinha na frente do item: marcado, já foi pedido ao fornecedor. */
function JaPedido({ nome, produto, quantidade, on, pode }: { nome: string; produto: number; quantidade: number; on: boolean; pode: boolean }) {
  const g = useGravar();
  return <input type="checkbox" className="caixinha" aria-label={`Já pedi ${nome}`} title={on ? 'Já pedido. Desmarque se não pediu.' : 'Marque quando já tiver pedido'} disabled={!pode || g.isPending} checked={on} onChange={() => (!on && !quantidade ? avisarErro('Informe a quantidade pedida.') : g.mutate(['POST', '/pedidos-estoque/marcar', { produto_id: produto, quantidade, pedido: !on }]))} />;
}
/** Quem cuida do estoque confere a prateleira e sinaliza o que precisa pedir. */
function Baixo() {
  const pode = usePode();
  const sinaliza = podeSinalizar(pode);
  const [f, setF] = useState<'' | 'acabou' | 'baixo' | 'acabando'>('');
  const [ed, setEd] = useState<Record<number, number>>({});
  const q = useDados<any[]>('/estoque/baixo');
  const g = useGravar('Sinalizado em Produtos a pedir.');
  const todos = q.data ?? [];
  const l = todos.filter((x) => !f || x.nivel === f);
  const n = (x: any) => ed[x.id] ?? x.pedido?.quantidade ?? x.sugerido;
  const falta = l.filter((x) => !x.pedido && n(x) > 0);
  const conta = (k: string) => todos.filter((x) => x.nivel === k).length;
  const sinalizar = (xs: any[]) => g.mutate(['POST', '/pedidos-estoque', { itens: xs.map((x) => ({ produto_id: x.id, quantidade: n(x) })) }]);
  return (
    <>
      <div className="linha entre"><Segmento valor={f} aoMudar={setF} opcoes={[['', `Todos (${todos.length})`], ['acabou', `Acabou (${conta('acabou')})`], ['baixo', `Abaixo do mínimo (${conta('baixo')})`], ['acabando', `Vai acabar (${conta('acabando')})`]]} />{sinaliza && falta.length > 1 && <button className="bt pri" disabled={g.isPending} onClick={() => sinalizar(falta)}><Flag size={16} />Sinalizar {falta.length} para pedir</button>}</div>
      <Estado q={q}><section className="cartao rolagem">{l.length ? <Tabela><table><thead><tr><th>Já pedi</th><th>Produto</th><th>Situação</th><th className="dir">Tem</th><th className="dir">Mínimo</th><th>Acaba em</th><th style={{ width: 120 }}>Pedir</th><th /></tr></thead><tbody>{l.map((x) => <tr key={x.id} className={x.pedido?.status === 'pedido' ? 'ja-pedido' : ''}><td><JaPedido nome={x.nome} produto={x.id} quantidade={n(x)} on={x.pedido?.status === 'pedido'} pode={pode('compras.gerir')} /></td><td><Link to={`/produtos/${x.id}`}>{x.nome}</Link><div className="mini fraco">{x.fornecedor}</div></td><td><span className={`selo ${NIVEL[x.nivel]![1]}`}>{NIVEL[x.nivel]![0]}</span></td><td className={`dir num forte ${x.estoque <= 0 ? 'ruim' : ''}`}>{qtd(x.estoque)} {x.unidade}</td><td className="dir num">{x.estoque_min ? qtd(x.estoque_min) : ''}</td><td>{x.estoque <= 0 ? '' : x.acaba_em === null ? <span className="fraco">Sem saída recente</span> : `${x.acaba_em} ${x.acaba_em === 1 ? 'dia' : 'dias'}`}</td>
        <td>{sinaliza && x.pedido?.status !== 'pedido' ? <Numero casas={3} aria-label={`Pedir ${x.nome}`} valor={n(x)} aoMudar={(v) => setEd({ ...ed, [x.id]: v ?? 0 })} /> : <span className="num">{x.pedido ? qtd(x.pedido.quantidade) : ''}</span>}</td>
        <td className="dir">{x.pedido && (x.pedido.status === 'pedido' || n(x) === x.pedido.quantidade) ? <Selo s={x.pedido.status} /> : sinaliza && <button className="bt p" disabled={g.isPending || n(x) <= 0} onClick={() => sinalizar([x])}><Flag size={14} />{x.pedido ? 'Atualizar' : 'Sinalizar'}</button>}</td></tr>)}</tbody></table></Tabela> : <Vazio>Nenhum produto com estoque baixo.</Vazio>}</section></Estado>
      <p className="fraco mini">“Vai acabar” considera o que saiu nos últimos 60 dias e o prazo de entrega do fornecedor. O estoque mínimo é definido no cadastro de cada produto.</p>
    </>
  );
}

/** A lista que o estoque monta e quem compra manda para o fornecedor. Ao lançar a nota de entrada, o item sai sozinho. */
function Pedidos() {
  const { eu } = useSessao();
  const pode = usePode();
  const [fechados, setFechados] = useState<'0' | '1'>('0');
  const q = useDados<any[]>(`/pedidos-estoque?fechados=${fechados}`);
  const [novo, setNovo] = useState<any>(null);
  const g = useGravar('Lista atualizada.', () => setNovo(null));
  const grupos = Object.entries(Object.groupBy(q.data ?? [], (x: any) => String(x.fornecedor ?? 'Sem fornecedor definido')));
  const mudar = (itens: any[], status: string) => g.mutate(['PUT', '/pedidos-estoque', { ids: itens.map((x) => x.id), status }]);
  return (
    <>
      <div className="linha entre"><Segmento valor={fechados} aoMudar={setFechados} opcoes={[['0', 'Para pedir'], ['1', 'Já chegaram ou saíram']]} />{podeSinalizar(pode) && <button className="bt pri" onClick={() => setNovo({ p: null, quantidade: null, urgente: false, obs: '' })}><Flag size={16} />Sinalizar produto</button>}</div>
      <Estado q={q}>{!q.data?.length ? <section className="cartao"><Vazio acao={fechados === '0' && <Link className="bt" to="/estoque?aba=baixo">Ver estoque baixo</Link>}>{fechados === '0' ? 'Nada sinalizado para pedir.' : 'Nenhum item ainda.'}</Vazio></section> : fechados === '1'
        ? <section className="cartao rolagem"><table><thead><tr><th>Produto</th><th className="dir">Quantidade</th><th>Sinalizado por</th><th>Situação</th><th>Quando</th></tr></thead><tbody>{q.data.map((x) => <tr key={x.id}><td><Link to={`/produtos/${x.produto_id}`}>{x.nome}</Link></td><td className="dir num">{qtd(x.quantidade)} {x.unidade}</td><td>{x.usuario}</td><td><Selo s={x.status} texto={x.status === 'cancelado' ? 'Tirado da lista' : undefined} /></td><td className="num">{dataHoraBr(x.fechado_em)}</td></tr>)}</tbody></table></section>
        : grupos.map(([f, l]) => {
          const pedir = l!.filter((x) => x.status === 'sinalizado');
          const texto = `Olá! Pedido da ${eu.config.empresa.nome}:\n\n${pedir.map((x) => `${qtd(x.quantidade)} ${x.unidade} ${x.nome}`).join('\n')}`;
          return <Cartao key={f} titulo={<>{f} <span className="fraco mini">{l!.length - pedir.length} de {l!.length} já pedidos</span></>} dentro={false} acoes={pode('compras.gerir') && pedir.length > 0 && <>{l![0].telefone && <a className="bt p" target="_blank" rel="noreferrer" href={linkWhats(l![0].telefone, texto)}><MessageCircle size={15} />Enviar pedido</a>}<button className="bt p pri" disabled={g.isPending} onClick={() => mudar(pedir, 'pedido')}><Check size={15} />Marcar todos como pedidos</button></>}>
            <Tabela><table><thead><tr><th>Já pedi</th><th>Produto</th><th className="dir">Tem</th><th className="dir">Pedir</th><th>Sinalizado por</th><th>Situação</th><th /></tr></thead><tbody>{l!.map((x) => <tr key={x.id} className={x.status === 'pedido' ? 'ja-pedido' : ''}><td><JaPedido nome={x.nome} produto={x.produto_id} quantidade={x.quantidade} on={x.status === 'pedido'} pode={pode('compras.gerir')} /></td><td><Link to={`/produtos/${x.produto_id}`}>{x.nome}</Link> {!!x.urgente && <span className="selo ruim">Urgente</span>}{x.obs && <div className="mini fraco">{x.obs}</div>}</td><td className="dir num">{qtd(x.estoque)} {x.unidade}</td><td className="dir num forte">{qtd(x.quantidade)} {x.unidade}</td><td>{x.usuario}<div className="mini fraco num">{dataHoraBr(x.criado_em)}</div></td><td><Selo s={x.status} />{x.pedido_em && <div className="mini fraco">{dataBr(x.pedido_em.slice(0, 10))}, {x.comprador}</div>}</td><td><div className="linha fixa" style={{ justifyContent: 'flex-end' }}>{podeSinalizar(pode) && x.status === 'sinalizado' && <button className="bt p leve" onClick={() => setNovo({ p: { id: x.produto_id, nome: x.nome, unidade: x.unidade }, quantidade: x.quantidade, urgente: !!x.urgente, obs: x.obs ?? '' })}>Alterar</button>}{podeSinalizar(pode) && <button className="bt p leve" aria-label={`Tirar ${x.nome} da lista`} title="Tirar da lista" onClick={() => mudar([x], 'cancelado')}><X size={15} /></button>}</div></td></tr>)}</tbody></table></Tabela></Cartao>;
        })}</Estado>
      {novo && <JanelaForm titulo="Sinalizar produto para pedir" botao="Sinalizar" gravando={g.isPending} aoFechar={() => setNovo(null)} aoGravar={() => (!novo.p || !novo.quantidade ? avisarErro('Escolha o produto e a quantidade.') : g.mutate(['POST', '/pedidos-estoque', { itens: [{ produto_id: novo.p.id, quantidade: novo.quantidade, urgente: novo.urgente, obs: novo.obs }] }]))}><div className="form"><Campo rotulo="Produto"><Escolher url="/produtos" placeholder="Buscar produto" valor={novo.p?.nome} aoEscolher={(p) => setNovo({ ...novo, p })} /></Campo><Campo rotulo={`Quantidade ${novo.p ? `(${novo.p.unidade})` : ''}`} classe="c6"><Numero casas={3} valor={novo.quantidade} aoMudar={(quantidade) => setNovo({ ...novo, quantidade })} required /></Campo><div className="c6" style={{ alignSelf: 'end', paddingBottom: 9 }}><Marcar valor={novo.urgente} aoMudar={(urgente) => setNovo({ ...novo, urgente })}>Urgente</Marcar></div><Campo rotulo="Recado para quem compra"><Texto valor={novo.obs} aoMudar={(obs) => setNovo({ ...novo, obs })} placeholder="Cliente esperando, trazer da marca X" /></Campo></div></JanelaForm>}
    </>
  );
}

function Comprar() {
  const { eu } = useSessao();
  const [cob, setCob] = useState('15');
  const q = useDados<any[]>(`/estoque/sugestao?cobertura=${cob}`);
  const [ed, setEd] = useState<Record<number, number>>({});
  const grupos = Object.entries(Object.groupBy(q.data ?? [], (x: any) => String(x.fornecedor ?? 'Sem fornecedor definido')));
  const n = (x: any) => ed[x.id] ?? x.sugerido;
  const g = useGravar('Colocado em Produtos a pedir.');
  return (
    <>
      <div className="linha entre"><p className="fraco" style={{ maxWidth: '62ch' }}>Calculado pelo que saiu nos últimos 60 dias, pelo prazo de cada fornecedor e pelo estoque mínimo. Mude as quantidades se quiser.</p><label className="linha">Comprar para <span style={{ width: 130 }}><Lista valor={cob} aoMudar={setCob} opcoes={[['7', '7 dias'], ['15', '15 dias'], ['30', '30 dias'], ['60', '60 dias']]} /></span></label></div>
      <Estado q={q}>{grupos.length ? grupos.map(([f, l]) => {
        const itens = l!;
        const texto = `Olá! Pedido da ${eu.config.empresa.nome}:\n\n${itens.filter((x) => n(x) > 0).map((x) => `${qtd(n(x))} ${x.unidade} ${x.nome}`).join('\n')}`;
        return <Cartao key={f} titulo={f} dentro={false} acoes={<><button className="bt p" disabled={g.isPending} onClick={() => g.mutate(['POST', '/pedidos-estoque', { itens: itens.filter((x) => n(x) > 0).map((x) => ({ produto_id: x.id, quantidade: n(x) })) }])}><Flag size={15} />Pôr na lista de pedidos</button><button className="bt p" onClick={() => baixarArquivo(`pedido-${f}.csv`, paraCsv([['Código', 'Produto', 'Quantidade', 'Unidade'], ...itens.map((x) => [x.codigo, x.nome, qtd(n(x)), x.unidade])]))}>Baixar planilha</button><a className="bt p pri" target="_blank" rel="noreferrer" href={linkWhats(itens[0].telefone, texto)}><MessageCircle size={15} />Enviar pedido</a></>}>
          <div className="rolagem"><table><thead><tr><th>Produto</th><th className="dir">Tem</th><th className="dir">Sai por dia</th><th>Acaba em</th><th style={{ width: 130 }}>Comprar</th><th className="dir">Estimativa</th></tr></thead><tbody>{itens.map((x) => <tr key={x.id}><td><Link to={`/produtos/${x.id}`}>{x.nome}</Link></td><td className="dir num">{qtd(x.estoque)} {x.unidade}</td><td className="dir num">{qtd(Math.round(x.media_dia / 100) * 100)}</td><td>{x.estoque <= 0 ? <span className="selo ruim">Acabou</span> : x.acaba_em === null ? <span className="fraco">Sem saída recente</span> : <span className={`selo ${x.acaba_em <= x.prazo ? 'ruim' : 'alerta'}`}>{x.acaba_em} dias</span>}</td><td><Numero casas={3} aria-label={`Comprar ${x.nome}`} valor={n(x)} aoMudar={(v) => setEd({ ...ed, [x.id]: v ?? 0 })} /></td><td className="dir num">{reais(custoTotal(x.ultimo_custo4, n(x)))}</td></tr>)}</tbody><tfoot><tr><td colSpan={5}>Total estimado</td><td className="dir num">{reais(itens.reduce((s, x) => s + custoTotal(x.ultimo_custo4, n(x)), 0))}</td></tr></tfoot></table></div></Cartao>;
      }) : <section className="cartao"><Vazio>Nada para comprar agora.</Vazio></section>}</Estado>
    </>
  );
}

function Validade() {
  const pode = usePode();
  const [dias, setDias] = useState<'60' | '30' | '90' | '180'>('60');
  const q = useDados<any[]>(`/estoque/validade?dias=${dias}`);
  const [descartar, setDescartar] = useState<any>(null);
  const [rastro, setRastro] = useState<any>(null);
  const r = useDados<any[]>(rastro ? `/lotes/${rastro.id}/rastreio` : null, { manter: false });
  const h = hojeIso();
  return (
    <>
      <div className="linha"><Segmento valor={dias} aoMudar={setDias} opcoes={[['30', '30 dias'], ['60', '60 dias'], ['90', '90 dias'], ['180', '6 meses']]} />{pode('produtos.editar') && <Link className="bt" to="/promocoes">Criar promoção para girar</Link>}</div>
      <Estado q={q}><section className="cartao rolagem">{q.data?.length ? <table><thead><tr><th>Produto</th><th>Lote</th><th>Validade</th><th>Onde fica</th><th className="dir">Saldo</th><th className="dir">Valor de venda</th><th /></tr></thead><tbody>{q.data.map((l) => <tr key={l.id}><td><Link to={`/produtos/${l.produto_id}`}>{l.produto}</Link></td><td>{l.lote}</td><td className="num">{dataBr(l.validade)} {l.validade < h ? <span className="selo ruim">Vencido</span> : <span className="selo alerta">A vencer</span>}</td><td>{l.local}</td><td className="dir num">{qtd(l.quantidade)} {l.unidade}</td><td className="dir num">{reais(totalItem(l.preco, l.quantidade))}</td><td><div className="linha fixa" style={{ justifyContent: 'flex-end' }}>{pode('clientes.ver') && <button className="bt p leve" onClick={() => setRastro(l)}>Quem comprou</button>}{pode('estoque.ajustar') && l.validade < h && <button className="bt p perigo" onClick={() => setDescartar(l)}>Descartar</button>}</div></td></tr>)}</tbody></table> : <Vazio>Nenhum lote vence nesse prazo.</Vazio>}</section></Estado>
      {descartar && <AjusteEstoque produto={{ id: descartar.produto_id, nome: descartar.produto, controla_lote: 1, unidade: descartar.unidade }} inicial={{ motivo: 'vencido', lote: descartar }} aoFechar={() => setDescartar(null)} />}
      {rastro && <Janela titulo={`Quem comprou o lote ${rastro.lote}`} tam="g" aoFechar={() => setRastro(null)}>{r.data?.length ? <table><thead><tr><th>Venda</th><th>Data</th><th>Cliente</th><th>Telefone</th><th className="dir">Qtd.</th></tr></thead><tbody>{r.data.map((x) => <tr key={x.venda}><td><Link to={`/vendas/${x.venda}`}>{x.venda}</Link></td><td className="num">{dataBr(x.concluida_em)}</td><td>{x.cliente ?? 'Consumidor'}</td><td className="num">{formataFone(x.telefone)}</td><td className="dir num">{qtd(x.quantidade)}</td></tr>)}</tbody></table> : <Vazio>Nenhuma venda deste lote.</Vazio>}</Janela>}
    </>
  );
}

/** Duas coisas diferentes: acertar o número do sistema, ou contar que a mercadoria se perdeu, foi usada ou veio de brinde. */
export function AjusteEstoque({ produto, inicial, aoFechar }: { produto?: any; inicial?: { motivo: string; lote: any }; aoFechar: () => void }) {
  const [modo, setModo] = useState<'saldo' | 'lancar'>(inicial ? 'lancar' : 'saldo');
  const [p, setP] = useState<any>(produto ?? null);
  const [motivo, setMotivo] = useState(inicial?.motivo ?? 'perda');
  const entrada = motivo === 'bonificacao';
  const [n, setN] = useState<number | null>(inicial?.lote.quantidade ?? null);
  const [d, setD] = useState({ lote: '', validade: '', lote_id: String(inicial?.lote.id ?? ''), obs: '' });
  const [porLote, setPorLote] = useState<Record<number, number | null>>({});
  const [novo, setNovo] = useState<{ lote: string; validade: string; quantidade: number | null } | null>(null);
  const f = useDados<any>(p ? `/produtos/${p.id}` : null, { manter: false });
  const g = useGravar(modo === 'saldo' ? 'Saldo corrigido.' : 'Estoque atualizado.', aoFechar);
  const x = f.data;
  const limpar = () => { setN(null); setPorLote({}); setNovo(null); };
  const comLote = !!x?.controla_lote;
  const fica = !x ? null : comLote ? x.lotes.reduce((s: number, l: any) => s + (porLote[l.id] ?? l.quantidade), 0) + (novo?.quantidade ?? 0) : n;
  const gravar = () => {
    if (!p || !x) return avisarErro('Escolha o produto.');
    if (modo === 'saldo') {
      if (!comLote && n === null) return avisarErro('Informe quanto há no estoque.');
      return g.mutate(['POST', '/estoque/corrigir', { produto_id: p.id, motivo: d.obs, ...(comLote ? { lotes: Object.entries(porLote).filter(([, v]) => v !== null).map(([id, quantidade]) => ({ lote_id: Number(id), quantidade })), lote_novo: novo?.quantidade ? { ...novo, validade: novo.validade || null } : null } : { saldo: n }) }]);
    }
    if (!n) return avisarErro('Informe a quantidade.');
    g.mutate(['POST', '/estoque/ajuste', { produto_id: p.id, motivo, quantidade: entrada ? n : -n, lote: entrada ? d.lote : null, validade: entrada ? d.validade || null : null, lote_id: !entrada && d.lote_id ? Number(d.lote_id) : null, obs: d.obs }]);
  };
  return (
    <JanelaForm titulo="Ajustar estoque" aoFechar={aoFechar} gravando={g.isPending} botao={modo === 'saldo' ? 'Corrigir saldo' : 'Lançar'} aoGravar={gravar}>
      <div className="pilha">
        {!inicial && <Segmento valor={modo} aoMudar={(m) => { setModo(m); limpar(); }} opcoes={[['saldo', 'Corrigir o saldo'], ['lancar', 'Lançar perda ou uso']]} />}
        <p className="fraco">{modo === 'saldo' ? 'Muda só o número do sistema. Não conta como entrada, saída, compra nem perda.' : 'A mercadoria saiu ou entrou de verdade. A perda conta no resultado da loja.'}</p>
        <div className="form">
          <Campo rotulo="Produto"><Escolher url="/produtos" placeholder="Buscar produto" valor={p?.nome} aoEscolher={(y) => { setP(y); setD({ ...d, lote_id: '' }); limpar(); }} /></Campo>
          {modo === 'saldo' ? <>
            {x && !comLote && <Campo rotulo="Quanto há de verdade" dica={`O sistema tem ${qtd(x.estoque)} ${x.unidade}${x.reservado > 0 ? `, já contando ${qtd(x.reservado)} de vendas que esperam o caixa. Conte junto o que ainda está na loja.` : ''}`}><QtdEstoque key={p.id} p={x} rotulo="Quanto há de verdade" valor={n} aoMudar={setN} required /></Campo>}
            {x && comLote && <div className="pilha">{x.lotes.map((l: any) => <div key={l.id} className="linha entre fixa"><span className="cresce"><b>Lote {l.lote}</b><div className="mini fraco">{l.validade ? `Vence ${dataBr(l.validade)}, ` : ''}o sistema mostra {qtd(l.quantidade)} {x.unidade}</div></span><div style={{ width: 120 }}><Numero casas={3} aria-label={`Quanto há do lote ${l.lote}`} placeholder={qtd(l.quantidade)} valor={porLote[l.id] ?? null} aoMudar={(v) => setPorLote({ ...porLote, [l.id]: v })} /></div></div>)}
              {novo ? <div className="form"><Campo rotulo="Outro lote" classe="c4"><Texto valor={novo.lote} aoMudar={(lote) => setNovo({ ...novo, lote })} required /></Campo><Campo rotulo="Validade" classe="c4"><Texto type="date" valor={novo.validade} aoMudar={(validade) => setNovo({ ...novo, validade })} /></Campo><Campo rotulo="Quanto há" classe="c4"><Numero casas={3} valor={novo.quantidade} aoMudar={(quantidade) => setNovo({ ...novo, quantidade })} /></Campo></div> : <div><button type="button" className="bt p" onClick={() => setNovo({ lote: '', validade: '', quantidade: null })}>Há um lote que não está na lista</button></div>}</div>}
            {x && fica !== null && fica !== x.estoque && <Faixa>De <b className="num">{qtd(x.estoque)}</b> para <b className="num">{qtd(fica)} {x.unidade}</b> (diferença de {fica > x.estoque && '+'}{qtd(fica - x.estoque)}).</Faixa>}
          </> : <>
            <Campo rotulo="O que aconteceu" classe="c6"><Lista valor={motivo} aoMudar={setMotivo} opcoes={[['perda', 'Perda, quebra ou furto (sai)'], ['vencido', 'Descarte por validade (sai)'], ['uso', 'Uso na própria loja (sai)'], ['bonificacao', 'Bonificação recebida (entra)']]} /></Campo>
            <Campo rotulo="Quantidade" classe="c6" dica={x && `Saldo atual: ${qtd(x.estoque)} ${x.unidade}${x.reservado > 0 ? `, com ${qtd(x.reservado)} esperando o caixa` : ''}`}><QtdEstoque key={p?.id ?? 0} p={x ?? p} valor={n} aoMudar={setN} required /></Campo>
            {comLote && (entrada ? <><Campo rotulo="Lote" classe="c6"><Texto valor={d.lote} aoMudar={(lote) => setD({ ...d, lote })} required /></Campo><Campo rotulo="Validade" classe="c6"><Texto type="date" valor={d.validade} aoMudar={(validade) => setD({ ...d, validade })} /></Campo></> : <Campo rotulo="Lote"><Lista vazio="O que vence primeiro" valor={d.lote_id} aoMudar={(lote_id) => setD({ ...d, lote_id })} opcoes={x.lotes.map((l: any) => [l.id, `${l.lote}, vence ${dataBr(l.validade) || 'sem data'}, saldo ${qtd(l.quantidade)}`])} /></Campo>)}
          </>}
          <Campo rotulo="Por quê?" dica="Aparece no relatório de alterações do estoque"><Texto valor={d.obs} aoMudar={(obs) => setD({ ...d, obs })} required minLength={modo === 'saldo' ? 5 : 3} /></Campo>
        </div>
      </div>
    </JanelaForm>
  );
}

const TIPOS = [['venda', 'Vendas'], ['compra', 'Compras'], ['abertura', 'Abertura de embalagem'], ['devolucao', 'Devoluções'], ['perda', 'Perdas'], ['vencido', 'Vencidos'], ['uso', 'Uso interno'], ['correcao', 'Saldo corrigido'], ['nota_saida', 'Saídas por nota'], ['ajuste', 'Correções'], ['inventario', 'Inventário']] as const;
function Movimento() {
  const [p, setP] = useState(periodoPadrao('hoje'));
  const [tipo, setTipo] = useState('');
  const nav = useNavigate();
  const pode = usePode();
  const q = useDados<any[]>(`/estoque/movimentos${consulta({ ...p, tipo })}`);
  return <><div className="linha"><div style={{ width: 340, maxWidth: '100%' }}><Escolher url="/produtos" placeholder="Ver um produto: digite o nome" aoEscolher={(x) => x && nav(`/produtos/${x.id}/movimentacao`)} /></div>{(pode('relatorios.ver') || pode('auditoria.ver')) && <Link className="bt" to="/relatorios/correcoes_estoque"><FileText size={16} />Relatório de correções</Link>}</div>
    <div className="linha"><Periodo valor={p} aoMudar={setP} /><div style={{ width: 200 }}><Lista aria-label="Tipo" vazio="Todos os tipos" valor={tipo} aoMudar={setTipo} opcoes={TIPOS} /></div></div>
    <Estado q={q}><section className="cartao rolagem">{q.data?.length ? <table><thead><tr><th>Quando</th><th>Produto</th><th>Tipo</th><th>Lote</th><th>Quem</th><th className="dir">Quantidade</th><th className="dir">Saldo</th></tr></thead><tbody>{q.data.map((m) => <tr key={m.id}><td className="num">{dataHoraBr(m.quando)}</td><td><Link to={`/produtos/${m.produto_id}/movimentacao`}>{m.produto}</Link>{m.obs && <div className="mini fraco">{m.obs}</div>}</td><td>{NOME_MOV[m.tipo] ?? m.tipo}</td><td>{m.lote}</td><td>{m.usuario}</td><td className={`dir num ${m.quantidade > 0 ? 'bom' : ''}`}>{m.quantidade > 0 && '+'}{qtd(m.quantidade)} {m.unidade}</td><td className="dir num">{qtd(m.saldo)}</td></tr>)}</tbody></table> : <Vazio>Sem movimentação neste período.</Vazio>}</section></Estado></>;
}

function Inventarios() {
  const q = useDados<any[]>('/inventarios');
  const cats = useDados<any[]>('/categorias');
  const [aberto, setAberto] = useState<number | null>(null);
  const [novo, setNovo] = useState<{ nome: string; categoria_id: string } | null>(null);
  const g = useGravar<{ id: number }>(null, (r) => { setNovo(null); setAberto(r.id); });
  if (aberto) return <Contagem id={aberto} voltar={() => setAberto(null)} />;
  return <><div className="linha entre"><p className="fraco">Conte por categoria, aos poucos. Pode usar o celular, e a loja não precisa fechar.</p><button className="bt" onClick={() => setNovo({ nome: `Contagem ${dataBr(hojeIso())}`, categoria_id: '' })}><ClipboardCheck size={16} />Começar contagem</button></div>
    <Estado q={q}><section className="cartao rolagem">{q.data?.length ? <table><thead><tr><th>Inventário</th><th>Início</th><th>Responsável</th><th className="dir">Contados</th><th>Situação</th></tr></thead><tbody>{q.data.map((i) => <tr key={i.id} className="toca" onClick={() => setAberto(i.id)}><td className="forte">{i.nome}<div className="mini fraco">{i.categoria ?? 'Toda a loja'}</div></td><td className="num">{dataHoraBr(i.criado_em)}</td><td>{i.usuario}</td><td className="dir num">{i.contados}</td><td><Selo s={i.status} /></td></tr>)}</tbody></table> : <Vazio>Nenhuma contagem feita ainda.</Vazio>}</section></Estado>
    {novo && <JanelaForm titulo="Nova contagem" botao="Começar" aoFechar={() => setNovo(null)} gravando={g.isPending} aoGravar={() => g.mutate(['POST', '/inventarios', { nome: novo.nome, categoria_id: novo.categoria_id ? Number(novo.categoria_id) : null }])}><div className="pilha"><Campo rotulo="Nome"><Texto valor={novo.nome} aoMudar={(nome) => setNovo({ ...novo, nome })} /></Campo><Campo rotulo="O que contar"><Lista vazio="Toda a loja" valor={novo.categoria_id} aoMudar={(categoria_id) => setNovo({ ...novo, categoria_id })} opcoes={(cats.data ?? []).map((c) => [c.id, c.nome])} /></Campo></div></JanelaForm>}</>;
}
function Contagem({ id, voltar }: { id: number; voltar: () => void }) {
  const ve = usePode()('estoque.divergencias');
  const q = useDados<any>(`/inventarios/${id}`);
  const [p, setP] = useState<any>(null);
  const [n, setN] = useState<number | null>(null);
  const g = useGravar(null, () => { setP(null); setN(null); });
  const fim = useGravar<any>(null, (r) => { avisar(`Inventário concluído. ${r.ajustes} produtos ajustados.`); voltar(); });
  const i = q.data;
  if (!i) return <Estado q={q}>{null}</Estado>;
  const ab = i.status === 'aberto';
  const dif = i.itens.filter((x: any) => x.contado !== x.sistema);
  return (
    <>
      <div className="linha entre"><div><h2>{i.nome} <Selo s={i.status} /></h2><span className="fraco">{i.categoria ?? 'Toda a loja'}: {i.itens.length} {i.itens.length === 1 ? 'contado' : 'contados'}{ab && `, faltam ${i.faltam.length}`}</span></div><div className="linha"><button className="bt" onClick={voltar}>Voltar</button>{ab && <button className="bt" onClick={() => imprimir(`contagem/${id}`)}><Printer size={16} />Folha para contar</button>}{ab && <button className="bt pri" disabled={!i.itens.length || fim.isPending} onClick={() => confirm(ve ? `Concluir? ${dif.length} produtos com diferença serão ajustados. Os não contados ficam como estão.` : 'Concluir? O estoque será ajustado ao que foi contado, e quem confere as diferenças precisa liberar.') && fim.mutate(['POST', `/inventarios/${id}/concluir`])}>Concluir e ajustar</button>}</div></div>
      {ab && <Cartao><form className="form" onSubmit={(e) => { e.preventDefault(); if (p && n !== null) g.mutate(['POST', `/inventarios/${id}/contagem`, { produto_id: p.id, contado: n }]); }}><Campo rotulo="Produto (leia o código de barras)" classe="c6"><Escolher key={i.itens.length} url="/produtos" autoFocus placeholder="Código ou nome" valor={p?.nome} aoEscolher={setP} /></Campo><Campo rotulo="Quantidade contada" classe="c4"><QtdEstoque key={p?.id ?? 0} p={p} valor={n} aoMudar={setN} autoFocus={!!p} /></Campo><div className="c2" style={{ alignSelf: 'end' }}><button className="bt pri larga" disabled={!p || n === null || g.isPending}>Anotar</button></div></form></Cartao>}
      <div className="grade dois">
        <Cartao titulo="Contados" dentro={false}>{i.itens.length ? <div className="rolagem"><table><thead><tr><th>Produto</th><th className="dir">Contado</th>{ve && <><th className="dir">Sistema</th><th className="dir">Diferença</th></>}</tr></thead><tbody>{i.itens.map((x: any) => <tr key={x.produto_id}><td>{x.nome}</td><td className="dir num forte">{qtd(x.contado)}</td>{ve && <><td className="dir num">{qtd(x.sistema)}</td><td className={`dir num ${x.contado < x.sistema ? 'ruim forte' : x.contado > x.sistema ? 'alerta forte' : 'fraco'}`}>{x.contado === x.sistema ? 'Certo' : <>{x.contado > x.sistema && '+'}{qtd(x.contado - x.sistema)}</>}</td></>}</tr>)}</tbody></table></div> : <Vazio>Nada contado ainda.</Vazio>}</Cartao>
        {ab && <Cartao titulo="Faltam contar" dentro={false}>{i.faltam.length ? <div className="rolagem" style={{ maxHeight: 460, overflowY: 'auto' }}><table><tbody>{i.faltam.map((x: any) => <tr key={x.id} className="toca" onClick={() => setP(x)}><td>{x.nome}<div className="mini fraco">Cód. {x.codigo}</div></td><td>{x.local}</td></tr>)}</tbody></table></div> : <Vazio>Tudo contado.</Vazio>}</Cartao>}
      </div>
      {!ab && <Faixa>Concluído em {dataHoraBr(i.concluido_em)}.</Faixa>}
    </>
  );
}
