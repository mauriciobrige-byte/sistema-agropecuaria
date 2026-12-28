import { VERSAO } from '../servicos/atualizacao.ts';
import { z } from 'zod';
import { cnpjValido, limpaDoc } from '../../shared/documentos.ts';
import { type Ajustes, nomePermissao, permissoesDe, TODAS_PERMISSOES } from '../../shared/permissoes.ts';
import { cifrar, confere, criarPasse, criarSessao, entrar, montarUsuario, proximoCodigo, quemPodeAutorizar, SQL_USUARIO, sair, validarPin, validarSenha } from '../autenticacao.ts';
import { COOKIE, type Rotas } from '../app.ts';
import { CONFIG_PADRAO, gravarConfig, lerConfig, lerNota } from '../config.ts';
import { popularDemo } from '../demo.ts';
import { agora, type Contexto, Erro, naoAchou, type Usuario } from '../nucleo.ts';
import { definirMeta, metaDe } from '../servicos/metas.ts';
import { bool, curto, int, pos } from './comum.ts';

const publico = (u: Usuario) => ({ id: u.id, nome: u.nome, codigo: u.codigo, perfil: u.perfil, permissoes: [...u.permissoes], desconto_max: u.desconto_max, trocar_senha: u.trocar_senha });
const codigo = z.number().int().min(1, 'use de 1 a 6 números').max(999_999, 'use de 1 a 6 números');
const senha = z.string().max(200);

