import { reais } from '../../shared/numeros.ts';
import type { Banco, Linha } from '../banco.ts';
import { agora } from '../nucleo.ts';

const VARIOS: Record<string, string> = { 'produto.novo': 'produtos novos foram cadastrados', 'produto.preco': 'produtos mudaram de preço', 'produto.atacado': 'produtos mudaram o preço de atacado', 'produto.nome': 'produtos mudaram o nome', 'produto.indicacao': 'produtos mudaram a descrição', 'produto.ativo': 'produtos foram ativados ou desativados', 'embalagem.nova': 'embalagens novas', 'embalagem.preco': 'embalagens mudaram de preço', 'promocao.nova': 'promoções criadas', 'promocao.excluida': 'promoções encerradas' };
const preco = (v: number | null) => (v === null ? 'sem preço' : reais(v));
function frase(t: Linha): string {
  switch (t.acao) {
    case 'produto.novo': return `é produto novo${t.para ? `, por ${preco(t.para)}` : ''}`;
    case 'produto.preco': return `mudou de preço: de ${preco(t.de)} para ${preco(t.para)}`;
    case 'produto.atacado': return `mudou o preço de atacado: de ${preco(t.de)} para ${preco(t.para)}`;
    case 'produto.nome': return `mudou o nome. Antes era \u201c${String(t.texto).split(' > ')[0]}\u201d`;
    case 'produto.indicacao': return t.texto ? `mudou a descrição: ${String(t.texto).slice(0, 160)}` : 'ficou sem descrição';
    case 'produto.ativo': return t.para ? 'voltou a ser vendido' : 'saiu de linha';
    case 'embalagem.nova': return `ganhou a embalagem ${t.texto}${t.para ? `, por ${preco(t.para)}` : ''}`;
    case 'embalagem.preco': return `(${t.texto}) mudou de preço: de ${preco(t.de)} para ${preco(t.para)}`;
    case 'promocao.nova': return t.produto_id ? `entrou na promoção ${t.texto}` : `Promoção nova: ${t.texto}`;
    default: return t.produto_id ? `saiu da promoção ${t.texto}` : `Promoção encerrada: ${t.texto}`;
  }
}
/** O que toda a equipe precisa saber: preço, nome, descrição, novidade. Custo não aparece. Muitas mudanças de uma vez viram uma linha só. */
export function mudancas(bd: Banco): Linha[] {
  const l = bd.todos(`SELECT t.id, t.quando, t.acao, t.de, t.para, t.texto, t.produto_id, t.usuario_id, p.nome, u.nome AS quem FROM trilha t LEFT JOIN produtos p ON p.id = t.produto_id LEFT JOIN usuarios u ON u.id = t.usuario_id
    WHERE t.acao IN (${Object.keys(VARIOS).map((k) => `'${k}'`).join(',')}) AND t.usuario_id IS NOT NULL AND t.quando >= ? ORDER BY t.id DESC LIMIT 5000`, agora(-15 * 24 * 60));
  const saida: Linha[] = [];
  for (let i = 0; i < l.length && saida.length < 80;) {
    const a = l[i]!;
    let j = i;
    while (j < l.length && l[j]!.acao === a.acao && l[j]!.usuario_id === a.usuario_id && l[j]!.quando.slice(0, 13) === a.quando.slice(0, 13)) j++;
    if (j - i > 8) { saida.push({ id: a.id, quando: a.quando, quem: a.quem, nome: String(j - i), produto_id: null, texto: VARIOS[a.acao] }); i = j; continue; }
    saida.push({ id: a.id, quando: a.quando, quem: a.quem, nome: a.nome, produto_id: a.produto_id, texto: frase(a) });
    i++;
  }
  return saida;
}
