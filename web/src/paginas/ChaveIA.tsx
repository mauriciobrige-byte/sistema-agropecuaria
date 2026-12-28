import { useState } from 'react';
import { api } from '../lib/api.ts';
import { avisar, avisarErro, Campo, Cartao, Estado, Faixa, Pagina, Texto, useDados, useGravar } from '../componentes/base.tsx';
import { useSessao } from '../lib/sessao.tsx';

/** Cadastra, testa, troca ou retira a chave. A chave salva nunca volta para a tela. */
export function FormIA({ aoSalvar }: { aoSalvar?: () => void }) {
  const { eu, recarregar } = useSessao();
  const q = useDados<any>('/config');
  const [chave, setChave] = useState('');
  const [indo, setIndo] = useState(false);
  const [erro, setErro] = useState('');
  const g = useGravar(null, () => recarregar());
  const d = q.data?.ia;
  const ligada = d?.provedor === 'claude' && d.tem_token;
  const testar = async () => { await api('POST', '/ia/testar', {}); };
  const salvar = async () => {
    setIndo(true); setErro('');
    try {
      await g.mutateAsync(['PUT', '/config/ia', { provedor: 'claude', token: chave.trim() }]);
      setChave('');
      try { await testar(); avisar('Chave salva e funcionando.'); aoSalvar?.(); } catch (e) { setErro(`A chave foi salva, mas o teste falhou. ${(e as Error).message}`); }
    } catch (e) { setErro((e as Error).message); } finally { setIndo(false); }
  };
  return <Estado q={q}>{d && <form className="pilha" onSubmit={(e) => { e.preventDefault(); if (chave.trim().length < 20) return avisarErro('Cole a chave inteira.'); void salvar(); }}>
    <p>Lê a foto da nota de entrada e avalia o motivo das diferenças de estoque. Nada entra no estoque sem autorização.</p>
    <div>{ligada ? <span className="selo bom">Ligada</span> : d.provedor === 'teste' ? <span className="selo info">Exemplo da loja fictícia</span> : <span className="selo">Desligada</span>}</div>
    <Campo rotulo={ligada ? 'Trocar a chave da Anthropic' : 'Chave da Anthropic'} dica="Começa com sk-ant. Ela fica guardada no computador da loja e não aparece de novo na tela."><Texto type="password" autoComplete="off" valor={chave} aoMudar={setChave} placeholder="Cole a chave aqui" /></Campo>
    {erro && <Faixa tipo="ruim">{erro}</Faixa>}
    <div className="linha"><button className="bt pri" disabled={indo}>{indo ? 'Testando…' : 'Salvar e testar'}</button>
      {ligada && <button type="button" className="bt" disabled={indo} onClick={() => { setErro(''); setIndo(true); testar().then(() => avisar('A inteligência artificial está funcionando.')).catch((e) => setErro(e.message)).finally(() => setIndo(false)); }}>Testar de novo</button>}
      {d.provedor === 'claude' && <button type="button" className="bt perigo" disabled={indo} onClick={() => confirm('Desligar a inteligência artificial e apagar a chave?') && g.mutate(['PUT', '/config/ia', { provedor: eu.config.loja_ficticia ? 'teste' : 'nenhum', token: '' }])}>Desligar</button>}</div>
    <Faixa>Como conseguir: entre em platform.claude.com, crie uma conta, coloque créditos, defina um limite de gasto por mês e crie a chave em API Keys. É pago por uso. As fotos e os números do produto contado vão para a Anthropic, fora da loja. Evite escrever nomes de pessoas no motivo.</Faixa>
  </form>}</Estado>;
}
export const PaginaIA = () => <Pagina titulo="Inteligência artificial" sub="Cadastre a chave para usar a leitura de notas por foto."><Cartao><FormIA /></Cartao></Pagina>;
