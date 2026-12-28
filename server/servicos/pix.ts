import { randomUUID } from 'node:crypto';
import { reais } from '../../shared/numeros.ts';
import { pixCopiaECola } from '../../shared/pix.ts';
import type { Banco, Linha } from '../banco.ts';
import { lerConfig, lerNota } from '../config.ts';
import { agora, type Contexto, Erro, naoAchou } from '../nucleo.ts';
import { Asaas } from './boletos.ts';
import { SemConexao } from './fiscal.ts';

/*
 * Pix confirmado sozinho. O QR Code nasce no Asaas com o valor da venda e aceita um pagamento só.
 * O sistema pergunta ao Asaas até o dinheiro cair, e só então a venda pode usar esse Pix, uma única vez.
 * Comprovante mostrado pelo cliente não entra na conta.
 */
export type RetornoPix = { status: 'aguardando' | 'analise' | 'pago'; pagamento?: string; valor?: number };
export interface ProvedorPix {
  criar(d: { valor: number; ref: string; descricao: string; segundos: number }): Promise<{ externo: string; codigo: string }>;
  consultar(externo: string): Promise<RetornoPix>;
  cancelar(externo: string): Promise<void>;
}
const MINUTOS = 30;
const automatico = (bd: Banco) => lerConfig(bd).pix.modo !== 'manual';
const ficticia = (bd: Banco) => lerNota<boolean>(bd, 'loja_ficticia') === true;

class Ficticio implements ProvedorPix {
  bd: Banco;
  constructor(bd: Banco) { this.bd = bd; }
  async criar({ valor, ref }: { valor: number; ref: string }) {
    const cfg = lerConfig(this.bd);
    return { externo: `teste-${ref}`, codigo: pixCopiaECola({ chave: cfg.vendas.pix_chave || 'exemplo@loja.com.br', nome: cfg.empresa.nome || 'Loja', cidade: cfg.empresa.municipio, valor, txid: 'TESTE' }) };
  }
  async consultar(): Promise<RetornoPix> { return { status: 'aguardando' }; }
  async cancelar() {}
}

export class Pix {
  bd: Banco;
  criarProvedor: (nome: string, ambiente: string) => ProvedorPix;
  private consultas = new Map<number, Promise<void>>();
  private ultima = new Map<number, number>();
  /** Intervalo mínimo entre duas perguntas sobre o mesmo Pix. */
  intervalo = 2_000;
  constructor(bd: Banco, criar?: Pix['criarProvedor']) {
    this.bd = bd;
    this.criarProvedor = criar ?? ((nome, ambiente) => {
      if (nome === 'teste') return new Ficticio(bd);
      const a = new Asaas(ambiente, lerConfig(bd).boletos.token);
      return { criar: (d) => a.criar(d), consultar: (x) => a.consultarPix(x), cancelar: (x) => a.cancelarPix(x) };
    });
  }
  um(id: number): Linha {
    const p = this.bd.um('SELECT * FROM pix_cobrancas WHERE id = ?', id);
    if (!p) throw naoAchou('Pix');
    return p;
  }

  /** O mesmo carrinho com o mesmo valor reaproveita o QR Code: se o cliente já pagou, o pagamento é achado. */
  async cobrar(c: Contexto, d: { valor: number; chave: string }): Promise<Linha> {
    const cfg = lerConfig(this.bd);
    if (cfg.pix.modo === 'manual') throw new Erro('O Pix automático está desligado em Configurações › Vendas e Pix.', 422, 'PIX');
    if (cfg.pix.modo === 'teste' && !ficticia(this.bd)) throw new Erro('O Pix de teste só existe na loja fictícia.', 422, 'PIX');
    const vivos = this.bd.todos(`SELECT * FROM pix_cobrancas WHERE chave = ? AND status IN ('aguardando','analise','pago') ORDER BY id DESC`, d.chave);
    for (const v of vivos) {
      if (v.status === 'aguardando') await this.conferir(v.id);
      const a = this.um(v.id);
      if (a.valor === d.valor && (a.status !== 'aguardando' || a.criada_em > agora(-(MINUTOS - 5)))) return a;
      if (a.status === 'aguardando') await this.cancelar(a.id);
    }
    const ambiente = cfg.pix.modo === 'teste' ? 'teste' : cfg.boletos.ambiente;
    const r = await this.criarProvedor(cfg.pix.modo, ambiente).criar({ valor: d.valor, ref: `pix-${randomUUID()}`, descricao: `Compra em ${cfg.empresa.nome || 'loja'}`.slice(0, 60), segundos: MINUTOS * 60 });
    return this.um(this.bd.inserir('pix_cobrancas', { chave: d.chave, valor: d.valor, provedor: cfg.pix.modo, ambiente, status: 'aguardando', externo: r.externo, codigo: r.codigo, criada_em: agora(), usuario_id: c.usuario.id }));
  }

