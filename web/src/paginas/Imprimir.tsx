import { type ReactNode, useEffect, useState } from 'react';
import { Route, Routes, useParams, useSearchParams } from 'react-router';
import { barrasItf, formataLinha, lerBoleto } from '../../../shared/boleto.ts';
import { eanValido, formataDoc, formataFone } from '../../../shared/documentos.ts';
import { dataBr, dataHoraBr, numero2, qtd, reais } from '../../../shared/numeros.ts';
import { comoVendido, nomeForma, precoVenda } from '../../../shared/regras.ts';
import { Campo, Carregando, Lista, Numero, useDados, Vazio } from '../componentes/base.tsx';
import { useSessao } from '../lib/sessao.tsx';
import { categorias, RelatorioCaixa, RelatorioMovimento, tituloRelatorio } from './Fechamento.tsx';

/** Chama a impressora assim que o conteúdo estiver pronto. */
function Folha({ pronto, tipo, children }: { pronto: boolean; tipo: 'cupom' | 'a4'; children: ReactNode }) {
  useEffect(() => { if (!pronto) return; const t = setTimeout(() => window.print(), 350); return () => clearTimeout(t); }, [pronto]);
  if (!pronto) return <Carregando />;
  return <div style={{ background: '#fff', minHeight: '100%' }}><div className="nao-imprime linha" style={{ padding: 12, borderBottom: '1px solid #ddd', justifyContent: 'center' }}><button className="bt pri" onClick={() => window.print()}>Imprimir</button><button className="bt" onClick={() => window.close()}>Fechar</button></div><div className={`folha ${tipo}`}>{children}</div></div>;
}
function Topo() {
  const e = useSessao().eu.config.empresa;
  return <div className="c"><h1>{e.nome}</h1>{e.razao && <div>{e.razao}</div>}{e.cnpj && <div>CNPJ {formataDoc(e.cnpj)}{e.ie && ` IE ${e.ie}`}</div>}{e.logradouro && <div>{e.logradouro}, {e.numero}, {e.bairro}, {e.municipio}/{e.uf}</div>}{e.telefone && <div>{formataFone(e.telefone)}</div>}</div>;
}
/** Cabeçalho das folhas grandes: logomarca, dados da loja e, à direita, que documento é. */
function TopoFolha({ titulo, numero, data, extra }: { titulo: string; numero?: ReactNode; data?: ReactNode; extra?: ReactNode }) {
  const e = useSessao().eu.config.empresa;
  const logo = useDados<{ imagem: string | null }>('/logo').data?.imagem;
  return <header className="folha-topo">
    {logo && <img src={logo} alt="" />}
    <div className="loja"><b>{e.nome}</b>{e.razao && e.razao !== e.nome && <div>{e.razao}</div>}{e.cnpj && <div>CNPJ {formataDoc(e.cnpj)}{e.ie && `, IE ${e.ie}`}</div>}{e.logradouro && <div>{e.logradouro}, {e.numero}, {e.bairro}. {e.municipio}/{e.uf}</div>}{e.telefone && <div>Telefone {formataFone(e.telefone)}</div>}</div>
    <div className="doc"><span>{titulo}</span>{numero && <b className="num">{numero}</b>}{data && <div className="num">{data}</div>}{extra}</div>
  </header>;
}
/** A folha espera a logomarca chegar antes de chamar a impressora. */
const useLogoPronta = () => !!useDados('/logo').data;
const endereco = (x: any) => [[x?.logradouro, x?.numero, x?.complemento].filter(Boolean).join(', '), x?.bairro, x?.municipio && `${x.municipio}/${x.uf}`, x?.cep && `CEP ${x.cep}`].filter(Boolean).join('. ');

