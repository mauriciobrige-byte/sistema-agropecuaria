import { AlertTriangle, Bell, CalendarClock, ChevronRight, ClipboardCheck, CloudOff, FileWarning, Flag, QrCode, ScanBarcode, ShieldAlert, ShoppingBasket, ShoppingCart, Truck, Users, Wallet, TrendingDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { pct, reais } from '../../../shared/numeros.ts';
import { nomeForma } from '../../../shared/regras.ts';
import { Cartao, Estado, Pagina, periodoPadrao, useDados } from '../componentes/base.tsx';
import { BarrasLista, BarrasPorDia } from '../componentes/graficos.tsx';
import { usePode, useSessao } from '../lib/sessao.tsx';
import { CartaoMeta, Medidor, situacaoMeta } from './Comparar.tsx';

function Compara({ agora, antes, com }: { agora: number; antes: number; com: string }) {
  if (!antes) return <span className="fraco mini">{com.includes('semana') ? 'Sem vendas neste dia da semana passada' : 'Sem vendas no mês passado para comparar'}</span>;
  const v = Math.round(((agora - antes) / antes) * 10_000);
  return <span className="mini fraco"><span className={v >= 0 ? 'bom forte' : 'ruim forte'}>{v >= 0 ? '+' : '−'}{pct(Math.abs(Math.round(v / 100) * 100))}</span> {com}</span>;
}
const Alerta = ({ para, icone, children }: { para: string; icone: ReactNode; children: ReactNode }) => (
  <Link to={para} className="linha fixa" style={{ padding: '12px 18px', borderBottom: '1px solid var(--linha)', textDecoration: 'none', color: 'inherit' }}>{icone}<span className="cresce">{children}</span><ChevronRight size={17} color="var(--tinta3)" /></Link>
);

/** O número ao lado do menu: quantos avisos vermelhos há, já que a tela inicial não mostra mais nenhum. */
export const contarAtencao = (d: any) => [d.seguranca_problema, d.copia === 'falhou', d.pix_soltos, d.esquecidas, d.quebras, d.notas_problema, d.vencidos, d.boletos_problema, d.pagar_hoje?.n, d.diferencas].filter((x) => x === true || x > 0).length;

export function Painel() {
  const { eu } = useSessao();
  const pode = usePode();
  const q = useDados<any>('/painel', { cada: 60_000 });
  const d = q.data;
  const per = periodoPadrao('30d');
  const s = (n: number, um: string, mais: string) => <><b className="num">{n}</b> {n === 1 ? um : mais}</>;
  return (
    <Pagina titulo="Relatório individual" sub={!d ? '' : `${eu.nome.split(' ')[0]}, ` + (!d ? '' : d.geral ? 'veja como está a loja agora.' : d.hoje ? 'aqui estão as suas vendas.' : 'veja o que precisa de você hoje.')}>
      <Estado q={q}>{d && <>
        {d.hoje && <div className="grade">
          <div className="cartao dado"><span className="fraco">Vendas de hoje</span><b className="num">{reais(d.hoje.total)}</b><Compara agora={d.hoje.total} antes={d.semana_passada.total} com="que há uma semana" /></div>
          <div className="cartao dado"><span className="fraco">Atendimentos hoje</span><b className="num">{d.hoje.n}</b><span className="mini fraco">Ticket médio {reais(d.hoje.n ? d.hoje.total / d.hoje.n : 0)}</span></div>
          <div className="cartao dado"><span className="fraco">Vendas do mês</span><b className="num">{reais(d.mes.total)}</b><Compara agora={d.mes.total} antes={d.mes_anterior.total} com="que no mesmo período do mês passado" /></div>
          {d.mes.custo !== undefined && <div className="cartao dado"><span className="fraco">Lucro bruto do mês</span><b className="num">{reais(d.mes.total - d.mes.custo)}</b><span className="mini fraco">Margem de {pct(d.mes.total ? Math.round(((d.mes.total - d.mes.custo) / d.mes.total) * 1000) * 10 : 0)}</span></div>}
        </div>}
        {!d.geral && d.metas?.map((x: any) => <CartaoMeta key={x.id} x={x} titulo="Sua meta do mês" />)}
        <div className="grade dois">
          <Cartao titulo="Precisa da sua atenção" dentro={false}>
            {d.seguranca_problema && <Alerta para="/seguranca" icone={<ShieldAlert size={19} className="ruim" />}><b>Mudança feita por fora do sistema</b>. Veja o que a conferência achou.</Alerta>}
            {d.pix_soltos > 0 && <Alerta para="/seguranca?aba=pix" icone={<QrCode size={19} className="ruim" />}>{s(d.pix_soltos, 'Pix recebido sem venda', 'Pix recebidos sem venda')}</Alerta>}
            {d.esquecidas > 0 && <Alerta para="/aceites" icone={<ShoppingBasket size={19} className="ruim" />}>{s(d.esquecidas, 'venda de outro dia sem aceite', 'vendas de outros dias sem aceite')}</Alerta>}
            {d.quebras > 0 && <Alerta para="/caixas" icone={<Wallet size={19} className="ruim" />}>{s(d.quebras, 'caixa fechado com diferença nesta semana', 'caixas fechados com diferença nesta semana')}</Alerta>}
            {d.copia === 'falhou' && <Alerta para="/configuracoes?aba=backup" icone={<CloudOff size={19} className="ruim" />}>A cópia no Google Drive está parada há mais de um dia</Alerta>}
            {d.copia === 'sem_pasta' && <Alerta para="/configuracoes?aba=backup" icone={<CloudOff size={19} className="alerta" />}>As cópias de segurança ficam só neste computador. Escolha a pasta do Google Drive</Alerta>}
            {d.notas_problema > 0 && <Alerta para="/notas?situacao=problema" icone={<FileWarning size={19} className="ruim" />}>{s(d.notas_problema, 'nota fiscal com problema', 'notas fiscais com problema')}</Alerta>}
            {d.vencidos > 0 && <Alerta para="/estoque?aba=validade" icone={<AlertTriangle size={19} className="ruim" />}>{s(d.vencidos, 'lote vencido na prateleira', 'lotes vencidos na prateleira')}</Alerta>}
            {d.boletos_problema > 0 && <Alerta para="/boletos" icone={<ScanBarcode size={19} className="ruim" />}>{s(d.boletos_problema, 'boleto recusado', 'boletos recusados')}</Alerta>}
            {d.pagar_hoje?.n > 0 && <Alerta para="/financeiro" icone={<Wallet size={19} className="ruim" />}>{s(d.pagar_hoje.n, 'conta para pagar hoje ou atrasada', 'contas para pagar hoje ou atrasadas')}: {reais(d.pagar_hoje.total)}</Alerta>}
            {d.receber_vencido?.n > 0 && <Alerta para="/clientes?filtro=vencido" icone={<Users size={19} className="alerta" />}>{reais(d.receber_vencido.total)} de contas de clientes vencidas</Alerta>}
            {d.vencendo > 0 && <Alerta para="/estoque?aba=validade" icone={<CalendarClock size={19} className="alerta" />}>{s(d.vencendo, 'lote perto de vencer', 'lotes perto de vencer')}</Alerta>}
            {d.acabando > 0 && <Alerta para="/estoque?aba=baixo" icone={<ShoppingCart size={19} className="alerta" />}>{s(d.acabando, 'produto com estoque baixo', 'produtos com estoque baixo')}</Alerta>}
            {d.avisos_preco > 0 && <Alerta para="/avisos-preco" icone={<TrendingDown size={19} className="alerta" />}>{s(d.avisos_preco, 'produto com margem baixa ou parado', 'produtos com margem baixa ou parados')}</Alerta>}
            {d.a_pedir > 0 && <Alerta para="/estoque?aba=pedidos" icone={<Flag size={19} className="alerta" />}>{s(d.a_pedir, 'produto sinalizado para pedir', 'produtos sinalizados para pedir')}</Alerta>}
            {d.diferencas > 0 && <Alerta para="/estoque?aba=conferencia&ver=diferencas" icone={<ClipboardCheck size={19} className="ruim" />}>{s(d.diferencas, 'diferença de estoque para analisar', 'diferenças de estoque para analisar')}</Alerta>}
            {d.a_conferir > 0 && <Alerta para="/estoque?aba=conferencia" icone={<ClipboardCheck size={19} className="alerta" />}>{s(d.a_conferir, 'produto para conferir', 'produtos para conferir')}</Alerta>}
            {d.entregas > 0 && pode('entregas.gerir') && <Alerta para="/entregas" icone={<Truck size={19} />}>{s(d.entregas, 'entrega pendente', 'entregas pendentes')}</Alerta>}
            {d.lembretes > 0 && pode('clientes.ver') && <Alerta para="/lembretes" icone={<Bell size={19} />}>{s(d.lembretes, 'cliente para chamar', 'clientes para chamar')}: hora de repor ou repetir a dose</Alerta>}
            {![d.notas_problema, d.vencidos, d.pagar_hoje?.n, d.receber_vencido?.n, d.vencendo, d.acabando, d.avisos_preco, d.a_pedir, d.diferencas, d.a_conferir, d.boletos_problema, d.entregas, d.lembretes, d.pix_soltos, d.esquecidas, d.quebras].some((x) => x > 0) && !d.copia && !d.seguranca_problema && <div className="vazio">Tudo em dia.</div>}
          </Cartao>
          {d.dias && <Cartao titulo="Vendas nos últimos 30 dias" acoes={pode('relatorios.ver') && <Link className="bt p" to="/comparar">Comparar meses e anos</Link>}><BarrasPorDia dados={d.dias} de={per.de} ate={per.ate} /></Cartao>}
          {d.geral && d.metas?.length > 0 && <Cartao titulo="Metas do mês" acoes={<Link className="bt p" to="/comissoes?aba=metas">Ver metas</Link>}><div className="pilha">{d.metas.map((x: any) => <div key={x.id} className="pilha p"><div className="linha entre"><b>{x.nome}</b><span className="num">{reais(x.vendido)} de {reais(x.meta)}</span></div><Medidor pct={x.pct} /><span className={`mini num ${x.falta ? 'fraco' : 'bom forte'}`}>{situacaoMeta(x)}</span></div>)}</div></Cartao>}
          {d.top && <Cartao titulo="Mais vendidos do mês" acoes={<Link className="bt p" to="/abc">Produtos ABC</Link>}>{d.top.length ? <BarrasLista dados={d.top.map((x: any) => ({ chave: x.id, nome: x.nome, valor: x.total, texto: reais(x.total) }))} /> : <p className="fraco">Ainda sem vendas neste mês.</p>}</Cartao>}
          {d.formas && <Cartao titulo="Como os clientes pagaram no mês">{d.formas.length ? <BarrasLista dados={d.formas.map((x: any) => ({ chave: x.forma, nome: nomeForma(x.forma), valor: x.total, texto: reais(x.total) }))} /> : <p className="fraco">Ainda sem vendas neste mês.</p>}</Cartao>}
        </div>
      </>}</Estado>
    </Pagina>
  );
}
