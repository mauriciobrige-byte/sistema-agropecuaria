import { ArrowLeft, Download, Printer } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { dataBr, dataHoraBr, pct, reais } from '../../../shared/numeros.ts';
import { Abas, Campo, Cartao, Estado, hojeIso, JanelaForm, Lista, Numero, Pagina, type Per, Periodo, periodoPadrao, Segmento, Texto, useDados, useGravar, Vazio } from '../componentes/base.tsx';
import { Colunas } from '../componentes/graficos-comparar.tsx';
import { baixarArquivo, consulta, paraCsv } from '../lib/api.ts';
import { usePode, useSessao } from '../lib/sessao.tsx';

const MES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
type M = { mes: string; n: number; total: number; lucro: number | null };
type Medida = 'total' | 'n' | 'ticket' | 'lucro';
const MEDIDAS: Record<Medida, string> = { total: 'Vendas em R$', n: 'Atendimentos', ticket: 'Ticket médio', lucro: 'Lucro bruto' };
const de = (m: Pick<M, 'n' | 'total' | 'lucro'> | undefined | null, k: Medida): number | null => (!m || !m.n ? null : k === 'ticket' ? Math.round(m.total / m.n) : m[k]);
/** Variação em centésimos de %. Sem base para comparar, não há percentual. */
const varia = (a: number | null, b: number | null) => (a === null || !b || b < 0 ? null : Math.round(((a - b) / b) * 10_000));
const Var = ({ v }: { v: number | null }) => (v === null ? <span className="fraco">–</span> : <span className={`num forte ${v >= 0 ? 'bom' : 'ruim'}`}>{v >= 0 ? '▲ +' : '▼ −'}{pct(Math.round(Math.abs(v) / 10) * 10)}</span>);
const Acoes = ({ aoBaixar }: { aoBaixar: () => void }) => <span className="linha nao-imprime"><button className="bt" onClick={() => window.print()}><Printer size={16} />Imprimir</button><button className="bt" onClick={aoBaixar}><Download size={16} />Abrir no Excel</button></span>;
const planilha = (v: number | null | undefined) => (v === null || v === undefined ? '' : (v / 100).toFixed(2).replace('.', ','));

