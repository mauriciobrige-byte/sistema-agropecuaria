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
  const [codigo, setCodigo] = useState('');
  const [senha, setSenha] = useState('');
  const { erro, indo, fazer } = usar();
  return (
    <div className="porta"><form className="cartao pilha" onSubmit={(e) => { e.preventDefault(); void fazer(async () => { try { await api('POST', '/entrar', { codigo, senha }); } catch (x) { setSenha(''); throw x; } aoEntrar(); }); }}>
      <div className="linha fixa"><img src="/icone.svg" width={44} alt="" /><h1>{loja || 'Gestão da loja'}</h1></div>
      <Campo rotulo="Seu código"><Texto valor={codigo} aoMudar={setCodigo} autoComplete="username" autoCapitalize="none" autoFocus required /></Campo>
      <Campo rotulo="Senha"><Texto valor={senha} aoMudar={setSenha} type="password" autoComplete="current-password" required /></Campo>
      {erro && <Faixa tipo="ruim">{erro}</Faixa>}
      <button className="bt pri g" disabled={indo}>{indo ? 'Entrando…' : 'Entrar'}</button>
      <p className="fraco mini">Não sabe o seu código ou esqueceu a senha? Quem cuida dos usuários da loja informa.</p>
    </form></div>
  );
}

export function PrimeiroAcesso({ aoEntrar }: { aoEntrar: () => void }) {
  const [d, setD] = useState({ loja: '', cnpj: '', nome: '', senha: '', demo: false });
  const [codigo, setCodigo] = useState<number | null>(null);
  const { erro, indo, fazer } = usar();
  const m = (k: keyof typeof d) => (v: string | boolean) => setD({ ...d, [k]: v });
  if (codigo) return (
    <div className="porta"><div className="cartao pilha">
      <h1>Tudo pronto</h1>
      <div className="cartao dado"><span className="fraco">Seu código para entrar</span><b className="num">{codigo}</b></div>
      <p>Anote. Você entra com este código e a senha que acabou de criar. Cada funcionário recebe o próprio código quando você o cadastra em Usuários.</p>
      <button className="bt pri g" onClick={aoEntrar} autoFocus>Entrar no sistema</button>
    </div></div>
  );
  return (
    <div className="porta"><form className="cartao l pilha" onSubmit={(e) => { e.preventDefault(); void fazer(async () => { setCodigo((await api('POST', '/primeiro-acesso', { ...d, cnpj: d.cnpj || undefined })).codigo); }); }}>
      <div><h1>Vamos preparar sua loja</h1><p className="fraco">Leva um minuto. Tudo pode ser mudado depois.</p></div>
      <div className="form">
        <Campo rotulo="Nome da loja" classe="c8"><Texto valor={d.loja} aoMudar={m('loja')} required autoFocus /></Campo>
        <Campo rotulo="CNPJ (opcional)" classe="c4"><Texto valor={d.cnpj} aoMudar={m('cnpj')} /></Campo>
        <Campo rotulo="Seu nome" classe="c6"><Texto valor={d.nome} aoMudar={m('nome')} required autoComplete="name" /></Campo>
        <Campo rotulo="Crie sua senha" classe="c6" dica="Pelo menos 8 caracteres"><Texto valor={d.senha} aoMudar={m('senha')} type="password" required minLength={8} autoComplete="new-password" /></Campo>
        <Marcar valor={d.demo} aoMudar={m('demo')} dica="Produtos, clientes e vendas fictícios, para conhecer o sistema. Não marque se já for usar de verdade: eles ficam misturados com os seus.">Começar com dados de exemplo</Marcar>
      </div>
      {erro && <Faixa tipo="ruim">{erro}</Faixa>}
      <button className="bt pri g" disabled={indo}>{indo ? 'Preparando…' : 'Começar a usar'}</button>
    </form></div>
  );
}

export function TrocarSenha({ obrigatorio, aoTerminar }: { obrigatorio?: boolean; aoTerminar?: () => void }) {
  const { eu, recarregar } = useSessao();
  const [d, setD] = useState({ atual: '', nova: '', pin: '' });
  const { erro, indo, fazer } = usar();
  const form = (
    <form className="pilha" onSubmit={(e) => { e.preventDefault(); void fazer(async () => { await api('POST', '/eu/senha', { ...d, pin: d.pin || undefined }); avisar(d.nova ? 'Senha alterada.' : 'PIN salvo.'); recarregar(); aoTerminar?.(); }); }}>
      <Campo rotulo="Senha atual"><Texto valor={d.atual} aoMudar={(atual) => setD({ ...d, atual })} type="password" required autoComplete="current-password" /></Campo>
      <Campo rotulo="Nova senha" dica={obrigatorio ? 'Pelo menos 8 caracteres' : 'Pelo menos 8 caracteres. Deixe vazio para mudar só o PIN.'}><Texto valor={d.nova} aoMudar={(nova) => setD({ ...d, nova })} type="password" required={obrigatorio || !d.pin} minLength={8} autoComplete="new-password" /></Campo>
      <Campo rotulo="Novo PIN (opcional)" dica="4 a 8 números. Atalho para digitar no lugar da senha quando você vende no computador de outra pessoa ou libera uma ação."><Texto valor={d.pin} aoMudar={(pin) => setD({ ...d, pin })} type="password" inputMode="numeric" autoComplete="off" /></Campo>
      {erro && <Faixa tipo="ruim">{erro}</Faixa>}
      <button className="bt pri" disabled={indo}>Salvar</button>
    </form>
  );
  return obrigatorio ? <div className="porta"><div className="cartao pilha"><div><h1>Crie sua senha</h1><p className="fraco">A senha que você recebeu é provisória. Seu código para entrar é <b>{eu.codigo}</b>.</p></div>{form}</div></div> : form;
}
