import { FileText, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { dataHoraBr, reais } from '../../../shared/numeros.ts';
import { Abas, Cartao, Estado, Faixa, Lista, Marcar, Pagina, PedirMotivo, Periodo, periodoPadrao, Tabela, useDados, useGravar, Vazio } from '../componentes/base.tsx';
import { consulta } from '../lib/api.ts';
import { usePode } from '../lib/sessao.tsx';

type Aba = 'caixa' | 'estoque' | 'pessoas' | 'pix';
/** Tudo o que mudou no caixa e no estoque, escrito pelo próprio banco de dados. */
export function Seguranca() {
  const pode = usePode();
  const [ps, setPs] = useSearchParams();
  const aba = (ps.get('aba') ?? 'caixa') as Aba;
  const conf = useDados<any>('/seguranca/conferencia');
  const verificar = useGravar<any>(null);
  const u = conf.data?.ultima;
  return (
    <Pagina titulo="Segurança" sub="Toda mudança no caixa, no estoque e nos preços, com quem fez e quem liberou. Ninguém consegue apagar pelo sistema." acoes={pode('auditoria.ver') && <button className="bt" disabled={verificar.isPending} onClick={() => verificar.mutate(['POST', '/seguranca/verificar'])}><ShieldCheck size={17} />{verificar.isPending ? 'Conferindo…' : 'Conferir agora'}</button>}>
      {u && (u.ok
        ? <Faixa tipo="bom">Registros íntegros na conferência de {dataHoraBr(u.quando)}. O sistema refaz essa conferência todos os dias.</Faixa>
        : <section className="cartao dentro pilha p" role="alert"><div className="linha fixa"><ShieldAlert size={24} className="ruim" /><b className="cresce">A conferência de {dataHoraBr(u.quando)} achou mudança feita por fora do sistema</b></div>
          {u.itens.filter((i: any) => !i.ok).map((i: any) => <div key={i.nome}><b>{i.nome}</b><div className="fraco">{i.detalhe}</div></div>)}
          <p>Compare com uma cópia de segurança de antes desse dia e troque a senha do computador onde o sistema roda.</p></section>)}
      <Abas valor={aba} aoMudar={(a) => setPs({ aba: a }, { replace: true })} opcoes={([['caixa', 'Caixa'], ['estoque', 'Estoque e preços'], ['pessoas', 'Por pessoa'], ['pix', 'Pix sem venda']] as [Aba, string][]).filter(([a]) => a !== 'pix' || pode('caixa.ver_todos'))} />
      {aba === 'pessoas' ? <Pessoas /> : aba === 'pix' ? <PixSoltos /> : <Trilha key={aba} area={aba} usuarios={conf.data?.usuarios ?? []} />}
    </Pagina>
  );
}

function Trilha({ area, usuarios }: { area: 'caixa' | 'estoque'; usuarios: { id: number; nome: string }[] }) {
  const [p, setP] = useState(periodoPadrao('hoje'));
  const [quem, setQuem] = useState('');
  const [so, setSo] = useState(false);
  const q = useDados<any>(`/seguranca/trilha${consulta({ area, ...p, usuario: quem, atencao: so ? 1 : '' })}`);
  return <>
    <div className="linha"><Periodo valor={p} aoMudar={setP} /><div style={{ width: 200 }}><Lista aria-label="Pessoa" vazio="Todas as pessoas" valor={quem} aoMudar={setQuem} opcoes={usuarios.map((u) => [u.id, u.nome])} /></div><Link className="bt" to={`/relatorios/alteracoes_${area}`}><FileText size={16} />Imprimir ou Excel</Link></div>
    <Marcar valor={so} aoMudar={setSo}>Mostrar só o que merece atenção</Marcar>
    <Estado q={q}>{q.data && <section className="cartao">{q.data.linhas.length ? <Tabela><table><thead><tr><th>Quando</th><th>O que foi</th><th>{area === 'caixa' ? 'Venda ou caixa' : 'Produto'}</th><th className="dir">Antes</th><th className="dir">Depois</th><th className="dir">Mudança</th><th>Quem</th></tr></thead><tbody>
      {q.data.linhas.map((l: any) => <tr key={l.id}><td className="num">{dataHoraBr(l.quando)}</td><td><b className={l.atencao ? 'alerta' : ''}>{l.nome}</b>{l.detalhe && <div className="mini fraco">{l.detalhe}</div>}</td><td>{l.produto_id ? <Link to={`/produtos/${l.produto_id}`}>{l.item}</Link> : l.venda_id ? <Link to={`/vendas/${l.venda_id}`}>{l.item}</Link> : l.item}</td><td className="dir num">{l.antes}</td><td className="dir num">{l.depois}</td><td className="dir num forte">{l.valor}</td><td>{l.quem}{l.autorizou && <div className="mini fraco">liberado por {l.autorizou}</div>}</td></tr>)}
    </tbody></table></Tabela> : <Vazio>Nenhuma alteração neste período.</Vazio>}</section>}
    {q.data?.mais && <Faixa>Aparecem as 500 mais recentes. Escolha menos dias ou abra o relatório para ver todas.</Faixa>}</Estado>
  </>;
}

function Pessoas() {
  const [p, setP] = useState(periodoPadrao('30d'));
  const q = useDados<any[]>(`/seguranca/pessoas${consulta(p)}`);
  const n = (v: number) => (v ? v : <span className="fraco">0</span>);
  const r = (v: number) => (v ? reais(v) : <span className="fraco">0</span>);
  return <>
    <Periodo valor={p} aoMudar={setP} />
    <Faixa>Um número muito acima do dos colegas não prova nada, mas mostra por onde começar a olhar.</Faixa>
    <Estado q={q}><section className="cartao">{q.data?.length ? <Tabela><table><thead><tr><th>Pessoa</th><th className="dir">Cancelou</th><th className="dir">Descontos</th><th className="dir">Ajustes no estoque</th><th className="dir">Preços mudados</th><th className="dir">Sangrias</th><th className="dir">Diferença no caixa</th><th className="dir">Pix sem banco</th><th className="dir">Com liberação</th></tr></thead><tbody>
      {q.data.map((x) => <tr key={x.id}><td className="forte">{x.nome}</td><td className="dir num">{n(x.cancelamentos)}</td><td className="dir num">{r(x.descontos)}</td><td className="dir num">{n(x.correcoes)}</td><td className="dir num">{n(x.precos)}</td><td className="dir num">{r(x.sangrias)}</td><td className={`dir num ${x.diferenca_caixa < 0 ? 'ruim' : ''}`}>{r(x.diferenca_caixa)}</td><td className="dir num">{n(x.pix_manual)}</td><td className="dir num">{n(x.liberados)}</td></tr>)}
    </tbody></table></Tabela> : <Vazio>Nada para comparar neste período.</Vazio>}</section></Estado>
  </>;
}

function PixSoltos() {
  const q = useDados<any[]>('/pix/soltos');
  const [x, setX] = useState<any>(null);
  const g = useGravar('Anotado.', () => setX(null));
  return <Cartao titulo="Pix recebido que não virou venda" dentro={false}>
    <Estado q={q}>{q.data?.length ? <Tabela><table><thead><tr><th>Caiu em</th><th className="dir">Valor</th><th>Quem atendia</th><th /></tr></thead><tbody>{q.data.map((l) => <tr key={l.id}><td className="num">{dataHoraBr(l.paga_em)}</td><td className="dir num forte">{reais(l.valor)}</td><td>{l.usuario}</td><td><button className="bt p" onClick={() => setX(l)}>Resolver</button></td></tr>)}</tbody></table></Tabela> : <Vazio>Nenhum. Todo Pix confirmado está ligado a uma venda ou a um recebimento.</Vazio>}</Estado>
    {x && <PedirMotivo titulo={`Pix de ${reais(x.valor)}`} botao="Anotar" gravando={g.isPending} aoFechar={() => setX(null)} texto="O cliente pagou, mas a venda não foi concluída. Lance a venda, ou devolva o valor pelo aplicativo do Asaas, e anote aqui o que foi feito." aoConfirmar={(obs) => g.mutate(['POST', `/pix/soltos/${x.id}/resolver`, { obs }])} />}
  </Cartao>;
}
