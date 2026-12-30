import { CLASSES } from '../../../shared/reforma.ts';
import { CalendarRange, Combine, Pencil, Plus, Printer, Scissors, SlidersHorizontal, Star, Tag, Trash2, Upload, Power } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { dataBr, dataHoraBr, margemDe, pct, precoPorMargem, qtd, reais, reaisCusto, somaDias } from '../../../shared/numeros.ts';
import { type Embalagem, precoVenda, RECEITAS, textoTrava, UNIDADES, UNIDADES_FRACIONADAS } from '../../../shared/regras.ts';
import { avisar, avisarErro, Campo, CampoBusca, Cartao, Escolher, Estado, Faixa, hojeIso, JanelaForm, Lista, Marcar, Numero, Pagina, Paginas, Segmento, Tabela, Texto, useAtraso, useDados, useGravar, Vazio } from '../componentes/base.tsx';
import { consulta, imprimir } from '../lib/api.ts';
import { usePode, useSessao } from '../lib/sessao.tsx';
import { EfeitoPromo, PrecoMargem, TravarDesconto } from '../componentes/preco.tsx';
import { FormEmbalagens } from '../componentes/embalagens.tsx';
import { AjusteEstoque } from './Estoque.tsx';
import { NOME_MOV } from './Movimentacao.tsx';

/** O que dá para vender: o que já foi vendido e espera o caixa não conta. */
const Saldo = ({ p }: { p: any }) => {
  if (!p.controla_estoque) return <span className="fraco">Não controla</span>;
  const n = p.estoque - (p.reservado ?? 0);
  return <><span className={n <= 0 ? 'ruim forte' : n <= p.estoque_min ? 'alerta forte' : ''}>{qtd(n)} {p.unidade}</span>{p.reservado > 0 && <div className="mini fraco num">{qtd(p.reservado)} esperando o caixa</div>}</>;
};

