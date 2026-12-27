import { useState } from 'react';
import { avisar, Campo, Faixa, Marcar, Texto } from '../componentes/base.tsx';
import { api } from '../lib/api.ts';
import { useSessao } from '../lib/sessao.tsx';

function usar() {
  const [erro, setErro] = useState('');
  const [indo, setIndo] = useState(false);
  const fazer = async (f: () => Promise<void>) => {
    setErro(''); setIndo(true);
    try { await f(); } catch (e) { setErro((e as Error).message); } finally { setIndo(false); }
  };
  return { erro, indo, fazer };
}

export function Entrar({ loja, aoEntrar }: { loja: string; aoEntrar: () => void }) {
  const [login, setLogin] = useState(localStorage.getItem('login') ?? '');
  const [senha, setSenha] = useState('');
  const { erro, indo, fazer } = usar();
  return (
    <div className="porta"><form className="cartao pilha" onSubmit={(e) => { e.preventDefault(); void fazer(async () => { await api('POST', '/entrar', { login, senha }); localStorage.setItem('login', login); aoEntrar(); }); }}>
      <div className="linha fixa"><img src="/icone.svg" width={44} alt="" /><h1>{loja || 'Gestão da loja'}</h1></div>
      <Campo rotulo="Usuário"><Texto valor={login} aoMudar={setLogin} autoComplete="username" autoCapitalize="none" autoFocus={!login} required /></Campo>
      <Campo rotulo="Senha"><Texto valor={senha} aoMudar={setSenha} type="password" autoComplete="current-password" autoFocus={!!login} required /></Campo>
      {erro && <Faixa tipo="ruim">{erro}</Faixa>}
      <button className="bt pri g" disabled={indo}>{indo ? 'Entrando…' : 'Entrar'}</button>
    </form></div>
  );
}

export function PrimeiroAcesso({ aoEntrar }: { aoEntrar: () => void }) {
  const [d, setD] = useState({ loja: '', cnpj: '', nome: '', login: '', senha: '', pin: '', demo: false });
  const { erro, indo, fazer } = usar();
  const m = (k: keyof typeof d) => (v: string | boolean) => setD({ ...d, [k]: v });
  return (
    <div className="porta"><form className="cartao l pilha" onSubmit={(e) => { e.preventDefault(); void fazer(async () => { await api('POST', '/primeiro-acesso', { ...d, cnpj: d.cnpj || undefined }); aoEntrar(); }); }}>
      <div><h1>Vamos preparar sua loja</h1><p className="fraco">Leva um minuto. Tudo pode ser mudado depois.</p></div>
      <div className="form">
        <Campo rotulo="Nome da loja" classe="c8"><Texto valor={d.loja} aoMudar={m('loja')} required autoFocus /></Campo>
        <Campo rotulo="CNPJ (opcional)" classe="c4"><Texto valor={d.cnpj} aoMudar={m('cnpj')} /></Campo>
        <Campo rotulo="Seu nome" classe="c6"><Texto valor={d.nome} aoMudar={m('nome')} required autoComplete="name" /></Campo>
        <Campo rotulo="Usuário para entrar" classe="c6" dica="Exemplo: maria"><Texto valor={d.login} aoMudar={m('login')} required autoCapitalize="none" autoComplete="username" /></Campo>
        <Campo rotulo="Senha" classe="c6" dica="Pelo menos 8 caracteres"><Texto valor={d.senha} aoMudar={m('senha')} type="password" required minLength={8} autoComplete="new-password" /></Campo>
        <Campo rotulo="Seu PIN" classe="c6" dica="4 a 8 números. Serve para vender em qualquer computador e liberar descontos."><Texto valor={d.pin} aoMudar={m('pin')} type="password" inputMode="numeric" required pattern="\d{4,8}" autoComplete="off" /></Campo>
        <Marcar valor={d.demo} aoMudar={m('demo')} dica="Produtos, clientes e vendas fictícios, para conhecer o sistema. Não marque se já for usar de verdade: eles ficam misturados com os seus.">Começar com dados de exemplo</Marcar>
      </div>
      {erro && <Faixa tipo="ruim">{erro}</Faixa>}
      <button className="bt pri g" disabled={indo}>{indo ? 'Preparando…' : 'Começar a usar'}</button>
    </form></div>
  );
}

export function TrocarSenha({ obrigatorio, aoTerminar }: { obrigatorio?: boolean; aoTerminar?: () => void }) {
  const { recarregar } = useSessao();
  const [d, setD] = useState({ atual: '', nova: '', pin: '' });
  const { erro, indo, fazer } = usar();
  const form = (
    <form className="pilha" onSubmit={(e) => { e.preventDefault(); void fazer(async () => { await api('POST', '/eu/senha', { ...d, pin: d.pin || undefined }); avisar(d.nova ? 'Senha alterada.' : 'PIN salvo.'); recarregar(); aoTerminar?.(); }); }}>
      <Campo rotulo="Senha atual"><Texto valor={d.atual} aoMudar={(atual) => setD({ ...d, atual })} type="password" required autoComplete="current-password" /></Campo>
      <Campo rotulo="Nova senha" dica={obrigatorio ? 'Pelo menos 8 caracteres' : 'Pelo menos 8 caracteres. Deixe vazio para mudar só o PIN.'}><Texto valor={d.nova} aoMudar={(nova) => setD({ ...d, nova })} type="password" required={obrigatorio || !d.pin} minLength={8} autoComplete="new-password" /></Campo>
      <Campo rotulo="Novo PIN (opcional)" dica="4 a 8 números. Com ele você vende no seu nome em qualquer computador da loja."><Texto valor={d.pin} aoMudar={(pin) => setD({ ...d, pin })} type="password" inputMode="numeric" autoComplete="off" /></Campo>
      {erro && <Faixa tipo="ruim">{erro}</Faixa>}
      <button className="bt pri" disabled={indo}>Salvar</button>
    </form>
  );
  return obrigatorio ? <div className="porta"><div className="cartao pilha"><div><h1>Crie sua senha</h1><p className="fraco">A senha que você recebeu é provisória.</p></div>{form}</div></div> : form;
}
