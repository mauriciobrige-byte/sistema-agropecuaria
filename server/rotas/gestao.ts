import { conferirAmbiente } from '../servicos/boletos.ts';
import { atualizar, estado, procurar } from '../servicos/atualizacao.ts';
import { NA_FILA } from '../servicos/estoque.ts';
import { mudancas } from '../servicos/mudancas.ts';
import { createReadStream } from 'node:fs';
import { z } from 'zod';
import { cnpjValido, limpaDoc, UFS } from '../../shared/documentos.ts';
import type { Rotas } from '../app.ts';
import { filtroBusca } from '../banco.ts';
import { gravarConfig, gravarNota, lerConfig, lerNota, type SecaoConfig } from '../config.ts';
import { agora, Erro, hoje } from '../nucleo.ts';
import { validarPasta } from '../servicos/copia.ts';
import { curto, periodo, pos } from './comum.ts';

const pct = pos.max(10_000);
const dias = pos.min(1).max(730);
const SECOES = {
  empresa: z.object({ nome: curto.min(2), razao: curto, cnpj: curto, ie: curto, regime: z.enum(['1', '2', '3', '4']), telefone: curto, email: curto, cep: curto, logradouro: curto, numero: curto, bairro: curto, municipio: curto, uf: z.union([z.enum(UFS), z.literal('')]) }),
  vendas: z.object({ exigir_cliente_acima: pos, orcamento_dias: pos.max(365), pix_chave: curto, mensagem_cupom: curto, dias_atraso_bloqueio: pos.max(3650), validade_notificacao_dias: pos.min(1).max(365), validade_agronomica_dias: pos.max(365), aceite_caixa: z.boolean().default(true), desconto_maximo: pos.max(10_000).default(10_000), credito_sozinho: z.enum(['nao', 'retirar', 'tudo']).default('nao') }),
  balanca: z.object({ digitos_codigo: z.number().int().min(4).max(6), conteudo: z.enum(['preco', 'peso']) }),
  financeiro: z.object({ multa: pct, juros_mes: pct, carencia_dias: pos.max(365), taxa_debito: pct, taxa_credito: pct, imposto_venda: pct }),
  estoque: z.object({ alerta_validade_dias: pos.min(1).max(730), atualizar_preco_na_compra: z.boolean(), conferencia_por_dia: pos.max(200), conferencia_a: dias, conferencia_b: dias, conferencia_c: dias, conferencia_valor: pos.min(1), conferencia_pct: pct.min(1), margem_minima: pos.max(9000).default(1000), dias_parado: pos.max(730).default(60) }),
  fiscal: z.object({ provedor: z.enum(['simulado', 'focus']), ambiente: z.enum(['homologacao', 'producao']), token: z.string().trim().max(200), emitir_nfce_auto: z.boolean(), serie_nfce: curto, serie_nfe: curto, enviar_ibscbs: z.boolean(), informacoes: z.string().max(1000), simples_ibscbs: z.enum(['das', 'regular']).default('das'), simples_efetiva: z.number().int().min(0).max(4000).default(0), simples_parte_cbs: z.number().int().min(0).max(10_000).default(1533), simples_parte_ibs: z.number().int().min(0).max(10_000).default(17), cbs_aliquota: z.number().int().min(0).max(5000).default(0) }),
  boletos: z.object({ provedor: z.enum(['simulado', 'asaas']), ambiente: z.enum(['homologacao', 'producao']), token: z.string().trim().max(400), avisar_cliente: z.boolean() }),
  pix: z.object({ modo: z.enum(['manual', 'asaas', 'teste']) }),
  ia: z.object({ provedor: z.enum(['nenhum', 'claude', 'teste']), token: z.string().trim().max(400) }),
  copia: z.object({ pasta: z.string().max(400) }),
  acesso: z.object({ externo: z.string().trim().max(200).transform((u) => u.replace(/\/+$/, '')).refine((u) => !u || /^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/i.test(u), 'Escreva o endereço completo, como https://loja.nome-da-rede.ts.net') }),
  seguranca: z.object({ ajuste_limite: pos, sangria_limite: pos, quebra_alerta: pos }),
} as const;

