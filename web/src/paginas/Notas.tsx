import { Download, FilePenLine, FilePlus, RefreshCw, XCircle } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { dataHoraBr, reais } from '../../../shared/numeros.ts';
import { avisar, avisarErro, Campo, Estado, Faixa, JanelaForm, Lista, Numero, Pagina, PedirMotivo, Periodo, periodoPadrao, Segmento, Selo, Texto, useDados, useGravar, Vazio } from '../componentes/base.tsx';
import { consulta } from '../lib/api.ts';
import { usePode, useSessao } from '../lib/sessao.tsx';

export function Notas() {
  const pode = usePode();
  const { eu } = useSessao();
  const [ps, setPs] = useSearchParams();
  const sit = ps.get('situacao') === 'problema' ? 'problema' : 'todas';
  const [p, setP] = useState(periodoPadrao('mes'));
  const q = useDados<any[]>(`/notas${consulta({ situacao: sit === 'problema' ? sit : '', ...p })}`);
  const [cancelar, setCancelar] = useState<any>(null);
  const [cce, setCce] = useState<any>(null);
  const [inut, setInut] = useState<any>(null);
  const g = useGravar('Feito.', () => { setCancelar(null); setCce(null); setInut(null); });
  const re = useGravar<any>(null, (r) => (r.status === 'autorizada' ? avisar('Nota autorizada.') : avisarErro(r.mensagem ?? `Situação: ${r.status}`)));
  const f = eu.config.fiscal;
  return (
    <Pagina titulo="Notas emitidas" acoes={<>{pode('fiscal.gerir') && <><button className="bt" onClick={() => setInut({ modelo: '65', serie: f.serie_nfce, inicial: null, final: null, justificativa: '' })}>Inutilizar números</button><a className="bt" href={`/api/notas/exportar${consulta(p)}`} download><Download size={16} />XML para o contador</a></>}<Link className="bt pri" to="/notas/nova"><FilePlus size={16} />Emitir nota</Link></>}>
      {f.provedor === 'simulado' ? <Faixa tipo="alerta">As notas estão em <b>modo de teste</b> e não têm valor fiscal. Para emitir de verdade, configure o emissor em <Link to="/configuracoes">Configurações</Link>.</Faixa> : f.ambiente === 'homologacao' && <Faixa tipo="alerta">Ambiente de <b>homologação</b>: as notas vão para a SEFAZ, mas ainda não têm valor fiscal.</Faixa>}
      <div className="linha"><Segmento valor={sit} aoMudar={(s) => setPs(s === 'problema' ? { situacao: s } : {})} opcoes={[['todas', 'Todas'], ['problema', 'Com problema']]} />{sit === 'todas' && <Periodo valor={p} aoMudar={setP} />}</div>
      <Estado q={q}><section className="cartao rolagem">{q.data?.length ? <table><thead><tr><th>Nota</th><th>Venda</th><th>Quando</th><th>Cliente</th><th>Situação</th><th className="dir">Valor</th><th /></tr></thead><tbody>{q.data.map((n) => <tr key={n.id}><td className="forte">{n.modelo === '65' ? 'NFC-e' : 'NF-e'} {n.numero}{n.finalidade === 'devolucao' && <div className="mini fraco">Devolução</div>}{n.finalidade === 'avulsa' && <div className="mini fraco">Sem venda</div>}</td><td>{n.venda_id && <Link to={`/vendas/${n.venda_id}`}>{n.venda_id}</Link>}</td><td className="num">{dataHoraBr(n.criada_em)}</td><td>{n.cliente}</td><td style={{ maxWidth: 340 }}><Selo s={n.status} />{n.ambiente !== 'producao' && <> <span className="selo">Teste</span></>}{n.mensagem && n.status !== 'autorizada' && <div className="mini fraco">{n.mensagem}</div>}</td><td className="dir num">{reais(n.valor)}</td><td><div className="linha fixa" style={{ justifyContent: 'flex-end' }}>
        {n.url_danfe && <a className="bt p" href={n.url_danfe} target="_blank" rel="noreferrer">DANFE</a>}{n.url_cce && <a className="bt p" href={n.url_cce} target="_blank" rel="noreferrer">Carta</a>}
        {['pendente', 'rejeitada', 'processando'].includes(n.status) && <button className="bt p" disabled={re.isPending} onClick={() => re.mutate(['POST', `/notas/${n.id}/reenviar`])}><RefreshCw size={14} />Reenviar</button>}
        {n.finalidade === 'avulsa' && ['pendente', 'rejeitada'].includes(n.status) && pode('fiscal.gerir') && <button className="bt p leve" onClick={() => confirm('Descartar esta nota? A mercadoria volta ao estoque.') && g.mutate(['POST', `/notas/${n.id}/descartar`])}>Descartar</button>}
        {n.status === 'autorizada' && pode('fiscal.gerir') && <>{n.modelo === '55' && <button className="bt p leve" onClick={() => setCce({ ...n, texto: '' })}><FilePenLine size={15} />Corrigir</button>}<button className="bt p leve" onClick={() => setCancelar(n)}><XCircle size={15} />Cancelar</button></>}</div></td></tr>)}</tbody></table> : <Vazio>{sit === 'problema' ? 'Nenhuma nota com problema.' : 'Nenhuma nota neste período.'}</Vazio>}</section></Estado>
      {cancelar && <PedirMotivo titulo={`Cancelar ${cancelar.modelo === '65' ? 'NFC-e' : 'NF-e'} ${cancelar.numero}?`} minimo={15} gravando={g.isPending} botao="Cancelar nota" aoFechar={() => setCancelar(null)} texto={`${cancelar.finalidade === 'avulsa' ? 'A mercadoria que saiu com ela volta ao estoque.' : 'Cancela só a nota; a venda continua valendo.'} O prazo é curto e depende do estado: em geral 30 minutos para NFC-e e 24 horas para NF-e.`} aoConfirmar={(justificativa) => g.mutate(['POST', `/notas/${cancelar.id}/cancelar`, { justificativa }])} />}
      {cce && <JanelaForm titulo={`Carta de correção da NF-e ${cce.numero}`} aoFechar={() => setCce(null)} gravando={g.isPending} botao="Enviar correção" aoGravar={() => g.mutate(['POST', `/notas/${cce.id}/corrigir`, { texto: cce.texto }])}><div className="pilha"><p>Serve para erros simples, como endereço ou transportadora. Não corrige valores, quantidades nem troca o cliente.</p><textarea className="ent" aria-label="Correção" minLength={15} required value={cce.texto} onChange={(e) => setCce({ ...cce, texto: e.target.value })} /></div></JanelaForm>}
      {inut && <JanelaForm titulo="Inutilizar numeração" aoFechar={() => setInut(null)} gravando={g.isPending} botao="Inutilizar" perigo aoGravar={() => g.mutate(['POST', '/notas/inutilizar', { ...inut, inicial: inut.inicial ?? 0, final: inut.final ?? 0 }])}><div className="form"><p>Use quando um número foi pulado e nunca será usado. Fale com o contador antes.</p><Campo rotulo="Modelo" classe="c6"><Lista valor={inut.modelo} aoMudar={(modelo) => setInut({ ...inut, modelo })} opcoes={[['65', 'NFC-e'], ['55', 'NF-e']]} /></Campo><Campo rotulo="Série" classe="c6"><Texto valor={inut.serie} aoMudar={(serie) => setInut({ ...inut, serie })} required /></Campo><Campo rotulo="Do número" classe="c6"><Numero casas={0} valor={inut.inicial} aoMudar={(inicial) => setInut({ ...inut, inicial })} required /></Campo><Campo rotulo="Até o número" classe="c6"><Numero casas={0} valor={inut.final} aoMudar={(final) => setInut({ ...inut, final })} required /></Campo><Campo rotulo="Justificativa (mínimo de 15 letras)"><Texto valor={inut.justificativa} aoMudar={(justificativa) => setInut({ ...inut, justificativa })} required minLength={15} /></Campo></div></JanelaForm>}
    </Pagina>
  );
}
