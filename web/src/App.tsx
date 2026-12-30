import { anotarOrigem } from './componentes/voltar.tsx';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, BarChart3, Bell, Boxes, CalendarCheck, CheckCheck, ClipboardCheck, ClipboardList, FileInput, FileSpreadsheet, FileText, History, Home, LogOut, Menu, Package, Percent, Receipt, ScanBarcode, ScrollText, Search, Settings, ShieldCheck, ShoppingBasket, Smartphone, Truck, UserCog, Users, Wallet, Warehouse, XCircle, Gauge, Landmark, TrendingDown, ListOrdered, Activity, CalendarRange, Scale } from 'lucide-react';
import { type ComponentType, type ReactNode, useEffect, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router';
import type { Permissao } from '../../shared/permissoes.ts';
import { qtd, reais } from '../../shared/numeros.ts';
import { BotaoChat, Chat, useAvisos } from './componentes/chat.tsx';
import { Campo, Carregando, Janela, JanelaForm, Texto, useAtraso, useDados, Vazio } from './componentes/base.tsx';
import { credencial, api, ligarAutorizacao, ligarSessao } from './lib/api.ts';
import { type Eu, SessaoCtx, usePode, useSessao } from './lib/sessao.tsx';
import { Auditoria, Configuracoes, Usuarios } from './paginas/Administracao.tsx';
import { Boletos } from './paginas/Boletos.tsx';
import { Clientes, FichaCliente, Fornecedores, Lembretes } from './paginas/Clientes.tsx';
import { Comissoes, Comparar, PaginaMetas } from './paginas/Comparar.tsx';
import { Compras, NovaCompra, NovaDespesa } from './paginas/Compras.tsx';
import { Conectar } from './paginas/Conectar.tsx';
import { Seguranca } from './paginas/Seguranca.tsx';
import { ContagemDia } from './paginas/Contagem.tsx';
import { Dados } from './paginas/Dados.tsx';
import { EmitirNota } from './paginas/EmitirNota.tsx';
import { Entrar, PrimeiroAcesso, TrocarSenha } from './paginas/Entrada.tsx';
import { Estoque } from './paginas/Estoque.tsx';
import { FechamentoDia } from './paginas/Fechamento.tsx';
import { Saude } from './paginas/Saude.tsx';
import { Caixas, PaginaContas, PaginaMovimento, PaginaPrevisao, PaginaResultado } from './paginas/Financeiro.tsx';
import { CurvaAbc } from './paginas/Abc.tsx';
import { AvisosPreco } from './paginas/Avisos.tsx';
import { PaginaIA } from './paginas/ChaveIA.tsx';
import { Conciliacao } from './paginas/Conciliacao.tsx';
import { Credito } from './paginas/Credito.tsx';
import { Imprimir } from './paginas/Imprimir.tsx';
import { Inicio } from './paginas/Inicio.tsx';
import { Notas } from './paginas/Notas.tsx';
import { BoletosPagar } from './paginas/Pagar.tsx';
import { contarAtencao, Painel } from './paginas/Painel.tsx';
import { Vender } from './paginas/Pdv.tsx';
import { MovimentacaoProduto } from './paginas/Movimentacao.tsx';
import { FichaProduto, FormProduto, Produtos, Promocoes } from './paginas/Produtos.tsx';
import { Juntar, Repetidos } from './paginas/Repetidos.tsx';
import { Relatorio, Relatorios } from './paginas/Relatorios.tsx';
import { Aceites, Entregas, Orcamentos, Venda, Vendas } from './paginas/Vendas.tsx';

type Item = { para: string; nome: string; icone: ComponentType<{ size?: number }>; perm?: Permissao | Permissao[]; selo?: string };
/** Cada item do menu junta as telas do mesmo assunto, que viram abas no alto da página. Com uma só liberada, o item leva o nome dela. */
const MENU: { nome: string; icone: Item['icone']; abas: Item[] }[] = [
  { nome: 'Início', icone: Home, abas: [{ para: '/', nome: 'Início', icone: Home }] }, { nome: 'Relatório individual', icone: BarChart3, abas: [{ para: '/relatorio-individual', nome: 'Relatório individual', icone: BarChart3, selo: 'atencao' }] },
  { nome: 'Vendas', icone: ShoppingBasket, abas: [
    { para: '/vendas', nome: 'Vendas', icone: ShoppingBasket, perm: 'vendas.criar', selo: 'voltaram' },
    { para: '/orcamentos', nome: 'Orçamentos', icone: ClipboardList, perm: 'vendas.criar' },
    { para: '/entregas', nome: 'Entregas', icone: Truck, perm: 'entregas.gerir', selo: 'entregas' },
    { para: '/cancelamentos', nome: 'Cancelamentos', icone: XCircle, perm: ['vendas.cancelar', 'relatorios.ver'] },
  ] },
  { nome: 'Caixa', icone: Wallet, abas: [
    { para: '/aceites', nome: 'Vendas a aceitar', icone: CheckCheck, perm: 'vendas.aceitar', selo: 'aceites' },
    { para: '/caixas', nome: 'Caixa', icone: Wallet, perm: ['caixa.operar', 'caixa.ver_todos'] },
    { para: '/pagar', nome: 'Boletos a pagar', icone: ScanBarcode, perm: 'contas.boletos', selo: 'boletos_hoje' },
    { para: '/fechamento', nome: 'Fechamento do dia', icone: CalendarCheck, perm: ['caixa.ver_todos', 'relatorios.ver'] },
  ] },
  { nome: 'Clientes', icone: Users, abas: [
    { para: '/clientes', nome: 'Clientes', icone: Users, perm: 'clientes.ver' },
    { para: '/credito', nome: 'Limite de crédito', icone: Gauge, perm: 'clientes.limite' },
    { para: '/boletos', nome: 'Boletos', icone: ScanBarcode, perm: 'clientes.receber', selo: 'boletos_problema' },
    { para: '/lembretes', nome: 'Pós-venda', icone: Bell, perm: 'clientes.ver', selo: 'lembretes' },
  ] },
  { nome: 'Produtos', icone: Package, abas: [
    { para: '/produtos', nome: 'Produtos', icone: Package, perm: 'produtos.ver' },
    { para: '/avisos-preco', nome: 'Avisos de preço', icone: TrendingDown, perm: 'produtos.ver_custo', selo: 'avisos_preco' },
    { para: '/promocoes', nome: 'Promoções', icone: Percent, perm: 'produtos.editar' },
  ] },
  { nome: 'Estoque', icone: Boxes, abas: [
    { para: '/estoque', nome: 'Estoque e pedidos', icone: Boxes, perm: ['produtos.ver', 'estoque.inventario', 'estoque.divergencias'], selo: 'a_pedir' },
    { para: '/contagem', nome: 'Contagem do dia', icone: ClipboardCheck, perm: ['estoque.inventario', 'estoque.divergencias'] },
  ] },
  { nome: 'Compras', icone: FileInput, abas: [
    { para: '/compras', nome: 'Notas de entrada', icone: FileInput, perm: 'compras.gerir', selo: 'notas_autorizar' },
    { para: '/fornecedores', nome: 'Fornecedores', icone: Warehouse, perm: 'compras.gerir' },
  ] },
  { nome: 'Contas', icone: Receipt, abas: [
    { para: '/contas-a-pagar', nome: 'Contas a pagar', icone: ArrowUpFromLine, perm: 'financeiro.ver' },
    { para: '/contas-a-receber', nome: 'Contas a receber', icone: ArrowDownToLine, perm: 'financeiro.ver' },
    { para: '/movimento', nome: 'Entradas e saídas', icone: ArrowLeftRight, perm: 'financeiro.ver' },
  ] },
  { nome: 'Gestão', icone: Activity, abas: [
    { para: '/como-vai', nome: 'Como vai a loja', icone: Activity, perm: 'financeiro.ver' },
    { para: '/resultado', nome: 'Resultado do mês', icone: Scale, perm: 'financeiro.ver' },
    { para: '/previsao', nome: 'Previsão de dinheiro', icone: CalendarRange, perm: 'financeiro.ver' },
    { para: '/conciliacao', nome: 'Conciliação bancária', icone: Landmark, perm: 'financeiro.ver' },
  ] },
  { nome: 'Relatórios', icone: ClipboardList, abas: [
    { para: '/relatorios', nome: 'Relatórios', icone: ClipboardList, perm: 'relatorios.ver' },
    { para: '/comparar', nome: 'Comparar vendas', icone: BarChart3, perm: 'relatorios.ver' },
    { para: '/abc', nome: 'Produtos ABC', icone: ListOrdered, perm: 'relatorios.ver' },
  ] },
  { nome: 'Notas fiscais', icone: FileText, abas: [
    { para: '/notas', nome: 'Emissão de notas', icone: FileText, perm: 'fiscal.emitir', selo: 'notas_problema' },
    { para: '/receituario', nome: 'Receituário', icone: ScrollText, perm: 'receitas.ver' },
  ] },
  { nome: 'Segurança', icone: ShieldCheck, abas: [
    { para: '/seguranca', nome: 'Segurança', icone: ShieldCheck, perm: ['auditoria.ver', 'relatorios.ver'], selo: 'pix_soltos' },
    { para: '/auditoria', nome: 'Auditoria', icone: History, perm: 'auditoria.ver' },
  ] },
  { nome: 'Configurações', icone: Settings, abas: [
    { para: '/configuracoes', nome: 'Loja', icone: Settings, perm: ['config.gerir', 'config.backup'], selo: 'atualizacao' },
    { para: '/usuarios', nome: 'Usuários', icone: UserCog, perm: 'usuarios.gerir' },
    { para: '/dados', nome: 'Importar e exportar', icone: FileSpreadsheet, perm: ['dados.exportar', 'produtos.editar', 'financeiro.editar'] },
    { para: '/conectar', nome: 'Conectar celular', icone: Smartphone },
  ] },
];
/** Telas sem aba própria acendem o menu de onde vieram. */
const PARENTE: Record<string, string> = { '/metas': '/relatorio-individual', '/comissoes': '/relatorios', '/ia': '/configuracoes' };
const dentro = (caminho: string, para: string) => caminho === para || (para !== '/' && caminho.startsWith(`${para}/`));

export function App() {
  const qc = useQueryClient();
  const inicio = useDados<{ primeira_vez: boolean; loja: string }>('/inicio');
  const eu = useDados<Eu>('/eu', { manter: false });
  useEffect(() => ligarSessao(() => { if (qc.getQueryData(['/eu'])) void qc.resetQueries({ queryKey: ['/eu'] }); }), [qc]);
  const entrou = () => { qc.clear(); void inicio.refetch(); void eu.refetch(); };
  if (inicio.data?.primeira_vez) return <PrimeiroAcesso aoEntrar={entrou} />;
  if (eu.isPending || inicio.isPending) return <Carregando />;
  if (!eu.data) {
    if (eu.error && eu.error.status !== 401) return <Vazio acao={<button className="bt" onClick={() => { void eu.refetch(); void inicio.refetch(); }}>Tentar de novo</button>}>{eu.error.message}</Vazio>;
    return <Entrar loja={inicio.data?.loja ?? ''} aoEntrar={entrou} />;
  }
  const sair = async () => { await api('POST', '/sair', {}).catch(() => {}); location.href = '/'; };
  return (
    <SessaoCtx.Provider value={{ eu: eu.data, recarregar: () => void eu.refetch(), sair }}>
      {eu.data.trocar_senha ? <TrocarSenha obrigatorio /> : (
        <Routes>
          <Route path="/vender" element={<Vender />} />
          <Route path="/imprimir/*" element={<Imprimir />} />
          <Route path="*" element={<Casca />} />
        </Routes>
      )}
      {!eu.data.trocar_senha && <Chat />}
      <Autorizacao />
    </SessaoCtx.Provider>
  );
}

function Exige({ perm, children }: { perm: Permissao | Permissao[]; children: ReactNode }) {
  const pode = usePode();
  return [perm].flat().some(pode) ? children : <Vazio acao={<Link className="bt" to="/">Voltar ao início</Link>}>Seu usuário não tem acesso a esta área.</Vazio>;
}

function Casca() {
  const { eu, sair } = useSessao();
  const pode = usePode();
  const nav = useNavigate();
  const local = useLocation();
  const [menu, setMenu] = useState(false);
  const [busca, setBusca] = useState(false);
  const [senha, setSenha] = useState(false);
  const painel = useDados<any>('/painel', { cada: 60_000 });
  const av = useAvisos();
  const selos: Record<string, number> = { ...painel.data, atencao: painel.data ? contarAtencao(painel.data) : 0, aceites: av?.lado === 'caixa' ? av.a_aceitar : 0, voltaram: av?.lado === 'vendedor' ? av.voltaram : 0 };
  useEffect(() => { anotarOrigem(local.pathname, local.search); }, [local.pathname, local.search]);
  useEffect(() => { setMenu(false); document.querySelector('.conteudo')?.scrollTo(0, 0); }, [local.pathname]);
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setBusca(true); }
      if (e.key === 'F2' && !document.querySelector('.veu')) { e.preventDefault(); nav('/vender'); }
    };
    addEventListener('keydown', f);
    return () => removeEventListener('keydown', f);
  });
  // Com o aceite ligado, quem só envia a venda não tem gaveta: o caixa não aparece para ele.
  const veCaixa = pode('caixa.ver_todos') || pode('vendas.aceitar') || (pode('caixa.operar') && !eu.config.vendas.aceite_caixa);
  const ve = (x: Item) => (x.para !== '/aceites' || eu.config.vendas.aceite_caixa || selos.aceites! > 0) && (x.para !== '/caixas' || veCaixa) && (!x.perm || [x.perm].flat().some(pode));
  const grupos = MENU.map((g) => ({ ...g, abas: g.abas.filter(ve) })).filter((g) => g.abas.length);
  const caminho = PARENTE[local.pathname] ?? local.pathname;
  const aqui = grupos.find((g) => g.abas.some((x) => dentro(caminho, x.para)));
  const comAbas = aqui && aqui.abas.length > 1 && aqui.abas.some((x) => x.para === local.pathname);
  const R = (p: string, perm: Permissao | Permissao[], el: ReactNode) => <Route path={p} element={<Exige perm={perm}>{el}</Exige>} />;
  return (
    <div className="app">
      {menu && <div className="veu so-celular" style={{ zIndex: 39 }} onClick={() => setMenu(false)} />}
      <nav className={`lateral ${menu ? 'aberta' : ''}`} aria-label="Menu principal">
        <div className="marca"><img src="/icone.svg" alt="" />{eu.config.empresa.nome || 'Minha loja'}</div>
        <Link to="/vender" className="vender"><Receipt size={18} />Vender <span className="mini" style={{ opacity: .75 }}>F2</span></Link>
        {grupos.map((g) => {
          const n = g.abas.reduce((t, x) => t + (x.selo ? selos[x.selo] || 0 : 0), 0), so = g.abas.length === 1;
          return <Link key={g.nome} to={g.abas[0]!.para} className={`item ${g === aqui ? 'active' : ''}`} aria-current={g === aqui ? 'page' : undefined}><g.icone size={17} />{so ? g.abas[0]!.nome : g.nome}{n > 0 && <span className="selo alerta">{n}</span>}</Link>;
        })}
      </nav>
      <div className="principal">
        <header className="topo">
          <button className="bt leve menu" onClick={() => setMenu(true)} aria-label="Abrir menu"><Menu size={20} /></button>
          <button className="busca" onClick={() => setBusca(true)}><Search size={16} /><span className="cresce corta">Buscar produto, cliente ou venda</span><kbd>Ctrl K</kbd></button>
          <div className="linha fixa" style={{ marginLeft: 'auto' }}>
            <BotaoChat />
            <button className="bt leve" onClick={() => setSenha(true)} title="Trocar senha"><span className="nome">{eu.nome} <span className="fraco">({eu.codigo}, {eu.perfil})</span></span><UserCog size={17} /></button>
            <button className="bt leve" onClick={sair} aria-label="Sair" title="Sair"><LogOut size={18} /></button>
          </div>
        </header>
        <main className="conteudo">
          {comAbas && <nav className="abas-grupo nao-imprime" aria-label={aqui.nome}>{aqui.abas.map((x) => <NavLink key={x.para} to={x.para} end>{x.nome}{x.selo && selos[x.selo]! > 0 && <span className="selo alerta">{selos[x.selo]}</span>}</NavLink>)}</nav>}
          <Routes>
            <Route path="/" element={<Inicio />} /><Route path="/relatorio-individual" element={<Painel />} />
            {R('/vendas', 'vendas.criar', <Vendas />)}{R('/vendas/:id', 'vendas.criar', <Venda />)}{R('/aceites', 'vendas.criar', pode('vendas.aceitar') ? <Aceites /> : <Navigate to="/vendas" replace />)}{R('/fechamento', ['caixa.ver_todos', 'relatorios.ver'], <FechamentoDia />)}{R('/cancelamentos', ['vendas.cancelar', 'relatorios.ver'], <Relatorio fixo="cancelamentos" />)}{R('/dados', ['dados.exportar', 'produtos.editar', 'clientes.editar', 'financeiro.editar'], <Dados />)}{R('/orcamentos', 'vendas.criar', <Orcamentos />)}{R('/entregas', ['entregas.gerir', 'vendas.criar'], <Entregas />)}{R('/caixas', ['caixa.operar', 'caixa.ver_todos'], veCaixa ? <Caixas /> : <Navigate to="/" replace />)}
            {R('/pagar', 'contas.boletos', <BoletosPagar />)}{R('/clientes', 'clientes.ver', <Clientes />)}{R('/clientes/importar', 'clientes.editar', <Dados fixo="clientes" />)}{R('/clientes/:id', 'clientes.ver', <FichaCliente />)}{R('/boletos', 'clientes.receber', <Boletos />)}{R('/lembretes', 'clientes.ver', <Lembretes />)}
            {R('/produtos', 'produtos.ver', <Produtos />)}{R('/produtos/novo', 'produtos.editar', <FormProduto />)}{R('/produtos/importar', 'produtos.editar', <Dados fixo="produtos" />)}{R('/produtos/repetidos', 'produtos.editar', <Repetidos />)}{R('/produtos/juntar', 'produtos.editar', <Juntar />)}{R('/produtos/:id', 'produtos.ver', <FichaProduto />)}{R('/produtos/:id/movimentacao', 'produtos.ver', <MovimentacaoProduto />)}{R('/produtos/:id/editar', 'produtos.editar', <FormProduto />)}
            {R('/estoque', ['produtos.ver', 'estoque.inventario', 'estoque.divergencias'], <Estoque />)}{R('/contagem', ['estoque.inventario', 'estoque.divergencias'], <ContagemDia />)}{R('/compras', 'compras.gerir', <Compras />)}{R('/compras/nova', 'compras.gerir', <NovaCompra />)}{R('/compras/despesa', 'compras.gerir', <NovaDespesa />)}{R('/fornecedores', 'compras.gerir', <Fornecedores />)}{R('/avisos-preco', 'produtos.ver_custo', <AvisosPreco />)}{R('/promocoes', 'produtos.editar', <Promocoes />)}
            {R('/contas-a-pagar', 'financeiro.ver', <PaginaContas key="pagar" tipo="pagar" />)}{R('/contas-a-receber', 'financeiro.ver', <PaginaContas key="receber" tipo="receber" />)}{R('/movimento', 'financeiro.ver', <PaginaMovimento />)}<Route path="/financeiro" element={<Navigate to="/contas-a-pagar" replace />} />{R('/como-vai', 'financeiro.ver', <Saude />)}{R('/resultado', 'financeiro.ver', <PaginaResultado />)}{R('/previsao', 'financeiro.ver', <PaginaPrevisao />)}{R('/conciliacao', 'financeiro.ver', <Conciliacao />)}{R('/credito', 'clientes.limite', <Credito />)}{R('/notas', 'fiscal.emitir', <Notas />)}{R('/notas/nova', 'fiscal.emitir', <EmitirNota />)}{R('/comparar', 'relatorios.ver', <Comparar />)}{R('/abc', 'relatorios.ver', <CurvaAbc />)}{R('/comissoes', 'relatorios.ver', <Comissoes />)}{R('/metas', 'relatorios.ver', <PaginaMetas />)}{R('/receituario', 'receitas.ver', <Relatorio fixo="controlados" />)}{R('/relatorios', 'relatorios.ver', <Relatorios />)}{R('/relatorios/:nome', ['relatorios.ver', 'auditoria.ver'], <Relatorio />)}
            {R('/ia', 'config.gerir', <PaginaIA />)}{R('/usuarios', 'usuarios.gerir', <Usuarios />)}{R('/seguranca', ['auditoria.ver', 'relatorios.ver'], <Seguranca />)}<Route path="/conectar" element={<Conectar />} />{R('/auditoria', 'auditoria.ver', <Auditoria />)}{R('/configuracoes', ['config.gerir', 'config.backup'], <Configuracoes />)}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
      </div>
      {busca && <BuscaGeral aoFechar={() => setBusca(false)} />}
      {senha && <Janela titulo={`Minha senha (código ${eu.codigo})`} aoFechar={() => setSenha(false)}><TrocarSenha aoTerminar={() => setSenha(false)} /></Janela>}
    </div>
  );
}

