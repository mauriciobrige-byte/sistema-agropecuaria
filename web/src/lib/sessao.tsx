import { createContext, useContext } from 'react';
import type { Permissao } from '../../../shared/permissoes.ts';
import type { Config } from '../../../server/config.ts';

export type Eu = { id: number; nome: string; codigo: number; perfil: string; permissoes: Permissao[]; desconto_max: number; trocar_senha: boolean; config: { loja_ficticia: boolean; margem_minima: number; le_foto: 'nenhum' | 'claude' | 'teste'; empresa: Config['empresa']; vendas: Pick<Config['vendas'], 'pix_chave' | 'mensagem_cupom' | 'aceite_caixa' | 'desconto_maximo'>; boletos: Pick<Config['boletos'], 'provedor' | 'ambiente'>; fiscal: Pick<Config['fiscal'], 'provedor' | 'ambiente' | 'emitir_nfce_auto' | 'serie_nfce' | 'serie_nfe'> & { configurado: boolean }; pix_automatico: boolean } };
export const SessaoCtx = createContext<{ eu: Eu; recarregar: () => void; sair: () => void } | null>(null);
export const useSessao = () => useContext(SessaoCtx)!;
export const usePode = () => {
  const { eu } = useSessao();
  return (p: Permissao) => eu.permissoes.includes(p);
};
