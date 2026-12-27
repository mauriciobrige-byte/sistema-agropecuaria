import { z } from 'zod';
import { cnpjValido, limpaDoc } from '../../shared/documentos.ts';
import { nomePermissao, TODAS_PERMISSOES } from '../../shared/permissoes.ts';
import { cifrar, confere, criarPasse, criarSessao, entrar, quemPodeAutorizar, sair, validarPin, validarSenha } from '../autenticacao.ts';
import { COOKIE, type Rotas } from '../app.ts';
import { CONFIG_PADRAO, gravarConfig, lerConfig } from '../config.ts';
import { popularDemo } from '../demo.ts';
import { agora, Erro, naoAchou, type Usuario } from '../nucleo.ts';
import { bool, curto, int, pos } from './comum.ts';

const publico = (u: Usuario) => ({ id: u.id, nome: u.nome, login: u.login, perfil: u.perfil, permissoes: [...u.permissoes], desconto_max: u.desconto_max, trocar_senha: u.trocar_senha });
const login = z.string().trim().min(3, 'mínimo de 3 letras').max(40).regex(/^[a-zA-Z0-9._-]+$/, 'use só letras, números, ponto e traço');

export function rotasAcesso({ app, bd, rota }: Rotas) {
  const cookie = { path: '/', httpOnly: true, sameSite: 'strict' as const, secure: process.env.HTTPS === '1' };
  const vazio = () => !bd.valor('SELECT COUNT(*) FROM usuarios');
  const agente = (h: Record<string, unknown>) => String(h['user-agent'] ?? '');

  app.get('/api/inicio', async () => ({ primeira_vez: vazio(), loja: lerConfig(bd).empresa.nome }));
  app.get('/api/saude', async () => ({ ok: bd.valor('SELECT 1') === 1 }));

  app.post('/api/primeiro-acesso', async (req, res) => {
    if (!vazio()) throw new Erro('O sistema já foi configurado.', 403);
    const d = z.object({ loja: curto.min(2, 'informe o nome da loja'), cnpj: curto.optional(), nome: curto.min(2, 'informe seu nome'), login, senha: z.string().max(200), pin: z.string(), demo: z.boolean().default(false) }).parse(req.body);
    validarSenha(d.senha);
    validarPin(d.pin);
    if (d.cnpj && !cnpjValido(d.cnpj)) throw new Erro('CNPJ inválido.');
    const id = bd.transacao(() => {
      gravarConfig(bd, 'empresa', { ...CONFIG_PADRAO.empresa, nome: d.loja, cnpj: limpaDoc(d.cnpj) });
      const u = bd.inserir('usuarios', { nome: d.nome, login: d.login, senha: cifrar(d.senha), pin: cifrar(d.pin), perfil_id: bd.valor(`SELECT id FROM perfis WHERE sistema = 1`), criado_em: agora() });
      if (d.demo) popularDemo(bd, u);
      return u;
    });
    res.setCookie(COOKIE, criarSessao(bd, id, req.ip, agente(req.headers)), cookie);
    return { ok: true };
  });

  app.post('/api/entrar', async (req, res) => {
    const d = z.object({ login: curto, senha: z.string().max(200) }).parse(req.body);
    const r = entrar(bd, d.login, d.senha, req.ip, agente(req.headers));
    res.setCookie(COOKIE, r.token, cookie);
    return publico(r.usuario);
  });
  app.post('/api/sair', async (req, res) => {
    if (req.cookies[COOKIE]) sair(bd, req.cookies[COOKIE]);
    res.clearCookie(COOKIE, cookie);
    return { ok: true };
  });

  rota('GET', '/eu', null, ({ c }) => {
    const { fiscal, boletos, ...cfg } = lerConfig(bd);
    const { token, ...f } = fiscal;
    const { token: _t, ...b } = boletos;
    return { ...publico(c.usuario), config: { ...cfg, fiscal: { ...f, configurado: f.provedor === 'simulado' || !!token }, boletos: b } };
  });
  rota('POST', '/eu/senha', null, ({ c, corpo }) => {
    const u = bd.um('SELECT senha, trocar_senha FROM usuarios WHERE id = ?', c.usuario.id)!;
    if (!confere(corpo.atual, u.senha)) throw new Erro('A senha atual está errada.');
    if (corpo.nova || !corpo.pin || u.trocar_senha) validarSenha(corpo.nova);
    if (corpo.pin) validarPin(corpo.pin);
    bd.atualizar('usuarios', c.usuario.id, { ...(corpo.nova ? { senha: cifrar(corpo.nova), trocar_senha: 0 } : {}), ...(corpo.pin ? { pin: cifrar(corpo.pin) } : {}) });
  }, z.object({ atual: z.string().max(200), nova: z.string().max(200), pin: z.string().optional() }));

  rota('POST', '/vendedor', null, ({ corpo, req }) => {
    const { passe, usuario: u } = criarPasse(bd, req.cookies[COOKIE]!, corpo.id, corpo.pin);
    return { passe, id: u.id, nome: u.nome, permissoes: [...u.permissoes], desconto_max: u.desconto_max };
  }, z.object({ id: int, pin: z.string().max(20) }));
  rota('GET', '/autorizadores/:permissao', null, ({ p }) => ({ permissao: nomePermissao(p.permissao!), usuarios: quemPodeAutorizar(bd, p.permissao!) }));
  rota('GET', '/vendedores', null, () => bd.todos(`SELECT u.id, u.nome, u.pin IS NOT NULL AS tem_pin, p.permissoes LIKE '%"vendas.criar"%' AS vende FROM usuarios u JOIN perfis p ON p.id = u.perfil_id WHERE u.ativo = 1 ORDER BY u.nome`));

  /* Usuários e perfis */
  rota('GET', '/usuarios', 'usuarios.gerir', () => ({
    usuarios: bd.todos(`SELECT u.id, u.nome, u.login, u.perfil_id, p.nome AS perfil, u.desconto_max, u.comissao, u.ativo, u.pin IS NOT NULL AS tem_pin, (SELECT MAX(criada_em) FROM sessoes s WHERE s.usuario_id = u.id) AS ultimo_acesso FROM usuarios u JOIN perfis p ON p.id = u.perfil_id ORDER BY u.ativo DESC, u.nome`),
    perfis: bd.todos('SELECT p.*, (SELECT COUNT(*) FROM usuarios u WHERE u.perfil_id = p.id AND u.ativo = 1) AS usuarios FROM perfis p ORDER BY p.id').map((p) => ({ ...p, permissoes: JSON.parse(p.permissoes) })),
  }));
  const usuario = z.object({ nome: curto.min(2), login, senha: z.string().max(200).optional(), pin: z.string().optional(), perfil_id: int, desconto_max: pos.max(10_000).nullish(), comissao: pos.max(10_000).default(0), ativo: bool.default(true) });
  const garantirAdmin = () => {
    if (!bd.valor('SELECT COUNT(*) FROM usuarios u JOIN perfis p ON p.id = u.perfil_id WHERE u.ativo = 1 AND p.sistema = 1')) throw new Erro('A loja precisa de pelo menos um administrador ativo.');
  };
  const salvar = (c: any, d: z.infer<typeof usuario>, id?: number) => bd.transacao(() => {
    if (d.senha) validarSenha(d.senha);
    if (d.pin) validarPin(d.pin);
    if (!bd.um('SELECT 1 FROM perfis WHERE id = ?', d.perfil_id)) throw naoAchou('Perfil');
    if (bd.um('SELECT 1 FROM usuarios WHERE login = ? AND id <> ?', d.login, id ?? 0)) throw new Erro('Já existe um usuário com este login.');
    const dados = { nome: d.nome, login: d.login, perfil_id: d.perfil_id, desconto_max: d.desconto_max ?? null, comissao: d.comissao, ativo: d.ativo ? 1 : 0, ...(d.senha ? { senha: cifrar(d.senha), trocar_senha: 1 } : {}), ...(d.pin ? { pin: cifrar(d.pin) } : {}) };
    if (id) {
      bd.atualizar('usuarios', id, dados);
      if (d.senha || !d.ativo) bd.exec('DELETE FROM sessoes WHERE usuario_id = ?', id);
    } else {
      if (!d.senha) throw new Erro('Defina uma senha inicial.');
      id = bd.inserir('usuarios', { ...dados, criado_em: agora() });
    }
    garantirAdmin();
    c.auditar('usuario.salvar', 'usuario', id, { nome: d.nome, perfil_id: d.perfil_id, ativo: d.ativo });
    return { id };
  });
  rota('POST', '/usuarios', 'usuarios.gerir', ({ c, corpo }) => salvar(c, corpo), usuario);
  rota('PUT', '/usuarios/:id', 'usuarios.gerir', ({ c, corpo, id }) => salvar(c, corpo, id), usuario);

  const perfil = z.object({ nome: curto.min(2), descricao: curto.optional(), permissoes: z.array(z.enum(TODAS_PERMISSOES as [string, ...string[]])), desconto_max: pos.max(10_000) });
  const salvarPerfil = (c: any, d: z.infer<typeof perfil>, id?: number) => bd.transacao(() => {
    const p = id ? bd.um('SELECT * FROM perfis WHERE id = ?', id) : undefined;
    if (id && !p) throw naoAchou('Perfil');
    if (p?.sistema) throw new Erro('O perfil Administrador não pode ser alterado.');
    if (bd.um('SELECT 1 FROM perfis WHERE nome = ? AND id <> ?', d.nome, id ?? 0)) throw new Erro('Já existe um perfil com este nome.');
    const dados = { ...d, permissoes: JSON.stringify(d.permissoes) };
    if (id) bd.atualizar('perfis', id, dados);
    else id = bd.inserir('perfis', dados);
    c.auditar('perfil.salvar', 'perfil', id, { nome: d.nome, permissoes: d.permissoes });
    return { id };
  });
  rota('POST', '/perfis', 'usuarios.gerir', ({ c, corpo }) => salvarPerfil(c, corpo), perfil);
  rota('PUT', '/perfis/:id', 'usuarios.gerir', ({ c, corpo, id }) => salvarPerfil(c, corpo, id), perfil);
}
