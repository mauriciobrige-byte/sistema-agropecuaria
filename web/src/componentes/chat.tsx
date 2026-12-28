import { useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, MessageCircle, RefreshCw, ScanBarcode, SendHorizontal, ShoppingBasket, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { dataHoraBr, reais } from '../../../shared/numeros.ts';
import { api } from '../lib/api.ts';
import { EnviarBoletos } from '../paginas/Pagar.tsx';
import { avisarErro, Janela, useDados, Vazio } from './base.tsx';

type Pendente = { vendedor_id: number; vendedor: string; autor: string; n: number; ultima: number; texto: string; quando: string; venda_id: number | null; venda_status: string | null };
type Direta = { pessoa_id: number; autor: string; n: number; ultima: number; texto: string; quando: string };
export type DadosAvisos = { lado: 'caixa' | 'vendedor' | null; destaque: boolean; pendentes: Pendente[]; diretas: Direta[]; a_aceitar: number; voltaram: number; esquecidas: number; boletos: { hora: string; n: number; total: number } | null };
/** `lista`: escolher com quem falar. `pessoa_id`: conversa direta. Sem os dois: a conversa com o caixa. */
type Alvo = { vendedor_id?: number | null; venda_id?: number | null; pessoa_id?: number; lista?: boolean };

let abrir: (a: Alvo) => void = () => {};
/** Abre o chat de qualquer tela. Pelo botão do topo, a pessoa escolhe com quem quer falar. */
export const abrirChat = (a: Alvo = { lista: true }) => abrir(a);
export const useAvisos = () => useDados<DadosAvisos>('/avisos', { manter: false }).data;

export function BotaoChat({ classe = 'leve' }: { classe?: string }) {
  const d = useAvisos();
  if (!d) return null;
  const n = [...d.pendentes, ...d.diretas].reduce((s, p) => s + p.n, 0);
  return <button className={`bt ${classe}`} onClick={() => abrirChat()} title="Chat da loja" aria-label={n ? `Chat da loja, ${n} para responder` : 'Chat da loja'}><MessageCircle size={18} />{n > 0 && <span className="selo alerta">{n}</span>}</button>;
}

/** Dois toques curtos. O navegador só deixa tocar depois do primeiro clique na página. */
let som: AudioContext | null = null;
function tocar() {
  try {
    som ??= new AudioContext();
    void som.resume();
    [0, 0.18].forEach((t, i) => {
      const o = som!.createOscillator(), g = som!.createGain();
      o.frequency.value = i ? 880 : 660;
      g.gain.setValueAtTime(0.12, som!.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.001, som!.currentTime + t + 0.16);
      o.connect(g).connect(som!.destination);
      o.start(som!.currentTime + t);
      o.stop(som!.currentTime + t + 0.17);
    });
  } catch { /* sem som, o aviso continua na tela */ }
}

/** Fica por cima de qualquer tela: o cartão só sai quando a pessoa responde ou diz que não precisa de resposta. */
export function Chat() {
  const qc = useQueryClient();
  const { pathname, search } = useLocation();
  const d = useDados<DadosAvisos>('/avisos', { manter: false, cada: 5000, fundo: true }).data;
  const [alvo, setAlvo] = useState<Alvo | null>(null);
  const [adiados, setAdiados] = useState<Record<number, number>>({});
  const [vistas, setVistas] = useState(0);
  useEffect(() => { abrir = setAlvo; return () => { abrir = () => {}; }; }, []);
  const total = d ? [...d.pendentes, ...d.diretas].reduce((s, p) => s + p.n, 0) : 0;
  const ultima = Math.max(0, ...(d?.pendentes.map((p) => p.ultima) ?? []));
  const direta = Math.max(0, ...(d?.diretas.map((p) => p.ultima) ?? []));
  const espera = d?.a_aceitar ?? 0;
  const antes = useRef<{ ultima: number; espera: number; direta: number } | null>(null);
  useEffect(() => {
    if (!d) return;
    if (direta > (antes.current?.direta ?? 0) || d.destaque && (ultima > (antes.current?.ultima ?? 0) || espera > (antes.current?.espera ?? 0))) tocar();
    antes.current = { ultima, espera, direta };
    if (espera < vistas) setVistas(espera);
  }, [d, ultima, espera, direta]);
  const [naTela, setNaTela] = useState<number | null>(null);
  useEffect(() => { ouvirVenda = setNaTela; return () => { ouvirVenda = null; }; }, []);
  const boletos = !!d?.boletos;
  useEffect(() => { if (boletos) tocar(); }, [boletos]);
  // Quem está em outra aba ou programa vê o número no título da janela.
  useEffect(() => { const t = document.title.replace(/^\(\d+\) /, ''); const n = total + espera + (boletos ? 1 : 0); document.title = n ? `(${n}) ${t}` : t; }, [total, espera, boletos, pathname]);
  // O sistema foi atualizado com esta tela aberta: ela ainda é a antiga até recarregar.
  const versao = useDados<{ versao: string }>('/inicio', { cada: 60_000 }).data?.versao;
  const minha = useRef<string | null>(null);
  if (versao && !minha.current) minha.current = versao;
  const velha = !!versao && versao !== minha.current;
  if (!d || pathname.startsWith('/imprimir')) return null;
  const atualizar = () => { void qc.invalidateQueries({ predicate: (q) => /^\/(avisos|chat)/.test(String(q.queryKey[0])) }); };
  const adiar = (p: Pendente) => { setAdiados((a) => ({ ...a, [p.vendedor_id]: p.ultima })); setTimeout(() => setAdiados((a) => { const { [p.vendedor_id]: _, ...r } = a; return r; }), 120_000); };
  const cartoes = d.destaque && !alvo ? d.pendentes.filter((p) => (adiados[p.vendedor_id] ?? 0) < p.ultima && !(p.venda_status === 'recusada' && p.venda_id === naTela && pathname === '/vender')) : [];
  // Mensagem direta usa o número negativo da pessoa, para não se misturar com as do caixa ao adiar.
  const diretas = alvo ? [] : d.diretas.filter((p) => (adiados[-p.pessoa_id] ?? 0) < p.ultima);
  const adiarDireta = (p: Direta) => adiar({ vendedor_id: -p.pessoa_id, ultima: p.ultima } as Pendente);
  const pilula = d.lado === 'caixa' && d.destaque && espera > vistas && pathname !== '/aceites' && !search.includes('pedido=');
  return (
    <>
      {(cartoes.length > 0 || diretas.length > 0 || pilula || d.boletos || velha) && <div className={`flutua ${pathname === '/vender' ? 'na-venda' : ''}`}>
        {velha && <div className="espera"><RefreshCw size={20} /><span className="cresce">O sistema foi atualizado.{pathname === '/vender' && ' Termine a venda e recarregue.'}</span><button className="bt p" onClick={() => location.reload()}>Recarregar</button></div>}
        {d.boletos && <CartaoBoletos b={d.boletos} aoMudar={atualizar} />}
        {pilula && <div className="espera"><ShoppingBasket size={20} /><Link to="/aceites" className="cresce">{espera} {espera === 1 ? 'venda esperando' : 'vendas esperando'} você aceitar{d.esquecidas > 0 && `, ${d.esquecidas} de outro dia`}</Link><button className="bt leve p" aria-label="Lembrar depois" onClick={() => setVistas(espera)}><X size={16} /></button></div>}
        {diretas.slice(0, 3).map((p) => <CartaoChat key={`d${p.pessoa_id}`} p={{ ...p, vendedor_id: 0, vendedor: p.autor, venda_id: null, venda_status: null }} pessoa={p.pessoa_id} lado="caixa" aoMudar={atualizar} aoAdiar={() => adiarDireta(p)} />)}
        {cartoes.slice(0, 3).map((p) => <CartaoChat key={p.vendedor_id} p={p} lado={d.lado!} aoMudar={atualizar} aoAdiar={() => adiar(p)} />)}
        {cartoes.length > 3 && <button className="bt" onClick={() => abrirChat()}>Mais {cartoes.length - 3} para responder</button>}
      </div>}
      {alvo && <JanelaChat lado={d.lado} alvo={alvo} aoMudarAlvo={setAlvo} aoMudar={atualizar} pendentes={d.pendentes} diretas={d.diretas} aoFechar={() => { setAlvo(null); atualizar(); }} />}
    </>
  );
}

/** A venda que está aberta na tela de venda agora. */
let ouvirVenda: ((id: number | null) => void) | null = null;
export const vendaNaTela = (id: number | null) => ouvirVenda?.(id);
const Corrigir = ({ id, aoIr }: { id: number; aoIr?: () => void }) => <Link className="bt p pri" to={`/vender?pedido=${id}`} onClick={aoIr}>Editar venda {id}</Link>;

function CartaoChat({ p, pessoa, lado, aoMudar, aoAdiar }: { p: Pendente; pessoa?: number; lado: 'caixa' | 'vendedor'; aoMudar: () => void; aoAdiar: () => void }) {
  const [t, setT] = useState('');
  const [indo, setIndo] = useState(false);
  const fazer = async (f: () => Promise<unknown>) => { setIndo(true); try { await f(); setT(''); aoMudar(); } catch (e) { avisarErro(e); } finally { setIndo(false); } };
  return (
    // As teclas digitadas aqui não podem acionar os atalhos da tela de venda.
    <section className="recado" aria-label={`Mensagem de ${p.autor}`} onKeyDown={(e) => e.stopPropagation()}>
      <header><MessageCircle size={18} /><b className="cresce corta">{lado === 'caixa' ? p.vendedor : `Caixa (${p.autor})`}</b>{p.n > 1 && <span className="selo alerta">{p.n} mensagens</span>}<span className="num mini">{p.quando.slice(11, 16)}</span><button className="bt leve p" aria-label="Lembrar em 2 minutos" title="Lembrar em 2 minutos" onClick={aoAdiar}><X size={16} /></button></header>
      <p className="pre" role="alert">{p.texto}</p>
      <form className="linha fixa" onSubmit={(e) => { e.preventDefault(); if (t.trim()) void fazer(() => (pessoa ? api('POST', `/chat/pessoa/${pessoa}`, { texto: t }) : api('POST', '/chat', { vendedor_id: p.vendedor_id, venda_id: p.venda_id, texto: t }))); }}>
        <input className="ent cresce" value={t} maxLength={1000} placeholder="Responder" aria-label={`Responder a ${p.autor}`} onChange={(e) => setT(e.target.value)} /><button className="bt pri" disabled={indo || !t.trim()} aria-label="Enviar"><SendHorizontal size={17} /></button>
      </form>
      <div className="linha">
        {p.venda_id && p.venda_status === 'recusada' && lado === 'vendedor' ? <Corrigir id={p.venda_id} /> : p.venda_id && <Link className="bt p" to={`/vendas/${p.venda_id}`}>Ver venda {p.venda_id}</Link>}
        <button className="bt p" onClick={() => abrirChat(pessoa ? { pessoa_id: pessoa } : { vendedor_id: p.vendedor_id })}>Abrir conversa</button>
        <button className="bt p leve" disabled={indo} onClick={() => void fazer(() => api('POST', pessoa ? `/chat/pessoa/${pessoa}/visto` : `/chat/${p.vendedor_id}/visto`, { ate: p.ultima }))}>Não precisa de resposta</button>
      </div>
    </section>
  );
}

type Resumo = { ultima: { texto: string; quando: string; do_caixa?: number; minha?: number } | null; pendentes: number };
function LinhaConversa({ nome, dica, r, aoAbrir }: { nome: string; dica?: string; r: Resumo; aoAbrir: () => void }) {
  return <button className="bt conversa" onClick={aoAbrir}><span className="cresce" style={{ minWidth: 0 }}><b>{nome}</b>{dica && <span className="fraco mini"> {dica}</span>}<span className="corta fraco mini">{r.ultima ? `${r.ultima.minha ? 'Você: ' : r.ultima.do_caixa ? 'Caixa: ' : ''}${r.ultima.texto}` : 'Nenhuma mensagem ainda'}</span></span>{r.pendentes > 0 ? <span className="selo alerta">{r.pendentes} para responder</span> : r.ultima && <span className="mini fraco num">{dataHoraBr(r.ultima.quando)}</span>}</button>;
}
function JanelaChat({ lado, alvo, aoMudarAlvo, aoMudar, aoFechar, pendentes, diretas }: { lado: 'caixa' | 'vendedor' | null; alvo: Alvo; aoMudarAlvo: (a: Alvo) => void; aoMudar: () => void; aoFechar: () => void; pendentes: Pendente[]; diretas: Direta[] }) {
  const lista = alvo.lista || (!alvo.pessoa_id && (!lado || (lado === 'caixa' && !alvo.vendedor_id)));
  const q = useDados<{ caixa: Resumo | null; vendedores: (Resumo & { id: number; nome: string })[]; pessoas: (Resumo & { id: number; nome: string; perfil: string })[] }>(lista ? '/chat' : null, { cada: 5000 });
  const voltar = () => aoMudarAlvo({ lista: true });
  if (!lista) {
    const direta = diretas.find((p) => p.pessoa_id === alvo.pessoa_id);
    const pendente = alvo.pessoa_id ? direta && { rota: `/chat/pessoa/${alvo.pessoa_id}`, ate: direta.ultima } : pendentes.filter((p) => lado === 'vendedor' || p.vendedor_id === alvo.vendedor_id).map((p) => ({ rota: `/chat/${p.vendedor_id}`, ate: p.ultima }))[0];
    return <Conversa key={`${alvo.pessoa_id}/${alvo.vendedor_id}`} lado={lado ?? 'vendedor'} alvo={alvo} aoFechar={aoFechar} aoMudar={aoMudar} pendente={pendente} voltar={voltar} />;
  }
  const d = q.data;
  return (
    <Janela titulo="Com quem você quer falar?" aoFechar={aoFechar}>
      <div className="pilha p" style={{ minHeight: 240, alignContent: 'start' }}>
        {d?.caixa && <LinhaConversa nome="Caixa" dica="quem estiver lá" r={d.caixa} aoAbrir={() => aoMudarAlvo({ vendedor_id: null })} />}
        {!!d?.vendedores.length && <h3>Sobre vendas, como caixa</h3>}
        {d?.vendedores.map((v) => <LinhaConversa key={v.id} nome={v.nome} r={v} aoAbrir={() => aoMudarAlvo({ vendedor_id: v.id })} />)}
        {!!d?.pessoas.length && <h3>Direto com a pessoa</h3>}
        {d?.pessoas.map((v) => <LinhaConversa key={v.id} nome={v.nome} dica={v.perfil} r={v} aoAbrir={() => aoMudarAlvo({ pessoa_id: v.id })} />)}
        {d && !d.pessoas.length && <Vazio>Você é a única pessoa cadastrada. Cadastre a equipe em Usuários.</Vazio>}
      </div>
    </Janela>
  );
}

function Conversa({ lado, alvo, aoFechar, aoMudar, voltar, pendente }: { lado: 'caixa' | 'vendedor'; alvo: Alvo; aoFechar: () => void; aoMudar: () => void; voltar?: () => void; pendente?: { rota: string; ate: number } }) {
  const p = alvo.pessoa_id;
  const q = useDados<any>(p ? `/chat/pessoa/${p}` : `/chat/${alvo.vendedor_id ?? 0}`, { manter: false, cada: 4000 });
  const [t, setT] = useState('');
  const [venda, setVenda] = useState(alvo.venda_id ?? null);
  const [indo, setIndo] = useState(false);
  const fim = useRef<HTMLDivElement>(null);
  const ms: any[] = q.data?.mensagens ?? [];
  const minha = (m: any) => (p ? !!m.minha : !!m.do_caixa === (lado === 'caixa'));
  useEffect(() => { fim.current?.scrollIntoView({ block: 'end' }); }, [ms.at(-1)?.id]);
  const enviar = async () => {
    if (!t.trim() || indo) return;
    setIndo(true);
    try { await (p ? api('POST', `/chat/pessoa/${p}`, { texto: t }) : api('POST', '/chat', { vendedor_id: alvo.vendedor_id, venda_id: venda, texto: t })); setT(''); setVenda(null); aoMudar(); } catch (e) { avisarErro(e); } finally { setIndo(false); }
  };
  return (
    <Janela titulo={p ? q.data?.nome ?? 'Conversa' : lado === 'caixa' ? q.data?.vendedor ?? 'Conversa' : 'Conversa com o caixa'} aoFechar={aoFechar} rodape={
      <form className="escrever" onSubmit={(e) => { e.preventDefault(); void enviar(); }}>
        {venda && <span className="selo info">Sobre a venda {venda}<button type="button" className="bt leve p" aria-label="Não citar a venda" onClick={() => setVenda(null)}><X size={13} /></button></span>}
        <div className="linha fixa"><textarea className="ent cresce" rows={2} maxLength={1000} autoFocus value={t} placeholder="Escreva a mensagem" aria-label="Mensagem" onChange={(e) => setT(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void enviar(); } }} /><button className="bt pri" disabled={indo || !t.trim()} aria-label="Enviar"><SendHorizontal size={18} /></button></div>
      </form>}>
      {voltar && <button className="bt p" onClick={voltar}><ChevronLeft size={15} />Todas as conversas</button>}
      <div className="falas">
        {ms.map((m) => <div key={m.id} className={minha(m) ? 'fala minha' : 'fala'}>
          {!!m.do_caixa && <b className="mini">{m.autor}</b>}<div className="pre">{m.texto}</div>
          <span className="mini fraco num">{m.venda_id && <><Link to={`/vendas/${m.venda_id}`} onClick={aoFechar}>Venda {m.venda_id}</Link> · </>}{dataHoraBr(m.quando)}{minha(m) && m.lida_em && ' · lida'}</span>
        </div>)}
        {q.data && !ms.length && <Vazio>Nenhuma mensagem ainda.</Vazio>}
        {pendente && <div className="linha" style={{ justifyContent: 'center' }}><button className="bt p leve" onClick={() => { void api('POST', `${pendente.rota}/visto`, { ate: pendente.ate }).then(aoMudar, avisarErro); }}>Não precisa de resposta</button></div>}
        <div ref={fim} />
      </div>
    </Janela>
  );
}

