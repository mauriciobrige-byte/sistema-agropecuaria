import { randomInt, randomUUID } from 'node:crypto';
import { docValido, limpaDoc, soDigitos } from '../../shared/documentos.ts';
import { dataBr, diasEntre, reais, somaDias } from '../../shared/numeros.ts';
import { encargos } from '../../shared/regras.ts';
import { linhaDoBoleto, montarBarras } from '../../shared/boleto.ts';
import type { Banco, Linha } from '../banco.ts';
import { gravarNota, lerConfig, lerNota } from '../config.ts';
import { agora, Contexto, Erro, hoje, naoAchou, SISTEMA } from '../nucleo.ts';
import { baixar } from './fiado.ts';
import { SemConexao } from './fiscal.ts';

/*
 * Boletos para clientes. O sistema guarda o boleto e um PROVEDOR registra no banco:
 *  - simulado: para treinar. Gera um boleto que nenhum banco aceita.
 *  - asaas:    API v3 do Asaas. Registra, informa a linha digitável e o PDF, e avisa quando foi pago.
 * Sem internet, o boleto espera na fila. O pagamento é conferido sozinho e dá baixa na conta do cliente.
 */
export type RetornoBoleto = { status: 'registrado' | 'pago' | 'cancelado' | 'recusado'; externo?: string; nosso_numero?: string; linha?: string; url_pdf?: string; mensagem?: string; pago_em?: string; valor_pago?: number };
export interface ProvedorBoleto {
  registrar(b: Linha, cliente: Linha, descricao: string): Promise<RetornoBoleto>;
  consultar(b: Linha): Promise<RetornoBoleto | null>;
  cancelar(b: Linha): Promise<void>;
  /** Só pergunta: não cria nem muda nada na conta. */
  testar?(): Promise<{ conta: string | null }>;
  /** Tudo o que foi pago desde a data, em poucas perguntas. Assim a loja pode ter centenas de boletos sem estourar o limite de uso do Asaas. */
  listarPagos?(desde: string): Promise<RetornoBoleto[]>;
}
/** Chave errada, apagada ou de outro ambiente: nenhuma baixa automática acontece até alguém corrigir. */
export class AcessoNegado extends Erro {}
export type EstadoAsaas = { ok: string | null; erro: string | null; desde: string | null };
export const estadoAsaas = (bd: Banco): EstadoAsaas => ({ ok: null, erro: null, desde: null, ...lerNota<Partial<EstadoAsaas>>(bd, 'asaas_estado') });
/** A chave do Asaas diz no começo de qual ambiente é. As antigas não dizem: aí só o teste responde. */
export const ambienteDaChave = (t: string) => (t.startsWith('$aact_prod_') ? 'producao' : t.startsWith('$aact_hmlg_') ? 'homologacao' : null);
const NOME_AMB = { producao: 'Produção', homologacao: 'Teste' } as const;
export function conferirAmbiente(b: { ambiente: string; token: string }) {
  const da = ambienteDaChave(b.token);
  if (da && da !== b.ambiente) throw new Erro(`Esta chave é de ${NOME_AMB[da]}, mas o ambiente escolhido é ${NOME_AMB[b.ambiente as 'producao']}. Mude o ambiente para ${NOME_AMB[da]} ou use a outra chave.`);
}
const DIAS_CONFIRMAR = 5;
/** Baixas à mão que o Asaas ainda não confirmou, passado o prazo do banco. */
export const semConfirmar = (bd: Banco) => bd.valor(`SELECT COUNT(*) FROM boletos WHERE manual_em < ? AND confirmado_em IS NULL AND status = 'pago'`, somaDias(hoje(), -DIAS_CONFIRMAR));
/** A baixa automática está parada há mais de uma hora. */
export const asaasParado = (bd: Banco) => { const e = estadoAsaas(bd); return lerConfig(bd).boletos.provedor === 'asaas' && !!e.erro && !!e.desde && e.desde < agora(-60); };

class Simulado implements ProvedorBoleto {
  async registrar(b: Linha): Promise<RetornoBoleto> {
    // Banco 000 não existe: o boleto tem a forma certa, mas ninguém consegue pagar.
    const livre = Array.from({ length: 25 }, () => randomInt(10)).join('');
    return { status: 'registrado', externo: `sim-${b.id}`, nosso_numero: String(b.id).padStart(8, '0'), linha: linhaDoBoleto(montarBarras('000', b.vencimento, b.valor, livre)), mensagem: 'Boleto de teste: não pode ser pago.' };
  }
  async consultar() { return null; }
  async cancelar() {}
}

