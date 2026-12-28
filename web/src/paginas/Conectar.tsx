import { useState } from 'react';
import { Campo, Cartao, Estado, Faixa, Pagina, Segmento, Texto, useDados, useGravar } from '../componentes/base.tsx';
import { usePode } from '../lib/sessao.tsx';

type Endereco = { url: string; imagem: string };
/** Para abrir o sistema no celular sem digitar o endereço, dentro ou fora da loja. */
export function Conectar() {
  const pode = usePode();
  const q = useDados<{ loja: Endereco[]; fora: Endereco[] }>('/conectar');
  const [onde, setOnde] = useState<'loja' | 'fora'>('loja');
  const [n, setN] = useState(0);
  const l = q.data?.[onde] ?? [];
  const e = l[n % Math.max(1, l.length)];
  const instalar = <><b>No iPhone:</b> abra no Safari, toque em Compartilhar e em <b>Adicionar à Tela de Início</b>. <b>No Android:</b> abra no Chrome, toque nos três pontos e em <b>Adicionar à tela inicial</b> ou <b>Instalar app</b>.</>;
  return (
    <Pagina titulo="Conectar celular" sub="Abra o sistema em outro aparelho e deixe o ícone na tela, como um aplicativo.">
      <div><Segmento valor={onde} aoMudar={(v) => { setOnde(v); setN(0); }} opcoes={[['loja', 'Dentro da loja'], ['fora', 'Fora da loja']]} /></div>
      <Estado q={q}>{q.data && <div className="grade dois">
        <section className="cartao dentro pilha" style={{ justifyItems: 'center', textAlign: 'center' }}>
          {e ? <><img src={e.imagem} alt={`QR Code de ${e.url}`} width={260} height={260} /><b className="num" style={{ fontSize: 20, overflowWrap: 'anywhere' }}>{e.url}</b>
            {l.length > 1 && <button className="bt" onClick={() => setN((n + 1) % l.length)}>Não abriu? Tentar outro endereço ({n + 1} de {l.length})</button>}</>
            : onde === 'loja' ? <Faixa tipo="alerta">Este computador não está em nenhuma rede. Ligue-o no Wi-Fi ou no cabo da loja.</Faixa> : <Faixa>O acesso de fora da loja ainda não foi configurado.</Faixa>}
        </section>
        <section className="cartao dentro pilha">
          {onde === 'loja' ? <>
            <ol className="passos"><li>Ligue o celular no <b>mesmo Wi-Fi</b> da loja.</li><li>Aponte a câmera para o QR Code e toque no endereço que aparecer.</li><li>Entre com o seu código e a sua senha.</li><li>{instalar}</li></ol>
            <Faixa>Se nenhum endereço abrir, o firewall do Windows pode estar bloqueando. No computador do sistema, libere o Node.js para redes privadas.</Faixa>
          </> : <>
            <ol className="passos"><li>Instale no computador do sistema um programa de rede privada, como o <b>Tailscale</b> ou o <b>NetBird</b>, e entre com a conta da loja.</li><li>Instale o mesmo programa no celular e entre com a mesma conta.</li><li>Com ele ligado no celular, aponte a câmera para o QR Code desta página.</li><li>{instalar}</li></ol>
            <Faixa tipo="alerta">Nunca abra a porta do sistema no roteador. Isso deixaria a tela de entrada da loja à vista de qualquer pessoa da internet.</Faixa>
            <p className="fraco mini">O computador do sistema precisa estar ligado. Se perder o celular, tire o aparelho da rede privada e troque a senha.</p>
          </>}
          <p className="fraco mini">O QR Code leva só ao endereço. Ele não tem senha.</p>
        </section>
      </div>}</Estado>
      {onde === 'fora' && pode('config.gerir') && <Externo />}
    </Pagina>
  );
}

function Externo() {
  const q = useDados<any>('/config');
  const [v, setV] = useState<string | null>(null);
  const g = useGravar('Endereço salvo.', () => setV(null));
  const atual = q.data?.acesso?.externo ?? '';
  return <Cartao titulo="Endereço de fora da loja"><form className="pilha" onSubmit={(e) => { e.preventDefault(); g.mutate(['PUT', '/config/acesso', { externo: v ?? atual }]); }}>
    <Campo rotulo="Endereço (opcional)" dica="Em branco, o sistema usa o endereço que encontrar. Preencha se o programa de rede privada deu um endereço com https."><Texto valor={v ?? atual} aoMudar={setV} placeholder="https://loja.nome-da-rede.ts.net" inputMode="url" autoCapitalize="none" /></Campo>
    <div><button className="bt pri" disabled={g.isPending || v === null || v === atual}>Salvar</button></div>
  </form></Cartao>;
}
