import { CheckCheck, FileUp } from 'lucide-react';
import { useState } from 'react';
import { dataBr, reais, somaDias } from '../../../shared/numeros.ts';
import { avisar, avisarErro, Campo, Cartao, Estado, Faixa, hojeIso, JanelaForm, Lista, Pagina, PedirMotivo, Periodo, Segmento, Tabela, Texto, useDados, useGravar, Vazio } from '../componentes/base.tsx';
import { consulta, lerTexto } from '../lib/api.ts';
import { usePode, useSessao } from '../lib/sessao.tsx';

const Valor = ({ v }: { v: number }) => <span className={`num forte ${v > 0 ? 'bom' : ''}`}>{v < 0 ? '−' : '+'}{reais(Math.abs(v))}</span>;

/** Extrato do banco de um lado, o que o sistema registrou do outro. */
export function Conciliacao() {
  const pode = usePode();
  const { eu } = useSessao();
  const mexe = pode('financeiro.editar');
  const [p, setP] = useState({ de: somaDias(hojeIso(), -30), ate: hojeIso() });
  const [conta, setConta] = useState('');
  const [ver, setVer] = useState<'abertas' | 'feitas' | 'faltando'>('abertas');
  const [tela, setTela] = useState<null | { t: 'casar' | 'lancar' | 'ignorar'; l: any }>(null);
  const q = useDados<any>(`/conciliacao${consulta({ ...p, conta })}`);
  const g = useGravar('Feito.', () => setTela(null));
  const imp = useGravar<any>(null, (r) => { avisar(`${r.novas} ${r.novas === 1 ? 'lançamento novo' : 'lançamentos novos'}${r.repetidas ? `, ${r.repetidas} já estavam aqui` : ''}.`); setConta(r.conta); setP({ de: r.de, ate: r.ate }); setVer('abertas'); });
  const certas = useGravar<{ n: number }>(null, (r) => avisar(`${r.n} ${r.n === 1 ? 'lançamento confirmado' : 'lançamentos confirmados'}.`));
  const importar = async (f?: File) => { if (!f) return; try { imp.mutate(['POST', '/conciliacao/importar', { texto: await lerTexto(f), arquivo: f.name }]); } catch (e) { avisarErro(e); } };
  const d = q.data;
  const abertas = d?.linhas.filter((l: any) => l.status === 'aberta') ?? [];
  const feitas = d?.linhas.filter((l: any) => l.status !== 'aberta') ?? [];
  const manda = (l: any, rota: string, corpo?: object) => g.mutate(['POST', `/conciliacao/${l.id}/${rota}`, corpo ?? {}]);
  const botao = <label className={`bt ${d?.conta ? '' : 'pri'}`} style={{ cursor: 'pointer' }}><FileUp size={16} />{imp.isPending ? 'Lendo…' : 'Importar extrato'}<input type="file" accept=".ofx,.csv,.txt" hidden onChange={(e) => { void importar(e.target.files?.[0]); e.target.value = ''; }} /></label>;
  return (
    <Pagina titulo="Conciliação bancária" sub="Confira se tudo o que o sistema registrou passou mesmo pelo banco." acoes={mexe && <>{botao}{d?.resumo.certas > 0 && <button className="bt pri" disabled={certas.isPending} onClick={() => certas.mutate(['POST', '/conciliacao/certas', { conta: d.conta, ...p }])}><CheckCheck size={16} />Confirmar {d.resumo.certas === 1 ? 'o certo' : `os ${d.resumo.certas} certos`}</button>}</>}>
      <Estado q={q}>{d && (!d.conta ? <Cartao><div className="pilha"><h3>Comece pelo extrato</h3><p>No site ou aplicativo do seu banco, abra o extrato e baixe em <b>OFX</b> (às vezes chamado de Money). Se não houver, serve o CSV.</p>{mexe && <div className="linha">{botao}{eu.config.loja_ficticia && <a className="bt" href="/api/conciliacao/exemplo" download>Baixar um extrato de exemplo</a>}</div>}<p className="fraco mini">O arquivo é lido aqui no sistema da loja. Nenhuma senha do banco é pedida.</p></div></Cartao> : <>
        <div className="linha">{d.contas.length > 1 && <div style={{ width: 220 }}><Lista aria-label="Conta" valor={d.conta} aoMudar={setConta} opcoes={d.contas.map((c: any) => [c.conta, c.conta])} /></div>}<Periodo valor={p} aoMudar={setP} /></div>
        <div className="grade">
          <div className="cartao dado"><span className="fraco">Entrou no banco</span><b className="num bom">{reais(d.resumo.entrou)}</b></div>
          <div className="cartao dado"><span className="fraco">Saiu do banco</span><b className="num">{reais(d.resumo.saiu)}</b></div>
          <div className="cartao dado"><span className="fraco">Conciliado</span><b className="num">{d.resumo.conciliadas} de {d.resumo.total}</b></div>
          {d.saldo && <div className="cartao dado"><span className="fraco">Saldo no banco</span><b className="num">{reais(d.saldo.saldo)}</b><span className="mini fraco">em {dataBr(d.saldo.ate)}</span></div>}
        </div>
        <Segmento valor={ver} aoMudar={setVer} opcoes={[['abertas', `Para conferir (${abertas.length})`], ['feitas', `Conciliados (${feitas.length})`], ['faltando', `No sistema e não no banco (${d.faltando.length})`]]} />
        {ver === 'abertas' && <section className="cartao">{abertas.length ? <Tabela><table><thead><tr><th>Dia</th><th>No banco</th><th className="dir">Valor</th><th>No sistema</th><th /></tr></thead><tbody>{abertas.map((l: any) => <tr key={l.id}><td className="num">{dataBr(l.data)}</td><td>{l.descricao}</td><td className="dir"><Valor v={l.valor} /></td>
          <td>{l.sugestao ? <>{l.sugestao.pessoa && <b>{l.sugestao.pessoa}, </b>}{l.sugestao.descricao}<div className="mini fraco num">{dataBr(l.sugestao.data)}, {reais(Math.abs(l.sugestao.valor))} <span className={`selo ${l.sugestao.certa ? 'bom' : 'alerta'}`}>{l.sugestao.certa ? 'Certo' : 'Confira'}</span></div></> : l.titulos.length ? l.titulos.map((t: any) => <div key={t.id}>{t.pessoa && <b>{t.pessoa}, </b>}{t.descricao} {t.parcela}<div className="mini fraco num">Conta em aberto, vence {dataBr(t.vencimento)}</div>{mexe && <button className="bt p" disabled={g.isPending} onClick={() => manda(l, 'baixar', { titulo_id: t.id })}>{l.valor < 0 ? 'Marcar como paga' : 'Marcar como recebida'}</button>}</div>) : <span className="fraco">Não achei no sistema</span>}</td>
          <td className="dir">{mexe && <div className="linha" style={{ justifyContent: 'flex-end', gap: 6 }}>{l.sugestao && <button className="bt p pri" disabled={g.isPending} onClick={() => manda(l, 'casar', { refs: [l.sugestao.ref] })}>É este</button>}<button className="bt p" onClick={() => setTela({ t: 'casar', l })}>Procurar</button>{!l.sugestao && <button className="bt p" onClick={() => setTela({ t: 'lancar', l })}>Lançar novo</button>}<button className="bt p leve" onClick={() => setTela({ t: 'ignorar', l })}>Ignorar</button></div>}</td></tr>)}</tbody></table></Tabela> : <Vazio>Tudo conferido neste período.</Vazio>}</section>}
        {ver === 'feitas' && <section className="cartao">{feitas.length ? <Tabela><table><thead><tr><th>Dia</th><th>No banco</th><th className="dir">Valor</th><th>No sistema</th><th /></tr></thead><tbody>{feitas.map((l: any) => <tr key={l.id}><td className="num">{dataBr(l.data)}</td><td>{l.descricao}</td><td className="dir"><Valor v={l.valor} /></td><td>{l.status === 'ignorada' ? <><span className="selo">Ignorado</span> {l.obs}</> : l.refs.map((r: any) => <div key={r.ref}>{r.pessoa && <b>{r.pessoa}, </b>}{r.descricao}{r.sumiu && <> <span className="selo ruim">Cancelado ou mudado depois</span></>}</div>)}{l.status !== 'ignorada' && l.obs && <div className="mini fraco">{l.obs}</div>}<div className="mini fraco">por {l.usuario}</div></td><td className="dir">{mexe && <button className="bt p leve" disabled={g.isPending} onClick={() => confirm('Desfazer esta conferência? As contas lançadas continuam no sistema.') && manda(l, 'desfazer')}>Desfazer</button>}</td></tr>)}</tbody></table></Tabela> : <Vazio>Nada conciliado ainda.</Vazio>}</section>}
        {ver === 'faltando' && <><Faixa tipo="alerta">O sistema registrou, mas o banco não mostra. Pode ser um Pix que não caiu, um pagamento lançado errado ou um depósito de outra conta.</Faixa><section className="cartao">{d.faltando.length ? <Tabela><table><thead><tr><th>Dia</th><th>No sistema</th><th className="dir">Valor</th></tr></thead><tbody>{d.faltando.map((x: any) => <tr key={x.ref}><td className="num">{dataBr(x.data)}</td><td>{x.pessoa && <b>{x.pessoa}, </b>}{x.descricao}</td><td className="dir"><Valor v={x.valor} /></td></tr>)}</tbody></table></Tabela> : <Vazio>Nada faltando no banco.</Vazio>}</section></>}
      </>)}</Estado>
      {tela?.t === 'casar' && <Casar l={tela.l} aoFechar={() => setTela(null)} gravando={g.isPending} aoGravar={(refs) => manda(tela.l, 'casar', { refs })} />}
      {tela?.t === 'lancar' && <Lancar l={tela.l} aoFechar={() => setTela(null)} gravando={g.isPending} aoGravar={(x) => manda(tela.l, 'lancar', x)} />}
      {tela?.t === 'ignorar' && <PedirMotivo titulo="Ignorar este lançamento" texto={<>{tela.l.descricao}, {reais(Math.abs(tela.l.valor))}. Use para transferência entre contas suas, por exemplo.</>} botao="Ignorar" gravando={g.isPending} aoFechar={() => setTela(null)} aoConfirmar={(motivo) => manda(tela.l, 'ignorar', { motivo })} />}
    </Pagina>
  );
}

