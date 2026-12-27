import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { permissoesDe, TODAS_PERMISSOES } from '../shared/permissoes.ts';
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

export const SQL_USUARIO = `SELECT u.*, p.nome AS perfil, p.permissoes, p.sistema, p.desconto_max AS perfil_desconto FROM usuarios u JOIN perfis p ON p.id = u.perfil_id`;
export function montarUsuario(l: Linha): Usuario {
  return {
    id: l.id, nome: l.nome, codigo: l.codigo, login: l.login, perfil: l.perfil, admin: !!l.sistema,
    permissoes: new Set(l.sistema ? TODAS_PERMISSOES : permissoesDe(JSON.parse(l.permissoes), l.ajustes && JSON.parse(l.ajustes))),
    desconto_max: l.desconto_max ?? l.perfil_desconto, trocar_senha: !!l.trocar_senha,
  };
}

/** Primeiro número livre a partir de 101. */
export const proximoCodigo = (bd: Banco) =>
  bd.valor(`SELECT MIN(n) FROM (SELECT 101 AS n UNION SELECT codigo + 1 FROM usuarios WHERE codigo >= 101) WHERE n NOT IN (SELECT codigo FROM usuarios WHERE codigo IS NOT NULL)`);

/** Pelo código. O nome de usuário antigo continua aceito para ninguém ficar de fora. */
export function acharUsuario(bd: Banco, quem: string): Linha | undefined {
  const t = quem.trim();
  return (/^\d{1,6}$/.test(t) && bd.um(`${SQL_USUARIO} WHERE u.codigo = ? AND u.ativo = 1`, Number(t))) || bd.um(`${SQL_USUARIO} WHERE u.login = ? AND u.ativo = 1`, t);
}

export function entrar(bd: Banco, login: string, senha: string, ip: string, agente: string) {
  const l = protegido(`login:${login.trim().toLowerCase()}:${ip}`, () => {
    const u = acharUsuario(bd, login);
    return confere(senha, u?.senha) ? u! : null;
  }, 'Código ou senha incorretos.');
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

/** Confirma quem é a pessoa, no computador de outra: código e senha, ou o PIN se ela tiver criado um. */
export function identificar(bd: Banco, codigo: string, segredo: string): Usuario {
  let provisoria = false;
  const l = protegido(`id:${codigo.trim().toLowerCase()}`, () => {
    const u = acharUsuario(bd, codigo);
    if (segredo && confere(segredo, u?.pin)) return u!;
    if (!segredo || !confere(segredo, u?.senha)) return null;
    provisoria = !!u!.trocar_senha;
    return u!;
  }, 'Código ou senha incorretos.');
  // Quem criou a senha provisória também a conhece: ela não prova quem é a pessoa.
  if (provisoria) throw new Erro(`${l.nome} ainda está com a senha provisória. É preciso entrar uma vez no sistema e criar a própria senha.`, 403, 'PROVISORIA');
  return montarUsuario(l);
}
/** Liberação pontual: "codigo:senha" de quem autoriza, no cabeçalho x-autorizacao (a senha vem codificada como em URL). */
export function autorizador(bd: Banco, cabecalho: string | undefined): Usuario | null {
  if (!cabecalho) return null;
  const k = cabecalho.indexOf(':');
  let segredo = '';
  try { segredo = decodeURIComponent(cabecalho.slice(k + 1)); } catch { /* vira senha incorreta */ }
  return identificar(bd, k < 0 ? '' : cabecalho.slice(0, k), segredo);
}
/**
 * Venda no computador de um colega: a pessoa informa o código e a senha dela e recebe um passe curto, que só vale neste
 * computador, só para as telas de venda, e cai depois de 15 minutos parado.
 */
const passes = new Map<string, { usuario_id: number; sessao: string; ate: number }>();
const VALE = 15 * 60_000;
export function criarPasse(bd: Banco, sessao: string, codigo: string, segredo: string) {
  const usuario = identificar(bd, codigo, segredo);
  if (!usuario.permissoes.has('vendas.criar')) throw new Erro(`${usuario.nome} não tem permissão para vender.`, 403);
  for (const [k, p] of passes) if (p.ate < Date.now()) passes.delete(k);
  const passe = randomBytes(24).toString('base64url');
  passes.set(hash(passe), { usuario_id: usuario.id, sessao: hash(sessao), ate: Date.now() + VALE });
  return { passe, usuario };
}
export function usuarioDoPasse(bd: Banco, sessao: string, passe: string): Usuario {
  const p = passes.get(hash(passe));
  const l = p && p.ate > Date.now() && p.sessao === hash(sessao) && bd.um(`${SQL_USUARIO} WHERE u.id = ? AND u.ativo = 1`, p.usuario_id);
  if (!l) throw new Erro('A identificação de quem está vendendo expirou. Informe o código e a senha de novo.', 401, 'VENDEDOR');
  p.ate = Date.now() + VALE;
  return montarUsuario(l);
}
/** Só os nomes, para a pessoa saber a quem pedir. */
export const quemPodeAutorizar = (bd: Banco, permissao: string) =>
  bd.todos(`${SQL_USUARIO} WHERE u.ativo = 1 ORDER BY u.nome`).map(montarUsuario).filter((u) => (permissao === 'master' ? u.admin : u.permissoes.has(permissao))).map((u) => u.nome);