/** A venda em folha A4, com a cara da loja. O cupom continua sendo o da bobina. */
function VendaFolha() {
  const { id } = useParams();
  const { eu } = useSessao();
  const v = useDados<any>(`/vendas/${id}`).data;
  const logo = useLogoPronta();
  const n = v?.notas.find((x: any) => x.finalidade === 'venda' && x.status === 'autorizada');
  const oficial = n?.ambiente === 'producao';
  const troco = v?.pagamentos.reduce((s: number, p: any) => s + p.troco, 0) ?? 0;
  const cad = v?.cliente_cadastro;
  return <Folha pronto={!!v && logo} tipo="a4">{v && <div className="venda-folha">
    <TopoFolha titulo="Venda" numero={v.id} data={dataHoraBr(v.concluida_em ?? v.criado_em)} extra={<div>Vendedor: {v.vendedor}</div>} />
    {v.status === 'cancelada' && <div className="aviso-folha">VENDA CANCELADA</div>}
    <section className="quadro"><h2>Cliente</h2>{v.cliente ? <><b>{v.cliente}</b><div>{[v.cliente_doc && `CPF/CNPJ ${formataDoc(v.cliente_doc)}`, cad?.ie && `IE ${cad.ie}`, v.cliente_fone && `Telefone ${formataFone(v.cliente_fone)}`].filter(Boolean).join('  |  ')}</div>{(cad?.propriedade || endereco(cad)) && <div>{[cad?.propriedade, endereco(cad)].filter(Boolean).join('. ')}</div>}</> : <div>Consumidor não identificado</div>}{v.entrega_endereco && <div><b>Entregar em:</b> {v.entrega_endereco}{v.entrega_data && `, em ${dataBr(v.entrega_data)}`}</div>}{v.retirado_por && <div><b>Retirado por:</b> {v.retirado_por}</div>}</section>
    <table><thead><tr><th>Código</th><th>Produto</th><th className="dir">Quantidade</th><th className="dir">Preço</th><th className="dir">Total</th></tr></thead><tbody>{v.itens.map((i: any) => { const c = comoVendido(i); return <tr key={i.id}><td className="num">{i.codigo}</td><td>{c.nome}{i.lotes && <div className="mini">Lote {i.lotes}</div>}</td><td className="dir num">{qtd(c.quantidade)} {c.unidade}</td><td className="dir num">{reais(i.preco)}</td><td className="dir num">{reais(i.bruto)}</td></tr>; })}</tbody></table>
    <div className="fim">
      <section className="quadro"><h2>Pagamento</h2>{v.pagamentos.map((p: any) => <Par key={p.id} a={nomeForma(p.forma)} b={reais(p.valor + p.troco)} />)}{troco > 0 && <Par a="Troco" b={reais(troco)} />}{v.titulos.filter((t: any) => t.status !== 'cancelado').map((t: any) => <Par key={t.id} a={`Vence em ${dataBr(t.vencimento)}`} b={reais(t.valor)} />)}</section>
      <section className="totais"><Par a="Subtotal" b={reais(v.subtotal)} />{v.desconto > 0 && <Par a="Desconto" b={`−${reais(v.desconto)}`} />}{v.frete > 0 && <Par a="Frete" b={reais(v.frete)} />}<Par c="tot" a="Total" b={reais(v.total)} />{v.devolvido > 0 && <Par a="Já devolvido" b={`−${reais(v.devolvido)}`} />}</section>
    </div>
    {v.obs && <section className="quadro"><h2>Observação</h2>{v.obs}</section>}
    {v.titulos.length > 0 && v.status !== 'cancelada' && <div className="assina"><span>{v.retirado_por || v.cliente}<br />Reconheço e pagarei esta dívida</span></div>}
    <footer>{eu.config.vendas.mensagem_cupom && <b>{eu.config.vendas.mensagem_cupom}</b>}<div>{n ? <>{n.modelo === '65' ? 'NFC-e' : 'NF-e'} {n.numero}, série {n.serie}{!oficial && ' (teste, sem valor fiscal)'}. Chave <span className="num">{n.chave?.replace(/(.{4})/g, '$1 ')}</span><br /></> : null}Este documento não substitui a nota fiscal.</div></footer>
  </div>}</Folha>;
}
const Itens = ({ v }: { v: any }) => <table><tbody>{v.itens.map((i: any) => <tr key={i.id}><td style={{ width: '100%' }}>{i.codigo} {comoVendido(i).nome}<div className="num">{qtd(comoVendido(i).quantidade)} {comoVendido(i).unidade}{!v.so_entrega && ` x ${numero2(i.preco)}`}</div>{i.lotes && <div>Lote {i.lotes}</div>}</td><td className="dir num" style={{ verticalAlign: 'bottom' }}>{!v.so_entrega && numero2(i.bruto)}</td></tr>)}</tbody></table>;
const Par = ({ a, b, c = '' }: { a: ReactNode; b: ReactNode; c?: string }) => <div className={`linha fixa entre num ${c}`} style={{ gap: 6 }}><span>{a}</span><span>{b}</span></div>;

