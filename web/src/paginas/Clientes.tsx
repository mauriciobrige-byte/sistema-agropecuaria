import { PixAutomatico } from '../componentes/pix.tsx';
import { Check, HandCoins, MessageCircle, Plus, Printer, ScanBarcode, Upload, X } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { formataDoc, formataFone, linkWhats, UFS } from '../../../shared/documentos.ts';
import { dataBr, dataHoraBr, qtd, reais } from '../../../shared/numeros.ts';
import { type Forma, nomeForma } from '../../../shared/regras.ts';
import { avisarErro, Campo, CampoBusca, Cartao, Estado, Faixa, hojeIso, JanelaForm, Lista, Marcar, Numero, Pagina, Paginas, Segmento, Selo, Texto, useAtraso, useDados, useGravar, Vazio } from '../componentes/base.tsx';
import { consulta, imprimir } from '../lib/api.ts';
import { usePode, useSessao } from '../lib/sessao.tsx';
import { GerarBoletos, VerBoleto } from './Boletos.tsx';
import { CreditoCliente } from './Credito.tsx';
import { AbrirCaixa } from './Pdv.tsx';

export function Clientes() {
  const pode = usePode();
  const nav = useNavigate();
  const [ps, setPs] = useSearchParams();
  const filtro = (ps.get('filtro') ?? '') as '' | 'devendo' | 'vencido';
  const ve = pode('clientes.ver_fiado') || pode('clientes.receber');
  const [t, setT] = useState('');
  const [pag, setPag] = useState(1);
  const [novo, setNovo] = useState(false);
  const q = useDados<{ total: number; itens: any[] }>(`/clientes${consulta({ q: useAtraso(t), filtro, pagina: pag })}`);
  return (
    <Pagina titulo={ve ? 'Clientes e contas' : 'Clientes'} acoes={pode('clientes.editar') && <><Link className="bt" to="/clientes/importar"><Upload size={16} />{pode('dados.exportar') ? 'Importar ou exportar' : 'Importar planilha'}</Link><button className="bt pri" onClick={() => setNovo(true)}><Plus size={17} />Novo cliente</button></>}>
      <div className="linha"><CampoBusca valor={t} aoMudar={(v) => { setT(v); setPag(1); }} placeholder="Nome, telefone, CPF ou fazenda" />{ve && <Segmento valor={filtro} aoMudar={(f) => { setPs(f ? { filtro: f } : {}); setPag(1); }} opcoes={[['', 'Todos'], ['devendo', 'Devendo'], ['vencido', 'Vencidos']]} />}</div>
      <Estado q={q}><section className="cartao"><div className="rolagem">{q.data?.itens.length ? <table><thead><tr><th>Cliente</th><th>Telefone</th><th>Cidade</th>{ve && <><th className="dir">Limite</th><th className="dir">Deve</th><th className="dir">Vencido</th></>}</tr></thead><tbody>{q.data.itens.map((c) => <tr key={c.id} className="toca" onClick={() => nav(`/clientes/${c.id}`)}><td><Link to={`/clientes/${c.id}`} onClick={(e) => e.stopPropagation()}>{c.nome}</Link>{!!c.bloqueado && <> <span className="selo ruim">Bloqueado</span></>}{c.propriedade && <div className="mini fraco">{c.propriedade}</div>}</td><td className="num">{formataFone(c.telefone)}</td><td>{c.municipio}{c.uf && `/${c.uf}`}</td>{ve && <><td className="dir num">{c.limite ? reais(c.limite) : <span className="fraco">Só à vista</span>}</td><td className="dir num">{c.devendo ? reais(c.devendo) : ''}</td><td className="dir num forte ruim">{c.vencido ? reais(c.vencido) : ''}</td></>}</tr>)}</tbody></table> : <Vazio>Nenhum cliente encontrado.</Vazio>}</div><Paginas pagina={pag} total={q.data?.total ?? 0} tam={60} aoMudar={setPag} /></section></Estado>
      {novo && <FormCliente aoFechar={() => setNovo(false)} aoSalvar={(id) => nav(`/clientes/${id}`)} />}
    </Pagina>
  );
}

