import { type Banco as TipoBanco, Banco, type Linha } from '../server/banco.ts';
import { cifrar, montarUsuario, proximoCodigo, SQL_USUARIO } from '../server/autenticacao.ts';
import { CONFIG_PADRAO, gravarConfig } from '../server/config.ts';
import { agora, Contexto } from '../server/nucleo.ts';
import * as caixa from '../server/servicos/caixa.ts';
import { salvarProduto } from '../server/servicos/compras.ts';
import { entrar } from '../server/servicos/estoque.ts';

/** CPF válido inventado. */
export function cpf(n: number) {
  let c = String(n).padStart(9, '0');
  for (const k of [9, 10]) {
    let s = 0;
    for (let i = 0; i < k; i++) s += Number(c[i]) * (k + 1 - i);
    c += ((s * 10) % 11) % 10;
  }
  return c;
}
const cache = new Map<string, string>();
const cifra = (s: string) => cache.get(s) ?? (cache.set(s, cifrar(s)), cache.get(s)!);

export function usuario(bd: TipoBanco, nome: string, perfil: string, x: Linha = {}) {
  const id = bd.inserir('usuarios', { nome, codigo: proximoCodigo(bd), login: nome.toLowerCase(), senha: cifra('senha-forte'), pin: cifra('2580'), perfil_id: bd.valor('SELECT id FROM perfis WHERE nome=?', perfil), criado_em: agora(), ...x });
  return montarUsuario(bd.um(`${SQL_USUARIO} WHERE u.id = ?`, id)!);
}
/** Dois caixas abertos ao mesmo tempo só existem em banco de versão antiga. Serve para testar cada gaveta separada. */
export const segundoCaixa = (bd: TipoBanco, nome: string, valor = 0) => bd.inserir('caixas', { usuario_id: bd.valor('SELECT id FROM usuarios WHERE nome = ?', nome), aberto_em: agora(), abertura: valor });
export function loja() {
  const bd = new Banco(':memory:');
  gravarConfig(bd, 'empresa', { ...CONFIG_PADRAO.empresa, nome: 'Loja Teste', razao: 'Loja Teste Ltda', cnpj: '11222333000181', ie: '123', uf: 'MT', municipio: 'Cuiaba', logradouro: 'Rua A', numero: '1', bairro: 'Centro', cep: '78000000' });
  const dono = new Contexto(bd, usuario(bd, 'Dono', 'Administrador'));
  caixa.abrir(dono, 10_000);
  const prod = (x: Linha, estoque = 0, custo = 0, lote?: string, validade?: string) => {
    const id = salvarProduto(dono, { unidade: 'UN', preco: 1000, ncm: '23099010', perfil_fiscal_id: 1, ...x, nome: x.nome ?? 'Produto' });
    if (estoque) entrar(dono, id, 'implantacao', { quantidade: estoque, custo4: custo, lote, validade });
    return id;
  };
  let seq = 0;
  const cliente = (x: Linha = {}) => bd.inserir('clientes', { nome: 'Cliente', doc: cpf(200300400 + ++seq * 7919), busca: 'cliente', limite: 100_000, criado_em: agora(), ...x });
  const p = (id: number) => bd.um('SELECT * FROM produtos WHERE id=?', id)!;
  /** O saldo do produto tem que bater com os lotes e com a soma dos movimentos. */
  const conferir = () => {
    for (const x of bd.todos('SELECT * FROM produtos')) {
      const mov = bd.valor('SELECT COALESCE(SUM(quantidade),0) FROM movimentos WHERE produto_id=?', x.id);
      if (mov !== x.estoque) throw new Error(`${x.nome}: movimentos ${mov} x saldo ${x.estoque}`);
      if (x.controla_lote) {
        const l = bd.valor('SELECT COALESCE(SUM(quantidade),0) FROM lotes WHERE produto_id=?', x.id);
        if (l !== x.estoque) throw new Error(`${x.nome}: lotes ${l} x saldo ${x.estoque}`);
      }
    }
  };
  return { bd, dono, prod, cliente, p, conferir };
}