function Cupom({ entrega }: { entrega?: boolean }) {
  const { id } = useParams();
  const { eu } = useSessao();
  const v = useDados<any>(`/vendas/${id}`).data;
  const n = v?.notas.find((x: any) => x.finalidade === 'venda' && x.status === 'autorizada' && x.modelo === '65');
  const valida = n?.ambiente === 'producao';
  const qr = useDados<any>(n?.url_qrcode ? `/qrcode?texto=${encodeURIComponent(n.url_qrcode)}` : null).data;
  return <Folha pronto={!!v && (!n?.url_qrcode || !!qr)} tipo="cupom">{v && <>
    <Topo /><hr />
    <div className="c forte">{entrega ? 'ROMANEIO DE ENTREGA' : n ? 'DANFE NFC-e - Documento Auxiliar da Nota Fiscal de Consumidor Eletrônica' : 'COMPROVANTE DE VENDA - NÃO É DOCUMENTO FISCAL'}</div>
    {n && !valida && <div className="c forte">SEM VALOR FISCAL ({n.ambiente === 'simulacao' ? 'SIMULAÇÃO' : 'HOMOLOGAÇÃO'})</div>}
    <Par a={`Venda ${v.id}`} b={dataHoraBr(v.concluida_em)} /><div>Vendedor: {v.vendedor}</div>
    {v.cliente && <div>Cliente: {v.cliente}{v.cliente_doc && `, ${formataDoc(v.cliente_doc)}`}</div>}{entrega && <><div className="forte">{v.entrega_endereco}</div>{v.cliente_fone && <div>{formataFone(v.cliente_fone)}</div>}<div>Data: {dataBr(v.entrega_data)}</div></>}<hr />
    <Itens v={v} /><hr />
    {!v.so_entrega && <><Par a="Subtotal" b={numero2(v.subtotal)} />{v.desconto > 0 && <Par a="Desconto" b={`-${numero2(v.desconto)}`} />}{v.frete > 0 && <Par a="Frete" b={numero2(v.frete)} />}<Par c="tot" a="TOTAL R$" b={numero2(v.total)} /></>}
    {v.pagamentos.map((p: any) => <Par key={p.id} a={nomeForma(p.forma)} b={numero2(p.valor + p.troco)} />)}{v.pagamentos.some((p: any) => p.troco > 0) && <Par a="Troco" b={numero2(v.pagamentos.reduce((s: number, p: any) => s + p.troco, 0))} />}
    {v.titulos.length > 0 && <><hr /><div className="forte">Compra a prazo{v.pagamentos.some((p: any) => p.forma === 'boleto') ? ', no boleto' : v.pagamentos.some((p: any) => p.forma === 'carteira') ? ', em carteira' : ''}</div>{v.titulos.map((t: any) => <Par key={t.id} a={`Vence ${dataBr(t.vencimento)}`} b={numero2(t.valor)} />)}<div style={{ marginTop: 34, borderTop: '1px solid #000', textAlign: 'center' }}>{v.retirado_por || v.cliente}<br />Reconheço e pagarei esta dívida</div></>}
    {v.obs && <><hr /><div>{v.obs}</div></>}
    {n && <><hr /><div className="c">NFC-e {n.numero} Série {n.serie}<br />Autorização: {n.protocolo} {dataHoraBr(n.autorizada_em)}<br />Consulte pela chave em {n.url_consulta ?? 'site da SEFAZ'}<br /><span className="num">{n.chave?.replace(/(.{4})/g, '$1 ')}</span>{qr && <div><img src={qr.imagem} width={150} height={150} alt="QR Code da nota" /></div>}</div></>}
    {entrega ? <div style={{ marginTop: 40, borderTop: '1px solid #000', textAlign: 'center' }}>Recebi a mercadoria em ordem</div> : <><hr /><div className="c">{eu.config.vendas.mensagem_cupom}</div></>}
  </>}</Folha>;
}

