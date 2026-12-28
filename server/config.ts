import type { Banco } from './banco.ts';

export const CONFIG_PADRAO = {
  empresa: {
    nome: '', razao: '', cnpj: '', ie: '', regime: '1' as '1' | '2' | '3' | '4', telefone: '', email: '',
    cep: '', logradouro: '', numero: '', bairro: '', municipio: '', uf: '',
  },
  vendas: {
    exigir_cliente_acima: 0, orcamento_dias: 7, pix_chave: '', mensagem_cupom: 'Obrigado pela preferência!',
    dias_atraso_bloqueio: 30, /** O sistema muda o limite dos clientes sozinho? */ credito_sozinho: 'nao' as 'nao' | 'retirar' | 'tudo', validade_notificacao_dias: 30, validade_agronomica_dias: 0, aceite_caixa: true, /** Trava geral, em centésimos de %. 100%: sem trava. */ desconto_maximo: 10_000,
  },
  balanca: { digitos_codigo: 5, conteudo: 'preco' as 'preco' | 'peso' },
  financeiro: { multa: 200, juros_mes: 100, carencia_dias: 3, taxa_debito: 150, taxa_credito: 350, imposto_venda: 0 },
  estoque: { alerta_validade_dias: 60, atualizar_preco_na_compra: false, conferencia_por_dia: 10, conferencia_a: 30, conferencia_b: 60, conferencia_c: 120, conferencia_valor: 5000, conferencia_pct: 500, /** Avisos de preço. Zero desliga. */ margem_minima: 1000, dias_parado: 60 },
  fiscal: {
    provedor: 'simulado' as 'simulado' | 'focus', ambiente: 'homologacao' as 'homologacao' | 'producao', token: '',
    emitir_nfce_auto: true, serie_nfce: '1', serie_nfe: '1', informacoes: '',
    /** Reforma tributária. Simples: 'das' (padrão) ou 'regular', para quem optou por pagar IBS e CBS por fora. */
    simples_ibscbs: 'das' as 'das' | 'regular', enviar_ibscbs: false,
    /** Alíquota efetiva do DAS e a parte dela que é CBS e IBS (Resolução CGSN 196/2026, primeiras faixas do Anexo I). */
    simples_efetiva: 0, simples_parte_cbs: 1533, simples_parte_ibs: 17,
    /** Zero: a alíquota da CBS que o sistema já conhece para o ano. */
    cbs_aliquota: 0,
  },
  boletos: { provedor: 'simulado' as 'simulado' | 'asaas', ambiente: 'homologacao' as 'homologacao' | 'producao', token: '', avisar_cliente: false },
  /** manual: o caixa confere no aplicativo do banco. asaas: o sistema espera o dinheiro cair. teste: só na loja fictícia. */
  pix: { modo: 'manual' as 'manual' | 'asaas' | 'teste' },
  /** Lê a foto da nota de entrada e avalia o motivo das diferenças de estoque. teste: só na loja fictícia. */
  ia: { provedor: 'nenhum' as 'nenhum' | 'claude' | 'teste', token: '' },
  /** Pasta fora do banco de dados, como a do Google Drive, que recebe uma cópia do sistema. */
  copia: { pasta: '' },
  /** Endereço do sistema para quem está fora da loja, pela rede privada. */
  acesso: { externo: '' },
  /** Valores a partir dos quais uma pessoa só não basta. Zero desliga. */
  seguranca: { ajuste_limite: 20_000, sangria_limite: 50_000, quebra_alerta: 1_000 },
};
/** Anotações do próprio sistema, fora das telas de configuração. */
export const lerNota = <T>(bd: Banco, chave: string): T | null => { const v = bd.valor<string | undefined>('SELECT valor FROM config WHERE chave = ?', chave); return v ? JSON.parse(v) : null; };
export const gravarNota = (bd: Banco, chave: string, valor: unknown) => { bd.exec('INSERT INTO config (chave, valor) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor', chave, JSON.stringify(valor)); };

export type Config = typeof CONFIG_PADRAO;
export type SecaoConfig = keyof Config;

export function lerConfig(bd: Banco): Config {
  const r = structuredClone(CONFIG_PADRAO) as any;
  for (const l of bd.todos<{ chave: string; valor: string }>('SELECT chave, valor FROM config')) {
    if (l.chave in r) r[l.chave] = { ...r[l.chave], ...JSON.parse(l.valor) };
  }
  return r;
}
export function gravarConfig(bd: Banco, secao: SecaoConfig, valor: object) {
  bd.exec('INSERT INTO config (chave, valor) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor', secao, JSON.stringify(valor));
}