/** O lembrete que a própria pessoa marcou em Boletos a pagar. Só sai quando ela responde. */
function CartaoBoletos({ b, aoMudar }: { b: { hora: string; n: number; total: number }; aoMudar: () => void }) {
  const [indo, setIndo] = useState(false);
  const responder = async (adiar?: number) => { setIndo(true); try { await api('POST', '/pagar/lembrete/responder', { adiar }); aoMudar(); } catch (e) { avisarErro(e); } finally { setIndo(false); } };
  return <section className="recado" aria-label="Lembrete dos boletos" onKeyDown={(e) => e.stopPropagation()}>
    <header><ScanBarcode size={18} /><b className="cresce">Enviar os boletos do dia</b><span className="num mini">{b.hora}</span></header>
    <p role="alert">{b.n === 1 ? 'Há 1 boleto' : `Há ${b.n} boletos`} para pagar hoje, no total de <b className="num">{reais(b.total)}</b>.</p>
    <div className="linha"><Link className="bt p pri" to="/pagar">Ver boletos</Link><EnviarBoletos p="p" /><button className="bt p" disabled={indo} onClick={() => void responder()}>Já enviei</button><button className="bt p leve" disabled={indo} onClick={() => void responder(10)}>Lembrar em 10 min</button></div>
  </section>;
}