  /** Pergunta ao banco se o dinheiro caiu. Várias telas ao mesmo tempo viram uma pergunta só. */
  async conferir(id: number): Promise<Linha> {
    const p = this.um(id);
    if (!['aguardando', 'analise', 'cancelado', 'expirado'].includes(p.status) || p.provedor === 'teste') return p;
    if (Date.now() - (this.ultima.get(id) ?? 0) >= this.intervalo && !this.consultas.has(id)) {
      this.ultima.set(id, Date.now());
      this.consultas.set(id, (async () => {
        const r = await this.criarProvedor(p.provedor, p.ambiente).consultar(p.externo);
        if (r.status === 'pago') this.receber(id, r);
        else if (r.status === 'analise') this.bd.exec(`UPDATE pix_cobrancas SET status = 'analise' WHERE id = ? AND status <> 'pago' AND status <> 'usado'`, id);
      })().finally(() => this.consultas.delete(id)));
    }
    await this.consultas.get(id);
    return this.um(id);
  }
  private receber(id: number, r: RetornoPix) {
    const p = this.um(id);
    if (['pago', 'usado', 'resolvido'].includes(p.status)) return;
    if (this.bd.um('SELECT 1 FROM pix_cobrancas WHERE pagamento = ? AND id <> ?', r.pagamento, id)) return;
    this.bd.atualizar('pix_cobrancas', id, { status: 'pago', pagamento: r.pagamento, valor_pago: r.valor ?? p.valor, paga_em: agora() });
  }
  async cancelar(id: number) {
    const p = this.um(id);
    if (p.status !== 'aguardando') return;
    await this.criarProvedor(p.provedor, p.ambiente).cancelar(p.externo).catch((e) => { if (!(e instanceof SemConexao)) console.error('Pix:', e); });
    this.bd.exec(`UPDATE pix_cobrancas SET status = 'cancelado' WHERE id = ? AND status = 'aguardando'`, id);
  }
  /** Só na loja fictícia: finge que o cliente pagou. */
  simular(id: number) {
    const p = this.um(id);
    if (p.provedor !== 'teste' || !ficticia(this.bd)) throw new Erro('Só a loja fictícia simula pagamento.', 403);
    this.receber(id, { status: 'pago', pagamento: `teste-${id}`, valor: p.valor });
    return this.um(id);
  }
  /** Continua perguntando pelos que ficaram para trás: o cliente pode pagar depois que a janela fechou. */
  async rotina() {
    for (const p of this.bd.todos(`SELECT id FROM pix_cobrancas WHERE provedor = 'asaas' AND ((status IN ('aguardando','cancelado') AND criada_em >= ?) OR (status = 'analise' AND criada_em >= ?)) ORDER BY id LIMIT 30`, agora(-(MINUTOS + 10)), agora(-5 * 24 * 60))) {
      await this.conferir(p.id).catch((e) => { if (!(e instanceof SemConexao)) throw e; });
    }
    this.bd.exec(`UPDATE pix_cobrancas SET status = 'expirado' WHERE status = 'aguardando' AND criada_em < ?`, agora(-(MINUTOS + 10)));
  }
}

type PagPix = { forma: string; valor: number; pix_id?: number | null };
/** Antes de gravar: com o Pix automático ligado, só passa o que o banco confirmou ou o que alguém liberou. */
export function conferirPix(c: Contexto, pags: PagPix[]) {
  const vistos = new Set<number>();
  for (const p of pags.filter((x) => x.forma === 'pix')) {
    if (p.pix_id) {
      const x = c.bd.um('SELECT * FROM pix_cobrancas WHERE id = ?', p.pix_id);
      if (!x) throw naoAchou('Pix');
      if (x.status === 'usado' || x.status === 'resolvido' || vistos.has(x.id)) throw new Erro('Este Pix já foi usado em outra venda.', 409, 'PIX');
      if (x.status !== 'pago') throw new Erro('O banco ainda não confirmou este Pix.', 409, 'PIX');
      if (x.valor_pago !== p.valor) throw new Erro(`O Pix recebido foi de ${reais(x.valor_pago)}, e não de ${reais(p.valor)}.`, 409, 'PIX');
      vistos.add(x.id);
    } else if (automatico(c.bd)) c.exigir('caixa.pix_manual', `O banco ainda não confirmou o Pix de ${reais(p.valor)}. Concluir sem a confirmação precisa de liberação. Confira antes no aplicativo do banco, e não no comprovante do cliente.`);
  }
}
export function usarPix(c: Contexto, p: PagPix, onde: { venda_id?: number; recebimento_id?: number }) {
  if (p.pix_id) {
    if (!c.bd.exec(`UPDATE pix_cobrancas SET status = 'usado', venda_id = ?, recebimento_id = ? WHERE id = ? AND status = 'pago'`, onde.venda_id, onde.recebimento_id, p.pix_id).alteradas) throw new Erro('Este Pix já foi usado em outra venda.', 409, 'PIX');
  } else if (automatico(c.bd)) {
    c.bd.inserir('trilha', { quando: agora(), area: 'caixa', acao: 'pix.manual', ref_tipo: onde.venda_id ? 'venda' : 'recebimento', ref_id: onde.venda_id ?? onde.recebimento_id, valor: p.valor, forma: 'pix', usuario_id: c.usuario.id, autorizador_id: c.autorizador?.id });
  }
}
/** Dinheiro que caiu e não virou venda: a pessoa desistiu, ou a tela fechou antes. */
export const pixSoltos = (bd: Banco) => bd.todos(`SELECT x.id, x.valor_pago AS valor, x.paga_em, x.criada_em, u.nome AS usuario FROM pix_cobrancas x LEFT JOIN usuarios u ON u.id = x.usuario_id WHERE x.status = 'pago' AND x.paga_em < ? ORDER BY x.id`, agora(-10));
export function resolverPix(c: Contexto, id: number, obs: string) {
  if (!c.bd.exec(`UPDATE pix_cobrancas SET status = 'resolvido', obs = ? WHERE id = ? AND status = 'pago'`, obs, id).alteradas) throw new Erro('Este Pix não está mais pendente.');
  c.auditar('pix.resolvido', 'pix', id, { obs });
}