function BuscaGeral({ aoFechar }: { aoFechar: () => void }) {
  const [t, setT] = useState('');
  const termo = useAtraso(t);
  const [sel, setSel] = useState(0);
  const nav = useNavigate();
  const q = useDados<any>(termo.trim() ? `/busca?q=${encodeURIComponent(termo)}` : null);
  const itens = q.data ? [
    ...q.data.vendas.map((v: any) => ({ k: `v${v.id}`, tipo: 'Venda', nome: `Venda ${v.id}`, d: reais(v.total), para: `/vendas/${v.id}` })),
    ...q.data.produtos.map((p: any) => ({ k: `p${p.id}`, tipo: 'Produto', nome: p.nome, d: `${reais(p.preco)}, ${qtd(p.estoque)} ${p.unidade}`, para: `/produtos/${p.id}` })),
    ...q.data.clientes.map((c: any) => ({ k: `c${c.id}`, tipo: 'Cliente', nome: c.nome, d: c.municipio ?? '', para: `/clientes/${c.id}` })),
  ] : [];
  const ir = (x?: { para: string }) => { if (x) { nav(x.para); aoFechar(); } };
  return (
    <Janela titulo="Buscar em toda a loja" aoFechar={aoFechar}>
      <input className="ent" autoFocus value={t} aria-label="Buscar" placeholder="Nome, código, telefone ou número da venda" onChange={(e) => { setT(e.target.value); setSel(0); }}
        onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setSel(Math.min(sel + 1, itens.length - 1)); } if (e.key === 'ArrowUp') { e.preventDefault(); setSel(Math.max(0, sel - 1)); } if (e.key === 'Enter') ir(itens[sel]); }} />
      <div className="pilha p" style={{ marginTop: 12, minHeight: 120, alignContent: 'start' }}>
        {itens.map((x, i) => <button key={x.k} className="bt" style={{ justifyContent: 'flex-start', ...(i === sel ? { background: 'var(--verde-claro)' } : {}) }} onClick={() => ir(x)}><span className="selo">{x.tipo}</span><span className="cresce corta" style={{ textAlign: 'left' }}>{x.nome}</span><span className="fraco mini num">{x.d}</span></button>)}
        {termo.trim() && q.data && !itens.length && <Vazio>Nada encontrado para “{termo}”.</Vazio>}
      </div>
    </Janela>
  );
}

