import { Camera, Download, FileCheck2, FileX2, FileUp, ImageUp, Plus, Receipt, Sparkles, Trash2, Undo2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { cnpjValido, cpfValido, formataDoc, lerChave, limpaDoc, UFS } from '../../../shared/documentos.ts';
import { dataBr, dataHoraBr, margemDe, precoPorMargem, qtd, ratear, reais, reaisCusto, somaDias } from '../../../shared/numeros.ts';
import { type Embalagem, UNIDADES, UNIDADES_FRACIONADAS } from '../../../shared/regras.ts';
import { avisar, avisarErro, Campo, CampoBusca, Cartao, Escolher, Estado, Faixa, hojeIso, Janela, JanelaForm, Lista, Marcar, Numero, Pagina, PedirMotivo, Periodo, periodoPadrao, Segmento, Selo, Tabela, Texto, useAtraso, useDados, useGravar, Vazio } from '../componentes/base.tsx';
import { CampoChave, type Parc, Parcelas } from '../componentes/documentos.tsx';
import { api, consulta, pegar } from '../lib/api.ts';
import { PrecoMargem } from '../componentes/preco.tsx';
import { FormIA } from './ChaveIA.tsx';
import { usePode, useSessao } from '../lib/sessao.tsx';

export function Compras() {
  const [t, setT] = useState('');
  const [tipo, setTipo] = useState<'' | 'mercadoria' | 'despesa'>('');
  const [p, setP] = useState(periodoPadrao('30d'));
  const termo = useAtraso(t);
  const q = useDados<any[]>(`/compras${consulta({ tipo, q: termo, ...(termo ? {} : p) })}`);
  const [ver, setVer] = useState<number | null>(null);
  const [cancelar, setCancelar] = useState(false);
  const [devolver, setDevolver] = useState(false);
  const [qual, setQual] = useState(false);
  const pode = usePode();
  const d = useDados<any>(ver ? `/compras/${ver}` : null, { manter: false });
  const g = useGravar('Nota de entrada cancelada.', () => { setCancelar(false); setVer(null); });
  return (
    <Pagina titulo="Notas de entrada" sub="As notas que a loja recebe. Com o XML do fornecedor, estoque, custo e contas a pagar saem prontos." acoes={<><button className="bt" onClick={() => setQual(true)}><Undo2 size={16} />Devolver mercadoria</button><Link className="bt" to="/compras/despesa"><Receipt size={16} />Nota de despesa</Link><Link className="bt pri" to="/compras/nova"><FileUp size={17} />Lançar mercadoria</Link></>}>
      <NaFila />
      <div className="linha"><CampoBusca valor={t} aoMudar={setT} placeholder="Fornecedor, produto, número ou chave da nota" /><Segmento valor={tipo} aoMudar={setTipo} opcoes={[['', 'Todas'], ['mercadoria', 'Mercadoria'], ['despesa', 'Despesas']]} /></div>
      {!termo && <Periodo valor={p} aoMudar={setP} />}
      <Estado q={q}><section className="cartao rolagem">{q.data?.length ? <table><thead><tr><th>Nota</th><th>Fornecedor</th><th>Entrada</th><th>Tipo</th><th>Situação</th><th className="dir">Total</th></tr></thead><tbody>{q.data.map((k) => <tr key={k.id} className="toca" onClick={() => setVer(k.id)}><td className="forte">{k.numero || `Entrada ${k.id}`}</td><td>{k.fornecedor}</td><td className="num">{dataHoraBr(k.entrada_em)}</td><td>{k.tipo === 'despesa' ? k.categoria : `Mercadoria, ${k.itens} ${k.itens === 1 ? 'item' : 'itens'}`}{!!k.sem_nota && <div className="mini fraco">Sem nota fiscal</div>}</td><td><Selo s={k.status} texto={k.status === 'concluida' ? 'Lançada' : undefined} /></td><td className="dir num forte">{reais(k.total)}</td></tr>)}</tbody></table> : <Vazio acao={<Link className="bt" to="/compras/nova">Lançar uma nota</Link>}>Nenhuma nota encontrada.</Vazio>}</section></Estado>
      {ver && !cancelar && !devolver && <Janela tam="g" titulo={d.data?.numero ? `Nota ${d.data.numero}` : `Entrada ${ver}`} aoFechar={() => setVer(null)} rodape={<>{!!d.data?.tem_xml && <a className="bt" href={`/api/compras/${ver}/xml`} download><Download size={16} />Baixar XML</a>}{d.data?.status === 'concluida' && d.data.itens.length > 0 && <button className="bt" onClick={() => setDevolver(true)}><Undo2 size={16} />Devolver ao fornecedor</button>}{d.data?.status === 'concluida' && <button className="bt perigo" onClick={() => setCancelar(true)}>Cancelar entrada</button>}</>}>{d.data && <div className="pilha"><p>{d.data.fornecedor}, emitida em {dataBr(d.data.emissao)}. {d.data.categoria && `${d.data.categoria}. `}{d.data.obs}</p>{d.data.chave && <p className="mini fraco num" style={{ overflowWrap: 'anywhere' }}>Chave {d.data.chave}</p>}{!!d.data.sem_nota && <p className="fraco">Lançada sem nota fiscal.</p>}{d.data.devolucoes.map((x: any) => <Faixa key={x.id}>Devolução de {reais(x.valor)} em {dataHoraBr(x.criada_em)}. {x.numero ? `Nota ${x.numero}. ` : ''}<Selo s={x.status} /> {pode('fiscal.emitir') && <Link to="/notas">Ver em Emissão de notas</Link>}</Faixa>)}{d.data.itens.length > 0 && <div className="rolagem"><table><thead><tr><th>Produto</th><th>Lote</th><th className="dir">Quantidade</th><th className="dir">Custo un.</th><th className="dir">Total</th></tr></thead><tbody>{d.data.itens.map((i: any) => <tr key={i.id}><td>{i.nome}</td><td>{i.lote}{i.validade && <div className="mini fraco num">{dataBr(i.validade)}</div>}</td><td className="dir num">{qtd(i.quantidade)} {i.unidade}{i.devolvido > 0 && <div className="mini fraco">Voltou {qtd(i.devolvido)}</div>}</td><td className="dir num">{reaisCusto(i.custo4)}</td><td className="dir num">{reais(i.total)}</td></tr>)}</tbody></table></div>}{d.data.parcelas.map((p: any) => <div key={p.id} className="linha entre"><span>{p.parcela ? `Parcela ${p.parcela}, vence` : 'Vence em'} {dataBr(p.vencimento)}</span><span className="num">{reais(p.valor)} <Selo s={p.status} /></span></div>)}</div>}</Janela>}
      {qual && <QualDevolver aoFechar={() => setQual(false)} aoEscolher={(id) => { setQual(false); setVer(id); setDevolver(true); }} />}
      {ver && devolver && d.data?.id === ver && <DevolverCompra k={d.data} aoFechar={() => setDevolver(false)} />}
      {cancelar && <PedirMotivo titulo="Cancelar esta entrada?" texto="A mercadoria sai do estoque e as contas a pagar são apagadas." botao="Cancelar entrada" gravando={g.isPending} aoFechar={() => setCancelar(false)} aoConfirmar={(motivo) => g.mutate(['POST', `/compras/${ver}/cancelar`, { motivo }])} />}
    </Pagina>
  );
}

/** Primeiro, de quem é a devolução. Para o fornecedor, a nota de entrada diz tudo o que a nota de devolução precisa. */
function QualDevolver({ aoFechar, aoEscolher }: { aoFechar: () => void; aoEscolher: (id: number) => void }) {
  const pode = usePode();
  const [t, setT] = useState('');
  const q = useDados<any[]>(`/compras${consulta({ tipo: 'mercadoria', q: useAtraso(t) })}`);
  const l = (q.data ?? []).filter((k) => k.status === 'concluida').slice(0, 30);
  return <Janela tam="g" titulo="Devolver mercadoria" aoFechar={aoFechar}><div className="pilha">
    {pode('vendas.criar') && <Faixa>É um cliente devolvendo? <Link to="/vendas">Abra a venda dele</Link> e use “Troca ou devolução”.</Faixa>}
    <p>De qual entrada é a mercadoria que vai voltar para o fornecedor?</p>
    <CampoBusca valor={t} aoMudar={setT} placeholder="Fornecedor, produto ou número da nota" />
    <Estado q={q}>{l.length ? <Tabela><table><thead><tr><th>Nota</th><th>Fornecedor</th><th>Entrada</th><th className="dir">Total</th></tr></thead><tbody>{l.map((k) => <tr key={k.id} className="toca" onClick={() => aoEscolher(k.id)}><td className="forte">{k.numero || `Entrada ${k.id}`}{!k.chave && <div className="mini fraco">Sem nota fiscal</div>}</td><td>{k.fornecedor}</td><td className="num">{dataHoraBr(k.entrada_em)}</td><td className="dir num">{reais(k.total)}</td></tr>)}</tbody></table></Tabela> : <Vazio>Nenhuma entrada encontrada.</Vazio>}</Estado>
  </div></Janela>;
}

const ENDERECO = [['cep', 'CEP', 'c4'], ['logradouro', 'Rua', 'c8'], ['numero', 'Número', 'c4'], ['bairro', 'Bairro', 'c8'], ['municipio', 'Cidade', 'c8']] as const;
function DevolverCompra({ k, aoFechar }: { k: any; aoFechar: () => void }) {
  const { eu } = useSessao();
  const [q, setQ] = useState<Record<number, number | null>>({});
  const [motivo, setMotivo] = useState('');
  const [outras, setOutras] = useState<number | null>(null);
  const [frete, setFrete] = useState(0);
  const f0 = k.fornecedor_cadastro;
  const [forn, setForn] = useState<any>({ ie: f0.ie, uf: f0.uf ?? '', ...Object.fromEntries(ENDERECO.map(([c]) => [c, f0[c]])) });
  const semEndereco = !f0.uf || ENDERECO.some(([c]) => !f0[c]);
  const g = useGravar<any>(null, (r) => { r.status === 'autorizada' ? avisar('Nota de devolução emitida. A mercadoria saiu do estoque.') : avisarErro(`A mercadoria saiu do estoque, mas a nota ainda não foi autorizada. ${r.mensagem ?? ''} Veja em Emissão de notas.`); aoFechar(); });
  const itens = k.itens.map((i: any) => ({ ...i, pode: Math.max(0, Math.min(i.quantidade - i.devolvido, i.tem)) }));
  const parte = (campo: (i: any) => number) => itens.reduce((s: number, i: any) => s + Math.round((campo(i) * (q[i.id] ?? 0)) / i.quantidade), 0);
  const mercadoria = parte((i) => i.valor ?? i.total), extra = outras ?? parte((i) => i.outras ?? 0), total = mercadoria + extra + frete;
  const abertas = k.parcelas.filter((p: any) => p.status === 'aberto');
  if (!k.chave) return <Janela titulo="Devolver ao fornecedor" aoFechar={aoFechar}><div className="pilha"><Faixa tipo="alerta">Esta mercadoria entrou sem nota fiscal.</Faixa><p>A nota de devolução precisa da chave da nota que o fornecedor emitiu. Sem ela, a SEFAZ recusa.</p><p>Se a nota existe, cancele esta entrada e lance de novo em “Com nota fiscal”. Se não existe, pergunte ao contador como documentar a devolução.</p></div></Janela>;
  return <JanelaForm tam="g" titulo={`Devolver ao fornecedor: nota ${k.numero}`} aoFechar={aoFechar} gravando={g.isPending} botao={`Emitir nota de devolução, ${reais(total)}`} aoGravar={() => { const l = itens.filter((i: any) => q[i.id]); if (!l.length) return avisarErro('Diga quanto vai devolver de cada produto.'); g.mutate(['POST', `/compras/${k.id}/devolver`, { itens: l.map((i: any) => ({ item_id: i.id, quantidade: q[i.id] })), motivo, outras, frete, fornecedor: semEndereco ? { ...forn, uf: forn.uf || null } : null }]); }}>
    <div className="pilha">
      {eu.config.fiscal.provedor === 'simulado' && <Faixa tipo="alerta">Modo de teste: esta nota não tem valor fiscal.</Faixa>}
      <p>{f0.nome}. A quantidade sai do estoque e a nota de devolução sai com a chave da nota de compra.</p>
      <Tabela><table><thead><tr><th>Produto</th><th className="dir">Veio</th><th className="dir">Pode devolver</th><th style={{ width: 130 }}>Devolver</th></tr></thead><tbody>{itens.map((i: any) => <tr key={i.id}><td>{i.nome}{i.lote && <div className="mini fraco">Lote {i.lote}</div>}</td><td className="dir num">{qtd(i.quantidade)} {i.unidade}{i.devolvido > 0 && <div className="mini fraco">Já voltou {qtd(i.devolvido)}</div>}</td><td className="dir num">{qtd(i.pode)}</td><td><Numero casas={3} disabled={!i.pode} valor={q[i.id] ?? null} placeholder="0" aria-label={`Devolver ${i.nome}`} aoMudar={(v) => setQ({ ...q, [i.id]: v === null ? null : Math.min(v, i.pode) })} /></td></tr>)}</tbody></table></Tabela>
      <div className="form">
        <Campo rotulo="Motivo da devolução"><Texto valor={motivo} aoMudar={setMotivo} required minLength={5} placeholder="Ex.: veio avariado, produto errado, vencimento curto" /></Campo>
        <Campo rotulo="IPI, ST e outras despesas" classe="c6" dica="Já vem na proporção do que foi cobrado na nota de compra"><Numero valor={extra} aoMudar={(v) => setOutras(v ?? 0)} /></Campo>
        <Campo rotulo="Frete na nota" classe="c6"><Numero valor={frete} aoMudar={(v) => setFrete(v ?? 0)} /></Campo>
        {semEndereco && <><div style={{ gridColumn: '1 / -1' }}><Faixa tipo="alerta">Falta o endereço do fornecedor. A nota exige completo; ele fica guardado no cadastro.</Faixa></div>{ENDERECO.map(([c, n, cl]) => <Campo key={c} rotulo={n} classe={cl}><Texto valor={forn[c]} aoMudar={(v) => setForn({ ...forn, [c]: v })} required /></Campo>)}<Campo rotulo="Estado" classe="c4"><Lista required vazio="Escolha" valor={forn.uf} aoMudar={(uf) => setForn({ ...forn, uf })} opcoes={UFS.map((u) => [u, u])} /></Campo><Campo rotulo="Inscrição estadual" classe="c12"><Texto valor={forn.ie} aoMudar={(ie) => setForn({ ...forn, ie })} /></Campo></>}
      </div>
      {abertas.length > 0 && <Faixa>Há {abertas.length === 1 ? 'uma conta' : `${abertas.length} contas`} em aberto desta nota ({reais(abertas.reduce((s: number, p: any) => s + p.valor, 0))}). A devolução não muda o boleto: combine o abatimento com o fornecedor e acerte em Contas e financeiro.</Faixa>}
    </div>
  </JanelaForm>;
}

/** Notas esperando autorização. Quem enviou acompanha; quem autoriza abre, confere e decide. */
function NaFila() {
  const pode = usePode();
  const l = useDados<any[]>('/compras/pendentes', { cada: 60_000 }).data ?? [];
  if (!l.length) return null;
  const autoriza = pode('compras.autorizar');
  return <Cartao titulo={autoriza ? 'Esperando autorização' : 'Notas que você enviou'} dentro={false}><Tabela><table><thead><tr><th>Nota</th><th>Fornecedor</th><th>Enviada por</th><th className="dir">Total</th><th /></tr></thead><tbody>{l.map((p) => <tr key={p.id}><td className="forte">{p.numero || 'Sem número'}<div className="mini fraco">{p.itens} {p.itens === 1 ? 'item' : 'itens'}{p.fotos > 0 && ', com foto'}</div></td><td>{p.fornecedor}</td><td>{p.usuario}<div className="mini fraco num">{dataHoraBr(p.criada_em)}</div></td><td className="dir num forte">{reais(p.total)}</td>
    <td className="dir">{p.status === 'recusada' ? <><span className="selo ruim">Recusada</span><div className="mini">{p.motivo}</div><Link className="bt p" to={`/compras/nova?pendente=${p.id}`}>Corrigir</Link></> : autoriza ? <Link className="bt p pri" to={`/compras/nova?pendente=${p.id}`}>Conferir e autorizar</Link> : <span className="selo alerta">Esperando autorização</span>}</td></tr>)}</tbody></table></Tabela></Cartao>;
}

/** A chave traz número, série e CNPJ do emitente. Se o fornecedor já existe, entra junto. */
async function pelaChave(n: any, chave: string, setN: (f: (x: any) => any) => void) {
  setN((x) => ({ ...x, chave }));
  const l = lerChave(chave);
  if (!l) return;
  setN((x) => ({ ...x, chave, numero: l.numero, serie: l.serie }));
  // Séries 890 a 899: quem assina é a Secretaria da Fazenda, não o vendedor.
  if (n.fornecedor.id || (Number(l.serie) >= 890 && Number(l.serie) <= 899)) return;
  const doc = l.cnpj.startsWith('000') && cpfValido(l.cnpj.slice(3)) ? l.cnpj.slice(3) : l.cnpj;
  const f = (await pegar<any[]>(`/fornecedores?q=${doc}`).catch(() => [])).find((x) => x.doc === doc);
  setN((x) => (x.fornecedor.id ? x : { ...x, fornecedor: f ? { id: f.id, nome: f.nome, doc: f.doc } : { ...x.fornecedor, doc } }));
}

/** Luz, frete, conserto, material: a nota vira conta a pagar e não mexe no estoque. */
export function NovaDespesa() {
  const nav = useNavigate();
  const cats = useDados<any[]>('/categorias-financeiras');
  const [n, setN] = useState<any>({ chave: '', numero: '', serie: '', emissao: hojeIso(), fornecedor: { id: null, nome: '' }, categoria_id: '', descricao: '', valor: null, xml: null });
  const [parc, setParc] = useState<Parc[]>([{ vencimento: somaDias(hojeIso(), 10), valor: 0 }]);
  const [indo, setIndo] = useState(false);
  const g = useGravar('Despesa lançada em Contas a pagar.', () => nav('/compras'));
  const ler = async (f?: File) => {
    if (!f) return;
    setIndo(true);
    try {
      const xml = await f.text();
      const r = await api('POST', '/compras/ler-xml', { xml });
      setN({ ...n, xml, chave: r.chave ?? '', numero: r.numero ?? '', serie: r.serie ?? '', emissao: r.emissao, fornecedor: r.fornecedor, valor: r.total, descricao: n.descricao || r.itens[0]?.nome?.slice(0, 120) || '' });
      setParc(r.parcelas.length ? r.parcelas : [{ vencimento: somaDias(hojeIso(), 10), valor: r.total }]);
    } catch (e) { avisarErro(e); } finally { setIndo(false); }
  };
  // Com uma parcela só, ela acompanha o valor da nota.
  const valor = (v: number | null) => { setN((x: any) => ({ ...x, valor: v })); if (parc.length === 1) setParc([{ ...parc[0]!, valor: v ?? 0 }]); };
  const mudarParcelas = (l: Parc[]) => { setParc(l); if (l.length === 1 && l[0]!.codigo_barras && !n.valor) setN((x: any) => ({ ...x, valor: l[0]!.valor })); };
  return (
    <Pagina titulo="Nota de despesa" sub="Energia, frete, conserto, material de uso. Vai para Contas a pagar e não mexe no estoque." acoes={<><label className="bt" style={{ cursor: 'pointer' }}><FileUp size={16} />{indo ? 'Lendo…' : 'Preencher com XML'}<input type="file" accept=".xml,text/xml" hidden onChange={(e) => void ler(e.target.files?.[0])} /></label><Link className="bt" to="/compras">Voltar</Link></>}>
      <form className="pilha" onSubmit={(e) => { e.preventDefault(); if (!n.categoria_id) return avisarErro('Escolha a categoria.'); if (!n.fornecedor.id && !n.fornecedor.nome) return avisarErro('Informe o fornecedor.'); g.mutate(['POST', '/compras/despesa', { fornecedor_id: n.fornecedor.id, fornecedor: n.fornecedor.id ? null : n.fornecedor, numero: n.numero, serie: n.serie, chave: n.chave || null, emissao: n.emissao || undefined, categoria_id: Number(n.categoria_id), descricao: n.descricao, valor: n.valor ?? 0, xml: n.xml, parcelas: parc }]); }}>
        <Cartao><div className="form">
          <CampoChave rotulo="Chave de acesso (se tiver)" valor={n.chave} dica="Conta de luz, recibo ou nota de serviço podem ficar sem chave." aoMudar={(chave) => void pelaChave(n, chave, setN)} />
          <Campo rotulo="Fornecedor" classe="c6"><Escolher url="/fornecedores" placeholder="Buscar" valor={n.fornecedor.id ? n.fornecedor.nome : null} aoEscolher={(x) => setN({ ...n, fornecedor: x ? { id: x.id, nome: x.nome } : { id: null, nome: '' } })} /></Campo>
          {!n.fornecedor.id && <Campo rotulo="Ou nome do novo fornecedor" classe="c6"><Texto valor={n.fornecedor.nome} aoMudar={(nome) => setN({ ...n, fornecedor: { ...n.fornecedor, nome } })} /></Campo>}
          <Campo rotulo="O que é" classe="c6"><Texto valor={n.descricao} aoMudar={(descricao) => setN({ ...n, descricao })} required placeholder="Conserto do freezer de vacinas" /></Campo>
          <Campo rotulo="Categoria" classe="c6"><Lista vazio="Escolher" valor={n.categoria_id} aoMudar={(categoria_id) => setN({ ...n, categoria_id })} opcoes={(cats.data ?? []).filter((c) => c.tipo === 'pagar' && c.grupo !== 'mercadoria').map((c) => [c.id, c.nome])} /></Campo>
          <Campo rotulo="Número da nota" classe="c3"><Texto valor={n.numero} aoMudar={(numero) => setN({ ...n, numero })} /></Campo><Campo rotulo="Série" classe="c2"><Texto valor={n.serie} aoMudar={(serie) => setN({ ...n, serie })} /></Campo>
          <Campo rotulo="Data da nota" classe="c3"><Texto type="date" valor={n.emissao} aoMudar={(emissao) => setN({ ...n, emissao })} /></Campo><Campo rotulo="Valor total" classe="c4"><Numero valor={n.valor} aoMudar={valor} required /></Campo>
        </div></Cartao>
        <Parcelas titulo="Quando vence" valor={parc} aoMudar={mudarParcelas} total={n.valor ?? 0} vazio="Adicione pelo menos uma parcela." />
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}><button className="bt pri" disabled={g.isPending}>{g.isPending ? 'Lançando…' : 'Lançar despesa'}</button></div>
      </form>
    </Pagina>
  );
}

