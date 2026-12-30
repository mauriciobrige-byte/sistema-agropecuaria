import { Copy, FileText, HandCoins, MessageCircle, Printer, RefreshCw, ScanBarcode } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { formataLinha } from '../../../shared/boleto.ts';
import { linkWhats } from '../../../shared/documentos.ts';
import { dataBr, dataHoraBr, reais, somaDias } from '../../../shared/numeros.ts';
import { avisar, avisarErro, Campo, CampoBusca, Estado, Faixa, hojeIso, Janela, JanelaForm, Numero, Pagina, Periodo, periodoPadrao, Segmento, Selo, Texto, useAtraso, useDados, useGravar, Vazio } from '../componentes/base.tsx';
import { consulta, imprimir } from '../lib/api.ts';
import { usePode, useSessao } from '../lib/sessao.tsx';
import { Receber } from './Clientes.tsx';

type Sit = 'abertos' | 'vencidos' | 'pagos' | 'cancelados' | 'emitir';
const estado = (b: any) => (b.status === 'registrado' && b.vencimento < hojeIso() ? <Selo s="recusado" texto="Vencido" /> : b.status === 'pendente' ? <Selo s="pendente" texto="Aguardando registro" /> : b.status === 'pago' && b.manual_em && !b.confirmado_em ? <Selo s="pendente" texto="Baixado à mão" /> : <Selo s={b.status} />);

export function Boletos() {
  const { eu } = useSessao();
  const pode = usePode();
  const [ps, setPs] = useSearchParams();
  const sit = (ps.get('ver') ?? 'abertos') as Sit;
  const [t, setT] = useState('');
  const [p, setP] = useState(periodoPadrao('mes'));
  const termo = useAtraso(t);
  const q = useDados<any[]>(sit === 'emitir' ? null : `/boletos${consulta({ situacao: sit, q: termo, ...(sit === 'pagos' ? p : {}) })}`, { cada: 60_000 });
  const [ver, setVer] = useState<number | null>(null);
  const b = eu.config.boletos;
  return (
    <Pagina titulo="Boletos de clientes" sub="O pagamento é conferido sozinho: quando o banco confirma, a conta do cliente é baixada.">
      {b.provedor === 'simulado' ? <Faixa tipo="alerta">Os boletos estão em <b>modo de teste</b>: servem para treinar e nenhum banco aceita. Para emitir de verdade, {pode('config.gerir') ? <Link to="/configuracoes?aba=boletos">ligue a conta do Asaas</Link> : 'peça ao administrador para ligar a conta do Asaas'}.</Faixa> : b.ambiente === 'homologacao' && <Faixa tipo="alerta">Asaas em <b>ambiente de teste</b> (sandbox): os boletos ainda não podem ser pagos.</Faixa>}
      {b.provedor === 'asaas' && <SituacaoAsaas />}
      <div className="linha"><Segmento valor={sit} aoMudar={(s) => setPs({ ver: s })} opcoes={[['abertos', 'Em aberto'], ['vencidos', 'Vencidos'], ['pagos', 'Pagos'], ['cancelados', 'Cancelados'], ['emitir', 'Contas sem boleto']]} /><CampoBusca valor={t} aoMudar={setT} placeholder="Cliente" /></div>
      {sit === 'pagos' && <Periodo valor={p} aoMudar={setP} />}
      {sit === 'emitir' ? <Emitir filtro={termo ? `q=${encodeURIComponent(termo)}` : ''} /> : (
        <Estado q={q}><section className="cartao rolagem">{q.data?.length ? <table><thead><tr><th>Cliente</th><th>Conta</th><th>Vencimento</th><th>Situação</th><th className="dir">Valor</th></tr></thead>
          <tbody>{q.data.map((x) => <tr key={x.id} className="toca" onClick={() => setVer(x.id)}><td><button className="bt leve p" style={{ margin: '-4px -10px', color: 'var(--verde)' }} onClick={(e) => { e.stopPropagation(); setVer(x.id); }}>{x.cliente}</button></td><td>{x.descricao} {x.parcela && <span className="fraco">{x.parcela}</span>}</td><td className="num">{dataBr(x.vencimento)}{x.pago_em && <div className="mini fraco">pago em {dataBr(x.pago_em)}</div>}</td><td style={{ maxWidth: 360 }}>{estado(x)}{x.mensagem && ['pendente', 'recusado', 'cancelando', 'pago', 'cancelado'].includes(x.status) && <div className="mini fraco">{x.mensagem}</div>}</td><td className="dir num forte">{reais(x.valor_pago ?? x.valor)}</td></tr>)}</tbody>
          <tfoot><tr><td colSpan={4}>{q.data.length} {q.data.length === 1 ? 'boleto' : 'boletos'}</td><td className="dir num">{reais(q.data.reduce((s, x) => s + (x.valor_pago ?? x.valor), 0))}</td></tr></tfoot></table>
          : <Vazio acao={sit === 'abertos' && <button className="bt" onClick={() => setPs({ ver: 'emitir' })}>Ver contas sem boleto</button>}>Nenhum boleto aqui.</Vazio>}</section></Estado>
      )}
      {ver && <VerBoleto id={ver} aoFechar={() => setVer(null)} />}
    </Pagina>
  );
}

