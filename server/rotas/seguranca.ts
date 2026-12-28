import { networkInterfaces } from 'node:os';
import type { AddressInfo } from 'node:net';
import QRCode from 'qrcode';
import { z } from 'zod';
import type { Rotas } from '../app.ts';
import { lerConfig } from '../config.ts';
import { Erro } from '../nucleo.ts';
import { acharDrive, copiarAgora, estadoCopia, SUBPASTA } from '../servicos/copia.ts';
import { pixSoltos, resolverPix } from '../servicos/pix.ts';
import * as seguranca from '../servicos/seguranca.ts';
import { curto, int, periodo } from './comum.ts';

/** Placas de máquinas virtuais não servem para o celular chegar até aqui. */
const VIRTUAL = /vethernet|virtual|vmware|hyper-v|docker|wsl|^br-|^veth/i;
/** Faixa 100.64 a 100.127: é a que o Tailscale, o NetBird e parecidos dão a cada aparelho da rede privada. */
const PRIVADA = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./;
export function enderecos(redes: ReturnType<typeof networkInterfaces>, porta: number): { loja: string[]; fora: string[] } {
  const nota = (nome: string, ip: string) => (VIRTUAL.test(nome) ? 10 : 0) + (ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 2 : 5);
  const todos = Object.entries(redes).flatMap(([nome, l]) => (l ?? []).filter((i) => i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.')).map((i) => ({ ip: i.address, n: nota(nome, i.address) }))).sort((a, b) => a.n - b.n);
  const url = (x: { ip: string }) => `http://${x.ip}:${porta}`;
  return { loja: todos.filter((x) => !PRIVADA.test(x.ip)).map(url), fora: todos.filter((x) => PRIVADA.test(x.ip)).map(url) };
}

export function rotasSeguranca({ app, bd, rota, pix }: Rotas) {
  const podeVer = (c: Parameters<Parameters<Rotas['rota']>[3]>[0]['c']) => { if (!c.pode('auditoria.ver')) c.exigir('relatorios.ver'); };
  rota('GET', '/seguranca/trilha', null, ({ c, q }) => {
    podeVer(c);
    const { de, ate } = periodo(q);
    const area = z.enum(['caixa', 'estoque']).parse(q.area);
    const LIMITE = 500;
    const l = seguranca.lerTrilha(bd, { area, de, ate, usuario: Number(q.usuario) || null, atencao: q.atencao === '1', limite: LIMITE + 1, custo: c.pode('produtos.ver_custo') });
    return { linhas: l.slice(0, LIMITE), mais: l.length > LIMITE };
  });
  rota('GET', '/seguranca/pessoas', null, ({ c, q }) => { podeVer(c); const { de, ate } = periodo(q); return seguranca.porPessoa(bd, de, ate); });
  rota('GET', '/seguranca/conferencia', null, ({ c }) => { podeVer(c); return { ultima: seguranca.ultimaConferencia(bd), usuarios: bd.todos('SELECT id, nome FROM usuarios ORDER BY nome') }; });
  rota('POST', '/seguranca/verificar', 'auditoria.ver', ({ c }) => { const r = seguranca.verificar(bd); c.auditar('seguranca.conferencia', undefined, null, { resultado: r.ok ? 'certo' : 'com problema' }); return r; });

  /* Pix confirmado pelo banco */
  const mostrar = async (p: any) => ({ id: p.id, valor: p.valor, status: p.status, codigo: p.codigo, teste: p.provedor === 'teste', imagem: await QRCode.toDataURL(p.codigo, { margin: 1, width: 360 }) });
  const cobra = (c: Parameters<typeof podeVer>[0]) => { if (!c.pode('clientes.receber')) c.exigir('vendas.criar'); };
  rota('POST', '/pix/cobrar', null, async ({ c, corpo }) => { cobra(c); return mostrar(await pix.cobrar(c, corpo)); }, z.object({ valor: int.min(1), chave: z.string().min(6).max(90) }));
  rota('GET', '/pix/cobrancas/:id', null, async ({ c, id }) => { cobra(c); const p = await pix.conferir(id); return { id: p.id, status: p.status, valor: p.valor }; });
  rota('POST', '/pix/cobrancas/:id/simular', null, ({ c, id }) => { cobra(c); return { status: pix.simular(id).status }; });
  rota('GET', '/pix/soltos', 'caixa.ver_todos', () => pixSoltos(bd));
  rota('POST', '/pix/soltos/:id/resolver', 'caixa.ver_todos', ({ c, id, corpo }) => resolverPix(c, id, corpo.obs), z.object({ obs: curto.min(5, 'explique o que foi feito') }));

  /* Cópia no Google Drive */
  const copia = () => ({ ...estadoCopia(bd), pasta: lerConfig(bd).copia.pasta, subpasta: SUBPASTA, achadas: acharDrive() });
  rota('GET', '/copia', 'config.backup', copia);
  rota('POST', '/copia', 'config.backup', async ({ c }) => {
    const e = await copiarAgora(bd);
    if (e.erro) throw new Erro(e.erro, 422, 'COPIA');
    c.auditar('backup.drive');
    return copia();
  });

  /* Celulares */
  rota('GET', '/conectar', null, async () => {
    const porta = (app.server.address() as AddressInfo | null)?.port ?? 3333;
    const e = enderecos(networkInterfaces(), porta);
    const externo = lerConfig(bd).acesso.externo;
    const comQr = (l: string[]) => Promise.all(l.map(async (url) => ({ url, imagem: await QRCode.toDataURL(url, { margin: 1, width: 360 }) })));
    return { loja: await comQr(e.loja.slice(0, 4)), fora: await comQr(externo ? [externo] : e.fora.slice(0, 1)) };
  });
}