type It = { k: number; codigo: string | null; nomeNota: string; produto: any; novo: any; quantidade: number | null; fator: number; valor: number | null; acrescimo: number; desconto: number; lote: string | null; validade: string | null; preco: number | null; precosEmb?: Record<number, number | null>; varios?: boolean };
let seq = 0;
const vazio = (): It => ({ k: ++seq, codigo: null, nomeNota: '', produto: null, novo: null, quantidade: 1000, fator: 1000, valor: null, acrescimo: 0, desconto: 0, lote: null, validade: null, preco: null });

/** Foto de celular tem vários megas: 2.000 pontos bastam para ler a nota e o envio fica rápido. */
async function encolher(f: File): Promise<string> {
  const b = await createImageBitmap(f, { imageOrientation: 'from-image' });
  const k = Math.min(1, 2000 / Math.max(b.width, b.height));
  const t = document.createElement('canvas');
  t.width = Math.round(b.width * k); t.height = Math.round(b.height * k);
  const x = t.getContext('2d')!;
  x.fillStyle = '#fff'; x.fillRect(0, 0, t.width, t.height); x.drawImage(b, 0, 0, t.width, t.height);
  return t.toDataURL('image/jpeg', 0.88);
}

export function NovaCompra() {
  const { eu } = useSessao();
  const pode = usePode();
  const nav = useNavigate();
  const cats = useDados<any[]>('/categorias');
  const fis = useDados<any[]>('/perfis-fiscais');
  const [n, setN] = useState<any>(null);
  const [itens, setItens] = useState<It[]>([]);
  const [parc, setParc] = useState<Parc[]>([]);
  const [indo, setIndo] = useState(false);
  const autoriza = pode('compras.autorizar');
  const [ps, setPs] = useSearchParams();
  const pid = Number(ps.get('pendente')) || null;
  const pend = useDados<any>(pid ? `/compras/pendentes/${pid}` : null, { manter: false });
  const [fotosNota, setFotosNota] = useState<string[]>([]);
  const [zoom, setZoom] = useState<string | null>(null);
  const [recusar, setRecusar] = useState(false);
  useEffect(() => { const p = pend.data; if (p) { setN({ ...p.tela.n, com_nota: p.tela.n.com_nota ?? !!(p.tela.n.xml || p.tela.n.chave) }); setItens(p.tela.itens.map((i: any) => ({ ...i, k: ++seq }))); setParc(p.tela.parc); setFotosNota(p.fotos); } }, [pend.data?.id]);
  const g = useGravar('Autorizado. A mercadoria entrou no estoque.', () => nav('/compras'));
  const ge = useGravar('Nota enviada. A mercadoria entra no estoque quando autorizarem.', () => nav('/compras'));
  const gr = useGravar('Pronto.', () => nav('/compras'));
  const mudar = (k: number, x: Partial<It>) => setItens((l) => l.map((i) => (i.k === k ? { ...i, ...x } : i)));

  const receber = (r: any, xml: string | null) => {
    setN({ ...r, xml, manual: !!r.foto, com_nota: true, total_nota: r.total });
    setParc(r.parcelas);
    setItens(r.itens.map((i: any) => ({
      k: ++seq, codigo: i.codigo, nomeNota: i.nome, produto: i.produto, quantidade: i.quantidade, fator: i.fator, valor: i.valor, acrescimo: i.acrescimo, desconto: i.desconto, lote: i.lote, validade: i.validade, preco: null, varios: i.varios_lotes,
      novo: i.produto ? null : { nome: i.nome.replace(/\s+/g, ' ').trim(), ean: i.ean, unidade: (UNIDADES as readonly string[]).includes(i.unidade) ? i.unidade : 'UN', ncm: /^\d{8}$/.test(i.ncm) ? i.ncm : null, cest: i.cest, origem: i.origem, categoria_id: null, perfil_fiscal_id: fis.data?.[0]?.id ?? null, controla_lote: !!i.lote, preco: 0 },
    })));
  };
  const [fotos, setFotos] = useState<string[]>([]);
  const juntar = async (fs: FileList | null) => {
    if (!fs?.length) return;
    try { const novas = await Promise.all([...fs].map(encolher)); setFotos((l) => [...l, ...novas].slice(0, 6)); } catch { avisarErro('Não consegui abrir esta foto. Use JPG ou PNG.'); }
  };
  const lerFotos = async () => {
    setIndo(true);
    try { const r = await api('POST', '/compras/ler-foto', { imagens: fotos }); receber(r, r.xml); setFotosNota(fotos); setFotos([]); } catch (e) { avisarErro(e); } finally { setIndo(false); }
  };
  const ler = async (f?: File) => {
    if (!f) return;
    setIndo(true);
    try {
      const xml = await f.text();
      const r = await api('POST', '/compras/ler-xml', { xml });
      receber(r, xml);
    } catch (e) { avisarErro(e); } finally { setIndo(false); }
  };
  const [chave, setChave] = useState(false);
  const [comNota, setComNota] = useState(false);
  const aMao = (com_nota: boolean) => { setN({ manual: true, com_nota, total_nota: null, fornecedor: { id: null, nome: '', doc: '' }, numero: '', serie: '', chave: '', emissao: com_nota ? '' : hojeIso(), avisos: [], frete: 0 }); setItens([vazio()]); };
  if (pid && !n) return <Pagina titulo="Lançar mercadoria" acoes={<Link className="bt" to="/compras">Voltar</Link>}><Estado q={pend}>{null}</Estado></Pagina>;
  if (!n && !comNota) return (
    <Pagina titulo="Lançar mercadoria" sub="A mercadoria veio com nota fiscal?" acoes={<Link className="bt" to="/compras">Voltar</Link>}>
      <div className="grade dois">
        <button className="cartao dentro escolha" onClick={() => setComNota(true)}><FileCheck2 size={34} /><b>Com nota fiscal</b><span className="fraco">Pelo XML, pela foto ou digitando. O sistema exige chave, número, série, data, CNPJ, NCM e o total da nota.</span></button>
        <button className="cartao dentro escolha" onClick={() => aMao(false)}><FileX2 size={34} /><b>Sem nota fiscal</b><span className="fraco">Só fornecedor, produtos, quantidade e valor. Fica marcada como entrada sem nota.</span></button>
      </div>
    </Pagina>
  );
  if (!n) return (
    <Pagina titulo="Lançar com nota fiscal" acoes={<button className="bt" onClick={() => setComNota(false)}>Voltar</button>}>
      <div className="grade dois">
        <Cartao titulo="Com o XML da nota"><div className="pilha"><p>Peça ao fornecedor o arquivo XML (vem no e-mail junto com o DANFE). O sistema lê produtos, lotes, custos e boletos.</p>
          <label className="vazio" style={{ border: '2px dashed var(--linha2)', borderRadius: 12, cursor: 'pointer' }} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void ler(e.dataTransfer.files[0]); }}><FileUp size={30} /><b>{indo ? 'Lendo…' : 'Clique para escolher ou arraste o XML aqui'}</b><input type="file" accept=".xml,text/xml" hidden onChange={(e) => void ler(e.target.files?.[0])} /></label></div></Cartao>
        <Cartao titulo="Com a foto da nota"><div className="pilha">{eu.config.le_foto === 'nenhum' ? <><p>Tire a foto da nota e o sistema preenche fornecedor, produtos, quantidades e valores para você conferir.</p>{pode('config.gerir') ? <button className="bt pri" onClick={() => setChave(true)}><Sparkles size={16} />Cadastrar a chave da inteligência artificial</button> : <Faixa>Falta cadastrar a chave da inteligência artificial. Peça ao dono: menu Inteligência artificial.</Faixa>}</> : <>
          <p>Tire a foto de cima, com luz e a folha inteira. Nota com mais de uma página: mande todas.</p>
          {fotos.length > 0 && <div className="linha">{fotos.map((f, k) => <div key={k} style={{ position: 'relative' }}><img src={f} alt={`Página ${k + 1}`} style={{ height: 110, borderRadius: 8, border: '1px solid var(--linha)' }} /><button className="bt p" style={{ position: 'absolute', top: 4, right: 4 }} aria-label={`Tirar página ${k + 1}`} onClick={() => setFotos(fotos.filter((_, i) => i !== k))}><X size={14} /></button></div>)}</div>}
          <div className="linha">{fotos.length < 6 && <><label className="bt" style={{ cursor: 'pointer' }}><Camera size={16} />Tirar foto<input type="file" accept="image/*" capture="environment" hidden disabled={indo} onChange={(e) => { void juntar(e.target.files); }} /></label><label className="bt" style={{ cursor: 'pointer' }}><ImageUp size={16} />Escolher fotos<input type="file" accept="image/jpeg,image/png,image/webp" multiple hidden disabled={indo} onChange={(e) => { void juntar(e.target.files); }} /></label></>}{fotos.length > 0 && <button className="bt pri" disabled={indo} onClick={() => void lerFotos()}>{indo ? 'Lendo a nota…' : 'Ler a nota'}</button>}</div></>}</div></Cartao>
        <Cartao titulo="Digitando a nota"><div className="pilha"><p>Sem o arquivo e sem a foto. Tenha o papel na mão: todos os dados são conferidos com a chave de acesso.</p><div><button className="bt" onClick={() => aMao(true)}>Digitar a nota</button></div>{chave && <Janela titulo="Inteligência artificial" aoFechar={() => setChave(false)}><FormIA aoSalvar={() => setChave(false)} /></Janela>}</div></Cartao>
      </div>
    </Pagina>
  );

  const fretes = ratear(n.frete ?? 0, itens.map((i) => i.valor ?? 0));
  const custoItem = (i: It, k: number) => (i.valor ?? 0) + i.acrescimo - i.desconto + fretes[k]!;
  const total = itens.reduce((s, i, k) => s + custoItem(i, k), 0);
  const custo4 = (i: It, k: number) => { const q = Math.round(((i.quantidade ?? 0) * i.fator) / 1000); return q ? Math.round((custoItem(i, k) * 100_000) / q) : 0; };
  const apertados = itens.flatMap((i, k) => { const c = custo4(i, k), p = i.preco ?? i.produto?.preco ?? 0; return c > 0 && p > 0 && margemDe(p, c) < eu.config.margem_minima ? [i.produto?.nome ?? i.novo?.nome ?? i.nomeNota] : []; });
  const somaNota = itens.reduce((x, i) => x + (i.valor ?? 0) + i.acrescimo - i.desconto, 0);
  const bate = !n.com_nota || !n.manual || !n.total_nota || [somaNota, somaNota + (n.frete || 0)].some((x) => Math.abs(x - n.total_nota) <= 5);
  /** O servidor confere de novo; aqui é para a pessoa ver o que falta antes de enviar. */
  const faltaNaNota = (): string[] => [
    n.manual && !lerChave(n.chave ?? '') && 'chave de acesso', !n.numero && 'número', !n.serie && 'série', !n.emissao && 'data de emissão', !n.fornecedor.id && !n.fornecedor.nome && 'fornecedor',
    !cnpjValido(limpaDoc(n.fornecedor.doc)) && !cpfValido(limpaDoc(n.fornecedor.doc)) && 'CNPJ ou CPF do fornecedor', n.manual && !n.total_nota && 'valor total da nota',
    ...itens.filter((i) => !i.produto && !/^\d{8}$/.test(limpaDoc(i.novo?.ncm))).map((i) => `NCM de “${i.novo?.nome || i.nomeNota || 'produto novo'}”`),
  ].filter((x): x is string => !!x);
  /** `agora`: já entra no estoque. Quem não autoriza vê o pedido de senha de quem pode. */
  const gravar = (agora: boolean) => {
    if (n.com_nota) { const f = faltaNaNota(); if (f.length) return avisarErro(`Para lançar com nota fiscal, falta: ${f.join(', ')}.`); }
    if (n.manual && !n.fornecedor.id && !n.fornecedor.nome) return avisarErro('Informe o fornecedor.');
    const ruim = itens.find((i) => (!i.produto && !i.novo?.nome) || !i.quantidade || i.valor === null);
    if (ruim) return avisarErro(`Complete o item “${ruim.nomeNota || ruim.novo?.nome || 'sem produto'}”.`);
    const semLote = itens.find((i) => (i.produto ? i.produto.controla_lote : i.novo.controla_lote) && !i.lote);
    if (semLote) return avisarErro(`Informe o lote de “${semLote.produto?.nome ?? semLote.novo.nome}”.`);
    const compra = {
      fornecedor_id: n.fornecedor.id, fornecedor: n.fornecedor.id ? null : n.fornecedor, numero: n.numero, serie: n.serie || null, chave: n.chave || null, emissao: n.emissao || undefined, frete: n.frete || 0, xml: n.xml, parcelas: parc, com_nota: !!n.com_nota, total_nota: n.com_nota && n.manual ? n.total_nota : null, fornecedor_doc: n.fornecedor.id && n.com_nota && !n.xml ? n.fornecedor.doc || null : null,
      itens: itens.map((i) => ({ produto_id: i.produto?.id ?? null, novo: i.produto ? null : { ...i.novo, ncm: limpaDoc(i.novo.ncm) || null, preco: i.preco ?? 0, fracionado: UNIDADES_FRACIONADAS.includes(i.novo.unidade) }, codigo_fornecedor: i.codigo, quantidade: i.quantidade, fator: i.fator, valor: i.valor, acrescimo: i.acrescimo, desconto: i.desconto, lote: i.lote, validade: i.validade || null, preco_novo: i.produto ? i.preco : null, precos_embalagens: Object.entries(i.precosEmb ?? {}).filter(([, v]) => v).map(([id, preco]) => ({ id: Number(id), preco: preco! })) })),
    };
    if (!agora) return ge.mutate(['POST', '/compras/pendentes', { id: pid, numero: n.numero ?? '', fornecedor: n.fornecedor.nome, chave: n.chave || null, itens: itens.length, total, tela: { n, itens, parc }, fotos: fotosNota, compra }]);
    g.mutate(['POST', '/compras', { pendente_id: pid, ...compra }]);
  };
  return (
    <Pagina titulo={n.foto ? 'Nota lida pela foto' : n.manual ? n.com_nota ? 'Lançar com nota fiscal' : 'Lançar sem nota fiscal' : `Nota ${n.numero} de ${n.fornecedor.nome}`} sub={!n.manual && `CNPJ ${formataDoc(n.fornecedor.doc)}, emitida em ${dataBr(n.emissao)}`} acoes={<button className="bt" onClick={() => { setN(null); setItens([]); setParc([]); setFotosNota([]); setPs({}); setComNota(false); }}>Escolher outra</button>}>
      {pend.data && <Faixa tipo={pend.data.status === 'recusada' ? 'ruim' : 'info'}>{pend.data.status === 'recusada' ? `Recusada: ${pend.data.motivo}. Corrija e envie de novo.` : `Enviada por ${pend.data.usuario} em ${dataHoraBr(pend.data.criada_em)}. Ainda não entrou no estoque.`}</Faixa>}
      {fotosNota.length > 0 && <Cartao titulo="Foto da nota"><div className="linha">{fotosNota.map((f, k) => <button key={k} className="bt" style={{ padding: 4, height: 'auto' }} onClick={() => setZoom(f)} aria-label={`Ampliar página ${k + 1}`}><img src={f} alt={`Página ${k + 1} da nota`} style={{ height: 130 }} /></button>)}<span className="fraco">Toque para ampliar e compare com os itens.</span></div></Cartao>}
      {zoom && <Janela titulo="Foto da nota" tam="gg" aoFechar={() => setZoom(null)}><img src={zoom} alt="Nota ampliada" style={{ width: '100%' }} /></Janela>}
      {recusar && <PedirMotivo titulo="Recusar esta nota?" texto="Nada entra no estoque. Quem enviou vê o motivo e pode corrigir." botao="Recusar" gravando={gr.isPending} aoFechar={() => setRecusar(false)} aoConfirmar={(motivo) => gr.mutate(['POST', `/compras/pendentes/${pid}/recusar`, { motivo }])} />}
      {n.avisos.map((a: string) => <Faixa key={a} tipo="alerta">{a}</Faixa>)}
      {n.manual && <Cartao><div className="form">
        {n.com_nota && <CampoChave rotulo="Chave de acesso" valor={n.chave} dica="Os 44 números do DANFE. Número, série e fornecedor entram sozinhos." aoMudar={(chave) => void pelaChave(n, chave, setN)} />}
        <Campo rotulo="Fornecedor" classe="c6"><Escolher url="/fornecedores" placeholder="Buscar ou digitar um novo abaixo" valor={n.fornecedor.id ? n.fornecedor.nome : null} aoEscolher={(x: any) => setN({ ...n, fornecedor: x ? { id: x.id, nome: x.nome, doc: x.doc ?? '', semDoc: !x.doc } : { id: null, nome: '', doc: '' } })} /></Campo>
        {!n.fornecedor.id && <Campo rotulo="Ou nome do novo fornecedor" classe="c6"><Texto valor={n.fornecedor.nome} aoMudar={(nome) => setN({ ...n, fornecedor: { ...n.fornecedor, id: null, nome } })} /></Campo>}
        {n.com_nota && <Campo rotulo="CNPJ ou CPF do fornecedor" classe="c6" dica={n.fornecedor.semDoc && 'Falta no cadastro dele. Será guardado.'}><Texto valor={n.fornecedor.id && !n.fornecedor.semDoc ? formataDoc(n.fornecedor.doc) : n.fornecedor.doc} disabled={!!n.fornecedor.id && !n.fornecedor.semDoc} aoMudar={(doc) => setN({ ...n, fornecedor: { ...n.fornecedor, doc } })} /></Campo>}
        <Campo rotulo={n.com_nota ? 'Número' : 'Número do recibo, se tiver'} classe={n.com_nota ? 'c3' : 'c6'}><Texto valor={n.numero} aoMudar={(numero) => setN({ ...n, numero })} /></Campo>
        {n.com_nota && <Campo rotulo="Série" classe="c3"><Texto valor={n.serie} aoMudar={(serie) => setN({ ...n, serie })} /></Campo>}
        <Campo rotulo={n.com_nota ? 'Data de emissão' : 'Data'} classe="c4"><Texto type="date" valor={n.emissao} aoMudar={(emissao) => setN({ ...n, emissao })} /></Campo>
        {n.com_nota && <Campo rotulo="Valor total da nota" classe="c4" dica={!bate ? <span className="ruim">Os itens somam {reais(somaNota)}</span> : !!n.total_nota && <span className="bom">Bate com os itens</span>}><Numero valor={n.total_nota} aoMudar={(total_nota) => setN({ ...n, total_nota })} /></Campo>}
        <Campo rotulo={n.com_nota ? 'Frete' : 'Frete pago à parte'} classe="c4" dica="Entra no custo dos produtos"><Numero valor={n.frete} aoMudar={(v) => setN({ ...n, frete: v ?? 0 })} /></Campo></div></Cartao>}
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
              <Campo rotulo="Produto no seu cadastro" classe="c6" dica={!i.produto && i.novo && 'Se você já tem este produto, busque aqui para não duplicar.'}><Escolher url="/produtos" placeholder="Buscar produto" valor={i.produto?.nome} aoEscolher={(x: any) => mudar(i.k, { produto: x ? { ...x, margem: x.margem ?? cats.data?.find((y) => y.id === x.categoria_id)?.margem } : null, preco: null, precosEmb: {}, novo: x ? null : { nome: i.nomeNota, unidade: 'UN', perfil_fiscal_id: fis.data?.[0]?.id ?? null } })} /></Campo>
              {!i.produto && i.novo && <><Campo rotulo="Nome do produto novo" classe="c6"><Texto valor={i.novo.nome} aoMudar={(nome) => mudar(i.k, { novo: { ...i.novo, nome } })} /></Campo><Campo rotulo="Categoria" classe="c4"><Lista vazio="Sem categoria" valor={i.novo.categoria_id} aoMudar={(v) => mudar(i.k, { novo: { ...i.novo, categoria_id: v ? Number(v) : null } })} opcoes={(cats.data ?? []).map((x) => [x.id, x.nome])} /></Campo><Campo rotulo="Vendido por" classe="c2"><Lista valor={i.novo.unidade} aoMudar={(unidade) => mudar(i.k, { novo: { ...i.novo, unidade } })} opcoes={UNIDADES.map((u) => [u, u])} /></Campo><div className="c6" style={{ alignSelf: 'end', paddingBottom: 9 }}><Marcar valor={i.novo.controla_lote} aoMudar={(controla_lote) => mudar(i.k, { novo: { ...i.novo, controla_lote } })}>Controlar lote e validade</Marcar></div></>}
              {!i.produto && !i.novo && <div className="c6" style={{ alignSelf: 'end' }}><button className="bt" onClick={() => mudar(i.k, { novo: { nome: '', unidade: 'UN', perfil_fiscal_id: fis.data?.[0]?.id ?? null } })}><Plus size={16} />Cadastrar novo</button></div>}
              <Campo rotulo="Veio na nota" classe="c2"><Numero casas={3} valor={i.quantidade} aoMudar={(quantidade) => mudar(i.k, { quantidade })} /></Campo>
              {!!i.produto?.embalagens?.length && <Campo rotulo="Veio em" classe="c3"><Lista valor={i.produto.embalagens.some((e: Embalagem) => e.fator === i.fator) || i.fator === 1000 ? i.fator : ''} vazio={i.fator !== 1000 && !i.produto.embalagens.some((e: Embalagem) => e.fator === i.fator) ? 'Outra' : undefined} aoMudar={(v) => v && mudar(i.k, { fator: Number(v) })} opcoes={[[1000, `Solto (${un})`], ...i.produto.embalagens.map((e: Embalagem) => [e.fator, e.nome] as [number, string])]} /></Campo>}
              <Campo rotulo={`${un} em cada`} classe="c2" dica={i.fator !== 1000 && `Entram ${qtd(Math.round(((i.quantidade ?? 0) * i.fator) / 1000))} ${un}`}><Numero casas={3} valor={i.fator} aoMudar={(v) => mudar(i.k, { fator: v || 1000 })} title="Fardo com 10 sacos: digite 10" /></Campo>
              <Campo rotulo="Valor total" classe="c2" dica={!n.manual && i.acrescimo > 0 && `+ ${reais(i.acrescimo)} de IPI, ST e frete`}><Numero valor={i.valor} aoMudar={(valor) => mudar(i.k, { valor })} /></Campo>
              {n.com_nota && n.manual && <><Campo rotulo="IPI, ST e outros" classe="c2" dica="Se a nota cobrou"><Numero valor={i.acrescimo} aoMudar={(v) => mudar(i.k, { acrescimo: v ?? 0 })} /></Campo><Campo rotulo="Desconto" classe="c2"><Numero valor={i.desconto} aoMudar={(v) => mudar(i.k, { desconto: v ?? 0 })} /></Campo></>}
              {n.com_nota && !i.produto && i.novo && <Campo rotulo="NCM" classe="c3" dica="8 números, está na nota"><Texto valor={i.novo.ncm} inputMode="numeric" maxLength={10} aoMudar={(ncm) => mudar(i.k, { novo: { ...i.novo, ncm } })} /></Campo>}
              {!!lote && <><Campo rotulo="Lote" classe="c3"><Texto valor={i.lote} aoMudar={(x) => mudar(i.k, { lote: x })} /></Campo><Campo rotulo="Validade" classe="c3"><Texto type="date" valor={i.validade} aoMudar={(validade) => mudar(i.k, { validade })} /></Campo></>}
              <PrecoMargem preco={preco} custo4={c} aoMudar={(v) => mudar(i.k, { preco: v })} minima={eu.config.margem_minima} unidade={un} dica={<span className="num">Custo {reaisCusto(c)}{i.produto && atual > 0 && preco !== atual && `, era ${reais(atual)}`}</span>} />
              {sug && sug !== preco && <div className="c3" style={{ alignSelf: 'center' }}><button className="bt p" onClick={() => mudar(i.k, { preco: sug })}>Sugestão: {reais(sug)}</button></div>}
              {!i.produto?.embalagens ? null : i.produto.embalagens.filter((e: Embalagem) => e.preco !== null).map((e: Embalagem) => { const v = i.precosEmb?.[e.id] ?? e.preco!; const ce = Math.round((c * e.fator) / 1000); return <PrecoMargem key={e.id} rotulo={`Preço do ${e.nome}`} preco={v} custo4={ce} aoMudar={(x) => mudar(i.k, { precosEmb: { ...i.precosEmb, [e.id]: x } })} minima={eu.config.margem_minima} unidade={e.unidade} dica={c > 0 && <span className="num">Custo {reaisCusto(ce)}</span>} />; })}
            </div>
          </section>
        );
      })}
      {n.manual && <button className="bt" onClick={() => setItens([...itens, vazio()])}><Plus size={16} />Adicionar item</button>}
      <Parcelas titulo="Pagamento ao fornecedor" valor={parc} aoMudar={setParc} total={total} vazio="Sem parcelas: nenhuma conta a pagar será criada." />
      <div className="cartao dentro linha entre" style={{ position: 'sticky', bottom: 0 }}><span>{itens.length} {itens.length === 1 ? 'item' : 'itens'}, total <b className="num" style={{ fontSize: 20 }}>{reais(total)}</b>{!n.manual && n.total !== total && <span className="fraco mini"> (na nota: {reais(n.total)})</span>}</span><div className="linha">{pend.data && (autoriza && pend.data.status === 'esperando' ? <button className="bt perigo" onClick={() => setRecusar(true)}>Recusar</button> : <button className="bt leve" disabled={gr.isPending} onClick={() => confirm('Descartar esta nota?') && gr.mutate(['POST', `/compras/pendentes/${pid}/descartar`])}>Descartar</button>)}
        {autoriza ? <button className="bt pri" disabled={g.isPending || !itens.length} onClick={() => confirm(`Autorizar a entrada de ${itens.length} ${itens.length === 1 ? 'item' : 'itens'}, ${reais(total)}, no estoque?${apertados.length ? `\n\nMargem baixa em: ${apertados.slice(0, 8).join(', ')}.` : ''}`) && gravar(true)}>{g.isPending ? 'Lançando…' : 'Autorizar entrada no estoque'}</button>
          : <><button className="bt" disabled={g.isPending || !itens.length} onClick={() => gravar(true)}>Autorizar agora com senha</button><button className="bt pri" disabled={ge.isPending || !itens.length} onClick={() => gravar(false)}>{ge.isPending ? 'Enviando…' : 'Enviar para autorização'}</button></>}</div></div>
    </Pagina>
  );
}