export function Produtos() {
  const pode = usePode();
  const nav = useNavigate();
  const [ps, setPs] = useSearchParams();
  const filtro = ps.get('filtro') ?? '';
  const [t, setT] = useState(ps.get('q') ?? '');
  const cat = ps.get('categoria') ?? '';
  const pag = Number(ps.get('pagina')) || 1;
  /** Busca, filtros e página ficam no endereço: ao voltar de um produto, a lista está como estava. */
  const muda1 = (x: Record<string, string>) => setPs((a) => { const n = new URLSearchParams(a); n.delete('pagina'); for (const [k, v] of Object.entries(x)) if (v) n.set(k, v); else n.delete(k); return n; }, { replace: true });
  const busca = useAtraso(t), naUrl = ps.get('q') ?? '', posta = useRef(naUrl);
  useEffect(() => { if (busca !== posta.current) { posta.current = busca; muda1({ q: busca }); } }, [busca]);
  useEffect(() => { if (naUrl !== posta.current) { posta.current = naUrl; setT(naUrl); } }, [naUrl]);
  const [marcados, setMarcados] = useState<number[]>([]);
  const [rapido, setRapido] = useState<any>(null);
  const muda = pode('produtos.preco');
  const cats = useDados<any[]>('/categorias');
  const q = useDados<{ total: number; itens: any[] }>(`/produtos${consulta({ q: busca, categoria: cat, filtro, pagina: pag, inativos: filtro === 'inativos' ? 1 : '' })}`);
  return (
    <Pagina titulo="Produtos" sub={q.data && `${q.data.total} ${q.data.total === 1 ? 'produto' : 'produtos'}`} acoes={<>
      {marcados.length > 0 && <button className="bt" onClick={() => imprimir(`etiquetas?ids=${marcados.join(',')}`)}><Printer size={16} />Etiquetas ({marcados.length})</button>}
      {pode('produtos.editar') && marcados.length > 1 && <Link className="bt" to={`/produtos/juntar?ids=${marcados.join(',')}`}><Combine size={16} />Juntar cadastros ({marcados.length})</Link>}
      {pode('produtos.editar') && !marcados.length && <Link className="bt" to="/produtos/repetidos"><Combine size={16} />Repetidos</Link>}
      {pode('produtos.editar') && <><Link className="bt" to="/produtos/importar"><Upload size={16} />{pode('dados.exportar') ? 'Importar ou exportar' : 'Importar planilha'}</Link><Link className="bt pri" to="/produtos/novo"><Plus size={17} />Novo produto</Link></>}</>}>
      <div className="linha"><CampoBusca valor={t} aoMudar={setT} placeholder="Nome, código, marca ou princípio ativo" />
        <div style={{ width: 210 }}><Lista aria-label="Categoria" vazio="Todas as categorias" valor={cat} aoMudar={(categoria) => muda1({ categoria: String(categoria) })} opcoes={(cats.data ?? []).map((c) => [c.id, c.nome])} /></div>
        <div style={{ width: 230 }}><Lista aria-label="Filtro" vazio="Todos" valor={filtro} aoMudar={(v) => muda1({ filtro: String(v) })} opcoes={[['baixo', 'Estoque baixo'], ['zerado', 'Sem estoque'], ['receita', 'Exigem receita'], ['sem_fiscal', 'Faltam dados da nota'], ['sem_preco', 'Sem preço'], ['fracionados', 'Venda fracionada autorizada'], ['inativos', 'Desativados']]} /></div></div>
      <Estado q={q}><section className="cartao">{q.data?.itens.length ? <Tabela><table><thead><tr><th style={{ width: 36 }}><span hidden>Marcar</span></th><th>Produto</th><th>Categoria</th><th className="dir">Estoque</th>{pode('produtos.ver_custo') && <th className="dir">Custo</th>}<th className="dir">Preço</th>{pode('produtos.ver_custo') && <th className="dir">Margem</th>}{muda && <th><span hidden>Alterar</span></th>}</tr></thead><tbody>{q.data.itens.map((p) => <tr key={p.id} className="toca" onClick={() => nav(`/produtos/${p.id}`)}>
        <td onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label={`Marcar ${p.nome}`} style={{ width: 17, height: 17, accentColor: 'var(--verde)' }} checked={marcados.includes(p.id)} onChange={() => setMarcados(marcados.includes(p.id) ? marcados.filter((x) => x !== p.id) : [...marcados, p.id])} /></td>
        <td><Link to={`/produtos/${p.id}`} onClick={(e) => e.stopPropagation()}>{p.nome}</Link>{!!p.favorito && <Star size={13} style={{ marginLeft: 5, verticalAlign: -1 }} fill="var(--sol)" color="var(--sol2)" />}{!p.ativo && <> <span className="selo">Desativado</span></>}{(p.desconto_max !== null || !!p.preco_min) && <> <span className="selo info" title={textoTrava(p, reais)}>{p.desconto_max === 0 ? 'Sem desconto' : 'Desconto travado'}</span></>}<div className="mini fraco">Cód. {p.codigo}{p.marca && ` · ${p.marca}`}{p.exige_receita !== 'nao' && ` · ${RECEITAS[p.exige_receita as 'agronomica']}`}{p.embalagens.length > 0 && ` · Também em ${p.embalagens.map((e: Embalagem) => e.nome).join(', ')}`}</div>{p.indicacao && <div className="mini fraco descricao">{p.indicacao}</div>}</td>
        <td>{p.categoria}</td><td className="dir num"><Saldo p={p} /></td>{pode('produtos.ver_custo') && <td className="dir num">{reaisCusto(p.custo4)}</td>}<td className="dir num forte">{reais(p.preco)}</td>{pode('produtos.ver_custo') && <td className={`dir num ${p.preco && p.custo4 && margemDe(p.preco, p.custo4) < 0 ? 'ruim forte' : ''}`}>{p.preco && p.custo4 ? pct(Math.round(margemDe(p.preco, p.custo4) / 10) * 10) : ''}</td>}{muda && <td className="dir" onClick={(e) => e.stopPropagation()}><button className="bt p" aria-label={`Alterar preço e descrição de ${p.nome}`} onClick={() => setRapido(p)}><Pencil size={15} />Alterar</button></td>}</tr>)}</tbody></table></Tabela> : <Vazio>Nenhum produto encontrado.</Vazio>}<Paginas pagina={pag} total={q.data?.total ?? 0} tam={60} aoMudar={(n) => muda1({ pagina: n > 1 ? String(n) : '' })} /></section></Estado>
      {rapido && <MudarRapido p={rapido} aoFechar={() => setRapido(null)} />}
    </Pagina>
  );
}

/** Ativo ou desativado, dentro das telas de alterar. Só vale ao salvar. */
function Situacao({ p, ativo, aoMudar }: { p: any; ativo: boolean; aoMudar: (v: boolean) => void }) {
  return <Campo rotulo="Situação do produto"><div className="pilha" style={{ gap: 8 }}>
    <div><Segmento valor={ativo ? 'sim' : 'nao'} aoMudar={(v) => aoMudar(v === 'sim')} opcoes={[['sim', 'Ativo'], ['nao', 'Desativado']]} /></div>
    {!ativo && <Faixa tipo="alerta">{p.ativo ? 'Ao salvar, ele sai' : 'Ele está fora'} da venda, da contagem e das listas. O histórico fica guardado, e dá para ativar de novo pelo filtro “Desativados”.{!!p.controla_estoque && p.estoque !== 0 && ` Ainda há ${qtd(p.estoque)} ${p.unidade} no estoque.`}</Faixa>}
    {ativo && !p.ativo && <Faixa>Ao salvar, ele volta para a venda e para as listas.</Faixa>}
  </div></Campo>;
}

