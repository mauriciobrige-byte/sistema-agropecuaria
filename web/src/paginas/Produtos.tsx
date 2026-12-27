import { Combine, Pencil, Plus, Printer, Scissors, SlidersHorizontal, Star, Trash2, Upload } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { normalizaCabecalho } from '../lib/planilha.ts';
import { dataBr, dataHoraBr, lerCusto, lerQtd, lerReais, margemDe, pct, precoPorMargem, qtd, reais, reaisCusto, somaDias } from '../../../shared/numeros.ts';
import { type Embalagem, precoVenda, RECEITAS, UNIDADES, UNIDADES_FRACIONADAS } from '../../../shared/regras.ts';
import { avisar, avisarErro, Campo, CampoBusca, Cartao, Escolher, Estado, Faixa, hojeIso, JanelaForm, Lista, Marcar, Numero, Pagina, Paginas, Segmento, Texto, useAtraso, useDados, useGravar, Vazio } from '../componentes/base.tsx';
import { api, baixarArquivo, consulta, imprimir, lerCsv, lerTexto, paraCsv, pegar } from '../lib/api.ts';
import { usePode } from '../lib/sessao.tsx';
import { FormEmbalagens } from '../componentes/embalagens.tsx';
import { AjusteEstoque } from './Estoque.tsx';

const Saldo = ({ p }: { p: any }) => !p.controla_estoque ? <span className="fraco">Não controla</span> : <span className={p.estoque <= 0 ? 'ruim forte' : p.estoque <= p.estoque_min ? 'alerta forte' : ''}>{qtd(p.estoque)} {p.unidade}</span>;

export function Produtos() {
  const pode = usePode();
  const nav = useNavigate();
  const [ps, setPs] = useSearchParams();
  const filtro = ps.get('filtro') ?? '';
  const [t, setT] = useState('');
  const [cat, setCat] = useState('');
  const [pag, setPag] = useState(1);
  const [marcados, setMarcados] = useState<number[]>([]);
  const cats = useDados<any[]>('/categorias');
  const q = useDados<{ total: number; itens: any[] }>(`/produtos${consulta({ q: useAtraso(t), categoria: cat, filtro, pagina: pag, inativos: filtro === 'inativos' ? 1 : '' })}`);
  return (
    <Pagina titulo="Produtos" sub={q.data && `${q.data.total} ${q.data.total === 1 ? 'produto' : 'produtos'}`} acoes={<>
      {marcados.length > 0 && <button className="bt" onClick={() => imprimir(`etiquetas?ids=${marcados.join(',')}`)}><Printer size={16} />Etiquetas ({marcados.length})</button>}
      {pode('produtos.editar') && marcados.length > 1 && <Link className="bt" to={`/produtos/juntar?ids=${marcados.join(',')}`}><Combine size={16} />Juntar cadastros ({marcados.length})</Link>}
      {pode('produtos.editar') && !marcados.length && <Link className="bt" to="/produtos/repetidos"><Combine size={16} />Repetidos</Link>}
      {pode('produtos.editar') && <><Link className="bt" to="/produtos/importar"><Upload size={16} />Importar planilha</Link><Link className="bt pri" to="/produtos/novo"><Plus size={17} />Novo produto</Link></>}</>}>
      <div className="linha"><CampoBusca valor={t} aoMudar={(v) => { setT(v); setPag(1); }} placeholder="Nome, código, marca ou princípio ativo" />
        <div style={{ width: 210 }}><Lista aria-label="Categoria" vazio="Todas as categorias" valor={cat} aoMudar={(v) => { setCat(v); setPag(1); }} opcoes={(cats.data ?? []).map((c) => [c.id, c.nome])} /></div>
        <div style={{ width: 230 }}><Lista aria-label="Filtro" vazio="Todos" valor={filtro} aoMudar={(v) => { setPs(v ? { filtro: v } : {}); setPag(1); }} opcoes={[['baixo', 'Estoque baixo'], ['zerado', 'Sem estoque'], ['receita', 'Exigem receita'], ['sem_fiscal', 'Faltam dados da nota'], ['sem_preco', 'Sem preço'], ['inativos', 'Incluir inativos']]} /></div></div>
      <Estado q={q}><section className="cartao"><div className="rolagem">{q.data?.itens.length ? <table><thead><tr><th style={{ width: 36 }}><span hidden>Marcar</span></th><th>Produto</th><th>Categoria</th><th className="dir">Estoque</th>{pode('produtos.ver_custo') && <th className="dir">Custo</th>}<th className="dir">Preço</th>{pode('produtos.ver_custo') && <th className="dir">Margem</th>}</tr></thead><tbody>{q.data.itens.map((p) => <tr key={p.id} className="toca" onClick={() => nav(`/produtos/${p.id}`)}>
        <td onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label={`Marcar ${p.nome}`} style={{ width: 17, height: 17, accentColor: 'var(--verde)' }} checked={marcados.includes(p.id)} onChange={() => setMarcados(marcados.includes(p.id) ? marcados.filter((x) => x !== p.id) : [...marcados, p.id])} /></td>
        <td><Link to={`/produtos/${p.id}`} onClick={(e) => e.stopPropagation()}>{p.nome}</Link>{!!p.favorito && <Star size={13} style={{ marginLeft: 5, verticalAlign: -1 }} fill="var(--sol)" color="var(--sol2)" />}{!p.ativo && <> <span className="selo">Inativo</span></>}<div className="mini fraco">Cód. {p.codigo}{p.marca && ` · ${p.marca}`}{p.exige_receita !== 'nao' && ` · ${RECEITAS[p.exige_receita as 'agronomica']}`}{p.embalagens.length > 0 && ` · Também em ${p.embalagens.map((e: Embalagem) => e.nome).join(', ')}`}</div></td>
        <td>{p.categoria}</td><td className="dir num"><Saldo p={p} /></td>{pode('produtos.ver_custo') && <td className="dir num">{reaisCusto(p.custo4)}</td>}<td className="dir num forte">{reais(p.preco)}</td>{pode('produtos.ver_custo') && <td className={`dir num ${p.preco && p.custo4 && margemDe(p.preco, p.custo4) < 0 ? 'ruim forte' : ''}`}>{p.preco && p.custo4 ? pct(Math.round(margemDe(p.preco, p.custo4) / 10) * 10) : ''}</td>}</tr>)}</tbody></table> : <Vazio>Nenhum produto encontrado.</Vazio>}</div><Paginas pagina={pag} total={q.data?.total ?? 0} tam={60} aoMudar={setPag} /></section></Estado>
    </Pagina>
  );
}