export function FormCliente({ cliente, aoFechar, aoSalvar }: { cliente?: any; aoFechar: () => void; aoSalvar: (id: number, nome: string) => void }) {
  const pode = usePode();
  const [d, setD] = useState<any>(cliente ?? { nome: '', indicador_ie: '9', limite: 0, prazo_dias: 30, bloqueado: 0 });
  const [mais, setMais] = useState(!!cliente);
  const m = (k: string) => (v: unknown) => setD({ ...d, [k]: v });
  const g = useGravar<{ id: number }>('Cliente salvo.', (r) => aoSalvar(r.id, d.nome));
  const campos = ['nome', 'apelido', 'doc', 'ie', 'indicador_ie', 'telefone', 'email', 'cep', 'logradouro', 'numero', 'complemento', 'bairro', 'municipio', 'uf', 'propriedade', 'atividade', 'autorizados', 'produtor_adiado', 'obs', 'nascimento', ...(pode('clientes.limite') ? ['limite', 'prazo_dias', 'bloqueado'] : [])];
  return (
    <JanelaForm titulo={cliente ? 'Alterar cliente' : 'Novo cliente'} tam="g" aoFechar={aoFechar} gravando={g.isPending} aoGravar={() => g.mutate([cliente ? 'PUT' : 'POST', `/clientes${cliente ? `/${cliente.id}` : ''}`, Object.fromEntries(campos.map((k) => [k, d[k] === '' ? null : d[k]]).filter(([, v]) => v !== undefined))])}>
      <div className="form">
        <Campo rotulo="Nome ou razão social" classe="c8"><Texto valor={d.nome} aoMudar={m('nome')} required autoFocus /></Campo>
        <Campo rotulo="WhatsApp" classe="c4"><Texto valor={d.telefone} aoMudar={m('telefone')} inputMode="tel" /></Campo>
        <Campo rotulo="CPF ou CNPJ" classe="c4"><Texto valor={d.doc} aoMudar={m('doc')} /></Campo>
        <Campo rotulo="Fazenda ou propriedade" classe="c4"><Texto valor={d.propriedade} aoMudar={m('propriedade')} /></Campo>
        <Campo rotulo="O que cria ou planta" classe="c4"><Texto valor={d.atividade} aoMudar={m('atividade')} placeholder="Gado de leite, soja, pet" /></Campo>
        {pode('clientes.limite') && <><Campo rotulo="Limite para comprar a prazo" classe="c4" dica="Zero: só compra à vista"><Numero valor={d.limite} aoMudar={(v) => m('limite')(v ?? 0)} /></Campo><Campo rotulo="Prazo em dias" classe="c4"><Numero casas={0} valor={d.prazo_dias} aoMudar={(v) => m('prazo_dias')(v ?? 0)} /></Campo><div className="c4" style={{ alignSelf: 'end', paddingBottom: 9 }}><Marcar valor={d.bloqueado} aoMudar={m('bloqueado')}>Bloquear venda a prazo</Marcar></div></>}
        {!mais ? <button type="button" className="bt" onClick={() => setMais(true)}>Endereço e dados para NF-e</button> : <>
          <Campo rotulo="Quem pode retirar em nome dele"><Texto valor={d.autorizados} aoMudar={m('autorizados')} placeholder="Marcos (capataz), Jonas" /></Campo>
          <Campo rotulo="CEP" classe="c3"><Texto valor={d.cep} aoMudar={m('cep')} inputMode="numeric" /></Campo><Campo rotulo="Rua, estrada ou rodovia" classe="c6"><Texto valor={d.logradouro} aoMudar={m('logradouro')} /></Campo><Campo rotulo="Número ou km" classe="c3"><Texto valor={d.numero} aoMudar={m('numero')} /></Campo>
          <Campo rotulo="Bairro ou zona" classe="c4"><Texto valor={d.bairro} aoMudar={m('bairro')} /></Campo><Campo rotulo="Cidade" classe="c5"><Texto valor={d.municipio} aoMudar={m('municipio')} /></Campo><Campo rotulo="UF" classe="c3"><Lista vazio="UF" valor={d.uf} aoMudar={m('uf')} opcoes={UFS.map((u) => [u, u])} /></Campo>
          <Campo rotulo="Situação no ICMS" classe="c5"><Lista valor={d.indicador_ie} aoMudar={m('indicador_ie')} opcoes={[['9', 'Não contribuinte'], ['1', 'Contribuinte (tem IE)'], ['2', 'Contribuinte isento']]} /></Campo><Campo rotulo="Inscrição estadual" classe="c4"><Texto valor={d.ie} aoMudar={m('ie')} /></Campo><Campo rotulo="Aniversário" classe="c3"><Texto type="date" valor={d.nascimento} aoMudar={m('nascimento')} /></Campo>
          <Campo rotulo="E-mail" classe="c6"><Texto type="email" valor={d.email} aoMudar={m('email')} /></Campo><Campo rotulo="Apelido" classe="c6"><Texto valor={d.apelido} aoMudar={m('apelido')} /></Campo>
          <Marcar valor={!!d.produtor_adiado} aoMudar={m('produtor_adiado')} dica="Confirme com o contador. Nos insumos agropecuários, o IBS e a CBS ficam adiados na nota (LC 214, art. 138). Só vale se a loja paga IBS e CBS pelo regime regular.">Produtor rural que não é contribuinte de IBS e CBS</Marcar>
          <Campo rotulo="Observações"><textarea className="ent" value={d.obs ?? ''} onChange={(e) => m('obs')(e.target.value)} /></Campo>
        </>}
      </div>
    </JanelaForm>
  );
}