export function Comparar() {
  const [visao, setVisao] = useState<'mes' | 'ano'>('mes');
  const [k, setK] = useState<Medida>('total');
  const [f, setF] = useState({ vendedor: '', categoria: '' });
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const q = useDados<any>(`/relatorios/comparar${consulta(f)}`);
  const vs = useDados<any[]>('/vendedores');
  const cats = useDados<any[]>('/categorias');
  const d = q.data;
  const hoje: string = d?.hoje ?? '';
  const atual = hoje.slice(0, 4);
  const meses = new Map<string, M>((d?.meses ?? []).map((m: M) => [m.mes, m]));
  const anos = [...new Set([...(d?.meses ?? []).map((m: M) => m.mes.slice(0, 4)), atual])].filter(Boolean).sort().reverse();
  const anoA = a || atual, anoB = b || String(Number(anoA) - 1);
  const dinheiro = k !== 'n';
  const txt = (v: number | null) => (v === null ? '–' : dinheiro ? reais(v) : v.toLocaleString('pt-BR'));
  const soma = (l: (M | undefined)[]) => l.reduce((s, m) => ({ n: s.n + (m?.n ?? 0), total: s.total + (m?.total ?? 0), lucro: d?.com_lucro ? (s.lucro ?? 0) + (m?.lucro ?? 0) : null }), { n: 0, total: 0, lucro: 0 as number | null });
  const doAno = (ano: string) => soma(MES.map((_, i) => meses.get(`${ano}-${String(i + 1).padStart(2, '0')}`)));
  const linhas = MES.map((nome, i) => {
    const mm = String(i + 1).padStart(2, '0');
    const chave = `${anoA}-${mm}`;
    const parcial = chave === hoje.slice(0, 7);
    const va = de(meses.get(chave), k), vb = de(meses.get(`${anoB}-${mm}`), k);
    const ant = i ? `${anoA}-${String(i).padStart(2, '0')}` : `${Number(anoA) - 1}-12`;
    // Mês corrente: compara com o mesmo trecho, senão pareceria queda até o último dia.
    const justoB = parcial && anoB === String(Number(anoA) - 1) ? de(d.ate_hoje.ano_passado, k) : parcial ? null : vb;
    const justoAnt = parcial ? de(d.ate_hoje.mes_anterior, k) : de(meses.get(ant), k);
    return { chave, nome, i, va, vb, parcial, futuro: chave > hoje.slice(0, 7), dMes: varia(va, justoAnt), dAno: varia(va, justoB) };
  });
  const dosAnos = anos.map((ano) => {
    const ant = String(Number(ano) - 1), parcial = ano === atual;
    return { ano, parcial, s: doAno(ano), v: d ? varia(de(parcial ? d.ate_hoje.ano : doAno(ano), k), de(parcial ? d.ate_hoje.ano_anterior : doAno(ant), k)) : null };
  });
  const dia = Number(hoje.slice(8, 10));
  const h = d?.ate_hoje;
  const tA = doAno(anoA), tB = doAno(anoB);
  const mesmoTrecho = anoA === atual && anoB === String(Number(atual) - 1);
  const baixar = () => baixarArquivo(`comparar-vendas-${visao === 'mes' ? `${anoB}-${anoA}` : 'anos'}.csv`, paraCsv(visao === 'mes'
    ? [['Mês', anoB, anoA, 'Contra o mês anterior (%)', `Contra ${anoB} (%)`], ...linhas.map((l) => [MESES[l.i] + (l.parcial ? ` (até dia ${dia})` : ''), dinheiro ? planilha(l.vb) : l.vb, dinheiro ? planilha(l.va) : l.va, planilha(l.dMes), planilha(l.dAno)])]
    : [['Ano', 'Vendas', 'Atendimentos', 'Ticket médio', ...(d.com_lucro ? ['Lucro bruto'] : []), 'Contra o ano anterior (%)'], ...dosAnos.map((x) => [x.ano, planilha(x.s.total), x.s.n, planilha(de(x.s, 'ticket')), ...(d.com_lucro ? [planilha(x.s.lucro)] : []), planilha(x.v)])]));
  const Dado = ({ nome, m, contra, n }: { nome: string; m: any; contra: any; n: string }) => <div className="cartao dado"><span className="fraco">{nome}</span><b className="num">{txt(de(m, k) ?? (k === 'total' || k === 'n' ? 0 : null))}</b><span className="mini fraco"><Var v={varia(de(m, k), de(contra, k))} /> {de(contra, k) === null ? `Sem vendas ${n}` : <>contra {txt(de(contra, k))} {n}</>}</span></div>;
  return (
    <Pagina titulo="Comparar vendas" sub={[vs.data?.find((v) => String(v.id) === String(f.vendedor))?.nome, cats.data?.find((v) => String(v.id) === String(f.categoria))?.nome].filter(Boolean).join(', ') || 'Mês a mês e ano a ano, em números e em gráfico.'} acoes={d && <Acoes aoBaixar={baixar} />}>
      <div className="linha nao-imprime"><Segmento valor={visao} aoMudar={setVisao} opcoes={[['mes', 'Mês a mês'], ['ano', 'Ano a ano']]} /><Segmento valor={k} aoMudar={setK} opcoes={(['total', 'n', 'ticket', ...(d?.com_lucro ? ['lucro'] : [])] as Medida[]).map((x) => [x, MEDIDAS[x]])} /></div>
      <div className="linha nao-imprime">
        {visao === 'mes' && <><Campo rotulo="Ano"><Lista valor={anoA} aoMudar={(v) => { setA(v); setB(''); }} opcoes={anos.map((x) => [x, x])} /></Campo><Campo rotulo="Comparar com"><Lista valor={anoB} aoMudar={setB} opcoes={[...new Set([...anos, String(Number(anoA) - 1)])].filter((x) => x !== anoA).sort().reverse().map((x) => [x, x])} /></Campo></>}
        <Campo rotulo="Vendedor"><Lista vazio="Todos" valor={f.vendedor} aoMudar={(vendedor) => setF({ ...f, vendedor })} opcoes={(vs.data ?? []).map((v) => [v.id, v.nome])} /></Campo>
        <Campo rotulo="Categoria"><Lista vazio="Todas" valor={f.categoria} aoMudar={(categoria) => setF({ ...f, categoria })} opcoes={(cats.data ?? []).map((v) => [v.id, v.nome])} /></Campo>
      </div>
      <Estado q={q}>{d && <>
        <div className="grade">
          <Dado nome={`${MESES[Number(hoje.slice(5, 7)) - 1]}, até dia ${dia}`} m={h.mes} contra={h.mes_anterior} n="no mesmo trecho do mês passado" />
          <Dado nome="O mesmo mês, contra o ano passado" m={h.mes} contra={h.ano_passado} n={`até ${dataBr(`${Number(atual) - 1}${hoje.slice(4)}`)}`} />
          <Dado nome={`${atual} até hoje`} m={h.ano} contra={h.ano_anterior} n={`no mesmo trecho de ${Number(atual) - 1}`} />
        </div>
        {visao === 'mes' ? <>
          <Cartao titulo={`${MEDIDAS[k]}: ${anoB} e ${anoA}`}><Colunas dinheiro={dinheiro} rotulo={`${MEDIDAS[k]} por mês`} texto={txt} series={[{ nome: anoB, cor: 'var(--sol2)' }, { nome: anoA, cor: 'var(--verde)' }]} grupos={linhas.map((l) => ({ chave: l.chave, nome: l.nome, valores: [l.vb, l.va], obs: l.parcial ? `${anoA} até dia ${dia}` : l.dAno !== null ? `${l.dAno >= 0 ? '+' : '−'}${pct(Math.round(Math.abs(l.dAno) / 10) * 10)} contra ${anoB}` : undefined }))} /></Cartao>
          <section className="cartao rolagem"><table><thead><tr><th>Mês</th><th className="dir">{anoB}</th><th className="dir">{anoA}</th><th className="dir">Contra o mês anterior</th><th className="dir">Contra {anoB}</th></tr></thead>
            <tbody>{linhas.map((l) => <tr key={l.chave}><td>{MESES[l.i]}{l.parcial && <span className="mini fraco"> (até dia {dia}, contra o mesmo trecho)</span>}</td><td className="dir num">{txt(l.vb)}</td><td className="dir num forte">{l.futuro ? '' : txt(l.va)}</td><td className="dir">{l.futuro ? '' : <Var v={l.dMes} />}</td><td className="dir">{l.futuro ? '' : <Var v={l.dAno} />}</td></tr>)}</tbody>
            <tfoot><tr><td>{k === 'ticket' ? 'Média do ano' : 'Ano todo'}</td><td className="dir num">{txt(de(tB, k))}</td><td className="dir num">{txt(de(tA, k))}</td><td /><td className="dir">{anoA !== atual ? <Var v={varia(de(tA, k), de(tB, k))} /> : mesmoTrecho ? <><Var v={varia(de(h.ano, k), de(h.ano_anterior, k))} /><div className="mini fraco">até hoje</div></> : ''}</td></tr></tfoot></table></section>
        </> : <>
          <Cartao titulo={`${MEDIDAS[k]} por ano`}><Colunas dinheiro={dinheiro} rotulo={`${MEDIDAS[k]} por ano`} texto={txt} series={[{ nome: MEDIDAS[k], cor: 'var(--verde)' }]} grupos={[...dosAnos].reverse().map((x) => ({ chave: x.ano, nome: x.parcial ? `${x.ano} (até hoje)` : x.ano, valores: [de(x.s, k)] }))} /></Cartao>
          <section className="cartao rolagem"><table><thead><tr><th>Ano</th><th className="dir">Vendas</th><th className="dir">Atendimentos</th><th className="dir">Ticket médio</th>{d.com_lucro && <th className="dir">Lucro bruto</th>}<th className="dir">{MEDIDAS[k]} contra o ano anterior</th></tr></thead><tbody>{dosAnos.map((x) => <tr key={x.ano}><td className="forte">{x.ano}{x.parcial && <span className="mini fraco"> (até hoje, contra o mesmo trecho)</span>}</td><td className="dir num">{reais(x.s.total)}</td><td className="dir num">{x.s.n.toLocaleString('pt-BR')}</td><td className="dir num">{reais(de(x.s, 'ticket') ?? 0)}</td>{d.com_lucro && <td className="dir num">{reais(x.s.lucro)}</td>}<td className="dir"><Var v={x.v} /></td></tr>)}</tbody></table></section>
        </>}
        <p className="fraco mini">Vendas já sem devoluções e canceladas.{f.categoria && ' Com categoria escolhida, o frete não entra e o atendimento conta uma vez por venda que levou algum produto dela.'}</p>
      </>}</Estado>
    </Pagina>
  );
}