export class Asaas implements ProvedorBoleto {
  base: string;
  token: string;
  avisar: boolean;
  buscar: typeof fetch;
  constructor(ambiente: string, token: string, avisar = false, buscar: typeof fetch = fetch) {
    if (!token) throw new Erro('Informe a chave de API do Asaas em Configurações › Boletos.', 422, 'BOLETO');
    this.base = ambiente === 'producao' ? 'https://api.asaas.com/v3' : 'https://api-sandbox.asaas.com/v3';
    this.token = token;
    this.avisar = avisar;
    this.buscar = buscar;
  }
  private async chamar(metodo: string, caminho: string, corpo?: Linha): Promise<{ http: number; j: any }> {
    let r: Response;
    try {
      r = await this.buscar(this.base + caminho, {
        method: metodo, signal: AbortSignal.timeout(30_000), body: corpo && JSON.stringify(corpo),
        headers: { access_token: this.token, 'content-type': 'application/json', 'user-agent': 'sistema-loja' },
      });
    } catch {
      throw new SemConexao('Sem conexão com o Asaas.');
    }
    if (r.status >= 500 || r.status === 429) throw new SemConexao(`O Asaas está indisponível (${r.status}).`);
    if (r.status === 401 || r.status === 403) throw new AcessoNegado('O Asaas recusou o acesso. Confira a chave de API e se ela é do ambiente escolhido (teste ou produção).', 422, 'BOLETO');
    return { http: r.status, j: await r.json().catch(() => ({})) };
  }
  private erro = (j: any, http: number) => (Array.isArray(j?.errors) && j.errors.length ? j.errors.map((e: any) => e.description ?? e.code).join(' ') : `O Asaas respondeu com erro ${http}.`);

