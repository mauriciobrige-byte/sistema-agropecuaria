import { Download, Printer } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { dataBr, dataHoraBr, qtd } from '../../../shared/numeros.ts';
import { Cartao, Estado, Pagina, Periodo, periodoPadrao, Segmento, Tabela, useDados, Vazio } from '../componentes/base.tsx';
import { baixarArquivo, consulta, paraCsv } from '../lib/api.ts';
import { usePode } from '../lib/sessao.tsx';

export const NOME_MOV: Record<string, string> = { venda: 'Venda', compra: 'Compra', abertura: 'Abertura de embalagem', cancelamento: 'Venda cancelada', devolucao: 'Devolução', implantacao: 'Estoque inicial', correcao: 'Saldo corrigido', nota_saida: 'Saída por nota', nota_cancelada: 'Nota desfeita', ajuste: 'Correção', perda: 'Perda', vencido: 'Vencido', uso: 'Uso interno', inventario: 'Inventário', bonificacao: 'Bonificação', cancelamento_compra: 'Compra cancelada' };
type Grupo = '' | 'entrou' | 'saiu' | 'corrigido';
const sinal = (v: number) => `${v > 0 ? '+' : ''}${qtd(v)}`;
const de_quem = (m: any) => [m.nota && `Nota ${m.nota}`, m.fornecedor, m.cliente].filter(Boolean).join(', ');

