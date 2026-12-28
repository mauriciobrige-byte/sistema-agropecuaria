import { CheckCircle2, QrCode } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { reais } from '../../../shared/numeros.ts';
import { api, pegar } from '../lib/api.ts';
import { avisar, avisarErro, Faixa } from './base.tsx';

type Cobranca = { id: number; valor: number; status: string; codigo: string; imagem: string; teste: boolean };

/** QR Code com o valor certo. Fica perguntando ao banco e avisa sozinho quando o dinheiro cai. */
export function PixAutomatico({ valor, chave, gerarSozinho, aoPago }: { valor: number; chave: string; /** Falso enquanto a pessoa digita outro valor. */ gerarSozinho: boolean; aoPago: (id: number) => void }) {
  const [p, setP] = useState<Cobranca | null>(null);
  const [erro, setErro] = useState('');
  const [indo, setIndo] = useState(false);
  const [semRede, setSemRede] = useState(false);
  const avisa = useRef(aoPago);
  avisa.current = aoPago;
  const pedido = useRef(0);
  const gerar = async () => {
    const n = ++pedido.current;
    setErro(''); setIndo(true);
    try { const r = await api<Cobranca>('POST', '/pix/cobrar', { valor, chave }); if (n === pedido.current) setP(r); }
    catch (e) { if (n === pedido.current) setErro((e as Error).message); }
    finally { if (n === pedido.current) setIndo(false); }
  };
  useEffect(() => { setP(null); setErro(''); pedido.current++; setIndo(false); if (gerarSozinho && valor > 0) void gerar(); }, [valor, chave]);
  const pago = p?.status === 'pago';
  useEffect(() => { if (pago) avisa.current(p!.id); }, [pago, p?.id]);
  useEffect(() => {
    if (!p || !['aguardando', 'analise'].includes(p.status)) return;
    let vivo = true;
    let t: ReturnType<typeof setTimeout>;
    const ver = async () => {
      try { const r = await pegar<{ status: string }>(`/pix/cobrancas/${p.id}`); if (vivo) { setSemRede(false); setP((a) => (a?.id === p.id && a.status !== r.status ? { ...a, status: r.status } : a)); } }
      catch { if (vivo) setSemRede(true); }
      if (vivo) t = setTimeout(ver, 3000);
    };
    t = setTimeout(ver, 2500);
    return () => { vivo = false; clearTimeout(t); };
  }, [p?.id, p?.status]);

  if (erro) return <div className="pilha p"><Faixa tipo="alerta">{erro}</Faixa><button type="button" className="bt" onClick={() => void gerar()}>Tentar de novo</button></div>;
  if (!p) return <button type="button" className="bt" disabled={indo || valor <= 0} onClick={() => void gerar()}><QrCode size={18} />{indo ? 'Gerando o QR Code…' : `Gerar QR Code de ${reais(valor)}`}</button>;
  if (pago) return <div className="pix-pago" role="status"><CheckCircle2 size={54} /><b>Pix recebido</b><span className="num">{reais(p.valor)}</span></div>;
  if (!['aguardando', 'analise'].includes(p.status)) return <div className="pilha p"><Faixa tipo="alerta">Este QR Code venceu.</Faixa><button type="button" className="bt" onClick={() => void gerar()}>Gerar outro</button></div>;
  return (
    <div className="pilha p" style={{ justifyItems: 'center' }}>
      <img src={p.imagem} alt={`QR Code do Pix de ${reais(p.valor)}`} width={210} height={210} />
      {p.status === 'analise' ? <Faixa tipo="alerta">O pagamento chegou, mas o banco ainda está analisando. Não entregue a mercadoria antes de aparecer “Pix recebido”.</Faixa>
        : <span className="pix-espera" role="status"><i />{semRede ? 'Sem resposta do banco. Tentando de novo…' : 'Esperando o pagamento cair…'}</span>}
      <div className="linha" style={{ justifyContent: 'center' }}>
        <button type="button" className="bt p" onClick={() => { void navigator.clipboard?.writeText(p.codigo).then(() => avisar('Código Pix copiado.')); }}>Copiar código</button>
        {p.teste && <button type="button" className="bt p" onClick={() => { void api('POST', `/pix/cobrancas/${p.id}/simular`, {}).then(() => setP({ ...p, status: 'pago' }), avisarErro); }}>Fingir que o cliente pagou</button>}
      </div>
      <span className="fraco mini" style={{ textAlign: 'center' }}>{p.teste ? 'Loja fictícia: este QR Code não recebe dinheiro.' : 'Não precisa pedir comprovante: a venda termina sozinha quando o dinheiro cair.'}</span>
    </div>
  );
}