export function FichaCliente() {
  const { id } = useParams();
  const { eu } = useSessao();
  const pode = usePode();
  const q = useDados<any>(`/clientes/${id}`, { manter: false });
  const [tela, setTela] = useState<null | 'editar' | 'receber' | 'boleto'>(null);
  const [ver, setVer] = useState<number | null>(null);
  const bols = useDados<any[]>(pode('clientes.receber') ? `/boletos?cliente=${id}` : null, { manter: false });
  const c = q.data;
  if (!c) return <Estado q={q}>{null}</Estado>;
  const ve = !!c.situacao;
  const s = c.situacao ?? { devendo: 0, juros: 0, vencido: 0, maior_atraso: 0, disponivel: 0, limite: 0, credito: 0, titulos: [] };
  const cobranca = `Olá, ${c.nome.split(' ')[0]}! Aqui é da ${eu.config.empresa.nome}. Sua conta está em ${reais(s.devendo + s.juros)}${s.vencido ? `, sendo ${reais(s.vencido)} já vencidos` : ''}.\n${s.titulos.map((t: any) => `Venc. ${dataBr(t.vencimento)}: ${reais(t.saldo + t.juros)}`).join('\n')}${eu.config.vendas.pix_chave ? `\n\nPix: ${eu.config.vendas.pix_chave}` : ''}`;
  return (
    <Pagina titulo={<>{c.nome} {!!c.bloqueado && <span className="selo ruim">Prazo bloqueado</span>}</>} sub={[c.propriedade, c.atividade, formataFone(c.telefone), formataDoc(c.doc)].filter(Boolean).join(' · ')} acoes={<>
      {c.telefone && <a className="bt" target="_blank" rel="noreferrer" href={linkWhats(c.telefone, s.devendo ? cobranca : `Olá, ${c.nome.split(' ')[0]}!`)}><MessageCircle size={16} />{s.devendo ? 'Enviar extrato' : 'WhatsApp'}</a>}
      {s.devendo > 0 && <button className="bt" onClick={() => imprimir(`extrato/${c.id}`)}><Printer size={16} />Extrato</button>}
      {pode('clientes.editar') && <button className="bt" onClick={() => setTela('editar')}>Alterar</button>}
      {pode('clientes.receber') && s.titulos.some((t: any) => !t.boleto) && <button className="bt" onClick={() => setTela('boleto')}><ScanBarcode size={16} />Gerar boleto</button>}
      {pode('clientes.receber') && s.devendo > 0 && <button className="bt pri" onClick={() => setTela('receber')}><HandCoins size={17} />Receber</button>}
    </>}>
      {ve && <div className="grade">
        <div className="cartao dado"><span className="fraco">Deve hoje</span><b className="num">{reais(s.devendo + s.juros)}</b>{s.juros > 0 && <span className="mini fraco">inclui {reais(s.juros)} de juros e multa</span>}</div>
        <div className="cartao dado"><span className="fraco">Vencido</span><b className={`num ${s.vencido ? 'ruim' : ''}`}>{reais(s.vencido)}</b>{s.maior_atraso > 0 && <span className="mini fraco">{s.maior_atraso} dias de atraso</span>}</div>
        <div className="cartao dado"><span className="fraco">Limite livre</span><b className="num">{reais(s.disponivel)}</b><span className="mini fraco">de {reais(s.limite)}</span></div>
        {s.credito > 0 && <div className="cartao dado"><span className="fraco">Crédito a favor</span><b className="num bom">{reais(s.credito)}</b><span className="mini fraco">de trocas e devoluções</span></div>}
      </div>}
      {c.obs && <Faixa>{c.obs}</Faixa>}
      {ve && pode('clientes.limite') && <CreditoCliente id={c.id} />}
      <div className="grade dois">
        {ve && <Cartao titulo="Contas em aberto" dentro={false}>{s.titulos.length ? <div className="rolagem"><table><thead><tr><th>Vencimento</th><th>Origem</th><th className="dir">Saldo</th><th className="dir">Juros</th></tr></thead><tbody>{s.titulos.map((t: any) => <tr key={t.id}><td className={`num ${t.atraso ? 'ruim forte' : ''}`}>{dataBr(t.vencimento)}</td><td>{t.venda_id ? <Link to={`/vendas/${t.venda_id}`}>{t.descricao}</Link> : t.descricao} {t.parcela && <span className="fraco">{t.parcela}</span>}{t.boleto && <div><button className="bt leve p" style={{ marginLeft: -10 }} onClick={() => setVer(bols.data?.find((b) => b.titulo_id === t.id)?.id ?? null)}><ScanBarcode size={14} />Ver boleto</button></div>}</td><td className="dir num">{reais(t.saldo)}</td><td className="dir num">{t.juros ? reais(t.juros) : ''}</td></tr>)}</tbody></table></div> : <Vazio>Não deve nada.</Vazio>}</Cartao>}
        <Cartao titulo="Costuma comprar" dentro={false}>{c.mais_comprados.length ? <div className="rolagem"><table><thead><tr><th>Produto</th><th className="dir">Vezes</th><th className="dir">Última</th></tr></thead><tbody>{c.mais_comprados.map((p: any) => <tr key={p.produto_id}><td><Link to={`/produtos/${p.produto_id}`}>{p.nome}</Link><div className="mini fraco num">{qtd(p.quantidade)} {p.unidade} no total</div></td><td className="dir num">{p.vezes}</td><td className="dir num">{dataBr(p.ultima)}</td></tr>)}</tbody></table></div> : <Vazio>Ainda não comprou.</Vazio>}</Cartao>
        <Cartao titulo={pode('vendas.ver_todas') ? 'Últimas compras' : 'Compras que você atendeu'} dentro={false}>{c.vendas.length ? <div className="rolagem" style={{ maxHeight: 380, overflowY: 'auto' }}><table><tbody>{c.vendas.map((v: any) => <tr key={v.id}><td><Link to={`/vendas/${v.id}`}>Venda {v.id}</Link>{v.retirado_por && <div className="mini fraco">Retirado por {v.retirado_por}</div>}</td><td className="num">{dataHoraBr(v.concluida_em)}</td><td className="dir num">{v.status === 'cancelada' ? <Selo s="cancelada" /> : reais(v.total - v.devolvido)}</td></tr>)}</tbody></table></div> : <Vazio>Ainda não comprou.</Vazio>}</Cartao>
        {ve && <Cartao titulo="Pagamentos recebidos" dentro={false}>{c.recebimentos.length ? <table><tbody>{c.recebimentos.map((r: any) => <tr key={r.id}><td className="num">{dataHoraBr(r.quando)}</td><td>{nomeForma(r.forma)}</td><td className="dir num">{reais(r.valor)}</td><td className="dir"><button className="bt p leve" onClick={() => imprimir(`recibo/${r.id}`)}><Printer size={15} />Recibo</button></td></tr>)}</tbody></table> : <Vazio>Nenhum pagamento de conta ainda.</Vazio>}</Cartao>}
      </div>
      {tela === 'editar' && <FormCliente cliente={c} aoFechar={() => setTela(null)} aoSalvar={() => setTela(null)} />}
      {tela === 'boleto' && <GerarBoletos filtro={`cliente=${c.id}`} aoFechar={() => setTela(null)} />}
      {ver && <VerBoleto id={ver} aoFechar={() => setVer(null)} />}
      {tela === 'receber' && <Receber c={c} aoFechar={() => setTela(null)} />}
    </Pagina>
  );
}

