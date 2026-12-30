import { AlertTriangle, Bell, CalendarClock, ChevronRight, ClipboardCheck, CloudOff, FileWarning, Flag, QrCode, ScanBarcode, ShieldAlert, ShoppingBasket, ShoppingCart, Truck, Users, Wallet, TrendingDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { nomeForma } from '../../../shared/regras.ts';
import { Cartao, Estado, Pagina, periodoPadrao, useDados } from '../componentes/base.tsx';
import { Anel, BarrasLista, BarrasPorDia, DiasDaSemana, DuasBarras } from '../componentes/graficos.tsx';
import { usePode, useSessao } from '../lib/sessao.tsx';
import { Medidor } from './Comparar.tsx';

/** Período contra período: o desenho e a diferença em %, sem valores. */
function Compara({ titulo, agora, antes, nomes, vazio }: { titulo: string; agora: any; antes: any; nomes: [string, string]; vazio: string }) {
  const v = antes.total > 0 ? Math.round(((agora.total - antes.total) / antes.total) * 100) : null;
  return <Cartao titulo={titulo}><div className="pilha p">{v === null ? <span className="fraco">{vazio}</span> : <b className={v >= 0 ? 'bom' : 'ruim'} style={{ fontSize: 28 }}>{v === 0 ? 'Igual' : `${v > 0 ? '▲ +' : '▼ −'}${Math.abs(v)}%`}</b>}<DuasBarras agora={{ nome: nomes[0], valor: agora.total }} antes={{ nome: nomes[1], valor: antes.total }} /></div></Cartao>;
}
/** Situação da meta em palavras: batida, no ritmo ou atrás do ritmo. */
const Ritmo = ({ pct: p, ritmo }: { pct: number; ritmo: number }) => p >= 10_000 ? <span className="selo bom">Meta batida</span> : p >= ritmo ? <span className="selo bom">No ritmo</span> : <span className="selo alerta">Abaixo do ritmo</span>;
const parte = (x: number, total: number) => (total > 0 ? `${Math.round((x / total) * 100)}%` : '');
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
  const somaMeta = (k: string) => (d?.metas ?? []).reduce((a: number, x: any) => a + x[k], 0);
  const meta = somaMeta('meta') > 0 ? { pct: Math.round((somaMeta('vendido') / somaMeta('meta')) * 10_000) } : null;
  const s = (n: number, um: string, mais: string) => <><b className="num">{n}</b> {n === 1 ? um : mais}</>;
  return (
    <Pagina titulo="Relatório individual" sub={!d ? '' : `${eu.nome.split(' ')[0]}, ` + (!d ? '' : d.geral ? 'veja como está a loja agora.' : d.hoje ? 'aqui estão as suas vendas.' : 'veja o que precisa de você hoje.')}>
      <Estado q={q}>{d && <>
        {d.hoje && <div className="grade" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))' }}>
          {meta && <Cartao titulo={d.geral ? 'Meta da equipe no mês' : 'Sua meta do mês'}><div className="pilha p" style={{ alignItems: 'center', justifyItems: 'center' }}><Anel pct={meta.pct} ritmo={d.ritmo} rotulo="Meta do mês" /><Ritmo pct={meta.pct} ritmo={d.ritmo} />{d.ritmo > 0 && meta.pct < 10_000 && <span className="mini fraco">O traço mostra onde deveria estar hoje.</span>}</div></Cartao>}
          <Compara titulo="Vendas de hoje" agora={d.hoje} antes={d.semana_passada} nomes={['Hoje', 'Há uma semana, até esta hora']} vazio="Sem vendas até esta hora há uma semana" />
          <Compara titulo="Vendas do mês" agora={d.mes} antes={d.mes_anterior} nomes={['Este mês, até hoje', 'Mês passado, até o mesmo dia']} vazio="Sem vendas no mês passado para comparar" />
          {d.geral && d.mes.custo !== undefined && d.mes.total > 0 && <Cartao titulo="Margem do mês"><div className="pilha p" style={{ alignItems: 'center', justifyItems: 'center' }}><Anel pct={((d.mes.total - d.mes.custo) / d.mes.total) * 10_000} rotulo="Margem do mês" /><span className="mini fraco">O que sobra da venda depois do custo do produto</span></div></Cartao>}
        </div>}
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
            {d.boletos_problema > 0 && <Alerta para="/boletos" icone={<ScanBarcode size={19} className="ruim" />}>{s(d.boletos_problema, 'aviso nos boletos de clientes', 'avisos nos boletos de clientes')}</Alerta>}
            {d.pagar_hoje?.n > 0 && <Alerta para="/contas-a-pagar" icone={<Wallet size={19} className="ruim" />}>{s(d.pagar_hoje.n, 'conta para pagar hoje ou atrasada', 'contas para pagar hoje ou atrasadas')}</Alerta>}
            {d.receber_vencido?.n > 0 && <Alerta para="/clientes?filtro=vencido" icone={<Users size={19} className="alerta" />}>{s(d.receber_vencido.n, 'conta de cliente vencida', 'contas de clientes vencidas')}</Alerta>}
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
          {d.dias && <Cartao titulo="Vendas nos últimos 30 dias" acoes={pode('relatorios.ver') && <Link className="bt p" to="/comparar">Comparar meses e anos</Link>}><BarrasPorDia semValor dados={d.dias} de={per.de} ate={per.ate} /></Cartao>}
          {d.geral && <Cartao titulo="Metas da equipe" acoes={<Link className="bt p" to="/metas">{pode('usuarios.gerir') ? 'Definir metas' : 'Ver metas'}</Link>}><div className="pilha">{d.metas?.length ? d.metas.map((x: any) => <div key={x.id} className="pilha p"><div className="linha entre"><b>{x.nome}</b><span className="linha fixa" style={{ gap: 8 }}><Ritmo pct={x.pct} ritmo={d.ritmo} /><b className="num">{Math.floor(x.pct / 100)}%</b></span></div><Medidor pct={x.pct} /></div>) : <p className="fraco">Nenhuma meta definida.</p>}</div></Cartao>}
          {d.dias && <Cartao titulo="Dias da semana"><DiasDaSemana dados={d.dias} de={per.de} ate={per.ate} /></Cartao>}
          {d.top && <Cartao titulo={d.geral ? 'Mais vendidos do mês' : 'O que você mais vendeu no mês'} acoes={pode('relatorios.ver') && <Link className="bt p" to="/abc">Produtos ABC</Link>}>{d.top.length ? <BarrasLista dados={d.top.map((x: any) => ({ chave: x.id, nome: x.nome, valor: x.total, texto: parte(x.total, d.mes.total) }))} /> : <p className="fraco">Ainda sem vendas neste mês.</p>}</Cartao>}
          {d.formas && <Cartao titulo="Como os clientes pagaram no mês">{d.formas.length ? <BarrasLista dados={d.formas.map((x: any) => ({ chave: x.forma, nome: nomeForma(x.forma), valor: x.total, texto: parte(x.total, d.formas.reduce((s: number, f: any) => s + f.total, 0)) }))} /> : <p className="fraco">Ainda sem vendas neste mês.</p>}</Cartao>}
        </div>
      </>}</Estado>
    </Pagina>
  );
}