export function FichaProduto() {
  const { id } = useParams();
  const pode = usePode();
  const q = useDados<any>(`/produtos/${id}`, { manter: false });
  const [ajuste, setAjuste] = useState(false);
  const [abrir, setAbrir] = useState(false);
  const [sacos, setSacos] = useState<number | null>(1);
  const g = useGravar('Embalagem aberta para o granel.', () => setAbrir(false));
  const p = q.data;
  if (!p) return <Estado q={q}>{null}</Estado>;
  const Def = ({ n, v }: { n: string; v: ReactNode }) => (v ? <div><span className="fraco">{n}</span><span className="dir">{v}</span></div> : null);
  const nomes: Record<string, string> = { venda: 'Venda', compra: 'Compra', abertura: 'Abertura de embalagem', cancelamento: 'Venda cancelada', devolucao: 'Devolução', implantacao: 'Estoque inicial', ajuste: 'Correção', perda: 'Perda', vencido: 'Vencido', uso: 'Uso interno', inventario: 'Inventário', bonificacao: 'Bonificação', cancelamento_compra: 'Compra cancelada' };
  return (
    <Pagina titulo={<>{p.nome} {!p.ativo && <span className="selo">Inativo</span>}</>} sub={[`Código ${p.codigo}`, p.ean && `Barras ${p.ean}`, p.categoria, p.marca].filter(Boolean).join(' · ')} acoes={<>
      <button className="bt" onClick={() => imprimir(`etiquetas?ids=${p.id}`)}><Printer size={16} />Etiqueta</button>
      {pode('estoque.ajustar') && p.granel_origem_id && <button className="bt" onClick={() => setAbrir(true)}><Scissors size={16} />Abrir {p.fechado?.unidade}</button>}
      {pode('estoque.ajustar') && !!p.controla_estoque && !p.unido && <button className="bt" onClick={() => setAjuste(true)}><SlidersHorizontal size={16} />Ajustar estoque</button>}
      {pode('produtos.editar') && !p.unido && <Link className="bt pri" to={`/produtos/${p.id}/editar`}><Pencil size={16} />Alterar</Link>}</>}>
      {p.unido && <Faixa>Este cadastro foi juntado a <Link to={`/produtos/${p.unido.id}`}>{p.unido.nome}</Link>. O estoque e o histórico estão lá.</Faixa>}
      <div className="grade">
        <div className="cartao dado"><span className="fraco">Preço por {p.unidade}</span><b className="num">{reais(p.preco)}</b>{p.preco_atacado && <span className="mini fraco">{reais(p.preco_atacado)} a partir de {qtd(p.qtd_atacado)} {p.unidade}</span>}</div>
        <div className="cartao dado"><span className="fraco">Em estoque</span><b className="num"><Saldo p={p} /></b>{p.fechado ? <span className="mini fraco">mais {qtd(p.fechado.estoque)} {p.fechado.unidade} fechados de {p.fechado.nome}</span> : p.estoque_min > 0 && <span className="mini fraco">Mínimo {qtd(p.estoque_min)}</span>}</div>
        {p.custo4 !== undefined && <div className="cartao dado"><span className="fraco">Custo médio</span><b className="num">{reaisCusto(p.custo4)}</b><span className="mini fraco">Última compra {reaisCusto(p.ultimo_custo4)}</span></div>}
        {p.custo4 !== undefined && p.preco > 0 && <div className="cartao dado"><span className="fraco">Margem</span><b className={`num ${p.preco * 100 < p.custo4 ? 'ruim' : ''}`}>{pct(Math.round(margemDe(p.preco, p.custo4) / 10) * 10)}</b><span className="mini fraco">{reais(p.preco - Math.round(p.custo4 / 100))} por {p.unidade}</span></div>}
      </div>
      <div className="grade dois">
        {p.embalagens.length > 0 && <Cartao titulo="Como é vendido" dentro={false}><div className="rolagem"><table><thead><tr><th>Embalagem</th><th className="dir">Preço</th><th className="dir">Por {p.unidade}</th>{p.custo4 !== undefined && <th className="dir">Margem</th>}{!!p.controla_estoque && <th className="dir">O estoque dá</th>}<th /></tr></thead><tbody>
          {p.embalagens.map((e: Embalagem) => { const v = precoVenda({ preco: p.preco }, e, 0).preco; return <tr key={e.id}><td className="forte">{e.nome}<div className="mini fraco num">{qtd(e.fator)} {p.unidade}{e.ean && ` · Barras ${e.ean}`}</div></td><td className="dir num forte">{reais(v)}{e.preco === null && <div className="mini fraco">Proporcional</div>}</td><td className="dir num">{reais(Math.round((v * 1000) / e.fator))}</td>{p.custo4 !== undefined && <td className="dir num">{p.custo4 ? pct(Math.round(margemDe(v, Math.round((p.custo4 * e.fator) / 1000)) / 10) * 10) : ''}</td>}{!!p.controla_estoque && <td className="dir num">{Math.max(0, Math.floor(p.estoque / e.fator))} {e.unidade}</td>}<td><button className="bt p leve" aria-label={`Etiqueta de ${e.nome}`} title="Imprimir etiqueta" onClick={() => imprimir(`etiquetas?ids=${p.id}e${e.id}`)}><Printer size={15} /></button></td></tr>; })}
        </tbody></table></div></Cartao>}
        <Cartao titulo="Detalhes"><div className="lista-def"><Def n="Onde fica" v={p.local} /><Def n="Cadastros juntados aqui" v={p.unidos.length > 0 && p.unidos.map((x: any) => <div key={x.codigo}>{x.codigo} {x.nome}</div>)} /><Def n="Princípio ativo" v={p.principio_ativo} /><Def n="Registro no MAPA" v={p.registro_mapa} /><Def n="Classe" v={p.classe} /><Def n="Carência" v={p.carencia} /><Def n="Receita" v={p.exige_receita !== 'nao' && RECEITAS[p.exige_receita as 'agronomica']} /><Def n="Uso" v={p.indicacao} /><Def n="Chamar o cliente depois de" v={p.ciclo_dias && `${p.ciclo_dias} dias`} /><Def n="NCM" v={p.ncm ?? <span className="ruim">Falta preencher</span>} /><Def n="Observação" v={p.obs} />{p.granel_de.map((x: any) => <Def key={x.id} n="Vendido a granel como" v={<Link to={`/produtos/${x.id}`}>{x.nome}</Link>} />)}{p.granel_origem_id && <Def n="Vem de" v={<><Link to={`/produtos/${p.granel_origem_id}`}>{p.granel_origem}</Link> ({qtd(p.granel_fator)} {p.unidade} cada)</>} />}</div></Cartao>
        {!!p.controla_lote && <Cartao titulo="Lotes" dentro={false}>{p.lotes.length ? <table><thead><tr><th>Lote</th><th>Validade</th><th className="dir">Saldo</th></tr></thead><tbody>{p.lotes.map((l: any) => <tr key={l.id}><td>{l.lote}</td><td className="num">{l.validade ? l.validade < hojeIso() ? <span className="selo ruim">Venceu {dataBr(l.validade)}</span> : l.validade <= somaDias(hojeIso(), 60) ? <span className="selo alerta">{dataBr(l.validade)}</span> : dataBr(l.validade) : <span className="fraco">Sem validade</span>}</td><td className="dir num">{qtd(l.quantidade)}</td></tr>)}</tbody></table> : <Vazio>Sem lotes em estoque.</Vazio>}</Cartao>}
        {p.fornecedores.length > 0 && <Cartao titulo="Fornecedores" dentro={false}><table><tbody>{p.fornecedores.map((f: any) => <tr key={f.id + f.codigo}><td>{f.nome}<div className="mini fraco">Código dele: {f.codigo}</div></td><td className="num">{dataBr(f.ultima_compra)}</td><td className="dir num">{reaisCusto(f.ultimo_custo4)}</td></tr>)}</tbody></table></Cartao>}
        {p.precos.length > 0 && <Cartao titulo="Histórico de preço" dentro={false}><table><tbody>{p.precos.map((h: any, i: number) => <tr key={i}><td className="num">{dataHoraBr(h.quando)}</td><td className="num">{reais(h.de)} para <b>{reais(h.para)}</b></td><td className="mini fraco">{h.usuario}, {h.origem}</td></tr>)}</tbody></table></Cartao>}
      </div>
      <Cartao titulo="Movimentação" dentro={false}><div className="rolagem">{p.movimentos.length ? <table><thead><tr><th>Quando</th><th>O que houve</th><th>Lote</th><th>Quem</th><th className="dir">Quantidade</th><th className="dir">Saldo</th></tr></thead><tbody>{p.movimentos.map((m: any) => <tr key={m.id}><td className="num">{dataHoraBr(m.quando)}</td><td>{m.ref_tipo === 'venda' ? <Link to={`/vendas/${m.ref_id}`}>{nomes[m.tipo]} {m.ref_id}</Link> : nomes[m.tipo] ?? m.tipo}{m.obs && <div className="mini fraco">{m.obs}</div>}</td><td>{m.lote}</td><td>{m.usuario}</td><td className={`dir num ${m.quantidade < 0 ? '' : 'bom'}`}>{m.quantidade > 0 && '+'}{qtd(m.quantidade)}</td><td className="dir num forte">{qtd(m.saldo)}</td></tr>)}</tbody></table> : <Vazio>Sem movimentação.</Vazio>}</div></Cartao>
      {ajuste && <AjusteEstoque produto={p} aoFechar={() => setAjuste(false)} />}
      {abrir && <JanelaForm titulo={`Abrir ${p.fechado.nome}`} botao="Abrir" aoFechar={() => setAbrir(false)} gravando={g.isPending} aoGravar={() => g.mutate(['POST', '/estoque/abrir-saco', { produto_id: p.id, sacos }])}><div className="pilha"><p>Cada {p.fechado.unidade} vira {qtd(p.granel_fator)} {p.unidade} de granel. Na venda isso acontece sozinho quando o granel acaba.</p><Campo rotulo="Quantas embalagens"><Numero casas={0} valor={sacos} aoMudar={setSacos} /></Campo></div></JanelaForm>}
    </Pagina>
  );
}

