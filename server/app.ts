import { IA } from './servicos/ia.ts';
import { rotasConciliacao } from './rotas/conciliacao.ts';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import cookie from '@fastify/cookie';
import estatico from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { z, ZodError, type ZodType } from 'zod';
import { explicar } from './rotas/comum.ts';
import type { Permissao } from '../shared/permissoes.ts';
import { autorizador, usuarioDaSessao, usuarioDoPasse } from './autenticacao.ts';
import type { Banco } from './banco.ts';
import { Contexto, emNome, Erro } from './nucleo.ts';
import { rotasAcesso } from './rotas/acesso.ts';
import { rotasBoletos } from './rotas/boletos.ts';
import { rotasCadastros } from './rotas/cadastros.ts';
import { rotasEstoque } from './rotas/estoque.ts';
import { rotasFinanceiro } from './rotas/financeiro.ts';
import { rotasFiscal } from './rotas/fiscal.ts';
import { rotasGestao } from './rotas/gestao.ts';
import { rotasSeguranca } from './rotas/seguranca.ts';
import { rotasVendas } from './rotas/vendas.ts';
import { Boletos } from './servicos/boletos.ts';
import { Fiscal } from './servicos/fiscal.ts';
import { Pix } from './servicos/pix.ts';

export type Req<B = any> = { c: Contexto; corpo: B; q: Record<string, string>; id: number; p: Record<string, string>; req: FastifyRequest; res: FastifyReply };
export type Rotas = {
  app: FastifyInstance;
  bd: Banco;
  fiscal: Fiscal;
  boletos: Boletos;
  pix: Pix;
  ia: IA;
  /** Rota autenticada. Sem `permissao` = qualquer usuário logado (use `null` para deixar isso explícito). */
  rota: <S extends ZodType>(metodo: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, permissao: Permissao | null, fn: (r: Req<z.infer<S>>) => unknown, esquema?: S) => void;
};

export const COOKIE = 'sessao';
/** Onde vale o passe de quem vende com o próprio código no computador de outra pessoa. */
const DE_VENDA = new Set(['GET /produtos/busca', 'GET /clientes', 'POST /clientes', 'GET /caixa', 'POST /caixa/abrir', 'GET /vendedores', 'GET /pix', 'POST /pix/cobrar', 'GET /pix/cobrancas/:id', 'POST /pix/cobrancas/:id/simular', 'POST /vendas', 'GET /vendas/:id', 'POST /orcamentos', 'PUT /orcamentos/:id', 'GET /avisos', 'GET /chat', 'GET /chat/:id', 'GET /chat/pessoa/:id', 'POST /chat/pessoa/:id', 'POST /chat/pessoa/:id/visto', 'POST /chat', 'POST /chat/:id/visto']);

export async function criarApp(bd: Banco, op: { fiscal?: Fiscal; boletos?: Boletos; pix?: Pix; ia?: IA; log?: boolean } = {}) {
  const app = Fastify({ logger: op.log ? { level: 'warn' } : false, bodyLimit: 15 * 1024 * 1024, 
    // Quem repassa o acesso de fora da loja (como o Tailscale) roda neste mesmo computador: só dele se aceita saber o endereço e o HTTPS de origem.
    trustProxy: process.env.PROXY === '1' ? true : 'loopback' });
  await app.register(cookie);
  const fiscal = op.fiscal ?? new Fiscal(bd);
  const boletos = op.boletos ?? new Boletos(bd);
  const pix = op.pix ?? new Pix(bd);
  const ia = op.ia ?? new IA(bd);

  app.addHook('onSend', async (_req, res) => {
    res.header('x-content-type-options', 'nosniff').header('x-frame-options', 'DENY').header('referrer-policy', 'same-origin')
      .header('content-security-policy', "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'");
  });
  app.addHook('onRequest', async (req, res) => {
    if (!req.url.startsWith('/api/')) return;
    res.header('cache-control', 'no-store');
    // Além do cookie SameSite, exige JSON do próprio site em toda gravação.
    if (req.method !== 'GET' && req.headers['x-app'] !== '1') throw new Erro('Requisição recusada.', 403, 'ORIGEM');
  });
  app.setErrorHandler((e: unknown, req, res) => {
    if (e instanceof Erro) return res.status(e.status).send({ erro: e.message, codigo: e.codigo, ...e.extra });
    if (e instanceof ZodError) {
      return res.status(400).send({ erro: explicar(e), codigo: 'VALIDACAO' });
    }
    const f = e as { statusCode?: number; message?: string; code?: string };
    if (f.statusCode && f.statusCode < 500) return res.status(f.statusCode).send({ erro: 'Requisição inválida.', codigo: f.code });
    console.error(new Date().toISOString(), req.method, req.url, e);
    return res.status(500).send({ erro: 'Erro inesperado. Nada foi gravado. Tente de novo.', codigo: 'INTERNO' });
  });

  const rota: Rotas['rota'] = (method, url, permissao, fn, esquema) => {
    app.route({
      method, url: `/api${url}`,
      handler: async (req, res) => {
        const u = usuarioDaSessao(bd, req.cookies[COOKIE]);
        if (!u) throw new Erro('Entre com seu código e sua senha.', 401, 'SESSAO');
        if (u.trocar_senha && !url.startsWith('/eu')) throw new Erro('Crie a sua senha para começar a usar o sistema.', 403, 'PROVISORIA');
        const passe = DE_VENDA.has(`${method} ${url}`) && (req.headers['x-vendedor'] as string | undefined);
        const c = new Contexto(bd, passe ? usuarioDoPasse(bd, req.cookies[COOKIE]!, passe) : u, autorizador(bd, req.headers['x-autorizacao'] as string | undefined));
        c.logado = u;
        // O dinheiro entra na gaveta deste computador; se quem está logado não opera caixa, na de quem vende.
        if (u.permissoes.has('caixa.operar')) c.dono_caixa = u.id;
        if (permissao) c.exigir(permissao);
        const p = req.params as Record<string, string>;
        const r = await emNome.run(c, async () => fn({ c, corpo: esquema ? esquema.parse(req.body ?? {}) : (undefined as any), q: req.query as Record<string, string>, id: Number(p.id), p, req, res }));
        return res.sent ? res : (r ?? { ok: true });
      },
    });
  };
  const r: Rotas = { app, bd, fiscal, boletos, pix, ia, rota };
  for (const registrar of [rotasAcesso, rotasCadastros, rotasEstoque, rotasVendas, rotasFinanceiro, rotasBoletos, rotasFiscal, rotasGestao, rotasSeguranca, rotasConciliacao]) registrar(r);

  const dist = fileURLToPath(new URL('../dist', import.meta.url));
  if (existsSync(dist)) await app.register(estatico, { root: dist });
  app.setNotFoundHandler((req, res) => {
    if (req.url.startsWith('/api/') || req.method !== 'GET' || !existsSync(dist)) return res.status(404).send({ erro: 'Não encontrado.', codigo: 'ROTA' });
    return res.sendFile('index.html');
  });
  return { app, fiscal, boletos, pix };
}
