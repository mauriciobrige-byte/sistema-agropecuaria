import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Info, Search, X } from 'lucide-react';
import { type InputHTMLAttributes, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { lerNumero, somaDias, somaMeses } from '../../../shared/numeros.ts';
import { api, consulta, ErroApi, pegar } from '../lib/api.ts';
import { Voltar } from './voltar.tsx';

/* ---------- Avisos ---------- */
type Aviso = { id: number; texto: string; erro?: boolean };
let mostrar: (a: Aviso) => void = () => {};
let seq = 0;
export const avisar = (texto: string) => mostrar({ id: ++seq, texto });
export const avisarErro = (e: unknown) => mostrar({ id: ++seq, erro: true, texto: e instanceof Error ? e.message : String(e) });
export function Avisos() {
  const [l, setL] = useState<Aviso[]>([]);
  useEffect(() => {
    mostrar = (a) => {
      setL((x) => [...x.slice(-3), a]);
      setTimeout(() => setL((x) => x.filter((y) => y.id !== a.id)), a.erro ? 8000 : 3500);
    };
  }, []);
  return (
    <div className="avisos" role="status" aria-live="polite">
      {l.map((a) => <div key={a.id} className={a.erro ? 'erro' : ''}>{a.erro ? <AlertTriangle size={18} /> : <CheckCircle2 size={18} />}<span className="cresce">{a.texto}</span></div>)}
    </div>
  );
}

/* ---------- Dados ---------- */
export const useDados = <T = any,>(url: string | null, op: { manter?: boolean; cada?: number; fundo?: boolean } = {}) =>
  useQuery<T, ErroApi>({ queryKey: [url], queryFn: () => pegar<T>(url!), enabled: !!url, placeholderData: op.manter === false ? undefined : (a: any) => a, refetchInterval: op.cada, refetchIntervalInBackground: op.fundo });
/** Grava e atualiza todas as telas abertas. */
export function useGravar<R = any>(ok?: string | null, depois?: (r: R) => void) {
  const qc = useQueryClient();
  return useMutation<R, ErroApi, [string, string, unknown?]>({
    mutationFn: ([m, u, c]) => api<R>(m, u, m === 'DELETE' ? undefined : (c ?? {})),
    onSuccess: (r) => {
      void qc.invalidateQueries();
      if (ok) avisar(ok);
      depois?.(r);
    },
    onError: avisarErro,
  });
}
export function useAtraso<T>(v: T, ms = 220): T {
  const [x, setX] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => setX(v), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return x;
}

/* ---------- Estrutura ---------- */
/** `voltar`: verdadeiro volta para a tela de onde a pessoa veio; um caminho volta sempre para ele. */
export function Pagina({ titulo, sub, acoes, voltar, sujo, children }: { titulo: ReactNode; sub?: ReactNode; acoes?: ReactNode; voltar?: true | string; sujo?: boolean; children: ReactNode }) {
  const pagina = <div className="pagina"><div className="cabeca"><div><h1>{titulo}</h1>{sub && <p>{sub}</p>}</div>{acoes && <div className="linha">{acoes}</div>}</div>{children}</div>;
  // O botão fica fora da grade: dentro dela, não acompanharia a rolagem.
  return voltar ? <div className="com-voltar"><Voltar para={voltar === true ? undefined : voltar} sujo={sujo} />{pagina}</div> : pagina;
}
export function Cartao({ titulo, acoes, children, dentro = true }: { titulo?: ReactNode; acoes?: ReactNode; children: ReactNode; dentro?: boolean }) {
  return <section className="cartao">{(titulo || acoes) && <header><h2>{titulo}</h2>{acoes && <div className="linha">{acoes}</div>}</header>}{dentro ? <div style={{ padding: 18 }}>{children}</div> : children}</section>;
}
export function Faixa({ tipo = 'info', children }: { tipo?: 'info' | 'alerta' | 'ruim' | 'bom'; children: ReactNode }) {
  const I = tipo === 'info' ? Info : tipo === 'bom' ? CheckCircle2 : AlertTriangle;
  return <div className={`faixa ${tipo}`}><I size={18} /><div className="cresce">{children}</div></div>;
}
/** No celular, cada linha vira um cartão, com o nome da coluna ao lado do valor: nada fica escondido do lado direito. */
export function Tabela({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelectorAll('table').forEach((t) => {
      const nomes = [...t.querySelectorAll('thead th')].map((h) => h.textContent ?? '');
      t.querySelectorAll('tbody tr').forEach((l) => [...l.children].forEach((c, i) => { (c as HTMLElement).dataset.rotulo = nomes[i] ?? ''; (c as HTMLElement).toggleAttribute('data-vazia', !c.textContent?.trim() && !c.querySelector('input, select, button, a, svg, img')); }));
    });
  });
  return <div className="rolagem cartoes" ref={ref}>{children}</div>;
}
export const Vazio = ({ children, acao }: { children: ReactNode; acao?: ReactNode }) => <div className="vazio"><div>{children}</div>{acao}</div>;
export const Carregando = () => <div className="fio">Carregando…</div>;
export function Estado({ q, children }: { q: { isPending: boolean; error: Error | null; refetch: () => void }; children: ReactNode }) {
  if (q.isPending) return <Carregando />;
  if (q.error) return <Vazio acao={<button className="bt" onClick={() => q.refetch()}>Tentar de novo</button>}>{q.error.message}</Vazio>;
  return children;
}