/** Diz se a baixa automática está viva. Sem isto, uma chave vencida passaria dias sem ninguém notar. */
function SituacaoAsaas() {
  const q = useDados<any>('/boletos/estado', { cada: 60_000 });
  const g = useGravar<any>(null, (r) => (r.erro ? avisarErro(r.erro) : avisar(r.baixados ? `${r.baixados} ${r.baixados === 1 ? 'pagamento encontrado e baixado' : 'pagamentos encontrados e baixados'}.` : 'Conferido. Nenhum pagamento novo.')));
  const d = q.data;
  if (!d) return null;
  const botao = <button className="bt p" disabled={g.isPending} onClick={() => g.mutate(['POST', '/boletos/conferir'])}><RefreshCw size={15} />{g.isPending ? 'Conferindo…' : 'Conferir agora'}</button>;
  return <>
    {d.erro ? <Faixa tipo="ruim"><div className="linha entre"><span>A baixa automática está parada desde {dataHoraBr(d.desde)}. {d.erro}</span>{botao}</div></Faixa>
      : <div className="linha"><span className="fraco">{d.ok ? `Última conferência com o Asaas: ${dataHoraBr(d.ok)}.` : 'Ainda não houve conferência com o Asaas.'} O sistema confere a cada 15 minutos.</span>{botao}</div>}
    {d.sem_confirmar > 0 && <Faixa tipo="alerta">{d.sem_confirmar === 1 ? 'Há 1 boleto baixado à mão' : `Há ${d.sem_confirmar} boletos baixados à mão`} há mais de 5 dias sem o Asaas confirmar. Veja em Pagos e confira o comprovante.</Faixa>}
  </>;
}

