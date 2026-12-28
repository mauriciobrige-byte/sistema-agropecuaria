import { useState } from 'react';
import { Link } from 'react-router';
import { dataHoraBr, reais } from '../../../shared/numeros.ts';
import { avisar, Campo, Cartao, Estado, Faixa, JanelaForm, Numero, Pagina, Segmento, Tabela, Texto, useDados, useGravar, Vazio } from '../componentes/base.tsx';

const ACAO: Record<string, [string, string]> = { retirar: ['Retirar todo o limite', 'ruim'], reduzir: ['Reduzir', 'alerta'], aumentar: ['Liberar mais', 'bom'], manter: ['Manter', ''], observar: ['Já está sem limite', ''] };
const MUDA = ['retirar', 'reduzir', 'aumentar'];
const pago = (x: any) => (x.pagas ? `${x.em_dia}% em dia, ${x.pagas} ${x.pagas === 1 ? 'conta paga' : 'contas pagas'}` : 'Sem contas pagas');

/** Quem merece mais limite e quem deve perder, com o porquê. Nada muda sem alguém aplicar (ou ligar o automático). */
export function Credito() {
  const q = useDados<any[]>('/credito');
  const [ver, setVer] = useState<'mudar' | 'retirar' | 'reduzir' | 'aumentar' | 'todos'>('mudar');
  const [fora, setFora] = useState<Set<number>>(new Set());
  const g = useGravar<{ mudados: number }>(null, (r) => { avisar(r.mudados === 1 ? '1 limite mudado.' : `${r.mudados} limites mudados.`); setFora(new Set()); });
  const l = (q.data ?? []).filter((x) => ver === 'todos' || (ver === 'mudar' ? MUDA.includes(x.acao) : x.acao === ver));
  const escolhidos = l.filter((x) => MUDA.includes(x.acao) && !fora.has(x.id));
  const n = (a: string) => (q.data ?? []).filter((x) => x.acao === a).length;
  const troca = (id: number) => setFora((s) => { const r = new Set(s); if (!r.delete(id)) r.add(id); return r; });
  const aplicar = () => {
    const tira = escolhidos.filter((x) => x.acao === 'retirar').length;
    if (confirm(`Mudar o limite de ${escolhidos.length} ${escolhidos.length === 1 ? 'cliente' : 'clientes'}?${tira ? `\n${tira === 1 ? '1 fica' : `${tira} ficam`} sem limite: só à vista.` : ''}`)) g.mutate(['POST', '/credito/aplicar', { ids: escolhidos.map((x) => x.id) }]);
  };
  return (
    <Pagina titulo="Limite de crédito" sub="O sistema olha como cada cliente paga e sugere o limite. Você decide." acoes={<><Link className="bt" to="/clientes">Clientes</Link><button className="bt pri" disabled={!escolhidos.length || g.isPending} onClick={aplicar}>Aplicar {escolhidos.length || ''} {escolhidos.length === 1 ? 'mudança' : 'mudanças'}</button></>}>
      <Segmento valor={ver} aoMudar={setVer} opcoes={[['mudar', 'Sugestões'], ['retirar', `Retirar (${n('retirar')})`], ['reduzir', `Reduzir (${n('reduzir')})`], ['aumentar', `Liberar mais (${n('aumentar')})`], ['todos', 'Todos']]} />
      <Estado q={q}><section className="cartao">{l.length ? <Tabela><table><thead><tr><th aria-label="Aplicar" /><th>Cliente</th><th>Sugestão</th><th className="dir">Limite hoje</th><th className="dir">Novo limite</th><th className="dir">Deve</th><th>Como paga</th></tr></thead><tbody>
        {l.map((x) => <tr key={x.id}><td>{MUDA.includes(x.acao) && <input type="checkbox" aria-label={`Aplicar em ${x.nome}`} checked={!fora.has(x.id)} onChange={() => troca(x.id)} />}</td>
          <td className="forte"><Link to={`/clientes/${x.id}`}>{x.nome}</Link>{!!x.bloqueado && <> <span className="selo ruim">Bloqueado</span></>}</td><td><span className={`selo ${ACAO[x.acao]![1]}`}>{ACAO[x.acao]![0]}</span><div className="mini fraco">{x.motivo}</div></td>
          <td className="dir num">{reais(x.limite)}</td><td className="dir num forte">{MUDA.includes(x.acao) ? reais(x.sugerido) : ''}</td><td className="dir num">{reais(x.devendo)}{x.vencido > 0 && <div className="mini ruim">{reais(x.vencido)} vencidos</div>}</td><td>{pago(x)}{x.atraso_medio > 0 && <div className="mini fraco">atraso médio de {x.atraso_medio} dias</div>}</td></tr>)}
      </tbody></table></Tabela> : <Vazio>Nenhuma mudança a sugerir agora.</Vazio>}</section></Estado>
      <Faixa>O limite sobe aos poucos, no máximo o dobro de cada vez. Para o sistema mudar sozinho, uma vez por dia, veja Configurações, Prazo e taxas.</Faixa>
    </Pagina>
  );
}