/** `titulos`: recebe só essas contas. Sem isso, quita da mais antiga para a mais nova. */
export function Receber({ c, titulos, aoFechar }: { c: any; titulos?: number[]; aoFechar: () => void }) {
  const s = c.situacao;
  const [semJuros, setSem] = useState(false);
  const divida = s.devendo + (semJuros ? 0 : s.juros);
  const [v, setV] = useState<number | null>(null);
  const [forma, setForma] = useState<Forma>('dinheiro');
  const [caixa, setCaixa] = useState(false);
  const cx = useDados<any>('/caixa');
  const valor = v ?? divida;
  const { eu } = useSessao();
  const auto = eu.config.pix_automatico && forma === 'pix';
  const [chave] = useState(() => `receber-${c.id}-${Date.now()}`);
  const [caiu, setCaiu] = useState<{ id: number; valor: number } | null>(null);
  const gravar = (pix_id = auto && caiu && caiu.valor === valor ? caiu.id : undefined) => { if (cx.data && !cx.data.aberto) return setCaixa(true); if (valor > divida) return avisarErro(`A dívida é de ${reais(divida)}.`); g.mutate(['POST', `/clientes/${c.id}/receber`, { valor, forma, dispensar_juros: semJuros, pix_id, titulos }]); };
  const g = useGravar<any>('Pagamento recebido.', (r) => { imprimir(`recibo/${r.id}`); aoFechar(); });
  if (caixa) return <AbrirCaixa aoFechar={() => setCaixa(false)} aoAbrir={() => { void cx.refetch(); setCaixa(false); }} />;
  return (
    <JanelaForm titulo={`Receber de ${c.nome}`} aoFechar={aoFechar} gravando={g.isPending} espera={auto && cx.data?.aberto && caiu?.valor !== valor && !g.isPending ? 'Esperando o Pix…' : undefined} extra={auto && cx.data?.aberto && caiu?.valor !== valor && <button type="button" className="bt leve" disabled={g.isPending} onClick={() => gravar()}>Receber sem a confirmação</button>} botao={`Receber ${reais(valor)}`} aoGravar={() => gravar()}>
      <div className="pilha">
        <div className="lista-def num"><div><span>Compras em aberto</span><span>{reais(s.devendo)}</span></div>{s.juros > 0 && <div><span>Juros e multa por atraso</span><span>{semJuros ? <s>{reais(s.juros)}</s> : reais(s.juros)}</span></div>}<div className="total"><span>Total</span><span>{reais(divida)}</span></div></div>
        <Campo rotulo="Valor recebido" dica={titulos ? 'Pode ser parcial. Vale só para este boleto.' : 'Pode ser parcial. Quita primeiro as contas mais antigas.'}><Numero key={String(semJuros)} valor={valor} aoMudar={(x) => setV(x ?? 0)} className="grande" autoFocus /></Campo>
        <Campo rotulo="Forma"><Lista valor={forma} aoMudar={(x) => setForma(x as Forma)} opcoes={(['dinheiro', 'pix', 'debito', 'credito', 'cheque', 'transferencia'] as const).map((f) => [f, nomeForma(f)])} /></Campo>
        {auto && cx.data?.aberto && valor > 0 && valor <= divida && <PixAutomatico valor={valor} chave={chave} gerarSozinho={v === null} aoPago={(id) => { setCaiu({ id, valor }); gravar(id); }} />}
        {s.juros > 0 && <Marcar valor={semJuros} aoMudar={(x) => { setSem(x); setV(null); }}>Dispensar juros e multa</Marcar>}
        {!titulos && s.titulos.some((t: any) => t.boleto === 'registrado') && <p className="fraco mini">Se o cliente já pagou o boleto no banco, não receba aqui: abra o boleto e use Dar baixa.</p>}
        {valor < divida && <p className="fraco">Vai continuar devendo {reais(divida - valor)}.</p>}
      </div>
    </JanelaForm>
  );
}