/** Lista de contas em aberto para marcar e gerar os boletos de uma vez. */
function useEmitir(filtro: string, aoTerminar?: (ids: number[]) => void) {
  const q = useDados<any[]>(`/boletos/a-emitir?${filtro}`, { manter: false });
  const [fora, setFora] = useState<Record<number, boolean>>({});
  const [novo, setNovo] = useState(somaDias(hojeIso(), 5));
  const l = q.data ?? [];
  const h = hojeIso();
  return { q, l, fora, setFora, novo, setNovo, vencida: (x: any) => x.vencimento < h, g: useGravar<any[]>(null, (r) => {
    const ruins = r.filter((x) => x.status !== 'registrado');
    if (ruins.length) avisarErro(ruins[0].mensagem ?? 'Há boleto aguardando registro.');
    if (r.length > ruins.length) avisar(`${r.length - ruins.length} ${r.length - ruins.length === 1 ? 'boleto gerado' : 'boletos gerados'}.`);
    aoTerminar?.(r.map((x) => x.id));
  }) };
}
function TabelaEmitir({ e, marcada, marcar, cliente = true }: { e: ReturnType<typeof useEmitir>; marcada: (x: any) => boolean; marcar: (x: any, v: boolean) => void; cliente?: boolean }) {
  return <div className="rolagem"><table><thead><tr><th style={{ width: 40 }} />{cliente && <th>Cliente</th>}<th>Conta</th><th>Vencimento</th><th className="dir">Valor</th></tr></thead><tbody>{e.l.map((x) => <tr key={x.id}><td><input type="checkbox" style={{ width: 18, height: 18, accentColor: 'var(--verde)' }} aria-label={`Boleto de ${x.cliente}, ${x.descricao} ${x.parcela ?? ''}`} disabled={!x.doc} checked={!!x.doc && marcada(x)} onChange={(ev) => marcar(x, ev.target.checked)} /></td>{cliente && <td><Link to={`/clientes/${x.cliente_id}`}>{x.cliente}</Link></td>}<td>{x.descricao} {x.parcela && <span className="fraco">{x.parcela}</span>}{!x.doc && <div className="mini ruim">Cadastre o CPF ou CNPJ do cliente</div>}</td><td className={`num ${e.vencida(x) ? 'ruim forte' : ''}`}>{dataBr(x.vencimento)}</td><td className="dir num forte">{reais(x.saldo)}</td></tr>)}</tbody></table></div>;
}
const NovoVencimento = ({ e, classe = '' }: { e: ReturnType<typeof useEmitir>; classe?: string }) => <Campo rotulo="Novo vencimento das vencidas" classe={classe} dica="Multa e juros até hoje entram no valor."><Texto type="date" min={hojeIso()} valor={e.novo} aoMudar={(v) => v && e.setNovo(v)} /></Campo>;

function enviar(e: ReturnType<typeof useEmitir>, l: any[]) {
  if (!l.length) return avisarErro('Marque pelo menos uma conta.');
  e.g.mutate(['POST', '/boletos', { titulos: l.map((x) => x.id), vencimento: l.some(e.vencida) ? e.novo : null }]);
}

function Emitir({ filtro }: { filtro: string }) {
  const [m, setM] = useState<Record<number, boolean>>({});
  const e = useEmitir(filtro, () => setM({}));
  const sel = e.l.filter((x) => m[x.id] && x.doc);
  return (
    <Estado q={e.q}>{e.l.length ? <>
      <section className="cartao"><TabelaEmitir e={e} marcada={(x) => !!m[x.id]} marcar={(x, v) => setM({ ...m, [x.id]: v })} /></section>
      <div className="cartao dentro linha entre" style={{ position: 'sticky', bottom: 0 }}>
        <span>{sel.length} {sel.length === 1 ? 'conta marcada' : 'contas marcadas'}: <b className="num">{reais(sel.reduce((s, x) => s + x.saldo, 0))}</b></span>
        {sel.some(e.vencida) && <NovoVencimento e={e} />}
        <button className="bt pri" disabled={!sel.length || e.g.isPending} onClick={() => enviar(e, sel)}><ScanBarcode size={17} />{e.g.isPending ? 'Gerando…' : 'Gerar boletos'}</button>
      </div>
    </> : <section className="cartao"><Vazio>Nenhuma conta de cliente sem boleto.</Vazio></section>}</Estado>
  );
}

