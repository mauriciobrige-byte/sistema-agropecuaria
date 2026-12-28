import { Printer } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import { dataBr, dataHoraBr, reais, somaDias } from '../../../shared/numeros.ts';
import { ehPrazo, nomeForma } from '../../../shared/regras.ts';
import { Campo, Estado, Faixa, hojeIso, Janela, JanelaForm, Numero, Pagina, Tabela, Texto, useDados, useGravar } from '../componentes/base.tsx';
import { imprimir } from '../lib/api.ts';
import { VendasDoCaixa } from './Corrigir.tsx';

export const TIPO_MOV: Record<string, string> = { venda: 'Vendas', recebimento: 'Conta de cliente recebida', sangria: 'Sangrias', suprimento: 'Suprimentos', devolucao: 'Devoluções', cancelamento: 'Cancelamentos', troca: 'Trocas de pagamento', pagamento: 'Contas pagas' };
const UM: Record<string, string> = { venda: 'Venda', recebimento: 'Conta de cliente recebida', sangria: 'Sangria', suprimento: 'Suprimento', devolucao: 'Devolução', cancelamento: 'Cancelamento', troca: 'Troca de pagamento', pagamento: 'Conta paga' };
export const semContagem = (f: string) => ehPrazo(f) || f === 'vale';
const Certo = ({ v }: { v: number }) => <span className={v ? 'ruim forte' : 'bom'}>{v === 0 ? 'Certo' : `${v < 0 ? 'Falta' : 'Sobra'} ${reais(Math.abs(v))}`}</span>;
const hora = (q: string, dia: boolean) => (dia ? q.slice(11, 16) : dataHoraBr(q));

function Parte({ titulo, vazio, children }: { titulo: string; vazio?: string | false; children: ReactNode }) {
  return <section className="cartao"><header><h2>{titulo}</h2></header>{vazio ? <p className="fraco" style={{ padding: '12px 18px' }}>{vazio}</p> : <Tabela>{children}</Tabela>}</section>;
}

