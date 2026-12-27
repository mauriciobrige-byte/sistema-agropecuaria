import { z, type ZodError } from 'zod';
import { hoje } from '../nucleo.ts';

z.config(z.locales.ptBR());
const CAMPOS: Record<string, string> = {
  nome: 'Nome', login: 'Usuário', senha: 'Senha', pin: 'PIN', doc: 'CPF ou CNPJ', cnpj: 'CNPJ', ean: 'Código de barras', codigo: 'Código', ncm: 'NCM', cest: 'CEST', preco: 'Preço', custo4: 'Custo', estoque: 'Estoque', quantidade: 'Quantidade', valor: 'Valor', vencimento: 'Vencimento', validade: 'Validade', lote: 'Lote', motivo: 'Motivo', categoria_id: 'Categoria', perfil_id: 'Perfil', telefone: 'Telefone', email: 'E-mail', uf: 'UF', desconto: 'Desconto', emissao: 'Data de emissão', numero: 'Número', profissional: 'Profissional', registro: 'Registro', descricao: 'Descrição', justificativa: 'Justificativa', texto: 'Texto', inicio: 'Início', fim: 'Fim', obs: 'Observação', granel_fator: 'Rendimento da embalagem', limite: 'Limite', data: 'Data',
};
/** Transforma o erro de validação em uma frase que faça sentido no balcão. */
export function explicar(e: ZodError) {
  const i = e.issues[0]!;
  const campo = i.path.filter((p) => typeof p === 'string').at(-1) as string | undefined;
  const nome = campo ? CAMPOS[campo] ?? campo.replaceAll('_', ' ') : 'Dados';
  const falta = i.code === 'invalid_type' && /undefined|null|indefinido|nulo/i.test(i.message);
  return `${nome}: ${falta ? 'preencha este campo' : i.message}.`;
}

export const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'data inválida');
export const int = z.number().int('use um número válido').safe();
export const pos = int.min(0, 'não pode ser negativo');
export const texto = z.string().max(2000);
export const curto = z.string().trim().max(200);
export const opc = curto.nullish().transform((v) => v || null);
export const bool = z.union([z.boolean(), z.number()]).transform(Boolean);
export const periodo = (q: Record<string, string>) => ({
  de: data.parse(q.de || hoje()), ate: data.parse(q.ate || hoje()),
});
export const pagina = (q: Record<string, string>, tam = 100) => ({ limite: tam, pular: Math.max(0, (Number(q.pagina) || 1) - 1) * tam });
