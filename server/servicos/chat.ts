import { lembreteBoletos } from './lembrete.ts';
import type { Linha } from '../banco.ts';
import { montarUsuario, SQL_USUARIO } from '../autenticacao.ts';
import { agora, hoje, type Contexto, Erro, naoAchou, type Usuario } from '../nucleo.ts';

/**
 * Cada vendedor tem uma conversa com o caixa. Do lado do caixa, quem aceita vendas vê todas e qualquer um responde:
 * se o caixa trocar de turno, a conversa continua de onde parou.
 */
type Lado = 'caixa' | 'vendedor' | null;
export const ladoDe = (u: Usuario): Lado => (u.permissoes.has('vendas.aceitar') ? 'caixa' : u.permissoes.has('vendas.criar') ? 'vendedor' : null);
const daVez = (l: Lado) => (l === 'caixa' ? 0 : 1); // do_caixa das mensagens que este lado precisa responder

function conversa(c: Contexto, vendedor_id: number | null | undefined) {
  const lado = ladoDe(c.usuario);
  if (!lado) throw new Erro('O chat é entre o caixa e os vendedores.', 403);
  if (lado === 'vendedor') return { lado, vendedor_id: c.usuario.id };
  const u = vendedor_id && c.bd.um(`${SQL_USUARIO} WHERE u.id = ? AND u.ativo = 1`, vendedor_id);
  if (!u || ladoDe(montarUsuario(u)) !== 'vendedor') throw naoAchou('Vendedor');
  return { lado, vendedor_id: vendedor_id as number };
}

/** Vendas que ficaram sem aceite de um dia para o outro. */
export const esquecidas = (c: Contexto, lado: Lado = ladoDe(c.usuario)) => lado ? c.bd.valor(`SELECT COUNT(*) FROM vendas WHERE status IN ('aguardando'${lado === 'vendedor' ? `,'recusada'` : ''}) AND enviada_em < ? ${lado === 'vendedor' ? `AND vendedor_id = ${c.usuario.id}` : ''}`, hoje()) : 0;

/** O que pede atenção agora: mensagens sem resposta e vendas esperando o caixa. A tela consulta de poucos em poucos segundos. */
export function avisos(c: Contexto) {
  const lado = ladoDe(c.usuario);
  const diretas = c.bd.todos(`SELECT m.de_id AS pessoa_id, u.nome AS autor, COUNT(*) AS n, MAX(m.id) AS ultima FROM recados m JOIN usuarios u ON u.id = m.de_id WHERE m.respondida = 0 AND m.para_id = ? AND u.ativo = 1 GROUP BY m.de_id ORDER BY ultima`, c.usuario.id)
    .map((p) => ({ ...p, ...c.bd.um('SELECT texto, quando FROM recados WHERE id = ?', p.ultima) })) as Linha[];
  if (!lado) return { lado, destaque: false, pendentes: [], diretas, a_aceitar: 0, voltaram: 0, esquecidas: 0, boletos: lembreteBoletos(c) };
  const pendentes = c.bd.todos(`SELECT m.vendedor_id, v.nome AS vendedor, COUNT(*) AS n, MAX(m.id) AS ultima FROM mensagens m JOIN usuarios v ON v.id = m.vendedor_id WHERE m.respondida = 0 AND m.do_caixa = ? AND v.ativo = 1 ${lado === 'vendedor' ? `AND m.vendedor_id = ${c.usuario.id}` : ''} GROUP BY m.vendedor_id ORDER BY ultima`, daVez(lado))
    .map((p) => ({ ...p, ...c.bd.um('SELECT m.texto, m.quando, m.venda_id, (SELECT status FROM vendas WHERE id = m.venda_id) AS venda_status, a.nome AS autor FROM mensagens m JOIN usuarios a ON a.id = m.autor_id WHERE m.id = ?', p.ultima) })) as Linha[];
  // Quem está com o caixa aberto é avisado em destaque; o dono, na sala dele, só vê o contador. Sem caixa aberto, avisa todos deste lado.
  const abertos = lado === 'caixa' ? c.bd.todos('SELECT usuario_id FROM caixas WHERE fechado_em IS NULL').map((x) => x.usuario_id) : [];
  return {
    lado, destaque: !abertos.length || abertos.includes(c.usuario.id), pendentes, diretas,
    a_aceitar: lado === 'caixa' ? c.bd.valor(`SELECT COUNT(*) FROM vendas WHERE status = 'aguardando'`) : 0,
    voltaram: lado === 'vendedor' ? c.bd.valor(`SELECT COUNT(*) FROM vendas WHERE status = 'recusada' AND vendedor_id = ?`, c.usuario.id) : 0,
    esquecidas: esquecidas(c, lado), boletos: lembreteBoletos(c),
  };
}