function Orcamento() {
  const { id } = useParams();
  const v = useDados<any>(`/vendas/${id}`).data;
  const logo = useLogoPronta();
  return <Folha pronto={!!v && logo} tipo="a4">{v && <div className="pilha"><TopoFolha titulo="Orçamento" numero={v.id} data={dataBr(v.criado_em)} extra={<div>Válido até {dataBr(v.valido_ate)}</div>} />{v.cliente && <div>Cliente: <b>{v.cliente}</b> {formataDoc(v.cliente_doc)} {formataFone(v.cliente_fone)}</div>}<table><thead><tr><th>Código</th><th>Produto</th><th className="dir">Quantidade</th><th className="dir">Preço</th><th className="dir">Total</th></tr></thead><tbody>{v.itens.map((i: any) => <tr key={i.id}><td>{i.codigo}</td><td>{comoVendido(i).nome}</td><td className="dir num">{qtd(comoVendido(i).quantidade)} {comoVendido(i).unidade}</td><td className="dir num">{reais(i.preco)}</td><td className="dir num">{reais(i.bruto)}</td></tr>)}</tbody></table><div className="lista-def num" style={{ marginLeft: 'auto', width: 260 }}>{v.desconto > 0 && <div><span>Desconto</span><span>−{reais(v.desconto)}</span></div>}{v.frete > 0 && <div><span>Frete</span><span>{reais(v.frete)}</span></div>}<div className="total"><span>Total</span><span>{reais(v.total)}</span></div></div>{v.obs && <p>{v.obs}</p>}<p>Atendimento: {v.vendedor}</p></div>}</Folha>;
}

function Recibo() {
  const { id } = useParams();
  const r = useDados<any>(`/recebimentos/${id}`).data;
  return <Folha pronto={!!r} tipo="cupom">{r && <><Topo /><hr /><div className="c forte">RECIBO DE PAGAMENTO {r.id}</div><div>{dataHoraBr(r.quando)}</div><div>Recebemos de {r.cliente}{r.doc && `, ${formataDoc(r.doc)}`}</div><Par c="tot" a="VALOR R$" b={numero2(r.valor)} /><div>Em {nomeForma(r.forma).toLowerCase()}</div><hr />{r.baixas.map((b: any) => <div key={b.id}><Par a={`${b.descricao} ${b.parcela ?? ''} (venc. ${dataBr(b.vencimento)})`} b={numero2(b.principal)} />{b.juros > 0 && <Par a="Juros e multa" b={numero2(b.juros)} />}</div>)}<hr /><Par c="forte" a="Ainda deve" b={reais(r.saldo_depois)} /><div className="c" style={{ marginTop: 34, borderTop: '1px solid #000' }}>{r.usuario}</div></>}</Folha>;
}

/** Só para treinar. O boleto de verdade é o PDF do Asaas. */
function BoletoTeste() {
  const { id } = useParams();
  const { eu } = useSessao();
  const b = useDados<any>(`/boletos/${id}`).data;
  const lido = b?.linha ? lerBoleto(b.linha, b.vencimento) : null;
  const barras = lido && !('erro' in lido) ? barrasItf(lido.barras) : [];
  const largura = barras.length ? barras.at(-1)!.x + barras.at(-1)!.w : 1;
  return <Folha pronto={!!b} tipo="a4">{b && <div className="pilha"><Topo /><h2 style={{ textAlign: 'center' }}>BOLETO DE TESTE, SEM VALOR. NÃO PAGUE.</h2><div className="linha entre" style={{ borderBottom: '2px solid #000', paddingBottom: 6 }}><b>000-0 Banco de teste</b><b className="num">{formataLinha(b.linha)}</b></div>
    <div className="lista-def"><Par a="Beneficiário" b={eu.config.empresa.nome} /><Par a="Pagador" b={`${b.cliente}, ${formataDoc(b.doc)}`} /><Par a="Referente a" b={`${b.descricao} ${b.parcela ?? ''}`} /><Par a="Nosso número" b={b.nosso_numero} /><Par a="Vencimento" b={dataBr(b.vencimento)} /><Par a="Valor" b={reais(b.valor)} /></div>
    <svg viewBox={`0 0 ${largura} 50`} preserveAspectRatio="none" style={{ width: '103mm', height: '13mm' }} shapeRendering="crispEdges" aria-label="Código de barras">{barras.map((x) => <rect key={x.x} x={x.x} width={x.w} height="50" />)}</svg></div>}</Folha>;
}

