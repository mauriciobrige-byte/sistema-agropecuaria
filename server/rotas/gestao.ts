import { createReadStream } from 'node:fs';
import { z } from 'zod';
import { cnpjValido, limpaDoc, UFS } from '../../shared/documentos.ts';
import type { Rotas } from '../app.ts';
import { filtroBusca } from '../banco.ts';
import { gravarConfig, lerConfig, type SecaoConfig } from '../config.ts';
import { Erro, hoje } from '../nucleo.ts';
import { curto, periodo, pos } from './comum.ts';

const pct = pos.max(10_000);
const SECOES = {
  empresa: z.object({ nome: curto.min(2), razao: curto, cnpj: curto, ie: curto, regime: z.enum(['1', '2', '3', '4']), telefone: curto, email: curto, cep: curto, logradouro: curto, numero: curto, bairro: curto, municipio: curto, uf: z.union([z.enum(UFS), z.literal('')]) }),
  vendas: z.object({ exigir_cliente_acima: pos, orcamento_dias: pos.max(365), pix_chave: curto, mensagem_cupom: curto, dias_atraso_bloqueio: pos.max(3650), validade_notificacao_dias: pos.min(1).max(365), validade_agronomica_dias: pos.max(365) }),
  balanca: z.object({ digitos_codigo: z.number().int().min(4).max(6), conteudo: z.enum(['preco', 'peso']) }),
  financeiro: z.object({ multa: pct, juros_mes: pct, carencia_dias: pos.max(365), taxa_debito: pct, taxa_credito: pct, imposto_venda: pct }),
  estoque: z.object({ alerta_validade_dias: pos.min(1).max(730), atualizar_preco_na_compra: z.boolean() }),
  fiscal: z.object({ provedor: z.enum(['simulado', 'focus']), ambiente: z.enum(['homologacao', 'producao']), token: z.string().trim().max(200), emitir_nfce_auto: z.boolean(), serie_nfce: curto, serie_nfe: curto, enviar_ibscbs: z.boolean(), informacoes: z.string().max(1000) }),
} as const;

export function rotasGestao({ bd, rota }: Rotas) {
  rota('GET', '/config', 'config.gerir', () => {
    const c = lerConfig(bd);
    // O token do emissor nunca volta para a tela: só informa se existe.
    return { ...c, fiscal: { ...c.fiscal, token: '', tem_token: !!c.fiscal.token } };
  });
  rota('PUT', '/config/:secao', 'config.gerir', ({ c, p, corpo }) => {
    const s = p.secao as SecaoConfig;
    if (!Object.hasOwn(SECOES, s)) throw new Erro('Seção desconhecida.', 404);
    const v: any = SECOES[s].parse(corpo);
    if (s === 'empresa') {
      if (v.cnpj && !cnpjValido(v.cnpj)) throw new Erro('CNPJ inválido.');
      v.cnpj = limpaDoc(v.cnpj);
    }
    if (s === 'fiscal') {
      v.token ||= lerConfig(bd).fiscal.token;
      if (v.provedor === 'focus' && !v.token) throw new Erro('Informe o token da Focus NFe.');
    }
    gravarConfig(bd, s, v);
    c.auditar('config.salvar', undefined, null, { secao: s, ...(s === 'fiscal' ? { provedor: v.provedor, ambiente: v.ambiente } : {}) });
  }, z.record(z.string(), z.any()));

  rota('GET', '/auditoria', 'auditoria.ver', ({ q }) => {
    const { de, ate } = periodo(q);
    return bd.todos(`SELECT a.*, u.nome AS usuario, x.nome AS autorizador FROM auditoria a LEFT JOIN usuarios u ON u.id = a.usuario_id LEFT JOIN usuarios x ON x.id = a.autorizador_id WHERE a.quando BETWEEN ? AND ? ${q.acao ? 'AND a.acao LIKE ?' : ''} ORDER BY a.id DESC LIMIT 500`, de, `${ate} 23:59:59`, ...(q.acao ? [`${q.acao}%`] : []));
  });
  rota('POST', '/backup', 'config.gerir', ({ c }) => {
    c.auditar('backup.baixar');
    if (!bd.backup(hoje())) throw new Erro('Backup indisponível neste ambiente.');
  });
  rota('GET', '/backup', 'config.gerir', ({ res }) => {
    const arq = bd.backup(hoje());
    if (!arq) throw new Erro('Backup indisponível neste ambiente.');
    res.header('content-type', 'application/octet-stream').header('content-disposition', `attachment; filename="backup-loja-${hoje()}.db"`);
    return res.send(createReadStream(arq));
  });

  /** Busca geral (Ctrl+K). */
  rota('GET', '/busca', null, ({ c, q }) => {
    const f = filtroBusca('busca', q.q ?? '');
    if (!f.args.length) return { produtos: [], clientes: [], vendas: [] };
    return {
      produtos: c.pode('produtos.ver') ? bd.todos(`SELECT id, nome, codigo, preco, estoque, unidade FROM produtos WHERE ativo=1 AND ${f.sql} ORDER BY nome LIMIT 7`, ...f.args) : [],
      clientes: c.pode('clientes.ver') ? bd.todos(`SELECT id, nome, telefone, municipio FROM clientes WHERE ativo=1 AND ${f.sql} ORDER BY nome LIMIT 7`, ...f.args) : [],
      vendas: c.pode('vendas.ver_todas') && /^\d+$/.test(q.q!) ? bd.todos(`SELECT id, total, concluida_em FROM vendas WHERE id = ? AND status IN ('concluida','cancelada')`, Number(q.q)) : [],
    };
  });
}
