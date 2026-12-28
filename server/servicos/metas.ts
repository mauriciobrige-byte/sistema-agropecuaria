import { somaDias, somaMeses } from '../../shared/numeros.ts';
import { montarUsuario, SQL_USUARIO } from '../autenticacao.ts';
import type { Banco } from '../banco.ts';
import { type Contexto, Erro, hoje, naoAchou } from '../nucleo.ts';
import { porVendedor } from './relatorios.ts';

const mesAtual = () => hoje().slice(0, 7);
/** A meta vale do mês em que foi definida em diante, sem mudar os meses que já passaram. */
export const metaDe = (bd: Banco, usuario_id: number, mes = mesAtual()) =>
  (bd.um('SELECT valor FROM metas WHERE usuario_id = ? AND mes <= ? ORDER BY mes DESC LIMIT 1', usuario_id, mes)?.valor ?? 0) as number;

export function definirMeta(c: Contexto, usuario_id: number, valor: number, mes = mesAtual()) {
  c.exigir('usuarios.gerir');
  const u = c.bd.um('SELECT nome FROM usuarios WHERE id = ?', usuario_id);
  if (!u) throw naoAchou('Usuário');
  if (usuario_id === c.usuario.id && !c.usuario.admin) throw new Erro('Você não pode mudar a própria meta. Peça ao administrador.', 403);
  if (mes < mesAtual()) throw new Erro('Este mês já fechou. A meta dele não muda mais.');
  const de = metaDe(c.bd, usuario_id, mes);
  if (de === valor) return;
  c.bd.exec('INSERT INTO metas (usuario_id, mes, valor) VALUES (?,?,?) ON CONFLICT (usuario_id, mes) DO UPDATE SET valor = excluded.valor', usuario_id, mes, valor);
  c.auditar('usuario.meta', 'usuario', usuario_id, { nome: u.nome, mes, de, para: valor });
}

/** Conta igual à comissão: total da venda, sem frete e sem o que foi devolvido. */
export function metas(c: Contexto, mes = mesAtual()) {
  const todos = c.pode('relatorios.ver');
  const de = `${mes}-01`;
  const ate = somaDias(somaMeses(de, 1), -1);
  const vendido = new Map(porVendedor(c.bd, de, ate, todos ? null : c.usuario.id).map((x) => [x.id, x.total as number]));
  // Dias de loja aberta que ainda restam, contando hoje: segunda a sábado.
  let dias = 0, uteis = 0;
  for (let d = de; d <= ate; d = somaDias(d, 1)) if (new Date(`${d}T12:00:00Z`).getUTCDay() !== 0) { uteis++; if (d >= hoje()) dias++; }
  const linhas = c.bd.todos(`${SQL_USUARIO} ${todos ? '' : 'WHERE u.id = ?'} ORDER BY u.nome`, ...(todos ? [] : [c.usuario.id])).flatMap((l) => {
    const u = montarUsuario(l);
    const meta = metaDe(c.bd, u.id, mes);
    const total = vendido.get(u.id) ?? 0;
    if (todos && !total && !(l.ativo && (meta || (u.permissoes.has('vendas.criar') && !u.admin)))) return [];
    const falta = Math.max(0, meta - total);
    return [{ id: u.id, nome: u.nome, meta, vendido: total, falta, pct: meta ? Math.round((total / meta) * 10_000) : 0, por_dia: falta && dias ? Math.ceil(falta / dias) : 0 }];
  });
  // Quanto da meta já deveria estar feito até ontem, em centésimos de %.
  return { todos, mes, dias, ritmo: Math.round(((uteis - dias) / uteis) * 10_000), linhas: linhas.sort((a, b) => b.pct - a.pct || b.vendido - a.vendido) };
}