export const Medidor = ({ pct: p }: { pct: number }) => <div className="medidor" role="img" aria-label={`${Math.round(p / 100)}% da meta`}><i className={p >= 10_000 ? 'cheio' : ''} style={{ width: `${Math.min(100, p / 100)}%` }} /></div>;
export const situacaoMeta = (x: { meta: number; falta: number; por_dia: number }) => (!x.meta ? 'Sem meta definida' : !x.falta ? 'Meta batida' : `Faltam ${reais(x.falta)}${x.por_dia ? `, ou ${reais(x.por_dia)} por dia` : ''}`);
export const CartaoMeta = ({ x, titulo }: { x: any; titulo: string }) => <section className="cartao dentro pilha p"><div className="linha entre"><h2>{titulo}</h2><span className="num forte">{reais(x.vendido)}{!!x.meta && ` de ${reais(x.meta)}`}</span></div>{!!x.meta && <Medidor pct={x.pct} />}<span className={x.meta && !x.falta ? 'bom forte' : 'fraco num'}>{situacaoMeta(x)}</span></section>;
function Metas() {
  const pode = usePode();
  const [mes, setMes] = useState(hojeIso().slice(0, 7));
  const q = useDados<any>(`/metas?mes=${mes}`);
  const [m, setM] = useState<any>(null);
  const g = useGravar('Meta salva.', () => setM(null));
  const d = q.data;
  const define = pode('usuarios.gerir') && mes >= hojeIso().slice(0, 7);
  const soma = (k: string) => (d?.linhas ?? []).filter((x: any) => x.meta).reduce((a: number, x: any) => a + x[k], 0);
  return <>
    <div className="linha"><Campo rotulo="Mês"><Texto type="month" valor={mes} aoMudar={(v) => v && setMes(v)} /></Campo></div>
    <Estado q={q}>{d && !d.todos && d.linhas.map((x: any) => <CartaoMeta key={x.id} x={x} titulo={x.meta ? 'Sua meta' : 'Suas vendas'} />)}{d?.todos && <section className="cartao rolagem">{d.linhas.length ? <table><thead><tr><th>Vendedor</th><th className="dir">Meta</th><th className="dir">Vendeu</th><th style={{ minWidth: 150 }}>Andamento</th><th>Situação</th>{define && <th />}</tr></thead><tbody>
      {d.linhas.map((x: any) => <tr key={x.id}><td className="forte">{x.nome}</td><td className="dir num">{x.meta ? reais(x.meta) : ''}</td><td className="dir num">{reais(x.vendido)}</td><td>{!!x.meta && <div className="linha fixa" style={{ gap: 8 }}><Medidor pct={x.pct} /><span className="num">{Math.floor(x.pct / 100)}%</span></div>}</td><td className={x.meta && !x.falta ? 'bom forte' : x.meta ? '' : 'fraco'}>{situacaoMeta(x)}</td>{define && <td className="dir"><button className="bt p" onClick={() => setM(x)}>{x.meta ? 'Mudar meta' : 'Definir meta'}</button></td>}</tr>)}
    </tbody>{d.todos && soma('meta') > 0 && <tfoot><tr><td>Quem tem meta</td><td className="dir num">{reais(soma('meta'))}</td><td className="dir num">{reais(soma('vendido'))}</td><td className="num">{Math.floor((soma('vendido') / soma('meta')) * 100)}%</td><td />{define && <td />}</tr></tfoot>}</table> : <Vazio>Nenhuma meta para mostrar.</Vazio>}</section>}</Estado>
    <p className="fraco mini">Conta igual à comissão: total da venda, sem frete e sem o que foi devolvido. O valor por dia considera os dias que restam, de segunda a sábado.</p>
    {m && <JanelaForm titulo={`Meta de ${m.nome}`} aoFechar={() => setM(null)} gravando={g.isPending} aoGravar={() => g.mutate(['PUT', `/metas/${m.id}`, { mes, valor: m.meta ?? 0 }])}><Campo rotulo="Vender por mês (R$)" dica={`Vale de ${mes.split('-').reverse().join('/')} em diante, até você mudar. Zero tira a meta.`}><Numero valor={m.meta || null} aoMudar={(meta) => setM({ ...m, meta })} className="grande" autoFocus /></Campo></JanelaForm>}
  </>;
}

