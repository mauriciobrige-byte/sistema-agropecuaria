import { useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, MessageCircle, SendHorizontal, ShoppingBasket, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { dataHoraBr } from '../../../shared/numeros.ts';
import { api } from '../lib/api.ts';
import { avisarErro, Janela, useDados, Vazio } from './base.tsx';

type Pendente = { vendedor_id: number; vendedor: string; autor: string; n: number; ultima: number; texto: string; quando: string; venda_id: number | null; venda_status: string | null };
export type DadosAvisos = { lado: 'caixa' | 'vendedor' | null; destaque: boolean; pendentes: Pendente[]; a_aceitar: number; voltaram: number; esquecidas: number };
type Alvo = { vendedor_id: number | null; venda_id?: number | null };

let abrir: (a: Alvo) => void = () => {};
/** Abre o chat de qualquer tela. O caixa diz com quem; o vendedor só fala com o caixa. */
export const abrirChat = (a: Alvo = { vendedor_id: null }) => abrir(a);
export const useAvisos = () => useDados<DadosAvisos>('/avisos', { manter: false }).data;

export function BotaoChat({ classe = 'leve' }: { classe?: string }) {
  const d = useAvisos();
  if (!d?.lado) return null;
  const n = d.pendentes.reduce((s, p) => s + p.n, 0);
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
  const total = d?.pendentes.reduce((s, p) => s + p.n, 0) ?? 0;
  const ultima = Math.max(0, ...(d?.pendentes.map((p) => p.ultima) ?? []));
  const espera = d?.a_aceitar ?? 0;
  const antes = useRef<{ ultima: number; espera: number } | null>(null);
  useEffect(() => {
    if (!d) return;
    if (d.destaque && (ultima > (antes.current?.ultima ?? 0) || espera > (antes.current?.espera ?? 0))) tocar();
    antes.current = { ultima, espera };
    if (espera < vistas) setVistas(espera);
  }, [d, ultima, espera]);
  // Quem está em outra aba ou programa vê o número no título da janela.
  useEffect(() => { const t = document.title.replace(/^\(\d+\) /, ''); document.title = total + espera ? `(${total + espera}) ${t}` : t; }, [total, espera, pathname]);
  if (!d?.lado || pathname.startsWith('/imprimir')) return null;
  const atualizar = () => { void qc.invalidateQueries({ predicate: (q) => /^\/(avisos|chat)/.test(String(q.queryKey[0])) }); };
  const adiar = (p: Pendente) => { setAdiados((a) => ({ ...a, [p.vendedor_id]: p.ultima })); setTimeout(() => setAdiados((a) => { const { [p.vendedor_id]: _, ...r } = a; return r; }), 120_000); };
  const cartoes = d.destaque && !alvo ? d.pendentes.filter((p) => (adiados[p.vendedor_id] ?? 0) < p.ultima) : [];
  const pilula = d.lado === 'caixa' && d.destaque && espera > vistas && pathname !== '/aceites' && !search.includes('pedido=');
  return (
    <>
      {(cartoes.length > 0 || pilula) && <div className={`flutua ${pathname === '/vender' ? 'na-venda' : ''}`}>
        {pilula && <div className="espera"><ShoppingBasket size={20} /><Link to="/aceites" className="cresce">{espera} {espera === 1 ? 'venda esperando' : 'vendas esperando'} você aceitar{d.esquecidas > 0 && `, ${d.esquecidas} de outro dia`}</Link><button className="bt leve p" aria-label="Lembrar depois" onClick={() => setVistas(espera)}><X size={16} /></button></div>}
        {cartoes.slice(0, 3).map((p) => <CartaoChat key={p.vendedor_id} p={p} lado={d.lado!} aoMudar={atualizar} aoAdiar={() => adiar(p)} />)}
        {cartoes.length > 3 && <button className="bt" onClick={() => abrirChat()}>Mais {cartoes.length - 3} para responder</button>}
      </div>}
      {alvo && <JanelaChat lado={d.lado} alvo={alvo} aoMudarAlvo={setAlvo} aoMudar={atualizar} pendentes={d.pendentes} aoFechar={() => { setAlvo(null); atualizar(); }} />}
    </>
  );
}

const Corrigir = ({ id, aoIr }: { id: number; aoIr?: () => void }) => <Link className="bt p pri" to={`/vender?pedido=${id}`} onClick={aoIr}>Corrigir venda {id}</Link>;

function CartaoChat({ p, lado, aoMudar, aoAdiar }: { p: Pendente; lado: 'caixa' | 'vendedor'; aoMudar: () => void; aoAdiar: () => void }) {
  const [t, setT] = useState('');
  const [indo, setIndo] = useState(false);
  const fazer = async (f: () => Promise<unknown>) => { setIndo(true); try { await f(); setT(''); aoMudar(); } catch (e) { avisarErro(e); } finally { setIndo(false); } };
  return (
    // As teclas digitadas aqui não podem acionar os atalhos da tela de venda.
    <section className="recado" aria-label={`Mensagem de ${p.autor}`} onKeyDown={(e) => e.stopPropagation()}>
      <header><MessageCircle size={18} /><b className="cresce corta">{lado === 'caixa' ? p.vendedor : `Caixa (${p.autor})`}</b>{p.n > 1 && <span className="selo alerta">{p.n} mensagens</span>}<span className="num mini">{p.quando.slice(11, 16)}</span><button className="bt leve p" aria-label="Lembrar em 2 minutos" title="Lembrar em 2 minutos" onClick={aoAdiar}><X size={16} /></button></header>
      <p className="pre" role="alert">{p.texto}</p>
      <form className="linha fixa" onSubmit={(e) => { e.preventDefault(); if (t.trim()) void fazer(() => api('POST', '/chat', { vendedor_id: p.vendedor_id, venda_id: p.venda_id, texto: t })); }}>
        <input className="ent cresce" value={t} maxLength={1000} placeholder="Responder" aria-label={`Responder a ${p.autor}`} onChange={(e) => setT(e.target.value)} /><button className="bt pri" disabled={indo || !t.trim()} aria-label="Enviar"><SendHorizontal size={17} /></button>
      </form>
      <div className="linha">
        {p.venda_id && p.venda_status === 'recusada' && lado === 'vendedor' ? <Corrigir id={p.venda_id} /> : p.venda_id && <Link className="bt p" to={`/vendas/${p.venda_id}`}>Ver venda {p.venda_id}</Link>}
        <button className="bt p" onClick={() => abrirChat({ vendedor_id: p.vendedor_id })}>Abrir conversa</button>
        <button className="bt p leve" disabled={indo} onClick={() => void fazer(() => api('POST', `/chat/${p.vendedor_id}/visto`, { ate: p.ultima }))}>Não precisa de resposta</button>
      </div>
    </section>
  );
}

function JanelaChat({ lado, alvo, aoMudarAlvo, aoMudar, aoFechar, pendentes }: { lado: 'caixa' | 'vendedor'; alvo: Alvo; aoMudarAlvo: (a: Alvo) => void; aoMudar: () => void; aoFechar: () => void; pendentes: Pendente[] }) {
  const lista = lado === 'caixa' && !alvo.vendedor_id;
  const q = useDados<any[]>(lista ? '/chat' : null, { cada: 5000 });
  if (!lista) return <Conversa key={alvo.vendedor_id} lado={lado} alvo={alvo} aoFechar={aoFechar} aoMudar={aoMudar} pendente={pendentes.find((p) => lado === 'vendedor' || p.vendedor_id === alvo.vendedor_id)} voltar={lado === 'caixa' ? () => aoMudarAlvo({ vendedor_id: null }) : undefined} />;
  return (
    <Janela titulo="Chat com os vendedores" aoFechar={aoFechar}>
      <div className="pilha p" style={{ minHeight: 240, alignContent: 'start' }}>
        {q.data?.map((v) => <button key={v.id} className="bt conversa" onClick={() => aoMudarAlvo({ vendedor_id: v.id })}><span className="cresce" style={{ minWidth: 0 }}><b>{v.nome}</b><span className="corta fraco mini">{v.ultima ? `${v.ultima.do_caixa ? 'Caixa: ' : ''}${v.ultima.texto}` : 'Nenhuma mensagem ainda'}</span></span>{v.pendentes > 0 ? <span className="selo alerta">{v.pendentes} para responder</span> : v.ultima && <span className="mini fraco num">{dataHoraBr(v.ultima.quando)}</span>}</button>)}
        {q.data && !q.data.length && <Vazio>Nenhum vendedor cadastrado. Quem pode vender e não aceita vendas no caixa aparece aqui.</Vazio>}
      </div>
    </Janela>
  );
}

function Conversa({ lado, alvo, aoFechar, aoMudar, voltar, pendente }: { lado: 'caixa' | 'vendedor'; alvo: Alvo; aoFechar: () => void; aoMudar: () => void; voltar?: () => void; pendente?: Pendente }) {
  const q = useDados<any>(`/chat/${alvo.vendedor_id ?? 0}`, { manter: false, cada: 4000 });
  const [t, setT] = useState('');
  const [venda, setVenda] = useState(alvo.venda_id ?? null);
  const [indo, setIndo] = useState(false);
  const fim = useRef<HTMLDivElement>(null);
  const ms: any[] = q.data?.mensagens ?? [];
  useEffect(() => { fim.current?.scrollIntoView({ block: 'end' }); }, [ms.at(-1)?.id]);
  const enviar = async () => {
    if (!t.trim() || indo) return;
    setIndo(true);
    try { await api('POST', '/chat', { vendedor_id: alvo.vendedor_id, venda_id: venda, texto: t }); setT(''); setVenda(null); aoMudar(); } catch (e) { avisarErro(e); } finally { setIndo(false); }
  };
  return (
    <Janela titulo={lado === 'caixa' ? q.data?.vendedor ?? 'Conversa' : 'Conversa com o caixa'} aoFechar={aoFechar} rodape={
      <form className="escrever" onSubmit={(e) => { e.preventDefault(); void enviar(); }}>
        {venda && <span className="selo info">Sobre a venda {venda}<button type="button" className="bt leve p" aria-label="Não citar a venda" onClick={() => setVenda(null)}><X size={13} /></button></span>}
        <div className="linha fixa"><textarea className="ent cresce" rows={2} maxLength={1000} autoFocus value={t} placeholder="Escreva a mensagem" aria-label="Mensagem" onChange={(e) => setT(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void enviar(); } }} /><button className="bt pri" disabled={indo || !t.trim()} aria-label="Enviar"><SendHorizontal size={18} /></button></div>
      </form>}>
      {voltar && <button className="bt p" onClick={voltar}><ChevronLeft size={15} />Todas as conversas</button>}
      <div className="falas">
        {ms.map((m) => <div key={m.id} className={!!m.do_caixa === (lado === 'caixa') ? 'fala minha' : 'fala'}>
          {!!m.do_caixa && <b className="mini">{m.autor}</b>}<div className="pre">{m.texto}</div>
          <span className="mini fraco num">{m.venda_id && <><Link to={`/vendas/${m.venda_id}`} onClick={aoFechar}>Venda {m.venda_id}</Link> · </>}{dataHoraBr(m.quando)}{!!m.do_caixa === (lado === 'caixa') && m.lida_em && ' · lida'}</span>
        </div>)}
        {q.data && !ms.length && <Vazio>Nenhuma mensagem ainda.</Vazio>}
        {pendente && <div className="linha" style={{ justifyContent: 'center' }}><button className="bt p leve" onClick={() => { void api('POST', `/chat/${pendente.vendedor_id}/visto`, { ate: pendente.ultima }).then(aoMudar, avisarErro); }}>Não precisa de resposta</button></div>}
        <div ref={fim} />
      </div>
    </Janela>
  );
}
