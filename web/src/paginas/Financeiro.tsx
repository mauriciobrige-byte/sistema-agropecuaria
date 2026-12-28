import { ArrowDownToLine, ArrowUpFromLine, ClipboardCheck, Copy, Download, FileSpreadsheet, Lock, Plus, Printer } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { dataBr, dataHoraBr, pct, reais, somaDias, somaMeses } from '../../../shared/numeros.ts';
import { MOTIVOS_CAIXA, nomeForma } from '../../../shared/regras.ts';
import { Abas, avisar, avisarErro, Campo, CampoBusca, Cartao, Escolher, Estado, Faixa, hojeIso, JanelaForm, Lista, Marcar, Numero, Pagina, Periodo, periodoPadrao, Segmento, Selo, Texto, useAtraso, useDados, useGravar, Vazio } from '../componentes/base.tsx';
import { CampoBoleto } from '../componentes/documentos.tsx';
import { baixarArquivo, consulta, paraCsv } from '../lib/api.ts';
import { usePode } from '../lib/sessao.tsx';
import { useAvisos } from '../componentes/chat.tsx';
import { ContarCaixa, TIPO_MOV, VerRelatorio } from './Fechamento.tsx';
import { AbrirCaixa } from './Pdv.tsx';

const FORMAS_CONTA = ['pix', 'boleto', 'transferencia', 'dinheiro', 'debito', 'credito', 'cheque'] as const;

export function Financeiro() {
  const [aba, setAba] = useState<'pagar' | 'receber' | 'movimento' | 'fluxo' | 'resultado'>('pagar');
  const pode = usePode();
  return <Pagina titulo="Financeiro" acoes={(aba === 'pagar' || aba === 'receber') && (pode('financeiro.editar') || pode('dados.exportar')) && <Link className="bt" to={`/dados?tipo=${aba}`}><FileSpreadsheet size={16} />Importar ou exportar</Link>}><Abas valor={aba} aoMudar={setAba} opcoes={[['pagar', 'Contas a pagar'], ['receber', 'Contas a receber'], ['movimento', 'Entradas e saídas'], ['fluxo', 'Previsão'], ['resultado', 'Resultado do mês']]} />{aba === 'movimento' ? <Movimento /> : aba === 'fluxo' ? <Fluxo /> : aba === 'resultado' ? <Resultado /> : <Contas key={aba} tipo={aba} />}</Pagina>;
}

export const PaginaResultado = () => <Pagina titulo="Resultado do mês" sub="Quanto vendeu, quanto custou, quanto gastou e quanto sobrou."><Resultado /></Pagina>;
export const PaginaPrevisao = () => <Pagina titulo="Previsão de dinheiro" sub="O que já está lançado para entrar e sair nos próximos dias."><Fluxo /></Pagina>;

