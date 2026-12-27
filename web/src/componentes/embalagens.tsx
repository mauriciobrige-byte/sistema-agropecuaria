import { Boxes, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { margemDe, pct, qtd, reais } from '../../../shared/numeros.ts';
import { type Embalagem, precoVenda, UNIDADES } from '../../../shared/regras.ts';
import { Campo, Lista, Numero, Texto } from './base.tsx';

type Linha = Partial<Embalagem> & { k?: number };
let seq = 0;

/** Cadastro: um produto, vários tamanhos. Preço vazio acompanha o preço do produto. */
export function FormEmbalagens({ valor, aoMudar, produto, custo4 }: { valor: Linha[]; aoMudar: (v: Linha[]) => void; produto: { unidade: string; preco: number; fracionado?: unknown; nome?: string }; custo4?: number }) {
  const un = produto.unidade;
  const mudar = (i: number, x: Linha) => aoMudar(valor.map((v, k) => (k === i ? { ...v, ...x } : v)));
  const por = (x: Linha) => aoMudar([...valor, { k: ++seq, preco: null, ean: null, ...x }]);
  const prontas: Linha[] = un === 'KG' ? [10, 25, 50].map((n) => ({ nome: `Saco ${n} kg`, unidade: 'SC', fator: n * 1000 })) : un === 'L' ? [5, 20].map((n) => ({ nome: `Galão ${n} L`, unidade: 'GL', fator: n * 1000 })) : [{ nome: 'Fardo com 6', unidade: 'FD', fator: 6000 }, { nome: 'Caixa com 12', unidade: 'CX', fator: 12_000 }];
  return <div className="pilha">
    {valor.map((e, i) => {
      const p = e.fator ? precoVenda(produto, { fator: e.fator, preco: e.preco ?? null }, 0).preco : 0;
      return <div key={e.id ?? `n${e.k}`} className="form embalagem">
        <Campo rotulo="Embalagem" classe="c3"><Texto valor={e.nome} aoMudar={(nome) => mudar(i, { nome })} placeholder="Saco 25 kg" required /></Campo>
        <Campo rotulo="Tipo" classe="c2"><Lista valor={e.unidade} aoMudar={(unidade) => mudar(i, { unidade })} opcoes={UNIDADES.map((u) => [u, u])} /></Campo>
        <Campo rotulo={`Quantos ${un} tem`} classe="c2"><Numero casas={3} valor={e.fator} aoMudar={(fator) => mudar(i, { fator: fator ?? undefined })} required /></Campo>
        <Campo rotulo="Preço da embalagem" classe="c2" dica={!!p && <span className="num">{e.preco ? `${reais(Math.round((p * 1000) / e.fator!))} por ${un}` : `Proporcional: ${reais(p)}`}{!!custo4 && <>, margem {pct(Math.round(margemDe(p, Math.round((custo4 * e.fator!) / 1000)) / 10) * 10)}</>}</span>}><Numero valor={e.preco || null} aoMudar={(preco) => mudar(i, { preco: preco || null })} placeholder="Proporcional" /></Campo>
        <Campo rotulo="Código de barras" classe="c2"><Texto valor={e.ean} aoMudar={(ean) => mudar(i, { ean })} inputMode="numeric" onKeyDown={(x) => x.key === 'Enter' && x.preventDefault()} /></Campo>
        <div className="c1"><button type="button" className="bt leve" aria-label={`Tirar ${e.nome || 'embalagem'}`} onClick={() => aoMudar(valor.filter((_, k) => k !== i))}><Trash2 size={16} /></button></div>
      </div>;
    })}
    <div className="linha">{prontas.filter((x) => !valor.some((v) => v.fator === x.fator)).map((x) => <button type="button" key={x.nome} className="bt" onClick={() => por(x)}><Plus size={15} />{x.nome}</button>)}<button type="button" className="bt" onClick={() => por({ nome: '', unidade: un === 'KG' ? 'SC' : 'CX' })}><Plus size={15} />Outra</button></div>
  </div>;
}

/** Quantidade na unidade do estoque. Com embalagens cadastradas, dá para informar "3 sacos de 25 e 7 kg soltos" e o sistema soma. */
export function QtdEstoque({ p, valor, aoMudar, rotulo, ...x }: { p: { unidade: string; embalagens?: Embalagem[] } | null; valor: number | null; aoMudar: (v: number | null) => void; rotulo?: string; required?: boolean; autoFocus?: boolean }) {
  const [partes, setPartes] = useState<Record<number, number | null> | null>(null);
  const es = p?.embalagens ?? [];
  const mudar = (id: number, v: number | null) => {
    const n = { ...partes, [id]: v };
    setPartes(n);
    const cheios = Object.values(n).some((y) => y !== null && y !== undefined);
    aoMudar(cheios ? (n[0] ?? 0) + es.reduce((s, e) => s + e.fator * (n[e.id] ?? 0), 0) : null);
  };
  if (partes) return <div className="partes">
    {[...es].reverse().map((e) => <div className="parte" key={e.id}><span>{e.nome}</span><Numero aria-label={e.nome} casas={0} valor={partes[e.id] ?? null} aoMudar={(v) => mudar(e.id, v)} placeholder="0" /></div>)}
    <div className="parte"><span>Solto ({p!.unidade})</span><Numero aria-label={`Solto (${p!.unidade})`} casas={3} valor={partes[0] ?? null} aoMudar={(v) => mudar(0, v)} placeholder="0" /></div>
    <div className="linha entre"><b className="num">{valor === null ? '' : `Soma: ${qtd(valor)} ${p!.unidade}`}</b><button type="button" className="bt p leve" onClick={() => setPartes(null)}>Digitar o total</button></div>
  </div>;
  return <div className="qtdest"><Numero {...x} aria-label={rotulo} casas={3} valor={valor} aoMudar={aoMudar} />{p && <span className="mini fraco">{p.unidade}</span>}{es.length > 0 && <button type="button" className="bt p" title="Contar por embalagem" aria-label="Contar por embalagem" onClick={() => { setPartes({}); aoMudar(null); }}><Boxes size={15} />Por embalagem</button>}</div>;
}