/** O que mais muda no dia a dia, sem abrir o cadastro inteiro. */
function MudarRapido({ p, aoFechar }: { p: any; aoFechar: () => void }) {
  const { eu } = useSessao();
  const pode = usePode();
  const [ativo, setAtivo] = useState(!!p.ativo);
  const [d, setD] = useState({ nome: p.nome as string, indicacao: (p.indicacao ?? '') as string, preco: p.preco as number | null, atacado: p.preco_atacado as number | null, desconto_max: (p.desconto_max ?? null) as number | null, preco_min: (p.preco_min ?? null) as number | null });
  const embs = p.embalagens.filter((e: Embalagem) => e.preco !== null);
  const [pe, setPe] = useState<Record<number, number | null>>({});
  const g = useGravar(ativo === !!p.ativo ? 'Produto alterado.' : ativo ? 'Produto ativo de novo.' : 'Produto desativado. Ele fica no filtro “Desativados”.', aoFechar);
  const custo = p.custo4 ?? 0;
  return <JanelaForm titulo="Alterar preço e descrição" aoFechar={aoFechar} gravando={g.isPending} aoGravar={() => { if (!d.preco) return avisarErro('Informe o valor de venda.'); g.mutate(['POST', `/produtos/${p.id}/rapido`, { ...(ativo === !!p.ativo ? {} : { ativo }), nome: d.nome, indicacao: d.indicacao, preco: d.preco, preco_atacado: d.atacado || null, desconto_max: d.desconto_max, preco_min: d.preco_min, embalagens: Object.entries(pe).filter(([, v]) => v).map(([id, preco]) => ({ id: Number(id), preco })) }]); }}>
    <div className="form">
      <Campo rotulo="Nome do produto"><Texto valor={d.nome} aoMudar={(nome) => setD({ ...d, nome })} required minLength={2} /></Campo>
      <Campo rotulo="Descrição" dica="Aparece na lista e na hora de vender. Ex.: indicação e modo de uso."><textarea className="ent" value={d.indicacao} onChange={(e) => setD({ ...d, indicacao: e.target.value })} /></Campo>
      <PrecoMargem rotulo={`Valor de venda por ${p.unidade}`} classe="c6" preco={d.preco ?? 0} custo4={custo} aoMudar={(preco) => setD({ ...d, preco })} minima={eu.config.margem_minima} unidade={p.unidade} dica={d.preco !== p.preco && <span className="num">Era {reais(p.preco)}</span>} />
      {!!p.preco_atacado && <Campo rotulo={`Atacado, a partir de ${qtd(p.qtd_atacado)} ${p.unidade}`}><Numero valor={d.atacado} aoMudar={(atacado) => setD({ ...d, atacado })} /></Campo>}
      {embs.map((e: Embalagem) => <PrecoMargem key={e.id} rotulo={e.nome} classe="c6" preco={pe[e.id] ?? e.preco!} custo4={Math.round((custo * e.fator) / 1000)} aoMudar={(v) => setPe({ ...pe, [e.id]: v })} minima={eu.config.margem_minima} unidade={e.unidade} />)}
      <TravarDesconto max={d.desconto_max} minimo={d.preco_min} unidade={p.unidade} aoMudar={(x) => setD({ ...d, ...x })} />
      {embs.length > 0 && <p className="fraco mini">Cada embalagem tem o próprio preço: confira todas.</p>}
      {pode('produtos.editar') && !p.unido_id && <Situacao p={p} ativo={ativo} aoMudar={setAtivo} />}
    </div>
  </JanelaForm>;
}

