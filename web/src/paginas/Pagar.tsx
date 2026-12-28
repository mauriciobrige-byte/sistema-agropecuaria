import { Bell, Check, Copy, MessageCircle, Plus } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { dataBr, reais } from '../../../shared/numeros.ts';
import { nomeForma } from '../../../shared/regras.ts';
import { avisar, Campo, Estado, Faixa, hojeIso, JanelaForm, Lista, Marcar, Numero, Pagina, Segmento, Tabela, Texto, useDados, useGravar, Vazio } from '../componentes/base.tsx';
import { CampoBoleto } from '../componentes/documentos.tsx';

/** Boletos que a loja paga às empresas. Quem está no caixa cadastra e vê os do dia, sem abrir o financeiro. */
export function BoletosPagar() {
  const [ps, setPs] = useSearchParams();
  const ver = (['proximos', 'pagos'] as const).find((x) => x === ps.get('ver')) ?? 'hoje';
  const q = useDados<any[]>(`/pagar/boletos?ver=${ver}`);
  const [novo, setNovo] = useState(false);
  const [pagar, setPagar] = useState<any>(null);
  const h = hojeIso();
  const total = q.data?.reduce((s, x) => s + (ver === 'pagos' ? x.valor : x.saldo), 0) ?? 0;
  const atrasados = ver === 'hoje' ? q.data?.filter((x) => x.vencimento < h).length ?? 0 : 0;
  return (
    <Pagina titulo="Boletos a pagar" sub="Boletos das empresas que a loja compra ou contrata." acoes={<><EnviarBoletos /><button className="bt pri" onClick={() => setNovo(true)}><Plus size={16} />Cadastrar boleto</button></>}>
      <Lembrete />
      <div><Segmento valor={ver} aoMudar={(v) => setPs(v === 'hoje' ? {} : { ver: v })} opcoes={[['hoje', 'Para pagar hoje'], ['proximos', 'Próximos'], ['pagos', 'Pagos nos últimos 30 dias']]} /></div>
      {atrasados > 0 && <Faixa tipo="ruim">{atrasados === 1 ? '1 boleto está atrasado' : `${atrasados} boletos estão atrasados`}. Pode ter multa e juros: confira o valor no aplicativo do banco.</Faixa>}
      <Estado q={q}><section className="cartao">{q.data?.length ? <Tabela><table><thead><tr><th>Vencimento</th><th>Empresa</th><th>Boleto</th><th className="dir">Valor</th><th /></tr></thead><tbody>
        {q.data.map((x) => <tr key={x.id}><td className={`num ${ver === 'pagos' ? '' : x.vencimento < h ? 'ruim forte' : x.vencimento === h ? 'alerta forte' : ''}`}>{dataBr(x.vencimento)}{ver !== 'pagos' && x.vencimento < h && <div className="mini">Atrasado</div>}</td><td className="forte">{x.empresa ?? 'Não informada'}</td><td>{x.descricao} {x.parcela && <span className="fraco">{x.parcela}</span>}{x.codigo_barras && ver !== 'pagos' && <div><button className="bt leve p" style={{ marginLeft: -10 }} onClick={() => void navigator.clipboard?.writeText(x.codigo_barras).then(() => avisar('Código copiado. Cole no aplicativo do banco.'))}><Copy size={14} />Copiar código do boleto</button></div>}{!x.codigo_barras && ver !== 'pagos' && <div className="mini fraco">Sem o código de barras</div>}</td><td className="dir num forte">{reais(ver === 'pagos' ? x.valor : x.saldo)}</td><td className="dir">{ver === 'pagos' ? <span className="mini fraco">{x.pago_em && `pago em ${dataBr(x.pago_em)}`}</span> : <button className="bt p pri" onClick={() => setPagar(x)}><Check size={15} />Já paguei</button>}</td></tr>)}
      </tbody><tfoot><tr><td colSpan={3}>Total</td><td className="dir num">{reais(total)}</td><td /></tr></tfoot></table></Tabela> : <Vazio>{ver === 'hoje' ? 'Nenhum boleto para pagar hoje.' : ver === 'proximos' ? 'Nenhum boleto lançado para os próximos dias.' : 'Nenhum boleto pago nos últimos 30 dias.'}</Vazio>}</section></Estado>
      {novo && <Novo aoFechar={() => setNovo(false)} />}
      {pagar && <Pago x={pagar} aoFechar={() => setPagar(null)} />}
    </Pagina>
  );
}
function Novo({ aoFechar }: { aoFechar: () => void }) {
  const q = useDados<{ empresas: { id: number; nome: string }[]; categorias: { id: number; nome: string }[] }>('/pagar/opcoes');
  const [d, setD] = useState({ codigo_barras: '', empresa: '', descricao: '', categoria_id: 0, valor: null as number | null, vencimento: hojeIso() });
  const g = useGravar('Boleto cadastrado.', aoFechar);
  const cat = d.categoria_id || q.data?.categorias.find((c) => c.nome === 'Compra de mercadorias')?.id || q.data?.categorias[0]?.id || 0;
  return (
    <JanelaForm titulo="Cadastrar boleto a pagar" aoFechar={aoFechar} gravando={g.isPending} botao="Cadastrar" aoGravar={() => g.mutate(['POST', '/pagar/boletos', { ...d, valor: d.valor ?? 0, categoria_id: cat, codigo_barras: d.codigo_barras || null }])}>
      <div className="form">
        <CampoBoleto valor={d.codigo_barras} aoMudar={(x) => setD({ ...d, ...x })} />
        <Campo rotulo="Empresa" classe="c6" dica="Se ainda não existir, o sistema cadastra."><Texto valor={d.empresa} aoMudar={(empresa) => setD({ ...d, empresa })} list="empresas" required minLength={2} /></Campo><datalist id="empresas">{q.data?.empresas.map((e) => <option key={e.id} value={e.nome} />)}</datalist>
        <Campo rotulo="Do que é" classe="c6"><Lista valor={cat} aoMudar={(v) => setD({ ...d, categoria_id: Number(v) })} opcoes={(q.data?.categorias ?? []).map((c) => [c.id, c.nome])} /></Campo>
        <Campo rotulo="Valor" classe="c6"><Numero valor={d.valor} aoMudar={(valor) => setD({ ...d, valor })} required /></Campo>
        <Campo rotulo="Vencimento" classe="c6"><Texto type="date" valor={d.vencimento} aoMudar={(vencimento) => setD({ ...d, vencimento })} required /></Campo>
        <Campo rotulo="Número da nota ou observação (opcional)"><Texto valor={d.descricao} aoMudar={(descricao) => setD({ ...d, descricao })} /></Campo>
      </div>
    </JanelaForm>
  );
}
function Pago({ x, aoFechar }: { x: any; aoFechar: () => void }) {
  const [d, setD] = useState({ juros: 0, desconto: 0, forma: 'pix', do_caixa: false });
  const g = useGravar('Boleto pago.', aoFechar);
  return (
    <JanelaForm titulo={`${x.empresa ?? x.descricao}`} aoFechar={aoFechar} gravando={g.isPending} botao={`Confirmar ${reais(x.saldo - d.desconto + d.juros)}`} aoGravar={() => g.mutate(['POST', `/pagar/boletos/${x.id}/pagar`, d])}>
      <div className="form"><p style={{ gridColumn: '1 / -1' }}>O sistema só anota o pagamento. Pague antes no aplicativo do banco ou com o dinheiro da gaveta.</p>
        <Campo rotulo="Juros e multa" classe="c4"><Numero valor={d.juros} aoMudar={(v) => setD({ ...d, juros: v ?? 0 })} /></Campo><Campo rotulo="Desconto" classe="c4"><Numero valor={d.desconto} aoMudar={(v) => setD({ ...d, desconto: v ?? 0 })} /></Campo>
        <Campo rotulo="Pago com" classe="c4"><Lista valor={d.forma} aoMudar={(forma) => setD({ ...d, forma, do_caixa: forma === 'dinheiro' })} opcoes={(['pix', 'transferencia', 'dinheiro', 'debito'] as const).map((f) => [f, nomeForma(f)])} /></Campo>
        {d.forma === 'dinheiro' && <Marcar valor={d.do_caixa} aoMudar={(do_caixa) => setD({ ...d, do_caixa })} dica="Sai do seu caixa aberto e aparece no fechamento.">O dinheiro saiu da gaveta do caixa</Marcar>}</div>
    </JanelaForm>
  );
}