  private traduzir(p: any): RetornoBoleto {
    // O boleto traz um QR Code Pix. Pago por ele, CONFIRMED ainda pode estar em análise: espera o RECEIVED.
    const pago = ['RECEIVED', 'RECEIVED_IN_CASH', 'DUNNING_RECEIVED'].includes(p.status) || (p.status === 'CONFIRMED' && p.billingType !== 'PIX');
    const morto = p.deleted === true || ['REFUNDED', 'DELETED'].includes(p.status);
    return {
      status: morto ? 'cancelado' : pago ? 'pago' : 'registrado', externo: String(p.id), nosso_numero: p.nossoNumero ? String(p.nossoNumero) : undefined, url_pdf: p.bankSlipUrl ?? p.invoiceUrl ?? undefined,
      ...(pago && !morto ? { pago_em: String(p.clientPaymentDate ?? p.paymentDate ?? p.confirmedDate ?? hoje()).slice(0, 10), valor_pago: Math.round(Number(p.value) * 100) } : {}),
    };
  }
  private async comLinha(r: RetornoBoleto): Promise<RetornoBoleto> {
    if (r.status !== 'registrado') return r;
    const { http, j } = await this.chamar('GET', `/payments/${encodeURIComponent(r.externo!)}/identificationField`).catch((e) => { if (e instanceof SemConexao) return { http: 0, j: {} as any }; throw e; });
    return http === 200 && j.identificationField ? { ...r, linha: soDigitos(j.identificationField), nosso_numero: j.nossoNumero ? String(j.nossoNumero) : r.nosso_numero } : r;
  }
  private async cliente(c: Linha): Promise<{ id?: string; mensagem?: string }> {
    const doc = limpaDoc(c.doc);
    const a = await this.chamar('GET', `/customers?cpfCnpj=${encodeURIComponent(doc)}`);
    const ja = a.j?.data?.find((x: any) => !x.deleted);
    if (ja) return { id: String(ja.id) };
    const fone = soDigitos(c.telefone);
    const n = await this.chamar('POST', '/customers', JSON.parse(JSON.stringify({
      name: c.nome, cpfCnpj: doc, email: c.email || undefined, mobilePhone: fone.length === 11 ? fone : undefined, phone: fone.length === 10 ? fone : undefined,
      postalCode: soDigitos(c.cep) || undefined, address: c.logradouro || undefined, addressNumber: c.numero || undefined, province: c.bairro || undefined,
      externalReference: `cliente-${c.id}`, notificationDisabled: !this.avisar,
    })));
    return n.http < 300 && n.j?.id ? { id: String(n.j.id) } : { mensagem: this.erro(n.j, n.http) };
  }
  async registrar(b: Linha, c: Linha, descricao: string) {
    // Em nova tentativa, a anterior pode ter chegado lá: procura antes, para não cobrar duas vezes.
    if (b.tentativas > 0) {
      const { j } = await this.chamar('GET', `/payments?externalReference=${encodeURIComponent(b.ref)}`);
      const ja = j?.data?.find((x: any) => !x.deleted);
      if (ja) return this.comLinha(this.traduzir(ja));
    }
    const cli = await this.cliente(c);
    if (!cli.id) return { status: 'recusado' as const, mensagem: cli.mensagem };
    const { http, j } = await this.chamar('POST', '/payments', {
      customer: cli.id, billingType: 'BOLETO', value: b.valor / 100, dueDate: b.vencimento, description: descricao.slice(0, 500), externalReference: b.ref,
      ...(b.multa ? { fine: { value: b.multa / 100, type: 'PERCENTAGE' } } : {}), ...(b.juros_mes ? { interest: { value: b.juros_mes / 100 } } : {}),
    });
    if (http >= 300 || !j?.id) return { status: 'recusado' as const, mensagem: this.erro(j, http) };
    return this.comLinha(this.traduzir(j));
  }
  async consultar(b: Linha) {
    if (!b.externo) {
      const { j } = await this.chamar('GET', `/payments?externalReference=${encodeURIComponent(b.ref)}`);
      const ja = j?.data?.find((x: any) => !x.deleted);
      return ja ? this.traduzir(ja) : null;
    }
    const { http, j } = await this.chamar('GET', `/payments/${encodeURIComponent(b.externo)}`);
    if (http === 404) return { status: 'cancelado' as const, mensagem: 'Este boleto não existe mais no Asaas.' };
    if (http >= 300) throw new SemConexao(this.erro(j, http));
    const r = this.traduzir(j);
    return b.linha ? r : this.comLinha(r);
  }
  async testar() {
    // A mesma pergunta que a baixa automática faz: se esta passa, a baixa também passa.
    const { http, j } = await this.chamar('GET', '/payments?limit=1');
    if (http >= 300) throw new Erro(this.erro(j, http), 422, 'BOLETO');
    // O nome é só para a pessoa ver que é a conta certa. Chave sem essa permissão continua valendo.
    const c = await this.chamar('GET', '/myAccount/commercialInfo').catch(() => null);
    const nome = c && c.http < 300 ? c.j?.companyName || c.j?.name : null;
    return { conta: nome ? String(nome) : null };
  }
  async listarPagos(desde: string) {
    const r: RetornoBoleto[] = [];
    // Confirmado é o que o banco já avisou e ainda vai cair na conta: são poucos e não têm data de recebimento.
    for (const filtro of ['status=CONFIRMED', `status=RECEIVED&paymentDate%5Bge%5D=${desde}`, `status=RECEIVED_IN_CASH&paymentDate%5Bge%5D=${desde}`])
      for (let pagina = 0; pagina < 20; pagina++) {
        const { http, j } = await this.chamar('GET', `/payments?${filtro}&limit=100&offset=${pagina * 100}`);
        if (http >= 300) throw new SemConexao(this.erro(j, http));
        const l: any[] = j?.data ?? [];
        r.push(...l.map((p) => this.traduzir(p)).filter((x) => x.status === 'pago'));
        if (l.length < 100) break;
      }
    return r;
  }
  /* Pix com valor fixo, para um pagamento só. A chave Pix é a que a loja cadastrou no Asaas. */
  private async chavePix(): Promise<string> {
    const { http, j } = await this.chamar('GET', '/pix/addressKeys?status=ACTIVE');
    const k = http < 300 && j?.data?.find((x: any) => x.status === 'ACTIVE' && x.key);
    if (!k) throw new Erro('Cadastre uma chave Pix na sua conta do Asaas e tente de novo.', 422, 'PIX');
    return String(k.key);
  }
  async criar(d: { valor: number; ref: string; descricao: string; segundos: number }) {
    const { http, j } = await this.chamar('POST', '/pix/qrCodes/static', { addressKey: await this.chavePix(), description: d.descricao, value: d.valor / 100, format: 'ALL', expirationSeconds: d.segundos, allowsMultiplePayments: false, externalReference: d.ref });
    if (http >= 300 || !j?.id || !j?.payload) throw new Erro(`O Asaas não gerou o Pix: ${this.erro(j, http)}`, 422, 'PIX');
    return { externo: String(j.id), codigo: String(j.payload) };
  }
  /** Só RECEIVED quer dizer dinheiro disponível na conta. CONFIRMED e análise de risco ainda podem voltar para quem pagou. */
  async consultarPix(externo: string) {
    const { http, j } = await this.chamar('GET', `/payments?pixQrCodeId=${encodeURIComponent(externo)}`);
    if (http >= 300) throw new SemConexao(this.erro(j, http));
    const l: any[] = (j?.data ?? []).filter((p: any) => !p.deleted && (p.pixQrCodeId === undefined || p.pixQrCodeId === null || String(p.pixQrCodeId) === externo));
    const p = l.find((x) => x.status === 'RECEIVED');
    if (p) return { status: 'pago' as const, pagamento: String(p.id), valor: Math.round(Number(p.value) * 100) };
    return { status: l.some((x) => ['CONFIRMED', 'AWAITING_RISK_ANALYSIS'].includes(x.status)) ? 'analise' as const : 'aguardando' as const };
  }
  async cancelarPix(externo: string) {
    const { http, j } = await this.chamar('DELETE', `/pix/qrCodes/static/${encodeURIComponent(externo)}`);
    if (http >= 300 && http !== 404) throw new Erro(this.erro(j, http), 422, 'PIX');
  }
  async cancelar(b: Linha) {
    const { http, j } = await this.chamar('DELETE', `/payments/${encodeURIComponent(b.externo)}`);
    if (http >= 300 && http !== 404) throw new Erro(`O Asaas não cancelou o boleto: ${this.erro(j, http)}`, 422, 'BOLETO');
  }
}

