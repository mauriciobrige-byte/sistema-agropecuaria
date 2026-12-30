import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Banknote, Clock, CreditCard, FileText, MessageCircle, Minus, PauseCircle, Plus, QrCode, ScanBarcode, ShoppingCart, Tag, Trash2, Truck, UserRound, X, Wallet, Receipt } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { formataDoc, linkWhats, UFS } from '../../../shared/documentos.ts';
import { aplicaPct, dataBr, lerMedida, lerNumero, lerQtd, lerReais, numero2, pct, qtd, ratear, reais, somaDias, somaMeses, totalItem } from '../../../shared/numeros.ts';
import { ehPrazo, comoVendido, folgaDesconto, textoTrava, type Embalagem, type Forma, nomeForma, palavrasNoNome, paraEstoque, precoVenda, quantidadePorValor, type Promocao, RECEITAS, type TipoReceita } from '../../../shared/regras.ts';
import { avisar, avisarErro, Campo, Escolher, Estado, Faixa, hojeIso, Janela, JanelaForm, Lista, Marcar, Numero, PedirMotivo, Segmento, Tabela, Texto, useAtraso, useDados, useGravar } from '../componentes/base.tsx';
import { api, imprimir, pegar, usarPasse } from '../lib/api.ts';
import { type Eu, SessaoCtx, usePode, useSessao } from '../lib/sessao.tsx';
import { BoletosDaVenda } from './Boletos.tsx';
import { BotaoChat, vendaNaTela } from '../componentes/chat.tsx';
import { PixAutomatico } from '../componentes/pix.tsx';
import { FormCliente, Receber } from './Clientes.tsx';

