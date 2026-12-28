import { ImageUp, Sprout } from 'lucide-react';
import { useRef } from 'react';
import { Link } from 'react-router';
import { dataBr } from '../../../shared/numeros.ts';
import { avisarErro, Estado, hojeIso, useDados, useGravar, Vazio } from '../componentes/base.tsx';
import { usePode, useSessao } from '../lib/sessao.tsx';

/** Diminui a imagem no próprio navegador: a logo de uma câmera ou do designer pode ter vários megas. */
async function preparar(arq: File): Promise<string> {
  const url = URL.createObjectURL(arq);
  try {
    const im = new Image();
    im.src = url;
    await im.decode().catch(() => { throw new Error('Não consegui abrir esta imagem. Use um arquivo PNG ou JPG.'); });
    const f = Math.min(1, 900 / Math.max(im.naturalWidth || 900, im.naturalHeight || 900));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round((im.naturalWidth || 900) * f)); c.height = Math.max(1, Math.round((im.naturalHeight || 900) * f));
    c.getContext('2d')!.drawImage(im, 0, 0, c.width, c.height);
    return c.toDataURL('image/png');
  } finally { URL.revokeObjectURL(url); }
}
export function EnviarLogo({ tem }: { tem: boolean }) {
  const campo = useRef<HTMLInputElement>(null);
  const g = useGravar('Logomarca salva.');
  return <>
    <input ref={campo} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" hidden aria-label="Arquivo da logomarca" onChange={(e) => { const a = e.target.files?.[0]; e.target.value = ''; if (a) preparar(a).then((imagem) => g.mutate(['PUT', '/logo', { imagem }]), avisarErro); }} />
    <button type="button" className={`bt ${tem ? 'p' : 'pri'}`} disabled={g.isPending} onClick={() => campo.current?.click()}><ImageUp size={16} />{tem ? 'Trocar a logomarca' : 'Enviar a logomarca'}</button>
    {tem && <button type="button" className="bt p leve" disabled={g.isPending} onClick={() => confirm('Tirar a logomarca?') && g.mutate(['PUT', '/logo', { imagem: null }])}>Tirar</button>}
  </>;
}

export function Inicio() {
  const { eu } = useSessao();
  const pode = usePode();
  const logo = useDados<{ imagem: string | null }>('/logo').data;
  const q = useDados<any[]>('/mudancas', { cada: 60_000 });
  const h = hojeIso();
  let dia = '';
  return (
    <div className="inicio">
      <div className="logo-loja">
        {logo?.imagem ? <img src={logo.imagem} alt={eu.config.empresa.nome || 'Logomarca da loja'} /> : logo && <div className="sem-logo"><Sprout size={64} /><b>{eu.config.empresa.nome || 'Minha loja'}</b></div>}
        {logo && !logo.imagem && pode('config.gerir') && <EnviarLogo tem={false} />}
      </div>
      <section className="cartao">
        <header><h2>O que mudou na loja</h2></header>
        <Estado q={q}>{q.data?.length ? <ul className="mudancas">{q.data.map((m) => {
          const d = m.quando.slice(0, 10), novo = d !== dia; dia = d;
          return <li key={m.id}>{novo && <h3>{d === h ? 'Hoje' : dataBr(d)}</h3>}<div className="linha fixa"><span className="num fraco mini">{m.quando.slice(11, 16)}</span><span className="cresce">{m.produto_id ? <Link to={`/produtos/${m.produto_id}`}>{m.nome}</Link> : m.nome && <b>{m.nome}</b>} {m.texto}{m.quem && <span className="mini fraco"> por {m.quem}</span>}</span></div></li>;
        })}</ul> : <Vazio>Nenhuma mudança em produtos nos últimos 15 dias.</Vazio>}</Estado>
      </section>
    </div>
  );
}