/** O mesmo relatório serve para a tela e para o papel: um caixa (parcial ou fechado) ou o dia inteiro da loja. */
export function RelatorioMovimento({ r, papel, depois }: { r: any; papel?: boolean; /** Logo abaixo da conferência da gaveta. */ depois?: ReactNode }) {
  const V = ({ id }: { id: number }) => (papel ? <>{id}</> : <Link to={`/vendas/${id}`}>{id}</Link>);
  const cx = r.caixa;
  const mesmoDia = r.de.slice(0, 10) === r.ate.slice(0, 10);
  const soma = (l: any[], k: string) => l.reduce((s, x) => s + x[k], 0);
  const fiadoRecebido = soma(r.tipos.filter((t: any) => t.tipo === 'recebimento'), 'valor');
  const formas: string[] = cx ? [...new Set(['dinheiro', ...Object.keys(cx.esperado ?? {}), ...Object.keys(cx.contagem ?? {})])] : [];
  const dado = (nome: string, v: ReactNode, dica?: ReactNode) => <div className="cartao dado"><span className="fraco">{nome}</span><b className="num">{v}</b>{dica && <span className="mini fraco">{dica}</span>}</div>;
  return (
    <div className="pilha relato">
      <div className="grade">
        {dado('Vendas', reais(r.vendas.total), `${r.vendas.n} ${r.vendas.n === 1 ? 'venda' : 'vendas'}, média de ${reais(r.vendas.n ? r.vendas.total / r.vendas.n : 0)}${r.vendas.desconto ? `. Descontos: ${reais(r.vendas.desconto)}` : ''}`)}
        {dado('Vendido a prazo', reais(soma(r.prazo, 'valor')), `${r.prazo.length} ${r.prazo.length === 1 ? 'venda' : 'vendas'}`)}
        {dado('Conta de cliente recebida', reais(fiadoRecebido))}
        {dado('Cancelado', reais(soma(r.canceladas, 'total')), `${r.canceladas.length} ${r.canceladas.length === 1 ? 'venda' : 'vendas'}${r.recusadas ? `, mais ${r.recusadas} ${r.recusadas === 1 ? 'recusada' : 'recusadas'} antes de entrar` : ''}`)}
      </div>
      {cx && <Parte titulo="Conferência da gaveta">
        <table><thead><tr><th>Forma</th><th className="dir">No sistema</th>{cx.contagem && <><th className="dir">Contado</th><th className="dir">Diferença</th></>}</tr></thead><tbody>
          {formas.filter((f) => !semContagem(f)).map((f) => { const e = cx.esperado?.[f] ?? 0; const n = cx.contagem?.[f]; const contou = n !== undefined || r.tipo === 'fechamento'; return <tr key={f}><td>{nomeForma(f)}{f === 'dinheiro' && <div className="mini fraco num">já com {reais(cx.abertura)} de troco da abertura</div>}</td><td className="dir num">{reais(e)}</td>{cx.contagem && <><td className="dir num">{contou ? reais(n ?? 0) : <span className="fraco">Não contado</span>}</td><td className="dir num">{contou && <Certo v={(n ?? 0) - e} />}</td></>}</tr>; })}
        </tbody>{cx.contagem && cx.diferenca !== null && <tfoot><tr><td colSpan={3}>Diferença total</td><td className="dir num"><Certo v={cx.diferenca} /></td></tr></tfoot>}</table>
        {cx.obs && <p style={{ padding: '10px 18px' }}>{cx.obs}</p>}
      </Parte>}
      {depois}
      {r.caixas && <Parte titulo="Caixas do dia" vazio={!r.caixas.length && 'Nenhum caixa foi aberto.'}><table><thead><tr><th>Quem</th><th>Abriu</th><th>Fechou</th><th className="dir">Troco</th><th className="dir">Diferença</th></tr></thead><tbody>{r.caixas.map((c: any) => <tr key={c.id}><td className="forte">{c.operador}{c.obs && <div className="mini fraco">{c.obs}</div>}</td><td className="num">{dataHoraBr(c.aberto_em)}</td><td className="num">{c.fechado_em ? dataHoraBr(c.fechado_em) : <span className="selo alerta">Ainda aberto</span>}</td><td className="dir num">{reais(c.abertura)}</td><td className="dir num">{c.fechado_em && <Certo v={c.diferenca ?? 0} />}</td></tr>)}</tbody></table></Parte>}
      <Parte titulo="Vendas a prazo" vazio={!r.prazo.length && 'Nenhuma venda a prazo.'}><table><thead><tr><th>Venda</th><th>Cliente</th><th>Vendedor</th><th>Vencimentos</th><th className="dir">A prazo</th></tr></thead><tbody>
        {r.prazo.map((v: any) => <tr key={v.id}><td><V id={v.id} /></td><td><b>{v.cliente}</b>{v.retirado_por && <div className="mini fraco">Retirado por {v.retirado_por}</div>}</td><td>{v.vendedor}{v.formas && <div className="mini fraco">{v.formas.split(',').map(nomeForma).join(' e ')}</div>}</td><td className="num">{v.parcelas.map((p: any) => <div key={p.parcela}>{dataBr(p.vencimento)}{v.parcelas.length > 1 && `: ${reais(p.valor)}`}</div>)}</td><td className="dir num forte">{reais(v.valor)}{v.valor < v.total && <div className="mini fraco">de {reais(v.total)}</div>}</td></tr>)}
      </tbody><tfoot><tr><td colSpan={4}>Total a prazo</td><td className="dir num">{reais(soma(r.prazo, 'valor'))}</td></tr></tfoot></table></Parte>
      <Parte titulo="Cancelamentos" vazio={!r.canceladas.length && 'Nenhuma venda cancelada.'}><table><thead><tr><th>Venda</th><th>Cancelada</th><th>Cliente e vendedor</th><th>Motivo</th><th className="dir">Valor</th></tr></thead><tbody>
        {r.canceladas.map((v: any) => <tr key={v.id}><td><V id={v.id} /></td><td className="num">{dataHoraBr(v.cancelada_em)}<div className="mini fraco">vendida {dataHoraBr(v.concluida_em)}</div></td><td>{v.cliente ?? 'Não identificado'}<div className="mini fraco">{v.vendedor}</div></td><td>{v.motivo}<div className="mini fraco">por {v.cancelou}{v.autorizou && v.autorizou !== v.cancelou && `, liberado por ${v.autorizou}`}</div></td><td className="dir num forte">{reais(v.total)}</td></tr>)}
      </tbody></table></Parte>
      <div className="grade dois">
        <Parte titulo="Vendas por forma de pagamento" vazio={!r.formas.length && 'Nenhuma venda.'}><table><tbody>{r.formas.map((f: any) => <tr key={f.forma}><td>{nomeForma(f.forma)} <span className="fraco mini">{f.n}</span></td><td className="dir num">{reais(f.valor)}</td></tr>)}</tbody></table></Parte>
        <Parte titulo="Vendas por vendedor" vazio={!r.vendedores.length && 'Nenhuma venda.'}><table><tbody>{r.vendedores.map((f: any) => <tr key={f.nome}><td>{f.nome} <span className="fraco mini">{f.n}</span></td><td className="dir num">{reais(f.total)}</td></tr>)}</tbody></table></Parte>
      </div>
      {(r.devolucoes.length > 0 || r.trocas.length > 0 || r.pagamentos?.length > 0) && <Parte titulo="Devoluções e trocas"><table><tbody>
        {r.devolucoes.map((d: any, i: number) => <tr key={`d${i}`}><td className="num">{hora(d.quando, mesmoDia)}</td><td>Devolução da venda <V id={d.venda_id} />{d.cliente && `, ${d.cliente}`}<div className="mini fraco">{d.motivo}</div></td><td className="dir num">{reais(d.total)}</td></tr>)}
        {r.pagamentos?.map((t: any, i: number) => <tr key={`p${i}`}><td className="num">{hora(t.quando, mesmoDia)}</td><td>Venda <V id={t.venda_id} />: pagamento trocado de {t.de} para {t.para}<div className="mini fraco">{t.motivo}, por {t.usuario}</div></td><td /></tr>)}
        {r.trocas.map((t: any, i: number) => <tr key={`t${i}`}><td className="num">{hora(t.quando, mesmoDia)}</td><td>Venda <V id={t.venda_id} /> passou de {t.de} para {t.para}<div className="mini fraco">por {t.usuario}</div></td><td /></tr>)}
      </tbody></table></Parte>}
      {r.banco?.length > 0 && <Parte titulo="Contas pagas e recebidas fora do caixa"><table><tbody>{r.banco.map((b: any, i: number) => <tr key={i}><td>{b.tipo === 'pagar' ? 'Pago' : 'Recebido'}: {b.descricao} {b.parcela}{b.pessoa && <div className="mini fraco">{b.pessoa}</div>}</td><td>{nomeForma(b.forma)}</td><td className="dir num">{b.tipo === 'pagar' ? '−' : ''}{reais(b.valor)}</td></tr>)}</tbody></table></Parte>}
      {r.alteracoes && ([['estoque', 'Alterações no estoque e nos preços', 'Nenhuma correção, perda ou mudança de preço.'], ['caixa', 'Alterações no caixa', 'Nenhuma sangria, desconto ou mudança fora do comum.']] as const).map(([k, t, vazio]) => <Parte key={k} titulo={t} vazio={!r.alteracoes[k].length && vazio}><table><thead><tr><th>Hora</th><th>O que foi</th><th>{k === 'caixa' ? 'Venda ou caixa' : 'Produto'}</th><th className="dir">Antes</th><th className="dir">Depois</th><th className="dir">Mudança</th><th>Quem</th></tr></thead><tbody>
        {r.alteracoes[k].map((l: any) => <tr key={l.id}><td className="num">{l.quando.slice(11, 16)}</td><td><b>{l.nome}</b>{l.detalhe && <div className="mini fraco">{l.detalhe}</div>}</td><td>{l.item}</td><td className="dir num">{l.antes}</td><td className="dir num">{l.depois}</td><td className="dir num forte">{l.valor}</td><td>{l.quem}{l.autorizou && <div className="mini fraco">liberado por {l.autorizou}</div>}</td></tr>)}
      </tbody></table></Parte>)}
      <Parte titulo="Cada lançamento do caixa" vazio={!r.entradas.length && 'Nenhum lançamento.'}><table><thead><tr><th>Hora</th><th>O que foi</th><th>Cliente ou motivo</th><th>Forma</th><th className="dir">Entrou</th><th className="dir">Saiu</th></tr></thead><tbody>
        {r.entradas.map((m: any) => <tr key={m.id}><td className="num">{hora(m.quando, mesmoDia)}</td><td>{UM[m.tipo] ?? m.tipo} {m.ref_tipo === 'venda' && <V id={m.ref_id} />}{m.vendedor && <div className="mini fraco">{m.vendedor}</div>}</td><td>{m.cliente}{m.obs && <div className={m.cliente ? 'mini fraco' : ''}>{m.obs}</div>}</td><td>{nomeForma(m.forma)}</td><td className="dir num">{m.valor > 0 && reais(m.valor)}</td><td className="dir num">{m.valor < 0 && reais(-m.valor)}</td></tr>)}
      </tbody></table></Parte>
      <Parte titulo="Resumo dos lançamentos" vazio={!r.tipos.length && 'Nenhum lançamento.'}><table><tbody>{r.tipos.map((t: any) => <tr key={t.tipo + t.forma}><td>{TIPO_MOV[t.tipo] ?? t.tipo}, {nomeForma(t.forma).toLowerCase()} <span className="fraco mini">{t.n}</span></td><td className="dir num">{reais(t.valor)}</td></tr>)}</tbody></table></Parte>
      <p className="fraco mini">Venda a prazo aparece nos lançamentos, mas não entra na gaveta nem na contagem.</p>
    </div>
  );
}

