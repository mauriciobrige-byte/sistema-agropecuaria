import { AsyncLocalStorage } from 'node:async_hooks';
import type { Permissao } from '../shared/permissoes.ts';
import { nomePermissao } from '../shared/permissoes.ts';
import { Banco, type Linha } from './banco.ts';

export class Erro extends Error {
  status: number;
  codigo: string;
  extra?: Linha;
  constructor(msg: string, status = 400, codigo = 'ERRO', extra?: Linha) {
    super(msg);
    this.status = status;
    this.codigo = codigo;
    this.extra = extra;
  }
}
export const naoAchou = (o: string) => new Erro(`${o} não encontrado(a).`, 404, 'NAO_ENCONTRADO');

export type Usuario = { id: number; nome: string; codigo: number; login: string; perfil: string; /** Administrador: tudo liberado, sem ajuste individual. */ admin: boolean; permissoes: Set<string>; desconto_max: number; trocar_senha: boolean };
/** Autor das ações automáticas. */
export const SISTEMA: Usuario = { id: null as unknown as number, nome: 'Sistema', codigo: 0, login: '', perfil: '', admin: false, permissoes: new Set(), desconto_max: 0, trocar_senha: false };

// Usa o fuso do computador da loja (MT, MS, AM e outros não seguem Brasília). Servidor em UTC cai em Brasília.
const DO_SISTEMA = Intl.DateTimeFormat().resolvedOptions().timeZone;
export const TZ = process.env.FUSO || (/^America\//.test(DO_SISTEMA ?? '') ? DO_SISTEMA : 'America/Sao_Paulo');
const fmt = new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, dateStyle: 'short', timeStyle: 'medium' });
/** Data e hora no fuso da loja: "2026-12-27 14:03:09". Guardar assim simplifica "vendas de hoje". */
export const agora = (minutos = 0) => fmt.format(new Date(Date.now() + minutos * 60_000)).replace(',', '');
export const hoje = () => agora().slice(0, 10);

/** Acompanha o pedido do começo ao fim, mesmo com esperas no meio (nota, boleto, Pix). */
export const emNome = new AsyncLocalStorage<Contexto>();
Banco.quem = () => { const c = emNome.getStore(); return { usuario: c?.usuario.id ?? null, autorizador: c?.autorizador?.id ?? null }; };
Banco.agora = () => agora();

/** Quem está fazendo a operação. Um gerente pode liberar uma ação pontual com o código e a senha dele. */
export class Contexto {
  bd: Banco;
  usuario: Usuario;
  autorizador: Usuario | null;
  /** De quem é a gaveta. Muda quando alguém vende com o próprio código no computador de outra pessoa. */
  dono_caixa: number;
  /** Quem está logado no computador. Só difere de `usuario` na venda com identificação. */
  logado: Usuario;
  constructor(bd: Banco, usuario: Usuario, autorizador: Usuario | null = null) {
    this.bd = bd;
    this.usuario = usuario;
    this.dono_caixa = usuario.id;
    this.logado = usuario;
    this.autorizador = autorizador;
  }
  pode(p: Permissao) {
    return this.usuario.permissoes.has(p);
  }
  podeOuAutorizado(p: Permissao) {
    return this.pode(p) || !!this.autorizador?.permissoes.has(p);
  }
  /** Lança um erro que a tela transforma em "peça a liberação de um gerente". */
  exigir(p: Permissao, motivo?: string) {
    if (!this.podeOuAutorizado(p)) {
      throw new Erro(motivo ?? `Você não tem permissão para: ${nomePermissao(p).toLowerCase()}.`, 403, 'AUTORIZACAO', { permissao: p });
    }
  }
  /** Só o Administrador (acesso master). Nenhuma outra permissão substitui. */
  exigirMaster(motivo: string) {
    if (this.usuario.admin || this.autorizador?.admin) return;
    const quem = this.autorizador ? `${this.autorizador.nome} não tem o acesso master. ` : '';
    throw new Erro(`${quem}${motivo}`, 403, 'AUTORIZACAO', { permissao: 'master' });
  }
  /** Acima de um valor, uma pessoa só não basta: outra, com a permissão, precisa liberar. O dono não precisa. */
  exigirOutraPessoa(p: Permissao, motivo: string) {
    if (this.usuario.admin) return;
    if (this.autorizador && this.autorizador.id !== this.usuario.id && this.autorizador.permissoes.has(p)) return;
    const quem = this.autorizador?.id === this.usuario.id ? 'Você não pode liberar a própria ação. ' : '';
    throw new Erro(`${quem}${motivo}`, 403, 'AUTORIZACAO', { permissao: p });
  }
  auditar(acao: string, entidade?: string, entidade_id?: number | null, detalhes?: Linha) {
    this.bd.inserir('auditoria', {
      quando: agora(), usuario_id: this.usuario.id, autorizador_id: this.autorizador?.id ?? null, acao, entidade, entidade_id,
      detalhes: detalhes ? JSON.stringify(detalhes) : null,
    });
  }
}