/** Usada na ficha do cliente, na venda e logo depois de vender a prazo. `filtro`: "venda=12" ou "cliente=3". */
export function GerarBoletos({ filtro, aoFechar }: { filtro: string; aoFechar: () => void }) {
  const [feitos, setFeitos] = useState<number[]>([]);
  const e = useEmitir(filtro, setFeitos);
  const sel = e.l.filter((x) => x.doc && !e.fora[x.id]);
  if (feitos.length === 1) return <VerBoleto id={feitos[0]!} aoFechar={aoFechar} />;
  if (feitos.length) return <Feitos ids={feitos} filtro={filtro} aoFechar={aoFechar} />;
  return (
    <JanelaForm titulo="Gerar boleto" tam="g" aoFechar={aoFechar} gravando={e.g.isPending} botao={sel.length > 1 ? `Gerar ${sel.length} boletos` : 'Gerar boleto'} aoGravar={() => enviar(e, sel)}>
      <Estado q={e.q}>{e.l.length ? <div className="pilha"><TabelaEmitir e={e} cliente={false} marcada={(x) => !e.fora[x.id]} marcar={(x, v) => e.setFora({ ...e.fora, [x.id]: !v })} />{sel.some(e.vencida) && <NovoVencimento e={e} />}</div> : <Vazio>Nenhuma conta em aberto sem boleto.</Vazio>}</Estado>
    </JanelaForm>
  );
}
function Feitos({ ids, filtro, aoFechar }: { ids: number[]; filtro: string; aoFechar: () => void }) {
  const cliente = /cliente=(\d+)/.exec(filtro)?.[1];
  const q = useDados<any[]>(`/boletos${consulta({ cliente })}`);
  const [ver, setVer] = useState<number | null>(null);
  if (ver) return <VerBoleto id={ver} aoFechar={() => setVer(null)} />;
  return <Janela titulo="Boletos" aoFechar={aoFechar}><div className="pilha p">{q.data?.filter((x) => ids.includes(x.id)).map((x) => <button key={x.id} className="bt" style={{ justifyContent: 'space-between' }} onClick={() => setVer(x.id)}><span className="num">{dataBr(x.vencimento)}</span>{estado(x)}<span className="num">{reais(x.valor)}</span></button>)}</div></Janela>;
}

/** Os boletos que nasceram com a venda. Aparece ao concluir e na página da venda, e acompanha o registro no banco. */
export function BoletosDaVenda({ venda }: { venda: number }) {
  const { eu } = useSessao();
  const pode = usePode()('clientes.receber');
  const q = useDados<any[]>(pode ? `/boletos?venda=${venda}` : null, { cada: 4000 });
  const [ver, setVer] = useState<number | null>(null);
  if (!pode) return <Faixa>O boleto foi gerado e aparece em Boletos, para quem recebe as contas.</Faixa>;
  return <div className="pilha p" style={{ width: '100%' }}>
    {q.data?.map((b) => <button key={b.id} type="button" className="bt" style={{ justifyContent: 'space-between' }} onClick={() => setVer(b.id)}><span className="linha fixa" style={{ gap: 6 }}><ScanBarcode size={16} />Boleto <span className="num">{dataBr(b.vencimento)}</span></span>{estado(b)}<b className="num">{reais(b.valor)}</b></button>)}
    {eu.config.boletos.provedor === 'simulado' && !!q.data?.length && <span className="mini fraco">Boletos em modo de teste: ainda não vão para o Asaas.</span>}
    {ver && <VerBoleto id={ver} aoFechar={() => setVer(null)} />}
  </div>;
}