export function Janela({ titulo, aoFechar, children, rodape, tam = '' }: { titulo: ReactNode; aoFechar: () => void; children: ReactNode; rodape?: ReactNode; tam?: '' | 'g' | 'gg' }) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    const antes = document.activeElement as HTMLElement | null;
    if (!ref.current?.contains(document.activeElement)) (ref.current?.querySelector<HTMLElement>('.corpo input:not([type=checkbox]), .corpo select, .corpo textarea') ?? ref.current)?.focus();
    return () => antes?.focus?.();
  }, []);
  return (
    <div className="veu" onMouseDown={(e) => e.target === e.currentTarget && aoFechar()}>
      <div ref={ref} tabIndex={-1} className={`janela ${tam}`} role="dialog" aria-modal="true" aria-labelledby={id}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') { e.preventDefault(); aoFechar(); }
          if (e.key === 'Tab') {
            const f = [...ref.current!.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select, textarea, a[href]')].filter((x) => x.offsetParent);
            const alvo = e.shiftKey ? f[0] : f.at(-1);
            if (document.activeElement === alvo) { e.preventDefault(); (e.shiftKey ? f.at(-1) : f[0])?.focus(); }
          }
        }}>
        <header><h2 id={id}>{titulo}</h2><button className="bt leve p" onClick={aoFechar} aria-label="Fechar"><X size={18} /></button></header>
        <div className="corpo">{children}</div>
        {rodape && <footer>{rodape}</footer>}
      </div>
    </div>
  );
}

/** Janela com formulário: Enter grava, o botão trava enquanto envia. */
export function JanelaForm({ titulo, aoFechar, aoGravar, gravando, botao = 'Salvar', perigo, children, tam, extra, espera }: { titulo: ReactNode; aoFechar: () => void; aoGravar: () => void; gravando?: boolean; botao?: string; perigo?: boolean; children: ReactNode; tam?: '' | 'g' | 'gg'; extra?: ReactNode; /** Enquanto houver, o botão principal fica parado com este texto. */ espera?: string }) {
  const id = useId();
  return (
    <Janela titulo={titulo} aoFechar={aoFechar} tam={tam} rodape={<>{extra}<button className="bt" type="button" onClick={aoFechar}>Voltar</button><button className={`bt ${perigo ? 'perigo' : 'pri'}`} form={id} disabled={gravando || !!espera}>{espera ?? (gravando ? 'Aguarde…' : botao)}</button></>}>
      <form id={id} onSubmit={(e) => { e.preventDefault(); if (!gravando && !espera) aoGravar(); }}>{children}</form>
    </Janela>
  );
}
export function PedirMotivo({ titulo, texto, botao, minimo = 5, aoConfirmar, aoFechar, gravando }: { titulo: string; texto: ReactNode; botao: string; minimo?: number; aoConfirmar: (m: string) => void; aoFechar: () => void; gravando?: boolean }) {
  const [m, setM] = useState('');
  return (
    <JanelaForm titulo={titulo} aoFechar={aoFechar} botao={botao} perigo gravando={gravando} aoGravar={() => (m.trim().length < minimo ? avisarErro(`Escreva pelo menos ${minimo} letras.`) : aoConfirmar(m.trim()))}>
      <div className="pilha"><div>{texto}</div><Campo rotulo="Motivo"><textarea className="ent" value={m} onChange={(e) => setM(e.target.value)} maxLength={255} /></Campo></div>
    </JanelaForm>
  );
}

