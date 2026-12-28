import { useState } from 'react';
import { Estado, Faixa, Pagina, useDados } from '../componentes/base.tsx';

/** Para abrir o sistema no celular sem digitar o endereço. */
export function Conectar() {
  const q = useDados<{ enderecos: { url: string; imagem: string }[] }>('/conectar');
  const [n, setN] = useState(0);
  const l = q.data?.enderecos ?? [];
  const e = l[n] ?? l[0];
  return (
    <Pagina titulo="Conectar celular" sub="Abra o sistema em outro aparelho sem digitar o endereço.">
      <Estado q={q}>{e ? <div className="grade dois">
        <section className="cartao dentro pilha" style={{ justifyItems: 'center', textAlign: 'center' }}>
          <img src={e.imagem} alt={`QR Code de ${e.url}`} width={260} height={260} />
          <b className="num" style={{ fontSize: 20, overflowWrap: 'anywhere' }}>{e.url}</b>
          {l.length > 1 && <button className="bt" onClick={() => setN((n + 1) % l.length)}>Não abriu? Tentar outro endereço ({n + 1} de {l.length})</button>}
        </section>
        <section className="cartao dentro pilha">
          <ol className="passos"><li>Ligue o celular no <b>mesmo Wi-Fi</b> da loja.</li><li>Abra a câmera, aponte para o QR Code e toque no endereço que aparecer.</li><li>Entre com o seu código e a sua senha.</li><li>No menu do navegador, escolha <b>Adicionar à tela inicial</b>. Da próxima vez, é só tocar no ícone.</li></ol>
          <Faixa>Se nenhum endereço abrir, o firewall do Windows pode estar bloqueando. No computador do sistema, libere o Node.js para redes privadas.</Faixa>
          <p className="fraco mini">O QR Code leva só ao endereço. Ele não tem senha.</p>
        </section>
      </div> : <Faixa tipo="alerta">Este computador não está em nenhuma rede. Ligue-o no Wi-Fi ou no cabo da loja.</Faixa>}</Estado>
    </Pagina>
  );
}