/** Na ficha do cliente: a sugestão, os botões e tudo o que já mudou. */
export function CreditoCliente({ id }: { id: number }) {
  const q = useDados<any>(`/clientes/${id}/credito`, { manter: false });
  const [mudar, setMudar] = useState<null | { limite: number | null; motivo: string; tirar?: boolean }>(null);
  const g = useGravar('Limite mudado.', () => setMudar(null));
  const x = q.data;
  if (!x?.acao) return null;
  return (
    <Cartao titulo="Limite de crédito">
      <div className="pilha">
        <div><span className={`selo ${ACAO[x.acao]![1]}`}>{ACAO[x.acao]![0]}</span> {x.motivo}</div>
        <p className="fraco num">Hoje: {reais(x.limite)}. {pago(x)}. Compra cerca de {reais(x.compra_mes)} por mês.</p>
        <div className="linha">
          {MUDA.includes(x.acao) && <button className="bt pri" disabled={g.isPending} onClick={() => g.mutate(['POST', '/credito/aplicar', { ids: [id] }])}>{x.sugerido ? `Mudar para ${reais(x.sugerido)}` : 'Retirar todo o limite'}</button>}
          <button className="bt" onClick={() => setMudar({ limite: x.limite, motivo: '' })}>Outro valor</button>
          {x.limite > 0 && x.acao !== 'retirar' && <button className="bt" onClick={() => setMudar({ limite: 0, motivo: '', tirar: true })}>Retirar todo o limite</button>}
        </div>
        {x.historico.length > 0 && <Tabela><table><thead><tr><th>Quando</th><th className="dir">De</th><th className="dir">Para</th><th>Motivo</th></tr></thead><tbody>{x.historico.map((h: any) => <tr key={h.id}><td className="num">{dataHoraBr(h.quando)}</td><td className="dir num">{reais(h.de)}</td><td className="dir num forte">{reais(h.para)}</td><td>{h.motivo}<div className="mini fraco">{h.sozinho ? 'mudado pelo sistema' : `por ${h.usuario}`}</div></td></tr>)}</tbody></table></Tabela>}
      </div>
      {mudar && <JanelaForm titulo={mudar.tirar ? 'Retirar todo o limite' : 'Mudar o limite'} perigo={mudar.tirar} botao={mudar.tirar ? 'Retirar limite' : 'Mudar'} aoFechar={() => setMudar(null)} gravando={g.isPending} aoGravar={() => g.mutate(['POST', `/clientes/${id}/limite`, { limite: mudar.limite ?? 0, motivo: mudar.motivo }])}><div className="pilha">
        {mudar.tirar ? <p>O cliente passa a comprar só à vista. O que ele já deve continua igual.</p> : <Campo rotulo="Novo limite" dica="Zero: só compra à vista"><Numero valor={mudar.limite} aoMudar={(limite) => setMudar({ ...mudar, limite })} autoFocus /></Campo>}
        <Campo rotulo="Motivo"><Texto valor={mudar.motivo} aoMudar={(motivo) => setMudar({ ...mudar, motivo })} required minLength={5} /></Campo></div></JanelaForm>}
    </Cartao>
  );
}
