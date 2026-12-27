import { Plus, Trash2 } from 'lucide-react';
import { lerBoleto } from '../../../shared/boleto.ts';
import { chaveValida, limpaDoc } from '../../../shared/documentos.ts';
import { reais, somaDias, somaMeses } from '../../../shared/numeros.ts';
import { Campo, Cartao, Faixa, hojeIso, Marcar, Numero, Texto } from './base.tsx';

/** Código de barras ou linha digitável. Avisa na hora se faltou algum número. */
export function CampoBoleto({ valor, aoMudar, classe = '', rotulo = 'Boleto (código de barras ou linha digitável)' }: { valor: string | null | undefined; aoMudar: (x: { codigo_barras: string; valor?: number; vencimento?: string }) => void; classe?: string; rotulo?: string }) {
  const b = valor?.trim() ? lerBoleto(valor, hojeIso()) : null;
  return (
    <Campo rotulo={rotulo} classe={classe} dica={!b ? 'Passe o leitor ou cole os números: valor e vencimento entram sozinhos.' : 'erro' in b ? <span className="alerta">{b.erro}</span> : <span className="bom">Boleto conferido.</span>}>
      <Texto valor={valor} inputMode="numeric" autoComplete="off" aoMudar={(v) => { const x = v.trim() ? lerBoleto(v, hojeIso()) : null; aoMudar({ codigo_barras: v, ...(x && !('erro' in x) ? { ...(x.valor ? { valor: x.valor } : {}), ...(x.vencimento ? { vencimento: x.vencimento } : {}) } : {}) }); }} />
    </Campo>
  );
}
export function CampoChave({ valor, aoMudar, rotulo, classe = '', dica }: { valor: string | null | undefined; aoMudar: (v: string) => void; rotulo: string; classe?: string; dica?: string }) {
  const n = limpaDoc(valor ?? '').length;
  return <Campo rotulo={rotulo} classe={classe} dica={!n ? dica : n < 44 ? `Faltam ${44 - n} números.` : chaveValida(valor!) ? <span className="bom">Chave conferida.</span> : <span className="ruim">A chave não confere. Revise os números.</span>}><Texto valor={valor} aoMudar={aoMudar} inputMode="numeric" autoComplete="off" /></Campo>;
}

export type Parc = { vencimento: string; valor: number; documento?: string; paga?: boolean; codigo_barras?: string | null };
export function Parcelas({ valor, aoMudar, total, titulo, vazio }: { valor: Parc[]; aoMudar: (p: Parc[]) => void; total: number; titulo: string; vazio: string }) {
  const soma = valor.reduce((s, p) => s + p.valor, 0);
  const muda = (i: number, x: Partial<Parc>) => aoMudar(valor.map((p, k) => (k === i ? { ...p, ...x } : p)));
  return (
    <Cartao titulo={titulo} acoes={<button type="button" className="bt p" onClick={() => aoMudar([...valor, { vencimento: valor.length ? somaMeses(valor.at(-1)!.vencimento, 1) : somaDias(hojeIso(), 30), valor: Math.max(0, total - soma) }])}><Plus size={15} />Parcela</button>}>
      <div className="pilha">
        {valor.map((p, i) => (
          <div key={i} className="form" style={{ alignItems: 'start', borderBottom: valor.length > 1 ? '1px solid var(--linha)' : 0, paddingBottom: valor.length > 1 ? 14 : 0 }}>
            <CampoBoleto classe="c5" rotulo="Código do boleto (opcional)" valor={p.codigo_barras} aoMudar={(x) => muda(i, x)} />
            <Campo rotulo="Vencimento" classe="c3"><Texto type="date" valor={p.vencimento} aoMudar={(vencimento) => muda(i, { vencimento })} /></Campo>
            <Campo rotulo="Valor" classe="c2"><Numero valor={p.valor} aoMudar={(v) => muda(i, { valor: v ?? 0 })} /></Campo>
            <div className="c2" style={{ display: 'flex', gap: 6, alignItems: 'center', paddingTop: 27 }}><Marcar valor={p.paga} aoMudar={(paga) => muda(i, { paga })}>Já paguei</Marcar><button type="button" className="bt p leve" aria-label="Tirar parcela" onClick={() => aoMudar(valor.filter((_, k) => k !== i))}><Trash2 size={15} /></button></div>
          </div>
        ))}
        {!valor.length && <p className="fraco">{vazio}</p>}
        {valor.length > 0 && soma !== total && <Faixa tipo="alerta">As parcelas somam {reais(soma)} e a nota {reais(total)}.</Faixa>}
      </div>
    </Cartao>
  );
}
