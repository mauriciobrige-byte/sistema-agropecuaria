import { ArrowLeft } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';

/** Última tela aberta antes de entrar em um produto, com a busca e os filtros que estavam nela. */
let origem = '/produtos';
/** As telas de dentro do produto não contam: senão o Voltar ficaria indo e vindo entre elas. */
export const anotarOrigem = (caminho: string, busca: string) => { if (!/^\/(produtos\/|imprimir)/.test(caminho)) origem = caminho + busca; };

/** Fica no alto e acompanha a rolagem. Esc faz o mesmo. `para` vazio volta para a tela de onde a pessoa veio. */
export function Voltar({ para, sujo }: { para?: string; sujo?: boolean }) {
  const nav = useNavigate();
  const ir = () => { if (!sujo || confirm('Sair sem salvar o que você mudou?')) nav(para ?? origem); };
  const agora = useRef(ir);
  agora.current = ir;
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('[role=dialog]')) return;
      e.preventDefault();
      agora.current();
    };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, []);
  return <div className="voltar nao-imprime"><button type="button" className="bt" onClick={ir}><ArrowLeft size={16} />Voltar <kbd>Esc</kbd></button></div>;
}