export function rotasGestao({ bd, rota, ia }: Rotas) {
  rota('GET', '/config', 'config.gerir', () => {
    const c = lerConfig(bd);
    // Os tokens nunca voltam para a tela: só informa se existem.
    return { ...c, ficticia: !!lerNota(bd, 'loja_ficticia'), fiscal: { ...c.fiscal, token: '', tem_token: !!c.fiscal.token }, boletos: { ...c.boletos, token: '', tem_token: !!c.boletos.token }, ia: { ...c.ia, token: '', tem_token: !!c.ia.token } };
  });
  rota('PUT', '/config/:secao', 'config.gerir', ({ c, p, corpo }) => {
    const s = p.secao as SecaoConfig;
    if (!Object.hasOwn(SECOES, s)) throw new Erro('Seção desconhecida.', 404);
    const v: any = SECOES[s].parse(corpo);
    if (s === 'empresa') {
      if (v.cnpj && !cnpjValido(v.cnpj)) throw new Erro('CNPJ inválido.');
      v.cnpj = limpaDoc(v.cnpj);
    }
    if (s === 'pix' && v.modo === 'asaas' && !lerConfig(bd).boletos.token) throw new Erro('Primeiro salve a chave de API do Asaas na aba Boletos.');
    if (s === 'pix' && v.modo === 'teste' && !lerNota(bd, 'loja_ficticia')) throw new Erro('O Pix de teste só existe na loja fictícia.');
    if (s === 'copia') {
      c.exigir('config.backup');
      v.pasta = validarPasta(bd, v.pasta);
    }
    if (s === 'fiscal') {
      v.token ||= lerConfig(bd).fiscal.token;
      if (v.provedor === 'focus' && !v.token) throw new Erro('Informe o token da Focus NFe.');
    }
    if (s === 'ia') {
      // Desligar apaga a chave guardada.
      if (v.provedor === 'claude') v.token ||= lerConfig(bd).ia.token; else v.token = '';
      if (v.provedor === 'claude' && !v.token) throw new Erro('Informe a chave da API da Anthropic.');
      if (v.provedor === 'teste' && !lerNota(bd, 'loja_ficticia')) throw new Erro('O modo de exemplo só existe na loja fictícia.');
    }
    if (s === 'boletos') {
      v.token ||= lerConfig(bd).boletos.token;
      if (v.provedor === 'asaas' && !v.token) throw new Erro('Informe a chave de API do Asaas.');
      if (v.provedor === 'asaas') conferirAmbiente(v);
      // Boleto já registrado vive na conta em que nasceu: trocar de conta o deixaria sem acompanhamento.
      const antes = lerConfig(bd).boletos;
      const vivos = bd.valor(`SELECT COUNT(*) FROM boletos WHERE provedor = ? AND ambiente = ? AND provedor <> 'simulado' AND status IN ('pendente','registrado','cancelando')`, antes.provedor, antes.ambiente);
      if (vivos && (v.provedor !== antes.provedor || v.ambiente !== antes.ambiente)) throw new Erro(`Há ${vivos} boleto(s) em aberto na configuração atual. Espere o pagamento ou cancele antes de trocar.`);
      // Os de teste não valem nada: saem do caminho para a conta poder ganhar um boleto de verdade.
      if (v.provedor === 'asaas') bd.exec(`UPDATE boletos SET status = 'cancelado', cancelado_em = ?, mensagem = 'Era um boleto de teste.' WHERE provedor = 'simulado' AND status IN ('pendente','registrado','recusado','cancelando')`, agora());
    }
    gravarConfig(bd, s, v);
    c.auditar('config.salvar', undefined, null, { secao: s, ...(['pix', 'copia', 'seguranca', 'acesso'].includes(s) ? v : {}), ...(s === 'fiscal' || s === 'boletos' || s === 'ia' ? { provedor: v.provedor, ambiente: v.ambiente } : {}) });
  }, z.record(z.string(), z.any()));

  /** Uma pergunta mínima, só para saber se a chave funciona. */
  rota('POST', '/ia/testar', 'config.gerir', () => ia.pedir({ modelo: 'texto', sistema: 'Responda ao teste.', conteudo: [{ type: 'text', text: 'Teste de conexão: responda ok = true.' }], esquema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false }, valida: z.object({ ok: z.boolean() }), exemplo: () => ({ ok: true }) }));

  /* Tela inicial: a logomarca e o que mudou nos produtos */
  rota('GET', '/logo', null, () => ({ imagem: lerNota<string>(bd, 'logo') }));
  rota('PUT', '/logo', 'config.gerir', ({ c, corpo }) => { gravarNota(bd, 'logo', corpo.imagem); c.auditar('config.logo', undefined, null, { tem: !!corpo.imagem }); }, z.object({ imagem: z.string().max(4_000_000, 'imagem grande demais').regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, 'use uma imagem PNG ou JPG').nullable() }));
  rota('GET', '/mudancas', null, ({ c }) => (c.pode('produtos.ver') ? mudancas(bd) : []));

  rota('GET', '/auditoria', 'auditoria.ver', ({ q }) => {
    const { de, ate } = periodo(q);
    return bd.todos(`SELECT a.*, u.nome AS usuario, x.nome AS autorizador FROM auditoria a LEFT JOIN usuarios u ON u.id = a.usuario_id LEFT JOIN usuarios x ON x.id = a.autorizador_id WHERE a.quando BETWEEN ? AND ? ${q.acao ? 'AND a.acao LIKE ?' : ''} ORDER BY a.id DESC LIMIT 500`, de, `${ate} 23:59:59`, ...(q.acao ? [`${q.acao}%`] : []));
  });
  rota('GET', '/atualizacao', 'config.gerir', () => estado(bd));
  rota('POST', '/atualizacao/procurar', 'config.gerir', () => procurar(bd));
  rota('POST', '/atualizacao', 'config.gerir', ({ c }) => atualizar(c));
  rota('POST', '/backup', 'config.backup', ({ c }) => {
    c.auditar('backup.baixar');
    if (!bd.backup(hoje())) throw new Erro('Backup indisponível neste ambiente.');
  });
  rota('GET', '/backup', 'config.backup', ({ res }) => {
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
      produtos: c.pode('produtos.ver') ? bd.todos(`SELECT id, nome, codigo, preco, estoque - COALESCE((SELECT quantidade FROM ${NA_FILA} WHERE produto_id = produtos.id), 0) AS estoque, unidade FROM produtos WHERE ativo=1 AND ${f.sql} ORDER BY nome LIMIT 7`, ...f.args) : [],
      clientes: c.pode('clientes.ver') ? bd.todos(`SELECT id, nome, telefone, municipio FROM clientes WHERE ativo=1 AND ${f.sql} ORDER BY nome LIMIT 7`, ...f.args) : [],
      vendas: c.pode('vendas.ver_todas') && /^\d+$/.test(q.q!) ? bd.todos(`SELECT id, total, concluida_em FROM vendas WHERE id = ? AND status IN ('concluida','cancelada')`, Number(q.q)) : [],
    };
  });
}