function Contas({ tipo }: { tipo: 'pagar' | 'receber' }) {
  const pode = usePode();
  const [sit, setSit] = useState<'abertas' | 'vencidas' | 'pagas'>('abertas');
  const [t, setT] = useState('');
  const [p, setP] = useState(periodoPadrao('mes'));
  const q = useDados<any[]>(`/titulos${consulta({ tipo, situacao: sit, q: useAtraso(t), ...(sit === 'pagas' ? p : {}) })}`);
  const [nova, setNova] = useState(false);
  const [baixa, setBaixa] = useState<any>(null);
  const g = useGravar('Feito.');
  const h = hojeIso();
  const total = q.data?.reduce((s, x) => s + (sit === 'pagas' ? x.valor : x.saldo), 0) ?? 0;
  return (
    <>
      <div className="linha entre"><div className="linha cresce"><Segmento valor={sit} aoMudar={setSit} opcoes={[['abertas', 'Em aberto'], ['vencidas', 'Vencidas'], ['pagas', tipo === 'pagar' ? 'Pagas' : 'Recebidas']]} /><CampoBusca valor={t} aoMudar={setT} placeholder="Descrição ou nome" /></div>{pode('financeiro.editar') && <button className="bt pri" onClick={() => setNova(true)}><Plus size={16} />Nova conta</button>}</div>
      {sit === 'pagas' && <Periodo valor={p} aoMudar={setP} />}
      <Estado q={q}><section className="cartao rolagem">{q.data?.length ? <table><thead><tr><th>Vencimento</th><th>Conta</th><th>{tipo === 'pagar' ? 'Fornecedor' : 'Cliente'}</th><th>Categoria</th><th className="dir">Valor</th><th /></tr></thead><tbody>{q.data.map((x) => <tr key={x.id}><td className={`num ${x.status === 'aberto' && x.vencimento < h ? 'ruim forte' : x.vencimento === h ? 'alerta forte' : ''}`}>{dataBr(x.vencimento)}{x.vencimento === h && x.status === 'aberto' && <div className="mini">Hoje</div>}</td><td>{x.venda_id ? <Link to={`/vendas/${x.venda_id}`}>{x.descricao}</Link> : x.descricao} {x.parcela && <span className="fraco">{x.parcela}</span>} {!!x.recorrente && <span className="selo">Todo mês</span>}{x.boleto && <> <Selo s={x.boleto} texto="Boleto" /></>}{x.codigo_barras && x.status === 'aberto' && <div><button className="bt leve p" style={{ marginLeft: -10 }} onClick={() => void navigator.clipboard?.writeText(x.codigo_barras).then(() => avisar('Código copiado. Cole no aplicativo do banco.'))}><Copy size={14} />Copiar código do boleto</button></div>}</td><td>{x.cliente_id ? <Link to={`/clientes/${x.cliente_id}`}>{x.pessoa}</Link> : x.pessoa}</td><td>{x.categoria}</td><td className="dir num forte">{reais(sit === 'pagas' ? x.valor : x.saldo)}{x.pago > 0 && x.status === 'aberto' && <div className="mini fraco">de {reais(x.valor)}</div>}</td><td className="dir">{pode('financeiro.editar') && (x.status === 'aberto' ? x.tipo === 'receber' && x.cliente_id ? <Link className="bt p" to={`/clientes/${x.cliente_id}`}>Receber</Link> : <div className="linha fixa" style={{ justifyContent: 'flex-end' }}><button className="bt p" onClick={() => setBaixa(x)}>{tipo === 'pagar' ? 'Pagar' : 'Receber'}</button>{!x.compra_id && !x.venda_id && !x.pago && <button className="bt p leve" onClick={() => confirm(`Excluir “${x.descricao}”?`) && g.mutate(['POST', `/titulos/${x.id}/cancelar`])}>Excluir</button>}</div> : x.status === 'pago' && !x.cliente_id && <button className="bt p leve" onClick={() => confirm('Desfazer o último pagamento desta conta?') && g.mutate(['POST', `/titulos/${x.id}/estornar`])}>Desfazer</button>)}</td></tr>)}</tbody><tfoot><tr><td colSpan={4}>{q.data.length} {q.data.length === 1 ? 'conta' : 'contas'}</td><td className="dir num">{reais(total)}</td><td /></tr></tfoot></table> : <Vazio>Nenhuma conta aqui.</Vazio>}</section></Estado>
      {nova && <NovaConta tipo={tipo} aoFechar={() => setNova(false)} />}
      {baixa && <Baixar x={baixa} aoFechar={() => setBaixa(null)} />}
    </>
  );
}
function NovaConta({ tipo, aoFechar }: { tipo: 'pagar' | 'receber'; aoFechar: () => void }) {
  const cats = useDados<any[]>('/categorias-financeiras');
  const [d, setD] = useState({ descricao: '', categoria_id: '', vencimento: hojeIso(), valor: null as number | null, parcelas: 1, recorrente: false, pessoa: null as any, codigo_barras: '' });
  const g = useGravar('Conta lançada.', aoFechar);
  return (
    <JanelaForm titulo={tipo === 'pagar' ? 'Nova conta a pagar' : 'Nova conta a receber'} aoFechar={aoFechar} gravando={g.isPending} aoGravar={() => { if (!d.categoria_id) return avisarErro('Escolha a categoria.'); const { pessoa, ...r } = d; g.mutate(['POST', '/titulos', { ...r, tipo, categoria_id: Number(d.categoria_id), codigo_barras: d.codigo_barras || null, valor: d.valor ?? 0, [tipo === 'pagar' ? 'fornecedor_id' : 'cliente_id']: pessoa?.id ?? null }]); }}>
      <div className="form">{tipo === 'pagar' && <CampoBoleto valor={d.codigo_barras} aoMudar={(x) => setD({ ...d, ...x, ...(x.codigo_barras ? { parcelas: 1 } : {}) })} />}<Campo rotulo="Descrição"><Texto valor={d.descricao} aoMudar={(descricao) => setD({ ...d, descricao })} required placeholder={tipo === 'pagar' ? 'Conta de luz' : 'Aluguel do pulverizador'} /></Campo><Campo rotulo="Categoria" classe="c6"><Lista vazio="Escolher" valor={d.categoria_id} aoMudar={(categoria_id) => setD({ ...d, categoria_id })} opcoes={(cats.data ?? []).filter((c) => c.tipo === tipo).map((c) => [c.id, c.nome])} /></Campo><Campo rotulo={tipo === 'pagar' ? 'Fornecedor (opcional)' : 'Cliente (opcional)'} classe="c6"><Escolher url={tipo === 'pagar' ? '/fornecedores' : '/clientes'} placeholder="Buscar" valor={d.pessoa?.nome} aoEscolher={(pessoa) => setD({ ...d, pessoa })} /></Campo>
        <Campo rotulo="Valor" classe="c4" dica={d.parcelas > 1 && 'De cada parcela'}><Numero valor={d.valor} aoMudar={(valor) => setD({ ...d, valor })} required /></Campo><Campo rotulo="Vencimento" classe="c4"><Texto type="date" valor={d.vencimento} aoMudar={(vencimento) => setD({ ...d, vencimento })} /></Campo><Campo rotulo="Parcelas" classe="c4"><Numero casas={0} valor={d.parcelas} aoMudar={(v) => setD({ ...d, parcelas: v || 1 })} disabled={d.recorrente || !!d.codigo_barras} /></Campo>
        <Marcar valor={d.recorrente} aoMudar={(recorrente) => setD({ ...d, recorrente, parcelas: 1 })} dica="Ao pagar, a do mês seguinte aparece sozinha.">Repete todo mês</Marcar></div>
    </JanelaForm>
  );
}
function Baixar({ x, aoFechar }: { x: any; aoFechar: () => void }) {
  const [d, setD] = useState({ principal: x.saldo as number, juros: 0, desconto: 0, forma: 'pix', data: hojeIso(), do_caixa: false });
  const g = useGravar(x.tipo === 'pagar' ? 'Conta paga.' : 'Conta recebida.', aoFechar);
  return (
    <JanelaForm titulo={x.descricao} aoFechar={aoFechar} gravando={g.isPending} botao={`${x.tipo === 'pagar' ? 'Pagar' : 'Receber'} ${reais(d.principal + d.juros)}`} aoGravar={() => g.mutate(['POST', `/titulos/${x.id}/baixar`, d])}>
      <div className="form"><Campo rotulo="Valor da conta" classe="c4" dica={`Saldo: ${reais(x.saldo)}`}><Numero valor={d.principal} aoMudar={(v) => setD({ ...d, principal: v ?? 0 })} /></Campo><Campo rotulo="Juros e multa" classe="c4"><Numero valor={d.juros} aoMudar={(v) => setD({ ...d, juros: v ?? 0 })} /></Campo><Campo rotulo="Desconto obtido" classe="c4"><Numero valor={d.desconto} aoMudar={(v) => setD({ ...d, desconto: v ?? 0 })} /></Campo><Campo rotulo="Como" classe="c6"><Lista valor={d.forma} aoMudar={(forma) => setD({ ...d, forma })} opcoes={FORMAS_CONTA.map((f) => [f, nomeForma(f)])} /></Campo><Campo rotulo="Data" classe="c6"><Texto type="date" max={hojeIso()} valor={d.data} aoMudar={(data) => setD({ ...d, data })} /></Campo><Marcar valor={d.do_caixa} aoMudar={(do_caixa) => setD({ ...d, do_caixa })} dica="Lança a movimentação no seu caixa aberto.">{x.tipo === 'pagar' ? 'Saiu da gaveta do caixa' : 'Entrou no caixa'}</Marcar></div>
    </JanelaForm>
  );
}