function Extrato() {
  const { id } = useParams();
  const c = useDados<any>(`/clientes/${id}`).data;
  return <Folha pronto={!!c} tipo="a4">{c && <div className="pilha"><Topo /><div className="linha entre"><h2>Extrato de {c.nome}</h2><span>{dataHoraBr(new Date().toLocaleString('sv-SE'))}</span></div><table><thead><tr><th>Vencimento</th><th>Origem</th><th className="dir">Valor</th><th className="dir">Juros e multa</th><th className="dir">Total hoje</th></tr></thead><tbody>{c.situacao.titulos.map((t: any) => <tr key={t.id}><td className="num">{dataBr(t.vencimento)}{t.atraso > 0 && ` (${t.atraso} dias)`}</td><td>{t.descricao} {t.parcela}</td><td className="dir num">{reais(t.saldo)}</td><td className="dir num">{reais(t.juros)}</td><td className="dir num">{reais(t.saldo + t.juros)}</td></tr>)}</tbody><tfoot><tr><td colSpan={4}>Total</td><td className="dir num">{reais(c.situacao.devendo + c.situacao.juros)}</td></tr></tfoot></table></div>}</Folha>;
}

const alvoCaixa = (id?: string, ps?: URLSearchParams) => `/caixas/${id}/relatorio${ps?.get('conferencia') ? `?conferencia=${ps.get('conferencia')}` : ''}`;
function CaixaImp() {
  const { id } = useParams();
  const [ps] = useSearchParams();
  const r = useDados<any>(alvoCaixa(id, ps)).data;
  const c = r?.caixa;
  return <Folha pronto={!!r} tipo="cupom">{r && <><Topo /><hr /><div className="c forte">{tituloRelatorio(r).toUpperCase()}</div><div>Abertura {dataHoraBr(c.aberto_em)}</div><div>{r.tipo === 'fechamento' ? 'Fechamento' : 'Conferido'} {dataHoraBr(r.ate)}</div><hr />
    <div className="forte">FECHAMENTO POR CATEGORIA</div>{categorias(r).map((x) => { const k = r.checklist?.find((y: any) => y.forma === x.forma); return <div key={x.forma} style={{ marginBottom: 4 }}><Par c="forte" a={nomeForma(x.forma)} b={numero2(x.sistema)} />{x.contado !== undefined && <Par a="  Contado" b={`${numero2(x.contado)}${x.contado === x.sistema ? '' : ` (${x.contado > x.sistema ? '+' : ''}${numero2(x.contado - x.sistema)})`}`} />}<div>{k ? (k.bateu ? `[X] Bateu${k.obs ? `: ${k.obs}` : ''}` : `[X] Não bateu: ${k.obs}`) : '[  ] Bateu   [  ] Não bateu'}</div></div>; })}
    <hr /><div className="forte">BOLETO E CARTEIRA</div>{r.prazo.length ? <>{r.prazo.map((v: any) => <Par key={v.id} a={`${v.id} ${v.cliente}${v.formas ? ` (${v.formas.split(',').map(nomeForma).join(' e ').toLowerCase()})` : ''}`} b={numero2(v.valor)} />)}<Par c="forte" a="Total" b={numero2(r.prazo.reduce((s: number, v: any) => s + v.valor, 0))} /></> : <div>Nenhuma venda.</div>}
    {r.precos && ([['VENDIDOS ABAIXO DO PREÇO', (x: any) => x.diferenca < 0], ['VENDIDOS ACIMA DO PREÇO', (x: any) => x.diferenca > 0]] as const).map(([t, f]) => <div key={t}><hr /><div className="forte">{t}</div>{r.precos.some(f) ? r.precos.filter(f).map((x: any, i: number) => <div key={i} style={{ marginBottom: 3 }}><div>{x.nome}, {qtd(x.quantidade)} {x.unidade}</div><Par a={`${numero2(x.tabela)} por ${numero2(x.cobrado)}`} b={`${x.diferenca > 0 ? '+' : ''}${numero2(x.diferenca)}`} /><div>{x.cliente ?? 'Cliente não identificado'}</div></div>) : <div>Nenhum.</div>}</div>)}
    <hr /><div className="forte">SUPRIMENTOS E SANGRIAS</div>{r.entradas.some((m: any) => m.tipo === 'sangria' || m.tipo === 'suprimento') ? r.entradas.filter((m: any) => m.tipo === 'sangria' || m.tipo === 'suprimento').map((m: any) => <div key={m.id}><Par a={`${m.quando.slice(11, 16)} ${m.tipo === 'sangria' ? 'Sangria' : 'Suprimento'}`} b={numero2(m.valor)} /><div>{m.obs}</div></div>) : <div>Nenhum.</div>}
    {c.obs && <><hr /><div>{c.obs}</div></>}<div className="c" style={{ marginTop: 34, borderTop: '1px solid #000' }}>{c.operador}</div></>}</Folha>;
}
/** Relatório completo em A4: de um caixa ou do dia inteiro. */
function FechamentoImp({ dia }: { dia?: boolean }) {
  const { id } = useParams();
  const [ps] = useSearchParams();
  const r = useDados<any>(dia ? `/fechamento-do-dia?dia=${id}` : alvoCaixa(id, ps)).data;
  return <Folha pronto={!!r} tipo="a4">{r && <div className="pilha"><Topo /><div className="linha entre"><h2>{tituloRelatorio(r)}</h2><span>{dia ? `Emitido em ${dataHoraBr(r.emitido)}` : `${dataHoraBr(r.caixa.aberto_em)} a ${dataHoraBr(r.ate)}`}</span></div>{dia ? <RelatorioMovimento r={r} papel /> : <RelatorioCaixa r={r} papel />}<div className="linha entre" style={{ marginTop: 40 }}><span style={{ borderTop: '1px solid #000', width: 240, textAlign: 'center' }}>{r.caixa?.operador ?? 'Caixa'}</span><span style={{ borderTop: '1px solid #000', width: 240, textAlign: 'center' }}>Conferido por</span></div></div>}</Folha>;
}