/** Para quem dá para escrever: o caixa (ou os vendedores, para quem está no caixa) e cada pessoa da loja, direto. */
export function conversas(c: Contexto) {
  const eu = c.usuario.id;
  const lado = ladoDe(c.usuario);
  const pessoas = c.bd.todos(`SELECT u.id, u.nome, p.nome AS perfil FROM usuarios u JOIN perfis p ON p.id = u.perfil_id WHERE u.ativo = 1 AND u.id <> ? ORDER BY u.nome`, eu).map((u): Linha => ({
    ...u, ultima: c.bd.um('SELECT texto, quando, de_id = ? AS minha FROM recados WHERE (de_id = ? AND para_id = ?) OR (de_id = ? AND para_id = ?) ORDER BY id DESC LIMIT 1', eu, eu, u.id, u.id, eu) ?? null,
    pendentes: c.bd.valor('SELECT COUNT(*) FROM recados WHERE de_id = ? AND para_id = ? AND respondida = 0', u.id, eu),
  }));
  const caixa = lado === 'vendedor' ? { ultima: c.bd.um('SELECT texto, quando, do_caixa FROM mensagens WHERE vendedor_id = ? ORDER BY id DESC LIMIT 1', eu) ?? null, pendentes: c.bd.valor('SELECT COUNT(*) FROM mensagens WHERE vendedor_id = ? AND respondida = 0 AND do_caixa = 1', eu) } : null;
  return { caixa, vendedores: lado === 'caixa' ? vendedores(c) : [], pessoas };
}
function pessoa(c: Contexto, id: number) {
  const u = c.bd.um('SELECT id, nome FROM usuarios WHERE id = ? AND ativo = 1', id);
  if (!u || id === c.usuario.id) throw naoAchou('Pessoa');
  return u;
}
/** Só as duas pessoas leem esta conversa. */
export function lerPessoa(c: Contexto, id: number) {
  const u = pessoa(c, id), eu = c.usuario.id;
  c.bd.exec('UPDATE recados SET lida_em = ? WHERE de_id = ? AND para_id = ? AND lida_em IS NULL', agora(), id, eu);
  return { nome: u.nome, mensagens: c.bd.todos('SELECT id, de_id = ? AS minha, texto, quando, lida_em FROM recados WHERE (de_id = ? AND para_id = ?) OR (de_id = ? AND para_id = ?) ORDER BY id DESC LIMIT 100', eu, eu, id, id, eu).reverse() };
}
const responderPessoa = (c: Contexto, id: number, ate = Number.MAX_SAFE_INTEGER) => c.bd.exec('UPDATE recados SET respondida = 1, lida_em = COALESCE(lida_em, ?) WHERE de_id = ? AND para_id = ? AND respondida = 0 AND id <= ?', agora(), id, c.usuario.id, ate);
export function escreverPessoa(c: Contexto, id: number, texto: string) {
  pessoa(c, id);
  if (!texto.trim()) throw new Erro('Escreva a mensagem.');
  return c.bd.transacao(() => { responderPessoa(c, id); return { id: c.bd.inserir('recados', { de_id: c.usuario.id, para_id: id, texto: texto.trim(), quando: agora() }) }; });
}
export function dispensarPessoa(c: Contexto, id: number, ate: number) { pessoa(c, id); responderPessoa(c, id, ate); }