/* ---------- Campos ---------- */
export function Campo({ rotulo, dica, classe = '', children }: { rotulo: ReactNode; dica?: ReactNode; classe?: string; children: ReactNode }) {
  return <label className={`campo ${classe}`}><span>{rotulo}</span>{children}{dica && <small>{dica}</small>}</label>;
}
type EntProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>;
export function Texto({ valor, aoMudar, className = '', ...p }: EntProps & { valor: string | null | undefined; aoMudar: (v: string) => void }) {
  return <input {...p} className={`ent ${className}`} value={valor ?? ''} onChange={(e) => aoMudar(e.target.value)} />;
}
/** Campo numérico em pt-BR. `casas` = 2 para dinheiro e %, 3 para quantidade, 4 para custo, 0 para inteiro. */
export function Numero({ valor, aoMudar, casas = 2, minimo2 = casas === 2 || casas === 4, className = '', ler = (x) => lerNumero(x, casas), ...p }: EntProps & { ler?: (t: string) => number | null; valor: number | null | undefined; aoMudar: (v: number | null) => void; casas?: number; minimo2?: boolean }) {
  const f = (v: number | null | undefined) => (v === null || v === undefined ? '' : (v / 10 ** casas).toLocaleString('pt-BR', { minimumFractionDigits: minimo2 ? 2 : 0, maximumFractionDigits: casas, useGrouping: false }));
  const [t, setT] = useState(f(valor));
  const foco = useRef(false);
  useEffect(() => {
    if (!foco.current) setT(f(valor));
  }, [valor]);
  return (
    <input {...p} className={`ent num ${className}`} inputMode="decimal" autoComplete="off" value={t}
      onFocus={(e) => { foco.current = true; e.target.select(); p.onFocus?.(e); }}
      onBlur={(e) => { foco.current = false; setT(f(ler(t))); p.onBlur?.(e); }}
      onChange={(e) => { setT(e.target.value); aoMudar(ler(e.target.value)); }} />
  );
}
export function Lista({ valor, aoMudar, opcoes, vazio, ...p }: { valor: string | number | null | undefined; aoMudar: (v: string) => void; opcoes: readonly (readonly [string | number, string])[]; vazio?: string; disabled?: boolean; required?: boolean; 'aria-label'?: string }) {
  return <select {...p} className="ent" value={valor ?? ''} onChange={(e) => aoMudar(e.target.value)}>{vazio !== undefined && <option value="">{vazio}</option>}{opcoes.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select>;
}
export function Marcar({ valor, aoMudar, children, dica, disabled }: { valor: unknown; aoMudar: (v: boolean) => void; children: ReactNode; dica?: ReactNode; disabled?: boolean }) {
  return <label className="marca-op"><input type="checkbox" checked={!!valor} disabled={disabled} onChange={(e) => aoMudar(e.target.checked)} /><span>{children}{dica && <small>{dica}</small>}</span></label>;
}
export function Segmento<T extends string>({ valor, aoMudar, opcoes }: { valor: T; aoMudar: (v: T) => void; opcoes: readonly (readonly [T, ReactNode])[] }) {
  return <div className="seg" role="group">{opcoes.map(([v, n]) => <button key={v} type="button" className={v === valor ? 'on' : ''} aria-pressed={v === valor} onClick={() => aoMudar(v)}>{n}</button>)}</div>;
}
export function Abas<T extends string>({ valor, aoMudar, opcoes }: { valor: T; aoMudar: (v: T) => void; opcoes: readonly (readonly [T, ReactNode])[] }) {
  const ref = useRef<HTMLDivElement>(null);
  // No celular a aba aberta pode estar fora da tela.
  useEffect(() => { const c = ref.current; const b = c?.querySelector<HTMLElement>('.on'); if (c && b) c.scrollLeft += b.getBoundingClientRect().left - c.getBoundingClientRect().left - 40; }, [valor]);
  return <div className="abas" role="tablist" ref={ref}>{opcoes.map(([v, n]) => <button key={v} role="tab" type="button" aria-selected={v === valor} className={v === valor ? 'on' : ''} onClick={() => aoMudar(v)}>{n}</button>)}</div>;
}
export function CampoBusca({ valor, aoMudar, placeholder, autoFocus }: { valor: string; aoMudar: (v: string) => void; placeholder: string; autoFocus?: boolean }) {
  return <div style={{ position: 'relative', flex: '1 1 260px', maxWidth: 460 }}><Search size={17} style={{ position: 'absolute', left: 12, top: 12, color: 'var(--tinta3)' }} /><input className="ent" style={{ paddingLeft: 36 }} value={valor} autoFocus={autoFocus} placeholder={placeholder} aria-label={placeholder} onChange={(e) => aoMudar(e.target.value)} /></div>;
}

export const hojeIso = () => new Date().toLocaleDateString('sv-SE');
export type Per = { de: string; ate: string };
export function periodoPadrao(tipo: 'hoje' | 'mes' | '30d'): Per {
  const h = hojeIso();
  return tipo === 'hoje' ? { de: h, ate: h } : tipo === 'mes' ? { de: `${h.slice(0, 8)}01`, ate: h } : { de: somaDias(h, -29), ate: h };
}
export function Periodo({ valor, aoMudar }: { valor: Per; aoMudar: (p: Per) => void }) {
  const h = hojeIso();
  const mes = `${h.slice(0, 8)}01`;
  const ops: [string, Per][] = [['Hoje', { de: h, ate: h }], ['Ontem', { de: somaDias(h, -1), ate: somaDias(h, -1) }], ['7 dias', { de: somaDias(h, -6), ate: h }], ['Este mês', { de: mes, ate: h }], ['Mês passado', { de: somaMeses(mes, -1), ate: somaDias(mes, -1) }]];
  return (
    <div className="linha">
      <div className="seg">{ops.map(([n, p]) => <button key={n} type="button" className={p.de === valor.de && p.ate === valor.ate ? 'on' : ''} onClick={() => aoMudar(p)}>{n}</button>)}</div>
      <div className="linha fixa" style={{ gap: 6 }}>
        <input type="date" className="ent" style={{ width: 150 }} aria-label="De" value={valor.de} max={valor.ate} onChange={(e) => e.target.value && aoMudar({ ...valor, de: e.target.value })} />
        <span className="fraco">a</span>
        <input type="date" className="ent" style={{ width: 150 }} aria-label="Até" value={valor.ate} min={valor.de} onChange={(e) => e.target.value && aoMudar({ ...valor, ate: e.target.value })} />
      </div>
    </div>
  );
}

/* ---------- Busca com sugestões ---------- */
export function Escolher<T extends { id: number; nome: string }>({ url, valor, aoEscolher, placeholder, detalhe, autoFocus, filtro = '' }: { url: string; valor?: string | null; aoEscolher: (x: T | null) => void; placeholder: string; detalhe?: (x: T) => ReactNode; autoFocus?: boolean; filtro?: string }) {
  const [t, setT] = useState('');
  const [aberto, setAberto] = useState(false);
  const [sel, setSel] = useState(0);
  const termo = useAtraso(t);
  const q = useDados<any>(aberto && termo.trim() ? `${url}${consulta({ q: termo, tam: 12 })}${filtro}` : null);
  const itens: T[] = q.data ? (Array.isArray(q.data) ? q.data : q.data.itens).slice(0, 12) : [];
  if (valor) return <div className="linha fixa ent" style={{ padding: '4px 6px 4px 12px' }}><span className="cresce corta">{valor}</span><button type="button" className="bt leve p" onClick={() => aoEscolher(null)} aria-label="Trocar"><X size={16} /></button></div>;
  const pegarItem = (x: T | undefined) => { if (x) { aoEscolher(x); setT(''); setAberto(false); } };
  return (
    <div style={{ position: 'relative' }}>
      <input className="ent" value={t} placeholder={placeholder} autoFocus={autoFocus} autoComplete="off" role="combobox" aria-expanded={aberto && !!itens.length}
        onChange={(e) => { setT(e.target.value); setAberto(true); setSel(0); }} onBlur={() => setTimeout(() => setAberto(false), 180)} onFocus={() => setAberto(true)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(s + 1, itens.length - 1)); }
          if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
          if (e.key === 'Enter' && aberto && t) { e.preventDefault(); if (termo === t) pegarItem(itens[sel]); }
        }} />
      {aberto && termo.trim() && q.data && (
        <div className="sugestoes">
          {itens.map((x, i) => <button type="button" key={x.id} className={i === sel ? 'on' : ''} onMouseDown={(e) => { e.preventDefault(); pegarItem(x); }}><span className="corta">{x.nome}</span>{detalhe && <span className="fraco mini num" style={{ whiteSpace: 'nowrap' }}>{detalhe(x)}</span>}</button>)}
          {!itens.length && <div className="fraco" style={{ padding: 12 }}>Nada encontrado.</div>}
        </div>
      )}
    </div>
  );
}

