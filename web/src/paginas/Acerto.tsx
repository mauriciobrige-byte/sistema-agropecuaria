import { ArrowLeft } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import { dataBr, pct, reais } from '../../../shared/numeros.ts';
import { nomeForma } from '../../../shared/regras.ts';
import { Cartao, Estado, Faixa, Pagina, type Per, Periodo, Tabela, useDados, Vazio } from '../componentes/base.tsx';
import { baixarArquivo, consulta, paraCsv } from '../lib/api.ts';
import { useSessao } from '../lib/sessao.tsx';
import { Acoes, planilha } from './Comparar.tsx';

const TIPO: Record<string, string> = { venda: 'À vista', troca: 'Troca da forma de pagamento', conta: 'Conta paga', desfeito: 'Pagamento desfeito', devolucao: 'Devolução', cancelamento: 'Venda cancelada' };
const oque = (e: any) => [TIPO[e.tipo], e.parcela && `parcela ${e.parcela}`, e.forma && e.tipo !== 'desfeito' && String(e.forma).split(',').map(nomeForma).join(' + ')].filter(Boolean).join(', ');
const valor = (v: number) => <span className={v < 0 ? 'ruim' : ''}>{reais(v)}</span>;

/** Acerto com os funcionários: só o que os clientes já pagaram, no mês em que pagaram. */
export function Acerto({ p, setP, troca }: { p: Per; setP: (p: Per) => void; troca: ReactNode }) {
  const q = useDados<{ linhas: any[] }>(`/acerto${consulta(p)}`);
  const [ver, setVer] = useState<number | null>(null);
  const d = q.data;
  const s = (k: string) => (d?.linhas ?? []).reduce((a, x) => a + x[k], 0);
  return <Pagina titulo="Acerto com os funcionários" sub={`Recebido de ${dataBr(p.de)} a ${dataBr(p.ate)}`} acoes={!ver && d && d.linhas.length > 0 && <Acoes aoBaixar={() => baixarArquivo(`acerto-${p.de}-${p.ate}.csv`, paraCsv([['Vendedor', 'Vendas com recebimento', 'Recebido', 'Comissão média (%)', 'Comissão a pagar', 'Falta o cliente pagar', 'Comissão futura'], ...d.linhas.map((x) => [x.nome, x.vendas, planilha(x.recebido), planilha(x.pct), planilha(x.comissao), planilha(x.falta), planilha(x.falta_comissao)])]))} />}>
    <div className="nao-imprime">{troca}</div>
    <div className="nao-imprime linha">{ver && <button className="bt" onClick={() => setVer(null)}><ArrowLeft size={16} />Todos</button>}<Periodo valor={p} aoMudar={setP} /></div>
    {ver ? <Pessoa id={ver} p={p} /> : <Estado q={q}>{d && <Cartao dentro={false}>{d.linhas.length ? <Tabela><table><thead><tr><th>Vendedor</th><th className="dir">Recebido</th><th className="dir">Comissão</th><th className="dir">A pagar</th><th className="dir">Falta o cliente pagar</th><th className="dir">Comissão futura</th></tr></thead>
      <tbody>{d.linhas.map((x) => <tr key={x.id}><td><button className="bt leve p" style={{ margin: '-4px -10px', color: 'var(--verde)' }} onClick={() => setVer(x.id)}>{x.nome}</button>{x.atrasados !== 0 && <div className="mini alerta">Tem pagamento lançado depois. Abra para conferir.</div>}</td><td className="dir num">{valor(x.recebido)}</td><td className="dir num">{pct(Math.round(x.pct / 10) * 10)}</td><td className="dir num forte">{valor(x.comissao)}</td><td className="dir num">{x.falta ? reais(x.falta) : ''}</td><td className="dir num fraco">{x.falta_comissao ? reais(x.falta_comissao) : ''}</td></tr>)}</tbody>
      <tfoot><tr><td>Total</td><td className="dir num">{reais(s('recebido'))}</td><td /><td className="dir num">{reais(s('comissao'))}</td><td className="dir num">{reais(s('falta'))}</td><td className="dir num">{reais(s('falta_comissao'))}</td></tr></tfoot></table></Tabela> : <Vazio>Nada recebido neste período.</Vazio>}</Cartao>}</Estado>}
    <p className={`fraco mini ${ver ? 'nao-imprime' : ''}`}>A comissão cai no mês em que o cliente pagou. À vista, Pix e cartão contam no dia da venda. Boleto e carteira contam quando a conta é paga, e só a parte paga. Juros e frete não entram. Devolução e cancelamento descontam no mês em que acontecem. O percentual é o que a pessoa tinha no dia da venda.</p>
  </Pagina>;
}