/** Dois jeitos diferentes de baixar: o dinheiro veio para a gaveta, ou o cliente já pagou no banco. Trocar um pelo outro bagunça o caixa. */
function BaixarBoleto({ b, aoFechar, aoFeito }: { b: any; aoFechar: () => void; aoFeito: () => void }) {
  const pode = usePode();
  const banco = b.provedor !== 'simulado' && b.status === 'registrado' && pode('financeiro.editar');
  const [como, setComo] = useState<'' | 'loja' | 'banco'>(banco ? '' : 'loja');
  const [valor, setValor] = useState<number | null>(b.valor);
  const [data, setData] = useState(hojeIso());
  const sit = useDados<any>(como === 'loja' ? `/clientes/${b.cliente_id}/situacao` : null);
  const g = useGravar<any>(null, (r) => { avisar(r.manual ? 'Conta baixada. O sistema espera o Asaas confirmar.' : 'O Asaas confirmou o pagamento. Conta baixada.'); aoFeito(); });
  if (como === 'loja' && sit.data) {
    const ts = sit.data.titulos.filter((t: any) => t.id === b.titulo_id);
    if (ts.length) return <Receber c={{ id: b.cliente_id, nome: b.cliente, situacao: { ...sit.data, titulos: ts, devendo: ts[0].saldo, juros: ts[0].juros } }} titulos={[b.titulo_id]} aoFechar={aoFechar} />;
  }
  if (como !== 'banco') return <Janela titulo="Dar baixa no boleto" aoFechar={aoFechar}><div className="pilha">
    {como === 'loja' ? <p>Abrindo…</p> : <><p><b>Como o cliente pagou?</b></p>
      <button className="bt g" style={{ justifyContent: 'flex-start', textAlign: 'left', whiteSpace: 'normal' }} onClick={() => setComo('loja')}><span><b>Pagou aqui na loja</b><br /><span className="fraco mini">O dinheiro entra no caixa, e o boleto é cancelado no Asaas.</span></span></button>
      <button className="bt g" style={{ justifyContent: 'flex-start', textAlign: 'left', whiteSpace: 'normal' }} onClick={() => setComo('banco')}><span><b>Pagou o boleto no banco e trouxe o comprovante</b><br /><span className="fraco mini">Não entra no caixa. O sistema espera o Asaas confirmar.</span></span></button></>}
  </div></Janela>;
  return <JanelaForm titulo="Pagou o boleto no banco" botao="Dar baixa" aoFechar={aoFechar} gravando={g.isPending} aoGravar={() => g.mutate(['POST', `/boletos/${b.id}/baixar`, { valor: valor ?? 0, data }])}><div className="pilha">
    <p>Boleto de <b>{b.cliente}</b>, {b.descricao} {b.parcela}, de <b className="num">{reais(b.valor)}</b>.</p>
    <div className="form"><Campo rotulo="Valor pago, com juros" classe="c6" dica="Está no comprovante."><Numero valor={valor} aoMudar={setValor} required /></Campo><Campo rotulo="Data do pagamento" classe="c6"><Texto type="date" max={hojeIso()} valor={data} aoMudar={setData} required /></Campo></div>
    <Faixa>Antes de baixar, o sistema pergunta ao Asaas. Se ele ainda não souber, a conta é baixada mesmo assim e fica marcada até a confirmação, que costuma levar até 2 dias úteis.</Faixa>
  </div></JanelaForm>;
}