export function rotasAcesso({ app, bd, rota, ia }: Rotas) {
  const cookie = { path: '/', httpOnly: true, sameSite: 'strict' as const, secure: process.env.HTTPS === '1' };
  /** Quem entrou por HTTPS recebe um acesso que só viaja por HTTPS. Na rede da loja, sem HTTPS, continua como antes. */
  const cookieDe = (req: { protocol: string }) => ({ ...cookie, secure: cookie.secure || req.protocol === 'https' });
  const vazio = () => !bd.valor('SELECT COUNT(*) FROM usuarios');
  const agente = (h: Record<string, unknown>) => String(h['user-agent'] ?? '');

  app.get('/api/inicio', async () => ({ primeira_vez: vazio(), loja: lerConfig(bd).empresa.nome, versao: VERSAO }));
  app.get('/api/saude', async () => ({ ok: bd.valor('SELECT 1') === 1 }));

  app.post('/api/primeiro-acesso', async (req, res) => {
    if (!vazio()) throw new Erro('O sistema já foi configurado.', 403);
    const d = z.object({ loja: curto.min(2, 'informe o nome da loja'), cnpj: curto.optional(), nome: curto.min(2, 'informe seu nome'), senha, demo: z.boolean().default(false) }).parse(req.body);
    validarSenha(d.senha);
    if (d.cnpj && !cnpjValido(d.cnpj)) throw new Erro('CNPJ inválido.');
    const cod = proximoCodigo(bd);
    const id = bd.transacao(() => {
      gravarConfig(bd, 'empresa', { ...CONFIG_PADRAO.empresa, nome: d.loja, cnpj: limpaDoc(d.cnpj) });
      const u = bd.inserir('usuarios', { nome: d.nome, codigo: cod, login: String(cod), senha: cifrar(d.senha), perfil_id: bd.valor(`SELECT id FROM perfis WHERE sistema = 1`), criado_em: agora() });
      if (d.demo) popularDemo(bd, u);
      return u;
    });
    res.setCookie(COOKIE, criarSessao(bd, id, req.ip, agente(req.headers)), cookieDe(req));
    return { codigo: cod };
  });

  app.post('/api/entrar', async (req, res) => {
    const d = z.object({ codigo: curto.max(60), senha }).parse(req.body);
    const r = entrar(bd, d.codigo, d.senha, req.ip, agente(req.headers));
    res.setCookie(COOKIE, r.token, cookieDe(req));
    return publico(r.usuario);
  });
  app.post('/api/sair', async (req, res) => {
    if (req.cookies[COOKIE]) sair(bd, req.cookies[COOKIE]);
    res.clearCookie(COOKIE, cookieDe(req));
    return { ok: true };
  });

  /** Só o que as telas de qualquer pessoa usam. O resto das configurações exige permissão, em /config. */
  rota('GET', '/eu', null, ({ c }) => {
    const { estoque: e, empresa, vendas: v, fiscal: f, boletos: b, pix } = lerConfig(bd);
    return {
      ...publico(c.usuario),
      config: {
        pix_automatico: pix.modo !== 'manual', loja_ficticia: !!lerNota(bd, 'loja_ficticia'), le_foto: ia.modo, margem_minima: e.margem_minima, empresa, vendas: { pix_chave: v.pix_chave, mensagem_cupom: v.mensagem_cupom, aceite_caixa: v.aceite_caixa, desconto_maximo: v.desconto_maximo }, boletos: { provedor: b.provedor, ambiente: b.ambiente },
        fiscal: { provedor: f.provedor, ambiente: f.ambiente, emitir_nfce_auto: f.emitir_nfce_auto, serie_nfce: f.serie_nfce, serie_nfe: f.serie_nfe, configurado: f.provedor === 'simulado' || !!f.token },
      },
    };
  });
  rota('POST', '/eu/senha', null, ({ c, corpo }) => {
    const u = bd.um('SELECT senha, trocar_senha FROM usuarios WHERE id = ?', c.usuario.id)!;
    if (!confere(corpo.atual, u.senha)) throw new Erro('A senha atual está errada.');
    if (corpo.nova || !corpo.pin || u.trocar_senha) validarSenha(corpo.nova);
    if (corpo.pin) validarPin(corpo.pin);
    bd.atualizar('usuarios', c.usuario.id, { ...(corpo.nova ? { senha: cifrar(corpo.nova), trocar_senha: 0 } : {}), ...(corpo.pin ? { pin: cifrar(corpo.pin) } : {}) });
  }, z.object({ atual: z.string().max(200), nova: z.string().max(200), pin: z.string().optional() }));

  rota('POST', '/vendedor', null, ({ corpo, req }) => {
    const { passe, usuario: u } = criarPasse(bd, req.cookies[COOKIE]!, corpo.codigo, corpo.senha);
    return { passe, id: u.id, nome: u.nome, permissoes: [...u.permissoes], desconto_max: u.desconto_max };
  }, z.object({ codigo: curto.max(60), senha }));
  rota('GET', '/autorizadores/:permissao', null, ({ p }) => ({ permissao: nomePermissao(p.permissao!), usuarios: quemPodeAutorizar(bd, p.permissao!) }));
  /** `vende`: só quem pode vender hoje. */
  rota('GET', '/vendedores', null, ({ c, q }) => {
    if (!c.pode('relatorios.ver') && !c.pode('vendas.aceitar')) c.exigir('vendas.ver_todas');
    if (q.vende === '1') return bd.todos(`${SQL_USUARIO} WHERE u.ativo = 1 ORDER BY u.nome`).map(montarUsuario).filter((u) => u.permissoes.has('vendas.criar')).map((u) => ({ id: u.id, nome: u.nome }));
    return bd.todos('SELECT id, nome FROM usuarios WHERE ativo = 1 ORDER BY nome');
  });

  /* Usuários e perfis */
  const doPerfil = (id: number) => {
    const p = bd.um('SELECT * FROM perfis WHERE id = ?', id);
    if (!p) throw naoAchou('Perfil');
    return { admin: !!p.sistema, desconto_max: p.desconto_max as number, permissoes: (p.sistema ? TODAS_PERMISSOES : JSON.parse(p.permissoes)) as string[] };
  };
  /** Ninguém concede, nem mexe em quem tem, mais do que a própria pessoa pode. */
  const cabe = (c: Contexto, permissoes: Iterable<string>, oque: string) => {
    const falta = [...permissoes].find((p) => !c.usuario.permissoes.has(p));
    if (falta && !c.autorizador?.admin) throw new Erro(`${oque} uma permissão que você não tem (${nomePermissao(falta).toLowerCase()}). Peça ao administrador.`, 403);
  };
  rota('GET', '/usuarios', 'usuarios.gerir', () => ({
    usuarios: bd.todos(`SELECT u.*, p.nome AS perfil, p.permissoes, p.sistema, p.desconto_max AS perfil_desconto, (SELECT MAX(criada_em) FROM sessoes s WHERE s.usuario_id = u.id) AS ultimo_acesso FROM usuarios u JOIN perfis p ON p.id = u.perfil_id ORDER BY u.ativo DESC, u.nome`)
      .map((u) => ({ id: u.id, nome: u.nome, codigo: u.codigo, login: u.login === String(u.codigo) ? null : u.login, perfil_id: u.perfil_id, perfil: u.perfil, desconto_max: u.desconto_max, comissao: u.comissao, meta: metaDe(bd, u.id), ativo: u.ativo, tem_pin: !!u.pin, provisoria: !!u.trocar_senha, ultimo_acesso: u.ultimo_acesso, permissoes: [...montarUsuario(u).permissoes], ajustes: u.ajustes ? (JSON.parse(u.ajustes) as Ajustes) : null })),
    perfis: bd.todos('SELECT p.*, (SELECT COUNT(*) FROM usuarios u WHERE u.perfil_id = p.id AND u.ativo = 1) AS usuarios FROM perfis p ORDER BY p.id').map((p) => ({ ...p, permissoes: doPerfil(p.id).permissoes })),
    proximo_codigo: proximoCodigo(bd),
  }));
  const permissao = z.enum(TODAS_PERMISSOES as [string, ...string[]]);
  const usuario = z.object({ nome: curto.min(2), codigo: codigo.optional(), senha: senha.optional(), pin: z.string().optional(), perfil_id: int, permissoes: z.array(permissao).optional(), desconto_max: pos.max(10_000).nullish(), comissao: pos.max(10_000).default(0), meta: pos.optional(), ativo: bool.default(true) });
  const garantirAdmin = () => {
    if (!bd.valor('SELECT COUNT(*) FROM usuarios u JOIN perfis p ON p.id = u.perfil_id WHERE u.ativo = 1 AND p.sistema = 1')) throw new Erro('A loja precisa de pelo menos um administrador ativo.');
  };
  const salvar = (c: Contexto, d: z.infer<typeof usuario>, id?: number) => bd.transacao(() => {
    if (d.senha) validarSenha(d.senha);
    if (d.pin) validarPin(d.pin);
    const antes = id ? bd.um(`${SQL_USUARIO} WHERE u.id = ?`, id) : undefined;
    if (id && !antes) throw naoAchou('Usuário');
    const perfil = doPerfil(d.perfil_id);
    // Guarda só a diferença para o perfil: se o perfil mudar depois, a pessoa acompanha.
    let ajustes: Ajustes | null = antes?.ajustes && antes.perfil_id === d.perfil_id ? JSON.parse(antes.ajustes) : null;
    if (d.permissoes) {
      ajustes = { mais: d.permissoes.filter((p) => !perfil.permissoes.includes(p)), menos: perfil.permissoes.filter((p) => !d.permissoes!.includes(p)) };
      if (perfil.admin && ajustes.menos.length) throw new Erro('O Administrador tem acesso total. Para limitar esta pessoa, escolha outro perfil.');
      if (!ajustes.mais.length && !ajustes.menos.length) ajustes = null;
    }
    if (perfil.admin) ajustes = null;
    const agoraPode = permissoesDe(perfil.permissoes, ajustes);
    if (!c.usuario.admin) {
      if (antes) cabe(c, montarUsuario(antes).permissoes, 'Esta pessoa tem');
      cabe(c, agoraPode, 'Você está concedendo');
      if ((d.desconto_max ?? perfil.desconto_max) > c.usuario.desconto_max) throw new Erro('O limite de desconto não pode ser maior que o seu.', 403);
      if (antes && id === c.usuario.id && (d.perfil_id !== antes.perfil_id || JSON.stringify(ajustes) !== JSON.stringify(antes.ajustes ? JSON.parse(antes.ajustes) : null) || d.comissao !== antes.comissao || (d.desconto_max ?? null) !== antes.desconto_max)) throw new Erro('Você não pode mudar as próprias permissões, comissão ou desconto. Peça ao administrador.', 403);
    }
    const cod = d.codigo ?? antes?.codigo ?? proximoCodigo(bd);
    const dono = bd.um('SELECT nome FROM usuarios WHERE id <> ? AND (codigo = ? OR login = ?)', id ?? 0, cod, String(cod));
    if (dono) throw new Erro(`O código ${cod} já é de ${dono.nome}.`);
    // Quem tem nome de usuário antigo continua podendo entrar com ele.
    const login = antes && !/^\d+$/.test(antes.login) ? antes.login : String(cod);
    const dados = { nome: d.nome, codigo: cod, login, perfil_id: d.perfil_id, ajustes: ajustes && JSON.stringify(ajustes), desconto_max: d.desconto_max ?? null, comissao: d.comissao, ativo: d.ativo ? 1 : 0, ...(d.senha ? { senha: cifrar(d.senha), trocar_senha: 1 } : {}), ...(d.pin ? { pin: cifrar(d.pin) } : {}) };
    if (id) {
      bd.atualizar('usuarios', id, dados);
      if (d.senha || !d.ativo) bd.exec('DELETE FROM sessoes WHERE usuario_id = ?', id);
    } else {
      if (!d.senha) throw new Erro('Defina uma senha inicial.');
      id = bd.inserir('usuarios', { ...dados, criado_em: agora() });
    }
    if (d.meta !== undefined && d.meta !== metaDe(bd, id)) definirMeta(c, id, d.meta);
    garantirAdmin();
    const podia = antes ? montarUsuario(antes).permissoes : new Set<string>();
    c.auditar('usuario.salvar', 'usuario', id, { nome: d.nome, codigo: cod, ativo: d.ativo, ...(antes?.perfil_id !== d.perfil_id ? { perfil: bd.valor<string>('SELECT nome FROM perfis WHERE id = ?', d.perfil_id) } : {}), ...(d.senha ? { senha: 'trocada' } : {}), ganhou: agoraPode.filter((p) => !podia.has(p)), perdeu: [...podia].filter((p) => !agoraPode.includes(p)) });
    return { id, codigo: cod };
  });
  rota('POST', '/usuarios', 'usuarios.gerir', ({ c, corpo }) => salvar(c, corpo), usuario);
  rota('PUT', '/usuarios/:id', 'usuarios.gerir', ({ c, corpo, id }) => salvar(c, corpo, id), usuario);

  const perfil = z.object({ nome: curto.min(2), descricao: curto.optional(), permissoes: z.array(permissao), desconto_max: pos.max(10_000) });
  const salvarPerfil = (c: Contexto, d: z.infer<typeof perfil>, id?: number) => bd.transacao(() => {
    const p = id ? bd.um('SELECT * FROM perfis WHERE id = ?', id) : undefined;
    if (id && !p) throw naoAchou('Perfil');
    if (p?.sistema) throw new Erro('O perfil Administrador não pode ser alterado.');
    if (!c.usuario.admin) {
      cabe(c, [...(p ? JSON.parse(p.permissoes) : []), ...d.permissoes], 'Este perfil tem');
      if (d.desconto_max > c.usuario.desconto_max) throw new Erro('O limite de desconto não pode ser maior que o seu.', 403);
      if (p && bd.um('SELECT 1 FROM usuarios WHERE id = ? AND perfil_id = ?', c.usuario.id, p.id)) throw new Erro('Você não pode mudar o próprio perfil. Peça ao administrador.', 403);
    }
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