/** Comissões e metas na mesma tela: a pergunta é uma só, "como cada um está indo". */
export function Comissoes() {
  const [ps, setPs] = useSearchParams();
  const { eu } = useSessao();
  const aba = ps.get('aba') === 'metas' ? 'metas' : 'comissoes';
  const abas = <div className="nao-imprime"><Abas valor={aba} aoMudar={(v) => setPs(v === 'metas' ? { aba: v } : {})} opcoes={eu.permissoes.includes('relatorios.ver') ? [['comissoes', 'Comissões'], ['metas', 'Metas']] : [['comissoes', 'Minha comissão'], ['metas', 'Minha meta']]} /></div>;
  return aba === 'metas' ? <Pagina titulo="Comissões e metas">{abas}<Metas /></Pagina> : <ListaComissoes abas={abas} />;
}
function ListaComissoes({ abas }: { abas: ReactNode }) {
  const { eu } = useSessao();
  const [p, setP] = useState<Per>(periodoPadrao('mes'));
  const q = useDados<{ todos: boolean; linhas: any[] }>(`/comissoes${consulta(p)}`);
  const [ver, setVer] = useState<number | null>(null);
  const d = q.data;
  const s = (k: string) => (d?.linhas ?? []).reduce((a, x) => a + x[k], 0);
  return (
    <Pagina titulo="Comissões e metas" sub={`De ${dataBr(p.de)} a ${dataBr(p.ate)}`} acoes={!ver && d?.todos && d.linhas.length > 0 && <Acoes aoBaixar={() => baixarArquivo(`comissoes-${p.de}-${p.ate}.csv`, paraCsv([['Vendedor', 'Vendas', 'Total vendido', 'A receber dos clientes', 'Comissão média (%)', 'Comissão'], ...d.linhas.map((x) => [x.nome, x.n, planilha(x.total), planilha(x.em_aberto), planilha(x.pct), planilha(x.comissao)])]))} />}>
      {abas}
      <div className="nao-imprime linha">{ver && <button className="bt" onClick={() => setVer(null)}><ArrowLeft size={16} />Todos</button>}<Periodo valor={p} aoMudar={setP} /></div>
      <Estado q={q}>{d && (ver ? <Detalhe id={ver} p={p} /> : d.todos ? <section className="cartao rolagem">{d.linhas.length ? <table><thead><tr><th>Vendedor</th><th className="dir">Vendas</th><th className="dir">Total vendido</th><th className="dir">A receber dos clientes</th><th className="dir">Comissão</th><th className="dir">A pagar</th></tr></thead><tbody>{d.linhas.map((x) => <tr key={x.id} className="toca" onClick={() => setVer(x.id)}><td><button className="bt leve p" style={{ margin: '-4px -10px', color: 'var(--verde)' }} onClick={(e) => { e.stopPropagation(); setVer(x.id); }}>{x.nome}</button></td><td className="dir num">{x.n}</td><td className="dir num">{reais(x.total)}</td><td className="dir num">{x.em_aberto ? reais(x.em_aberto) : ''}</td><td className="dir num">{pct(Math.round(x.pct / 10) * 10)}</td><td className="dir num forte">{reais(x.comissao)}</td></tr>)}</tbody><tfoot><tr><td>Total</td><td className="dir num">{s('n')}</td><td className="dir num">{reais(s('total'))}</td><td className="dir num">{reais(s('em_aberto'))}</td><td /><td className="dir num">{reais(s('comissao'))}</td></tr></tfoot></table> : <Vazio>Nenhuma venda neste período.</Vazio>}</section>
        : <Detalhe id={eu.id} p={p} />)}</Estado>
      <p className="fraco mini">Conta sobre o total da venda, sem frete e sem o que foi devolvido. O percentual é o que a pessoa tinha no dia da venda: mudar em Usuários só vale para as próximas. A coluna “A receber” mostra quanto dessas vendas o cliente ainda não pagou.</p>
    </Pagina>
  );
}
function Detalhe({ id, p }: { id: number; p: Per }) {
  const q = useDados<any>(`/comissoes/${id}${consulta(p)}`, { manter: false });
  const d = q.data;
  const r = d?.resumo;
  return (
    <Estado q={q}>{d && <div className="pilha">
      <div className="linha entre"><div><h2>{d.nome}</h2><span className="fraco">Hoje recebe {pct(d.comissao)} de comissão</span></div>{r && <Acoes aoBaixar={() => baixarArquivo(`comissao-${d.nome}-${p.de}-${p.ate}.csv`, paraCsv([['Venda', 'Data', 'Cliente', 'Base', 'Percentual', 'Comissão'], ...d.vendas.map((v: any) => [v.id, dataHoraBr(v.concluida_em), v.cliente, planilha(v.base), planilha(v.pct), planilha(v.comissao)])]))} />}</div>
      {r ? <><div className="grade"><div className="cartao dado"><span className="fraco">Comissão</span><b className="num">{reais(r.comissao)}</b></div><div className="cartao dado"><span className="fraco">Vendeu</span><b className="num">{reais(r.total)}</b><span className="mini fraco">em {r.n} {r.n === 1 ? 'venda' : 'vendas'}</span></div></div>
        <div className="cartao rolagem"><table><thead><tr><th>Venda</th><th>Quando</th><th>Cliente</th><th className="dir">Base</th><th className="dir">%</th><th className="dir">Comissão</th></tr></thead><tbody>{d.vendas.map((v: any) => <tr key={v.id}><td><Link to={`/vendas/${v.id}`}>{v.id}</Link></td><td className="num">{dataHoraBr(v.concluida_em)}</td><td>{v.cliente}{v.em_aberto > 0 && <div className="mini alerta">Falta receber {reais(v.em_aberto)}</div>}</td><td className="dir num">{reais(v.base)}</td><td className="dir num">{pct(v.pct ?? 0)}</td><td className="dir num forte">{reais(v.comissao)}</td></tr>)}</tbody></table></div></> : <Vazio>Nenhuma venda neste período.</Vazio>}
    </div>}</Estado>
  );
}