const VIVOS = `('pendente','registrado','recusado','cancelando')`;

/** Prepara o boleto de uma conta. O registro no banco acontece em seguida, ou sozinho quando a internet voltar. */
function novoBoleto(bd: Banco, id: number, usuario_id: number | null, vencimento?: string): number {
  const cfg = lerConfig(bd);
  const t = bd.um('SELECT t.*, c.nome, c.doc FROM titulos t LEFT JOIN clientes c ON c.id = t.cliente_id WHERE t.id = ?', id);
  if (!t || t.tipo !== 'receber') throw naoAchou('Conta a receber');
  if (!t.cliente_id) throw new Erro(`"${t.descricao}" não tem cliente. O boleto precisa de um pagador.`);
  if (t.status !== 'aberto') throw new Erro(`"${t.descricao}" de ${t.nome} não está em aberto.`);
  if (!t.doc || !docValido(t.doc)) throw new Erro(`Cadastre o CPF ou CNPJ de ${t.nome} para emitir o boleto.`, 422, 'BOLETO', { cliente_id: t.cliente_id });
  if (bd.um(`SELECT 1 FROM boletos WHERE titulo_id = ? AND status IN ${VIVOS}`, id)) throw new Erro(`"${t.descricao}" de ${t.nome} já tem boleto.`);
  const principal = t.valor - t.pago;
  const atraso = Math.max(0, diasEntre(t.vencimento, hoje()));
  if (atraso && !vencimento) throw new Erro(`A conta de ${t.nome} já venceu. Informe o novo vencimento do boleto.`, 422, 'VENCIDA');
  return bd.inserir('boletos', {
    titulo_id: id, cliente_id: t.cliente_id, ref: `bol-${id}-${randomUUID().slice(0, 13)}`, provedor: cfg.boletos.provedor, ambiente: cfg.boletos.provedor === 'simulado' ? 'simulacao' : cfg.boletos.ambiente,
    principal, valor: principal + encargos(principal, atraso, cfg.financeiro), vencimento: atraso ? vencimento! : t.vencimento, multa: cfg.financeiro.multa, juros_mes: cfg.financeiro.juros_mes, criado_em: agora(), usuario_id,
  });
}
/** Boleto ou carteira, toda venda a prazo nasce com o boleto de cada parcela, na mesma gravação da venda. */
export const boletosDaVenda = (c: Contexto, venda_id: number) =>
  c.bd.todos(`SELECT id FROM titulos WHERE venda_id = ? AND status = 'aberto' AND forma IS NOT NULL ORDER BY vencimento, id`, venda_id).map((t) => novoBoleto(c.bd, t.id, c.usuario.id));