export function VerBoleto({ id, aoFechar }: { id: number; aoFechar: () => void }) {
  const { eu } = useSessao();
  const pode = usePode();
  const q = useDados<any>(`/boletos/${id}`, { manter: false });
  const g = useGravar<any>(null, (r) => avisar(r.status === 'pago' && r.manual ? 'O Asaas ainda não confirmou este pagamento.' : r.status === 'pago' ? 'Pagamento confirmado. A conta foi baixada.' : r.status === 'cancelado' ? 'Boleto cancelado.' : r.status === 'registrado' ? 'O boleto está registrado e ainda não foi pago.' : r.mensagem ?? 'Pedido enviado.'));
  const sim = useGravar('Pagamento simulado. A conta foi baixada.');
  const des = useGravar('Baixa desfeita. A conta voltou a ficar em aberto.');
  const [baixar, setBaixar] = useState(false);
  const b = q.data;
  if (b && baixar) return <BaixarBoleto b={b} aoFechar={() => setBaixar(false)} aoFeito={() => { setBaixar(false); void q.refetch(); }} />;
  const manual = b?.status === 'pago' && b.manual_em && !b.confirmado_em;
  const teste = b && b.ambiente !== 'producao';
  const vivo = b && ['pendente', 'registrado', 'recusado', 'cancelando'].includes(b.status);
  const texto = b && `Olá, ${b.cliente.split(' ')[0]}! Segue o boleto da ${eu.config.empresa.nome}, de ${reais(b.valor)}, com vencimento em ${dataBr(b.vencimento)}.\n\nLinha digitável:\n${formataLinha(b.linha)}${b.url_pdf ? `\n\nBoleto em PDF:\n${b.url_pdf}` : ''}`;
  return (
    <Janela titulo="Boleto" aoFechar={aoFechar} rodape={b && <>
      {vivo && pode('financeiro.editar') && b.status !== 'cancelando' && <button className="bt perigo" disabled={g.isPending} onClick={() => confirm('Cancelar este boleto? A conta do cliente continua em aberto.') && g.mutate(['POST', `/boletos/${id}/cancelar`])}>Cancelar boleto</button>}
      {manual && pode('financeiro.editar') && <button className="bt perigo" disabled={des.isPending} onClick={() => confirm('Desfazer esta baixa? A conta do cliente volta a ficar em aberto.') && des.mutate(['POST', `/boletos/${id}/desfazer-baixa`])}>Desfazer baixa</button>}
      {(vivo || manual) && b.provedor !== 'simulado' && <button className="bt" disabled={g.isPending} onClick={() => g.mutate(['POST', `/boletos/${id}/conferir`])}><RefreshCw size={16} />{b.status === 'registrado' || manual ? 'Conferir pagamento' : 'Tentar de novo'}</button>}
      {b.status === 'registrado' && b.provedor === 'simulado' && pode('financeiro.editar') && <button className="bt" disabled={sim.isPending} onClick={() => sim.mutate(['POST', `/boletos/${id}/simular-pagamento`])}>Simular pagamento</button>}
      {vivo && b.status !== 'cancelando' && <button className="bt pri" onClick={() => setBaixar(true)}><HandCoins size={16} />Dar baixa</button>}
    </>}>
      <Estado q={q}>{b && <div className="pilha">
        {teste && <Faixa tipo="alerta">Boleto de teste. Não envie ao cliente: ele não pode ser pago.</Faixa>}
        {b.mensagem && b.status !== 'registrado' && <Faixa tipo={b.status === 'recusado' ? 'ruim' : 'info'}>{b.mensagem}</Faixa>}
        <div className="linha entre"><b className="num" style={{ fontSize: 30 }}>{reais(b.valor_pago ?? b.valor)}</b>{estado(b)}</div>
        <div className="lista-def"><div><span>Cliente</span><Link to={`/clientes/${b.cliente_id}`}>{b.cliente}</Link></div><div><span>Conta</span><span>{b.venda_id ? <Link to={`/vendas/${b.venda_id}`}>{b.descricao}</Link> : b.descricao} {b.parcela}</span></div><div><span>Vencimento</span><span className="num">{dataBr(b.vencimento)}</span></div>{b.valor !== b.principal && <div><span>Multa e juros incluídos</span><span className="num">{reais(b.valor - b.principal)}</span></div>}{b.nosso_numero && <div><span>Nosso número</span><span className="num">{b.nosso_numero}</span></div>}{b.pago_em && <div><span>Pago em</span><span className="num">{dataBr(b.pago_em)}</span></div>}</div>
        {b.status === 'registrado' && <>
          {b.linha && <div className="cartao dentro num" style={{ textAlign: 'center', overflowWrap: 'anywhere', background: 'var(--suave)' }}>{formataLinha(b.linha)}</div>}
          <div className="linha">
            {b.linha && <button className="bt" onClick={() => void navigator.clipboard?.writeText(b.linha).then(() => avisar('Linha digitável copiada.'))}><Copy size={16} />Copiar números</button>}
            {b.url_pdf ? <a className="bt" href={b.url_pdf} target="_blank" rel="noreferrer"><FileText size={16} />Abrir boleto</a> : b.provedor === 'simulado' && <button className="bt" onClick={() => imprimir(`boleto/${id}`)}><Printer size={16} />Imprimir teste</button>}
            {b.telefone && !teste && <a className="bt pri" target="_blank" rel="noreferrer" href={linkWhats(b.telefone, texto)}><MessageCircle size={16} />Enviar no WhatsApp</a>}
          </div>
        </>}
      </div>}</Estado>
    </Janela>
  );
}