export function FormProduto() {
  const { id } = useParams();
  const pode = usePode();
  const nav = useNavigate();
  const q = useDados<any>(id ? `/produtos/${id}` : null, { manter: false });
  const cats = useDados<any[]>('/categorias');
  const fis = useDados<any[]>('/perfis-fiscais');
  const [d, setD] = useState<any>({ nome: '', unidade: 'UN', preco: 0, custo4: 0, controla_estoque: 1, exige_receita: 'nao', origem: '0', ativo: 1, estoque_min: 0 });
  const [novaCat, setNovaCat] = useState<string | null>(null);
  useEffect(() => { if (q.data) setD(q.data); }, [q.data?.id]);
  useEffect(() => { if (!id && fis.data?.length && d.perfil_fiscal_id === undefined) setD((x: any) => ({ ...x, perfil_fiscal_id: fis.data![0].id })); }, [fis.data]);
  const m = (k: string) => (v: unknown) => setD((x: any) => ({ ...x, [k]: v }));
  const g = useGravar<{ id: number }>('Produto salvo.', (r) => nav(`/produtos/${r.id}`));
  const gc = useGravar<{ id: number }>(null, (r) => { m('categoria_id')(r.id); setNovaCat(null); });
  const buscado = useAtraso(String(d.nome ?? ''));
  const igual = useDados<any>(!id && buscado.trim().length > 3 ? `/produtos/parecido${consulta({ nome: buscado })}` : null);
  const custo = pode('produtos.ver_custo');
  const cat = cats.data?.find((c) => c.id === Number(d.categoria_id));
  const margem = d.margem ?? cat?.margem ?? null;
  const base = d.ultimo_custo4 || d.custo4;
  const sug = margem && base ? precoPorMargem(base, margem) : null;
  const trata = ['Medicamentos veterinários', 'Defensivos', 'Sementes'].includes(cat?.nome) || d.exige_receita !== 'nao';
  if (id && !q.data) return <Estado q={q}>{null}</Estado>;
  const salvar = () => {
    const c = ['codigo', 'ean', 'nome', 'categoria_id', 'marca', 'unidade', 'preco', 'preco_atacado', 'qtd_atacado', 'estoque_min', 'estoque_max', 'local', 'controla_estoque', 'controla_lote', 'fracionado', 'codigo_balanca', 'granel_origem_id', 'granel_fator', 'exige_receita', 'registro_mapa', 'principio_ativo', 'classe', 'carencia', 'indicacao', 'ciclo_dias', 'ciclo_texto', 'ncm', 'cest', 'origem', 'perfil_fiscal_id', 'favorito', 'ativo', 'obs', 'embalagens', ...(custo ? ['margem', 'custo4'] : []), ...(id ? [] : ['estoque_inicial', 'lote', 'validade'])];
    const x = Object.fromEntries(c.map((k) => [k, d[k] === '' ? null : d[k]]).filter(([, v]) => v !== undefined));
    for (const k of ['ncm', 'cest', 'ean']) if (x[k]) x[k] = String(x[k]).replace(/\D/g, '');
    for (const k of ['preco_atacado', 'qtd_atacado', 'ciclo_dias']) if (!x[k]) x[k] = null;
    if (!x.preco_atacado) x.qtd_atacado = null;
    x.embalagens = (d.embalagens ?? []).map(({ k: _k, ...e }: any) => ({ ...e, ean: e.ean ? String(e.ean).replace(/\D/g, '') : null }));
    if (!d.granel_origem_id) { x.granel_origem_id = null; x.granel_fator = null; }
    g.mutate([id ? 'PUT' : 'POST', `/produtos${id ? `/${id}` : ''}`, x]);
  };
  return (
    <Pagina titulo={id ? `Alterar ${q.data!.nome}` : 'Novo produto'} sub={!id && 'Só nome e preço são obrigatórios. O resto você completa quando puder.'}>
      <form className="pilha" onSubmit={(e) => { e.preventDefault(); salvar(); }}>
        <Cartao titulo="O básico"><div className="form">
          <Campo rotulo="Nome" classe="c8" dica="Vende em mais de um tamanho? Cadastre um só, por KG ou UN, e ponha os tamanhos em Embalagens."><Texto valor={d.nome} aoMudar={m('nome')} required autoFocus /></Campo>
          <Campo rotulo="Código de barras" classe="c4" dica="Clique aqui e passe o leitor"><Texto valor={d.ean} aoMudar={m('ean')} inputMode="numeric" onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()} /></Campo>
          <Campo rotulo="Categoria" classe="c4">{novaCat === null ? <select className="ent" value={d.categoria_id ?? ''} onChange={(e) => (e.target.value === 'nova' ? setNovaCat('') : m('categoria_id')(e.target.value ? Number(e.target.value) : null))}><option value="">Sem categoria</option>{cats.data?.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}<option value="nova">+ Criar categoria</option></select> : <div className="linha fixa"><Texto valor={novaCat} aoMudar={setNovaCat} autoFocus placeholder="Nome da categoria" /><button type="button" className="bt" disabled={!novaCat} onClick={() => gc.mutate(['POST', '/categorias', { nome: novaCat }])}>Criar</button></div>}</Campo>
          <Campo rotulo="Marca" classe="c4"><Texto valor={d.marca} aoMudar={m('marca')} /></Campo>
          <Campo rotulo="Vendido por" classe="c2"><Lista valor={d.unidade} aoMudar={(u) => setD({ ...d, unidade: u, fracionado: UNIDADES_FRACIONADAS.includes(u) ? 1 : 0 })} opcoes={UNIDADES.map((u) => [u, u])} /></Campo>
          <Campo rotulo="Código" classe="c2"><Texto valor={d.codigo} aoMudar={m('codigo')} placeholder="Automático" /></Campo>
          {custo && <Campo rotulo="Custo" classe="c3" dica={id ? 'Atualizado sozinho a cada compra' : undefined}><Numero casas={4} valor={d.custo4} aoMudar={(v) => m('custo4')(v ?? 0)} /></Campo>}
          {custo && <Campo rotulo="Margem desejada (%)" classe="c3" dica={cat?.margem ? `Categoria: ${pct(cat.margem)}` : 'Lucro sobre o preço de venda'}><Numero valor={d.margem} aoMudar={m('margem')} placeholder={cat?.margem ? String(cat.margem / 100) : ''} /></Campo>}
          <Campo rotulo="Preço de venda" classe="c3" dica={sug && sug !== d.preco ? <button type="button" className="bt p" onClick={() => m('preco')(sug)}>Usar sugestão: {reais(sug)}</button> : undefined}><Numero key={sug === d.preco ? 's' : 'n'} valor={d.preco} aoMudar={(v) => m('preco')(v ?? 0)} required /></Campo>
          <div className="c3" style={{ alignSelf: 'center' }}><Marcar valor={d.favorito} aoMudar={m('favorito')}>Mostrar na tela do caixa</Marcar></div>
        </div></Cartao>
        {!id && igual.data?.produto && <Faixa tipo="alerta">Já existe <Link to={`/produtos/${igual.data.produto.id}`}>{igual.data.produto.nome}</Link>. Se for só outro tamanho, <Link to={`/produtos/${igual.data.produto.id}/editar`}>acrescente em Embalagens</Link> desse cadastro, em vez de criar outro.</Faixa>}
        {!d.granel_origem_id && <Cartao titulo="Embalagens"><div className="pilha"><p className="fraco">Um estoque só, em {d.unidade}. Ao vender um saco, fardo ou caixa, o sistema desconta quanto tem dentro.</p><FormEmbalagens valor={d.embalagens ?? []} aoMudar={m('embalagens')} produto={d} custo4={custo ? base : undefined} /></div></Cartao>}
        <Cartao titulo="Estoque"><div className="form">
          {!id && !d.granel_origem_id && <Campo rotulo={`Quantidade atual (${d.unidade})`} classe="c3"><Numero casas={3} valor={d.estoque_inicial} aoMudar={(v) => m('estoque_inicial')(v ?? 0)} /></Campo>}
          <Campo rotulo="Avisar quando chegar em" classe="c3"><Numero casas={3} valor={d.estoque_min} aoMudar={(v) => m('estoque_min')(v ?? 0)} /></Campo>
          <Campo rotulo="Estoque máximo" classe="c3" dica="Limita a sugestão de compra"><Numero casas={3} valor={d.estoque_max} aoMudar={m('estoque_max')} /></Campo>
          <Campo rotulo="Onde fica" classe="c3"><Texto valor={d.local} aoMudar={m('local')} placeholder="Prateleira 3" /></Campo>
          <Marcar valor={d.controla_lote} aoMudar={m('controla_lote')} disabled={!!id && q.data!.estoque !== 0} dica={id && q.data!.estoque !== 0 ? 'Para mudar, o estoque precisa estar zerado.' : 'Use em vacinas, medicamentos, defensivos e sementes. Sai primeiro o que vence primeiro, e o vencido é barrado no caixa.'}>Controlar lote e validade</Marcar>
          {!id && !!d.controla_lote && !!d.estoque_inicial && <><Campo rotulo="Lote" classe="c3"><Texto valor={d.lote} aoMudar={m('lote')} required /></Campo><Campo rotulo="Validade" classe="c3"><Texto type="date" valor={d.validade} aoMudar={m('validade')} /></Campo></>}
          <Marcar valor={d.fracionado} aoMudar={m('fracionado')} dica="Permite vender 0,350 kg ou 2,5 metros.">Vender fracionado</Marcar>
          {!!d.fracionado && !!q.data?.granel_origem_id && <><Campo rotulo="Granel tirado de qual embalagem fechada?" classe="c6" dica="Quando o granel acabar, o sistema abre um saco sozinho."><Escolher url="/produtos" placeholder="Buscar o saco fechado" valor={d.granel_origem_id ? d.granel_origem ?? 'Escolhido' : null} aoEscolher={(x: any) => setD({ ...d, granel_origem_id: x?.id ?? null, granel_origem: x?.nome })} /></Campo>
            <Campo rotulo={`Cada embalagem rende (${d.unidade})`} classe="c3"><Numero casas={3} valor={d.granel_fator} aoMudar={m('granel_fator')} disabled={!d.granel_origem_id} /></Campo></>}
          {!!d.fracionado && <><Campo rotulo="Código na balança" classe="c3" dica="Para etiquetas da balança"><Texto valor={d.codigo_balanca} aoMudar={m('codigo_balanca')} inputMode="numeric" /></Campo></>}
          <Marcar valor={d.controla_estoque} aoMudar={m('controla_estoque')} dica="Desligue para serviços, como aplicação ou frete.">Controlar quantidade em estoque</Marcar>
        </div></Cartao>
        <Cartao titulo="Atacado e pós-venda"><div className="form">
          <Campo rotulo="Preço de atacado" classe="c3"><Numero valor={d.preco_atacado} aoMudar={m('preco_atacado')} /></Campo><Campo rotulo="A partir de (quantidade)" classe="c3"><Numero casas={3} valor={d.qtd_atacado} aoMudar={m('qtd_atacado')} /></Campo>
          <Campo rotulo="Chamar o cliente depois de (dias)" classe="c3"><Numero casas={0} valor={d.ciclo_dias} aoMudar={m('ciclo_dias')} /></Campo><Campo rotulo="Mensagem" classe="c3"><Texto valor={d.ciclo_texto} aoMudar={m('ciclo_texto')} placeholder="Hora de repetir a dose" /></Campo>
        </div></Cartao>
        <Cartao titulo="Receita e registro">{!trata && !d.mostrarReg ? <button type="button" className="bt" onClick={() => m('mostrarReg')(true)}>É medicamento, defensivo ou semente? Preencher</button> : <div className="form">
          <Campo rotulo="Exige receita?" classe="c6" dica="O caixa só conclui a venda com a receita informada."><Lista valor={d.exige_receita} aoMudar={(v) => setD({ ...d, exige_receita: v, ...(v !== 'nao' && (!id || !q.data!.estoque) ? { controla_lote: 1 } : {}) })} opcoes={Object.entries(RECEITAS)} /></Campo>
          <Campo rotulo="Registro no MAPA" classe="c3"><Texto valor={d.registro_mapa} aoMudar={m('registro_mapa')} /></Campo><Campo rotulo="Classe" classe="c3"><Texto valor={d.classe} aoMudar={m('classe')} placeholder="Toxicológica" /></Campo>
          <Campo rotulo="Princípio ativo" classe="c6"><Texto valor={d.principio_ativo} aoMudar={m('principio_ativo')} /></Campo><Campo rotulo="Carência" classe="c6" dica="Aparece para o vendedor na hora da venda"><Texto valor={d.carencia} aoMudar={m('carencia')} placeholder="Carne: 28 dias. Leite: 7 dias" /></Campo>
          <Campo rotulo="Indicação e modo de uso (da bula)"><textarea className="ent" value={d.indicacao ?? ''} onChange={(e) => m('indicacao')(e.target.value)} /></Campo>
        </div>}</Cartao>
        <Cartao titulo="Nota fiscal"><div className="form">
          <Campo rotulo="NCM" classe="c3" dica="8 números. Está na nota do fornecedor."><Texto valor={d.ncm} aoMudar={m('ncm')} inputMode="numeric" /></Campo><Campo rotulo="CEST" classe="c3"><Texto valor={d.cest} aoMudar={m('cest')} inputMode="numeric" /></Campo>
          <Campo rotulo="Grupo de tributação" classe="c6" dica="Os grupos são definidos com o contador em Configurações."><Lista vazio="Escolher" valor={d.perfil_fiscal_id} aoMudar={(v) => m('perfil_fiscal_id')(v ? Number(v) : null)} opcoes={(fis.data ?? []).map((f) => [f.id, f.nome])} /></Campo>
          <Campo rotulo="Origem" classe="c6"><Lista valor={d.origem} aoMudar={m('origem')} opcoes={[['0', 'Nacional'], ['1', 'Importado direto'], ['2', 'Importado, comprado no Brasil'], ['3', 'Nacional, importação entre 40% e 70%'], ['4', 'Nacional, processo produtivo básico'], ['5', 'Nacional, importação até 40%'], ['6', 'Importado direto, sem similar'], ['7', 'Importado sem similar, comprado no Brasil'], ['8', 'Nacional, importação acima de 70%']]} /></Campo>
          <div className="c6" style={{ alignSelf: 'end', paddingBottom: 9 }}><Marcar valor={d.ativo} aoMudar={m('ativo')}>Produto ativo</Marcar></div>
          <Campo rotulo="Observação interna"><Texto valor={d.obs} aoMudar={m('obs')} /></Campo>
        </div></Cartao>
        <div className="linha" style={{ justifyContent: 'flex-end' }}><button type="button" className="bt" onClick={() => nav(-1)}>Voltar</button><button className="bt pri" disabled={g.isPending}>{g.isPending ? 'Salvando…' : 'Salvar produto'}</button></div>
      </form>
    </Pagina>
  );
}

