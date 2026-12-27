import { FileUp, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { formataDoc } from '../../../shared/documentos.ts';
import { dataBr, dataHoraBr, margemDe, pct, precoPorMargem, qtd, ratear, reais, reaisCusto, somaDias, somaMeses } from '../../../shared/numeros.ts';
import { UNIDADES, UNIDADES_FRACIONADAS } from '../../../shared/regras.ts';
import { avisarErro, Campo, Cartao, Escolher, Estado, Faixa, hojeIso, Janela, Lista, Marcar, Numero, Pagina, PedirMotivo, Selo, Texto, useDados, useGravar, Vazio } from '../componentes/base.tsx';
import { api } from '../lib/api.ts';

export function Compras() {
  const q = useDados<any[]>('/compras');
  const [ver, setVer] = useState<number | null>(null);
  const [cancelar, setCancelar] = useState(false);
  const d = useDados<any>(ver ? `/compras/${ver}` : null, { manter: false });
  const g = useGravar('Compra cancelada.', () => { setCancelar(false); setVer(null); });
  return (
    <Pagina titulo="Compras" sub="Chegou mercadoria? Importe o XML da nota: estoque, custo e contas a pagar saem prontos." acoes={<Link className="bt pri" to="/compras/nova"><FileUp size={17} />Dar entrada</Link>}>
      <Estado q={q}><section className="cartao rolagem">{q.data?.length ? <table><thead><tr><th>Nota</th><th>Fornecedor</th><th>Entrada</th><th className="dir">Itens</th><th>Situação</th><th className="dir">Total</th></tr></thead><tbody>{q.data.map((k) => <tr key={k.id} className="toca" onClick={() => setVer(k.id)}><td className="forte">{k.numero || `Compra ${k.id}`}</td><td>{k.fornecedor}</td><td className="num">{dataHoraBr(k.entrada_em)}</td><td className="dir num">{k.itens}</td><td><Selo s={k.status} /></td><td className="dir num forte">{reais(k.total)}</td></tr>)}</tbody></table> : <Vazio acao={<Link className="bt" to="/compras/nova">Dar entrada na primeira nota</Link>}>Nenhuma compra lançada.</Vazio>}</section></Estado>
      {ver && !cancelar && <Janela tam="g" titulo={`Compra ${d.data?.numero || ver}`} aoFechar={() => setVer(null)} rodape={d.data?.status === 'concluida' && <button className="bt perigo" onClick={() => setCancelar(true)}>Cancelar compra</button>}>{d.data && <div className="pilha"><p>{d.data.fornecedor}, emitida em {dataBr(d.data.emissao)}. {d.data.obs}</p><div className="rolagem"><table><thead><tr><th>Produto</th><th>Lote</th><th className="dir">Quantidade</th><th className="dir">Custo un.</th><th className="dir">Total</th></tr></thead><tbody>{d.data.itens.map((i: any) => <tr key={i.id}><td>{i.nome}</td><td>{i.lote}{i.validade && <div className="mini fraco num">{dataBr(i.validade)}</div>}</td><td className="dir num">{qtd(i.quantidade)} {i.unidade}</td><td className="dir num">{reaisCusto(i.custo4)}</td><td className="dir num">{reais(i.total)}</td></tr>)}</tbody></table></div>{d.data.parcelas.map((p: any) => <div key={p.id} className="linha entre"><span>Parcela {p.parcela}, vence {dataBr(p.vencimento)}</span><span className="num">{reais(p.valor)} <Selo s={p.status} /></span></div>)}</div>}</Janela>}
      {cancelar && <PedirMotivo titulo="Cancelar esta compra?" texto="A mercadoria sai do estoque e as contas a pagar são apagadas." botao="Cancelar compra" gravando={g.isPending} aoFechar={() => setCancelar(false)} aoConfirmar={(motivo) => g.mutate(['POST', `/compras/${ver}/cancelar`, { motivo }])} />}
    </Pagina>
  );
}

type It = { k: number; codigo: string | null; nomeNota: string; produto: any; novo: any; quantidade: number | null; fator: number; valor: number | null; acrescimo: number; desconto: number; lote: string | null; validade: string | null; preco: number | null; varios?: boolean };
let seq = 0;
const vazio = (): It => ({ k: ++seq, codigo: null, nomeNota: '', produto: null, novo: null, quantidade: 1000, fator: 1000, valor: null, acrescimo: 0, desconto: 0, lote: null, validade: null, preco: null });

export function NovaCompra() {
  const nav = useNavigate();
  const cats = useDados<any[]>('/categorias');
  const fis = useDados<any[]>('/perfis-fiscais');
  const [n, setN] = useState<any>(null);
  const [itens, setItens] = useState<It[]>([]);
  const [parc, setParc] = useState<{ vencimento: string; valor: number; documento?: string; paga?: boolean }[]>([]);
  const [indo, setIndo] = useState(false);
  const g = useGravar('Mercadoria lançada no estoque.', () => nav('/compras'));
  const mudar = (k: number, x: Partial<It>) => setItens((l) => l.map((i) => (i.k === k ? { ...i, ...x } : i)));

  const ler = async (f?: File) => {
    if (!f) return;
    setIndo(true);
    try {
      const xml = await f.text();
      const r = await api('POST', '/compras/ler-xml', { xml });
      setN({ ...r, xml });
      setParc(r.parcelas);
      setItens(r.itens.map((i: any) => ({
        k: ++seq, codigo: i.codigo, nomeNota: i.nome, produto: i.produto, quantidade: i.quantidade, fator: i.fator, valor: i.valor, acrescimo: i.acrescimo, desconto: i.desconto, lote: i.lote, validade: i.validade, preco: null, varios: i.varios_lotes,
        novo: i.produto ? null : { nome: i.nome.replace(/\s+/g, ' ').trim(), ean: i.ean, unidade: (UNIDADES as readonly string[]).includes(i.unidade) ? i.unidade : 'UN', ncm: /^\d{8}$/.test(i.ncm) ? i.ncm : null, cest: i.cest, origem: i.origem, categoria_id: null, perfil_fiscal_id: fis.data?.[0]?.id ?? null, controla_lote: !!i.lote, preco: 0 },
      })));
    } catch (e) { avisarErro(e); } finally { setIndo(false); }
  };
  if (!n) return (
    <Pagina titulo="Dar entrada em mercadoria">
      <div className="grade dois">
        <Cartao titulo="Com o XML da nota"><div className="pilha"><p>Peça ao fornecedor o arquivo XML (vem no e-mail junto com o DANFE). O sistema lê produtos, lotes, custos e boletos.</p>
          <label className="vazio" style={{ border: '2px dashed var(--linha2)', borderRadius: 12, cursor: 'pointer' }} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void ler(e.dataTransfer.files[0]); }}><FileUp size={30} /><b>{indo ? 'Lendo…' : 'Clique para escolher ou arraste o XML aqui'}</b><input type="file" accept=".xml,text/xml" hidden onChange={(e) => void ler(e.target.files?.[0])} /></label></div></Cartao>
        <Cartao titulo="Sem XML"><div className="pilha"><p>Para compras de produtor rural, ferragens da esquina ou qualquer entrada sem nota eletrônica.</p><button className="bt" onClick={() => { setN({ manual: true, fornecedor: { id: null, nome: '' }, numero: '', emissao: hojeIso(), avisos: [], frete: 0 }); setItens([vazio()]); }}>Lançar à mão</button></div></Cartao>
      </div>
    </Pagina>
  );

  const fretes = ratear(n.frete ?? 0, itens.map((i) => i.valor ?? 0));
  const custoItem = (i: It, k: number) => (i.valor ?? 0) + i.acrescimo - i.desconto + fretes[k]!;
  const total = itens.reduce((s, i, k) => s + custoItem(i, k), 0);
  const custo4 = (i: It, k: number) => { const q = Math.round(((i.quantidade ?? 0) * i.fator) / 1000); return q ? Math.round((custoItem(i, k) * 100_000) / q) : 0; };
  const somaParc = parc.reduce((s, p) => s + p.valor, 0);
  const gravar = () => {
    if (n.manual && !n.fornecedor.id && !n.fornecedor.nome) return avisarErro('Informe o fornecedor.');
    const ruim = itens.find((i) => (!i.produto && !i.novo?.nome) || !i.quantidade || i.valor === null);
    if (ruim) return avisarErro(`Complete o item “${ruim.nomeNota || ruim.novo?.nome || 'sem produto'}”.`);
    const semLote = itens.find((i) => (i.produto ? i.produto.controla_lote : i.novo.controla_lote) && !i.lote);
    if (semLote) return avisarErro(`Informe o lote de “${semLote.produto?.nome ?? semLote.novo.nome}”.`);
    g.mutate(['POST', '/compras', {
      fornecedor_id: n.fornecedor.id, fornecedor: n.fornecedor.id ? null : n.fornecedor, numero: n.numero, serie: n.serie, chave: n.chave || null, emissao: n.emissao || undefined, frete: n.frete || 0, xml: n.xml, parcelas: parc,
      itens: itens.map((i) => ({ produto_id: i.produto?.id ?? null, novo: i.produto ? null : { ...i.novo, preco: i.preco ?? 0, fracionado: UNIDADES_FRACIONADAS.includes(i.novo.unidade) }, codigo_fornecedor: i.codigo, quantidade: i.quantidade, fator: i.fator, valor: i.valor, acrescimo: i.acrescimo, desconto: i.desconto, lote: i.lote, validade: i.validade || null, preco_novo: i.produto ? i.preco : null })),
    }]);
  };
  return (
    <Pagina titulo={n.manual ? 'Compra sem XML' : `Nota ${n.numero} de ${n.fornecedor.nome}`} sub={!n.manual && `CNPJ ${formataDoc(n.fornecedor.doc)}, emitida em ${dataBr(n.emissao)}`} acoes={<button className="bt" onClick={() => { setN(null); setItens([]); setParc([]); }}>Escolher outra</button>}>
      {n.avisos.map((a: string) => <Faixa key={a} tipo="alerta">{a}</Faixa>)}
      {n.manual && <Cartao><div className="form"><Campo rotulo="Fornecedor" classe="c6"><Escolher url="/fornecedores" placeholder="Buscar ou digitar um novo abaixo" valor={n.fornecedor.id ? n.fornecedor.nome : null} aoEscolher={(x) => setN({ ...n, fornecedor: x ? { id: x.id, nome: x.nome } : { id: null, nome: '' } })} /></Campo>{!n.fornecedor.id && <Campo rotulo="Ou nome do novo fornecedor" classe="c6"><Texto valor={n.fornecedor.nome} aoMudar={(nome) => setN({ ...n, fornecedor: { id: null, nome } })} /></Campo>}<Campo rotulo="Número da nota ou recibo" classe="c4"><Texto valor={n.numero} aoMudar={(numero) => setN({ ...n, numero })} /></Campo><Campo rotulo="Data" classe="c4"><Texto type="date" valor={n.emissao} aoMudar={(emissao) => setN({ ...n, emissao })} /></Campo><Campo rotulo="Frete pago à parte" classe="c4" dica="Entra no custo dos produtos"><Numero valor={n.frete} aoMudar={(v) => setN({ ...n, frete: v ?? 0 })} /></Campo></div></Cartao>}
      {itens.map((i, k) => {
        const c = custo4(i, k);
        const un = i.produto?.unidade ?? i.novo?.unidade ?? 'UN';
        const atual = i.produto?.preco ?? 0;
        const margem = i.produto?.margem ?? cats.data?.find((x) => x.id === i.novo?.categoria_id)?.margem ?? null;
        const sug = margem && c ? precoPorMargem(c, margem) : null;
        const lote = i.produto ? i.produto.controla_lote : i.novo?.controla_lote;
        const preco = i.preco ?? atual;
        return (
          <section key={i.k} className="cartao dentro pilha">
            <div className="linha entre"><div className="cresce"><b>{i.nomeNota || `Item ${k + 1}`}</b> {i.produto ? <span className="selo bom">Já cadastrado</span> : i.novo ? <span className="selo info">Produto novo</span> : null}</div>{n.manual && <button className="bt p leve" aria-label="Tirar item" onClick={() => setItens(itens.filter((x) => x !== i))}><Trash2 size={16} /></button>}</div>
            {i.varios && <Faixa tipo="alerta">Este item veio com mais de um lote. Foi preenchido só o primeiro; confira as embalagens.</Faixa>}
            <div className="form">
              <Campo rotulo="Produto no seu cadastro" classe="c6" dica={!i.produto && i.novo && 'Se você já tem este produto, busque aqui para não duplicar.'}><Escolher url="/produtos" placeholder="Buscar produto" valor={i.produto?.nome} aoEscolher={(x: any) => mudar(i.k, { produto: x ? { ...x, margem: x.margem ?? cats.data?.find((y) => y.id === x.categoria_id)?.margem } : null, preco: null, novo: x ? null : { nome: i.nomeNota, unidade: 'UN', perfil_fiscal_id: fis.data?.[0]?.id ?? null } })} /></Campo>
              {!i.produto && i.novo && <><Campo rotulo="Nome do produto novo" classe="c6"><Texto valor={i.novo.nome} aoMudar={(nome) => mudar(i.k, { novo: { ...i.novo, nome } })} /></Campo><Campo rotulo="Categoria" classe="c4"><Lista vazio="Sem categoria" valor={i.novo.categoria_id} aoMudar={(v) => mudar(i.k, { novo: { ...i.novo, categoria_id: v ? Number(v) : null } })} opcoes={(cats.data ?? []).map((x) => [x.id, x.nome])} /></Campo><Campo rotulo="Vendido por" classe="c2"><Lista valor={i.novo.unidade} aoMudar={(unidade) => mudar(i.k, { novo: { ...i.novo, unidade } })} opcoes={UNIDADES.map((u) => [u, u])} /></Campo><div className="c6" style={{ alignSelf: 'end', paddingBottom: 9 }}><Marcar valor={i.novo.controla_lote} aoMudar={(controla_lote) => mudar(i.k, { novo: { ...i.novo, controla_lote } })}>Controlar lote e validade</Marcar></div></>}
              {!i.produto && !i.novo && <div className="c6" style={{ alignSelf: 'end' }}><button className="bt" onClick={() => mudar(i.k, { novo: { nome: '', unidade: 'UN', perfil_fiscal_id: fis.data?.[0]?.id ?? null } })}><Plus size={16} />Cadastrar novo</button></div>}
              <Campo rotulo="Veio na nota" classe="c2"><Numero casas={3} valor={i.quantidade} aoMudar={(quantidade) => mudar(i.k, { quantidade })} /></Campo>
              <Campo rotulo={`${un} em cada`} classe="c2" dica={i.fator !== 1000 && `Entram ${qtd(Math.round(((i.quantidade ?? 0) * i.fator) / 1000))} ${un}`}><Numero casas={3} valor={i.fator} aoMudar={(v) => mudar(i.k, { fator: v || 1000 })} title="Fardo com 10 sacos: digite 10" /></Campo>
              <Campo rotulo="Valor total" classe="c2" dica={i.acrescimo > 0 && `+ ${reais(i.acrescimo)} de IPI, ST e frete`}><Numero valor={i.valor} aoMudar={(valor) => mudar(i.k, { valor })} /></Campo>
              {!!lote && <><Campo rotulo="Lote" classe="c3"><Texto valor={i.lote} aoMudar={(x) => mudar(i.k, { lote: x })} /></Campo><Campo rotulo="Validade" classe="c3"><Texto type="date" valor={i.validade} aoMudar={(validade) => mudar(i.k, { validade })} /></Campo></>}
              <Campo rotulo="Preço de venda" classe="c3" dica={<span className="num">Custo {reaisCusto(c)}{preco > 0 && c > 0 && <>, margem <span className={margemDe(preco, c) < 500 ? 'ruim forte' : ''}>{pct(Math.round(margemDe(preco, c) / 10) * 10)}</span></>}</span>}><Numero valor={preco} aoMudar={(v) => mudar(i.k, { preco: v })} /></Campo>
              {sug && sug !== preco && <div className="c3" style={{ alignSelf: 'center' }}><button className="bt p" onClick={() => mudar(i.k, { preco: sug })}>Sugestão: {reais(sug)}</button></div>}
            </div>
          </section>
        );
      })}
      {n.manual && <button className="bt" onClick={() => setItens([...itens, vazio()])}><Plus size={16} />Adicionar item</button>}
      <Cartao titulo="Pagamento ao fornecedor" acoes={<button className="bt p" onClick={() => setParc([...parc, { vencimento: parc.length ? somaMeses(parc.at(-1)!.vencimento, 1) : somaDias(hojeIso(), 30), valor: Math.max(0, total - somaParc) }])}><Plus size={15} />Parcela</button>}>
        <div className="pilha">{parc.map((p, i) => <div key={i} className="linha"><Texto type="date" style={{ width: 160 }} aria-label="Vencimento" valor={p.vencimento} aoMudar={(vencimento) => setParc(parc.map((x, k) => (k === i ? { ...x, vencimento } : x)))} /><Numero style={{ width: 140 }} aria-label="Valor" valor={p.valor} aoMudar={(v) => setParc(parc.map((x, k) => (k === i ? { ...x, valor: v ?? 0 } : x)))} /><Marcar valor={p.paga} aoMudar={(paga) => setParc(parc.map((x, k) => (k === i ? { ...x, paga } : x)))}>Já paguei</Marcar><button className="bt p leve" aria-label="Tirar parcela" onClick={() => setParc(parc.filter((_, k) => k !== i))}><Trash2 size={15} /></button></div>)}
          {!parc.length && <p className="fraco">Sem parcelas: nenhuma conta a pagar será criada.</p>}{parc.length > 0 && somaParc !== total && <Faixa tipo="alerta">As parcelas somam {reais(somaParc)} e a compra {reais(total)}.</Faixa>}</div>
      </Cartao>
      <div className="cartao dentro linha entre" style={{ position: 'sticky', bottom: 0 }}><span>{itens.length} {itens.length === 1 ? 'item' : 'itens'}, total <b className="num" style={{ fontSize: 20 }}>{reais(total)}</b>{!n.manual && n.total !== total && <span className="fraco mini"> (na nota: {reais(n.total)})</span>}</span><button className="bt pri" disabled={g.isPending || !itens.length} onClick={gravar}>{g.isPending ? 'Lançando…' : 'Conferi, lançar no estoque'}</button></div>
    </Pagina>
  );
}