export class Boletos {
  bd: Banco;
  criarProvedor: (nome: string, ambiente: string) => ProvedorBoleto;
  private ocupados = new Set<number>();
  private listado = 0;
  private descanso = 0;
  private falha: 'rede' | 'acesso' | null = null;
  constructor(bd: Banco, criar?: Boletos['criarProvedor']) {
    this.bd = bd;
    this.criarProvedor = criar ?? ((nome, ambiente) => {
      if (nome !== 'asaas') return new Simulado();
      const cfg = lerConfig(bd).boletos;
      return new Asaas(ambiente, cfg.token, cfg.avisar_cliente);
    });
  }
  private um(id: number): Linha {
    const b = this.bd.um('SELECT * FROM boletos WHERE id = ?', id);
    if (!b) throw naoAchou('Boleto');
    return b;
  }

  /** Cria um boleto por conta. `vencimento` só vale para as já vencidas, que entram com multa e juros até hoje. */
  criar(c: Contexto, titulos: number[], vencimento?: string): number[] {
    c.exigir('clientes.receber');
    if (vencimento && vencimento < hoje()) throw new Erro('O vencimento do boleto não pode estar no passado.');
    return this.bd.transacao(() => titulos.map((id) => novoBoleto(this.bd, id, c.usuario.id, vencimento)));
  }

  private aplicar(id: number, r: RetornoBoleto) {
    const b = this.um(id);
    if (r.status === 'pago') return this.pagar(b, r.valor_pago ?? b.valor, r.pago_em ?? hoje(), r);
    const { status, externo, nosso_numero, linha, url_pdf } = r;
    // Sumiu do Asaas sem ninguém cancelar por aqui: foi apagado no site deles. A conta segue aberta, e o boleto não nasce de novo sozinho.
    const fora = status === 'cancelado' && b.status === 'registrado';
    const mensagem = fora ? 'Apagado no site do Asaas, sem pagamento. A conta continua em aberto.' : r.mensagem;
    this.bd.atualizar('boletos', id, { status, externo, nosso_numero, linha, url_pdf, mensagem: mensagem ?? null, ...(status === 'registrado' && !b.registrado_em ? { registrado_em: agora() } : {}), ...(status === 'cancelado' ? { cancelado_em: agora() } : {}), ...(fora ? { apagado_fora: 1 } : {}) });
  }

  /** O dinheiro caiu: baixa a conta. Se ela já tinha sido paga na loja, o valor vira crédito do cliente. */
  private pagar(b: Linha, valor: number, data: string, r: Partial<RetornoBoleto> = {}, c = new Contexto(this.bd, SISTEMA)) {
    this.bd.transacao(() => {
      if (this.um(b.id).status === 'pago') return;
      const t = this.bd.um('SELECT * FROM titulos WHERE id = ?', b.titulo_id)!;
      const encargo = Math.max(0, valor - b.principal);
      const principal = t.status === 'aberto' ? Math.min(t.valor - t.pago, valor - encargo) : 0;
      const juros = principal ? encargo : 0;
      const excedente = valor - principal - juros;
      if (principal) baixar(c, t.id, { principal, juros, forma: 'boleto', data: data > hoje() ? hoje() : data });
      if (excedente) this.bd.exec('UPDATE clientes SET credito = credito + ? WHERE id = ?', excedente, b.cliente_id);
      this.bd.atualizar('boletos', b.id, { status: 'pago', pago_em: data, valor_pago: valor, excedente, externo: r.externo, url_pdf: r.url_pdf, mensagem: excedente ? `A conta já tinha sido paga: ${reais(excedente)} viraram crédito do cliente.` : null });
      c.auditar('boleto.pago', 'boleto', b.id, { valor, titulo: t.id, credito: excedente || null });
    });
  }