function Pessoa({ id, p }: { id: number; p: Per }) {
  const { eu } = useSessao();
  const q = useDados<any>(`/acerto/${id}${consulta(p)}`, { manter: false });
  const d = q.data, r = d?.resumo;
  const tabela = (l: any[]) => <Tabela><table><thead><tr><th>Recebido em</th><th>Venda</th><th>Cliente</th><th>O que foi</th><th className="dir">Recebido</th><th className="dir">%</th><th className="dir">Comissão</th></tr></thead><tbody>{l.map((e, i) => <tr key={i}><td className="num">{dataBr(e.data)}</td><td><Link to={`/vendas/${e.venda_id}`}>{e.venda_id}</Link>{e.vendida_em.slice(0, 10) !== e.data && <div className="mini fraco num" style={{ whiteSpace: 'nowrap' }}>de {dataBr(e.vendida_em.slice(0, 10))}</div>}</td><td>{e.cliente ?? 'Consumidor'}</td><td>{oque(e)}</td><td className="dir num">{valor(e.recebido)}</td><td className="dir num">{pct(e.pct)}</td><td className="dir num forte">{valor(e.comissao)}</td></tr>)}</tbody></table></Tabela>;
  return <Estado q={q}>{d && <div className="pilha acerto">
    <div className="linha entre"><div><h2>{d.nome}</h2><span className="fraco">Hoje recebe {pct(d.comissao)} de comissão</span></div><Acoes aoBaixar={() => baixarArquivo(`acerto-${d.nome}-${p.de}-${p.ate}.csv`, paraCsv([['Recebido em', 'Venda', 'Vendida em', 'Cliente', 'O que foi', 'Recebido', 'Percentual', 'Comissão'], ...d.recebidos.map((e: any) => [dataBr(e.data), e.venda_id, dataBr(e.vendida_em.slice(0, 10)), e.cliente ?? 'Consumidor', oque(e), planilha(e.recebido), planilha(e.pct), planilha(e.comissao)])]))} /></div>
    <div className="grade"><div className="cartao dado"><span className="fraco">Comissão a pagar</span><b className="num">{valor(r.comissao)}</b></div><div className="cartao dado"><span className="fraco">Recebido dos clientes</span><b className="num">{valor(r.recebido)}</b><span className="mini fraco">em {r.vendas} {r.vendas === 1 ? 'venda' : 'vendas'}</span></div>{r.falta > 0 && <div className="cartao dado"><span className="fraco">Comissão futura</span><b className="num">{reais(r.falta_comissao)}</b><span className="mini fraco">quando os clientes pagarem {reais(r.falta)}</span></div>}</div>
    {d.atrasados.length > 0 && <><Faixa tipo="alerta">Estes pagamentos são de antes de {dataBr(p.de)}, mas só foram lançados depois. A comissão deles, {reais(r.atrasados)}, <b>não está somada acima</b>. Confira se já entrou no acerto anterior.</Faixa><Cartao titulo="Lançados depois" dentro={false}>{tabela(d.atrasados)}</Cartao></>}
    <Cartao titulo="Recebido no período" dentro={false}>{d.recebidos.length ? tabela(d.recebidos) : <Vazio>Nada recebido neste período.</Vazio>}</Cartao>
    {d.abertos.length > 0 && <div className="nao-imprime"><Cartao titulo="Ainda não recebido: a comissão cai quando o cliente pagar" dentro={false}><Tabela><table><thead><tr><th>Venda</th><th>Cliente</th><th>Próximo vencimento</th><th className="dir">Falta pagar</th><th className="dir">Comissão futura</th></tr></thead><tbody>{d.abertos.map((v: any) => <tr key={v.venda_id}><td><Link to={`/vendas/${v.venda_id}`}>{v.venda_id}</Link><div className="mini fraco num">de {dataBr(v.vendida_em.slice(0, 10))}</div></td><td>{v.cliente ?? 'Consumidor'}</td><td className="num">{v.vencimento && dataBr(v.vencimento)}</td><td className="dir num">{reais(v.falta)}</td><td className="dir num">{reais(v.comissao)}</td></tr>)}</tbody></table></Tabela></Cartao></div>}
    <div className="so-imprime assina"><p>Recebi de {eu.config?.empresa?.nome ?? 'a loja'} o valor de {reais(r.comissao)}, da comissão sobre o que foi recebido de {dataBr(p.de)} a {dataBr(p.ate)}.</p><div><span>{d.nome}</span><span>Pela loja</span><span>Data</span></div></div>
  </div>}</Estado>;
}