/** Quando falta permissão, quem tem libera só aquela ação com o código e a senha. Fica registrado na auditoria. */
function Autorizacao() {
  const [p, setP] = useState<{ permissao: string; motivo: string; responder: (c: string | null) => void } | null>(null);
  const [codigo, setCodigo] = useState('');
  const [senha, setSenha] = useState('');
  useEffect(() => { ligarAutorizacao((x) => { setSenha(''); setP(x); }); return () => ligarAutorizacao(null); }, []);
  const q = useDados<{ usuarios: string[] }>(p ? `/autorizadores/${p.permissao}` : null, { manter: false });
  if (!p) return null;
  const fim = (c: string | null) => { p.responder(c); setP(null); if (!c) setCodigo(''); };
  return (
    <JanelaForm titulo={p.permissao === 'master' ? 'Precisa do acesso master' : 'Precisa de liberação'} botao="Liberar" aoFechar={() => fim(null)} aoGravar={() => fim(credencial(codigo, senha))}>
      <div className="pilha">
        <p>{p.motivo}</p>
        {!!q.data?.usuarios.length && <p className="fraco">Quem pode liberar: {q.data.usuarios.join(', ')}.</p>}
        <div className="form">
          <Campo rotulo="Código de quem libera" classe="c4"><Texto valor={codigo} aoMudar={setCodigo} autoComplete="off" autoCapitalize="none" autoFocus required /></Campo>
          <Campo rotulo="Senha ou PIN" classe="c8"><Texto valor={senha} aoMudar={setSenha} type="password" autoComplete="new-password" required /></Campo>
        </div>
      </div>
    </JanelaForm>
  );
}