export const tituloRelatorio = (r: any) => (r.tipo === 'dia' ? `Fechamento do dia ${dataBr(r.dia)}` : `${r.tipo === 'parcial' ? 'Fechamento parcial' : r.tipo === 'fechamento' ? 'Fechamento de caixa' : 'Caixa em andamento'}, ${r.caixa.operador}`);

/** Fechamento do dia: todos os caixas da loja juntos. */
export function FechamentoDia() {
  const h = hojeIso();
  const [dia, setDia] = useState(h);
  const q = useDados<any>(`/fechamento-do-dia?dia=${dia}`, { cada: dia === h ? 60_000 : undefined });
  return (
    <Pagina titulo="Fechamento do dia" sub="Tudo o que a loja movimentou no dia, somando os caixas." acoes={<><Link className="bt" to="/caixas">Ver caixas</Link><button className="bt pri" onClick={() => imprimir(`dia/${dia}`)}><Printer size={16} />Imprimir</button></>}>
      <div className="linha"><div className="seg">{[['Hoje', h], ['Ontem', somaDias(h, -1)]].map(([n, d]) => <button key={n} className={dia === d ? 'on' : ''} aria-pressed={dia === d} onClick={() => setDia(d!)}>{n}</button>)}</div><input type="date" className="ent" style={{ width: 160 }} aria-label="Dia" max={h} value={dia} onChange={(e) => e.target.value && setDia(e.target.value)} /></div>
      <Estado q={q}>{q.data && <>
        {dia === h && q.data.caixas.some((c: any) => !c.fechado_em) && <Faixa tipo="alerta">Ainda há caixa aberto. Os valores mudam até o fechamento.</Faixa>}
        {dia === h && q.data.aguardando > 0 && <Faixa tipo="alerta">{q.data.aguardando === 1 ? '1 venda espera' : `${q.data.aguardando} vendas esperam`} o aceite do caixa e não {q.data.aguardando === 1 ? 'está' : 'estão'} neste relatório. <Link to="/aceites">Ver</Link></Faixa>}
        <RelatorioMovimento r={q.data} /></>}</Estado>
    </Pagina>
  );
}