function ConferenciaImp() {
  const l = useDados<any[]>('/conferencias').data;
  return <Folha pronto={!!l} tipo="a4">{l && <div className="pilha"><Topo /><div className="linha entre"><h2>Conferência de estoque</h2><span>{dataHoraBr(new Date().toLocaleString('sv-SE'))}</span></div><table><thead><tr><th>Local</th><th>Código</th><th>Produto</th><th>Un.</th><th style={{ width: 110 }}>Contado</th></tr></thead><tbody>{l.filter((x) => !x.de_outra).map((x) => <tr key={x.id} style={{ height: 30 }}><td>{x.local}</td><td className="num">{x.codigo}</td><td>{x.nome}</td><td>{x.unidade}</td><td style={{ borderBottom: '1px solid #000' }} /></tr>)}</tbody></table><div style={{ marginTop: 30 }}>Contado por: ______________________________</div></div>}</Folha>;
}
function ContagemImp() {
  const { id } = useParams();
  const i = useDados<any>(`/inventarios/${id}`).data;
  return <Folha pronto={!!i} tipo="a4">{i && <><h2>{i.nome}</h2><table><thead><tr><th>Local</th><th>Código</th><th>Produto</th><th>Un.</th><th style={{ width: 110 }}>Contado</th></tr></thead><tbody>{i.faltam.map((p: any) => <tr key={p.id}><td>{p.local}</td><td>{p.codigo}</td><td>{p.nome}</td><td>{p.unidade}</td><td style={{ borderBottom: '1px solid #000' }} /></tr>)}</tbody></table></>}</Folha>;
}