/** O extrato do produto: quanto tinha, o que entrou, saiu ou foi corrigido, e quanto ficou. */
export function MovimentacaoProduto() {
  const { id } = useParams();
  const pode = usePode();
  const [p, setP] = useState(periodoPadrao('30d'));
  const [g, setG] = useState<Grupo>('');
  const q = useDados<any>(`/produtos/${id}/movimentacao${consulta(p)}`);
  const d = q.data?.produto.id === Number(id) ? q.data : null;
  const linhas = d?.linhas.filter((m: any) => !g || m.grupo === g) ?? [];
  const un = d?.produto.unidade;
  const n = (x: Exclude<Grupo, ''>) => d?.linhas.filter((m: any) => m.grupo === x).length ?? 0;
  const excel = () => baixarArquivo(`movimentacao-${d.produto.codigo}-${p.de}-${p.ate}.csv`, paraCsv([['Quando', 'O que houve', 'Detalhe', 'Motivo', 'Lote', 'Quem', 'Quantidade', 'Saldo'], ...linhas.map((m: any) => [dataHoraBr(m.quando), NOME_MOV[m.tipo] ?? m.tipo, m.ref_tipo === 'venda' ? [`Venda ${m.ref_id}`, m.cliente].filter(Boolean).join(', ') : de_quem(m), m.obs ?? '', m.lote ?? '', m.usuario ?? '', (m.quantidade / 1000).toFixed(3).replace('.', ','), (m.saldo / 1000).toFixed(3).replace('.', ',')])]));
  return (
    <Pagina titulo={d ? `Movimentação: ${d.produto.nome}` : 'Movimentação'} sub={d && `De ${dataBr(p.de)} a ${dataBr(p.ate)}`} acoes={<span className="linha nao-imprime"><Link className="bt" to={`/produtos/${id}`}>Ver o produto</Link>{d && <><button className="bt" onClick={() => window.print()}><Printer size={16} />Imprimir</button><button className="bt" onClick={excel}><Download size={16} />Abrir no Excel</button></>}</span>}>
      <div className="nao-imprime"><Periodo valor={p} aoMudar={setP} /></div>
      <Estado q={q}>{d && <>
        <div className="grade" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))' }}>
          <div className="cartao dado"><span className="fraco">Tinha no começo</span><b className="num">{qtd(d.inicio)} {un}</b></div>
          <div className="cartao dado"><span className="fraco">Entrou</span><b className="num">{sinal(d.entrou)}</b></div>
          <div className="cartao dado"><span className="fraco">Saiu</span><b className="num">{qtd(d.saiu)}</b></div>
          <div className="cartao dado"><span className="fraco">Corrigido</span><b className={`num ${d.corrigido ? 'alerta' : ''}`}>{sinal(d.corrigido)}</b></div>
          <div className="cartao dado"><span className="fraco">Ficou no fim</span><b className="num">{qtd(d.fim)} {un}</b>{d.produto.reservado > 0 && <span className="mini fraco">{qtd(d.produto.reservado)} esperando o caixa, {qtd(d.produto.estoque - d.produto.reservado)} para vender</span>}</div>
        </div>
        {d.fila.length > 0 && <Cartao titulo="Vendas que ainda não passaram pelo caixa, ou que ele não recebeu" dentro={false}><Tabela><table><thead><tr><th>Enviada</th><th>Venda</th><th>Vendedor</th><th className="dir">Quantidade</th><th>Situação</th></tr></thead><tbody>{d.fila.map((v: any) => <tr key={v.id}><td className="num">{dataHoraBr(v.enviada_em)}</td><td>{pode('vendas.criar') ? <Link to={`/vendas/${v.id}`}>{v.id}</Link> : v.id}</td><td>{v.vendedor}</td><td className="dir num">{qtd(v.quantidade)} {un}</td><td>{v.situacao === 'esperando' ? <span className="selo alerta">Fora do estoque, esperando o caixa</span> : <><span className="selo info">{v.situacao === 'editando' ? 'Voltou, está em edição' : 'Voltou ao estoque'}</span><div className="mini fraco">{[v.cancelada_em && dataHoraBr(v.cancelada_em), v.quem, v.cancelamento].filter(Boolean).join('. ')}</div></>}</td></tr>)}</tbody></table></Tabela></Cartao>}
        <div className="nao-imprime"><Segmento valor={g} aoMudar={setG} opcoes={[['', `Tudo (${d.linhas.length})`], ['entrou', `Entradas (${n('entrou')})`], ['saiu', `Saídas (${n('saiu')})`], ['corrigido', `Correções (${n('corrigido')})`]]} /></div>
        <section className="cartao">{linhas.length ? <Tabela><table><thead><tr><th>Quando</th><th>O que houve</th><th>Lote</th><th>Quem</th><th className="dir">Quantidade</th><th className="dir">Era</th><th className="dir">Ficou</th></tr></thead><tbody>{linhas.map((m: any) => <tr key={m.id}><td className="num">{dataHoraBr(m.quando)}</td><td><b className={m.grupo === 'corrigido' ? 'alerta' : ''}>{NOME_MOV[m.tipo] ?? m.tipo}</b> {m.ref_tipo === 'venda' && (pode('vendas.criar') ? <Link to={`/vendas/${m.ref_id}`}>{m.ref_id}</Link> : m.ref_id)}{(de_quem(m) || m.obs) && <div className="mini fraco">{[de_quem(m), m.obs].filter(Boolean).join('. ')}</div>}</td><td>{m.lote}</td><td>{m.usuario}</td><td className={`dir num forte ${m.quantidade > 0 ? 'bom' : ''}`}>{sinal(m.quantidade)}</td><td className="dir num">{qtd(m.saldo - m.quantidade)}</td><td className="dir num">{qtd(m.saldo)}</td></tr>)}</tbody></table></Tabela> : <Vazio>Nada neste período. Escolha mais dias.</Vazio>}</section>
        {d.mudancas?.length > 0 && <Cartao titulo="Mudanças no cadastro e no preço" dentro={false}><Tabela><table><thead><tr><th>Quando</th><th>O que mudou</th><th className="dir">Era</th><th className="dir">Ficou</th><th>Quem</th></tr></thead><tbody>{d.mudancas.map((l: any) => <tr key={l.id}><td className="num">{dataHoraBr(l.quando)}</td><td>{l.nome}{l.detalhe && <div className="mini fraco">{l.detalhe}</div>}</td><td className="dir num">{l.antes}</td><td className="dir num">{l.depois}</td><td>{l.quem}{l.autorizou && <div className="mini fraco">liberado por {l.autorizou}</div>}</td></tr>)}</tbody></table></Tabela></Cartao>}
      </>}</Estado>
    </Pagina>
  );
}
