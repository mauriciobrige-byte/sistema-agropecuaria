import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { ratear, reais, somaDias, somaMeses } from '../../../shared/numeros.ts';
import { ehPrazo, type Forma, nomeForma } from '../../../shared/regras.ts';
import { avisar, avisarErro, Campo, Escolher, Estado, Faixa, hojeIso, JanelaForm, Lista, Marcar, Numero, Selo, Tabela, Texto, useDados, Vazio } from '../componentes/base.tsx';
import { api, imprimir } from '../lib/api.ts';

const FORMAS_TROCA: Forma[] = ['dinheiro', 'pix', 'debito', 'credito', 'boleto', 'carteira', 'vale'];
type Linha = { forma: Forma; valor: number; parcelas: number; vence: string };
type Notinha = { status: string; modelo: string; numero?: string | null } | null | undefined;
const nomeNota = (n: Notinha) => `${n!.modelo === '65' ? 'NFC-e' : 'NF-e'} ${n!.numero ?? ''}`.trim();

/** Cancela a venda e a nota. Se a SEFAZ não aceitar mais, explica e deixa a pessoa decidir. */
export function CancelarVenda({ v, nota, aoFechar, espera }: { v: { id: number; total: number }; nota?: Notinha; aoFechar: () => void; espera?: boolean }) {
  const qc = useQueryClient();
  const [m, setM] = useState('');
  const [indo, setIndo] = useState(false);
  const [recusa, setRecusa] = useState<string | null>(null);
  const autorizada = nota?.status === 'autorizada';
  const min = autorizada ? 15 : 5;
  const ir = async () => {
    if (m.trim().length < min) return avisarErro(`Escreva pelo menos ${min} letras.`);
    setIndo(true);
    try {
      const r = await api('POST', `/vendas/${v.id}/cancelar`, { motivo: m.trim(), ...(recusa ? { mesmo_assim: true } : {}) });
      avisar(r?.nota_pendente ? 'Venda cancelada. A nota continua valendo na SEFAZ e ficou marcada em Emissão de notas.' : autorizada ? 'Venda e nota canceladas.' : 'Venda cancelada.');
      void qc.invalidateQueries();
      aoFechar();
    } catch (e: any) {
      if (['NOTA_RECUSADA', 'SEM_CONEXAO'].includes(e?.dados?.codigo)) setRecusa(e.message);
      else avisarErro(e);
    } finally { setIndo(false); }
  };
  return (
    <JanelaForm titulo={`Cancelar venda ${v.id}?`} aoFechar={aoFechar} perigo gravando={indo} botao={recusa ? 'Cancelar a venda mesmo assim' : autorizada ? 'Cancelar venda e nota' : 'Cancelar venda'} aoGravar={() => void ir()}>
      <div className="pilha">
        {espera ? <p>Nada saiu do estoque nem entrou no caixa, então não há o que desfazer.</p> : <p>A mercadoria volta ao estoque, as contas e os boletos em aberto são cancelados e o valor de {reais(v.total)} sai do caixa.</p>}
        {autorizada && !recusa && <Faixa tipo="alerta">A {nomeNota(nota)} também será cancelada na SEFAZ. Em geral, só dá para cancelar até 30 minutos depois na NFC-e e 24 horas na NF-e, e se a mercadoria não saiu da loja.</Faixa>}
        {recusa && <Faixa tipo="ruim"><b>A nota não foi cancelada.</b> {recusa}<br />O caminho certo na SEFAZ é a <b>Troca ou devolução</b>, que emite a nota de devolução. Se cancelar mesmo assim, a nota continua valendo e o contador precisa acertar.</Faixa>}
        <Campo rotulo="Motivo"><textarea className="ent" autoFocus value={m} onChange={(e) => setM(e.target.value)} maxLength={255} /></Campo>
      </div>
    </JanelaForm>
  );
}

