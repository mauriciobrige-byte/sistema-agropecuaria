import { Printer } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import { dataBr, dataHoraBr, qtd, reais, somaDias } from '../../../shared/numeros.ts';
import { ehPrazo, nomeForma } from '../../../shared/regras.ts';
import { avisarErro, Campo, Estado, Faixa, hojeIso, Janela, JanelaForm, Numero, Pagina, Tabela, Texto, useDados, useGravar } from '../componentes/base.tsx';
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

const Pessoa = ({ x }: { x: any }) => <>{x.cliente ?? <span className="fraco">Cliente não identificado</span>}</>;
/** Vendido acima ou abaixo do preço de tabela, e para quem. */
function Precos({ l, V }: { l: any[]; V: (p: { id: number }) => ReactNode }) {
  const bloco = (titulo: string, xs: any[], nada: string) => <Parte titulo={titulo} vazio={!xs.length && nada}><table><thead><tr><th>Produto</th><th>Para quem</th><th className="dir">Tabela</th><th className="dir">Vendido por</th><th className="dir">Diferença</th></tr></thead><tbody>
    {xs.map((x, i) => <tr key={i}><td><b>{x.nome}</b><div className="mini fraco num">{qtd(x.quantidade)} {x.unidade}, venda <V id={x.venda_id} /></div></td><td><Pessoa x={x} /><div className="mini fraco">vendido por {x.vendedor}</div></td><td className="dir num">{reais(x.tabela)}</td><td className="dir num forte">{reais(x.cobrado)}</td><td className="dir num">{x.diferenca < 0 ? '−' : '+'}{reais(Math.abs(x.diferenca))}</td></tr>)}
  </tbody><tfoot><tr><td colSpan={4}>Total</td><td className="dir num">{reais(Math.abs(xs.reduce((s, x) => s + x.diferenca, 0)))}</td></tr></tfoot></table></Parte>;
  return <>{bloco('Vendidos abaixo do preço', l.filter((x) => x.diferenca < 0), 'Nada foi vendido abaixo do preço.')}{bloco('Vendidos acima do preço', l.filter((x) => x.diferenca > 0), 'Nada foi vendido acima do preço.')}</>;
}
function Gaveta({ r }: { r: any }) {
  const l = r.entradas.filter((m: any) => m.tipo === 'sangria' || m.tipo === 'suprimento');
  const t = (k: string) => l.filter((m: any) => m.tipo === k).reduce((s: number, m: any) => s + Math.abs(m.valor), 0);
  return <Parte titulo="Suprimentos e sangrias" vazio={!l.length && 'Nenhum suprimento ou sangria.'}><table><thead><tr><th>Hora</th><th>O que foi</th><th>Motivo</th><th className="dir">Valor</th></tr></thead><tbody>{l.map((m: any) => <tr key={m.id}><td className="num">{m.quando.slice(11, 16)}</td><td>{UM[m.tipo]}</td><td>{m.obs}</td><td className="dir num forte">{m.valor < 0 ? '−' : '+'}{reais(Math.abs(m.valor))}</td></tr>)}</tbody><tfoot><tr><td colSpan={3}>Suprimentos {reais(t('suprimento'))}, sangrias {reais(t('sangria'))}</td><td className="dir num">{reais(t('suprimento') - t('sangria'))}</td></tr></tfoot></table></Parte>;
}