  /**
   * O cliente pagou no banco e trouxe o comprovante, mas o Asaas ainda não avisou. Pergunta ao Asaas antes; se ele ainda não sabe,
   * baixa a conta e fica esperando a confirmação. Quando ela chega, só confere: não conta o dinheiro de novo.
   */
  async baixarManual(c: Contexto, id: number, d: { valor: number; data: string }) {
    c.exigir('financeiro.editar', 'Dar baixa em boleto à mão precisa de autorização.');
    if (this.um(id).provedor === 'simulado') throw new Erro('Este é um boleto de teste: nenhum banco recebe. Use “Simular pagamento”.');
    const b = await this.processar(id);
    if (b.status === 'pago') return b;
    this.bd.transacao(() => {
      const x = this.um(id), t = this.bd.um('SELECT * FROM titulos WHERE id = ?', x.titulo_id)!;
      if (x.status !== 'registrado') throw new Erro('Só dá para baixar um boleto registrado e em aberto.');
      if (t.status !== 'aberto' || t.valor - t.pago !== x.principal) throw new Erro('A conta deste boleto mudou. Confira na ficha do cliente.');
      if (d.valor < x.principal) throw new Erro(`O valor pago não pode ser menor que o da conta, ${reais(x.principal)}. Boleto não aceita pagamento parcial.`);
      if (d.data > hoje() || d.data < x.criado_em.slice(0, 10)) throw new Erro(`A data do pagamento precisa ficar entre ${dataBr(x.criado_em.slice(0, 10))} e hoje.`);
      this.pagar(x, d.valor, d.data, {}, c);
      this.bd.atualizar('boletos', id, { manual_em: agora(), manual_por: c.usuario.id, mensagem: 'Baixa feita à mão. Esperando o Asaas confirmar.' });
      c.auditar('boleto.manual', 'boleto', id, { valor: d.valor, data: d.data });
    });
    return this.um(id);
  }
  /** Baixou o boleto errado ou o comprovante não era de verdade. Depois da confirmação do Asaas não dá mais. */
  desfazerManual(c: Contexto, id: number) {
    c.exigir('financeiro.editar');
    this.bd.transacao(() => {
      const b = this.um(id);
      if (b.status !== 'pago' || !b.manual_em || b.confirmado_em) throw new Erro('Só dá para desfazer uma baixa feita à mão que o Asaas ainda não confirmou.');
      const x = this.baixaDe(b);
      if (!x) throw new Erro('Não achei a baixa deste boleto.');
      this.bd.atualizar('baixas', x.id, { estornada: 1, estornada_em: agora() });
      this.bd.exec(`UPDATE titulos SET pago = pago - ?, status = 'aberto' WHERE id = ?`, x.principal + x.desconto, b.titulo_id);
      this.bd.atualizar('boletos', id, { status: 'registrado', pago_em: null, valor_pago: null, manual_em: null, manual_por: null, mensagem: null });
      c.auditar('boleto.manual_desfeita', 'boleto', id, { valor: b.valor_pago });
    });
    return this.um(id);
  }
  private baixaDe = (b: Linha) => this.bd.um(`SELECT * FROM baixas WHERE titulo_id = ? AND forma = 'boleto' AND estornada = 0 ORDER BY id DESC LIMIT 1`, b.titulo_id);
  /** O Asaas confirmou o que já tinha sido baixado à mão: acerta juros e data pelo que caiu de verdade. */
  private confirmar(b: Linha, r: RetornoBoleto) {
    this.bd.transacao(() => {
      const c = new Contexto(this.bd, SISTEMA), x = this.baixaDe(b);
      const valor = r.valor_pago ?? b.valor_pago, dif = valor - b.valor_pago, data = r.pago_em && r.pago_em <= hoje() ? r.pago_em : b.pago_em;
      if (x) this.bd.atualizar('baixas', x.id, { data, juros: Math.max(0, x.juros + dif) });
      const falta = x ? Math.max(0, x.principal - valor) : 0;
      this.bd.atualizar('boletos', b.id, { confirmado_em: agora(), valor_pago: valor, pago_em: data, url_pdf: r.url_pdf, mensagem: falta ? `O Asaas recebeu ${reais(valor)}, e a baixa à mão foi de ${reais(b.valor_pago)}. Confira com o cliente.` : null });
      c.auditar('boleto.confirmado', 'boleto', b.id, { valor, diferenca: dif || null });
    });
  }
  private anotar(prov: string, erro: string | null) {
    if (prov !== 'asaas') return;
    const e = estadoAsaas(this.bd);
    if (erro ? e.erro === erro : !e.erro && e.ok && e.ok > agora(-3)) return;
    gravarNota(this.bd, 'asaas_estado', erro ? { ok: e.ok, erro, desde: e.erro ? e.desde : agora() } : { ok: agora(), erro: null, desde: null });
  }