/** Livro-caixa: o dinheiro que entrou e saiu de verdade, na gaveta ou no banco. */
function Movimento() {
  const [p, setP] = useState(periodoPadrao('mes'));
  const q = useDados<{ linhas: any[]; entrou: number; saiu: number }>(`/financeiro/movimento${consulta(p)}`);
  const d = q.data;
  const oque = (x: any) => ({ venda: `${x.n} ${x.n === 1 ? 'venda' : 'vendas'}`, recebimento: x.descricao ?? `${x.n} ${x.n === 1 ? 'recebimento' : 'recebimentos'} de contas de clientes`, cancelamento: 'Vendas canceladas', devolucao: 'Devoluções a clientes', pagamento: x.descricao ?? 'Conta paga' } as Record<string, string>)[x.tipo] ?? x.tipo;
  return <><div className="linha entre nao-imprime"><Periodo valor={p} aoMudar={setP} />{d && <div className="linha"><button className="bt" onClick={() => window.print()}><Printer size={16} />Imprimir</button><button className="bt" onClick={() => baixarArquivo(`entradas-e-saidas-${p.de}-${p.ate}.csv`, paraCsv([['Dia', 'O que foi', 'De ou para', 'Forma', 'Valor'], ...d.linhas.map((x) => [dataBr(x.dia), oque(x), x.pessoa, nomeForma(x.forma), (x.valor / 100).toFixed(2).replace('.', ',')])]))}><Download size={16} />Abrir no Excel</button></div>}</div>
    <Estado q={q}>{d && <><div className="grade"><div className="cartao dado"><span className="fraco">Entrou</span><b className="num bom">{reais(d.entrou)}</b></div><div className="cartao dado"><span className="fraco">Saiu</span><b className="num">{reais(d.saiu)}</b></div><div className="cartao dado"><span className="fraco">Ficou</span><b className={`num ${d.entrou < d.saiu ? 'ruim' : ''}`}>{reais(d.entrou - d.saiu)}</b></div></div>
      <section className="cartao rolagem">{d.linhas.length ? <table><thead><tr><th>Dia</th><th>O que foi</th><th>De ou para</th><th>Forma</th><th className="dir">Entrou</th><th className="dir">Saiu</th></tr></thead><tbody>{d.linhas.map((x, i) => <tr key={i}><td className="num">{x.dia !== d.linhas[i - 1]?.dia && dataBr(x.dia)}</td><td>{oque(x)}</td><td>{x.pessoa}</td><td>{nomeForma(x.forma)}</td><td className="dir num">{x.valor > 0 && reais(x.valor)}</td><td className="dir num">{x.valor < 0 && reais(-x.valor)}</td></tr>)}</tbody></table> : <Vazio>Sem dinheiro entrando ou saindo neste período.</Vazio>}</section>
      <p className="fraco mini">Venda a prazo aparece só no dia em que o cliente paga. Cartão aparece no dia da venda, pelo valor cheio, antes da taxa da maquininha. Sangria e suprimento não contam: o dinheiro só muda de lugar.</p></>}</Estado></>;
}