/** As formas do caixa: o que o sistema tem e o que foi contado. Boleto e carteira se conferem pelos papéis assinados. */
export function categorias(r: any): { forma: string; sistema: number; contado?: number }[] {
  const c = r.caixa, vendido = new Map<string, number>(r.formas.map((f: any) => [f.forma, f.valor]));
  const ordem = ['dinheiro', 'pix', 'debito', 'credito', 'cheque', 'transferencia', 'boleto', 'carteira'];
  const fs = [...new Set(['dinheiro', ...Object.keys(c.esperado ?? {}), ...Object.keys(c.contagem ?? {}), ...vendido.keys()])].filter((f) => f === 'dinheiro' || c.esperado?.[f] || c.contagem?.[f] || vendido.get(f));
  return fs.sort((a, b) => (ordem.indexOf(a) + 99) % 99 - (ordem.indexOf(b) + 99) % 99).map((f) => ({ forma: f, sistema: semContagem(f) ? vendido.get(f) ?? 0 : c.esperado?.[f] ?? 0, contado: semContagem(f) ? undefined : c.contagem?.[f] }));
}
function Checklist({ r, papel }: { r: any; papel?: boolean }) {
  const cs = categorias(r);
  const ja: any[] = r.checklist ?? [];
  const [m, setM] = useState<Record<string, { bateu: boolean | null; obs: string }>>(() => Object.fromEntries(cs.map((x) => { const k = ja.find((y) => y.forma === x.forma); return [x.forma, { bateu: k ? !!k.bateu : null, obs: k?.obs ?? '' }]; })));
  const g = useGravar('Conferência anotada.');
  const marca = !papel && r.marca && r.conferencia_id;
  const muda = (f: string, x: object) => setM((a) => ({ ...a, [f]: { ...a[f]!, ...x } }));
  const faltam = cs.filter((x) => m[x.forma]?.bateu === null).length;
  const salvar = () => {
    if (faltam) return avisarErro('Marque todas as categorias: bateu ou não bateu.');
    g.mutate(['PUT', `/caixas/conferencias/${r.conferencia_id}`, { itens: cs.map((x) => ({ forma: x.forma, ...m[x.forma] })) }]);
  };
  return <Parte titulo="Fechamento por categoria"><table className="checklist"><thead><tr><th>Categoria</th><th className="dir">No sistema</th><th className="dir">Contado</th><th className="dir">Diferença</th><th>Bateu?</th></tr></thead><tbody>
    {cs.map((x) => { const k = m[x.forma] ?? { bateu: null, obs: '' }; const nome = nomeForma(x.forma); return <tr key={x.forma}><td className="forte">{nome}{x.forma === 'dinheiro' && <div className="mini fraco num">já com {reais(r.caixa.abertura)} de troco da abertura</div>}</td><td className="dir num">{reais(x.sistema)}</td><td className="dir num">{x.contado === undefined ? <span className="fraco">{semContagem(x.forma) ? 'Confira os papéis' : 'Não contado'}</span> : reais(x.contado)}</td><td className="dir num">{x.contado !== undefined && <Certo v={x.contado - x.sistema} />}</td>
      <td>{marca ? <div className="pilha p"><div className="linha" style={{ flexWrap: 'nowrap', gap: 14 }}>{([[true, 'Bateu'], [false, 'Não bateu']] as const).map(([v, t]) => <label key={t} className="linha" style={{ gap: 5, flexWrap: 'nowrap', cursor: 'pointer', whiteSpace: 'nowrap' }}><input type="checkbox" aria-label={`${nome}: ${t.toLowerCase()}`} checked={k.bateu === v} onChange={() => muda(x.forma, { bateu: k.bateu === v ? null : v })} />{t}</label>)}</div>{(k.bateu === false || (k.bateu && r.caixa.contagem?.[x.forma] !== undefined && x.contado !== x.sistema)) && <Texto valor={k.obs} aoMudar={(obs) => muda(x.forma, { obs })} placeholder="O que aconteceu" aria-label={`${nome}: o que aconteceu`} />}</div>
        : k.bateu === null ? <span style={{ whiteSpace: 'nowrap' }}>{papel ? '☐ Sim  ☐ Não' : <span className="fraco">Não marcado</span>}</span> : <>{k.bateu ? <span className="bom forte">✓ Bateu</span> : <span className="ruim forte">✗ Não bateu</span>}{k.obs && <div className="mini">{k.obs}</div>}</>}</td></tr>; })}
  </tbody>{r.caixa.contagem && r.caixa.diferenca !== null && <tfoot><tr><td colSpan={3}>Diferença total{cs.some((x) => x.contado === undefined && !semContagem(x.forma)) && r.tipo === 'fechamento' && <span className="mini fraco"> (o que não foi contado entra como zero)</span>}</td><td className="dir num"><Certo v={r.caixa.diferenca} /></td><td /></tr></tfoot>}</table>{marca && <div className="linha entre" style={{ padding: '10px 18px' }}><span className="fraco">{ja.length ? `Marcado por ${ja[0].usuario} em ${dataHoraBr(ja[0].quando)}.` : 'Marque cada categoria e salve.'}</span><button className="bt pri" disabled={g.isPending} onClick={salvar}>{ja.length ? 'Salvar de novo' : 'Salvar conferência'}</button></div>}{r.caixa.obs && <p style={{ padding: '10px 18px' }}>{r.caixa.obs}</p>}</Parte>;
}