function Casar({ l, aoFechar, aoGravar, gravando }: { l: any; aoFechar: () => void; aoGravar: (r: string[]) => void; gravando: boolean }) {
  const q = useDados<any[]>(`/conciliacao/${l.id}/opcoes`, { manter: false });
  const [s, setS] = useState<string[]>([]);
  const [t, setT] = useState('');
  const soma = (q.data ?? []).filter((x) => s.includes(x.ref)).reduce((a, x) => a + x.valor, 0);
  const lista = (q.data ?? []).filter((x) => s.includes(x.ref) || !t || `${x.pessoa ?? ''} ${x.descricao} ${reais(Math.abs(x.valor))}`.toLowerCase().includes(t.toLowerCase()));
  return <JanelaForm titulo={`Achar no sistema: ${reais(Math.abs(l.valor))}`} tam="g" botao="Confirmar" aoFechar={aoFechar} gravando={gravando} aoGravar={() => (s.length ? aoGravar(s) : avisarErro('Marque o lançamento.'))}><div className="pilha">
    <p className="fraco">{dataBr(l.data)}, {l.descricao}. Pode marcar mais de um, quando o banco juntou os valores.</p><Texto valor={t} aoMudar={setT} placeholder="Nome ou valor" aria-label="Procurar" />
    <Estado q={q}>{lista.length ? <div style={{ maxHeight: 340, overflowY: 'auto' }}><table><tbody>{lista.map((x) => <tr key={x.ref}><td><label className="linha" style={{ gap: 8, flexWrap: 'nowrap', cursor: 'pointer' }}><input type="checkbox" checked={s.includes(x.ref)} onChange={() => setS(s.includes(x.ref) ? s.filter((r) => r !== x.ref) : [...s, x.ref])} /><span>{x.pessoa && <b>{x.pessoa}, </b>}{x.descricao}<span className="mini fraco num"> {dataBr(x.data)}</span></span></label></td><td className="dir num">{reais(Math.abs(x.valor))}</td></tr>)}</tbody></table></div> : <Vazio>Nada parecido perto desta data.</Vazio>}</Estado>
    {s.length > 0 && <Faixa tipo={soma === l.valor ? 'bom' : 'alerta'}>Marcado: {reais(Math.abs(soma))}. {soma === l.valor ? 'Bate com o banco.' : `Diferença de ${reais(Math.abs(soma - l.valor))}.`}</Faixa>}
  </div></JanelaForm>;
}
function Lancar({ l, aoFechar, aoGravar, gravando }: { l: any; aoFechar: () => void; aoGravar: (x: object) => void; gravando: boolean }) {
  const cats = useDados<any[]>('/categorias-financeiras');
  const [d, setD] = useState({ descricao: l.descricao as string, categoria_id: '' });
  return <JanelaForm titulo={l.valor < 0 ? 'Lançar como conta paga' : 'Lançar como recebimento'} botao="Lançar" aoFechar={aoFechar} gravando={gravando} aoGravar={() => (d.categoria_id ? aoGravar({ ...d, categoria_id: Number(d.categoria_id) }) : avisarErro('Escolha a categoria.'))}><div className="pilha">
    <p className="num">{dataBr(l.data)}, {reais(Math.abs(l.valor))}. Tarifa do banco, rendimento ou conta que ninguém lançou.</p>
    <Campo rotulo="Descrição"><Texto valor={d.descricao} aoMudar={(descricao) => setD({ ...d, descricao })} required /></Campo><Campo rotulo="Categoria"><Lista vazio="Escolher" valor={d.categoria_id} aoMudar={(categoria_id) => setD({ ...d, categoria_id })} opcoes={(cats.data ?? []).filter((c) => c.tipo === (l.valor < 0 ? 'pagar' : 'receber')).map((c) => [c.id, c.nome])} /></Campo></div></JanelaForm>;
}