export function Promocoes() {
  const q = useDados<any[]>('/promocoes');
  const cats = useDados<any[]>('/categorias');
  const vazio = { nome: '', alvo: 'produto', produto: null as any, categoria_id: '', tipo: 'percentual', valor: null as number | null, inicio: hojeIso(), fim: somaDias(hojeIso(), 7) };
  const [d, setD] = useState<typeof vazio | null>(null);
  const g = useGravar('Promoção salva.', () => setD(null));
  const h = hojeIso();
  return (
    <Pagina titulo="Promoções" sub="O caixa aplica o menor preço sozinho enquanto a promoção estiver valendo." acoes={<button className="bt pri" onClick={() => setD(vazio)}><Plus size={17} />Nova promoção</button>}>
      <Estado q={q}><section className="cartao rolagem">{q.data?.length ? <table><thead><tr><th>Promoção</th><th>Vale para</th><th>Desconto</th><th>Período</th><th /></tr></thead><tbody>{q.data.map((p) => <tr key={p.id}><td className="forte">{p.nome}</td><td>{p.produto ?? `Categoria ${p.categoria}`}</td><td className="num">{p.tipo === 'preco' ? <>{reais(p.valor)} <s className="fraco">{reais(p.preco)}</s></> : pct(p.valor)}</td><td className="num">{dataBr(p.inicio)} a {dataBr(p.fim)} {p.fim < h ? <span className="selo">Encerrada</span> : p.inicio > h ? <span className="selo info">Agendada</span> : <span className="selo bom">Valendo</span>}</td><td className="dir"><button className="bt p leve" aria-label={`Excluir ${p.nome}`} onClick={() => confirm(`Excluir a promoção “${p.nome}”?`) && g.mutate(['DELETE', `/promocoes/${p.id}`])}><Trash2 size={16} /></button></td></tr>)}</tbody></table> : <Vazio>Nenhuma promoção. Que tal uma para os produtos perto de vencer?</Vazio>}</section></Estado>
      {d && <JanelaForm titulo="Nova promoção" aoFechar={() => setD(null)} gravando={g.isPending} aoGravar={() => { if (d.alvo === 'produto' ? !d.produto : !d.categoria_id) return avisarErro('Escolha o produto ou a categoria.'); g.mutate(['POST', '/promocoes', { nome: d.nome, produto_id: d.alvo === 'produto' ? d.produto.id : null, categoria_id: d.alvo === 'categoria' ? Number(d.categoria_id) : null, tipo: d.tipo, valor: d.valor ?? 0, inicio: d.inicio, fim: d.fim }]); }}><div className="form">
        <Campo rotulo="Nome"><Texto valor={d.nome} aoMudar={(nome) => setD({ ...d, nome })} required placeholder="Semana do vermífugo" /></Campo>
        <div><Segmento valor={d.alvo as 'produto'} aoMudar={(alvo) => setD({ ...d, alvo, tipo: 'percentual' })} opcoes={[['produto', 'Um produto'], ['categoria' as 'produto', 'Categoria inteira']]} /></div>
        {d.alvo === 'produto' ? <Campo rotulo="Produto"><Escolher url="/produtos" placeholder="Buscar produto" valor={d.produto?.nome} aoEscolher={(produto) => setD({ ...d, produto })} detalhe={(x: any) => reais(x.preco)} /></Campo> : <Campo rotulo="Categoria"><Lista vazio="Escolher" valor={d.categoria_id} aoMudar={(categoria_id) => setD({ ...d, categoria_id })} opcoes={(cats.data ?? []).map((c) => [c.id, c.nome])} /></Campo>}
        <Campo rotulo="Tipo" classe="c6"><Lista valor={d.tipo} aoMudar={(tipo) => setD({ ...d, tipo })} opcoes={d.alvo === 'produto' ? [['percentual', 'Desconto em %'], ['preco', 'Preço especial']] : [['percentual', 'Desconto em %']]} /></Campo><Campo rotulo={d.tipo === 'preco' ? 'Preço' : 'Desconto (%)'} classe="c6"><Numero valor={d.valor} aoMudar={(valor) => setD({ ...d, valor })} required /></Campo>
        <Campo rotulo="Início" classe="c6"><Texto type="date" valor={d.inicio} aoMudar={(inicio) => setD({ ...d, inicio })} /></Campo><Campo rotulo="Fim" classe="c6"><Texto type="date" valor={d.fim} aoMudar={(fim) => setD({ ...d, fim })} /></Campo>
      </div></JanelaForm>}
    </Pagina>
  );
}