/** A venda está certa, só a forma de receber foi lançada errada. */
export function TrocarPagamento({ venda, aoFechar }: { venda: number; aoFechar: () => void }) {
  const q = useDados<any>(`/vendas/${venda}`, { manter: false });
  return q.data ? <FormTroca v={q.data} aoFechar={aoFechar} /> : <JanelaForm titulo="Trocar pagamento" aoFechar={aoFechar} aoGravar={() => {}} espera="Aguarde…"><Estado q={q}>{null}</Estado></JanelaForm>;
}
function FormTroca({ v, aoFechar }: { v: any; aoFechar: () => void }) {
  const qc = useQueryClient();
  const venceEm = somaDias(hojeIso(), 30);
  const [l, setL] = useState<Linha[]>(v.pagamentos.map((p: any) => ({ forma: p.forma === 'prazo' ? 'carteira' : p.forma, valor: p.valor, parcelas: ehPrazo(p.forma) ? Math.max(1, v.titulos.filter((t: any) => t.status !== 'cancelado').length) : p.parcelas, vence: v.titulos.find((t: any) => t.status === 'aberto' && t.vencimento >= hojeIso())?.vencimento ?? venceEm })));
  const [cli, setCli] = useState<any>(null);
  const [motivo, setMotivo] = useState('');
  const [refazer, setRefazer] = useState(true);
  const [indo, setIndo] = useState(false);
  const nota = v.notas.find((n: any) => n.finalidade === 'venda' && n.status === 'autorizada');
  const falta = v.total - l.reduce((s, p) => s + p.valor, 0);
  const muda = (i: number, x: Partial<Linha>) => setL(l.map((p, k) => (k === i ? { ...p, ...x } : p)));
  const precisa = l.some((p) => ehPrazo(p.forma) || p.forma === 'vale') && !v.cliente_id;
  const ir = async () => {
    if (falta) return avisarErro(falta > 0 ? `Ainda faltam ${reais(falta)}.` : `Passou ${reais(-falta)} do valor da venda.`);
    if (precisa && !cli) return avisarErro('Escolha o cliente para vender a prazo ou usar crédito.');
    setIndo(true);
    try {
      const r = await api('POST', `/vendas/${v.id}/pagamento`, {
        motivo: motivo.trim(), refazer_nota: refazer, cliente_id: cli?.id ?? null,
        pagamentos: l.filter((p) => p.valor > 0).map((p) => ({ forma: p.forma, valor: p.valor, ...(p.forma === 'credito' ? { parcelas: p.parcelas } : ehPrazo(p.forma) ? { vencimentos: ratear(p.valor, Array(p.parcelas).fill(1)).map((x, k) => ({ data: somaMeses(p.vence, k), valor: x })) } : {}) })),
      });
      avisar(r.nota === 'autorizada' ? 'Pagamento trocado e nota nova emitida.' : 'Pagamento trocado.');
      if (r.nota === 'pendente') avisarErro(`A nota continua com a forma antiga e ficou marcada para o contador.${r.aviso ? ` ${r.aviso}` : ''}`);
      else if (r.aviso) avisarErro(`A nota antiga foi cancelada, mas a nova ainda não saiu. ${r.aviso}`);
      void qc.invalidateQueries();
      aoFechar();
    } catch (e) { avisarErro(e); } finally { setIndo(false); }
  };
  return (
    <JanelaForm titulo={`Trocar pagamento da venda ${v.id}`} tam="g" aoFechar={aoFechar} gravando={indo} botao="Trocar pagamento" aoGravar={() => void ir()}>
      <div className="pilha">
        <p>Total da venda: <b className="num">{reais(v.total)}</b>. Estava em {v.pagamentos.map((p: any) => `${nomeForma(p.forma).toLowerCase()} ${reais(p.valor)}`).join(' e ')}.</p>
        {l.map((p, i) => <div key={i} className="form" style={{ alignItems: 'end' }}>
          <Campo rotulo="Recebido em" classe="c4"><Lista valor={p.forma} aoMudar={(f) => muda(i, { forma: f as Forma, parcelas: 1 })} opcoes={FORMAS_TROCA.map((f) => [f, nomeForma(f)])} /></Campo>
          <Campo rotulo="Valor" classe="c3"><Numero valor={p.valor} aoMudar={(x) => muda(i, { valor: x ?? 0 })} /></Campo>
          {(p.forma === 'credito' || ehPrazo(p.forma)) && <Campo rotulo="Parcelas" classe="c2"><Lista valor={p.parcelas} aoMudar={(x) => muda(i, { parcelas: Number(x) })} opcoes={Array.from({ length: p.forma === 'credito' ? 12 : 24 }, (_, k) => [k + 1, `${k + 1}x`])} /></Campo>}
          {ehPrazo(p.forma) && <Campo rotulo="1º vencimento" classe="c3"><Texto type="date" min={hojeIso()} valor={p.vence} aoMudar={(x) => x && muda(i, { vence: x })} /></Campo>}
          {l.length > 1 && <button type="button" className="bt leve" aria-label="Tirar esta forma" onClick={() => setL(l.filter((_, k) => k !== i))}><Trash2 size={16} /></button>}
        </div>)}
        <div className="linha entre"><button type="button" className="bt p" onClick={() => setL([...l, { forma: 'pix', valor: Math.max(0, falta), parcelas: 1, vence: venceEm }])}><Plus size={15} />Dividir em outra forma</button>{falta !== 0 && <b className="ruim num">{falta > 0 ? `Faltam ${reais(falta)}` : `Passou ${reais(-falta)}`}</b>}</div>
        {precisa && <Campo rotulo="Cliente (com CPF ou CNPJ)"><Escolher<any> url="/clientes" valor={cli?.nome} placeholder="Nome, telefone, CPF ou fazenda" aoEscolher={setCli} /></Campo>}
        {nota && <Marcar valor={refazer} aoMudar={setRefazer} dica={`Se a SEFAZ não aceitar mais o cancelamento, a troca vale no sistema e a nota fica marcada para o contador.`}>Cancelar a {nomeNota(nota)} e emitir outra com o pagamento certo</Marcar>}
        <Campo rotulo="Motivo da troca"><Texto valor={motivo} aoMudar={setMotivo} required minLength={5} placeholder="Passou no cartão, mas foi lançado como dinheiro" /></Campo>
      </div>
    </JanelaForm>
  );
}