/** Código de barras EAN-13 em SVG. */
function Barras({ ean }: { ean: string }) {
  const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
  const P = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];
  const R = L.map((x) => [...x].map((b) => (b === '0' ? '1' : '0')).join(''));
  const G = R.map((x) => [...x].reverse().join(''));
  const d = [...ean].map(Number);
  const bits = `101${d.slice(1, 7).map((n, i) => (P[d[0]!]![i] === 'L' ? L : G)[n]).join('')}01010${d.slice(7).map((n) => R[n]).join('')}101`;
  return <svg viewBox="0 0 95 30" preserveAspectRatio="none" style={{ width: '100%', height: '8mm', display: 'block' }} shapeRendering="crispEdges" aria-label={ean}>{[...bits].map((b, i) => b === '1' && <rect key={i} x={i} y="0" width="1.02" height="30" />)}</svg>;
}
const TAM = { '50x30': [50, 30], '60x40': [60, 40], '100x30': [100, 30] } as const;
function Etiquetas() {
  const [ps] = useSearchParams();
  const ids = (ps.get('ids') ?? '').split(',').filter(Boolean).slice(0, 100);
  const [tam, setTam] = useState<keyof typeof TAM>('60x40');
  const [n, setN] = useState<number | null>(1);
  const [w, h] = TAM[tam];
  if (!ids.length) return <Vazio>Nenhum produto escolhido.</Vazio>;
  return <div style={{ background: '#fff', minHeight: '100%', padding: 12 }}><div className="nao-imprime linha" style={{ paddingBottom: 12 }}><Campo rotulo="Tamanho (mm)"><Lista valor={tam} aoMudar={(x) => setTam(x as '60x40')} opcoes={Object.keys(TAM).map((k) => [k, k.replace('x', ' x ')])} /></Campo><Campo rotulo="Cópias de cada"><Numero casas={0} valor={n} aoMudar={setN} /></Campo><button className="bt pri" style={{ alignSelf: 'end' }} onClick={() => window.print()}>Imprimir</button></div><div className="etiquetas">{ids.flatMap((id) => Array.from({ length: Math.min(n || 1, 200) }, (_, i) => <Etiqueta key={`${id}-${i}`} id={id} w={w} h={h} />))}</div></div>;
}
/** `12` é o produto; `12e5`, a embalagem 5 dele. */
function Etiqueta({ id, w, h }: { id: string; w: number; h: number }) {
  const [prod, emb] = id.split('e');
  const d = useDados<any>(`/produtos/${prod}`).data;
  const e = emb && d?.embalagens.find((x: any) => x.id === Number(emb));
  const p = d && (e ? { ...d, nome: `${d.nome}, ${e.nome}`, preco: precoVenda({ preco: d.preco }, e, 0).preco, unidade: e.unidade, ean: e.ean, preco_atacado: null } : d);
  return <div className="etiqueta" style={{ width: `${w}mm`, height: `${h}mm` }}>{p && <><div style={{ fontWeight: 650, fontSize: h >= 40 ? 13 : 11.5, lineHeight: 1.15, maxHeight: '2.4em', overflow: 'hidden' }}>{p.nome}</div><div className="num" style={{ fontSize: h >= 40 ? 25 : 19, fontWeight: 800, lineHeight: 1 }}>{reais(p.preco)}<span style={{ fontSize: 11, fontWeight: 500 }}> /{p.unidade}</span></div>{p.preco_atacado && <div style={{ fontSize: 10.5 }}>{reais(p.preco_atacado)} a partir de {qtd(p.qtd_atacado)}</div>}{p.ean?.length === 13 && eanValido(p.ean) ? <div><Barras ean={p.ean} /><div className="num" style={{ fontSize: 9, textAlign: 'center' }}>{p.ean}</div></div> : <div style={{ fontSize: 10 }}>Cód. {p.codigo}</div>}</>}</div>;
}

export function Imprimir() {
  return <Routes><Route path="venda/:id" element={<Cupom />} /><Route path="folha/:id" element={<VendaFolha />} /><Route path="entrega/:id" element={<Cupom entrega />} /><Route path="orcamento/:id" element={<Orcamento />} /><Route path="recibo/:id" element={<Recibo />} /><Route path="boleto/:id" element={<BoletoTeste />} /><Route path="extrato/:id" element={<Extrato />} /><Route path="caixa/:id" element={<CaixaImp />} /><Route path="fechamento/:id" element={<FechamentoImp />} /><Route path="dia/:id" element={<FechamentoImp dia />} /><Route path="contagem/:id" element={<ContagemImp />} /><Route path="conferencia" element={<ConferenciaImp />} /><Route path="etiquetas" element={<Etiquetas />} /></Routes>;
}
