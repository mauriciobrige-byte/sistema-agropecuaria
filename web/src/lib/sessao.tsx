import { createContext, useContext } from 'react';
import type { Permissao } from '../../../shared/permissoes.ts';
import type { Config } from '../../../server/config.ts';

export type Eu = { id: number; nome: string; login: string; perfil: string; permissoes: Permissao[]; desconto_max: number; trocar_senha: boolean; config: Omit<Config, 'fiscal' | 'boletos'> & { boletos: Omit<Config['boletos'], 'token'>; fiscal: Omit<Config['fiscal'], 'token'> & { configurado: boolean } } };
export const SessaoCtx = createContext<{ eu: Eu; recarregar: () => void; sair: () => void } | null>(null);
export const useSessao = () => useContext(SessaoCtx)!;
export const usePode = () => {
  const { eu } = useSessao();
  return (p: Permissao) => eu.permissoes.includes(p);
};