/** Lista do caixa: uma conversa por vendedor, as que esperam resposta primeiro. */
function vendedores(c: Contexto) {
  return c.bd.todos(`${SQL_USUARIO} WHERE u.ativo = 1 ORDER BY u.nome`).map(montarUsuario).filter((u) => ladoDe(u) === 'vendedor').map((u) => {
    const m = c.bd.um('SELECT texto, quando, do_caixa FROM mensagens WHERE vendedor_id = ? ORDER BY id DESC LIMIT 1', u.id);
    return { id: u.id, nome: u.nome, ultima: m ?? null, pendentes: c.bd.valor('SELECT COUNT(*) FROM mensagens WHERE vendedor_id = ? AND respondida = 0 AND do_caixa = 0', u.id) };
  }).sort((a, b) => Number(b.pendentes > 0) - Number(a.pendentes > 0) || (b.ultima?.quando ?? '').localeCompare(a.ultima?.quando ?? ''));
}

export function ler(c: Contexto, vendedor: number | null) {
  const { lado, vendedor_id } = conversa(c, vendedor);
  c.bd.exec('UPDATE mensagens SET lida_em = ? WHERE vendedor_id = ? AND do_caixa = ? AND lida_em IS NULL', agora(), vendedor_id, daVez(lado));
  return {
    lado, vendedor_id, vendedor: c.bd.valor<string>('SELECT nome FROM usuarios WHERE id = ?', vendedor_id),
    mensagens: c.bd.todos('SELECT m.id, m.do_caixa, m.autor_id, a.nome AS autor, m.texto, m.venda_id, m.quando, m.lida_em, m.respondida FROM mensagens m JOIN usuarios a ON a.id = m.autor_id WHERE m.vendedor_id = ? ORDER BY m.id DESC LIMIT 100', vendedor_id).reverse(),
  };
}

export function escrever(c: Contexto, d: { vendedor_id?: number | null; texto: string; venda_id?: number | null }) {
  const { lado, vendedor_id } = conversa(c, d.vendedor_id);
  const texto = d.texto.trim();
  if (!texto) throw new Erro('Escreva a mensagem.');
  if (d.venda_id) {
    const v = c.bd.um('SELECT vendedor_id, usuario_id FROM vendas WHERE id = ?', d.venda_id);
    if (!v || (v.vendedor_id !== vendedor_id && v.usuario_id !== vendedor_id)) throw new Erro('Esta venda não é deste vendedor.');
  }
  return c.bd.transacao(() => {
    c.bd.exec('UPDATE mensagens SET respondida = 1, lida_em = COALESCE(lida_em, ?) WHERE vendedor_id = ? AND do_caixa = ? AND respondida = 0', agora(), vendedor_id, daVez(lado));
    return { id: c.bd.inserir('mensagens', { vendedor_id, do_caixa: lado === 'caixa' ? 1 : 0, autor_id: c.usuario.id, texto, venda_id: d.venda_id ?? null, quando: agora() }) };
  });
}
/** "Visto": a mensagem não precisa de resposta, e o aviso sai da tela. */
export function dispensar(c: Contexto, vendedor: number | null, ate: number) {
  const { lado, vendedor_id } = conversa(c, vendedor);
  c.bd.exec('UPDATE mensagens SET respondida = 1, lida_em = COALESCE(lida_em, ?) WHERE vendedor_id = ? AND do_caixa = ? AND respondida = 0 AND id <= ?', agora(), vendedor_id, daVez(lado), ate);
}
export const ehVendedor = (c: Contexto, id: number) => { const u = c.bd.um(`${SQL_USUARIO} WHERE u.id = ? AND u.ativo = 1`, id); return !!u && ladoDe(montarUsuario(u)) === 'vendedor'; };
/** Recusa e outros recados do sistema chegam ao vendedor como mensagem do caixa. */
export function avisarVendedor(c: Contexto, vendedor_id: number, texto: string, venda_id: number) {
  if (ehVendedor(c, vendedor_id)) c.bd.inserir('mensagens', { vendedor_id, do_caixa: 1, autor_id: c.usuario.id, texto, venda_id, quando: agora() });
}