/* ---------- Importar planilha (migração do MaxData ou de outro sistema) ---------- */
type CampoImp = { k: string; nome: string; pistas: string[]; ler?: (s: string) => unknown };
const data = (s: string) => { const m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(s.trim()); return m ? `${m[3]}-${m[2]}-${m[1]}` : /^\d{4}-\d{2}-\d{2}/.test(s.trim()) ? s.trim().slice(0, 10) : null; };
const digitos = (s: string) => s.replace(/\D/g, '') || null;
const IMPORTAR: Record<'produtos' | 'clientes', CampoImp[]> = {
  produtos: [
    { k: 'codigo', nome: 'Código', pistas: ['codigo', 'cod', 'codigo interno', 'referencia', 'id'] }, { k: 'ean', nome: 'Código de barras', pistas: ['ean', 'gtin', 'codigo de barras', 'cod barras', 'codbarras', 'barras'], ler: digitos },
    { k: 'nome', nome: 'Nome (obrigatório)', pistas: ['nome', 'descricao', 'produto', 'descricao produto'] }, { k: 'categoria', nome: 'Categoria', pistas: ['categoria', 'grupo', 'secao', 'departamento'] }, { k: 'marca', nome: 'Marca', pistas: ['marca', 'fabricante'] },
    { k: 'unidade', nome: 'Unidade', pistas: ['unidade', 'un', 'und', 'unid'] }, { k: 'preco', nome: 'Preço de venda', pistas: ['preco', 'preco venda', 'preco de venda', 'venda', 'valor venda', 'vlr venda'], ler: lerReais }, { k: 'custo4', nome: 'Custo', pistas: ['custo', 'preco custo', 'preco de custo', 'valor custo', 'custo medio'], ler: lerCusto },
    { k: 'estoque', nome: 'Estoque', pistas: ['estoque', 'saldo', 'quantidade', 'qtd', 'estoque atual'], ler: (s) => Math.max(0, lerQtd(s) ?? 0) }, { k: 'estoque_min', nome: 'Estoque mínimo', pistas: ['estoque minimo', 'minimo', 'est min'], ler: lerQtd }, { k: 'ncm', nome: 'NCM', pistas: ['ncm'], ler: (s) => digitos(s)?.padStart(8, '0') ?? null }, { k: 'cest', nome: 'CEST', pistas: ['cest'], ler: digitos },
    { k: 'local', nome: 'Localização', pistas: ['local', 'localizacao', 'prateleira'] }, { k: 'lote', nome: 'Lote', pistas: ['lote'] }, { k: 'validade', nome: 'Validade', pistas: ['validade', 'vencimento'], ler: data }, { k: 'registro_mapa', nome: 'Registro MAPA', pistas: ['mapa', 'registro mapa', 'registro'] },
  ],
  clientes: [
    { k: 'nome', nome: 'Nome (obrigatório)', pistas: ['nome', 'razao social', 'cliente', 'razao'] }, { k: 'apelido', nome: 'Apelido ou fantasia', pistas: ['fantasia', 'nome fantasia', 'apelido'] }, { k: 'doc', nome: 'CPF ou CNPJ', pistas: ['cpf', 'cnpj', 'cpf cnpj', 'documento', 'cnpj cpf'] }, { k: 'ie', nome: 'Inscrição estadual', pistas: ['ie', 'inscricao estadual'] },
    { k: 'telefone', nome: 'Telefone', pistas: ['telefone', 'celular', 'whatsapp', 'fone'] }, { k: 'email', nome: 'E-mail', pistas: ['email', 'e mail'] }, { k: 'cep', nome: 'CEP', pistas: ['cep'] }, { k: 'logradouro', nome: 'Endereço', pistas: ['endereco', 'logradouro', 'rua'] }, { k: 'numero', nome: 'Número', pistas: ['numero', 'num', 'nro'] }, { k: 'bairro', nome: 'Bairro', pistas: ['bairro'] }, { k: 'municipio', nome: 'Cidade', pistas: ['cidade', 'municipio'] },
    { k: 'uf', nome: 'UF', pistas: ['uf', 'estado'], ler: (s) => s.trim().toUpperCase().slice(0, 2) || null }, { k: 'propriedade', nome: 'Fazenda', pistas: ['fazenda', 'propriedade', 'sitio'] }, { k: 'limite', nome: 'Limite de crédito', pistas: ['limite', 'limite credito', 'limite de credito'], ler: lerReais }, { k: 'saldo', nome: 'Saldo devedor', pistas: ['saldo', 'saldo devedor', 'devedor', 'debito'], ler: (s) => Math.max(0, lerReais(s) ?? 0) || null }, { k: 'obs', nome: 'Observação', pistas: ['obs', 'observacao', 'observacoes'] },
  ],
};
export function ImportarPlanilha({ tipo }: { tipo: 'produtos' | 'clientes' }) {
  const campos = IMPORTAR[tipo];
  const nav = useNavigate();
  const [tab, setTab] = useState<string[][] | null>(null);
  const [mapa, setMapa] = useState<Record<string, number>>({});
  const [r, setR] = useState<{ novos: number; atualizados: number; erros: { linha: number; erro: string }[] } | null>(null);
  const [indo, setIndo] = useState(false);
  const abrir = async (f?: File) => {
    if (!f) return;
    if (/\.xlsx?$/i.test(f.name)) return avisarErro('Abra a planilha no Excel e use “Salvar como CSV”. Depois escolha o arquivo .csv aqui.');
    const t = lerCsv(await lerTexto(f));
    if (t.length < 2) return avisarErro('O arquivo está vazio.');
    const cab = t[0]!.map(normalizaCabecalho);
    setTab(t); setR(null);
    setMapa(Object.fromEntries(campos.map((c) => [c.k, cab.findIndex((x) => c.pistas.includes(x))])));
  };
  const linhas = () => tab!.slice(1).map((l) => Object.fromEntries(campos.filter((c) => mapa[c.k]! >= 0).map((c) => { const s = (l[mapa[c.k]!] ?? '').trim(); return [c.k, s ? (c.ler ? c.ler(s) : s) : null]; }).filter(([, v]) => v !== null)));
  const enviar = async (simular: boolean) => {
    if (mapa.nome! < 0) return avisarErro('Diga qual coluna tem o nome.');
    setIndo(true);
    try {
      const x = await api('POST', `/${tipo}/importar`, { simular, linhas: linhas() });
      if (simular) setR(x);
      else { avisar(`${x.novos} cadastrados, ${x.atualizados} já existiam.`); const rep = tipo === 'produtos' ? await pegar<any[]>('/produtos/repetidos') : []; nav(rep.length ? '/produtos/repetidos' : `/${tipo}`); }
    } catch (e) { avisarErro(e); } finally { setIndo(false); }
  };
  return (
    <Pagina titulo={`Importar ${tipo}`} sub="Traga os cadastros do MaxData ou de outro sistema. Exporte de lá em planilha e salve como CSV.">
      <Cartao titulo="1. Escolha o arquivo"><div className="linha"><input type="file" accept=".csv,.txt,.xlsx,.xls" className="ent" style={{ maxWidth: 420 }} aria-label="Arquivo CSV" onChange={(e) => void abrir(e.target.files?.[0])} /><button className="bt" onClick={() => baixarArquivo(`modelo-${tipo}.csv`, paraCsv([campos.map((c) => c.nome.replace(' (obrigatório)', ''))]))}>Baixar modelo</button></div></Cartao>
      {tab && <><Cartao titulo={`2. Confira as colunas (${tab.length - 1} linhas)`}><div className="form">{campos.map((c) => <Campo key={c.k} rotulo={c.nome} classe="c4" dica={mapa[c.k]! >= 0 && <>Exemplo: {tab[1]![mapa[c.k]!] || 'vazio'}</>}><Lista vazio="Não importar" valor={mapa[c.k]! >= 0 ? mapa[c.k]! : ''} aoMudar={(v) => { setMapa({ ...mapa, [c.k]: v === '' ? -1 : Number(v) }); setR(null); }} opcoes={tab[0]!.map((h, i) => [i, h || `Coluna ${i + 1}`])} /></Campo>)}</div></Cartao>
        <Cartao titulo="3. Teste e importe"><div className="pilha"><p className="fraco">O teste mostra o resultado sem gravar nada.</p>{r && <><Faixa tipo={r.erros.length ? 'alerta' : 'bom'}>{r.novos} novos, {r.atualizados} já existentes {tipo === 'produtos' ? '(serão atualizados, sem mexer no estoque)' : '(serão mantidos como estão)'}, {r.erros.length} com erro.</Faixa>{r.erros.length > 0 && <div className="rolagem" style={{ maxHeight: 240 }}><table><tbody>{r.erros.slice(0, 200).map((e) => <tr key={e.linha + e.erro}><td>Linha {e.linha}</td><td>{e.erro}</td></tr>)}</tbody></table></div>}</>}
          <div className="linha"><button className="bt" disabled={indo} onClick={() => void enviar(true)}>Testar</button><button className="bt pri" disabled={indo || !r || r.novos + r.atualizados === 0} onClick={() => void enviar(false)}>{indo ? 'Aguarde…' : r?.erros.length ? 'Importar as linhas sem erro' : 'Importar'}</button></div></div></Cartao></>}
    </Pagina>
  );
}