/** "3*", "2,5x" ou "200g*" na frente do produto. */
const VALOR = /^\s*(?:r\$\s*([\d.,]+)|([\d.,]+)\s*reais)\s*(?:\*|x\s|de\s)?\s*(.*)$/i;
/** Separa o que veio na frente do nome: "15 reais de milho", "r$15 milho", "200g*milho", "3*enxada". */
function separar(t: string): [string | null, string] {
  const v = VALOR.exec(t);
  if (v) return [`R$ ${v[1] ?? v[2]}`, v[3]!];
  const m = QUANTO.exec(t);
  return m ? [m[1]!, m[2]!] : [null, t];
}
const QUANTO = /^\s*([\d.,]+\s*(?:kg|g|ml|l)?)\s*[*x]\s*(.*)$/i;
type Prod = { desconto_max?: number | null; preco_min?: number | null; id: number; nome: string; codigo: string; unidade: string; preco: number; preco_atacado: number | null; qtd_atacado: number | null; estoque: number; disponivel: number; reservado: number; controla_estoque: number; fracionado: number; exige_receita: TipoReceita; promocao: Promocao | null; carencia: string | null; indicacao: string | null; local: string | null; proximo_lote: { lote: string; validade: string | null } | null; embalagens?: Embalagem[] };
/** `quantidade` e `preco` são da embalagem escolhida (`e`), ou da unidade do produto quando vai solto. */
type Item = { chave: string; p: Prod; e?: Embalagem | null; quantidade: number; preco: number | null };
type Cli = { id: number; nome: string; doc?: string | null; telefone?: string | null; /** Sem permissão para ver as contas, estes três não chegam. */ limite?: number; devendo?: number; vencido?: number; bloqueado: number; credito: number; prazo_dias: number; propriedade?: string | null; autorizados?: string | null };
type Carrinho = { chave: string; itens: Item[]; cliente: Cli | null; desconto: number; frete: number; obs: string; retirado_por: string; vendedor_id: number | null; doc_nota: string; entrega: { data: string; endereco: string } | null; orcamento_id: number | null; /** Quem fez o orçamento. */ de?: string; pedido?: Pedido | null };
/** Venda que já foi enviada ao caixa e está sendo aceita por ele ou corrigida por quem vendeu. */
type Pedido = { id: number; status?: string; vendedor: string; vendedor_id: number; pagamentos: Pg[] };

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`);
const novo = (): Carrinho => ({ chave: uid(), itens: [], cliente: null, desconto: 0, frete: 0, obs: '', retirado_por: '', vendedor_id: null, doc_nota: '', entrega: null, orcamento_id: null });
function guardado<T>(k: string, padrao: T): T {
  try { return JSON.parse(localStorage.getItem(k) ?? '') as T; } catch { return padrao; }
}
const precoDe = (i: Item) => i.preco ?? precoVenda(i.p, i.e, i.quantidade).preco;
const nomeDe = (i: { p: Prod; e?: Embalagem | null }) => (i.e ? `${i.p.nome}, ${i.e.nome}` : i.p.nome);
type Opcao = { p: Prod; e: Embalagem | null };
/**
 * Cada jeito de vender vira uma linha da busca: solto e cada embalagem. Código de barras de um saco traz só ele.
 * Quem digita "milho saco" ou "milho 25" quer o saco: a embalagem citada vem antes do produto solto.
 */
const opcoesDe = (r?: { embalagem_id?: number; itens: Prod[] }, texto = ''): Opcao[] => {
  return (r?.itens ?? []).flatMap((p) => {
    if (r!.embalagem_id) return [{ p, e: p.embalagens!.find((e) => e.id === r!.embalagem_id)! }];
    return [{ p, e: null }, ...(p.embalagens ?? []).map((e) => ({ p, e }))].map((o) => ({ o, n: palavrasNoNome(nomeDe(o), texto) })).sort((a, b) => b.n - a.n).map((x) => x.o);
  });
};
const totalDe = (i: Item) => totalItem(precoDe(i), i.quantidade);

/**
 * O computador pode estar aberto no acesso de qualquer pessoa da loja: quem vai vender informa o próprio código e a senha.
 * A partir daí a tela inteira funciona com as permissões, o limite de desconto e a comissão dessa pessoa.
 */
export function Vender() {
  const s = useSessao();
  const qc = useQueryClient();
  const nav = useNavigate();
  const [v, setV] = useState<Pick<Eu, 'id' | 'nome' | 'permissoes' | 'desconto_max'> | null>(null);
  const [pedir, setPedir] = useState(false);
  const podeVender = s.eu.permissoes.includes('vendas.criar');
  const sair = () => { usarPasse(null); setV(null); void qc.invalidateQueries(); };
  useEffect(() => () => usarPasse(null), []);
  const entrar = ({ passe, ...x }: any) => {
    usarPasse(passe, () => { usarPasse(null); setV(null); setPedir(true); });
    setV(x); setPedir(false);
    void qc.invalidateQueries();
    avisar(`Vendendo: ${x.nome}`);
  };
  const quem = useMemo(() => ({ ...s, eu: v ? { ...s.eu, ...v } : s.eu }), [s, v]);
  if (!v && !podeVender) return <div className="porta"><Identificar aoFechar={() => nav('/')} aoEntrar={entrar} dica={`Este computador está no acesso de ${s.eu.nome}, que não vende.`} /></div>;
  return (
    <SessaoCtx.Provider value={quem}>
      <Pdv pausado={pedir} dono={s.eu.id} porPin={!!v} trocarVendedor={() => (v ? sair() : setPedir(true))} identificar={() => setPedir(true)} aoTerminar={() => v && sair()} />
      {pedir && <Identificar aoFechar={() => setPedir(false)} aoEntrar={entrar} dica={`Depois desta venda, a tela volta para ${s.eu.nome}.`} />}
    </SessaoCtx.Provider>
  );
}
function Identificar({ aoFechar, aoEntrar, dica }: { aoFechar: () => void; aoEntrar: (v: any) => void; dica: string }) {
  const [codigo, setCodigo] = useState('');
  const [senha, setSenha] = useState('');
  const [indo, setIndo] = useState(false);
  return (
    <JanelaForm titulo="Quem está vendendo?" aoFechar={aoFechar} gravando={indo} botao="Vender com meu nome" aoGravar={async () => { setIndo(true); try { aoEntrar(await api('POST', '/vendedor', { codigo, senha })); } catch (e) { setSenha(''); avisarErro(e); } finally { setIndo(false); } }}>
      <div className="form">
        <Campo rotulo="Seu código" classe="c4"><Texto valor={codigo} aoMudar={setCodigo} autoComplete="off" autoCapitalize="none" autoFocus required /></Campo>
        <Campo rotulo="Senha ou PIN" classe="c8"><Texto valor={senha} aoMudar={setSenha} type="password" autoComplete="new-password" required /></Campo>
        <p className="fraco">{dica}</p>
      </div>
    </JanelaForm>
  );
}

function Pdv({ pausado, dono, porPin, trocarVendedor, identificar, aoTerminar }: { /** Outra pessoa vendeu: pede o código e a senha dela. */ identificar: () => void; pausado: boolean; dono: number; porPin: boolean; trocarVendedor: () => void; aoTerminar: () => void }) {
  const { eu } = useSessao();
  const pode = usePode();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const k = `venda:${dono}`;
  // O carrinho sobrevive a queda de energia ou navegador fechado sem querer.
  const [c, setC] = useState<Carrinho>(() => guardado(k, novo()));
  const [espera, setEspera] = useState<Carrinho[]>(() => guardado(`${k}:espera`, []));
  useEffect(() => localStorage.setItem(k, JSON.stringify(c)), [k, c]);
  useEffect(() => localStorage.setItem(`${k}:espera`, JSON.stringify(espera)), [k, espera]);

  useEffect(() => { vendaNaTela(c.pedido?.id ?? null); return () => vendaNaTela(null); }, [c.pedido?.id]);
  const [t, setT] = useState('');
  const [sel, setSel] = useState(0);
  const [ativo, setAtivo] = useState<string | null>(null);
  const [tela, setTela] = useState<null | 'pagar' | 'cliente' | 'desconto' | 'espera' | 'mais' | 'receita' | 'caixa' | 'contas' | 'vendedor'>(null);
  const [editar, setEditar] = useState<Item | null>(null);
  const [feita, setFeita] = useState<{ id: number; troco: number; total: number; nota: any; aviso: string | null; cliente: Cli | null; prazo: boolean; aguardando?: boolean; aceita?: boolean; fechado?: boolean } | null>(null);
  const [verCarrinho, setVerCarrinho] = useState(false);
  const [receitas, setReceitas] = useState<Record<string, any>>({});
  const campo = useRef<HTMLInputElement>(null);
  const termo = useAtraso(t, 160);
  // "3*arame", "2,5*milho" ou "200g*milho": quantidade antes do produto.
  const [mult, busca] = separar(termo);
  // A mercadoria separada para esta própria venda conta como disponível.
  const doPedido = c.pedido ? `&pedido=${c.pedido.id}` : '';
  const q = useDados<{ exato: boolean; quantidade?: number; embalagem_id?: number; itens: Prod[] }>(`/produtos/busca?q=${encodeURIComponent(busca.trim())}${doPedido}`);
  const cx = useDados<{ aberto: any; vende_sem?: boolean }>('/caixa', { cada: 10_000 });
  /** Esta tela só monta e manda para o caixa, seja quem for. Recebe quem abriu uma venda que já está na fila. */
  const aceitando = !!c.pedido && c.pedido.status !== 'recusada' && pode('vendas.aceitar');
  const envia = eu.config.vendas.aceite_caixa && !aceitando;
  /** Aceitando a venda de um vendedor: aqui só se confere e recebe. */
  const trava = aceitando;
  const [liberar, setLiberar] = useState(false);
  const [mandando, setMandando] = useState(false);
  /** Depois de confirmar o vendedor: combinar o pagamento ou mandar direto. */
  const [combinar, setCombinar] = useState(false);
  const [nao, setNao] = useState(false);
  const ng = useGravar('Venda cancelada. Não entrou no caixa nem saiu do estoque.', () => { setNao(false); tirar(); nav('/aceites'); });
  const lg = useGravar('Edição liberada. A venda voltou para quem vendeu.', () => { setLiberar(false); tirar(); nav('/aceites'); });
  const travada = () => avisarErro('No aceite, o caixa não muda produtos, desconto nem cliente. Use “Liberar edição”.');
  /** Com o caixa fechado dá para vender: a venda espera na fila. Só receber exige caixa aberto. */
  const fechado = !!cx.data && !cx.data.aberto && !!cx.data.vende_sem;
  const livre = !pausado && !tela && !editar && !feita && !liberar && !nao && !mandando;
  /** Com cliente escolhido, mostra o que ele deve. Quem não vê as contas escolhe o cliente. */
  const abrirCliente = () => (c.cliente && c.cliente.vencido !== undefined ? setTela('contas') : trava ? travada() : setTela('cliente'));
  const focar = () => setTimeout(() => campo.current?.focus(), 30);
  useEffect(() => { if (livre && matchMedia('(min-width: 961px)').matches) focar(); }, [livre]);

  const adicionar = ({ p, e }: Opcao, quantidade = 1000) => {
    if (trava) return travada();
    if ((e || !p.fracionado) && quantidade % 1000) return avisarErro(`${nomeDe({ p, e })} é vendido inteiro. Para vender por fração, autorize no cadastro do produto.`);
    setC((a) => {
      const ja = a.itens.find((i) => i.p.id === p.id && (i.e?.id ?? null) === (e?.id ?? null) && i.preco === null);
      if (ja) { setAtivo(ja.chave); return { ...a, itens: a.itens.map((i) => (i === ja ? { ...i, p, quantidade: i.quantidade + quantidade } : i)) }; }
      const i: Item = { chave: uid(), p, e, quantidade, preco: null };
      setAtivo(i.chave);
      return { ...a, itens: [...a.itens, i] };
    });
    setT(''); setSel(0);
  };
  /** Granel digitado sem peso abre a janela para informar o peso ou o valor em reais. */
  const escolher = (o: Opcao, pedida?: number | string | null) => {
    const emReais = typeof pedida === 'string' && pedida.startsWith('R$') ? lerReais(pedida) : null;
    if (emReais !== null && (o.e || !o.p.fracionado)) return avisarErro(o.e ? `Para lançar por valor, escolha ${o.p.nome} solto.` : `${o.p.nome} é vendido inteiro. Para vender por valor, autorize a venda fracionada no cadastro do produto.`);
    const quantidade = emReais !== null ? quantidadePorValor(o.p, emReais) : typeof pedida === 'string' ? (o.e ? lerQtd(pedida) : lerMedida(pedida, o.p.unidade)) : pedida;
    if (pedida && !quantidade) return avisarErro(`“${pedida}” não serve para ${nomeDe(o)}, vendido por ${o.e?.unidade ?? o.p.unidade}.`);
    if (quantidade) adicionar(o, quantidade);
    else if (!o.e && o.p.fracionado) { setEditar({ chave: '', ...o, quantidade: 1000, preco: null }); setT(''); }
    else adicionar(o);
  };
  const confirmar = async () => {
    const texto = campo.current?.value.trim() ?? '';
    if (!texto) { if (c.itens.length) abrirPagamento(); return; }
    const [n, resto] = separar(texto);
    const b = resto.trim();
    if (!b) return;
    try {
      // Leitor de código de barras é mais rápido que a busca da tela: consulta na hora.
      const r = b === busca.trim() && q.data && !q.isPlaceholderData ? q.data : await qc.fetchQuery({ queryKey: [`/produtos/busca?q=${encodeURIComponent(b)}${doPedido}`], queryFn: () => pegar(`/produtos/busca?q=${encodeURIComponent(b)}${doPedido}`), staleTime: 0 });
      const o = opcoesDe(r, b)[sel];
      if (!o) return avisarErro(`Nenhum produto encontrado para “${b}”.`);
      escolher(o, r.quantidade ?? n);
    } catch (e) { avisarErro(e); }
  };
  const mudar = (chave: string, f: (i: Item) => Item | null) => setC((a) => ({ ...a, itens: a.itens.flatMap((i) => (i.chave === chave ? (f(i) ?? []) : i)) }));

  const subtotal = c.itens.reduce((s, i) => s + totalDe(i), 0);
  const desconto = Math.min(c.desconto, Math.max(0, subtotal - 1));
  const total = subtotal - desconto + c.frete;
  const tirar = () => { setC(novo()); setReceitas({}); setAtivo(null); };
  const comReceita = c.itens.filter((i) => i.p.exige_receita !== 'nao');
  const faltaReceita = comReceita.some((i) => !receitas[i.chave]);

  function abrirPagamento() {
    if (!c.itens.length) return;
    if (!envia) {
      if (!pode('caixa.operar')) return void salvarOrcamento();
      if (!cx.data?.aberto) return setTela('caixa');
    }
    if (faltaReceita) return setTela('receita');
    if (envia) { setCombinar(false); return setTela('vendedor'); }
    setTela('pagar');
  }
  const corpo = () => {
    const rs: any[] = [];
    const itens = c.itens.map((i) => {
      const r = receitas[i.chave];
      if (!r) return { produto_id: i.p.id, embalagem_id: i.e?.id, quantidade: i.quantidade, preco: i.preco };
      const s = JSON.stringify(r);
      let n = rs.findIndex((x) => JSON.stringify(x) === s);
      if (n < 0) n = rs.push(r) - 1;
      return { produto_id: i.p.id, embalagem_id: i.e?.id, quantidade: i.quantidade, preco: i.preco, receita: n };
    });
    return { chave: c.chave, cliente_id: c.cliente?.id ?? null, vendedor_id: c.vendedor_id, orcamento_id: c.orcamento_id, pedido_id: c.pedido?.id, desconto, frete: c.frete, obs: c.obs, retirado_por: c.retirado_por, doc_nota: c.doc_nota, entrega: c.entrega, itens, receitas: rs };
  };
  /** Direto para o caixa, sem perguntar o pagamento: quem recebe é que escolhe. */
  async function mandarJa() {
    if (mandando) return;
    setMandando(true);
    try {
      const r = await api('POST', '/vendas', { ...corpo(), pagamentos: [] });
      setFeita({ id: r.id, troco: 0, nota: null, aviso: null, prazo: false, aguardando: true, total, cliente: c.cliente, fechado });
      tirar(); setTela(null); setVerCarrinho(false); void qc.invalidateQueries();
    } catch (e) { avisarErro(e); } finally { setMandando(false); }
  }
  async function salvarOrcamento() {
    if (!c.itens.length) return;
    if (c.pedido) return avisarErro('Esta venda já foi enviada ao caixa e não vira orçamento.');
    try {
      const { chave: _c, pedido_id: _p, orcamento_id, receitas: _r, entrega: _e, ...d } = corpo();
      const r = orcamento_id ? await api('PUT', `/orcamentos/${orcamento_id}`, d) : await api('POST', '/orcamentos', d);
      avisar(`Orçamento ${r.id} salvo.`);
      tirar();
      void qc.invalidateQueries();
      nav('/orcamentos');
    } catch (e) { avisarErro(e); }
  }
  const guardar = () => { if (c.itens.length) { setEspera([...espera, c]); tirar(); avisar('Venda guardada. O próximo cliente pode passar.'); } else if (espera.length) setTela('espera'); };

  /* Orçamento ou "repetir compra" abrem aqui já preenchidos. */
  const origem = params.get('pedido') ?? params.get('orcamento') ?? params.get('repetir');
  useEffect(() => {
    if (!origem) return;
    const ped = params.get('pedido');
    const orc = ped ?? params.get('orcamento');
    setParams({}, { replace: true });
    void (async () => {
      try {
        const v = await pegar(`/vendas/${origem}`);
        if (ped && !v.pedido) return avisarErro(`A venda ${v.id} não está mais esperando o caixa.`);
        if (ped && v.status === 'aguardando' && eu.config.vendas.aceite_caixa && !pode('vendas.aceitar')) { avisarErro('Esta venda está com o caixa. Peça para liberar a edição.'); return nav('/vendas'); }
        if (ped && v.status === 'recusada' && v.usuario_id !== eu.id && v.vendedor_id !== eu.id) { avisarErro('A edição está liberada para quem vendeu. Espere ela voltar.'); return nav('/aceites'); }
        if (ped) setVerCarrinho(true);
        const itens: Item[] = [];
        const rs: Record<string, any> = {};
        for (const [n, i] of v.itens.entries()) {
          const p = (await pegar(`/produtos/busca?q=${encodeURIComponent(i.codigo)}${ped ? `&pedido=${v.id}` : ''}`)).itens.find((x: Prod) => x.id === i.produto_id);
          if (!p) { avisarErro(`${i.nome} não está mais disponível.`); continue; }
          // No orçamento vale o preço combinado; ao repetir, vale o preço de hoje.
          const e: Embalagem | null = i.embalagem_id ? p.embalagens.find((x: Embalagem) => x.id === i.embalagem_id && x.fator === i.emb_fator) ?? null : null;
          if (i.embalagem_id && !e) avisarErro(`${i.nome} não é mais vendido em ${i.emb_nome}. Confira a quantidade e o preço.`);
          const quantidade = e ? comoVendido(i).quantidade : i.quantidade;
          const auto = precoVenda(p, e, quantidade).preco;
          const chave = uid();
          const r = ped && v.pedido.receitas[v.pedido.receita_do_item[n]];
          if (r) rs[chave] = r;
          itens.push({ chave, p, e, quantidade, preco: orc && i.preco !== auto && (e || !i.embalagem_id) ? i.preco : null });
        }
        const cliente = v.cliente_id ? (await pegar(`/clientes?q=${encodeURIComponent(v.cliente)}&tam=50`)).itens.find((x: Cli) => x.id === v.cliente_id) ?? null : null;
        setC((a) => {
          if (a.itens.length && a.pedido?.id !== v.id) setEspera((e) => [...e, a]);
          return { ...novo(), itens, cliente, desconto: orc ? v.desconto : 0, frete: orc ? v.frete : 0, obs: orc ? v.obs ?? '' : '', orcamento_id: orc && !ped ? v.id : null, de: orc && !ped ? v.vendedor : undefined,
            ...(ped ? { retirado_por: v.retirado_por ?? '', doc_nota: v.doc_nota ?? '', entrega: v.entrega_status ? { data: v.entrega_data, endereco: v.entrega_endereco ?? '' } : null, pedido: { id: v.id, status: v.status, vendedor: v.vendedor, vendedor_id: v.vendedor_id, pagamentos: v.pedido.pagamentos } } : {}) };
        });
        setReceitas(rs);
      } catch (e) { avisarErro(e); }
    })();
  }, [origem]);

  const teclas = useRef<(e: KeyboardEvent) => void>(() => {});
  teclas.current = (e) => {
    if (!livre) return;
    const a: Record<string, () => void> = { F2: () => campo.current?.focus(), F3: abrirCliente, F4: () => (trava ? travada() : c.itens.length && setTela('desconto')), F6: () => { if (trava) return travada(); const i = c.itens.find((x) => x.chave === ativo) ?? c.itens.at(-1); if (i) setEditar(i); }, F7: guardar, F8: () => void salvarOrcamento(), F9: abrirPagamento, F10: trocarVendedor };
    if (a[e.key]) { e.preventDefault(); a[e.key]!(); }
    if (e.key === 'Escape') { setT(''); campo.current?.focus(); }
  };
  useEffect(() => { const f = (e: KeyboardEvent) => teclas.current(e); addEventListener('keydown', f); return () => removeEventListener('keydown', f); }, []);

  const lista = opcoesDe(q.data, busca);
  /** Solto e em sacos, tudo sai do mesmo saldo. */
  const pedido = (p: Prod) => c.itens.reduce((s, i) => s + (i.p.id === p.id ? paraEstoque(i.e, i.quantidade) : 0), 0);
  return (
    <div className="pdv">
      <div className="barra">
        <Link className="bt" to="/" aria-label="Voltar ao início"><ArrowLeft size={18} /></Link>
        <b className="cresce corta">{c.pedido ? <>Venda {c.pedido.id}<span className="some"> de {c.pedido.vendedor}</span></> : c.orcamento_id ? `Orçamento ${c.orcamento_id}` : 'Nova venda'}</b>
        {c.pedido && <button className="bt" title="Voltar para uma venda nova. Esta continua esperando." onClick={() => { tirar(); if (!envia) nav('/aceites'); }}><X size={16} /><span className="some">Deixar para depois</span></button>}
        <BotaoChat classe="" />
        <button className={`bt ${espera.length ? '' : 'some'}`} onClick={() => setTela('espera')} disabled={!espera.length}><Clock size={17} />Em espera{espera.length > 0 && <span className="selo alerta">{espera.length}</span>}</button>
        <button className={`bt ${porPin ? 'vendedor' : ''}`} onClick={trocarVendedor} title={porPin ? 'Voltar para quem está logado (F10)' : 'Vender com o acesso de outra pessoa (F10)'}><UserRound size={17} /><span className="corta" style={{ maxWidth: 150 }}>{eu.nome}</span>{porPin ? <X size={15} /> : <span className="some mini" style={{ opacity: .8 }}>trocar</span>}</button>
        {pode('vendas.aceitar') && pode('caixa.operar') && (cx.data?.aberto ? <Link className="bt some" to="/caixas">Caixa aberto</Link> : cx.data && <button className="bt" onClick={() => setTela('caixa')}>Abrir caixa</button>)}
      </div>
      <div className={`meio ${verCarrinho ? 'carrinho' : ''}`}>
        <div className="esq">
          {trava ? <div className="aceite"><h2>Confira e receba</h2><p>Venda {c.pedido!.id}, feita por <b>{c.pedido!.vendedor}</b>.</p><p className="fraco">Produtos, desconto e cliente só quem vendeu pode mudar. Se algo estiver errado, libere a edição: a venda volta para {c.pedido!.vendedor.split(' ')[0]} ajustar e mandar de novo.</p><div><button className="bt" onClick={() => setLiberar(true)}>Liberar edição</button> <button className="bt perigo" onClick={() => setNao(true)}>Não receber</button></div></div> : <>
          <div className="buscar"><ScanBarcode size={24} color="var(--verde)" />
            <input ref={campo} value={t} placeholder="Passe o código de barras ou digite o nome" aria-label="Produto" autoComplete="off" onChange={(e) => { setT(e.target.value); setSel(0); }}
              onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setSel(Math.min(sel + 1, lista.length - 1)); } else if (e.key === 'ArrowUp') { e.preventDefault(); setSel(Math.max(0, sel - 1)); } else if (e.key === 'Enter') { e.preventDefault(); void confirmar(); } }} />
            {mult && <span className="selo info num">{mult.startsWith('R$') ? mult : `${mult} ×`}</span>}
          </div>
          {busca.trim() ? (
            <div className="achados">
              {lista.map((o, i) => <Achado key={`${o.p.id}/${o.e?.id ?? 0}`} {...o} on={i === sel} aoClicar={() => escolher(o, q.data?.quantidade ?? mult)} />)}
              {q.data && !q.isPlaceholderData && !lista.length && <div className="vazio">Nenhum produto com “{busca}”.{pode('produtos.editar') && <Link className="bt" to="/produtos/novo">Cadastrar produto</Link>}</div>}
            </div>
          ) : (
            <div className="achados">
              {!!lista.length && <span className="fraco">Mais usados. Marque produtos como favoritos no cadastro para aparecerem aqui.</span>}
              <div className="favs">{(q.data?.itens ?? []).map((p) => <button key={p.id} className="fav" onClick={() => (p.embalagens?.length ? setEditar({ chave: '', p, e: null, quantidade: 1000, preco: null }) : escolher({ p, e: null }))}><span className="forte">{p.nome}</span><span className="linha entre"><span className="num forte bom">{reais(precoVenda(p, null, 0).preco)}<span className="fraco mini"> /{p.unidade}</span></span>{!!p.embalagens?.length && <span className="fraco mini">+ {p.embalagens.length} {p.embalagens.length === 1 ? 'embalagem' : 'embalagens'}</span>}</span></button>)}</div>
              {q.data && !lista.length && <div className="vazio">Digite ou passe um produto para começar.<span>Dica: <kbd>3*enxada</kbd> lança três enxadas de uma vez.</span></div>}
            </div>
          )}
          </>}
          <button className="bt pri g so-celular" onClick={() => setVerCarrinho(true)}><ShoppingCart size={20} />Ver venda: {reais(total)}</button>
        </div>
        <div className="dirt">
          <button className="cli" onClick={abrirCliente}><UserRound size={20} />
            <span className="cresce corta">{c.cliente ? <><b>{c.cliente.nome}</b><br /><span className="mini fraco">{c.cliente.propriedade || (c.cliente.limite === undefined || c.cliente.devendo === undefined ? formataDoc(c.cliente.doc) : c.cliente.limite ? `Limite livre: ${reais(Math.max(0, c.cliente.limite - c.cliente.devendo))}` : 'Só compra à vista')}</span></> : <><b>Consumidor</b><br /><span className="mini fraco">{trava ? 'Venda sem cliente escolhido' : 'Toque para escolher um cliente'}</span></>}</span>
            {!!c.cliente?.vencido && <span className="selo ruim">Deve {reais(c.cliente.vencido)} vencido</span>}<kbd>F3</kbd></button>
          <div className="itens">
            {!c.itens.length && <div className="vazio"><ShoppingCart size={30} />Os produtos da venda aparecem aqui.</div>}
            {c.itens.map((i) => {
              const a = precoVenda(i.p, i.e, i.quantidade);
              return (
                <div key={i.chave} className={`item ${ativo === i.chave ? 'on' : ''}`} onClick={() => setAtivo(i.chave)}>
                  <div><div className="forte">{nomeDe(i)}</div>
                    <div className="linha mini" style={{ gap: 6 }}>
                      {i.preco !== null ? <span className="selo info">Preço alterado</span> : a.motivo === 'atacado' ? <span className="selo bom">Atacado</span> : a.motivo === 'promocao' && <span className="selo bom">Promoção</span>}
                      {textoTrava(i.p, reais) && <span className="selo" title={textoTrava(i.p, reais)}>{i.p.desconto_max === 0 ? 'Sem desconto' : 'Desconto travado'}</span>}
                      {i.p.exige_receita !== 'nao' && <button className={`selo ${receitas[i.chave] ? 'bom' : 'alerta'}`} style={{ border: 0 }} onClick={() => setTela('receita')}>{receitas[i.chave] ? 'Receita informada' : 'Exige receita'}</button>}
                      {!!i.p.controla_estoque && pedido(i.p) > i.p.disponivel && <span className="selo ruim">Só há {qtd(i.p.disponivel)} {i.p.unidade}</span>}
                    </div></div>
                  <div className="num forte dir">{reais(totalDe(i))}</div>
                  <div className="linha">
                    {trava ? <span className="num">{qtd(i.quantidade)} {i.e?.unidade ?? i.p.unidade} × {reais(precoDe(i))}</span> : <>
                    <div className="qtd"><button onClick={() => mudar(i.chave, (x) => (x.quantidade > 1000 ? { ...x, quantidade: x.quantidade - 1000 } : null))} aria-label="Diminuir"><Minus size={15} /></button>
                      <button style={{ width: 'auto', minWidth: 62, padding: '0 8px' }} className="num forte" onClick={() => setEditar(i)}>{qtd(i.quantidade)} {i.e?.unidade ?? i.p.unidade}</button>
                      <button onClick={() => mudar(i.chave, (x) => ({ ...x, quantidade: x.quantidade + 1000 }))} aria-label="Aumentar"><Plus size={15} /></button></div>
                    <button className="bt leve p num fraco" onClick={() => setEditar(i)}>× {reais(precoDe(i))}</button>
                    </>}
                  </div>
                  {!trava && <button className="bt leve p" onClick={() => mudar(i.chave, () => null)} aria-label={`Tirar ${nomeDe(i)}`}><Trash2 size={16} /></button>}
                </div>
              );
            })}
          </div>
          <div className="fecha">
            <div className="linha" style={{ gap: 6 }}>
              {!trava && <button className="bt p" disabled={!c.itens.length} onClick={() => setTela('desconto')}><Tag size={15} />Desconto</button>}
              <button className="bt p" disabled={!c.itens.length} onClick={() => setTela('mais')}><Truck size={15} />{trava ? 'Outros dados' : 'Entrega e mais'}</button>
              <button className="bt p" disabled={!c.itens.length} onClick={guardar}><PauseCircle size={15} />Guardar</button>
              {!trava && <button className="bt p" disabled={!c.itens.length || !!c.pedido} onClick={() => void salvarOrcamento()}><FileText size={15} />Orçamento</button>}
            </div>
            {(desconto > 0 || c.frete > 0) && <div className="linha entre fraco num mini"><span>Subtotal {reais(subtotal)}</span>{desconto > 0 && <span>Desconto −{reais(desconto)}</span>}{c.frete > 0 && <span>Frete +{reais(c.frete)}</span>}</div>}
            <div className="total"><span className="fraco">Total, {c.itens.length} {c.itens.length === 1 ? 'item' : 'itens'}</span><b className="num">{reais(total)}</b></div>
            {envia && c.itens.length > 0 && <button className="bt p leve" onClick={() => { setCombinar(true); setTela(faltaReceita ? 'receita' : 'vendedor'); }}><CreditCard size={15} />Já combinar o pagamento</button>}
            <button className="bt pri g larga" disabled={!c.itens.length || mandando} onClick={abrirPagamento}>{envia ? <>{c.pedido ? 'Reenviar para o caixa' : 'Enviar para o caixa'} <span className="mini" style={{ opacity: .8 }}>F9</span></> : pode('caixa.operar') ? <>Receber <span className="mini" style={{ opacity: .8 }}>F9</span></> : 'Enviar para o caixa'}</button>
            {trava ? <button className="bt so-celular" onClick={() => setLiberar(true)}>Liberar edição</button> : <button className="bt so-celular" onClick={() => setVerCarrinho(false)}>Adicionar mais produtos</button>}
          </div>
        </div>
      </div>
      <div className="atalhos">{[['F2', 'produto'], ['F3', 'cliente'], ['F4', 'desconto'], ['F6', 'quantidade e preço'], ['F7', 'guardar venda'], ['F8', 'orçamento'], ['F9', envia ? 'enviar ao caixa' : 'receber'], ['F10', 'trocar vendedor'], ['3*nome', 'várias unidades'], ['15 reais de…', 'por valor']].map(([a, b]) => <span key={a}><kbd>{a}</kbd> {b}</span>)}</div>

      {editar && <EditarItem item={editar} aoFechar={() => setEditar(null)} aoSalvar={(e, quantidade, preco) => { if (editar.chave) mudar(editar.chave, (x) => ({ ...x, e, quantidade, preco })); else adicionar({ p: editar.p, e }, quantidade); setEditar(null); }} />}
      {nao && c.pedido && <PedirMotivo titulo={`Não receber a venda ${c.pedido.id}?`} botao="Cancelar a venda" gravando={ng.isPending} aoFechar={() => setNao(false)} texto="A venda é cancelada e a mercadoria fica livre. Se for só para corrigir, use “Liberar edição”." aoConfirmar={(motivo) => ng.mutate(['POST', `/vendas/${c.pedido!.id}/cancelar`, { motivo }])} />}
      {liberar && c.pedido && <PedirMotivo titulo={`Liberar a edição da venda ${c.pedido.id}?`} botao="Liberar edição" gravando={lg.isPending} aoFechar={() => setLiberar(false)} texto={`A venda sai da sua fila. ${c.pedido.vendedor} ajusta e manda de novo.`} aoConfirmar={(motivo) => lg.mutate(['POST', `/vendas/${c.pedido!.id}/recusar`, { motivo }])} />}
      {tela === 'contas' && c.cliente && <ContasVencidas cliente={c.cliente} trocar={trava ? undefined : () => setTela('cliente')} aoFechar={() => setTela(null)} aoReceber={(x) => setC((a) => (a.cliente ? { ...a, cliente: { ...a.cliente, ...x } } : a))} />}
      {tela === 'cliente' && <EscolherCliente atual={c.cliente} aoFechar={() => setTela(null)} aoEscolher={(cliente) => { setC({ ...c, cliente }); setTela(null); }} />}
      {tela === 'desconto' && <Desconto itens={c.itens.map((i) => { const auto = precoVenda(i.p, i.e, i.quantidade).preco; return { nome: nomeDe(i), bruto: totalDe(i), trava: textoTrava(i.p, reais), folga: folgaDesconto(i.p, { bruto: totalDe(i), cheio: totalItem(Math.max(auto, precoDe(i)), i.quantidade), estoque: paraEstoque(i.e, i.quantidade) }) }; })} subtotal={subtotal} atual={desconto} aoFechar={() => setTela(null)} aoSalvar={(d) => { setC({ ...c, desconto: d }); setTela(null); }} />}
      {tela === 'mais' && <Mais c={c} trava={trava} aoFechar={() => setTela(null)} aoSalvar={(x) => { setC({ ...c, ...x }); setTela(null); }} />}
      {tela === 'vendedor' && <ConfirmarVendedor atual={c.vendedor_id} padrao={c.pedido?.vendedor ?? c.de ?? eu.nome} indo={mandando} botao={combinar ? 'Confirmar' : 'Confirmar e enviar'} identificar={identificar} aoMudar={(vendedor_id) => setC({ ...c, vendedor_id })} aoFechar={() => setTela(null)} aoConfirmar={() => (combinar ? setTela('pagar') : void mandarJa())} />}
      {tela === 'caixa' && <AbrirCaixa aoFechar={() => setTela(null)} aoAbrir={() => { void cx.refetch(); setTela(null); }} />}
      {tela === 'receita' && <FormReceita itens={comReceita} valores={receitas} cliente={c.cliente} aoFechar={() => setTela(null)} aoSalvar={(r) => { setReceitas(r); setTela(null); avisar('Receita anotada na venda.'); }} />}
      {tela === 'espera' && <Janela titulo="Vendas em espera" aoFechar={() => setTela(null)}><div className="pilha p">{espera.map((e, n) => <div key={e.chave} className="linha fixa"><button className="bt cresce" style={{ justifyContent: 'space-between' }} onClick={() => { setEspera([...espera.filter((x) => x !== e), ...(c.itens.length ? [c] : [])]); setC(e); setReceitas({}); setTela(null); }}><span className="corta">{e.cliente?.nome ?? `Consumidor ${n + 1}`}: {e.itens.map(nomeDe).join(', ')}</span><span className="num">{reais(e.itens.reduce((s, i) => s + totalDe(i), 0))}</span></button><button className="bt leve" aria-label="Descartar" onClick={() => setEspera(espera.filter((x) => x !== e))}><Trash2 size={16} /></button></div>)}{!espera.length && <p className="fraco">Nenhuma venda guardada.</p>}</div></Janela>}
      {tela === 'pagar' && <Pagar envia={envia} inicial={c.pedido?.pagamentos} total={total} cliente={c.cliente} pedido={corpo} chave={c.chave} aoFechar={() => setTela(null)} pedirCliente={() => { if (trava) { setTela(null); travada(); } else setTela('cliente'); }} aoConcluir={(r) => { setFeita({ ...r, fechado, total, cliente: c.cliente, aceita: !!c.pedido && !envia }); tirar(); setTela(null); setVerCarrinho(false); void qc.invalidateQueries(); }} />}
      {feita && <Concluida v={feita} aoReceber={feita.aguardando && pode('vendas.aceitar') ? () => { const id = feita.id; setFeita(null); nav(`/vender?pedido=${id}`); } : undefined} aoFechar={() => { setFeita(null); if (feita.aceita) nav('/aceites'); aoTerminar(); }} />}
    </div>
  );
}

function Achado({ p, e, on, aoClicar }: Opcao & { on: boolean; aoClicar: () => void }) {
  const a = precoVenda(p, e, 0);
  const cheias = e ? Math.floor(p.disponivel / e.fator) : 0;
  const l = p.proximo_lote;
  return (
    <button className={`achado ${on ? 'on' : ''}`} onClick={aoClicar}>
      <span className="forte">{p.nome}{e && <span className="selo info" style={{ marginLeft: 8 }}>{e.nome}</span>}</span><span className="preco num dir">{reais(a.preco)}<span className="fraco mini"> /{e?.unidade ?? p.unidade}</span></span>
      <span className="linha mini fraco" style={{ gap: 6 }}><span>Cód. {p.codigo}</span>{p.local && <span>· {p.local}</span>}{l?.validade && <span>· vence {l.validade.slice(5, 7)}/{l.validade.slice(0, 4)}</span>}
        {p.exige_receita !== 'nao' && <span className="selo alerta">{RECEITAS[p.exige_receita]}</span>}{a.motivo === 'promocao' && <span className="selo bom">Promoção, era {reais(e ? e.preco ?? Math.round((p.preco * e.fator) / 1000) : p.preco)}</span>}{e && <span className="num">· {reais(Math.round((a.preco * 1000) / e.fator))} por {p.unidade}</span>}{!e && p.preco_atacado && p.qtd_atacado && <span className="selo">{reais(p.preco_atacado)} a partir de {qtd(p.qtd_atacado)}</span>}{p.carencia && <span>· Carência: {p.carencia}</span>}</span>
      <span className="mini num dir">{p.controla_estoque ? (e ? cheias > 0 : p.disponivel > 0) ? <span className="fraco">{e ? `${cheias} ${e.unidade}` : `${qtd(p.disponivel)} ${p.unidade}`} em estoque</span> : <span className="ruim forte">{p.reservado > 0 ? 'Tudo separado para outra venda' : 'Sem estoque'}</span> : ''}{!e && p.reservado > 0 && p.disponivel > 0 && <span className="fraco">, {qtd(p.reservado)} separado</span>}</span>
    </button>
  );
}

/** Peso pronto para tocar: o milésimo de quilo ou de litro é um grama ou um mililitro. */
const PORCOES = [100, 200, 500, 800];
const MENOR: Record<string, string> = { KG: 'g', L: 'ml' };
function EditarItem({ item, aoFechar, aoSalvar }: { item: Item; aoFechar: () => void; aoSalvar: (e: Embalagem | null, q: number, preco: number | null) => void }) {
  const [e, setE] = useState<Embalagem | null>(item.e ?? null);
  const [quantidade, setQ] = useState<number | null>(item.chave || !item.p.fracionado ? item.quantidade : null);
  const auto = precoVenda(item.p, e, quantidade ?? 0).preco;
  const un = e?.unidade ?? item.p.unidade;
  const solto = !e && !!item.p.fracionado;
  const [preco, setPreco] = useState<number | null>(item.preco);
  const [valor, setValor] = useState<number | null>(null);
  const [vp, setVp] = useState(0);
  const fim = preco ?? auto;
  const menor = solto ? MENOR[item.p.unidade] : undefined;
  const [emMenor, setEmMenor] = useState(false);
  const [porValor, setPorValor] = useState(false);
  /** O valor manda: a quantidade é calculada e refeita se o preço mudar. */
  const comValor = (v: number | null, p = preco) => { setValor(v); setQ(v ? quantidadePorValor(item.p, v, p) || null : null); };
  const usar = (v: number) => { setQ(v); setValor(null); setVp((x) => x + 1); };
  return (
    <JanelaForm titulo={item.p.nome} aoFechar={aoFechar} botao={item.chave ? 'Atualizar' : 'Adicionar'} aoGravar={() => { if (!quantidade || quantidade <= 0) return avisarErro(porValor && valor ? 'Este valor é pequeno demais para este produto.' : porValor ? 'Informe o valor.' : 'Informe a quantidade.'); if (!solto && quantidade % 1000) return avisarErro('Informe uma quantidade inteira.'); aoSalvar(e, quantidade, preco === auto ? null : preco); }}>
      <div className="form">
        {!!item.p.embalagens?.length && <div className="jeitos">{[null, ...item.p.embalagens].map((x) => <button type="button" key={x?.id ?? 0} aria-pressed={x?.id === e?.id} onClick={() => { setE(x); setPreco(null); setValor(null); setQ(x || !item.p.fracionado ? 1000 : null); setPorValor(false); setVp((n) => n + 1); }}><b>{x?.nome ?? (item.p.fracionado ? `Solto, por ${item.p.unidade}` : item.p.unidade)}</b><span className="num">{reais(precoVenda(item.p, x, 0).preco)}</span></button>)}</div>}
        {solto && <div style={{ gridColumn: '1 / -1' }}><Segmento valor={porValor ? 'v' : 'q'} aoMudar={(v) => { setPorValor(v === 'v'); setValor(null); if (v === 'v') setQ(null); setVp((n) => n + 1); }} opcoes={[['q', menor ? 'Por peso ou medida' : 'Por quantidade'], ['v', 'Por valor (R$)']]} /></div>}
        {porValor ? <>
          <Campo rotulo="Quanto o cliente quer gastar (R$)" classe="c6" dica="Digite o valor e o sistema calcula a quantidade."><Numero key={`v${vp}`} valor={valor} aoMudar={(v) => comValor(v)} className="grande" autoFocus /></Campo>
          <div className="c6" aria-live="polite"><span className="fraco">Dá para levar</span><div className="num" style={{ fontSize: 30, fontWeight: 750 }}>{quantidade ? `${qtd(quantidade)} ${un}` : '—'}</div>{menor && !!quantidade && <span className="fraco num">{quantidade.toLocaleString('pt-BR')} {menor}</span>}</div>
          <div className="linha" style={{ gridColumn: '1 / -1' }}>{[5, 10, 15, 20, 50].map((v) => <button type="button" key={v} className="bt p" onClick={() => { comValor(v * 100); setVp((n) => n + 1); }}>R$ {v}</button>)}</div>
        </> : <>        <Campo rotulo={`Quantidade (${emMenor ? menor : un})`} classe="c6" dica={menor && !!quantidade && (emMenor ? `${qtd(quantidade)} ${un}` : `${quantidade} ${menor}`)}><Numero key={`q${vp}${emMenor}`} casas={emMenor ? 0 : 3} ler={solto ? (t) => (emMenor && /^[\d.,\s]*$/.test(t) ? lerNumero(t, 0) : lerMedida(t, item.p.unidade)) : undefined} valor={quantidade} aoMudar={(v) => { setQ(v); setValor(null); }} className="grande" autoFocus /></Campo>
        {!solto && <Campo rotulo="Preço unitário" classe="c6" dica={`Preço automático: ${reais(auto)}`}><Numero valor={fim} aoMudar={(v) => setPreco(v)} className="grande" /></Campo>}
        {menor && <div className="linha" style={{ gridColumn: '1 / -1' }}><Segmento valor={emMenor ? 'm' : 'M'} aoMudar={(v) => setEmMenor(v === 'm')} opcoes={[['M', `Digitar em ${un.toLowerCase()}`], ['m', `em ${menor}`]]} />{PORCOES.map((v) => <button type="button" key={v} className="bt p" onClick={() => usar(v)}>{v} {menor}</button>)}</div>}
        </>}
        {solto && !!item.chave && <Campo rotulo={`Preço por ${item.p.unidade}`} classe="c6" dica={`Preço automático: ${reais(auto)}`}><Numero valor={fim} aoMudar={(v) => { setPreco(v); if (porValor) comValor(valor, v); }} /></Campo>}
        <div className="linha entre"><span className="fraco">{qtd(quantidade ?? 0)} {un} × {reais(fim)}{e && <><br />Sai do estoque: {qtd(paraEstoque(e, quantidade ?? 0))} {item.p.unidade}</>}</span><b className="num" style={{ fontSize: 24 }}>{reais(totalItem(fim, quantidade ?? 0))}</b></div>
        {!!quantidade && folgaDesconto(item.p, { bruto: totalItem(fim, quantidade), cheio: totalItem(Math.max(auto, fim), quantidade), estoque: paraEstoque(e, quantidade) }) < 0 && <Faixa tipo="ruim"><b>Desconto acima do permitido.</b> Este produto {textoTrava(item.p, reais)}. Só o administrador libera, com a senha.</Faixa>}
        {item.p.indicacao && <p className="fraco mini pre">{item.p.indicacao}</p>}
      </div>
    </JanelaForm>
  );
}

/** O que o cliente deve, sem sair da venda. A conta vencida vem primeiro; tocar nela mostra os produtos. */
function ContasVencidas({ cliente, trocar, aoFechar, aoReceber }: { cliente: Cli; trocar?: () => void; aoFechar: () => void; aoReceber: (x: Partial<Cli>) => void }) {
  const pode = usePode();
  const q = useDados<any>(`/clientes/${cliente.id}`, { manter: false });
  const [abre, setAbre] = useState<number | null>(null);
  const [receber, setReceber] = useState(false);
  const s = q.data?.situacao;
  useEffect(() => { if (s) aoReceber({ vencido: s.vencido, devendo: s.devendo }); }, [s?.vencido, s?.devendo]);
  if (receber && s) return <Receber c={q.data} aoFechar={() => { setReceber(false); void q.refetch(); }} />;
  const venc = s?.titulos.filter((t: any) => t.atraso > 0) ?? [], resto = s?.titulos.filter((t: any) => t.atraso <= 0) ?? [];
  const soma = (l: any[], k: string) => l.reduce((a, t) => a + t[k], 0);
  return <Janela tam="g" titulo={`Contas vencidas de ${cliente.nome}`} aoFechar={aoFechar} rodape={<>{trocar && <button className="bt" onClick={trocar}><UserRound size={16} />Escolher outro cliente</button>}{pode('clientes.receber') && s?.devendo > 0 && <button className="bt pri" onClick={() => setReceber(true)}>Receber conta</button>}</>}>
    <Estado q={q}>{s && <div className="pilha">
      {venc.length ? <Tabela><table><thead><tr><th>Venceu em</th><th>Nota</th><th className="dir">Valor</th><th className="dir">Juros e multa</th><th className="dir">Total hoje</th></tr></thead><tbody>{venc.map((t: any) => <Conta key={t.id} t={t} aberta={abre === t.id} aoAbrir={() => setAbre(abre === t.id ? null : t.id)} />)}</tbody><tfoot><tr><td colSpan={2}>Total vencido</td><td className="dir num">{reais(soma(venc, 'saldo'))}</td><td className="dir num">{reais(soma(venc, 'juros'))}</td><td className="dir num">{reais(soma(venc, 'saldo') + soma(venc, 'juros'))}</td></tr></tfoot></table></Tabela> : <Faixa tipo="bom">Nenhuma conta vencida.</Faixa>}
      {resto.length > 0 && <p className="fraco">Ainda vai vencer: <b className="num">{reais(soma(resto, 'saldo'))}</b> em {resto.length} {resto.length === 1 ? 'conta' : 'contas'}. A próxima vence em {dataBr(resto[0].vencimento)}.</p>}
    </div>}</Estado>
  </Janela>;
}
function Conta({ t, aberta, aoAbrir }: { t: any; aberta: boolean; aoAbrir: () => void }) {
  const v = useDados<any>(aberta && t.venda_id ? `/vendas/${t.venda_id}` : null, { manter: false });
  return <><tr className={t.venda_id ? 'toca' : ''} onClick={() => t.venda_id && aoAbrir()}><td className="num"><b className="ruim">{dataBr(t.vencimento)}</b><div className="mini fraco">há {t.atraso} {t.atraso === 1 ? 'dia' : 'dias'}</div></td><td>{t.venda_id ? <button className="bt leve p" style={{ marginLeft: -10 }} aria-expanded={aberta} onClick={(e) => { e.stopPropagation(); aoAbrir(); }}>{t.descricao}{t.parcela && `, parcela ${t.parcela}`}</button> : t.descricao}</td><td className="dir num">{reais(t.saldo)}</td><td className="dir num">{t.juros ? reais(t.juros) : ''}</td><td className="dir num forte">{reais(t.saldo + t.juros)}</td></tr>
    {aberta && <tr><td colSpan={5}><Estado q={v}>{v.data && <ul className="itens-venda">{v.data.itens.map((i: any) => { const x = comoVendido(i); return <li key={i.id}><b className="num">{qtd(x.quantidade)} {x.unidade}</b><span>{x.nome}</span>{!v.data.so_entrega && <span className="num">{reais(i.total)}</span>}</li>; })}</ul>}</Estado></td></tr>}</>;
}

function EscolherCliente({ atual, aoFechar, aoEscolher }: { atual: Cli | null; aoFechar: () => void; aoEscolher: (c: Cli | null) => void }) {
  const pode = usePode();
  const [cadastrar, setCadastrar] = useState(false);
  if (cadastrar) return <FormCliente aoFechar={() => setCadastrar(false)} aoSalvar={async (id, nome) => { const r = await pegar(`/clientes?q=${encodeURIComponent(nome)}&tam=50`); aoEscolher(r.itens.find((x: Cli) => x.id === id) ?? null); }} />;
  return (
    <Janela titulo="Cliente da venda" aoFechar={aoFechar} rodape={<>{atual && <button className="bt" onClick={() => aoEscolher(null)}>Vender para consumidor</button>}{pode('clientes.editar') && <button className="bt pri" onClick={() => setCadastrar(true)}><Plus size={16} />Novo cliente</button>}</>}>
      <div style={{ minHeight: 300 }}><Escolher<Cli> url="/clientes" placeholder="Nome, telefone, CPF ou fazenda" autoFocus aoEscolher={aoEscolher} detalhe={(x) => (x.vencido ? <span className="ruim">deve {reais(x.vencido)} vencido</span> : x.propriedade ?? formataDoc(x.doc))} /></div>
    </Janela>
  );
}

function Desconto({ subtotal, itens, atual, aoFechar, aoSalvar }: { subtotal: number; itens: { nome: string; bruto: number; folga: number; trava: string }[]; atual: number; aoFechar: () => void; aoSalvar: (d: number) => void }) {
  const { eu } = useSessao();
  const [tipo, setTipo] = useState<'pct' | 'valor' | 'final'>('pct');
  const [v, setV] = useState<number | null>(null);
  // A porcentagem vale só para o que aceita desconto.
  const base = itens.reduce((s, i) => s + (i.folga > 0 ? i.bruto : 0), 0), cabe = itens.reduce((s, i) => s + Math.max(0, i.folga), 0);
  const presos = itens.filter((i) => i.trava);
  const d = v === null ? atual : tipo === 'pct' ? aplicaPct(base, v) : tipo === 'valor' ? v : subtotal - v;
  const p = subtotal ? Math.round((d * 10_000) / subtotal) : 0;
  const geral = eu.config.vendas.desconto_maximo, limite = Math.min(eu.desconto_max, geral);
  const acima = d > cabe || p > limite;
  return (
    <JanelaForm titulo="Desconto na venda" aoFechar={aoFechar} botao="Aplicar" extra={atual > 0 && <button type="button" className="bt perigo" onClick={() => aoSalvar(0)}>Tirar desconto</button>} aoGravar={() => (d < 0 || d >= subtotal ? avisarErro('Desconto inválido.') : aoSalvar(d))}>
      <div className="pilha">
        <Segmento valor={tipo} aoMudar={(x) => { setTipo(x); setV(null); }} opcoes={[['pct', 'Em %'], ['valor', 'Em R$'], ['final', 'Fechar por']]} />
        <Numero key={tipo} valor={v} aoMudar={setV} className="grande" autoFocus aria-label="Desconto" />
        <div className="linha entre"><span>De {reais(subtotal)} por</span><b className="num" style={{ fontSize: 24 }}>{reais(subtotal - d)}</b></div>
        {acima && <Faixa tipo="ruim"><b>Desconto acima do permitido.</b> {d > cabe ? `Nesta venda cabem até ${reais(cabe)}.` : geral <= eu.desconto_max ? `A loja trava em ${pct(geral)}.` : `São ${pct(p)}, e o seu limite é de ${pct(limite)}.`} Só o administrador libera, com a senha.</Faixa>}
        {presos.length > 0 && <div className="mini fraco">{presos.map((i) => <div key={i.nome}>{i.nome}: {i.trava}</div>)}</div>}
      </div>
    </JanelaForm>
  );
}

const podeTrocar = (pode: ReturnType<typeof usePode>) => pode('vendas.ver_todas') || pode('vendas.aceitar');
/** Antes de ir para o caixa: de quem é a venda. Comissão e meta contam para essa pessoa. */
function ConfirmarVendedor({ atual, padrao, indo, botao, identificar, aoMudar, aoFechar, aoConfirmar }: { atual: number | null; padrao: string; indo: boolean; botao: string; identificar: () => void; aoMudar: (id: number | null) => void; aoFechar: () => void; aoConfirmar: () => void }) {
  const troca = podeTrocar(usePode());
  const vs = useDados<{ id: number; nome: string }[]>(troca ? '/vendedores?vende=1' : null).data ?? [];
  const nome = vs.find((v) => v.id === atual)?.nome ?? padrao;
  return <JanelaForm titulo="Quem é o vendedor?" aoFechar={aoFechar} gravando={indo} botao={botao} aoGravar={aoConfirmar}>
    <div className="pilha">
      <div className="linha fixa" style={{ gap: 14 }}><UserRound size={34} color="var(--verde)" /><div><div style={{ fontSize: 24, fontWeight: 750, lineHeight: 1.2 }}>{nome}</div><span className="fraco">A venda, a meta e a comissão contam para esta pessoa.</span></div></div>
      {troca ? <div className="jeitos">{vs.map((v) => <button type="button" key={v.id} aria-pressed={v.nome === nome} onClick={() => aoMudar(v.nome === padrao ? null : v.id)}><b>{v.nome}</b></button>)}</div>
        : <div><button type="button" className="bt" onClick={identificar}>Foi outra pessoa</button><p className="fraco mini" style={{ marginTop: 6 }}>Ela digita o próprio código e a senha.</p></div>}
    </div>
  </JanelaForm>;
}
function Mais({ c, trava, aoFechar, aoSalvar }: { c: Carrinho; trava: boolean; aoFechar: () => void; aoSalvar: (x: Partial<Carrinho>) => void }) {
  const vs = useDados<{ id: number; nome: string }[]>(podeTrocar(usePode()) ? '/vendedores' : null);
  const { eu } = useSessao();
  const pode = usePode();
  const deOutro = c.pedido?.vendedor_id ?? (c.orcamento_id ? 0 : eu.id);
  const [d, setD] = useState({ frete: c.frete, obs: c.obs, retirado_por: c.retirado_por, vendedor_id: c.vendedor_id, doc_nota: c.doc_nota, entrega: c.entrega });
  return (
    <JanelaForm titulo={trava ? 'Outros dados' : 'Entrega e outros dados'} aoFechar={aoFechar} botao="Pronto" aoGravar={() => (d.entrega && d.entrega.endereco.trim().length < 3 ? avisarErro('Informe o endereço da entrega.') : aoSalvar(d))}>
      <div className="form">
        {!trava && <><Marcar valor={d.entrega} aoMudar={(v) => setD({ ...d, entrega: v ? { data: hojeIso(), endereco: c.cliente?.propriedade ?? '' } : null })}>Entregar esta venda</Marcar>
        {d.entrega && <><Campo rotulo="Endereço ou referência" classe="c8"><Texto valor={d.entrega.endereco} aoMudar={(endereco) => setD({ ...d, entrega: { ...d.entrega!, endereco } })} /></Campo><Campo rotulo="Data" classe="c4"><Texto type="date" valor={d.entrega.data} aoMudar={(data) => setD({ ...d, entrega: { ...d.entrega!, data } })} /></Campo></>}
        <Campo rotulo="Frete cobrado" classe="c4"><Numero valor={d.frete} aoMudar={(v) => setD({ ...d, frete: v ?? 0 })} /></Campo></>}
        {podeTrocar(pode) ? <Campo rotulo="Venda de quem" classe="c8" dica={c.pedido ? 'A comissão e a meta contam para quem estiver aqui.' : undefined}><Lista vazio={c.pedido?.vendedor ?? (c.orcamento_id ? 'Quem fez o orçamento' : eu.nome)} valor={d.vendedor_id} aoMudar={(v) => setD({ ...d, vendedor_id: v ? Number(v) : null })} opcoes={(vs.data ?? []).filter((v) => v.id !== deOutro).map((v) => [v.id, v.nome])} /></Campo> : <p className="c8 fraco mini" style={{ alignSelf: 'end' }}>Para vender com o seu nome neste computador, use o botão com o nome de quem vende, no alto da tela.</p>}
        <Campo rotulo="Quem retirou" classe="c6" dica={c.cliente?.autorizados ? `Autorizados: ${c.cliente.autorizados}` : 'Útil quando um funcionário da fazenda busca'}><Texto valor={d.retirado_por} aoMudar={(retirado_por) => setD({ ...d, retirado_por })} /></Campo>
        <Campo rotulo="CPF/CNPJ na nota" classe="c6" dica="Vazio usa o do cliente"><Texto valor={d.doc_nota} aoMudar={(doc_nota) => setD({ ...d, doc_nota })} /></Campo>
        <Campo rotulo="Observação"><Texto valor={d.obs} aoMudar={(obs) => setD({ ...d, obs })} /></Campo>
      </div>
    </JanelaForm>
  );
}

export function AbrirCaixa({ aoFechar, aoAbrir }: { aoFechar: () => void; aoAbrir: () => void }) {
  const espera = useDados<any>('/caixa').data?.espera;
  const [v, setV] = useState<number | null>(null);
  const [troco, setTroco] = useState<number | null>(null);
  const [quer, setQuer] = useState<'' | 'sim' | 'nao'>('');
  const [indo, setIndo] = useState(false);
  const poe = quer === 'sim' ? troco ?? 0 : 0;
  const abrir = async () => {
    if (!quer) return avisarErro('Responda se quer colocar troco no caixa.');
    if (quer === 'sim' && !poe) return avisarErro('Informe quanto vai colocar de troco.');
    setIndo(true);
    try { await api('POST', '/caixa/abrir', { valor: v ?? 0, troco: poe }); avisar(poe ? `Caixa aberto, com ${reais(poe)} de troco lançado como suprimento.` : 'Caixa aberto. Boas vendas!'); aoAbrir(); } catch (e) { avisarErro(e); } finally { setIndo(false); }
  };
  return <JanelaForm titulo="Abrir o caixa" botao="Abrir caixa" gravando={indo} aoFechar={aoFechar} aoGravar={() => void abrir()}><div className="pilha">
    <div className="pilha" style={{ gap: 8 }} role="group" aria-label="Suprimento de troco"><b>Quer fazer um suprimento do caixa com troco?</b><div><Segmento valor={quer} aoMudar={setQuer} opcoes={[['sim', 'Sim, colocar troco'], ['nao', 'Não']]} /></div></div>
    {quer === 'sim' && <Campo rotulo="Quanto vai colocar de troco" dica="Fica registrado como suprimento, com o motivo “Troco”."><Numero valor={troco} aoMudar={setTroco} className="grande" autoFocus /></Campo>}
    <Campo rotulo="Dinheiro que já estava na gaveta" dica={quer === 'sim' ? 'Sem contar o troco de agora. Se não tinha nada, deixe em branco.' : 'Se não tinha nada, deixe em branco.'}><Numero valor={v} aoMudar={setV} /></Campo>
    <p>O caixa começa com <b className="num">{reais((v ?? 0) + poe)}</b> em dinheiro.</p>{espera && <Faixa tipo="alerta">{espera.n === 1 ? '1 venda feita' : `${espera.n} vendas feitas`} sem caixa aberto {espera.n === 1 ? 'entra' : 'entram'} neste caixa: {espera.formas.map((f: any) => `${nomeForma(f.forma)} ${reais(f.valor)}`).join(', ')}.{espera.dinheiro > 0 && ` Não some os ${reais(espera.dinheiro)} em dinheiro nesses valores.`}</Faixa>}</div></JanelaForm>;
}

function FormReceita({ itens, valores, cliente, aoFechar, aoSalvar }: { itens: Item[]; valores: Record<string, any>; cliente: Cli | null; aoFechar: () => void; aoSalvar: (r: Record<string, any>) => void }) {
  const [v, setV] = useState<Record<string, any>>(() => Object.fromEntries(itens.map((i) => [i.chave, valores[i.chave] ?? { tipo: i.p.exige_receita, numero: '', emissao: hojeIso(), profissional: '', registro: '', uf: '', comprador: cliente?.nome ?? '', propriedade: cliente?.propriedade ?? '', alvo: '', area: '', art: '', retida: false }])));
  return (
    <JanelaForm titulo="Receita dos produtos controlados" tam="g" aoFechar={aoFechar} botao="Confirmar receita" aoGravar={() => aoSalvar(v)}>
      <div className="pilha">
        {!cliente && itens.some((i) => i.p.exige_receita !== 'veterinaria') && <Faixa tipo="alerta">Para defensivos e controle especial é preciso identificar o cliente (F3).</Faixa>}
        {itens.map((i, n) => {
          const r = v[i.chave];
          const m = (x: object) => setV({ ...v, [i.chave]: { ...r, ...x } });
          const agro = i.p.exige_receita === 'agronomica';
          const igual = itens.slice(0, n).find((x) => x.p.exige_receita === i.p.exige_receita);
          return (
            <section key={i.chave} className="cartao dentro pilha">
              <div className="linha entre"><div><h3>{i.p.nome}</h3><span className="fraco mini">{RECEITAS[i.p.exige_receita]}</span></div>{igual && <button type="button" className="bt p" onClick={() => setV({ ...v, [i.chave]: v[igual.chave] })}>Usar a mesma receita de cima</button>}</div>
              <div className="form">
                <Campo rotulo="Número" classe="c4"><Texto valor={r.numero} aoMudar={(numero) => m({ numero })} required /></Campo>
                <Campo rotulo="Data de emissão" classe="c4"><Texto type="date" max={hojeIso()} valor={r.emissao} aoMudar={(emissao) => m({ emissao })} required /></Campo>
                <Campo rotulo={agro ? 'ART' : 'UF do conselho'} classe="c4">{agro ? <Texto valor={r.art} aoMudar={(art) => m({ art })} /> : <Lista vazio="UF" valor={r.uf} aoMudar={(uf) => m({ uf })} opcoes={UFS.map((u) => [u, u])} />}</Campo>
                <Campo rotulo={agro ? 'Agrônomo(a) ou técnico(a)' : 'Médico(a) veterinário(a)'} classe="c8"><Texto valor={r.profissional} aoMudar={(profissional) => m({ profissional })} required /></Campo>
                <Campo rotulo={agro ? 'CREA / CFTA' : 'CRMV'} classe="c4"><Texto valor={r.registro} aoMudar={(registro) => m({ registro })} required /></Campo>
                <Campo rotulo="Propriedade" classe="c6"><Texto valor={r.propriedade} aoMudar={(propriedade) => m({ propriedade })} required={agro} /></Campo>
                <Campo rotulo={agro ? 'Cultura e alvo' : 'Animal ou espécie'} classe="c4"><Texto valor={r.alvo} aoMudar={(alvo) => m({ alvo })} required={agro} placeholder={agro ? 'Soja, buva' : ''} /></Campo>
                {agro && <Campo rotulo="Área (ha)" classe="c2"><Texto valor={r.area} aoMudar={(area) => m({ area })} /></Campo>}
                {i.p.exige_receita !== 'veterinaria' && <Marcar valor={r.retida} aoMudar={(retida) => m({ retida })} dica={agro ? 'Guarde a via da loja para a fiscalização.' : 'Obrigatório: a notificação fica com a loja.'}>A via da loja ficou retida</Marcar>}
              </div>
            </section>
          );
        })}
      </div>
    </JanelaForm>
  );
}

const OPCOES: { forma: Forma; icone: ReactNode; tecla: string }[] = [
  { forma: 'dinheiro', icone: <Banknote size={20} />, tecla: '1' }, { forma: 'pix', icone: <QrCode size={20} />, tecla: '2' }, { forma: 'debito', icone: <CreditCard size={20} />, tecla: '3' },
  { forma: 'credito', icone: <CreditCard size={20} />, tecla: '4' }, { forma: 'boleto', icone: <ScanBarcode size={20} />, tecla: '5' }, { forma: 'carteira', icone: <Wallet size={20} />, tecla: '6' }, { forma: 'vale', icone: <Tag size={20} />, tecla: '7' },
];
type Pg = { forma: Forma; valor: number; pix_id?: number; parcelas?: number; vencimentos?: { data: string; valor: number }[] };

/** `envia`: quem vende só combina a forma de pagamento; quem recebe é o caixa, que abre com ela já preenchida (`inicial`). */
function Pagar({ envia, inicial, total, cliente, pedido, chave, aoFechar, aoConcluir, pedirCliente }: { envia: boolean; inicial?: Pg[]; total: number; cliente: Cli | null; pedido: () => object; chave: string; aoFechar: () => void; aoConcluir: (r: { id: number; troco: number; nota: any; aviso: string | null; prazo: boolean; aguardando?: boolean }) => void; pedirCliente: () => void }) {
  const { eu } = useSessao();
  const pode = usePode();
  // O último pagamento combinado fica aberto na tela, para informar o troco ou trocar.
  const ultimo = inicial?.at(-1);
  const primeiros = inicial?.slice(0, -1) ?? [];
  const vale = primeiros.reduce((s, p) => s + p.valor, 0) < total;
  const [pags, setPags] = useState<Pg[]>(vale ? primeiros : []);
  const [forma, setForma] = useState<Forma>(ultimo?.forma ?? 'dinheiro');
  const pago = pags.reduce((s, p) => s + p.valor, 0);
  const falta = total - pago;
  const [valor, setValor] = useState<number | null>(null);
  const [parcelas, setParcelas] = useState(ultimo?.vencimentos?.length || ultimo?.parcelas || 1);
  const [venc, setVenc] = useState(ultimo?.vencimentos?.[0]?.data ?? somaDias(hojeIso(), cliente?.prazo_dias ?? 30));
  const [emitir, setEmitir] = useState<'' | 'auto' | '65' | '55'>(pode('fiscal.emitir') && eu.config.fiscal.emitir_nfce_auto ? 'auto' : '');
  const [indo, setIndo] = useState(false);
  const v = envia ? Math.min(valor ?? falta, falta) : valor ?? falta;
  const troco = !envia && forma === 'dinheiro' ? Math.max(0, v - falta) : 0;
  const datas = useMemo(() => { const p = ratear(Math.min(v, falta), Array(parcelas).fill(1)); return p.map((x, i) => ({ data: somaMeses(venc, i), valor: x })); }, [v, falta, parcelas, venc]);
  const auto = eu.config.pix_automatico && !envia;
  /** Pix que o banco já confirmou, para este valor. */
  const [caiu, setCaiu] = useState<{ id: number; valor: number } | null>(null);
  const pixId = auto && forma === 'pix' && caiu?.valor === v ? caiu.id : undefined;
  const pix = useDados<{ codigo: string; imagem: string }>(!auto && !envia && forma === 'pix' && falta > 0 && v > 0 ? `/pix?valor=${v}&txid=V${chave.replace(/-/g, '').slice(0, 20)}` : null, { manter: false });
  const precisaCliente = (ehPrazo(forma) || forma === 'vale') && !cliente;
  /** Toda venda a prazo gera boleto, e o banco exige o documento de quem paga. */
  const semDoc = ehPrazo(forma) && !!cliente && !cliente.doc;
  const linha = (pix_id = pixId): Pg => ({ forma, valor: v, ...(ehPrazo(forma) ? { vencimentos: datas } : forma === 'credito' ? { parcelas } : forma === 'pix' && pix_id ? { pix_id } : {}) });

  const mandar = async (lista: Pg[]) => {
    setIndo(true);
    try { aoConcluir({ ...(await api('POST', '/vendas', { ...pedido(), pagamentos: lista })), troco: 0, prazo: false }); } catch (e) { avisarErro(e); } finally { setIndo(false); }
  };
  async function concluir(pix_id?: number) {
    if (precisaCliente) return pedirCliente();
    if (semDoc && falta > 0) return avisarErro('Cadastre o CPF ou CNPJ do cliente para gerar o boleto.');
    if (v <= 0 && falta > 0) return avisarErro('Informe o valor.');
    const lista = falta > 0 ? [...pags, linha(pix_id)] : pags;
    const soma = lista.reduce((s, p) => s + p.valor, 0);
    if (soma < total) { setPags(lista); setValor(null); setCaiu(null); setParcelas(1); setForma(forma === 'pix' ? 'dinheiro' : 'pix'); return; } // pagamento em mais de uma forma
    if (envia) return mandar(lista);
    setIndo(true);
    try {
      const r = await api('POST', '/vendas', { ...pedido(), pagamentos: lista, emitir: emitir || null });
      aoConcluir({ ...r, troco: soma - total, prazo: lista.some((p) => ehPrazo(p.forma)) });
    } catch (e) { avisarErro(e); } finally { setIndo(false); }
  }
  /** Enter não pula a espera: só o botão próprio conclui sem o banco confirmar. */
  const esperaPix = auto && forma === 'pix' && falta > 0 && !pixId;
  const trocar = (f: Forma) => { setCaiu(null); setForma(f); setValor(null); setParcelas(1); };
  return (
    <JanelaForm titulo={<>{envia ? 'Como vai pagar' : 'Receber'} <span className="num">{reais(total)}</span></>} extra={envia ? <button type="button" className="bt" disabled={indo} onClick={() => void mandar([])}>O caixa combina</button> : esperaPix && <button type="button" className="bt leve" disabled={indo} onClick={() => void concluir()}>Concluir sem a confirmação</button>} tam="g" aoFechar={aoFechar} gravando={indo} espera={esperaPix && !indo ? 'Esperando o Pix…' : undefined} aoGravar={() => void concluir()} botao={precisaCliente ? 'Escolher cliente' : falta - v > 0 ? `Lançar ${reais(v)} e continuar` : envia ? 'Enviar para o caixa' : inicial ? 'Receber e aceitar' : 'Concluir venda'}>
      <div className="grade dois" onKeyDown={(e) => { const o = OPCOES.find((x) => e.altKey && x.tecla === e.key); if (o) { e.preventDefault(); trocar(o.forma); } }}>
        <div className="pilha">
          {pags.map((p, i) => <div key={i} className="linha entre fixa cartao" style={{ padding: '6px 6px 6px 14px' }}><span className="cresce">{nomeForma(p.forma)}</span><b className="num">{reais(p.valor)}</b><button type="button" className="bt leve p" aria-label="Tirar" onClick={() => setPags(pags.filter((_, k) => k !== i))}><Trash2 size={15} /></button></div>)}
          <div className="formas">{OPCOES.filter((o) => o.forma !== 'vale' || (cliente?.credito ?? 0) > 0).map((o) => <button type="button" key={o.forma} className={forma === o.forma ? 'on' : ''} aria-pressed={forma === o.forma} title={`Alt+${o.tecla}`} onClick={() => trocar(o.forma)}>{o.icone}{o.forma === 'vale' ? `Crédito (${numero2(cliente!.credito)})` : nomeForma(o.forma).replace('Cartão de ', '').replace(/^./, (x) => x.toUpperCase())}</button>)}</div>
          <Campo rotulo={forma === 'dinheiro' && !envia ? 'Quanto o cliente deu' : 'Valor'}><Numero key={`${forma}${pags.length}`} valor={v} aoMudar={(x) => setValor(x ?? 0)} className="grande" autoFocus /></Campo>
          {forma === 'dinheiro' && !envia && <div className="linha">{[...new Set([falta, ...[1000, 2000, 5000, 10_000, 20_000].map((n) => Math.ceil(falta / n) * n)])].filter((n) => n >= falta && n > 0).slice(0, 5).map((n) => <button type="button" key={n} className="bt p num" onClick={() => setValor(n)}>{n === falta ? 'Exato' : reais(n)}</button>)}</div>}
        </div>
        <div className="pilha">
          {falta - v > 0 && <Faixa>Depois deste, ainda faltam <b className="num">{reais(falta - v)}</b>. Você poderá escolher outra forma.</Faixa>}
          {envia && <Faixa>O cliente paga no caixa. A venda só entra no sistema quando o caixa aceitar.</Faixa>}
          {forma === 'dinheiro' && !envia && <div className="cartao dado"><span className="fraco">Troco</span><b className="num" style={{ fontSize: 36 }}>{reais(troco)}</b></div>}
          {forma === 'pix' && auto && falta > 0 && !precisaCliente && <PixAutomatico key={pags.length} valor={v} chave={`${chave}-${pags.length}`} gerarSozinho={valor === null} aoPago={(id) => { setCaiu({ id, valor: v }); void concluir(id); }} />}
          {forma === 'pix' && !envia && !auto && (pix.error ? <Faixa tipo="alerta">{pix.error.message}</Faixa> : pix.data && <div className="pilha p" style={{ justifyItems: 'center' }}><img src={pix.data.imagem} alt="QR Code do Pix" width={210} height={210} /><button type="button" className="bt p" onClick={() => { void navigator.clipboard?.writeText(pix.data!.codigo).then(() => avisar('Código Pix copiado.')); }}>Copiar código</button><span className="fraco mini" style={{ textAlign: 'center' }}>Confira o recebimento no aplicativo do banco antes de concluir.</span></div>)}
          {forma === 'credito' && <Campo rotulo="Parcelas no cartão"><Lista valor={parcelas} aoMudar={(x) => setParcelas(Number(x))} opcoes={Array.from({ length: 12 }, (_, i) => [i + 1, i ? `${i + 1}x de ${reais(v / (i + 1))}` : 'À vista'])} /></Campo>}
          {!envia && (forma === 'debito' || forma === 'credito') && <p className="fraco">Passe o cartão na maquininha e conclua depois de aprovado.</p>}
          {ehPrazo(forma) && cliente && <>
            {semDoc ? <Faixa tipo="alerta">Falta o CPF ou CNPJ de {cliente.nome}. Sem ele o banco não registra o boleto. <button type="button" className="bt p" onClick={pedirCliente}>Escolher ou cadastrar cliente</button> <Link to={`/clientes/${cliente.id}`}>Abrir a ficha</Link></Faixa> : <p className="fraco">{forma === 'boleto' ? 'O cliente paga pelo boleto.' : 'Fica na carteira da loja: o cliente pode pagar aqui ou pelo boleto.'} O boleto de cada parcela vai sozinho para o Asaas.</p>}
            {cliente.limite === undefined || cliente.devendo === undefined ? <p className="fraco">O sistema confere o limite do cliente ao concluir.</p> : <div className="lista-def num"><div><span>Limite</span><span>{reais(cliente.limite)}</span></div><div><span>Já deve</span><span className={cliente.vencido ? 'ruim' : ''}>{reais(cliente.devendo)}</span></div><div><span>Fica devendo</span><b className={cliente.devendo + v > cliente.limite ? 'ruim' : ''}>{reais(cliente.devendo + v)}</b></div></div>}
            <div className="form"><Campo rotulo="Parcelas" classe="c4"><Lista valor={parcelas} aoMudar={(x) => setParcelas(Number(x))} opcoes={Array.from({ length: 24 }, (_, i) => [i + 1, `${i + 1}x`])} /></Campo><Campo rotulo="Primeiro vencimento" classe="c8"><Texto type="date" min={hojeIso()} valor={venc} aoMudar={(x) => x && setVenc(x)} /></Campo></div>
            <div className="linha"><button type="button" className="bt p" onClick={() => setVenc(somaDias(hojeIso(), 30))}>30 dias</button><button type="button" className="bt p" onClick={() => setVenc(somaDias(hojeIso(), 60))}>60 dias</button><button type="button" className="bt p" onClick={() => setVenc(somaMeses(hojeIso(), 6))}>Safra (6 meses)</button></div>
            {parcelas > 1 && <p className="fraco mini num">{datas.map((d) => `${dataBr(d.data)}: ${reais(d.valor)}`).join('  ·  ')}</p>}
          </>}
          {precisaCliente && <Faixa tipo="alerta">Para {ehPrazo(forma) ? 'vender a prazo' : 'usar crédito'}, primeiro escolha o cliente.</Faixa>}
          {!envia && pode('fiscal.emitir') && <Campo rotulo="Nota fiscal" dica={eu.config.fiscal.provedor === 'simulado' ? 'Modo de teste: a nota não tem valor fiscal.' : eu.config.fiscal.ambiente === 'homologacao' ? 'Ambiente de homologação: sem valor fiscal.' : undefined}><Lista valor={emitir} aoMudar={(x) => setEmitir(x as '')} opcoes={[['auto', 'Emitir a nota (o sistema escolhe)'], ['65', 'NFC-e (cupom fiscal)'], ['55', 'NF-e (nota grande)'], ['', 'Não emitir agora']]} /></Campo>}
        </div>
      </div>
    </JanelaForm>
  );
}

function Concluida({ v, aoFechar, aoReceber }: { aoReceber?: () => void; v: { id: number; troco: number; total: number; nota: any; aviso: string | null; cliente: Cli | null; prazo: boolean; aguardando?: boolean; aceita?: boolean; fechado?: boolean }; aoFechar: () => void }) {
  const { eu } = useSessao();
  if (v.aguardando) return (
    <Janela titulo={`Venda ${v.id} enviada para o caixa`} aoFechar={aoFechar} rodape={<>{aoReceber && <button className="bt g" onClick={aoReceber}>Receber agora</button>}<button className="bt pri g larga" autoFocus onClick={aoFechar}>Próximo cliente</button></>}>
      <div className="pilha" style={{ textAlign: 'center' }}><div className="num" style={{ fontSize: 40, fontWeight: 750 }}>{reais(v.total)}</div>{v.fechado && <Faixa tipo="alerta">O caixa está fechado. A venda está na fila e só pode ser recebida depois que ele abrir.</Faixa>}<p>Peça para o cliente passar no caixa e informar o número <b className="num">{v.id}</b>{v.cliente && <> ou o nome <b>{v.cliente.nome}</b></>}.</p><p className="fraco">Ela entra no sistema quando o caixa aceitar. Se precisar de correção, você recebe um aviso na tela.</p></div>
    </Janela>
  );
  return (
    <Janela titulo={`Venda ${v.id} concluída`} aoFechar={aoFechar} rodape={<button className="bt pri g larga" autoFocus onClick={aoFechar}>Próximo cliente</button>}>
      <div className="pilha" style={{ justifyItems: 'center', textAlign: 'center' }}>
        {v.troco > 0 ? <div><span className="fraco">Troco</span><div className="num" style={{ fontSize: 52, fontWeight: 750, lineHeight: 1.1 }}>{reais(v.troco)}</div></div> : <div className="num" style={{ fontSize: 40, fontWeight: 750 }}>{reais(v.total)}</div>}
        {v.aviso && <Faixa tipo="alerta">A venda foi registrada, mas a nota não saiu. {v.aviso}</Faixa>}
        {v.nota && v.nota.status !== 'autorizada' && <Faixa tipo="alerta">A venda foi registrada. Nota {v.nota.status === 'rejeitada' ? 'rejeitada' : 'pendente'}: {v.nota.mensagem}</Faixa>}
        {v.nota?.status === 'autorizada' && <Faixa tipo="bom">Nota emitida{eu.config.fiscal.provedor === 'simulado' ? ' em modo de teste, sem valor fiscal' : ''}.</Faixa>}
        {v.prazo && <BoletosDaVenda venda={v.id} />}
        <div className="linha" style={{ justifyContent: 'center' }}>
          <button className="bt" onClick={() => imprimir(`folha/${v.id}`)}><FileText size={17} />Imprimir venda</button>
          <button className="bt" onClick={() => imprimir(`venda/${v.id}`)}><Receipt size={17} />Emitir cupom</button>
          {v.cliente?.telefone && <a className="bt" target="_blank" rel="noreferrer" href={linkWhats(v.cliente.telefone, `Olá, ${v.cliente.nome.split(' ')[0]}! Sua compra na ${eu.config.empresa.nome} ficou em ${reais(v.total)}. Obrigado!`)}><MessageCircle size={17} />Agradecer no WhatsApp</a>}
        </div>
      </div>
    </Janela>
  );
}
