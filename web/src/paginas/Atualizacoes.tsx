import { RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { dataHoraBr } from '../../../shared/numeros.ts';
import { Cartao, Estado, Faixa, Janela, JanelaForm, useDados, useGravar } from '../componentes/base.tsx';

/** As novidades vêm em linhas simples, uma por item. */
const Novidades = ({ texto }: { texto: string }) => <ul style={{ paddingLeft: 18, display: 'grid', gap: 6 }}>{texto.split('\n').map((x) => x.replace(/^[-*#\s]+/, '').replace(/\*\*/g, '').trim()).filter(Boolean).map((x, i) => <li key={i}>{x}</li>)}</ul>;

export function Atualizacoes() {
  const q = useDados<any>('/atualizacao');
  const d = q.data;
  const [quer, setQuer] = useState(false);
  const [indo, setIndo] = useState<{ de: string; para: string } | null>(null);
  const busca = useGravar(null);
  const vai = useGravar<{ de: string; para: string }>(null, (r) => { setQuer(false); setIndo(r); });
  return <>
    <Cartao titulo="Versão do sistema"><Estado q={q}>{d && <div className="pilha">
      <p>Este sistema está na versão <b className="num">{d.versao}</b>.{d.procurado_em && <span className="fraco"> Última busca em {dataHoraBr(d.procurado_em)}.</span>}</p>
      {d.ultima?.fase === 'desfeita' && <Faixa tipo="ruim">A atualização para a versão {d.ultima.para} não deu certo e foi desfeita: {d.ultima.motivo} Nada do que estava lançado mudou.</Faixa>}
      {!d.pode ? <Faixa>Para atualizar por aqui, o sistema precisa ser aberto pelo Iniciar.bat, no computador principal.</Faixa> : d.nova ? <>
        <Faixa tipo="bom">Há uma versão nova: <b className="num">{d.nova.versao}</b>.</Faixa>
        <div><b>O que muda</b><Novidades texto={d.nova.novidades} /></div>
        <div><button className="bt pri" onClick={() => setQuer(true)}><RefreshCw size={16} />Atualizar agora</button></div>
      </> : <div className="linha"><button className="bt" disabled={busca.isPending} onClick={() => busca.mutate(['POST', '/atualizacao/procurar'])}><RefreshCw size={16} />{busca.isPending ? 'Procurando…' : 'Procurar atualização'}</button>{d.procurado_em && <span className="fraco">Você já tem a versão mais nova.</span>}</div>}
      <p className="fraco mini">Clientes, produtos, vendas, estoque, contas e configurações ficam guardados separados do programa. Antes de atualizar, o sistema faz uma cópia, testa a versão nova nela e compara todos os lançamentos. Se algo não bater, ele volta sozinho para a versão atual.</p>
    </div>}</Estado></Cartao>
    {d?.historico.length > 0 && <Cartao titulo="Atualizações feitas" dentro={false}><div className="rolagem"><table><thead><tr><th>Quando</th><th>Era</th><th>Ficou</th></tr></thead><tbody>{d.historico.map((x: any, i: number) => <tr key={i}><td className="num">{dataHoraBr(x.quando)}</td><td className="num">{x.de}</td><td className="num">{x.para}</td></tr>)}</tbody></table></div></Cartao>}
    {quer && <JanelaForm titulo={`Atualizar para a versão ${d.nova.versao}?`} aoFechar={() => setQuer(false)} gravando={vai.isPending} botao={vai.isPending ? 'Baixando…' : 'Atualizar agora'} aoGravar={() => vai.mutate(['POST', '/atualizacao'])}>
      <div className="pilha"><p>O sistema fica fora do ar por alguns minutos em todos os computadores e celulares.</p>{d.caixa_aberto && <Faixa tipo="alerta">O caixa está aberto. Ele continua aberto depois, mas é melhor atualizar com a loja sem movimento.</Faixa>}<p className="fraco">Avise a equipe para terminar as vendas que estão na tela.</p></div>
    </JanelaForm>}
    {indo && <Atualizando {...indo} />}
  </>;
}

/** Fica na tela enquanto o sistema fecha, troca a versão e abre de novo. */
function Atualizando({ de, para }: { de: string; para: string }) {
  const [demora, setDemora] = useState(false);
  useEffect(() => {
    let caiu = false;
    const inicio = Date.now();
    const t = setInterval(async () => {
      if (Date.now() - inicio > 8 * 60_000) setDemora(true);
      try {
        const r = await fetch('/api/inicio', { signal: AbortSignal.timeout(2500) });
        const v = r.ok ? (await r.json()).versao : null;
        if (v === para || (v === de && caiu)) location.reload();
      } catch { caiu = true; }
    }, 2500);
    return () => clearInterval(t);
  }, [de, para]);
  return <Janela titulo={`Atualizando para a versão ${para}`} aoFechar={() => {}}><div className="pilha" role="status"><p>Isto leva alguns minutos. Não desligue o computador principal nem feche a janela preta.</p><p className="fraco">Esta tela volta sozinha quando terminar.</p>{demora && <Faixa tipo="alerta">Está demorando mais que o normal. Olhe a janela preta no computador principal: se ela fechou, abra o Iniciar.bat de novo.</Faixa>}</div></Janela>;
}