export function VerRelatorio({ caixa, conferencia, aoFechar, corrigir, aoConferir }: { caixa: number; conferencia?: number | null; aoFechar: () => void; /** Só no próprio caixa, enquanto está aberto. */ corrigir?: boolean; aoConferir?: (id: number) => void }) {
  const g = useGravar<any>('Conferido de novo.', (r) => aoConferir?.(r.id));
  const alvo = `${caixa}${conferencia ? `?conferencia=${conferencia}` : ''}`;
  const q = useDados<any>(`/caixas/${alvo.replace(/(\d+)/, '$1/relatorio')}`, { manter: false });
  const r = q.data;
  return (
    <Janela titulo={r ? tituloRelatorio(r) : 'Caixa'} tam="gg" aoFechar={aoFechar} rodape={r && <><button className="bt" onClick={() => imprimir(`caixa/${alvo}`)}><Printer size={16} />Resumo em cupom</button><button className="bt" onClick={() => imprimir(`fechamento/${alvo}`)}><Printer size={16} />Relatório completo (A4)</button></>}>
      <Estado q={q}>{r && <div className="pilha"><p className="fraco">De {dataHoraBr(r.caixa.aberto_em)} até {dataHoraBr(r.ate)}. {r.tipo === 'parcial' && 'O caixa continuou aberto depois desta conferência.'}</p><RelatorioMovimento r={r} depois={corrigir && r.caixa.id && !r.caixa.fechado_em && <><VendasDoCaixa caixa={caixa} />{r.tipo === 'parcial' && r.caixa.contagem && <div className="linha entre"><span className="fraco">Corrigiu alguma venda? Este relatório é o da hora da contagem.</span><button className="bt" disabled={g.isPending} onClick={() => g.mutate(['POST', '/caixa/conferir', { contagem: r.caixa.contagem, obs: 'Conferido de novo depois de corrigir vendas' }])}>Conferir de novo com a mesma contagem</button></div>}</>} /></div>}</Estado>
    </Janela>
  );
}

