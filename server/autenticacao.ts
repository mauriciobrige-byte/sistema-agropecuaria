import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { Banco, Linha } from './banco.ts';
import { agora, Erro, type Usuario } from './nucleo.ts';

const DURACAO = 1000 * 60 * 60 * 14; // um dia de loja
const hash = (t: string) => createHash('sha256').update(t).digest('hex');

export function cifrar(senha: string): string {
  const sal = randomBytes(16);
  return `${sal.toString('hex')}:${scryptSync(senha, sal, 32).toString('hex')}`;
}
export function confere(senha: string, guardada: string | null | undefined): boolean {
  const [sal, h] = (guardada ?? '').split(':');
  if (!sal || !h) {
    scryptSync(senha, 'sal-ficticio-000', 32); // mesmo tempo de resposta quando o usuário não existe
    return false;
  }
  return timingSafeEqual(scryptSync(senha, Buffer.from(sal, 'hex'), 32), Buffer.from(h, 'hex'));
}
export function validarSenha(s: string) {
  if (s.length < 8) throw new Erro('A senha precisa ter pelo menos 8 caracteres.');
}
export function validarPin(p: string) {
  if (!/^\d{4,8}$/.test(p)) throw new Erro('O PIN deve ter de 4 a 8 números.');
  if (/^(\d)\1+$/.test(p) || '0123456789'.includes(p)) throw new Erro('Escolha um PIN menos óbvio.');
}

/** Bloqueia por 5 minutos depois de 6 erros seguidos na mesma chave. */
const falhas = new Map<string, { n: number; ate: number }>();
export function protegido<T>(chave: string, tentar: () => T | null, msg: string): T {
  const f = falhas.get(chave);
  if (f && f.n >= 6 && f.ate > Date.now()) throw new Erro('Muitas tentativas erradas. Aguarde 5 minutos.', 429, 'BLOQUEADO');
  const r = tentar();
  if (r === null) {
    const n = (f && f.ate > Date.now() ? f.n : 0) + 1;
    falhas.set(chave, { n, ate: Date.now() + 300_000 });
    throw new Erro(msg, 401, 'CREDENCIAL');
  }
  falhas.delete(chave);
  return r;
}

const SQL_USUARIO = `SELECT u.*, p.nome AS perfil, p.permissoes, p.desconto_max AS perfil_desconto FROM usuarios u JOIN perfis p ON p.id = u.perfil_id`;
export function montarUsuario(l: Linha): Usuario {
  return {
    id: l.id, nome: l.nome, login: l.login, perfil: l.perfil, permissoes: new Set(JSON.parse(l.permissoes)),
    desconto_max: l.desconto_max ?? l.perfil_desconto, trocar_senha: !!l.trocar_senha,
  };
}

export function entrar(bd: Banco, login: string, senha: string, ip: string, agente: string) {
  const l = protegido(`login:${login.toLowerCase()}:${ip}`, () => {
    const u = bd.um(`${SQL_USUARIO} WHERE u.login = ? AND u.ativo = 1`, login.trim());
    return confere(senha, u?.senha) ? u! : null;
  }, 'Usuário ou senha incorretos.');
  return { token: criarSessao(bd, l.id, ip, agente), usuario: montarUsuario(l) };
}
export function criarSessao(bd: Banco, usuario_id: number, ip: string, agente: string) {
  const token = randomBytes(32).toString('base64url');
  bd.exec('DELETE FROM sessoes WHERE expira_em < ?', Date.now());
  bd.inserir('sessoes', { token: hash(token), usuario_id, criada_em: agora(), expira_em: Date.now() + DURACAO, ip, agente: agente.slice(0, 200) });
  return token;
}
export function usuarioDaSessao(bd: Banco, token: string | undefined): Usuario | null {
  if (!token) return null;
  const s = bd.um('SELECT usuario_id FROM sessoes WHERE token = ? AND expira_em > ?', hash(token), Date.now());
  const l = s && bd.um(`${SQL_USUARIO} WHERE u.id = ? AND u.ativo = 1`, s.usuario_id);
  return l ? montarUsuario(l) : null;
}
export const sair = (bd: Banco, token: string) => bd.exec('DELETE FROM sessoes WHERE token = ?', hash(token));

/** Liberação pontual: "id:pin" do gerente no cabeçalho x-autorizacao. */
export function autorizador(bd: Banco, cabecalho: string | undefined): Usuario | null {
  if (!cabecalho) return null;
  const [id, pin] = cabecalho.split(':');
  const l = protegido(`pin:${id}`, () => {
    const u = bd.um(`${SQL_USUARIO} WHERE u.id = ? AND u.ativo = 1`, Number(id));
    return pin && confere(pin, u?.pin) ? u! : null;
  }, 'PIN incorreto.');
  return montarUsuario(l);
}
/**
 * Venda no computador de um colega: a pessoa digita o PIN e recebe um passe curto, que só vale neste computador,
 * só para as telas de venda, e cai depois de 15 minutos parado.
 */
const passes = new Map<string, { usuario_id: number; sessao: string; ate: number }>();
const VALE = 15 * 60_000;
export function criarPasse(bd: Banco, sessao: string, id: number, pin: string) {
  const usuario = autorizador(bd, `${id}:${pin}`)!;
  if (!usuario.permissoes.has('vendas.criar')) throw new Erro(`O perfil de ${usuario.nome} não permite vender.`, 403);
  for (const [k, p] of passes) if (p.ate < Date.now()) passes.delete(k);
  const passe = randomBytes(24).toString('base64url');
  passes.set(hash(passe), { usuario_id: id, sessao: hash(sessao), ate: Date.now() + VALE });
  return { passe, usuario };
}
export function usuarioDoPasse(bd: Banco, sessao: string, passe: string): Usuario {
  const p = passes.get(hash(passe));
  const l = p && p.ate > Date.now() && p.sessao === hash(sessao) && bd.um(`${SQL_USUARIO} WHERE u.id = ? AND u.ativo = 1`, p.usuario_id);
  if (!l) throw new Erro('A identificação de quem está vendendo expirou. Digite o PIN de novo.', 401, 'VENDEDOR');
  p.ate = Date.now() + VALE;
  return montarUsuario(l);
}
export const quemPodeAutorizar = (bd: Banco, permissao: string) =>
  bd.todos(`${SQL_USUARIO} WHERE u.ativo = 1 AND u.pin IS NOT NULL ORDER BY u.nome`)
    .map(montarUsuario).filter((u) => u.permissoes.has(permissao)).map((u) => ({ id: u.id, nome: u.nome, perfil: u.perfil }));
