import type { Linha } from '../banco.ts';
import { agora, type Contexto, Erro, naoAchou } from '../nucleo.ts';
import { conferirNota, type DadosCompra, lancar } from './compras.ts';

/* Fila de notas de mercadoria que esperam alguém autorizar. Enquanto espera, nada muda no estoque, no custo nem nas contas. */
export type Pendente = { id?: number | null; numero?: string; fornecedor: string; chave?: string | null; itens: number; total: number; tela: unknown; fotos: string[]; /** O mesmo que iria para o estoque: só para conferir a nota já no envio. */ compra?: DadosCompra };

function achar(c: Contexto, id: number) {
  const p = c.bd.um('SELECT * FROM compras_pendentes WHERE id = ?', id);
  if (!p) throw naoAchou('Nota');
  if (p.usuario_id !== c.usuario.id && !c.pode('compras.autorizar')) c.exigir('compras.autorizar', 'Só quem enviou esta nota ou quem autoriza pode abrir.');
  return p;
}
const viva = (p: Linha) => { if (p.status !== 'esperando' && p.status !== 'recusada') throw new Erro(p.status === 'autorizada' ? 'Esta nota já foi autorizada e está no estoque.' : 'Esta nota foi descartada.', 409); };

export function enviar(c: Contexto, d: Pendente) {
  c.exigir('compras.gerir');
  if (d.compra) conferirNota(c, d.compra);
  return c.bd.transacao(() => {
    if (d.chave) {
      if (c.bd.um(`SELECT 1 FROM compras WHERE chave = ? AND status <> 'cancelada'`, d.chave)) throw new Erro('Esta nota já foi lançada.', 409, 'DUPLICADA');
      if (c.bd.um(`SELECT 1 FROM compras_pendentes WHERE chave = ? AND status = 'esperando' AND id <> ?`, d.chave, d.id ?? 0)) throw new Erro('Esta nota já está esperando autorização.', 409, 'DUPLICADA');
    }
    const linha = { status: 'esperando', numero: d.numero || null, fornecedor: d.fornecedor, chave: d.chave || null, itens: d.itens, total: d.total, tela: JSON.stringify(d.tela), fotos: JSON.stringify(d.fotos), decidida_em: null, decidida_por: null, motivo: null };
    let id = d.id ?? 0;
    if (id) { viva(achar(c, id)); c.bd.atualizar('compras_pendentes', id, linha); } else id = c.bd.inserir('compras_pendentes', { ...linha, criada_em: agora(), usuario_id: c.usuario.id });
    c.auditar('compra.enviada', 'compra_pendente', id, { nota: d.numero || null, fornecedor: d.fornecedor, itens: d.itens, total: d.total, fotos: d.fotos.length });
    return { id };
  });
}
export const listar = (c: Contexto) => c.bd.todos(`SELECT p.id, p.criada_em, p.status, p.numero, p.fornecedor, p.itens, p.total, p.motivo, p.usuario_id = ? AS minha, u.nome AS usuario, k.nome AS decidiu, json_array_length(p.fotos) AS fotos
  FROM compras_pendentes p JOIN usuarios u ON u.id = p.usuario_id LEFT JOIN usuarios k ON k.id = p.decidida_por
  WHERE (p.status = 'esperando' ${c.pode('compras.autorizar') ? '' : `AND p.usuario_id = ${c.usuario.id}`}) OR (p.status = 'recusada' AND p.usuario_id = ?) ORDER BY p.status = 'recusada', p.id`, c.usuario.id, c.usuario.id);
export function abrir(c: Contexto, id: number) {
  const { tela, fotos, ...p } = achar(c, id);
  viva(p);
  return { ...p, usuario: c.bd.valor('SELECT nome FROM usuarios WHERE id = ?', p.usuario_id), tela: JSON.parse(tela), fotos: JSON.parse(fotos ?? '[]') };
}
export function recusar(c: Contexto, id: number, motivo: string) {
  c.exigir('compras.autorizar');
  c.bd.transacao(() => {
    const p = achar(c, id);
    if (p.status !== 'esperando') throw new Erro('Esta nota não está mais esperando autorização.', 409);
    c.bd.atualizar('compras_pendentes', id, { status: 'recusada', decidida_em: agora(), decidida_por: c.usuario.id, motivo });
    c.auditar('compra.recusada', 'compra_pendente', id, { nota: p.numero, fornecedor: p.fornecedor, motivo });
  });
}
export function descartar(c: Contexto, id: number) {
  c.bd.transacao(() => {
    const p = achar(c, id);
    viva(p);
    c.bd.atualizar('compras_pendentes', id, { status: 'descartada', decidida_em: agora(), decidida_por: c.usuario.id, tela: null, fotos: null });
    c.auditar('compra.descartada', 'compra_pendente', id, { nota: p.numero, fornecedor: p.fornecedor });
  });
}
/** A mercadoria entra aqui, venha a nota da foto, do XML ou digitada. Sem a permissão, outra pessoa libera na hora com a senha dela. */
export function autorizar(c: Contexto, { pendente_id, ...d }: DadosCompra & { pendente_id?: number | null }) {
  c.exigir('compras.autorizar', 'A mercadoria só entra no estoque depois que alguém autorizar.');
  return c.bd.transacao(() => {
    const p = pendente_id ? achar(c, pendente_id) : null;
    if (p) viva(p);
    const r = lancar(c, d);
    // As fotos saem do banco depois de decidido, para a cópia de segurança não crescer sem fim.
    if (p) {
      c.bd.atualizar('compras_pendentes', p.id, { status: 'autorizada', decidida_em: agora(), decidida_por: c.autorizador?.id ?? c.usuario.id, compra_id: r.id, tela: null, fotos: null });
      c.auditar('compra.autorizada', 'compra', r.id, { nota: p.numero, fornecedor: p.fornecedor, enviada_por: c.bd.valor('SELECT nome FROM usuarios WHERE id = ?', p.usuario_id), total: r.total });
    }
    return r;
  });
}
/** Notas na fila que trazem este produto: explicam uma sobra antes de alguém mexer no saldo. */
export const esperandoProduto = (c: Contexto, produto_id: number) => c.bd.todos(`SELECT p.id, p.numero, p.fornecedor FROM compras_pendentes p WHERE p.status = 'esperando' AND EXISTS (SELECT 1 FROM json_each(p.tela, '$.itens') i WHERE json_extract(i.value, '$.produto.id') = ?)`, produto_id);