/** Fechamento de um caixa: só o que a operadora precisa conferir. O resto está no fechamento do dia. */
export function RelatorioCaixa({ r, papel, depois }: { r: any; papel?: boolean; depois?: ReactNode }) {
  const V = ({ id }: { id: number }) => (papel ? <>{id}</> : <Link to={`/vendas/${id}`}>{id}</Link>);
  const total = r.prazo.reduce((s: number, v: any) => s + v.valor, 0);
  const n = r.canceladas.length, t = r.pagamentos?.length ?? 0, d = r.devolucoes.length;
  return <div className="pilha relato">
    <Checklist r={r} papel={papel} />
    {depois}
    <Parte titulo="Vendas em boleto ou carteira" vazio={!r.prazo.length && 'Nenhuma venda em boleto ou carteira.'}><table><thead><tr><th>Venda</th><th>Para quem</th><th>Forma</th><th className="dir">Valor</th></tr></thead><tbody>
      {r.prazo.map((v: any) => <tr key={v.id}><td><V id={v.id} /></td><td><b>{v.cliente}</b>{v.retirado_por && <div className="mini fraco">Retirado por {v.retirado_por}</div>}</td><td>{v.formas ? v.formas.split(',').map(nomeForma).join(' e ') : 'A prazo'}</td><td className="dir num forte">{reais(v.valor)}</td></tr>)}
    </tbody><tfoot><tr><td colSpan={3}>Total</td><td className="dir num">{reais(total)}</td></tr></tfoot></table></Parte>
    {r.precos && <Precos l={r.precos} V={V} />}
    <Gaveta r={r} />
    {n + t + d > 0 && <p className="fraco">Neste caixa também houve {[n && `${n} ${n === 1 ? 'cancelamento' : 'cancelamentos'}`, t && `${t} ${t === 1 ? 'troca de pagamento' : 'trocas de pagamento'}`, d && `${d} ${d === 1 ? 'devolução' : 'devoluções'}`].filter(Boolean).join(', ')}. Os detalhes estão no fechamento do dia.</p>}
  </div>;
}

