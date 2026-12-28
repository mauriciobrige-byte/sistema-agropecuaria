import { Check, ListPlus, Printer, RefreshCw, Sparkles, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { dataBr, dataHoraBr, pct, qtd, reais } from '../../../shared/numeros.ts';
import { CAUSAS } from '../../../shared/regras.ts';
import { avisar, avisarErro, Campo, Cartao, Escolher, Estado, Faixa, Janela, JanelaForm, Lista, Periodo, periodoPadrao, Segmento, Texto, useDados, useGravar, Vazio } from '../componentes/base.tsx';
import { QtdEstoque } from '../componentes/embalagens.tsx';
import { consulta, imprimir } from '../lib/api.ts';
import { usePode } from '../lib/sessao.tsx';

const MOTIVO: Record<string, [string, string]> = {
  diferenca: ['Deu diferença na última contagem', 'ruim'], negativo: ['Saldo negativo no sistema', 'ruim'], ajustes: ['Muitos ajustes manuais', 'ruim'],
  nunca: ['Nunca foi contado', 'alerta'], tempo: ['Muito tempo sem contar', 'alerta'], surpresa: ['Sorteado', 'info'], pedido: ['Incluído por alguém', ''], juntado: ['Cadastros juntados', 'info'],
};
const MOV: Record<string, string> = { correcao: 'Saldo corrigido', ajuste: 'Correções manuais', perda: 'Perdas lançadas', uso: 'Uso interno', vencido: 'Descartes por validade', cancelamento: 'Vendas canceladas', devolucao: 'Devoluções', inventario: 'Acertos de contagem' };
const Dif = ({ v, un }: { v: number; un?: string }) => <span className={`num forte ${v < 0 ? 'ruim' : v > 0 ? 'alerta' : 'bom'}`}>{v === 0 ? 'Certo' : <>{v > 0 ? 'Sobram ' : 'Faltam '}{qtd(Math.abs(v))} {un}</>}</span>;

type Ver = 'contar' | 'diferencas' | 'resultados';
export function Conferencia() {
  const pode = usePode();
  const [ps, setPs] = useSearchParams();
  const analisa = pode('estoque.divergencias');
  const vistas = ([['contar', 'Para contar', 'estoque.inventario'], ['diferencas', 'Diferenças', 'estoque.divergencias'], ['resultados', 'Resultados', 'estoque.divergencias']] as const).filter((v) => pode(v[2]));
  const ver = (vistas.some((v) => v[0] === ps.get('ver')) ? ps.get('ver') : vistas[0]![0]) as Ver;
  return <>
    {analisa && <div><Segmento valor={ver} aoMudar={(v) => setPs({ aba: 'conferencia', ver: v })} opcoes={vistas.map((v) => [v[0], v[1]] as const)} /></div>}
    {ver === 'contar' ? <Contar /> : ver === 'diferencas' ? <Diferencas /> : <Resultados />}
  </>;
}

/** Contagem às cegas: a tela não mostra saldo nem diz se bateu. */
function Contar() {
  const pode = usePode();
  const analisa = pode('estoque.divergencias');
  const q = useDados<any[]>('/conferencias', { cada: 60_000 });
  const [n, setN] = useState<Record<number, number | null>>({});
  const [busca, setBusca] = useState('');
  const [incluir, setIncluir] = useState(false);
  const [perg, setPerg] = useState<any>(null);
  const lista = useRef<HTMLDivElement>(null);
  const g = useGravar();
  const gerar = useGravar<{ novos: number }>(null, (r) => avisar(r.novos ? `${r.novos} ${r.novos === 1 ? 'produto entrou' : 'produtos entraram'} na lista.` : 'A lista de hoje já está completa. Conte estes primeiro.'));
  const itens = q.data ?? [];
  const l = itens.filter((x) => !busca || [x.nome, x.codigo, x.ean, x.local].some((t) => t?.toString().toLowerCase().includes(busca.trim().toLowerCase())));
  const anotar = (x: any) => { const v = n[x.id]; if (v === null || v === undefined) return avisarErro('Informe quanto contou. Se não há nenhum, digite 0.'); g.mutate(['POST', `/conferencias/${x.id}/contagem`, { contado: v }], { onSuccess: (r: any) => { avisar(`${x.nome}: anotado.`); setBusca(''); if (r?.pergunta) setPerg(r.pergunta); } }); };
  return <>
    <div className="linha entre"><p className="fraco cresce">Conte o que está na prateleira e anote. Você não precisa saber quanto deveria ter.</p>
      <div className="linha">{itens.length > 0 && <button className="bt" onClick={() => imprimir('conferencia')}><Printer size={16} />Folha para contar</button>}{pode('produtos.ver') && <button className="bt" onClick={() => setIncluir(true)}><ListPlus size={16} />Incluir produto</button>}<button className="bt pri" disabled={gerar.isPending} onClick={() => gerar.mutate(['POST', '/conferencias/gerar'])}><RefreshCw size={16} />Gerar produtos para conferir</button></div></div>
    <Estado q={q}>{itens.length ? <section className="cartao" ref={lista}>
      <form style={{ padding: 14, borderBottom: '1px solid var(--linha)' }} onSubmit={(e) => { e.preventDefault(); const alvo = l.find((x) => [x.codigo, x.ean].includes(busca.trim())) ?? l[0]; if (alvo) lista.current?.querySelector<HTMLInputElement>(`[data-item="${alvo.id}"] input`)?.focus(); }}>
        <input className="ent" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Leia o código de barras ou digite o nome" aria-label="Achar na lista" />
      </form>
      {l.map((x) => <form key={x.id} data-item={x.id} className="conta" onSubmit={(e) => { e.preventDefault(); anotar(x); }}>
        <div className="cresce"><div className="forte">{x.nome}</div><div className="mini fraco">{[`Cód. ${x.codigo}`, x.local && `Local: ${x.local}`, x.categoria].filter(Boolean).join(' · ')}</div>
          <div className="linha" style={{ gap: 6, marginTop: 4 }}>{x.status === 'recontar' && <span className="selo alerta">Segunda contagem</span>}{x.motivo && <span className={`selo ${MOTIVO[x.motivo]?.[1]}`}>{MOTIVO[x.motivo]?.[0] ?? x.motivo}</span>}{!!x.controla_lote && <span className="selo">Some todos os lotes</span>}</div></div>
        {x.de_outra ? <span className="fraco mini">Você já contou. Outra pessoa precisa contar também.</span> : <>
          <div className="qt"><QtdEstoque p={x} rotulo={`Quantidade de ${x.nome}`} valor={n[x.id] ?? null} aoMudar={(v) => setN((a) => ({ ...a, [x.id]: v }))} /></div>
          <button className="bt pri" disabled={g.isPending}><Check size={16} />Anotar</button></>}
        {analisa && x.status === 'pendente' && <button type="button" className="bt leve" aria-label={`Tirar ${x.nome} da lista`} title="Tirar da lista" onClick={() => confirm(`Tirar ${x.nome} da lista? Fica registrado.`) && g.mutate(['POST', `/conferencias/${x.id}/decidir`, { acao: 'retirar' }])}><X size={16} /></button>}
      </form>)}
      {!l.length && <Vazio>Este produto não está na lista de hoje.</Vazio>}
    </section> : <section className="cartao"><Vazio>Nada para contar agora. O sistema escolhe os próximos produtos amanhã, ou gere mais acima.</Vazio></section>}</Estado>
    {perg && <PerguntaNota id={perg.conferencia_id} nome={perg.nome} aoFechar={() => setPerg(null)} />}
    {incluir && <Janela titulo="Incluir na conferência" aoFechar={() => setIncluir(false)}><div style={{ minHeight: 260 }}><Escolher url="/produtos" autoFocus placeholder="Código ou nome" detalhe={() => ''} aoEscolher={(p) => p && g.mutate(['POST', '/conferencias', { produto_id: p.id }], { onSuccess: () => { setIncluir(false); avisar('Incluído na lista.'); } })} /></div></Janela>}
  </>;
}

function Diferencas() {
  const q = useDados<any[]>('/conferencias/diferencas', { cada: 60_000 });
  const [ver, setVer] = useState<number | null>(null);
  return <>
    <p className="fraco">Nada muda no estoque até alguém que não contou analisar e decidir. Valores pelo custo do produto.</p>
    <Estado q={q}><section className="cartao rolagem">{q.data?.length ? <table><thead><tr><th>Produto</th><th>Diferença</th><th className="dir">Valor</th><th>Última contagem</th><th>Situação</th></tr></thead><tbody>{q.data.map((x) => <tr key={x.id} className="toca" onClick={() => setVer(x.id)}>
      <td className="forte"><button className="bt leve" style={{ padding: 0, textAlign: 'left', whiteSpace: 'normal' }}>{x.nome}</button><div className="mini fraco">{MOTIVO[x.motivo]?.[0]}</div></td><td><Dif v={x.diferenca} un={x.unidade} /></td><td className="dir num">{x.valor === null ? '' : reais(x.valor)}</td><td>{x.contou}<div className="mini fraco num">{dataHoraBr(x.quando)}</div></td>
      <td>{x.status === 'recontar' ? <span className="selo alerta">Esperando segunda contagem</span> : <span className="selo ruim">Para analisar{x.vezes > 1 && `, ${x.vezes} contagens`}</span>}</td></tr>)}</tbody></table> : <Vazio>Nenhuma diferença esperando análise.</Vazio>}</section></Estado>
    {ver && <Analise id={ver} aoFechar={() => setVer(null)} />}
  </>;
}

const AVAL: Record<string, [string, string]> = { combina: ['Faz sentido', 'bom'], duvida: ['Falta confirmar', 'alerta'], nao_combina: ['Não combina com os números', 'ruim'] };
/** O motivo escrito e o que a avaliação achou dele. */
export function MotivoAvaliado({ m, curto }: { m: any; curto?: boolean }) {
  return <div className={curto ? 'mini' : 'pilha p'}><div>{curto ? '' : <b>Motivo: </b>}{m.texto} <span className={`selo ${AVAL[m.avaliacao]?.[1]}`}>{AVAL[m.avaliacao]?.[0]}</span></div><div className={curto ? 'fraco' : ''}>{m.explicacao}</div>{!curto && <>{m.verificar && <div><b>Para confirmar: </b>{m.verificar}</div>}<div className="mini fraco">{m.usuario && `Escrito por ${m.usuario}, `}{dataHoraBr(m.quando)}. Avaliado {m.por_ia ? 'pela inteligência artificial' : 'pelas regras do sistema'}. É uma opinião: quem decide é você.</div></>}</div>;
}
export function EscreverMotivo({ id, tem, aoFeito }: { id: number; tem?: boolean; aoFeito?: (m: any) => void }) {
  const [t, setT] = useState('');
  const g = useGravar<any>(null, (r) => { setT(''); if (r.aviso) avisarErro(r.aviso); else avisar('Motivo avaliado.'); aoFeito?.(r); });
  const mandar = () => (t.trim().length < 5 ? avisarErro('Escreva o que aconteceu.') : g.mutate(['POST', `/conferencias/${id}/motivo`, { motivo: t.trim() }]));
  return <div className="pilha p"><Campo rotulo={tem ? 'Escrever outro motivo' : 'Motivo da diferença'} dica="Conte o que aconteceu: quando, quanto e como."><textarea className="ent" rows={2} maxLength={500} value={t} onChange={(e) => setT(e.target.value)} placeholder="Dois sacos rasgaram na descarga de terça" /></Campo><div><button type="button" className="bt" disabled={g.isPending} onClick={mandar}><Sparkles size={16} />{g.isPending ? 'Avaliando…' : 'Avaliar motivo'}</button></div></div>;
}

/** Só aparece para quem fez a última contagem, quando sobrou muito. Não diz quanto. */
export function PerguntaNota({ id, nome, aoFechar }: { id: number; nome: string; aoFechar: () => void }) {
  const pode = usePode();
  const nav = useNavigate();
  const [r, setR] = useState<'' | 'sim' | 'nao' | 'nao_sei'>('');
  const [t, setT] = useState('');
  const g = useGravar('Resposta anotada.');
  const mandar = (lancar: boolean) => {
    if (!r) return avisarErro('Escolha uma resposta.');
    if (r !== 'nao_sei' && t.trim().length < 5) return avisarErro(r === 'sim' ? 'Diga de quem é a nota e quando chegou.' : 'Explique por que sobrou.');
    g.mutate(['POST', `/conferencias/${id}/nota`, { resposta: r, texto: t.trim() }], { onSuccess: () => { aoFechar(); if (lancar) nav('/compras/nova'); } });
  };
  return <JanelaForm titulo="Falta lançar alguma nota?" botao="Responder" aoFechar={aoFechar} gravando={g.isPending} aoGravar={() => mandar(false)} extra={r === 'sim' && pode('compras.gerir') && <button type="button" className="bt" disabled={g.isPending} onClick={() => mandar(true)}>Responder e lançar a nota</button>}><div className="pilha">
    <p>Foi contado bem mais de <b>{nome}</b> do que o sistema tem. Chegou mercadoria deste produto e a nota ainda não foi lançada?</p>
    <Segmento valor={r} aoMudar={setR} opcoes={[['sim', 'Sim, falta nota'], ['nao', 'Não falta'], ['nao_sei', 'Não sei']]} />
    {r && <Campo rotulo={r === 'sim' ? 'De quem é a nota e quando chegou' : r === 'nao' ? 'Então por que sobrou?' : 'Quer explicar? (opcional)'}><Texto valor={t} aoMudar={setT} maxLength={400} placeholder={r === 'sim' ? 'Nutrição Exemplo, chegou na sexta' : 'Estava guardado no depósito'} /></Campo>}
  </div></JanelaForm>;
}

type Acao = 'acertar' | 'recontar' | 'manter';
function Analise({ id, aoFechar }: { id: number; aoFechar: () => void }) {
  const q = useDados<any>(`/conferencias/${id}`, { manter: false });
  const [acao, setAcao] = useState<Acao>('acertar');
  const [causa, setCausa] = useState('');
  const [obs, setObs] = useState('');
  const g = useGravar('Decisão registrada.', aoFechar);
  const x = q.data;
  if (!x) return <Janela titulo="Diferença" aoFechar={aoFechar}><Estado q={q}>{null}</Estado></Janela>;
  const k = x.contagens.at(-1);
  const corpo = <div className="pilha">
    <div className="grade">
      <div className="cartao dado"><span className="fraco">Sistema dizia</span><b className="num">{qtd(k.sistema)}</b><span className="mini fraco">{x.unidade}</span></div>
      <div className="cartao dado"><span className="fraco">Foi contado</span><b className="num">{qtd(k.contado)}</b><span className="mini fraco">{x.unidade}</span></div>
      <div className="cartao dado"><span className="fraco">Diferença</span><b className="num" style={{ fontSize: 22 }}><Dif v={x.diferenca} un={x.unidade} /></b>{x.valor !== null && <span className="mini fraco">{reais(x.valor)} pelo custo</span>}</div>
    </div>
    <section><h3>Contagens desta conferência</h3><div className="rolagem"><table><tbody>{x.contagens.map((t: any) => <tr key={t.id}><td className="num">{dataHoraBr(t.quando)}</td><td>{t.usuario}</td><td className="num">Contou {qtd(t.contado)}, sistema {qtd(t.sistema)}</td><td className="dir"><Dif v={t.contado - t.sistema} un={x.unidade} /></td></tr>)}</tbody></table></div></section>
    <section><h3>Pistas desde {x.anteriores.length ? `a contagem de ${dataBr(x.desde)}` : dataBr(x.desde)}</h3>
      <p className="num">Entraram {qtd(x.entrou)} {x.unidade} e foram vendidos {qtd(x.vendido)} {x.unidade}.</p>
      {x.pistas.length ? <div className="rolagem"><table><tbody>{x.pistas.map((p: any, i: number) => <tr key={i}><td className="forte">{MOV[p.tipo] ?? p.tipo}</td><td>{p.usuario}</td><td className="num">{p.n}x</td><td className="dir num">{p.quantidade > 0 && '+'}{qtd(p.quantidade)} {x.unidade}</td></tr>)}</tbody></table></div> : <p className="fraco">Sem ajustes, perdas, cancelamentos ou devoluções no período.</p>}
      <Link className="bt p" to={`/produtos/${x.produto_id}`}>Ver toda a movimentação</Link></section>
    {x.anteriores.length > 0 && <section><h3>Contagens anteriores</h3><div className="rolagem"><table><tbody>{x.anteriores.map((t: any, i: number) => <tr key={i}><td className="num">{dataBr(t.quando)}</td><td>{t.usuario}</td><td className="dir"><Dif v={t.contado - t.sistema} un={x.unidade} /></td></tr>)}</tbody></table></div></section>}
    {x.status === 'analise' && x.notas_esperando.length > 0 ? <Faixa tipo="alerta">Há nota deste produto esperando autorização: {x.notas_esperando.map((k: any) => `${k.numero || 'sem número'}, de ${k.fornecedor}`).join('; ')}. Autorize primeiro e depois peça nova contagem. Se acertar o estoque agora, a mercadoria entra duas vezes.</Faixa>
      : x.status === 'analise' && x.motivos.some((m: any) => m.nota === 'sim') && <Faixa tipo="alerta">Quem contou disse que falta lançar uma nota. Lance a nota primeiro e depois peça nova contagem. Se acertar o estoque agora, a mercadoria entra duas vezes.</Faixa>}
    {x.status !== 'recontar' && <section><h3>Motivo da diferença</h3><div className="pilha">{x.motivos.map((m: any) => <MotivoAvaliado key={m.id} m={m} />)}{x.status === 'analise' && <EscreverMotivo id={id} tem={x.motivos.length > 0} aoFeito={(m) => { if (m.causa && !causa) setCausa(m.causa); if (!obs) setObs(m.texto); }} />}</div></section>}
    {x.status === 'recontar' ? <Faixa tipo="alerta">A diferença é grande: falta uma segunda contagem, por outra pessoa, antes de decidir.</Faixa> : !x.pode_decidir ? <Faixa tipo="alerta">Você participou da contagem. Quem decide precisa ser outra pessoa com essa permissão.</Faixa> : <>
      <div><Segmento valor={acao} aoMudar={setAcao} opcoes={[['acertar', 'Acertar o estoque'], ['recontar', 'Contar de novo'], ['manter', 'Manter o saldo']]} /></div>
      {acao === 'acertar' && <Campo rotulo="O que causou"><Lista vazio="Escolha" valor={causa} aoMudar={setCausa} opcoes={Object.entries(CAUSAS)} /></Campo>}
      {acao !== 'recontar' && <Campo rotulo={acao === 'manter' ? 'Por que o sistema está certo' : 'Observação (opcional)'}><Texto valor={obs} aoMudar={setObs} required={acao === 'manter'} /></Campo>}
    </>}
  </div>;
  if (x.status !== 'analise' || !x.pode_decidir) return <Janela titulo={x.nome} tam="g" aoFechar={aoFechar}>{corpo}</Janela>;
  return <JanelaForm titulo={x.nome} tam="g" aoFechar={aoFechar} gravando={g.isPending} botao={acao === 'acertar' ? 'Acertar o estoque' : acao === 'recontar' ? 'Pedir nova contagem' : 'Manter o saldo'} aoGravar={() => (acao === 'acertar' && !causa ? avisarErro('Escolha o que causou a diferença.') : g.mutate(['POST', `/conferencias/${id}/decidir`, { acao, causa: acao === 'acertar' ? causa : null, obs }]))}>{corpo}</JanelaForm>;
}

function Resultados() {
  const pode = usePode();
  const [p, setP] = useState(periodoPadrao('30d'));
  const q = useDados<any>(`/conferencias/resultados${consulta(p)}`);
  const d = q.data;
  return <>
    <div className="linha entre"><Periodo valor={p} aoMudar={setP} />{pode('relatorios.ver') && <Link className="bt" to="/relatorios/conferencias">Lista completa para imprimir</Link>}</div>
    <Estado q={q}>{d && <>
      <div className="grade">
        <div className="cartao dado"><span className="fraco">Produtos conferidos</span><b className="num">{d.conferidos}</b></div>
        <div className="cartao dado"><span className="fraco">Estoque certo</span><b className="num">{d.conferidos ? pct(Math.round((d.certos / d.conferidos) * 100) * 100) : 'Sem dados'}</b><span className="mini fraco">Contagens que bateram com o sistema</span></div>
        {d.falta !== null && <><div className="cartao dado"><span className="fraco">Faltou</span><b className="num ruim">{reais(Math.abs(d.falta))}</b><span className="mini fraco">Pelo custo, já acertado</span></div><div className="cartao dado"><span className="fraco">Sobrou</span><b className="num">{reais(d.sobra)}</b><span className="mini fraco">Pelo custo, já acertado</span></div></>}
        <div className="cartao dado"><span className="fraco">Fora do prazo</span><b className="num">{d.atrasados + d.nunca}</b><span className="mini fraco">de {d.total} produtos. {d.nunca} nunca foram contados</span></div>
      </div>
      <div className="grade dois">
        <Cartao titulo="Onde deu diferença" dentro={false}>{d.produtos.length ? <div className="rolagem"><table><thead><tr><th>Produto</th><th className="dir">Vezes</th><th>Soma</th>{d.falta !== null && <th className="dir">Valor</th>}</tr></thead><tbody>{d.produtos.map((x: any) => <tr key={x.id}><td><Link to={`/produtos/${x.id}`}>{x.nome}</Link></td><td className="dir num">{x.erros} de {x.n}</td><td><Dif v={x.diferenca} un={x.unidade} /></td>{d.falta !== null && <td className="dir num">{reais(x.valor)}</td>}</tr>)}</tbody></table></div> : <Vazio>Nenhum acerto neste período.</Vazio>}</Cartao>
        <Cartao titulo="Causas" dentro={false}>{d.causas.length ? <table><thead><tr><th>Causa</th><th className="dir">Vezes</th>{d.falta !== null && <th className="dir">Valor</th>}</tr></thead><tbody>{d.causas.map((x: any) => <tr key={x.causa}><td>{x.nome}</td><td className="dir num">{x.n}</td>{d.falta !== null && <td className="dir num">{reais(x.valor)}</td>}</tr>)}</tbody></table> : <Vazio>Nada para mostrar ainda.</Vazio>}</Cartao>
      </div>
    </>}</Estado>
  </>;
}