function Fluxo() {
  const [dias, setDias] = useState<'30' | '7' | '60' | '90'>('30');
  const q = useDados<any[]>(`/financeiro/fluxo?dias=${dias}`);
  const e = q.data?.reduce((s, x) => s + x.entra, 0) ?? 0;
  const s = q.data?.reduce((a, x) => a + x.sai, 0) ?? 0;
  const pior = q.data?.length ? q.data.reduce((a, b) => (b.saldo < a.saldo ? b : a)) : null;
  return <><div className="linha entre"><Segmento valor={dias} aoMudar={setDias} opcoes={[['7', '7 dias'], ['30', '30 dias'], ['60', '60 dias'], ['90', '90 dias']]} /><p className="fraco">Só o que já está lançado, sem contar as próximas vendas à vista.</p></div>
    <Estado q={q}><div className="grade"><div className="cartao dado"><span className="fraco">A receber</span><b className="num bom">{reais(e)}</b></div><div className="cartao dado"><span className="fraco">A pagar</span><b className="num">{reais(s)}</b></div><div className="cartao dado"><span className="fraco">Diferença</span><b className={`num ${e < s ? 'ruim' : ''}`}>{reais(e - s)}</b></div></div>
      {pior && pior.saldo < 0 && <Faixa tipo="alerta">O ponto mais apertado é {dataBr(pior.dia)}. Até lá você precisa de {reais(-pior.saldo)} em vendas à vista ou dinheiro guardado.</Faixa>}
      <section className="cartao rolagem">{q.data?.length ? <table><thead><tr><th>Dia</th><th className="dir">Entra</th><th className="dir">Sai</th><th className="dir">Acumulado</th></tr></thead><tbody>{q.data.map((x) => <tr key={x.dia}><td className="num">{dataBr(x.dia)}{x.dia === hojeIso() && <span className="fraco"> (inclui atrasados)</span>}</td><td className="dir num">{x.entra ? reais(x.entra) : ''}</td><td className="dir num">{x.sai ? reais(x.sai) : ''}</td><td className={`dir num forte ${x.saldo < 0 ? 'ruim' : ''}`}>{reais(x.saldo)}</td></tr>)}</tbody></table> : <Vazio>Nada previsto neste prazo.</Vazio>}</section></Estado></>;
}