/** Lista para acertar o que foi aceito errado, logo depois de contar a gaveta. */
export function VendasDoCaixa({ caixa }: { caixa: number }) {
  const q = useDados<any[]>(`/caixas/${caixa}/vendas`);
  const [trocar, setTrocar] = useState<number | null>(null);
  const [cancelar, setCancelar] = useState<any>(null);
  return (
    <section className="cartao"><header><h2>Vendas deste caixa</h2></header>
      <p className="fraco" style={{ padding: '10px 18px 0' }}>Alguma venda foi aceita errada? Troque a forma de recebimento ou cancele aqui, com ou sem nota emitida.</p>
      <Estado q={q}>{q.data?.length ? <Tabela><table><thead><tr><th>Venda</th><th>Cliente</th><th>Recebido em</th><th>Nota</th><th className="dir">Total</th><th /></tr></thead><tbody>
        {q.data.map((v) => <tr key={v.id}><td><Link to={`/vendas/${v.id}`}>{v.id}</Link> <span className="fraco mini num">{v.concluida_em.slice(11, 16)}</span></td><td>{v.cliente ?? 'Não identificado'}<div className="mini fraco">{v.vendedor}</div></td><td>{v.pagamentos.map((p: any, i: number) => <div key={i}>{nomeForma(p.forma)} <span className="num fraco">{reais(p.valor)}</span></div>)}</td>
          <td>{v.nota ? <><Selo s={v.nota.status} texto={v.nota.status === 'autorizada' ? nomeNota(v.nota) : undefined} />{v.nota.pendencia && <div className="mini ruim">Acertar com o contador</div>}</> : <span className="selo alerta">Sem nota</span>}</td><td className="dir num forte">{reais(v.total)}</td>
          <td>{v.status === 'cancelada' ? <Selo s="cancelada" /> : <div className="linha" style={{ justifyContent: 'flex-end' }}><button className="bt p" onClick={() => imprimir(`folha/${v.id}`)}>Imprimir venda</button><button className="bt p" onClick={() => imprimir(`venda/${v.id}`)}>Emitir cupom</button><button className="bt p" onClick={() => setTrocar(v.id)}>Trocar pagamento</button><button className="bt p perigo" onClick={() => setCancelar(v)}>Cancelar</button></div>}</td></tr>)}
      </tbody></table></Tabela> : <Vazio>Nenhuma venda neste caixa.</Vazio>}</Estado>
      {trocar && <TrocarPagamento venda={trocar} aoFechar={() => setTrocar(null)} />}
      {cancelar && <CancelarVenda v={cancelar} nota={cancelar.nota} aoFechar={() => setCancelar(null)} />}
    </section>
  );
}