  /** Registra, cancela ou confere um boleto, conforme a situação dele. Falha de conexão não perde nada. */
  async processar(id: number): Promise<Linha> {
    const b = this.um(id);
    if (b.status === 'pago' && b.manual_em && !b.confirmado_em && !this.ocupados.has(id)) return this.conferirManual(b);
    if (this.ocupados.has(id) || ['pago', 'cancelado'].includes(b.status)) return b;
    this.ocupados.add(id);
    try {
      const prov = this.criarProvedor(b.provedor, b.ambiente);
      if (b.status === 'cancelando') {
        // Antes de apagar, confere se o cliente não pagou nesse meio-tempo.
        const r = b.tentativas ? await prov.consultar(b) : null;
        if (r?.status === 'pago') this.aplicar(id, r);
        else {
          const externo = r?.externo ?? b.externo;
          if (externo && r?.status !== 'cancelado') await prov.cancelar({ ...b, externo });
          this.bd.atualizar('boletos', id, { status: 'cancelado', cancelado_em: agora() });
        }
      } else if (b.status === 'registrado') {
        const r = await prov.consultar(b);
        this.bd.atualizar('boletos', id, { consultado_em: agora() });
        if (r) this.aplicar(id, r);
      } else {
        const t = this.bd.um('SELECT * FROM titulos WHERE id = ?', b.titulo_id)!;
        const cli = this.bd.um('SELECT * FROM clientes WHERE id = ?', b.cliente_id)!;
        this.bd.exec('UPDATE boletos SET tentativas = tentativas + 1 WHERE id = ?', id);
        this.aplicar(id, await prov.registrar(b, cli, `${t.descricao}${t.parcela ? ` - parcela ${t.parcela}` : ''} - ${lerConfig(this.bd).empresa.nome}`));
      }
      this.anotar(b.provedor, null);
    } catch (e) {
      this.falhou(b.provedor, e);
      if (e instanceof SemConexao) this.bd.atualizar('boletos', id, { mensagem: `${e.message} O sistema tenta de novo sozinho.` });
      else if (e instanceof Erro) this.bd.atualizar('boletos', id, { ...(b.status === 'pendente' ? { status: 'recusado' } : {}), mensagem: e.message });
      else throw e;
    } finally {
      this.ocupados.delete(id);
    }
    return this.um(id);
  }

  /** Usa a chave que está salva. Não cria cobrança. */
  async testarChave() {
    const cfg = lerConfig(this.bd).boletos;
    if (cfg.provedor !== 'asaas' || !cfg.token) throw new Erro('Escolha Asaas, cole a chave e salve antes de testar.');
    conferirAmbiente(cfg);
    try {
      const r = await this.criarProvedor('asaas', cfg.ambiente).testar!();
      this.descanso = 0;
      this.anotar('asaas', null);
      return { ambiente: cfg.ambiente, ...r };
    } catch (e) {
      this.falhou('asaas', e);
      throw e instanceof SemConexao ? new Erro(`${e.message} Confira a internet e tente de novo.`) : e;
    }
  }
  private falhou(prov: string, e: unknown) {
    this.falha = e instanceof SemConexao ? 'rede' : e instanceof AcessoNegado ? 'acesso' : null;
    if (this.falha) this.anotar(prov, (e as Error).message);
  }
  private async conferirManual(b: Linha): Promise<Linha> {
    this.ocupados.add(b.id);
    try {
      const r = await this.criarProvedor(b.provedor, b.ambiente).consultar(b);
      this.bd.atualizar('boletos', b.id, { consultado_em: agora() });
      if (r?.status === 'pago') this.confirmar(b, r);
      else if (r?.status === 'cancelado') this.bd.atualizar('boletos', b.id, { mensagem: 'Baixa feita à mão, mas este boleto foi apagado no Asaas sem pagamento. Confira o comprovante.' });
      this.anotar(b.provedor, null);
    } catch (e) {
      this.falhou(b.provedor, e);
      if (!this.falha && !(e instanceof Erro)) throw e;
    } finally { this.ocupados.delete(b.id); }
    return this.um(b.id);
  }
  /** Pergunta de uma vez o que foi pago nos últimos dias e dá as baixas. Devolve quantas. */
  async conferirPagos(): Promise<number> {
    const cfg = lerConfig(this.bd).boletos;
    const vivos = this.bd.todos(`SELECT id, externo FROM boletos WHERE provedor = 'asaas' AND ambiente = ? AND externo IS NOT NULL AND (status = 'registrado' OR (status = 'pago' AND manual_em IS NOT NULL AND confirmado_em IS NULL))`, cfg.ambiente);
    const prov = cfg.provedor === 'asaas' && vivos.length ? this.criarProvedor('asaas', cfg.ambiente) : null;
    if (!prov?.listarPagos) return 0;
    let n = 0;
    try {
      const pagos = new Map((await prov.listarPagos(somaDias(hoje(), -7))).map((r) => [r.externo, r]));
      for (const v of vivos) {
        const r = pagos.get(v.externo), b = this.um(v.id);
        if (!r || this.ocupados.has(v.id)) continue;
        // Um boleto com problema não pode segurar a baixa dos outros.
        try { if (b.status === 'registrado') this.aplicar(v.id, r); else if (b.manual_em && !b.confirmado_em) this.confirmar(b, r); n++; } catch (e) { console.error('Baixa do boleto', v.id, e); }
      }
      this.anotar('asaas', null);
    } catch (e) {
      this.falhou('asaas', e);
      if (!this.falha) throw e;
    }
    return n;
  }