export function FichaProduto() {
  const { id } = useParams();
  const pode = usePode();
  const q = useDados<any>(`/produtos/${id}`, { manter: false });
  const [ajuste, setAjuste] = useState(false);
  const [rapido, setRapido] = useState(false);
  const [abrir, setAbrir] = useState(false);
  const [sacos, setSacos] = useState<number | null>(1);
  const g = useGravar('Embalagem aberta para o granel.', () => setAbrir(false));
  const [desativar, setDesativar] = useState(false);
  const at = useGravar(null, () => { setDesativar(false); avisar(q.data?.ativo ? 'Produto desativado.' : 'Produto ativo de novo.'); });
  const p = q.data;
  if (!p) return <Estado q={q}>{null}</Estado>;
  const Def = ({ n, v }: { n: string; v: ReactNode }) => (v ? <div><span className="fraco">{n}</span><span className="dir">{v}</span></div> : null);
  return (
    <Pagina voltar titulo={<>{p.nome} {!p.ativo && <span className="selo">Desativado</span>}</>} sub={[`Código ${p.codigo}`, p.ean && `Barras ${p.ean}`, p.categoria, p.marca].filter(Boolean).join(' · ')} acoes={<>
      <button className="bt" onClick={() => imprimir(`etiquetas?ids=${p.id}`)}><Printer size={16} />Etiqueta</button>
      <Link className="bt" to={`/produtos/${p.id}/movimentacao`}><CalendarRange size={16} />Movimentação</Link>
      {pode('estoque.ajustar') && p.granel_origem_id && <button className="bt" onClick={() => setAbrir(true)}><Scissors size={16} />Abrir {p.fechado?.unidade}</button>}
      {pode('estoque.ajustar') && !!p.controla_estoque && !p.unido && <button className="bt" onClick={() => setAjuste(true)}><SlidersHorizontal size={16} />Ajustar estoque</button>}
      {pode('produtos.editar') && !p.unido && <button className="bt" disabled={at.isPending} onClick={() => (p.ativo ? setDesativar(true) : at.mutate(['POST', `/produtos/${p.id}/ativo`, { ativo: true }]))}><Power size={16} />{p.ativo ? 'Desativar' : 'Reativar'}</button>}
      {pode('produtos.preco') && !p.unido && <button className="bt" onClick={() => setRapido(true)}><Tag size={16} />Preço e descrição</button>}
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
          {p.embalagens.map((e: Embalagem) => { const v = precoVenda({ preco: p.preco }, e, 0).preco; return <tr key={e.id}><td className="forte">{e.nome}<div className="mini fraco num">{qtd(e.fator)} {p.unidade}{e.ean && ` · Barras ${e.ean}`}</div></td><td className="dir num forte">{reais(v)}{e.preco === null && <div className="mini fraco">Proporcional</div>}</td><td className="dir num">{reais(Math.round((v * 1000) / e.fator))}</td>{p.custo4 !== undefined && <td className="dir num">{p.custo4 ? pct(Math.round(margemDe(v, Math.round((p.custo4 * e.fator) / 1000)) / 10) * 10) : ''}</td>}{!!p.controla_estoque && <td className="dir num">{Math.max(0, Math.floor((p.estoque - (p.reservado ?? 0)) / e.fator))} {e.unidade}</td>}<td><button className="bt p leve" aria-label={`Etiqueta de ${e.nome}`} title="Imprimir etiqueta" onClick={() => imprimir(`etiquetas?ids=${p.id}e${e.id}`)}><Printer size={15} /></button></td></tr>; })}
        </tbody></table></div></Cartao>}
        <Cartao titulo="Detalhes"><div className="lista-def"><Def n="Onde fica" v={p.local} /><Def n="Desconto" v={(p.desconto_max !== null || !!p.preco_min) && `Travado: ${textoTrava(p, reais)}`} /><Def n="Venda fracionada" v={p.fracionado ? 'Autorizada' : 'Não autorizada'} /><Def n="Cadastros juntados aqui" v={p.unidos.length > 0 && p.unidos.map((x: any) => <div key={x.codigo}>{x.codigo} {x.nome}</div>)} /><Def n="Princípio ativo" v={p.principio_ativo} /><Def n="Registro no MAPA" v={p.registro_mapa} /><Def n="Classe" v={p.classe} /><Def n="Carência" v={p.carencia} /><Def n="Receita" v={p.exige_receita !== 'nao' && RECEITAS[p.exige_receita as 'agronomica']} /><Def n="Descrição" v={p.indicacao} /><Def n="Chamar o cliente depois de" v={p.ciclo_dias && `${p.ciclo_dias} dias`} /><Def n="NCM" v={p.ncm ?? <span className="ruim">Falta preencher</span>} /><Def n="Observação" v={p.obs} />{p.granel_de.map((x: any) => <Def key={x.id} n="Vendido a granel como" v={<Link to={`/produtos/${x.id}`}>{x.nome}</Link>} />)}{p.granel_origem_id && <Def n="Vem de" v={<><Link to={`/produtos/${p.granel_origem_id}`}>{p.granel_origem}</Link> ({qtd(p.granel_fator)} {p.unidade} cada)</>} />}</div></Cartao>
        {!!p.controla_lote && <Cartao titulo="Lotes" dentro={false}>{p.lotes.length ? <table><thead><tr><th>Lote</th><th>Validade</th><th className="dir">Saldo</th></tr></thead><tbody>{p.lotes.map((l: any) => <tr key={l.id}><td>{l.lote}</td><td className="num">{l.validade ? l.validade < hojeIso() ? <span className="selo ruim">Venceu {dataBr(l.validade)}</span> : l.validade <= somaDias(hojeIso(), 60) ? <span className="selo alerta">{dataBr(l.validade)}</span> : dataBr(l.validade) : <span className="fraco">Sem validade</span>}</td><td className="dir num">{qtd(l.quantidade)}</td></tr>)}</tbody></table> : <Vazio>Sem lotes em estoque.</Vazio>}</Cartao>}
        {p.fornecedores.length > 0 && <Cartao titulo="Fornecedores" dentro={false}><table><tbody>{p.fornecedores.map((f: any) => <tr key={f.id + f.codigo}><td>{f.nome}<div className="mini fraco">Código dele: {f.codigo}</div></td><td className="num">{dataBr(f.ultima_compra)}</td><td className="dir num">{reaisCusto(f.ultimo_custo4)}</td></tr>)}</tbody></table></Cartao>}
        {p.precos.length > 0 && <Cartao titulo="Histórico de preço" dentro={false}><table><tbody>{p.precos.map((h: any, i: number) => <tr key={i}><td className="num">{dataHoraBr(h.quando)}</td><td className="num">{reais(h.de)} para <b>{reais(h.para)}</b></td><td className="mini fraco">{h.usuario}, {h.origem}</td></tr>)}</tbody></table></Cartao>}
      </div>
      <Cartao titulo="Últimas movimentações" dentro={false} acoes={<Link className="bt p" to={`/produtos/${p.id}/movimentacao`}><CalendarRange size={15} />Escolher período</Link>}><div className="rolagem">{p.movimentos.length ? <table><thead><tr><th>Quando</th><th>O que houve</th><th>Lote</th><th>Quem</th><th className="dir">Quantidade</th><th className="dir">Saldo</th></tr></thead><tbody>{p.movimentos.map((m: any) => <tr key={m.id}><td className="num">{dataHoraBr(m.quando)}</td><td>{m.ref_tipo === 'venda' ? <Link to={`/vendas/${m.ref_id}`}>{NOME_MOV[m.tipo]} {m.ref_id}</Link> : NOME_MOV[m.tipo] ?? m.tipo}{m.obs && <div className="mini fraco">{m.obs}</div>}</td><td>{m.lote}</td><td>{m.usuario}</td><td className={`dir num ${m.quantidade < 0 ? '' : 'bom'}`}>{m.quantidade > 0 && '+'}{qtd(m.quantidade)}</td><td className="dir num forte">{qtd(m.saldo)}</td></tr>)}</tbody></table> : <Vazio>Sem movimentação.</Vazio>}</div></Cartao>
      {!p.ativo && !p.unido && <Faixa tipo="alerta">Este produto está desativado: não aparece na venda nem nas listas.</Faixa>}
      {desativar && <JanelaForm titulo={`Desativar ${p.nome}`} botao="Desativar" perigo aoFechar={() => setDesativar(false)} gravando={at.isPending} aoGravar={() => at.mutate(['POST', `/produtos/${p.id}/ativo`, { ativo: false }])}><div className="pilha"><p>Ele sai da venda, da contagem e das listas. O histórico e os relatórios ficam. Você pode reativar quando quiser, pelo filtro “Desativados”.</p>{!!p.controla_estoque && p.estoque !== 0 && <Faixa tipo="alerta">Ainda há {qtd(p.estoque)} {p.unidade} no estoque. Se a mercadoria não existe mais, ajuste o estoque antes.</Faixa>}{p.granel_de.length > 0 && <Faixa tipo="alerta">Ele abastece o granel de {p.granel_de.map((x: any) => x.nome).join(', ')}.</Faixa>}</div></JanelaForm>}
      {rapido && <MudarRapido p={p} aoFechar={() => setRapido(false)} />}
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
  const inicial = useRef<any>(null);
  useEffect(() => { if (q.data) { inicial.current = q.data; setD(q.data); } }, [q.data?.id]);
  const sujo = id ? !!inicial.current && JSON.stringify(d) !== JSON.stringify(inicial.current) : !!String(d.nome ?? '').trim();
  useEffect(() => { if (!id && fis.data?.length && d.perfil_fiscal_id === undefined) setD((x: any) => ({ ...x, perfil_fiscal_id: fis.data![0].id })); }, [fis.data]);
  const m = (k: string) => (v: unknown) => setD((x: any) => ({ ...x, [k]: v }));
  const g = useGravar<{ id: number }>('Produto salvo.', (r) => nav(`/produtos/${r.id}`));
  const gc = useGravar<{ id: number }>(null, (r) => { m('categoria_id')(r.id); setNovaCat(null); });
  const buscado = useAtraso(String(d.nome ?? ''));
  const igual = useDados<any>(!id && buscado.trim().length > 3 ? `/produtos/parecido${consulta({ nome: buscado })}` : null);
  const custo = pode('produtos.ver_custo');
  const { eu } = useSessao();
  const cat = cats.data?.find((c) => c.id === Number(d.categoria_id));
  const margem = d.margem ?? cat?.margem ?? null;
  const base = d.ultimo_custo4 || d.custo4;
  const sug = margem && base ? precoPorMargem(base, margem) : null;
  const trata = ['Medicamentos veterinários', 'Defensivos', 'Sementes'].includes(cat?.nome) || d.exige_receita !== 'nao';
  if (id && !q.data) return <Estado q={q}>{null}</Estado>;
  const salvar = () => {
    const c = ['codigo', 'ean', 'nome', 'categoria_id', 'marca', 'unidade', 'preco', 'preco_atacado', 'qtd_atacado', 'desconto_max', 'preco_min', 'estoque_min', 'estoque_max', 'local', 'controla_estoque', 'controla_lote', 'fracionado', 'codigo_balanca', 'granel_origem_id', 'granel_fator', 'exige_receita', 'registro_mapa', 'principio_ativo', 'classe', 'carencia', 'indicacao', 'ciclo_dias', 'ciclo_texto', 'ncm', 'cest', 'origem', 'perfil_fiscal_id', 'ibscbs_classificacao', 'favorito', 'ativo', 'obs', 'embalagens', ...(custo ? ['margem', 'custo4'] : []), ...(id ? [] : ['estoque_inicial', 'lote', 'validade'])];
    const x = Object.fromEntries(c.map((k) => [k, d[k] === '' ? null : d[k]]).filter(([, v]) => v !== undefined));
    for (const k of ['ncm', 'cest', 'ean']) if (x[k]) x[k] = String(x[k]).replace(/\D/g, '');
    for (const k of ['preco_atacado', 'qtd_atacado', 'ciclo_dias']) if (!x[k]) x[k] = null;
    if (!x.preco_atacado) x.qtd_atacado = null;
    x.embalagens = (d.embalagens ?? []).map(({ k: _k, ...e }: any) => ({ ...e, ean: e.ean ? String(e.ean).replace(/\D/g, '') : null }));
    if (!d.granel_origem_id) { x.granel_origem_id = null; x.granel_fator = null; }
    g.mutate([id ? 'PUT' : 'POST', `/produtos${id ? `/${id}` : ''}`, x]);
  };
  return (
    <Pagina voltar={id ? `/produtos/${id}` : true} sujo={sujo} titulo={id ? `Alterar ${q.data!.nome}` : 'Novo produto'} sub={!id && 'Só nome e preço são obrigatórios. O resto você completa quando puder.'}>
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
          {custo && base > 0 ? <PrecoMargem preco={d.preco ?? 0} custo4={base} aoMudar={(v) => m('preco')(v ?? 0)} minima={eu.config.margem_minima} unidade={d.unidade} dica={sug && sug !== d.preco ? <button type="button" className="bt p" onClick={() => m('preco')(sug)}>Usar sugestão: {reais(sug)}</button> : undefined} /> : <Campo rotulo="Preço de venda" classe="c3" dica={sug && sug !== d.preco ? <button type="button" className="bt p" onClick={() => m('preco')(sug)}>Usar sugestão: {reais(sug)}</button> : undefined}><Numero key={sug === d.preco ? 's' : 'n'} valor={d.preco} aoMudar={(v) => m('preco')(v ?? 0)} required /></Campo>}
          <div className="c3" style={{ alignSelf: 'center' }}><Marcar valor={d.favorito} aoMudar={m('favorito')}>Mostrar na tela do caixa</Marcar></div>
          <TravarDesconto max={d.desconto_max ?? null} minimo={d.preco_min ?? null} unidade={d.unidade} aoMudar={(x) => setD({ ...d, ...x })} />
          {id && !q.data!.unido_id && <Situacao p={q.data} ativo={!!d.ativo} aoMudar={(v) => m('ativo')(v ? 1 : 0)} />}
        </div></Cartao>
        {!!d.nome && !d.preco && <Faixa tipo="alerta">Sem preço de venda, este produto não pode ser vendido. Se for definir depois, pode salvar assim mesmo.</Faixa>}
        {!id && igual.data?.produto && <Faixa tipo="alerta">Já existe <Link to={`/produtos/${igual.data.produto.id}`}>{igual.data.produto.nome}</Link>. Se for só outro tamanho, <Link to={`/produtos/${igual.data.produto.id}/editar`}>acrescente em Embalagens</Link> desse cadastro, em vez de criar outro.</Faixa>}
        {!d.granel_origem_id && <Cartao titulo="Embalagens"><div className="pilha"><p className="fraco">Um estoque só, em {d.unidade}. Ao vender um saco, fardo ou caixa, o sistema desconta quanto tem dentro.</p><FormEmbalagens valor={d.embalagens ?? []} aoMudar={m('embalagens')} produto={d} custo4={custo ? base : undefined} /></div></Cartao>}
        <Cartao titulo="Estoque"><div className="form">
          {!id && !d.granel_origem_id && <Campo rotulo={`Quantidade atual (${d.unidade})`} classe="c3"><Numero casas={3} valor={d.estoque_inicial} aoMudar={(v) => m('estoque_inicial')(v ?? 0)} /></Campo>}
          <Campo rotulo="Avisar quando chegar em" classe="c3"><Numero casas={3} valor={d.estoque_min} aoMudar={(v) => m('estoque_min')(v ?? 0)} /></Campo>
          <Campo rotulo="Estoque máximo" classe="c3" dica="Limita a sugestão de compra"><Numero casas={3} valor={d.estoque_max} aoMudar={m('estoque_max')} /></Campo>
          <Campo rotulo="Onde fica" classe="c3"><Texto valor={d.local} aoMudar={m('local')} placeholder="Prateleira 3" /></Campo>
          <Marcar valor={d.controla_lote} aoMudar={m('controla_lote')} disabled={!!id && q.data!.estoque !== 0} dica={id && q.data!.estoque !== 0 ? 'Para mudar, o estoque precisa estar zerado.' : 'Use em vacinas, medicamentos, defensivos e sementes. Sai primeiro o que vence primeiro, e o vencido é barrado no caixa.'}>Controlar lote e validade</Marcar>
          {!id && !!d.controla_lote && !!d.estoque_inicial && <><Campo rotulo="Lote" classe="c3"><Texto valor={d.lote} aoMudar={m('lote')} required /></Campo><Campo rotulo="Validade" classe="c3"><Texto type="date" valor={d.validade} aoMudar={m('validade')} /></Campo></>}
          <Marcar valor={d.fracionado} aoMudar={m('fracionado')} dica="Marcado: pode vender 0,2 kg (200 g), 0,5 kg, 0,8 kg ou 2,5 metros. Desmarcado: só quantidade inteira.">Autorizar venda fracionada deste produto</Marcar>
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
          <Campo rotulo="Descrição (indicação e modo de uso)"><textarea className="ent" value={d.indicacao ?? ''} onChange={(e) => m('indicacao')(e.target.value)} /></Campo>
        </div>}</Cartao>
        <Cartao titulo="Nota fiscal"><div className="form">
          <Campo rotulo="NCM" classe="c3" dica="8 números. Está na nota do fornecedor."><Texto valor={d.ncm} aoMudar={m('ncm')} inputMode="numeric" /></Campo><Campo rotulo="CEST" classe="c3"><Texto valor={d.cest} aoMudar={m('cest')} inputMode="numeric" /></Campo>
          <Campo rotulo="IBS e CBS" classe="c6" dica="Ração, vacina e remédio de cão, gato e outros animais domésticos não têm a redução."><Lista vazio="Do grupo de tributação" valor={d.ibscbs_classificacao} aoMudar={(v) => m('ibscbs_classificacao')(v || null)} opcoes={Object.entries(CLASSES).map(([k, c]) => [k, c.nome])} /></Campo>
          <Campo rotulo="Grupo de tributação" classe="c6" dica="Os grupos são definidos com o contador em Configurações."><Lista vazio="Escolher" valor={d.perfil_fiscal_id} aoMudar={(v) => m('perfil_fiscal_id')(v ? Number(v) : null)} opcoes={(fis.data ?? []).map((f) => [f.id, f.nome])} /></Campo>
          <Campo rotulo="Origem" classe="c6"><Lista valor={d.origem} aoMudar={m('origem')} opcoes={[['0', 'Nacional'], ['1', 'Importado direto'], ['2', 'Importado, comprado no Brasil'], ['3', 'Nacional, importação entre 40% e 70%'], ['4', 'Nacional, processo produtivo básico'], ['5', 'Nacional, importação até 40%'], ['6', 'Importado direto, sem similar'], ['7', 'Importado sem similar, comprado no Brasil'], ['8', 'Nacional, importação acima de 70%']]} /></Campo>
          <Campo rotulo="Observação interna"><Texto valor={d.obs} aoMudar={m('obs')} /></Campo>
        </div></Cartao>
        <div className="linha" style={{ justifyContent: 'flex-end' }}><button type="button" className="bt" onClick={() => { if (!sujo || confirm('Sair sem salvar o que você mudou?')) nav(id ? `/produtos/${id}` : '/produtos'); }}>Voltar</button><button className="bt pri" disabled={g.isPending}>{g.isPending ? 'Salvando…' : 'Salvar produto'}</button></div>
      </form>
    </Pagina>
  );
}