function Resultado() {
  // Mês inteiro: contas que ainda vencem neste mês também entram.
  const [p, setP] = useState(() => { const { de } = periodoPadrao('mes'); return { de, ate: somaDias(somaMeses(de, 1), -1) }; });
  const q = useDados<any>(`/financeiro/resultado${consulta(p)}`);
  const d = q.data;
  const L = ({ n, v, c = '', menos }: { n: React.ReactNode; v: number; c?: string; menos?: boolean }) => <div className={c}><span>{n}</span><span>{menos && v > 0 ? '−' : ''}{reais(v)}</span></div>;
  return <><Periodo valor={p} aoMudar={setP} /><Estado q={q}>{d && <div className="grade dois"><Cartao titulo="Sobrou ou faltou?"><div className="lista-def num">
    <L n={`Vendas (${d.vendas})`} v={d.bruto} /><L n="Descontos" v={d.desconto} c="sub" menos /><L n="Devoluções" v={d.devolvido} c="sub" menos /><L n="Vendas líquidas" v={d.liquida} c="total" /><L n="Custo da mercadoria" v={d.custo} c="sub" menos /><L n={`Lucro bruto${d.liquida ? ` (${pct(Math.round((d.lucro_bruto / d.liquida) * 1000) * 10)})` : ''}`} v={d.lucro_bruto} c="total" />
    <L n="Taxas de cartão (estimadas)" v={d.taxas} c="sub" menos /><L n={d.impostos_estimados ? 'Impostos (estimados)' : 'Impostos'} v={d.impostos} c="sub" menos /><L n="Perdas de estoque" v={d.perdas} c="sub" menos />{d.despesas.map((x: any) => <L key={x.nome} n={x.nome} v={x.valor} c="sub" menos />)}{d.juros_recebidos > 0 && <L n="Juros recebidos" v={d.juros_recebidos} c="sub" />}{d.outras_receitas > 0 && <L n="Outras receitas" v={d.outras_receitas} c="sub" />}
    <div className="total"><span>Resultado</span><span className={d.resultado < 0 ? 'ruim' : 'bom'}>{reais(d.resultado)}</span></div>{d.retiradas > 0 && <L n="Retiradas do dono" v={d.retiradas} c="sub" menos />}</div></Cartao>
    <div className="pilha"><Faixa>As vendas contam no dia em que foram feitas, inclusive as a prazo. As despesas contam no mês do vencimento. A compra de mercadoria não aparece como despesa: ela vira custo quando o produto é vendido.</Faixa>{d.impostos_estimados && d.impostos === 0 && <Faixa tipo="alerta">Os impostos não estão no cálculo. Lance o DAS como conta a pagar ou informe a alíquota em Configurações.</Faixa>}</div></div>}</Estado></>;
}