export function Paginas({ pagina, total, tam, aoMudar }: { pagina: number; total: number; tam: number; aoMudar: (p: number) => void }) {
  const n = Math.ceil(total / tam);
  if (n <= 1) return null;
  return <div className="linha entre" style={{ padding: '11px 18px', borderTop: '1px solid var(--linha)' }}><span className="fraco mini">Página {pagina} de {n}</span><div className="linha"><button className="bt p" disabled={pagina <= 1} onClick={() => aoMudar(pagina - 1)}>Anterior</button><button className="bt p" disabled={pagina >= n} onClick={() => aoMudar(pagina + 1)}>Próxima</button></div></div>;
}

const SITUACAO: Record<string, [string, string]> = {
  concluida: ['Concluída', 'bom'], aguardando: ['Esperando o caixa', 'alerta'], recusada: ['Liberada para editar', 'info'], cancelada: ['Cancelada', 'ruim'], orcamento: ['Em aberto', 'info'], convertido: ['Virou venda', 'bom'], autorizada: ['Autorizada', 'bom'], rejeitada: ['Rejeitada', 'ruim'], pendente: ['Pendente', 'alerta'], processando: ['Na SEFAZ', 'alerta'],
  registrado: ['Em aberto', 'info'], recusado: ['Recusado', 'ruim'], cancelando: ['Cancelando', 'alerta'], sinalizado: ['Sinalizado', 'alerta'], pedido: ['Pedido feito', 'info'], recebido: ['Chegou', 'bom'],
  aberto: ['Em aberto', 'info'], pago: ['Pago', 'bom'], cancelado: ['Cancelado', ''], em_rota: ['Saiu para entrega', 'info'], entregue: ['Entregue', 'bom'], concluido: ['Concluído', 'bom'], descartada: ['Descartada', ''],
};
export const Selo = ({ s, texto }: { s: string; texto?: string }) => <span className={`selo ${SITUACAO[s]?.[1] ?? ''}`}>{texto ?? SITUACAO[s]?.[0] ?? s}</span>;