  async cancelar(c: Contexto, id: number) {
    c.exigir('financeiro.editar');
    const b = this.um(id);
    if (b.status === 'pago') throw new Erro('Este boleto já foi pago.');
    if (b.status === 'cancelado') return b;
    this.bd.atualizar('boletos', id, { status: 'cancelando', mensagem: null, cancelado_por: c.usuario.id });
    c.auditar('boleto.cancelar', 'boleto', id, { valor: b.valor });
    return this.processar(id);
  }
  /** Só no modo de teste: finge que o cliente pagou, para treinar a baixa. */
  simularPagamento(c: Contexto, id: number) {
    c.exigir('financeiro.editar');
    const b = this.um(id);
    if (b.provedor !== 'simulado' || b.status !== 'registrado') throw new Erro('Só dá para simular o pagamento de um boleto de teste em aberto.');
    this.pagar(b, b.valor, hoje());
  }

  /** Conta paga no balcão, cancelada ou com valor diferente: o boleto antigo não pode continuar valendo. */
  conferirContas() {
    this.bd.exec(`UPDATE boletos SET status = 'cancelando', mensagem = 'Cancelado porque a conta foi paga na loja, cancelada ou mudou de valor.'
      WHERE status IN ('pendente','registrado','recusado') AND EXISTS (SELECT 1 FROM titulos t WHERE t.id = boletos.titulo_id AND (t.status <> 'aberto' OR t.valor - t.pago <> boletos.principal))`);
  }
  /**
   * Conta de venda a prazo em aberto nunca fica sem boleto: refaz quando o valor muda (pagamento parcial, devolução)
   * ou quando a loja sai do modo de teste. Não refaz o que alguém cancelou nem o que já venceu.
   */
  garantir() {
    const faltam = this.bd.todos(`SELECT t.id, c.doc FROM titulos t JOIN clientes c ON c.id = t.cliente_id WHERE t.tipo = 'receber' AND t.status = 'aberto' AND t.forma IS NOT NULL AND t.vencimento >= ?
      AND NOT EXISTS (SELECT 1 FROM boletos b WHERE b.titulo_id = t.id AND (b.status IN ${VIVOS} OR b.status = 'pago' OR b.cancelado_por IS NOT NULL OR b.apagado_fora = 1)) ORDER BY t.id LIMIT 60`, hoje());
    for (const t of faltam) if (t.doc && docValido(t.doc)) novoBoleto(this.bd, t.id, null);
  }
  /** Logo depois da venda, sem fazer o caixa esperar pela resposta do banco. */
  async registrarVenda(venda_id: number) {
    for (const b of this.bd.todos(`SELECT b.id FROM boletos b JOIN titulos t ON t.id = b.titulo_id WHERE t.venda_id = ? AND b.status = 'pendente' ORDER BY b.id`, venda_id)) await this.processar(b.id);
  }
  async rotina() {
    this.conferirContas();
    // Sem internet ou com a chave recusada, espera um pouco: insistir a cada boleto travaria as notas e o Pix, e o Asaas bloqueia quem insiste.
    if (Date.now() < this.descanso) return this.garantir();
    this.falha = null;
    if (Date.now() - this.listado > 15 * 60_000) { this.listado = Date.now(); await this.conferirPagos(); }
    // A lista acima acha os pagos. Aqui, duas vezes por dia, cada boleto é olhado sozinho, para achar os apagados e o que tenha escapado.
    const fila = this.bd.todos(`SELECT id FROM boletos WHERE status IN ('pendente','cancelando') OR (provedor <> 'simulado' AND (status = 'registrado' OR (status = 'pago' AND manual_em IS NOT NULL AND confirmado_em IS NULL)) AND (consultado_em IS NULL OR consultado_em < ?)) ORDER BY status NOT IN ('pendente','cancelando'), consultado_em, id LIMIT 40`, agora(-720));
    for (const b of fila) {
      if (this.falha) break;
      try { await this.processar(b.id); } catch (e) { console.error('Boleto', b.id, e); }
    }
    if (this.falha) { this.descanso = Date.now() + (this.falha === 'rede' ? 2 : 10) * 60_000; this.listado = 0; }
    // Por último: o boleto com o valor antigo já caiu, e o novo pode sair.
    this.garantir();
  }
}