/* ---------- Caixa ---------- */
export function Caixas() {
  const pode = usePode();
  const meu = useDados<any>('/caixa');
  const [p, setP] = useState(periodoPadrao('30d'));
  const lista = useDados<any[]>(`/caixas${consulta(p)}`);
  const [tela, setTela] = useState<null | 'abrir' | 'sangria' | 'suprimento' | 'fechar' | 'parcial'>(null);
  const [ver, setVer] = useState<{ caixa: number; conferencia?: number | null } | null>(null);
  const aguardando = useAvisos()?.a_aceitar ?? 0;
  const hojePagar = useDados<any>('/painel').data?.boletos_hoje ?? 0;
  const c = meu.data?.aberto;
  const deAntes = c && c.aberto_em.slice(0, 10) < hojeIso();
  return (
    <Pagina titulo="Caixa" acoes={pode('caixa.operar') && !!meu.data && !c?.de_outro && (c ? <><button className="bt" onClick={() => setTela('sangria')}><ArrowUpFromLine size={16} />Sangria</button><button className="bt" onClick={() => setTela('suprimento')}><ArrowDownToLine size={16} />Suprimento</button><button className="bt" onClick={() => setTela('parcial')}><ClipboardCheck size={16} />Fechamento parcial</button><button className="bt pri" onClick={() => setTela('fechar')}><Lock size={16} />Fechar caixa</button></> : <button className="bt pri" onClick={() => setTela('abrir')}>Abrir caixa</button>)}>
      {pode('contas.boletos') && hojePagar > 0 && <Faixa tipo="alerta">{hojePagar === 1 ? '1 boleto de empresa para pagar hoje.' : `${hojePagar} boletos de empresas para pagar hoje.`} <Link to="/pagar">Ver boletos</Link></Faixa>}
      {deAntes && <Faixa tipo="alerta">Este caixa está aberto desde {dataBr(c.aberto_em)}. Feche e abra um novo para cada dia ter o seu fechamento.</Faixa>}
      <Estado q={meu}>{c?.de_outro ? <Faixa>O caixa está aberto por <b>{c.operador}</b> desde {dataHoraBr(c.aberto_em)}. Só pode haver um caixa aberto por vez: quem abriu é quem fecha.</Faixa> : c ? <Cartao titulo={`Caixa de ${c.operador}, aberto em ${dataHoraBr(c.aberto_em)}`}><div className="pilha"><ResumoCaixa c={c} />
        {c.conferencias.length > 0 && <div className="linha"><span className="fraco">Conferências deste caixa:</span>{c.conferencias.map((x: any) => <button key={x.id} className="bt p num" onClick={() => setVer({ caixa: c.id, conferencia: x.id })}>{x.quando.slice(11, 16)}, {x.diferenca ? `diferença de ${reais(x.diferenca)}` : 'certo'}</button>)}</div>}</div></Cartao> : pode('caixa.operar') && <Faixa tipo={meu.data?.espera ? 'alerta' : 'info'}>O caixa está fechado. {meu.data?.espera ? `${meu.data.espera.n === 1 ? 'Há 1 venda feita' : `Há ${meu.data.espera.n} vendas feitas`} sem caixa aberto, de ${reais(meu.data.espera.total)}. Ao abrir, ${meu.data.espera.n === 1 ? 'ela entra' : 'elas entram'} nele.` : 'Abra para começar o dia.'}</Faixa>}</Estado>
      <Cartao titulo={pode('caixa.ver_todos') ? 'Todos os caixas' : 'Seus caixas'} dentro={false} acoes={<Periodo valor={p} aoMudar={setP} />}><div className="rolagem">{lista.data?.length ? <table><thead><tr><th>Operador</th><th>Abertura</th><th>Fechamento</th><th className="dir">Vendas</th><th className="dir">Diferença</th></tr></thead><tbody>{lista.data.map((x) => { const abre = x.fechado_em || pode('caixa.ver_todos'); return <tr key={x.id} className={abre ? 'toca' : ''} onClick={() => abre && setVer({ caixa: x.id })}><td className="forte">{x.operador}</td><td className="num">{dataHoraBr(x.aberto_em)}</td><td className="num">{x.fechado_em ? dataHoraBr(x.fechado_em) : <span className="selo info">Aberto</span>}</td><td className="dir num">{x.vendas !== null && reais(x.vendas)}</td><td className={`dir num ${x.diferenca < 0 ? 'ruim forte' : x.diferenca > 0 ? 'alerta forte' : ''}`}>{x.fechado_em && (x.diferenca ? reais(x.diferenca) : 'Certo')}</td></tr>; })}</tbody></table> : <Vazio>Nenhum caixa neste período.</Vazio>}</div></Cartao>
      {tela === 'abrir' && <AbrirCaixa aoFechar={() => setTela(null)} aoAbrir={() => { void meu.refetch(); void lista.refetch(); setTela(null); }} />}
      {(tela === 'sangria' || tela === 'suprimento') && <MovCaixa tipo={tela} aoFechar={() => setTela(null)} />}
      {(tela === 'fechar' || tela === 'parcial') && c && <ContarCaixa c={c} parcial={tela === 'parcial'} aguardando={aguardando} aoFechar={() => setTela(null)} aoFeito={(caixa, conferencia) => { setTela(null); setVer({ caixa, conferencia }); }} />}
      {ver && <VerRelatorio key={ver.conferencia} {...ver} corrigir={!!c && ver.caixa === c.id} aoConferir={(conferencia) => setVer({ caixa: ver.caixa, conferencia })} aoFechar={() => setVer(null)} />}
    </Pagina>
  );
}
function ResumoCaixa({ c }: { c: any }) {
  if (!c.esperado) return <div className="pilha"><p>{c.vendas.n} {c.vendas.n === 1 ? 'venda feita' : 'vendas feitas'}. Fundo de troco: {reais(c.abertura)}.</p>{c.movimentos.map((m: any) => <div key={m.id} className="linha entre"><span>{TIPO_MOV[m.tipo]}: {m.obs}</span><span className="num">{reais(m.valor)}</span></div>)}<p className="fraco mini">Os valores aparecem depois que você contar a gaveta, no fechamento parcial ou no fim do dia.</p></div>;
  return <div className="grade dois"><table><thead><tr><th>Forma</th><th className="dir">No sistema</th></tr></thead><tbody>{Object.entries(c.esperado).map(([f, v]) => <tr key={f}><td>{nomeForma(f)}{f === 'dinheiro' && <div className="mini fraco num">com {reais(c.abertura)} de troco</div>}</td><td className="dir num">{reais(v as number)}</td></tr>)}</tbody></table>
    <div className="lista-def num">{c.tipos.map((t: any) => <div key={t.tipo + t.forma}><span>{TIPO_MOV[t.tipo] ?? t.tipo} em {nomeForma(t.forma).toLowerCase()}</span><span>{reais(t.valor)}</span></div>)}{!c.tipos.length && <p className="fraco">Sem movimento ainda.</p>}</div></div>;
}
function MovCaixa({ tipo, aoFechar }: { tipo: 'sangria' | 'suprimento'; aoFechar: () => void }) {
  const [v, setV] = useState<number | null>(null);
  const [motivo, setMotivo] = useState('');
  const [mais, setMais] = useState('');
  const outro = motivo === 'outro';
  const g = useGravar('Lançado no caixa.', aoFechar);
  return <JanelaForm titulo={tipo === 'sangria' ? 'Tirar dinheiro do caixa (sangria)' : 'Colocar dinheiro no caixa (suprimento)'} aoFechar={aoFechar} gravando={g.isPending} botao="Lançar" aoGravar={() => { if (!motivo) return avisarErro('Escolha o motivo.'); if (outro && mais.trim().length < 4) return avisarErro('Escreva o motivo.'); g.mutate(['POST', '/caixa/movimento', { tipo, valor: v ?? 0, obs: outro ? mais.trim() : mais.trim() ? `${motivo}: ${mais.trim()}` : motivo }]); }}><div className="pilha"><Campo rotulo="Valor"><Numero valor={v} aoMudar={setV} className="grande" required /></Campo><Campo rotulo="Motivo"><Lista vazio="Escolha" valor={motivo} aoMudar={setMotivo} opcoes={[...MOTIVOS_CAIXA[tipo].map((m) => [m, m] as const), ['outro', 'Outro motivo']]} /></Campo><Campo rotulo={outro ? 'Qual motivo' : 'Detalhe (opcional)'}><Texto valor={mais} aoMudar={setMais} required={outro} placeholder={tipo === 'sangria' ? 'Conta de água, nome de quem recebeu' : 'De onde veio'} /></Campo></div></JanelaForm>;
}
