import type { Banco } from './banco.ts';

export const CONFIG_PADRAO = {
  empresa: {
    nome: '', razao: '', cnpj: '', ie: '', regime: '1' as '1' | '2' | '3' | '4', telefone: '', email: '',
    cep: '', logradouro: '', numero: '', bairro: '', municipio: '', uf: '',
  },
  vendas: {
    exigir_cliente_acima: 0, orcamento_dias: 7, pix_chave: '', mensagem_cupom: 'Obrigado pela preferência!',
    dias_atraso_bloqueio: 30, validade_notificacao_dias: 30, validade_agronomica_dias: 0, aceite_caixa: true,
  },
  balanca: { digitos_codigo: 5, conteudo: 'preco' as 'preco' | 'peso' },
  financeiro: { multa: 200, juros_mes: 100, carencia_dias: 3, taxa_debito: 150, taxa_credito: 350, imposto_venda: 0 },
  estoque: { alerta_validade_dias: 60, atualizar_preco_na_compra: false, conferencia_por_dia: 10, conferencia_a: 30, conferencia_b: 60, conferencia_c: 120, conferencia_valor: 5000, conferencia_pct: 500 },
  fiscal: {
    provedor: 'simulado' as 'simulado' | 'focus', ambiente: 'homologacao' as 'homologacao' | 'producao', token: '',
    emitir_nfce_auto: false, serie_nfce: '1', serie_nfe: '1', enviar_ibscbs: false, informacoes: '',
  },
  boletos: { provedor: 'simulado' as 'simulado' | 'asaas', ambiente: 'homologacao' as 'homologacao' | 'producao', token: '', avisar_cliente: false },
};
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