/** O dia inteiro da loja, na tela e no papel. */
export function RelatorioMovimento({ r, papel }: { r: any; papel?: boolean }) {
  const V = ({ id }: { id: number }) => (papel ? <>{id}</> : <Link to={`/vendas/${id}`}>{id}</Link>);
  const mesmoDia = r.de.slice(0, 10) === r.ate.slice(0, 10);
  const soma = (l: any[], k: string) => l.reduce((s, x) => s + x[k], 0);
  // Só o que passa pela gaveta: Pix, cartão, boleto e carteira ficam nas formas de pagamento.
  const gaveta = r.entradas.filter((m: any) => m.forma === 'dinheiro');
  const fiadoRecebido = soma(r.tipos.filter((t: any) => t.tipo === 'recebimento'), 'valor');
  const dado = (nome: string, v: ReactNode, dica?: ReactNode) => <div className="cartao dado"><span className="fraco">{nome}</span><b className="num">{v}</b>{dica && <span className="mini fraco">{dica}</span>}</div>;
  return (
    <div className="pilha relato">
      <div className="grade">
        {dado('Vendas', reais(r.vendas.total), `${r.vendas.n} ${r.vendas.n === 1 ? 'venda' : 'vendas'}, média de ${reais(r.vendas.n ? r.vendas.total / r.vendas.n : 0)}${r.vendas.desconto ? `. Descontos: ${reais(r.vendas.desconto)}` : ''}`)}
        {dado('Vendido a prazo', reais(soma(r.prazo, 'valor')), `${r.prazo.length} ${r.prazo.length === 1 ? 'venda' : 'vendas'}`)}
        {dado('Conta de cliente recebida', reais(fiadoRecebido))}
        {dado('Cancelado', reais(soma(r.canceladas, 'total')), `${r.canceladas.length} ${r.canceladas.length === 1 ? 'venda' : 'vendas'}${r.recusadas ? `, mais ${r.recusadas} ${r.recusadas === 1 ? 'devolvida para edição' : 'devolvidas para edição'} antes de entrar` : ''}`)}
      </div>
      {r.caixas && <Parte titulo="Caixas do dia" vazio={!r.caixas.length && 'Nenhum caixa foi aberto.'}><table><thead><tr><th>Quem</th><th>Abriu</th><th>Fechou</th><th className="dir">Troco</th><th className="dir">Diferença</th></tr></thead><tbody>{r.caixas.map((c: any) => <tr key={c.id}><td className="forte">{c.operador}{c.obs && <div className="mini fraco">{c.obs}</div>}</td><td className="num">{dataHoraBr(c.aberto_em)}</td><td className="num">{c.fechado_em ? dataHoraBr(c.fechado_em) : <span className="selo alerta">Ainda aberto</span>}</td><td className="dir num">{reais(c.abertura)}</td><td className="dir num">{c.fechado_em && <Certo v={c.diferenca ?? 0} />}</td></tr>)}</tbody></table></Parte>}
      <Parte titulo="Vendas a prazo" vazio={!r.prazo.length && 'Nenhuma venda a prazo.'}><table><thead><tr><th>Venda</th><th>Cliente</th><th>Vendedor</th><th>Vencimentos</th><th className="dir">A prazo</th></tr></thead><tbody>
        {r.prazo.map((v: any) => <tr key={v.id}><td><V id={v.id} /></td><td><b>{v.cliente}</b>{v.retirado_por && <div className="mini fraco">Retirado por {v.retirado_por}</div>}</td><td>{v.vendedor}{v.formas && <div className="mini fraco">{v.formas.split(',').map(nomeForma).join(' e ')}</div>}</td><td className="num">{v.parcelas.map((p: any) => <div key={p.parcela}>{dataBr(p.vencimento)}{v.parcelas.length > 1 && `: ${reais(p.valor)}`}</div>)}</td><td className="dir num forte">{reais(v.valor)}{v.valor < v.total && <div className="mini fraco">de {reais(v.total)}</div>}</td></tr>)}
      </tbody><tfoot><tr><td colSpan={4}>Total a prazo</td><td className="dir num">{reais(soma(r.prazo, 'valor'))}</td></tr></tfoot></table></Parte>
      {r.precos && <Precos l={r.precos} V={V} />}
      <Gaveta r={r} />
      <Parte titulo="Cancelamentos" vazio={!r.canceladas.length && 'Nenhuma venda cancelada.'}><table><thead><tr><th>Venda</th><th>Cancelada</th><th>Cliente e vendedor</th><th>Motivo</th><th className="dir">Valor</th></tr></thead><tbody>
        {r.canceladas.map((v: any) => <tr key={v.id}><td><V id={v.id} /></td><td className="num">{dataHoraBr(v.cancelada_em)}<div className="mini fraco">vendida {dataHoraBr(v.concluida_em)}</div></td><td>{v.cliente ?? 'Consumidor'}<div className="mini fraco">{v.vendedor}</div></td><td>{v.motivo}<div className="mini fraco">por {v.cancelou}{v.autorizou && v.autorizou !== v.cancelou && `, liberado por ${v.autorizou}`}</div></td><td className="dir num forte">{reais(v.total)}</td></tr>)}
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
      <Parte titulo="Dinheiro do caixa: cada entrada e saída" vazio={!gaveta.length && 'Nenhum dinheiro entrou nem saiu.'}><table><thead><tr><th>Hora</th><th>O que foi</th><th>Cliente ou motivo</th><th className="dir">Entrou</th><th className="dir">Saiu</th></tr></thead><tbody>
        {gaveta.map((m: any) => <tr key={m.id}><td className="num">{hora(m.quando, mesmoDia)}</td><td>{UM[m.tipo] ?? m.tipo} {m.ref_tipo === 'venda' && <V id={m.ref_id} />}{m.vendedor && <div className="mini fraco">{m.vendedor}</div>}</td><td>{m.cliente ?? (m.ref_tipo === 'venda' && 'Consumidor')}{m.obs && <div className={m.cliente || m.ref_tipo === 'venda' ? 'mini fraco' : ''}>{m.obs}</div>}</td><td className="dir num">{m.valor > 0 && reais(m.valor)}</td><td className="dir num">{m.valor < 0 && reais(-m.valor)}</td></tr>)}
      </tbody><tfoot><tr><td colSpan={3}>Total em dinheiro, sem o troco da abertura</td><td className="dir num">{reais(soma(gaveta.filter((m: any) => m.valor > 0), 'valor'))}</td><td className="dir num">{reais(-soma(gaveta.filter((m: any) => m.valor < 0), 'valor'))}</td></tr></tfoot></table></Parte>
      <Parte titulo="Resumo por forma de pagamento" vazio={!r.tipos.length && 'Nenhum lançamento.'}><table><tbody>{r.tipos.map((t: any) => <tr key={t.tipo + t.forma}><td>{TIPO_MOV[t.tipo] ?? t.tipo}, {nomeForma(t.forma).toLowerCase()} <span className="fraco mini">{t.n}</span></td><td className="dir num">{reais(t.valor)}</td></tr>)}</tbody></table></Parte>
      <p className="fraco mini">Pix, cartão, boleto e carteira aparecem no resumo, mas não entram na gaveta.</p>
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
    <Janela titulo={r ? tituloRelatorio(r) : 'Caixa'} tam="gg" aoFechar={aoFechar} rodape={r && <><button className="bt" onClick={() => imprimir(`caixa/${alvo}`)}><Printer size={16} />Resumo em cupom</button><button className="bt" onClick={() => imprimir(`fechamento/${alvo}`)}><Printer size={16} />Relatório em A4</button></>}>
      <Estado q={q}>{r && <div className="pilha"><p className="fraco">De {dataHoraBr(r.caixa.aberto_em)} até {dataHoraBr(r.ate)}. {r.tipo === 'parcial' && 'O caixa continuou aberto depois desta conferência.'}</p><RelatorioCaixa r={r} depois={corrigir && r.caixa.id && !r.caixa.fechado_em && <><VendasDoCaixa caixa={caixa} />{r.tipo === 'parcial' && r.caixa.contagem && <div className="linha entre"><span className="fraco">Corrigiu alguma venda? Este relatório é o da hora da contagem.</span><button className="bt" disabled={g.isPending} onClick={() => g.mutate(['POST', '/caixa/conferir', { contagem: r.caixa.contagem, obs: 'Conferido de novo depois de corrigir vendas' }])}>Conferir de novo com a mesma contagem</button></div>}</>} /></div>}</Estado>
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