export function Promocoes() {
  const pode = usePode();
  const q = useDados<any[]>('/promocoes');
  const cats = useDados<any[]>('/categorias');
  const vazio = { nome: '', alvo: 'produto', produto: null as any, categoria_id: '', tipo: 'percentual', valor: null as number | null, inicio: hojeIso(), fim: somaDias(hojeIso(), 7) };
  const [d, setD] = useState<typeof vazio | null>(null);
  const g = useGravar('Promoção salva.', () => setD(null));
  const h = hojeIso();
  return (
    <Pagina voltar="/produtos" titulo="Promoções" sub="O caixa aplica o menor preço sozinho enquanto a promoção estiver valendo." acoes={<>{pode('produtos.ver_custo') && <Link className="bt" to="/avisos-preco?ver=parados">Produtos parados</Link>}<button className="bt pri" onClick={() => setD(vazio)}><Plus size={17} />Nova promoção</button></>}>
      <Estado q={q}><section className="cartao rolagem">{q.data?.length ? <table><thead><tr><th>Promoção</th><th>Vale para</th><th>Desconto</th><th>Período</th><th /></tr></thead><tbody>{q.data.map((p) => <tr key={p.id}><td className="forte">{p.nome}</td><td>{p.produto ?? `Categoria ${p.categoria}`}</td><td className="num">{p.tipo === 'preco' ? <>{reais(p.valor)} <s className="fraco">{reais(p.preco)}</s></> : pct(p.valor)}</td><td className="num">{dataBr(p.inicio)} a {dataBr(p.fim)} {p.fim < h ? <span className="selo">Encerrada</span> : p.inicio > h ? <span className="selo info">Agendada</span> : <span className="selo bom">Valendo</span>}</td><td className="dir"><button className="bt p leve" aria-label={`Excluir ${p.nome}`} onClick={() => confirm(`Excluir a promoção “${p.nome}”?`) && g.mutate(['DELETE', `/promocoes/${p.id}`])}><Trash2 size={16} /></button></td></tr>)}</tbody></table> : <Vazio>Nenhuma promoção. Que tal uma para os produtos perto de vencer?</Vazio>}</section></Estado>
      {d && <JanelaForm titulo="Nova promoção" aoFechar={() => setD(null)} gravando={g.isPending} aoGravar={() => { if (d.alvo === 'produto' ? !d.produto : !d.categoria_id) return avisarErro('Escolha o produto ou a categoria.'); g.mutate(['POST', '/promocoes', { nome: d.nome, produto_id: d.alvo === 'produto' ? d.produto.id : null, categoria_id: d.alvo === 'categoria' ? Number(d.categoria_id) : null, tipo: d.tipo, valor: d.valor ?? 0, inicio: d.inicio, fim: d.fim }]); }}><div className="form">
        <Campo rotulo="Nome"><Texto valor={d.nome} aoMudar={(nome) => setD({ ...d, nome })} required placeholder="Semana do vermífugo" /></Campo>
        <div><Segmento valor={d.alvo as 'produto'} aoMudar={(alvo) => setD({ ...d, alvo, tipo: 'percentual' })} opcoes={[['produto', 'Um produto'], ['categoria' as 'produto', 'Categoria inteira']]} /></div>
        {d.alvo === 'produto' ? <Campo rotulo="Produto"><Escolher url="/produtos" placeholder="Buscar produto" valor={d.produto?.nome} aoEscolher={(produto) => setD({ ...d, produto })} detalhe={(x: any) => reais(x.preco)} /></Campo> : <Campo rotulo="Categoria"><Lista vazio="Escolher" valor={d.categoria_id} aoMudar={(categoria_id) => setD({ ...d, categoria_id })} opcoes={(cats.data ?? []).map((c) => [c.id, c.nome])} /></Campo>}
        <Campo rotulo="Tipo" classe="c6"><Lista valor={d.tipo} aoMudar={(tipo) => setD({ ...d, tipo })} opcoes={d.alvo === 'produto' ? [['percentual', 'Desconto em %'], ['preco', 'Preço especial']] : [['percentual', 'Desconto em %']]} /></Campo><Campo rotulo={d.tipo === 'preco' ? 'Preço' : 'Desconto (%)'} classe="c6"><Numero valor={d.valor} aoMudar={(valor) => setD({ ...d, valor })} required /></Campo>
        {d.alvo === 'produto' && d.produto && <EfeitoPromo p={d.produto} tipo={d.tipo} valor={d.valor} />}
        <Campo rotulo="Início" classe="c6"><Texto type="date" valor={d.inicio} aoMudar={(inicio) => setD({ ...d, inicio })} /></Campo><Campo rotulo="Fim" classe="c6"><Texto type="date" valor={d.fim} aoMudar={(fim) => setD({ ...d, fim })} /></Campo>
      </div></JanelaForm>}
    </Pagina>
  );
}
