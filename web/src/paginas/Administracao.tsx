import { Atualizacoes } from './Atualizacoes.tsx';
import { CLASSES } from '../../../shared/reforma.ts';
import { FormIA } from './ChaveIA.tsx';
import { EnviarLogo } from './Inicio.tsx';
import { Download, Plus, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { UFS } from '../../../shared/documentos.ts';
import { dataHoraBr, pct, reais } from '../../../shared/numeros.ts';
import { GRUPOS_PERMISSAO, nomePermissao, type Permissao } from '../../../shared/permissoes.ts';
import { Abas, avisar, Campo, Cartao, Estado, Faixa, JanelaForm, Lista, Marcar, Numero, Pagina, Periodo, periodoPadrao, Tabela, Texto, useDados, useGravar, Vazio } from '../componentes/base.tsx';
import { api, consulta } from '../lib/api.ts';
import { usePode, useSessao } from '../lib/sessao.tsx';

/** Caixas de permissão. `base` é o perfil: o que foge dele fica marcado. `minhas`: só dá para conceder o que a própria pessoa tem. */
function Permissoes({ valor, aoMudar, base, minhas }: { valor: Permissao[]; aoMudar: (v: Permissao[]) => void; base?: Permissao[]; minhas: Permissao[] }) {
  return <div className="grade dois">{GRUPOS_PERMISSAO.map((gr) => <fieldset key={gr.grupo} className="pilha p permissoes"><legend className="forte">{gr.grupo}</legend>
    {gr.itens.map(([k, nome]) => {
      const tem = valor.includes(k);
      const difere = base && tem !== base.includes(k);
      return <Marcar key={k} valor={tem} disabled={!minhas.includes(k)} aoMudar={(v) => aoMudar(v ? [...valor, k] : valor.filter((x) => x !== k))}>{nome}{difere && <> <span className={`selo ${tem ? 'info' : 'alerta'}`}>{tem ? 'a mais' : 'retirada'}</span></>}</Marcar>;
    })}
  </fieldset>)}</div>;
}

export function Usuarios() {
  const { eu, recarregar } = useSessao();
  const q = useDados<any>('/usuarios');
  const [aba, setAba] = useState<'pessoas' | 'perfis'>('pessoas');
  const [u, setU] = useState<any>(null);
  const [p, setP] = useState<any>(null);
  const g = useGravar<any>(null, (r) => { avisar(u && !u.id ? `Pronto. O código de ${u.nome} é ${r.codigo}.` : 'Salvo.'); setU(null); setP(null); recarregar(); });
  const m = (k: string) => (v: unknown) => setU({ ...u, [k]: v });
  const perfis: any[] = q.data?.perfis ?? [];
  const doPerfil = (id: unknown) => perfis.find((x) => x.id === Number(id));
  const base = u && doPerfil(u.perfil_id);
  const novo = () => { const pf = perfis.find((x) => x.nome === 'Vendedor') ?? perfis.at(-1); setU({ nome: '', codigo: String(q.data.proximo_codigo), senha: '', pin: '', perfil_id: pf.id, permissoes: pf.permissoes, comissao: 0, meta: 0, desconto_max: null, ativo: 1 }); };
  return (
    <Pagina titulo="Usuários e permissões" sub="Cada pessoa entra com o próprio código e senha, e só vê o que você liberar." acoes={aba === 'pessoas' ? <button className="bt pri" disabled={!q.data} onClick={novo}><Plus size={17} />Novo usuário</button> : <button className="bt pri" onClick={() => setP({ nome: '', descricao: '', permissoes: [], desconto_max: 0 })}><Plus size={17} />Novo perfil</button>}>
      <Abas valor={aba} aoMudar={setAba} opcoes={[['pessoas', 'Pessoas'], ['perfis', 'Perfis de acesso']]} />
      <Estado q={q}>{q.data && (aba === 'pessoas' ? <section className="cartao rolagem"><table><thead><tr><th>Código</th><th>Nome</th><th>Acesso</th><th>Desconto até</th><th>Comissão</th><th>Meta do mês</th><th>Último acesso</th></tr></thead><tbody>{q.data.usuarios.map((x: any) => <tr key={x.id} className="toca" onClick={() => setU({ ...x, codigo: String(x.codigo), senha: '', pin: '' })}><td className="num forte">{x.codigo}</td><td className="forte">{x.nome} {!x.ativo && <span className="selo">Desligado</span>}{!!x.provisoria && <span className="selo alerta">Senha provisória</span>}{x.login && <div className="mini fraco">Também entra com “{x.login}”</div>}</td><td>{x.perfil}{x.ajustes && <div className="mini fraco">{[x.ajustes.mais.length && `${x.ajustes.mais.length} a mais`, x.ajustes.menos.length && `${x.ajustes.menos.length} a menos`].filter(Boolean).join(', ')}</div>}</td><td className="num">{pct(x.desconto_max ?? doPerfil(x.perfil_id)?.desconto_max)}</td><td className="num">{x.comissao ? pct(x.comissao) : ''}</td><td className="num">{x.meta ? reais(x.meta) : ''}</td><td className="num">{x.ultimo_acesso ? dataHoraBr(x.ultimo_acesso) : 'Nunca entrou'}</td></tr>)}</tbody></table></section>
        : <div className="grade dois">{perfis.map((x) => <section key={x.id} className="cartao dentro pilha p"><div className="linha entre"><h2>{x.nome}</h2>{x.sistema ? <span className="selo">Acesso total</span> : <button className="bt p" onClick={() => setP(x)}>Alterar</button>}</div><span className="fraco">{x.descricao}</span><span className="mini fraco">{x.usuarios} {x.usuarios === 1 ? 'pessoa' : 'pessoas'}, {x.permissoes.length} permissões, desconto até {pct(x.desconto_max)}</span></section>)}</div>)}</Estado>
      {u && <JanelaForm titulo={u.id ? `Alterar ${u.nome}` : 'Novo usuário'} tam="g" aoFechar={() => setU(null)} gravando={g.isPending} aoGravar={() => g.mutate([u.id ? 'PUT' : 'POST', `/usuarios${u.id ? `/${u.id}` : ''}`, { nome: u.nome, codigo: Number(u.codigo), senha: u.senha || undefined, pin: u.pin || undefined, perfil_id: Number(u.perfil_id), permissoes: base?.sistema ? undefined : u.permissoes, desconto_max: u.desconto_max, comissao: u.comissao, meta: u.meta, ativo: !!u.ativo }])}><div className="pilha">
        <div className="form">
          <Campo rotulo="Nome" classe="c8"><Texto valor={u.nome} aoMudar={m('nome')} required autoFocus={!u.id} /></Campo>
          <Campo rotulo="Código para entrar" classe="c4" dica="De 1 a 6 números"><Texto valor={u.codigo} aoMudar={m('codigo')} required inputMode="numeric" pattern="[0-9]{1,6}" autoComplete="off" /></Campo>
          <Campo rotulo={u.id ? 'Nova senha' : 'Senha provisória'} classe="c4" dica={u.id ? 'Vazio mantém a atual' : 'A pessoa troca no primeiro acesso'}><Texto type="password" autoComplete="new-password" valor={u.senha} aoMudar={m('senha')} required={!u.id} minLength={8} /></Campo>
          <Campo rotulo="Desconto máximo (%)" classe="c4" dica="Acima disso, só o acesso master libera"><Numero valor={u.desconto_max} aoMudar={m('desconto_max')} placeholder={`${pct(perfis.find((x) => x.id === u.perfil_id)?.desconto_max ?? 0)} do perfil`} /></Campo>
          <Campo rotulo="Comissão (%)" classe="c4"><Numero valor={u.comissao} aoMudar={(v) => m('comissao')(v ?? 0)} /></Campo>
          <Campo rotulo="Meta de vendas por mês (R$)" classe="c4" dica="Vale deste mês em diante. Zero: sem meta"><Numero valor={u.meta} aoMudar={(v) => m('meta')(v ?? 0)} /></Campo>
          <Campo rotulo="Perfil" classe="c4" dica="Preenche as permissões abaixo"><Lista valor={u.perfil_id} aoMudar={(v) => setU({ ...u, perfil_id: Number(v), permissoes: doPerfil(v).permissoes })} opcoes={perfis.map((x) => [x.id, x.nome])} /></Campo>
          <Campo rotulo="PIN (opcional)" classe="c4" dica={u.tem_pin ? 'Já tem. Preencha para trocar' : 'Atalho de 4 a 8 números para vender no computador de outra pessoa'}><Texto type="password" inputMode="numeric" autoComplete="off" valor={u.pin} aoMudar={m('pin')} /></Campo>
          {u.id && <Marcar valor={u.ativo} aoMudar={m('ativo')} dica="Ao desligar, a pessoa sai do sistema na hora. O histórico continua.">Pode usar o sistema</Marcar>}
        </div>
        <h3>O que esta pessoa pode ver e fazer</h3>
        {base?.sistema ? <Faixa tipo="alerta">O Administrador vê e faz tudo. Use só para quem é dono da loja.</Faixa> : <Permissoes valor={u.permissoes} aoMudar={m('permissoes')} base={base?.permissoes ?? []} minhas={eu.permissoes} />}
      </div></JanelaForm>}
      {p && <JanelaForm titulo={p.id ? `Perfil ${p.nome}` : 'Novo perfil'} tam="g" aoFechar={() => setP(null)} gravando={g.isPending} aoGravar={() => g.mutate([p.id ? 'PUT' : 'POST', `/perfis${p.id ? `/${p.id}` : ''}`, { nome: p.nome, descricao: p.descricao ?? '', permissoes: p.permissoes, desconto_max: p.desconto_max }])}><div className="pilha">{p.usuarios > 0 && <Faixa>A mudança vale na hora para {p.usuarios === 1 ? 'a pessoa que usa' : `as ${p.usuarios} pessoas que usam`} este perfil.</Faixa>}<div className="form"><Campo rotulo="Nome" classe="c4"><Texto valor={p.nome} aoMudar={(nome) => setP({ ...p, nome })} required /></Campo><Campo rotulo="Descrição" classe="c5"><Texto valor={p.descricao} aoMudar={(descricao) => setP({ ...p, descricao })} /></Campo><Campo rotulo="Desconto até (%)" classe="c3"><Numero valor={p.desconto_max} aoMudar={(v) => setP({ ...p, desconto_max: v ?? 0 })} /></Campo></div><Permissoes valor={p.permissoes} aoMudar={(permissoes) => setP({ ...p, permissoes })} minhas={eu.permissoes} /></div></JanelaForm>}
    </Pagina>
  );
}

const ACOES: Record<string, string> = { 'boleto.manual': 'Boleto baixado à mão', 'boleto.manual_desfeita': 'Baixa de boleto à mão desfeita', 'boleto.confirmado': 'Asaas confirmou a baixa feita à mão', 'sistema.atualizar': 'Mandou atualizar o sistema', 'sistema.atualizado': 'Sistema atualizado', 'boletos.enviados': 'Disse que enviou os boletos do dia para pagamento', 'estoque.correcao': 'Saldo do estoque corrigido', 'compra.devolucao': 'Mercadoria devolvida ao fornecedor', 'aviso.dispensado': 'Aviso de preço dispensado por 30 dias', 'compra.enviada': 'Nota enviada para autorização', 'compra.autorizada': 'Entrada de mercadoria autorizada', 'compra.recusada': 'Nota de entrada recusada', 'compra.descartada': 'Nota de entrada descartada', 'cliente.limite': 'Limite de crédito mudado', 'produto.desativado': 'Produto desativado', 'produto.reativado': 'Produto reativado', 'caixa.checklist': 'Conferência do caixa por categoria', 'estoque.motivo': 'Motivo da diferença de estoque', 'extrato.importar': 'Extrato do banco importado', 'extrato.conciliar': 'Lançamentos conciliados', 'extrato.ignorar': 'Lançamento do banco ignorado', 'extrato.desfazer': 'Conciliação desfeita', 'venda.autorizada': 'Venda liberada por outra pessoa', 'venda.cancelamento': 'Venda cancelada', 'venda.pagamento': 'Forma de recebimento trocada', 'nota.resolvida': 'Nota acertada com o contador', 'config.logo': 'Logomarca trocada', 'fiscal.reforma': 'Produtos classificados para IBS e CBS', 'venda.aceite': 'Venda aceita pelo caixa', 'venda.recusada': 'Edição da venda liberada pelo caixa', 'venda.pediu_edicao': 'Vendedor pediu para editar a venda', 'venda.vendedor': 'Vendedor da venda trocado', 'caixa.parcial': 'Fechamento parcial', 'estoque.pdf': 'PDF da contagem do dia', 'pix.resolvido': 'Pix sem venda resolvido', 'seguranca.conferencia': 'Conferência de segurança', 'backup.drive': 'Cópia no Google Drive', 'dados.exportar': 'Dados exportados', 'conta.importacao': 'Importação de contas', 'venda.devolucao': 'Devolução', 'caixa.abertura': 'Caixa aberto', 'caixa.fechamento': 'Caixa fechado', 'caixa.sangria': 'Sangria', 'caixa.suprimento': 'Suprimento', 'estoque.ajuste': 'Ajuste de estoque', 'estoque.inventario': 'Inventário concluído', 'usuario.meta': 'Meta de vendas alterada', 'produto.juntar': 'Cadastros juntados', 'estoque.contagem': 'Produto contado', 'estoque.conferencia': 'Diferença analisada', 'estoque.abertura': 'Embalagem aberta', 'produto.preco': 'Preço alterado', 'produto.custo': 'Custo alterado', 'produto.criar': 'Produto criado', 'cliente.credito': 'Crédito do cliente alterado', 'fiado.juros_dispensados': 'Juros dispensados', 'compra.lancamento': 'Nota de entrada lançada', 'compra.cancelamento': 'Nota de entrada cancelada', 'nota.cancelamento': 'Nota cancelada', 'nota.avulsa': 'Nota emitida sem venda', 'nota.descartada': 'Nota descartada', 'boleto.pago': 'Boleto pago', 'boleto.cancelar': 'Boleto cancelado', 'usuario.salvar': 'Usuário alterado', 'perfil.salvar': 'Perfil alterado', 'config.salvar': 'Configuração alterada', 'conta.criar': 'Conta lançada', 'conta.baixa': 'Conta baixada', 'conta.estorno': 'Pagamento desfeito', 'conta.cancelar': 'Conta excluída', 'conta.alterar': 'Conta alterada', 'produto.importacao': 'Importação de produtos', 'cliente.importacao': 'Importação de clientes', 'entrega.situacao': 'Entrega atualizada', 'backup.baixar': 'Backup' };
export function Auditoria() {
  const [p, setP] = useState(periodoPadrao('hoje'));
  const [acao, setAcao] = useState('');
  const q = useDados<any[]>(`/auditoria${consulta({ ...p, acao })}`);
  const det = (d: string | null) => { if (!d) return ''; const o = JSON.parse(d); return Object.entries(o).filter(([, v]) => v !== null && v !== '' && !(Array.isArray(v) && !v.length)).map(([k, v]) => `${k.replaceAll('_', ' ')}: ${typeof v === 'number' && ['valor', 'total', 'desconto', 'de', 'para', 'diferenca'].includes(k) ? (v / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : ['permissoes', 'ganhou', 'perdeu'].includes(k) ? (v as string[]).map(nomePermissao).join(', ') : typeof v === 'object' ? JSON.stringify(v) : v}`).join(' · '); };
  return <Pagina titulo="Auditoria" sub="Quem fez o quê, e quem autorizou. Não pode ser apagado pelo sistema."><div className="linha"><Periodo valor={p} aoMudar={setP} /><div style={{ width: 210 }}><Lista aria-label="Tipo de ação" vazio="Todas as ações" valor={acao} aoMudar={setAcao} opcoes={[['venda', 'Vendas'], ['caixa', 'Caixa'], ['estoque', 'Estoque'], ['produto', 'Produtos e preços'], ['cliente', 'Clientes'], ['conta', 'Financeiro'], ['nota', 'Notas fiscais'], ['boleto', 'Boletos'], ['usuario', 'Usuários']]} /></div></div><Estado q={q}><section className="cartao rolagem">{q.data?.length ? <table><thead><tr><th>Quando</th><th>Quem</th><th>Ação</th><th>Detalhes</th></tr></thead><tbody>{q.data.map((a) => <tr key={a.id}><td className="num" style={{ whiteSpace: 'nowrap' }}>{dataHoraBr(a.quando)}</td><td>{a.usuario}{a.autorizador && <div className="mini fraco">Autorizado por {a.autorizador}</div>}</td><td className="forte">{ACOES[a.acao] ?? a.acao}{a.entidade === 'venda' && ` ${a.entidade_id}`}</td><td className="mini fraco">{a.acao === 'produto.custo' ? '' : det(a.detalhes)}</td></tr>)}</tbody></table> : <Vazio>Nada registrado neste período.</Vazio>}</section></Estado></Pagina>;
}

type Sec = 'empresa' | 'vendas' | 'financeiro' | 'boletos' | 'fiscal' | 'tributos' | 'ia' | 'equipamentos' | 'seguranca' | 'backup' | 'atualizacoes';
/** Cópia no computador e na pasta do Google Drive. */
function Copias({ mexe }: { mexe: boolean }) {
  const q = useDados<any>('/copia');
  const [pasta, setPasta] = useState<string | null>(null);
  const copiar = useGravar('Cópia feita e conferida.');
  const salvar = useGravar(null, () => { const vazia = !(pasta ?? '').trim(); setPasta(null); if (vazia) avisar('Cópia no Google Drive desligada.'); else copiar.mutate(['POST', '/copia']); });
  const d = q.data;
  const p = pasta ?? d?.pasta ?? '';
  return <>
    <Cartao titulo="Cópia no Google Drive"><Estado q={q}>{d && <div className="pilha">
      {!d.pasta ? <Faixa tipo="alerta">Hoje as cópias ficam só neste computador. Se ele quebrar ou for roubado, elas vão junto.</Faixa>
        : d.erro ? <Faixa tipo="ruim">{d.erro}{d.ultima && ` Última cópia boa: ${dataHoraBr(d.ultima)}.`}</Faixa>
        : d.ultima ? <Faixa tipo="bom">Última cópia feita e conferida em {dataHoraBr(d.ultima)}.</Faixa> : <Faixa>A primeira cópia será feita em instantes.</Faixa>}
      <p>Com a loja funcionando, o sistema copia a cada 2 horas, quando há novidade, e sempre que um caixa fecha. Guarda as 30 últimas e mais uma de cada mês, na pasta <b>{d.subpasta}</b>.</p>
      {mexe && <>
        {!d.pasta && !d.achadas.length && <Faixa>Primeiro instale o <b>Google Drive para computador</b> no computador onde o sistema roda e entre com a conta da loja. Depois volte aqui.</Faixa>}
        {d.achadas.length > 0 && <div className="linha"><span className="fraco">Encontrado neste computador:</span>{d.achadas.map((x: string) => <button key={x} type="button" className="bt p" onClick={() => setPasta(x)}>{x}</button>)}</div>}
        <Campo rotulo="Pasta do Google Drive" dica="No computador onde o sistema roda. Costuma ser G:\Meu Drive."><Texto valor={p} aoMudar={setPasta} placeholder="G:\Meu Drive" /></Campo>
        <div className="linha"><button className="bt pri" disabled={salvar.isPending || copiar.isPending || pasta === null || pasta === d.pasta} onClick={() => salvar.mutate(['PUT', '/config/copia', { pasta: p }])}>Salvar pasta e copiar</button>{d.pasta && <button className="bt" disabled={copiar.isPending} onClick={() => copiar.mutate(['POST', '/copia'])}>{copiar.isPending ? 'Copiando…' : 'Copiar agora'}</button>}</div>
      </>}
      <p className="fraco mini">A cópia tem todos os clientes, vendas e a chave do Asaas. Não compartilhe essa pasta com ninguém. O sistema grava na pasta; quem envia para a nuvem é o Google Drive, que precisa estar aberto.</p>
    </div>}</Estado></Cartao>
    <Cartao titulo="Cópia neste computador"><div className="pilha"><p>Todo dia o sistema também guarda uma cópia na pasta <b>dados/backups</b> e mantém as 30 últimas.</p><div><a className="bt" href="/api/backup" download onClick={() => avisar('Preparando a cópia…')}><Download size={17} />Baixar cópia de agora</a></div></div></Cartao>
  </>;
}
export function Configuracoes() {
  const logo = useDados<{ imagem: string | null }>('/logo').data;
  const [ps, setPs] = useSearchParams();
  const pode = usePode();
  const mexe = pode('config.gerir');
  const aba = (mexe ? (ps.get('aba') ?? 'empresa') : 'backup') as Sec;
  const setAba = (a: Sec) => setPs({ aba: a });
  const q = useDados<any>(mexe ? '/config' : null);
  const { recarregar } = useSessao();
  const [d, setD] = useState<any>(null);
  useEffect(() => { if (q.data) setD(structuredClone(q.data)); }, [q.data]);
  const g = useGravar('Configurações salvas.', recarregar);
  const s = (sec: string, k: string) => (v: unknown) => setD((x: any) => ({ ...x, [sec]: { ...x[sec], [k]: v } }));
  const n0 = (sec: string, k: string) => (v: number | null) => s(sec, k)(v ?? 0);
  const salvar = (...secs: string[]) => <div style={{ display: 'flex', justifyContent: 'flex-end' }}><button className="bt pri" disabled={g.isPending} onClick={() => secs.forEach((x) => { const { tem_token: _t, ...v } = d[x]; g.mutate(['PUT', `/config/${x}`, v]); })}>Salvar</button></div>;
  return (
    <Pagina titulo="Configurações">
      <Abas valor={aba} aoMudar={setAba} opcoes={([['empresa', 'Loja'], ['vendas', 'Vendas e Pix'], ['financeiro', 'Prazo e taxas'], ['boletos', 'Boletos'], ['fiscal', 'Nota fiscal'], ['tributos', 'Tributação'], ['ia', 'Inteligência artificial'], ['equipamentos', 'Balança e estoque'], ['seguranca', 'Segurança'], ['backup', 'Backup'], ['atualizacoes', 'Atualizações']] as [Sec, string][]).filter(([k]) => (k === 'backup' ? pode('config.backup') : mexe))} />
      {aba === 'backup' && <Copias mexe={mexe} />}
      {aba === 'atualizacoes' && mexe && <Atualizacoes />}
      {mexe && <Estado q={q}>{d && <>
        {aba === 'empresa' && <Cartao titulo="Logomarca"><div className="linha">{logo?.imagem && <img src={logo.imagem} alt="Logomarca atual" style={{ maxHeight: 80, maxWidth: 200 }} />}<EnviarLogo tem={!!logo?.imagem} /><span className="fraco mini">Aparece na tela inicial de todos.</span></div></Cartao>}
        {aba === 'empresa' && <Cartao><div className="form"><Campo rotulo="Nome da loja" classe="c6"><Texto valor={d.empresa.nome} aoMudar={s('empresa', 'nome')} /></Campo><Campo rotulo="Razão social" classe="c6"><Texto valor={d.empresa.razao} aoMudar={s('empresa', 'razao')} /></Campo><Campo rotulo="CNPJ" classe="c4"><Texto valor={d.empresa.cnpj} aoMudar={s('empresa', 'cnpj')} /></Campo><Campo rotulo="Inscrição estadual" classe="c4"><Texto valor={d.empresa.ie} aoMudar={s('empresa', 'ie')} /></Campo><Campo rotulo="Regime tributário" classe="c4"><Lista valor={d.empresa.regime} aoMudar={s('empresa', 'regime')} opcoes={[['1', 'Simples Nacional'], ['2', 'Simples, excesso de sublimite'], ['3', 'Regime normal'], ['4', 'MEI']]} /></Campo><Campo rotulo="CEP" classe="c3"><Texto valor={d.empresa.cep} aoMudar={s('empresa', 'cep')} /></Campo><Campo rotulo="Rua" classe="c6"><Texto valor={d.empresa.logradouro} aoMudar={s('empresa', 'logradouro')} /></Campo><Campo rotulo="Número" classe="c3"><Texto valor={d.empresa.numero} aoMudar={s('empresa', 'numero')} /></Campo><Campo rotulo="Bairro" classe="c4"><Texto valor={d.empresa.bairro} aoMudar={s('empresa', 'bairro')} /></Campo><Campo rotulo="Cidade" classe="c5"><Texto valor={d.empresa.municipio} aoMudar={s('empresa', 'municipio')} /></Campo><Campo rotulo="UF" classe="c3"><Lista vazio="UF" valor={d.empresa.uf} aoMudar={s('empresa', 'uf')} opcoes={UFS.map((u) => [u, u])} /></Campo><Campo rotulo="Telefone" classe="c6"><Texto valor={d.empresa.telefone} aoMudar={s('empresa', 'telefone')} /></Campo><Campo rotulo="E-mail" classe="c6"><Texto valor={d.empresa.email} aoMudar={s('empresa', 'email')} /></Campo></div><br />{salvar('empresa')}</Cartao>}
        {aba === 'vendas' && <Cartao><div className="form"><Marcar valor={d.vendas.aceite_caixa} aoMudar={s('vendas', 'aceite_caixa') as (v: boolean) => void} dica="A tela de venda só envia. A venda entra no estoque, no caixa e nos relatórios quando o caixa receber.">Toda venda passa pelo caixa antes de valer</Marcar><Campo rotulo="Desconto máximo da loja (%)" dica="Vale para todos os vendedores e todos os produtos. Acima disso, só o administrador libera. 100%: sem trava geral."><Numero valor={d.vendas.desconto_maximo} aoMudar={(v) => s('vendas', 'desconto_maximo')((v === null ? 10_000 : Math.min(v, 10_000)) as never)} /></Campo><Campo rotulo="Confirmação do Pix" dica={d.pix.modo === 'asaas' ? 'O dinheiro cai na sua conta do Asaas. Consulte lá a tarifa por Pix recebido.' : 'No modo manual, um comprovante falso pode enganar o caixa.'}><Lista valor={d.pix.modo} aoMudar={s('pix', 'modo')} opcoes={[['manual', 'Manual: o caixa confere no aplicativo do banco'], ['asaas', 'Automática pelo Asaas: a venda termina quando o dinheiro cair'], ...(d.ficticia ? [['teste', 'Teste, só nesta loja fictícia'] as const] : [])]} /></Campo><Campo rotulo="Chave Pix da loja" classe="c6" dica="O QR Code do caixa já sai com o valor da venda."><Texto valor={d.vendas.pix_chave} aoMudar={s('vendas', 'pix_chave')} /></Campo><Campo rotulo="Mensagem no fim do cupom" classe="c6"><Texto valor={d.vendas.mensagem_cupom} aoMudar={s('vendas', 'mensagem_cupom')} /></Campo><Campo rotulo="Orçamento vale por (dias)" classe="c4"><Numero casas={0} valor={d.vendas.orcamento_dias} aoMudar={n0('vendas', 'orcamento_dias')} /></Campo><Campo rotulo="Exigir cliente em vendas a partir de" classe="c4" dica="Zero: nunca exige"><Numero valor={d.vendas.exigir_cliente_acima} aoMudar={n0('vendas', 'exigir_cliente_acima')} /></Campo><Campo rotulo="Travar venda a prazo com atraso maior que (dias)" classe="c4" dica="Zero: não trava"><Numero casas={0} valor={d.vendas.dias_atraso_bloqueio} aoMudar={n0('vendas', 'dias_atraso_bloqueio')} /></Campo><Campo rotulo="Validade da notificação de controle especial (dias)" classe="c6"><Numero casas={0} valor={d.vendas.validade_notificacao_dias} aoMudar={n0('vendas', 'validade_notificacao_dias')} /></Campo><Campo rotulo="Validade do receituário agronômico (dias)" classe="c6" dica="Varia por estado. Zero: não confere."><Numero casas={0} valor={d.vendas.validade_agronomica_dias} aoMudar={n0('vendas', 'validade_agronomica_dias')} /></Campo></div><br />{salvar('vendas', 'pix')}</Cartao>}
        {aba === 'financeiro' && <Cartao><div className="form"><Campo rotulo="Limite de crédito dos clientes" dica="O sistema olha como cada um paga, uma vez por dia, e registra cada mudança com o motivo."><Lista valor={d.vendas.credito_sozinho} aoMudar={s('vendas', 'credito_sozinho')} opcoes={[['nao', 'Só sugerir: alguém aplica'], ['retirar', 'Retirar sozinho o limite de quem está muito atrasado'], ['tudo', 'Aumentar, reduzir e retirar sozinho']]} /></Campo><Campo rotulo="Multa por atraso (%)" classe="c4"><Numero valor={d.financeiro.multa} aoMudar={n0('financeiro', 'multa')} /></Campo><Campo rotulo="Juros ao mês (%)" classe="c4" dica="Cobrados por dia de atraso"><Numero valor={d.financeiro.juros_mes} aoMudar={n0('financeiro', 'juros_mes')} /></Campo><Campo rotulo="Carência (dias)" classe="c4"><Numero casas={0} valor={d.financeiro.carencia_dias} aoMudar={n0('financeiro', 'carencia_dias')} /></Campo><Campo rotulo="Taxa do débito (%)" classe="c4"><Numero valor={d.financeiro.taxa_debito} aoMudar={n0('financeiro', 'taxa_debito')} /></Campo><Campo rotulo="Taxa do crédito (%)" classe="c4"><Numero valor={d.financeiro.taxa_credito} aoMudar={n0('financeiro', 'taxa_credito')} /></Campo><Campo rotulo="Imposto sobre vendas (%)" classe="c4" dica="Estimativa para o resultado do mês"><Numero valor={d.financeiro.imposto_venda} aoMudar={n0('financeiro', 'imposto_venda')} /></Campo></div><br />{salvar('financeiro', 'vendas')}</Cartao>}
        {aba === 'boletos' && <Cartao><div className="form"><Campo rotulo="Quem emite os boletos" classe="c6"><Lista valor={d.boletos.provedor} aoMudar={s('boletos', 'provedor')} opcoes={[['simulado', 'Modo de teste (nenhum banco aceita)'], ['asaas', 'Asaas']]} /></Campo>
          {d.boletos.provedor === 'asaas' && <><Campo rotulo="Ambiente" classe="c6"><Lista valor={d.boletos.ambiente} aoMudar={s('boletos', 'ambiente')} opcoes={[['homologacao', 'Teste (sandbox do Asaas)'], ['producao', 'Produção (vale de verdade)']]} /></Campo><Campo rotulo="Chave de API do Asaas" dica={d.boletos.tem_token ? 'Já há uma chave salva. Preencha só para trocar. Teste e produção usam chaves diferentes.' : 'No site do Asaas: Configurações da conta, Integrações, Chaves de API.'}><Texto type="password" autoComplete="off" valor={d.boletos.token} aoMudar={s('boletos', 'token')} /></Campo><Marcar valor={d.boletos.avisar_cliente} aoMudar={s('boletos', 'avisar_cliente')} dica="E-mail, SMS e WhatsApp enviados pelo Asaas podem ser cobrados por ele. Vale para clientes cadastrados lá a partir de agora.">Deixar o Asaas avisar o cliente sobre o vencimento</Marcar>{d.boletos.ambiente === 'producao' ? <Faixa tipo="ruim">Em produção, cada boleto é registrado no banco e o Asaas pode cobrar por boleto pago. Teste antes no ambiente de teste.</Faixa> : <Faixa>O ambiente de teste usa outra conta, criada em sandbox.asaas.com, com a chave dela. Gere um boleto, confirme o pagamento por lá e veja a conta ser baixada aqui.</Faixa>}</>}
          {d.boletos.provedor === 'asaas' && q.data?.boletos.tem_token && <TestarAsaas mudou={d.boletos.ambiente !== q.data.boletos.ambiente || !!d.boletos.token || q.data.boletos.provedor !== 'asaas'} />}
          <p className="fraco">A multa e os juros do boleto são os da aba Prazo e taxas.</p></div><br />{salvar('boletos')}</Cartao>}
        {aba === 'fiscal' && <Cartao><div className="form"><Campo rotulo="Emissor" classe="c6"><Lista valor={d.fiscal.provedor} aoMudar={s('fiscal', 'provedor')} opcoes={[['simulado', 'Modo de teste (sem valor fiscal)'], ['focus', 'Focus NFe']]} /></Campo>{d.fiscal.provedor === 'focus' && <><Campo rotulo="Ambiente" classe="c6"><Lista valor={d.fiscal.ambiente} aoMudar={s('fiscal', 'ambiente')} opcoes={[['homologacao', 'Homologação (teste na SEFAZ)'], ['producao', 'Produção (vale de verdade)']]} /></Campo><Campo rotulo="Token da Focus NFe" dica={d.fiscal.tem_token ? 'Já há um token salvo. Preencha só para trocar. Homologação e produção usam tokens diferentes.' : 'Está no painel da Focus NFe, nos dados da empresa.'}><Texto type="password" autoComplete="off" valor={d.fiscal.token} aoMudar={s('fiscal', 'token')} /></Campo>{d.fiscal.ambiente === 'producao' ? <Faixa tipo="ruim">Em produção, cada nota emitida tem efeito fiscal. Só mude depois de testar em homologação com o contador.</Faixa> : <Faixa>Na Focus NFe, cadastre a empresa, envie o certificado A1 e informe o CSC da NFC-e, que o contador pega na SEFAZ. Depois teste aqui em homologação.</Faixa>}</>}
          <Marcar valor={d.fiscal.emitir_nfce_auto} aoMudar={s('fiscal', 'emitir_nfce_auto')} dica="A nota já vem marcada ao receber: NF-e para empresa com endereço completo, NFC-e para os outros. Quem está no caixa ainda pode desmarcar.">Emitir nota em toda venda</Marcar><Reforma d={d} s={s} /><Campo rotulo="Informações complementares em todas as notas"><textarea className="ent" value={d.fiscal.informacoes} onChange={(e) => s('fiscal', 'informacoes')(e.target.value)} /></Campo></div><br />{salvar('fiscal')}</Cartao>}
        {aba === 'tributos' && <Tributos />}
        {aba === 'ia' && <Cartao><FormIA /></Cartao>}
        {aba === 'seguranca' && <Cartao><div className="form">
          <Campo rotulo="Ajuste de estoque sem liberação, até (R$)" classe="c4" dica="Acima disso, outra pessoa libera com a senha dela. Zero desliga."><Numero valor={d.seguranca.ajuste_limite} aoMudar={n0('seguranca', 'ajuste_limite')} /></Campo>
          <Campo rotulo="Sangria sem liberação, até (R$)" classe="c4" dica="O dono não precisa de liberação. Zero desliga."><Numero valor={d.seguranca.sangria_limite} aoMudar={n0('seguranca', 'sangria_limite')} /></Campo>
          <Campo rotulo="Avisar diferença de caixa a partir de (R$)" classe="c4" dica="Aparece na tela inicial de quem confere caixas."><Numero valor={d.seguranca.quebra_alerta} aoMudar={n0('seguranca', 'quebra_alerta')} /></Campo>
        </div><br />{salvar('seguranca')}</Cartao>}
        {aba === 'equipamentos' && <Cartao><div className="form"><Campo rotulo="Dígitos do código na etiqueta da balança" classe="c6"><Lista valor={d.balanca.digitos_codigo} aoMudar={(v) => s('balanca', 'digitos_codigo')(Number(v))} opcoes={[[4, '4'], [5, '5'], [6, '6']]} /></Campo><Campo rotulo="A etiqueta traz" classe="c6"><Lista valor={d.balanca.conteudo} aoMudar={s('balanca', 'conteudo')} opcoes={[['preco', 'Preço total'], ['peso', 'Peso em gramas']]} /></Campo><Campo rotulo="Avisar validade com antecedência de (dias)" classe="c6"><Numero casas={0} valor={d.estoque.alerta_validade_dias} aoMudar={(v) => s('estoque', 'alerta_validade_dias')(v || 1)} /></Campo><Campo rotulo="Avisar margem abaixo de (%)" classe="c6" dica="Lucro sobre o preço de venda. Zero desliga."><Numero valor={d.estoque.margem_minima} aoMudar={n0('estoque', 'margem_minima')} /></Campo><Campo rotulo="Avisar produto sem venda há (dias)" classe="c6" dica="Só com estoque. Zero desliga."><Numero casas={0} valor={d.estoque.dias_parado} aoMudar={n0('estoque', 'dias_parado')} /></Campo><Campo rotulo="Produtos por dia na conferência de estoque" classe="c4" dica="A lista se completa sozinha todo dia. Zero: só quando alguém gerar."><Numero casas={0} valor={d.estoque.conferencia_por_dia} aoMudar={n0('estoque', 'conferencia_por_dia')} /></Campo><Campo rotulo="Contar de novo se faltar ou sobrar" classe="c4" dica="Em reais, pelo custo"><Numero valor={d.estoque.conferencia_valor} aoMudar={(v) => s('estoque', 'conferencia_valor')(v || 1)} /></Campo><Campo rotulo="Ou se passar de (%)" classe="c4" dica="Do saldo, quando não for valor pequeno"><Numero valor={d.estoque.conferencia_pct} aoMudar={(v) => s('estoque', 'conferencia_pct')(v || 1)} /></Campo>
          {([['a', 'de maior valor'], ['b', 'de valor médio'], ['c', 'de menor valor']] as const).map(([k, n]) => <Campo key={k} rotulo={`Produtos ${n}: conferir a cada (dias)`} classe="c4"><Numero casas={0} valor={d.estoque[`conferencia_${k}`]} aoMudar={(v) => s('estoque', `conferencia_${k}`)(v || 1)} /></Campo>)}</div><br />{salvar('balanca', 'estoque')}</Cartao>}
      </>}</Estado>}
    </Pagina>
  );
}

/** Pergunta ao Asaas se ele aceita a chave salva. Não cria cobrança. */
function TestarAsaas({ mudou }: { mudou: boolean }) {
  const [r, setR] = useState<{ bom: boolean; texto: string } | null>(null);
  const [indo, setIndo] = useState(false);
  useEffect(() => { if (mudou) setR(null); }, [mudou]);
  const testar = async () => {
    setIndo(true); setR(null);
    try {
      const x = await api<{ ambiente: string; conta: string | null }>('POST', '/boletos/testar-chave', {});
      setR({ bom: true, texto: `O Asaas aceitou a chave de ${x.ambiente === 'producao' ? 'Produção' : 'Teste'}${x.conta ? `. Conta: ${x.conta}` : ''}.` });
    } catch (e) { setR({ bom: false, texto: (e as Error).message }); } finally { setIndo(false); }
  };
  return <div className="pilha p" style={{ gridColumn: '1 / -1' }}><div className="linha"><button type="button" className="bt" disabled={indo || mudou} onClick={() => void testar()}><RefreshCw size={16} />{indo ? 'Testando…' : 'Testar chave'}</button><span className="fraco mini">{mudou ? 'Salve para poder testar.' : 'Só pergunta ao Asaas. Não cria cobrança.'}</span></div>{r && <Faixa tipo={r.bom ? 'bom' : 'ruim'}>{r.texto}</Faixa>}</div>;
}

/** O que vale para esta loja, conforme o regime. As alíquotas do ano já vêm no sistema. */
function Reforma({ d, s }: { d: any; s: (a: any, b: string) => (v: any) => void }) {
  const f = d.fiscal, r = d.empresa.regime;
  const simples = r === '1' || r === '2';
  return <div className="pilha" style={{ gridColumn: '1 / -1' }}>
    <h3>IBS e CBS (reforma tributária)</h3>
    {r === '4' ? <Faixa>MEI não informa IBS e CBS na nota.</Faixa> : <>
      {simples && <Campo rotulo="Como a loja paga IBS e CBS"><Lista valor={f.simples_ibscbs} aoMudar={s('fiscal', 'simples_ibscbs')} opcoes={[['das', 'Dentro do DAS, como sempre (padrão do Simples)'], ['regular', 'Por fora do DAS, porque a loja fez essa opção']]} /></Campo>}
      {simples && f.simples_ibscbs === 'das' ? <>
        <Faixa>Os campos novos entram sozinhos na nota em 01/03/2027. O preço e o total não mudam: o imposto está dentro do DAS.</Faixa>
        <div className="form"><Campo rotulo="Alíquota efetiva do Simples (%)" classe="c4" dica="O contador informa. Muda com o faturamento."><Numero valor={f.simples_efetiva || null} aoMudar={(v) => s('fiscal', 'simples_efetiva')(v ?? 0)} /></Campo><Campo rotulo="Parte da CBS (%)" classe="c4"><Numero valor={f.simples_parte_cbs} aoMudar={(v) => s('fiscal', 'simples_parte_cbs')(v ?? 0)} /></Campo><Campo rotulo="Parte do IBS (%)" classe="c4"><Numero valor={f.simples_parte_ibs} aoMudar={(v) => s('fiscal', 'simples_parte_ibs')(v ?? 0)} /></Campo></div>
        <Marcar valor={f.enviar_ibscbs} aoMudar={s('fiscal', 'enviar_ibscbs')} dica="Serve para testar antes da obrigação.">Começar em 01/01/2027, antes do prazo</Marcar>
      </> : <><Faixa>Em 2027: CBS de 10,4% e IBS de 0,1%, com 60% de redução nos insumos agropecuários. PIS e Cofins saem zerados. O preço da prateleira é o que o cliente paga: o sistema separa o imposto de dentro dele.</Faixa><Campo rotulo="CBS diferente da do sistema (%)" dica="Deixe vazio para usar a alíquota oficial do ano."><Numero valor={f.cbs_aliquota || null} aoMudar={(v) => s('fiscal', 'cbs_aliquota')(v ?? 0)} /></Campo></>}
    </>}
  </div>;
}

/** Palpite do sistema para cada produto, para conferir com o contador e confirmar de uma vez. */
function ClassesReforma() {
  const q = useDados<any[]>('/reforma/produtos');
  const [t, setT] = useState<Record<number, string>>({});
  const g = useGravar<any>(null, (r) => { avisar(`${r.produtos} produtos classificados.`); setT({}); });
  if (!q.data?.length) return q.data ? <Faixa tipo="bom">Todos os produtos já têm a classificação do IBS e da CBS.</Faixa> : null;
  return <section className="cartao"><header><h2>IBS e CBS: {q.data.length} produtos para confirmar</h2><button className="bt pri" disabled={g.isPending} onClick={() => confirm('O contador já conferiu esta lista?') && g.mutate(['POST', '/reforma/produtos', { itens: q.data!.map((p) => ({ id: p.id, classe: t[p.id] ?? p.sugestao })) }])}>Confirmar todos</button></header>
    <p className="fraco" style={{ padding: '10px 18px' }}>O sistema sugere pelo NCM. Ração, vacina e remédio só têm a redução se não forem para animal doméstico (cão, gato, peixe de aquário). Enquanto não confirmar, a nota sai com o imposto cheio.</p>
    <div style={{ maxHeight: 420, overflow: 'auto' }}><Tabela><table><thead><tr><th>Produto</th><th>NCM</th><th>Classificação</th></tr></thead><tbody>{q.data.map((p) => <tr key={p.id}><td><b>{p.nome}</b><div className="mini fraco">{p.categoria}</div></td><td className="num">{p.ncm ?? <span className="ruim">Sem NCM</span>}</td><td><Lista valor={t[p.id] ?? p.sugestao} aoMudar={(v) => setT({ ...t, [p.id]: v })} opcoes={Object.entries(CLASSES).map(([k, c]) => [k, c.nome])} /></td></tr>)}</tbody></table></Tabela></div></section>;
}

function Tributos() {
  const q = useDados<any[]>('/perfis-fiscais');
  const [f, setF] = useState<any>(null);
  const g = useGravar<any>('Salvo.', () => setF(null));
  const ap = useGravar<any>(null, (r) => avisar(`${r.produtos} produtos receberam este grupo.`));
  const m = (k: string) => (v: unknown) => setF({ ...f, [k]: v });
  const novo = { nome: '', cfop: '5102', cfop_fora: '6102', icms_cst: '102', icms_aliquota: 0, icms_reducao: 0, codigo_beneficio: '', pis_cst: '49', pis_aliquota: 0, cofins_cst: '49', cofins_aliquota: 0, ibscbs_cst: '', ibscbs_classificacao: '', ibs_uf_aliquota: 0, ibs_mun_aliquota: 0, cbs_aliquota: 0 };
  const campo = (k: string, r: string, classe = 'c3', num = false, dica?: string) => <Campo key={k} rotulo={r} classe={classe} dica={dica}>{num ? <Numero valor={f[k]} aoMudar={(v) => m(k)(v ?? 0)} /> : <Texto valor={f[k]} aoMudar={m(k)} />}</Campo>;
  return (
    <>
      <Faixa tipo="alerta">Estes códigos definem o imposto de cada nota e mudam conforme o estado e o produto. Rações, sementes, adubos, defensivos e medicamentos veterinários costumam ter isenção ou redução de ICMS (Convênio 100/97). <b>Peça ao contador para conferir antes de emitir em produção.</b></Faixa>
      <Estado q={q}><section className="cartao rolagem"><table><thead><tr><th>Grupo</th><th>CFOP</th><th>ICMS</th><th>PIS / COFINS</th><th>IBS / CBS</th><th className="dir">Produtos</th><th /></tr></thead><tbody>{q.data?.map((x) => <tr key={x.id}><td className="forte">{x.nome}</td><td className="num">{x.cfop} / {x.cfop_fora}</td><td className="num">{x.icms_cst}{x.icms_aliquota > 0 && `, ${pct(x.icms_aliquota)}`}</td><td className="num">{x.pis_cst} / {x.cofins_cst}</td><td className="num">{x.ibscbs_classificacao ? CLASSES[x.ibscbs_classificacao]?.nome ?? x.ibscbs_classificacao : <span className="fraco">Por produto</span>}</td><td className="dir num">{x.produtos}</td><td><div className="linha fixa" style={{ justifyContent: 'flex-end' }}><button className="bt p leve" onClick={() => confirm(`Usar “${x.nome}” em todos os produtos que ainda não têm grupo?`) && ap.mutate(['POST', `/perfis-fiscais/${x.id}/aplicar`, {}])}>Aplicar aos sem grupo</button><button className="bt p" onClick={() => setF({ ...x, codigo_beneficio: x.codigo_beneficio ?? '', ibscbs_cst: x.ibscbs_cst ?? '', ibscbs_classificacao: x.ibscbs_classificacao ?? '' })}>Alterar</button></div></td></tr>)}</tbody></table></section></Estado>
      <ClassesReforma />
      <div><button className="bt" onClick={() => setF(novo)}><Plus size={16} />Novo grupo</button></div>
      {f && <JanelaForm titulo={f.id ? 'Alterar grupo' : 'Novo grupo de tributação'} tam="g" aoFechar={() => setF(null)} gravando={g.isPending} aoGravar={() => g.mutate([f.id ? 'PUT' : 'POST', `/perfis-fiscais${f.id ? `/${f.id}` : ''}`, f])}><div className="form">{campo('nome', 'Nome', 'c6')}{campo('cfop', 'CFOP no estado')}{campo('cfop_fora', 'CFOP fora do estado')}{campo('icms_cst', 'CSOSN ou CST do ICMS')}{campo('icms_aliquota', 'Alíquota ICMS (%)', 'c3', true)}{campo('icms_reducao', 'Redução da base (%)', 'c3', true)}{campo('codigo_beneficio', 'Código do benefício', 'c3', false, 'cBenef, se o estado exigir')}{campo('pis_cst', 'CST PIS')}{campo('pis_aliquota', 'Alíquota PIS (%)', 'c3', true)}{campo('cofins_cst', 'CST COFINS')}{campo('cofins_aliquota', 'Alíquota COFINS (%)', 'c3', true)}<Campo rotulo="IBS e CBS de todos os produtos do grupo" classe="c6"><Lista vazio="Definir por produto" valor={f.ibscbs_classificacao} aoMudar={(v) => setF({ ...f, ibscbs_classificacao: v, ibscbs_cst: CLASSES[v]?.cst ?? '' })} opcoes={Object.entries(CLASSES).map(([k, c]) => [k, c.nome])} /></Campo></div></JanelaForm>}
    </>
  );
}