export function Lembretes() {
  const [todos, setTodos] = useState<'0' | '1'>('0');
  const { eu } = useSessao();
  const q = useDados<any[]>(`/lembretes?todos=${todos}`);
  const g = useGravar();
  const h = hojeIso();
  return (
    <Pagina titulo="Pós-venda" sub="Quem está na hora de repor ração, repetir vermífugo ou reforçar vacina. O prazo de cada produto é definido no cadastro dele.">
      <div><Segmento valor={todos} aoMudar={setTodos} opcoes={[['0', 'Para hoje'], ['1', 'Todos os próximos']]} /></div>
      <Estado q={q}><section className="cartao rolagem">{q.data?.length ? <table><thead><tr><th>Data</th><th>Cliente</th><th>Motivo</th><th /></tr></thead><tbody>{q.data.map((l) => <tr key={l.id}><td className={`num ${l.data < h ? 'alerta forte' : ''}`}>{dataBr(l.data)}</td><td><Link to={`/clientes/${l.cliente_id}`}>{l.cliente}</Link></td><td>{l.texto}{l.produto && <div className="mini fraco">{l.produto}</div>}</td><td><div className="linha fixa" style={{ justifyContent: 'flex-end' }}>{l.telefone && <a className="bt p" target="_blank" rel="noreferrer" href={linkWhats(l.telefone, `Olá, ${l.cliente.split(' ')[0]}! Aqui é da ${eu.config.empresa.nome}. ${l.texto}. Quer que eu separe para você?`)}><MessageCircle size={15} />Chamar</a>}<button className="bt p" onClick={() => g.mutate(['PUT', `/lembretes/${l.id}`, { status: 'feito' }])}><Check size={15} />Feito</button><button className="bt p leve" aria-label="Dispensar" title="Dispensar" onClick={() => g.mutate(['PUT', `/lembretes/${l.id}`, { status: 'cancelado' }])}><X size={15} /></button></div></td></tr>)}</tbody></table> : <Vazio>Ninguém para chamar hoje.</Vazio>}</section></Estado>
    </Pagina>
  );
}