/** A lista de hoje pronta no WhatsApp: a pessoa escolhe para quem mandar. */
export function EnviarBoletos({ p = '' }: { p?: string }) {
  const l = useDados<any[]>('/pagar/boletos?ver=hoje').data ?? [];
  if (!l.length) return null;
  const texto = `Boletos para pagar hoje, ${dataBr(hojeIso())}:\n\n${l.map((x, i) => `${i + 1}. ${x.empresa ?? x.descricao}: ${reais(x.saldo)}${x.vencimento < hojeIso() ? ` (venceu em ${dataBr(x.vencimento)})` : ''}${x.codigo_barras ? `\n${x.codigo_barras}` : ''}`).join('\n\n')}\n\nTotal: ${reais(l.reduce((s, x) => s + x.saldo, 0))}`;
  return <a className={`bt ${p}`} target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(texto)}`}><MessageCircle size={16} />Enviar os de hoje</a>;
}
/** Cada pessoa marca a própria hora. */
function Lembrete() {
  const q = useDados<{ hora: string | null }>('/pagar/lembrete');
  const [h, setH] = useState<string | null>(null);
  const g = useGravar(null, () => setH(null));
  if (!q.data) return null;
  const hora = h ?? q.data.hora ?? '';
  const salvar = (v: string | null) => g.mutate(['PUT', '/pagar/lembrete', { hora: v }], { onSuccess: () => avisar(v ? `Combinado. Aviso todo dia às ${v}, se houver boleto em aberto.` : 'Lembrete desligado.') });
  return <section className="cartao dentro linha"><Bell size={20} color="var(--verde)" /><span className="cresce" style={{ minWidth: 220 }}><b>Me lembrar de enviar os boletos do dia</b><div className="mini fraco">{q.data.hora ? `Ligado para as ${q.data.hora}. O aviso aparece em qualquer tela do sistema aberta no seu acesso.` : 'Marque a hora. O aviso aparece na tela, com som, só nos dias em que houver boleto.'}</div></span>
    <input type="time" className="ent" style={{ width: 130 }} aria-label="Hora do lembrete" value={hora} onChange={(e) => setH(e.target.value)} />
    <button className="bt pri" disabled={!hora || hora === q.data.hora || g.isPending} onClick={() => salvar(hora)}>Marcar</button>{q.data.hora && <button className="bt leve" disabled={g.isPending} onClick={() => salvar(null)}>Desligar</button>}</section>;
}