/** Serve para o fechamento e para a conferência no meio do dia. O esperado só aparece depois da contagem. */
export function ContarCaixa({ c, parcial, aguardando, aoFechar, aoFeito }: { c: any; parcial: boolean; aguardando: number; aoFechar: () => void; aoFeito: (caixa: number, conferencia: number | null) => void }) {
  const [n, setN] = useState<Record<string, number>>({});
  const [obs, setObs] = useState('');
  const g = useGravar<any>(parcial ? 'Fechamento parcial pronto. O caixa continua aberto.' : 'Caixa fechado.', (r) => (parcial ? aoFeito(r.caixa_id, r.id) : aoFeito(r.id, null)));
  const mudar = (f: string, v: number | null) => setN((a) => { const { [f]: _, ...r } = a; return v === null ? r : { ...r, [f]: v }; });
  return (
    <JanelaForm titulo={parcial ? 'Fechamento parcial' : 'Fechar o caixa'} aoFechar={aoFechar} gravando={g.isPending} botao={parcial ? 'Conferir' : 'Fechar caixa'} aoGravar={() => g.mutate(['POST', parcial ? '/caixa/conferir' : '/caixa/fechar', { contagem: n, obs }])}>
      <div className="form">
        <p className="fraco">{parcial ? 'Conte o dinheiro da gaveta. As outras formas são opcionais: só entra na conta o que você preencher. O caixa continua aberto.' : 'Conte o que há na gaveta e confira os totais da maquininha.'}</p>
        {!parcial && aguardando > 0 && <Faixa tipo="alerta">{aguardando === 1 ? 'Há 1 venda' : `Há ${aguardando} vendas`} esperando você aceitar. Se fechar agora, {aguardando === 1 ? 'ela fica' : 'elas ficam'} para o próximo caixa.</Faixa>}
        {(['dinheiro', 'pix', 'debito', 'credito', 'cheque'] as const).map((f) => <Campo key={f} rotulo={f === 'dinheiro' ? 'Dinheiro na gaveta (com o troco)' : nomeForma(f)} classe={f === 'dinheiro' ? '' : 'c6'}><Numero valor={n[f] ?? null} aoMudar={(v) => mudar(f, v)} placeholder="0,00" required={f === 'dinheiro'} className={f === 'dinheiro' ? 'grande' : ''} /></Campo>)}
        <Campo rotulo="Observação"><Texto valor={obs} aoMudar={setObs} /></Campo>
        {c.esperado && <p className="mini fraco">Pelo sistema, deve haver {reais(c.esperado.dinheiro ?? 0)} em dinheiro.</p>}
      </div>
    </JanelaForm>
  );
}