export function Fornecedores() {
  const [t, setT] = useState('');
  const q = useDados<any[]>(`/fornecedores${consulta({ q: useAtraso(t) })}`);
  const [ed, setEd] = useState<any>(null);
  const g = useGravar('Fornecedor salvo.', () => setEd(null));
  const m = (k: string) => (v: unknown) => setEd({ ...ed, [k]: v });
  return (
    <Pagina titulo="Fornecedores" sub="Ao importar o XML de uma nota, o fornecedor é cadastrado sozinho." acoes={<button className="bt pri" onClick={() => setEd({ nome: '', prazo_entrega: 7 })}><Plus size={17} />Novo fornecedor</button>}>
      <CampoBusca valor={t} aoMudar={setT} placeholder="Nome, CNPJ ou vendedor" />
      <Estado q={q}><section className="cartao rolagem">{q.data?.length ? <table><thead><tr><th>Fornecedor</th><th>Contato</th><th>Entrega em</th><th>Última compra</th><th className="dir">A pagar</th></tr></thead><tbody>{q.data.map((f) => <tr key={f.id} className="toca" onClick={() => setEd(f)}><td className="forte">{f.nome}<div className="mini fraco">{formataDoc(f.doc)}</div></td><td>{f.vendedor}<div className="mini fraco num">{formataFone(f.telefone)}</div></td><td>{f.prazo_entrega} dias</td><td className="num">{dataBr(f.ultima_compra)}</td><td className="dir num">{f.a_pagar ? reais(f.a_pagar) : ''}</td></tr>)}</tbody></table> : <Vazio>Nenhum fornecedor.</Vazio>}</section></Estado>
      {ed && <JanelaForm titulo={ed.id ? 'Alterar fornecedor' : 'Novo fornecedor'} aoFechar={() => setEd(null)} gravando={g.isPending} aoGravar={() => g.mutate([ed.id ? 'PUT' : 'POST', `/fornecedores${ed.id ? `/${ed.id}` : ''}`, { ...ed, uf: ed.uf || null }])}><div className="form"><Campo rotulo="Nome"><Texto valor={ed.nome} aoMudar={m('nome')} required /></Campo><Campo rotulo="CNPJ ou CPF" classe="c6"><Texto valor={ed.doc} aoMudar={m('doc')} /></Campo><Campo rotulo="Inscrição estadual" classe="c6"><Texto valor={ed.ie} aoMudar={m('ie')} /></Campo><Campo rotulo="Vendedor" classe="c6"><Texto valor={ed.vendedor} aoMudar={m('vendedor')} /></Campo><Campo rotulo="WhatsApp" classe="c6"><Texto valor={ed.telefone} aoMudar={m('telefone')} /></Campo><Campo rotulo="CEP" classe="c3"><Texto valor={ed.cep} aoMudar={m('cep')} /></Campo><Campo rotulo="Rua" classe="c6"><Texto valor={ed.logradouro} aoMudar={m('logradouro')} /></Campo><Campo rotulo="Número" classe="c3"><Texto valor={ed.numero} aoMudar={m('numero')} /></Campo><Campo rotulo="Bairro" classe="c6"><Texto valor={ed.bairro} aoMudar={m('bairro')} /></Campo><Campo rotulo="Cidade" classe="c6"><Texto valor={ed.municipio} aoMudar={m('municipio')} /></Campo><Campo rotulo="UF" classe="c3"><Lista vazio="UF" valor={ed.uf} aoMudar={m('uf')} opcoes={UFS.map((u) => [u, u])} /></Campo><Campo rotulo="Entrega (dias)" classe="c3"><Numero casas={0} valor={ed.prazo_entrega} aoMudar={(v) => m('prazo_entrega')(v ?? 0)} /></Campo><Campo rotulo="Observações"><textarea className="ent" value={ed.obs ?? ''} onChange={(e) => m('obs')(e.target.value)} /></Campo></div></JanelaForm>}
    </Pagina>
  );
}
