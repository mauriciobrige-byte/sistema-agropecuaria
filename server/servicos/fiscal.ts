import { randomInt } from 'node:crypto';
import { limpaDoc, soDigitos } from '../../shared/documentos.ts';
import { aplicaPct, ratear } from '../../shared/numeros.ts';
import { FORMAS, type Forma, RECEITAS } from '../../shared/regras.ts';
import { Banco, type Linha } from '../banco.ts';
import { type Config, lerConfig } from '../config.ts';
import { TZ, agora, type Contexto, Erro, naoAchou } from '../nucleo.ts';

/*
 * Emissão fiscal. O sistema monta a nota e entrega a um PROVEDOR:
 *  - simulado: para treinar e testar. Não tem valor fiscal e não fala com a SEFAZ.
 *  - focus:    Focus NFe (API v2). Assina com o certificado A1 cadastrado lá e transmite à SEFAZ.
 * Se a internet cair, a nota fica "pendente" e a fila reenvia sozinha.
 */
const v2 = (cent: number) => (cent / 100).toFixed(2);
const q3 = (mil: number) => (mil / 1000).toFixed(3);
const p2 = (pct: number) => (pct / 100).toFixed(2);

type Retorno = { status: 'autorizada' | 'rejeitada' | 'processando' | 'cancelada'; numero?: string; serie?: string; chave?: string; protocolo?: string; mensagem?: string; url_danfe?: string; url_xml?: string; url_qrcode?: string; url_consulta?: string; url_cce?: string };
export class SemConexao extends Error {}
export interface Provedor {
  emitir(nota: Linha, corpo: Linha): Promise<Retorno>;
  consultar(nota: Linha): Promise<Retorno | null>;
  cancelar(nota: Linha, justificativa: string): Promise<Retorno>;
  corrigir(nota: Linha, texto: string): Promise<Retorno>;
  inutilizar(d: Linha): Promise<{ ok: boolean; mensagem: string }>;
  xml(nota: Linha): Promise<string | null>;
}

/* ---------- Montagem da nota ---------- */
export function montarNota(bd: Banco, cfg: Config, nota: Linha): Linha {
  const v = bd.um('SELECT * FROM vendas WHERE id = ?', nota.venda_id)!;
  const cli = v.cliente_id ? bd.um('SELECT * FROM clientes WHERE id = ?', v.cliente_id) : undefined;
  const e = cfg.empresa;
  const devolucao = nota.finalidade === 'devolucao' ? bd.um('SELECT * FROM devolucoes WHERE id = ?', nota.devolucao_id) : undefined;
  const fora = !!cli?.uf && !!e.uf && cli.uf !== e.uf && nota.modelo === '55';
  let itens = bd.todos(`SELECT i.*, p.codigo, p.ean, p.ncm, p.cest, p.origem, p.exige_receita, p.registro_mapa, f.cfop, f.cfop_fora, f.icms_cst, f.icms_aliquota, f.icms_reducao, f.codigo_beneficio,
      f.pis_cst, f.pis_aliquota, f.cofins_cst, f.cofins_aliquota, f.ibscbs_cst, f.ibscbs_classificacao, f.ibs_uf_aliquota, f.ibs_mun_aliquota, f.cbs_aliquota, f.id AS pf
    FROM venda_itens i JOIN produtos p ON p.id = i.produto_id LEFT JOIN perfis_fiscais f ON f.id = p.perfil_fiscal_id WHERE i.venda_id = ? ORDER BY i.id`, v.id);
  if (devolucao) {
    itens = (JSON.parse(devolucao.itens) as Linha[]).map((d) => {
      const i = itens.find((x) => x.id === d.item_id)!;
      return { ...i, quantidade: d.quantidade, bruto: d.valor, total: d.valor, desconto: 0, unitario: ((d.valor * 10) / d.quantidade).toFixed(10) };
    });
  }
  const problemas = itens.flatMap((i) => [!i.ncm && `"${i.nome}" sem NCM`, !i.pf && `"${i.nome}" sem grupo de tributação`]).filter(Boolean);
  if (!e.cnpj || !e.ie || !e.uf) problemas.unshift('Preencha CNPJ, inscrição estadual e endereço da loja em Configurações');
  if (nota.modelo === '55') {
    if (!cli?.doc) problemas.push('NF-e exige cliente com CPF ou CNPJ');
    else if (!cli.logradouro || !cli.numero || !cli.bairro || !cli.municipio || !cli.uf || !cli.cep) problemas.push('NF-e exige o endereço completo do cliente');
  }
  if (problemas.length) throw new Erro(`Não dá para emitir: ${problemas.join('; ')}.`, 422, 'FISCAL', { problemas });

  const frete = devolucao ? 0 : v.frete;
  const fretes = ratear(frete, itens.map((i) => i.total));
  let bcTotal = 0, icmsTotal = 0, pisTotal = 0, cofinsTotal = 0;
  const items = itens.map((i, k) => {
    const liquido = i.total + fretes[k]!;
    // Só CST/CSOSN com destaque leva base e alíquota de ICMS.
    const destaca = ['00', '20', '900'].includes(i.icms_cst) && i.icms_aliquota > 0;
    const bc = destaca ? liquido - aplicaPct(liquido, i.icms_reducao) : 0;
    const icms = aplicaPct(bc, i.icms_aliquota);
    const pis = aplicaPct(liquido, i.pis_aliquota), cofins = aplicaPct(liquido, i.cofins_aliquota);
    bcTotal += bc; icmsTotal += icms; pisTotal += pis; cofinsTotal += cofins;
    const cfopVenda = fora ? i.cfop_fora : i.cfop;
    const cfop = devolucao ? (cfopVenda.slice(1) === '405' || cfopVenda.slice(1) === '404' ? `${fora ? 2 : 1}411` : `${fora ? 2 : 1}202`) : cfopVenda;
    const lotes = bd.todos('SELECT l.lote, l.validade, x.quantidade FROM venda_item_lotes x JOIN lotes l ON l.id = x.lote_id WHERE x.item_id = ?', i.id);
    const info = [lotes.length && `Lote ${lotes.map((l) => l.lote + (l.validade ? ` val. ${l.validade.slice(5, 7)}/${l.validade.slice(0, 4)}` : '')).join(', ')}`, i.registro_mapa && `Reg. MAPA ${i.registro_mapa}`].filter(Boolean).join(' - ');
    const it: Linha = {
      numero_item: k + 1, codigo_produto: i.codigo, codigo_barras_comercial: i.ean || undefined, codigo_barras_tributavel: i.ean || undefined, descricao: i.nome.slice(0, 120), cfop, codigo_ncm: i.ncm, cest: i.cest || undefined, codigo_beneficio_fiscal: i.codigo_beneficio || undefined,
      unidade_comercial: i.unidade, quantidade_comercial: q3(i.quantidade), valor_unitario_comercial: i.unitario ?? v2(i.preco), unidade_tributavel: i.unidade, quantidade_tributavel: q3(i.quantidade), valor_unitario_tributavel: i.unitario ?? v2(i.preco),
      valor_bruto: v2(i.bruto), valor_desconto: i.desconto ? v2(i.desconto) : undefined, valor_frete: fretes[k] ? v2(fretes[k]!) : undefined, inclui_no_total: 1,
      icms_origem: i.origem, icms_situacao_tributaria: i.icms_cst, pis_situacao_tributaria: i.pis_cst, cofins_situacao_tributaria: i.cofins_cst, informacoes_adicionais_item: info || undefined,
    };
    if (destaca) Object.assign(it, { icms_modalidade_base_calculo: 3, icms_base_calculo: v2(bc), icms_aliquota: p2(i.icms_aliquota), icms_valor: v2(icms), icms_reducao_base_calculo: i.icms_reducao ? p2(i.icms_reducao) : undefined });
    if (i.pis_aliquota) Object.assign(it, { pis_base_calculo: v2(liquido), pis_aliquota_porcentual: p2(i.pis_aliquota), pis_valor: v2(pis) });
    if (i.cofins_aliquota) Object.assign(it, { cofins_base_calculo: v2(liquido), cofins_aliquota_porcentual: p2(i.cofins_aliquota), cofins_valor: v2(cofins) });
    if (cfg.fiscal.enviar_ibscbs && i.ibscbs_cst && i.ibscbs_classificacao) {
      Object.assign(it, {
        ibs_cbs_situacao_tributaria: i.ibscbs_cst, ibs_cbs_classificacao_tributaria: i.ibscbs_classificacao, ibs_cbs_base_calculo: v2(liquido),
        ibs_uf_aliquota: p2(i.ibs_uf_aliquota), ibs_uf_valor: v2(aplicaPct(liquido, i.ibs_uf_aliquota)), ibs_mun_aliquota: p2(i.ibs_mun_aliquota), ibs_mun_valor: v2(aplicaPct(liquido, i.ibs_mun_aliquota)),
        cbs_aliquota: p2(i.cbs_aliquota), cbs_valor: v2(aplicaPct(liquido, i.cbs_aliquota)),
      });
    }
    return it;
  });
  const bruto = itens.reduce((s, i) => s + i.bruto, 0);
  const desconto = itens.reduce((s, i) => s + i.desconto, 0);
  const total = bruto - desconto + frete;
  const receitas = bd.todos('SELECT * FROM receitas WHERE venda_id = ?', v.id);
  const infos = [
    cfg.fiscal.informacoes, `Venda ${v.id}`, v.retirado_por && `Retirado por ${v.retirado_por}`,
    ...receitas.map((r) => `${RECEITAS[r.tipo as keyof typeof RECEITAS]} n. ${r.numero} de ${r.emissao.split('-').reverse().join('/')}, ${r.profissional}, reg. ${r.registro}${r.uf ? `/${r.uf}` : ''}${r.art ? `, ART ${r.art}` : ''}`),
  ].filter(Boolean).join('. ');
  const doc = nota.modelo === '65' ? limpaDoc(v.doc_nota) || limpaDoc(cli?.doc) : limpaDoc(cli?.doc);
  const corpo: Linha = {
    natureza_operacao: devolucao ? 'Devolucao de venda de mercadoria' : 'Venda de mercadoria', data_emissao: `${agora().replace(' ', 'T')}${desvioFuso()}`, tipo_documento: devolucao ? 0 : 1, finalidade_emissao: devolucao ? 4 : 1,
    local_destino: fora ? 2 : 1, presenca_comprador: v.entrega_status && nota.modelo === '65' && cli?.logradouro ? 4 : 1, modalidade_frete: v.entrega_status || frete ? 0 : 9,
    cnpj_emitente: limpaDoc(e.cnpj), nome_emitente: e.razao || e.nome, nome_fantasia_emitente: e.nome, logradouro_emitente: e.logradouro, numero_emitente: e.numero || 'SN', bairro_emitente: e.bairro, municipio_emitente: e.municipio, uf_emitente: e.uf, cep_emitente: soDigitos(e.cep), inscricao_estadual_emitente: limpaDoc(e.ie), regime_tributario_emitente: e.regime,
    consumidor_final: nota.modelo === '65' || cli?.indicador_ie !== '1' ? 1 : 0,
    valor_produtos: v2(bruto), valor_desconto: v2(desconto), valor_frete: v2(frete), valor_total: v2(total), icms_base_calculo: v2(bcTotal), icms_valor_total: v2(icmsTotal), valor_pis: v2(pisTotal), valor_cofins: v2(cofinsTotal),
    informacoes_adicionais_contribuinte: infos.slice(0, 5000), items,
  };
  if (doc) {
    corpo[doc.length === 11 ? 'cpf_destinatario' : 'cnpj_destinatario'] = doc;
    if (cli && limpaDoc(cli.doc) === doc) corpo.nome_destinatario = cli.nome;
    corpo.indicador_inscricao_estadual_destinatario = nota.modelo === '65' ? 9 : Number(cli?.indicador_ie ?? 9);
  }
  if (cli && (nota.modelo === '55' || v.entrega_status) && cli.logradouro) {
    Object.assign(corpo, { nome_destinatario: cli.nome, logradouro_destinatario: cli.logradouro, numero_destinatario: cli.numero || 'SN', complemento_destinatario: cli.complemento || undefined, bairro_destinatario: cli.bairro, municipio_destinatario: cli.municipio, uf_destinatario: cli.uf, cep_destinatario: soDigitos(cli.cep), telefone_destinatario: soDigitos(cli.telefone) || undefined });
    if (nota.modelo === '55' && cli.indicador_ie === '1') corpo.inscricao_estadual_destinatario = limpaDoc(cli.ie);
  }
  if (devolucao) {
    const orig = bd.um(`SELECT chave FROM notas WHERE venda_id = ? AND finalidade = 'venda' AND status = 'autorizada'`, v.id);
    if (!orig?.chave) throw new Erro('A venda original não tem nota autorizada para referenciar.');
    corpo.notas_referenciadas = [{ chave_nfe: orig.chave }];
    corpo.formas_pagamento = [{ forma_pagamento: '90', valor_pagamento: '0.00' }];
  } else {
    corpo.formas_pagamento = bd.todos('SELECT * FROM venda_pagamentos WHERE venda_id = ?', v.id).map((p) => ({
      forma_pagamento: FORMAS[p.forma as Forma].sefaz, valor_pagamento: v2(p.valor), ...(p.forma === 'debito' || p.forma === 'credito' ? { tipo_integracao: 2 } : {}),
    }));
  }
  if (nota.modelo === '65') for (const k of ['tipo_documento', 'finalidade_emissao', 'consumidor_final']) delete corpo[k];
  return JSON.parse(JSON.stringify(corpo));
}
function desvioFuso() {
  const s = new Intl.DateTimeFormat('en-US', { timeZone: TZ, timeZoneName: 'longOffset' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')!.value;
  return s === 'GMT' ? '+00:00' : s.replace('GMT', '');
}

/* ---------- Provedor simulado ---------- */
export class Simulado implements Provedor {
  bd: Banco;
  constructor(bd: Banco) {
    this.bd = bd;
  }
  async emitir(nota: Linha, corpo: Linha): Promise<Retorno> {
    const numero = String(this.bd.valor(`SELECT COALESCE(MAX(CAST(numero AS INTEGER)), 0) + 1 FROM notas WHERE provedor = 'simulado' AND modelo = ?`, nota.modelo));
    const uf = '00';
    const base = `${uf}${agora().slice(2, 4)}${agora().slice(5, 7)}${String(corpo.cnpj_emitente).padStart(14, '0')}${nota.modelo}001${numero.padStart(9, '0')}1${String(randomInt(1e8)).padStart(8, '0')}`;
    return { status: 'autorizada', numero, serie: '1', chave: base + '0', protocolo: 'SIMULACAO', mensagem: 'Simulação: esta nota não tem valor fiscal.' };
  }
  async consultar() { return null; }
  async cancelar(): Promise<Retorno> { return { status: 'cancelada', mensagem: 'Cancelamento simulado.' }; }
  async corrigir(): Promise<Retorno> { return { status: 'autorizada', mensagem: 'Carta de correção simulada.' }; }
  async inutilizar() { return { ok: true, mensagem: 'Inutilização simulada.' }; }
  async xml() { return null; }
}

/* ---------- Focus NFe ---------- */
export class Focus implements Provedor {
  base: string;
  token: string;
  buscar: typeof fetch;
  constructor(ambiente: string, token: string, buscar: typeof fetch = fetch) {
    if (!token) throw new Erro('Informe o token da Focus NFe em Configurações › Fiscal.', 422, 'FISCAL');
    this.base = ambiente === 'producao' ? 'https://api.focusnfe.com.br' : 'https://homologacao.focusnfe.com.br';
    this.token = token;
    this.buscar = buscar;
  }
  private async chamar(metodo: string, caminho: string, corpo?: Linha) {
    let r: Response;
    try {
      r = await this.buscar(this.base + caminho, {
        method: metodo, signal: AbortSignal.timeout(45_000), body: corpo && JSON.stringify(corpo),
        headers: { authorization: `Basic ${Buffer.from(`${this.token}:`).toString('base64')}`, 'content-type': 'application/json' },
      });
    } catch {
      throw new SemConexao('Sem conexão com o emissor de notas.');
    }
    if (r.status >= 500 || r.status === 429) throw new SemConexao(`O emissor de notas está indisponível (${r.status}).`);
    const j: any = await r.json().catch(() => ({}));
    if (r.status === 401 || r.status === 403) throw new Erro('A Focus NFe recusou o acesso. Confira o token, o ambiente e a habilitação da empresa.', 422, 'FISCAL');
    return { http: r.status, j };
  }
  private tipo = (n: Linha) => (n.modelo === '65' ? 'nfce' : 'nfe');
  private url = (c?: string) => (c ? (c.startsWith('http') ? c : this.base + c) : undefined);
  private traduzir({ http, j }: { http: number; j: any }): Retorno {
    const status = ({ autorizado: 'autorizada', cancelado: 'cancelada', processando_autorizacao: 'processando', erro_autorizacao: 'rejeitada', denegado: 'rejeitada' } as const)[j.status as string];
    const erros = Array.isArray(j.erros) ? j.erros.map((e: any) => e.mensagem ?? e).join('; ') : '';
    const mensagem = [j.status_sefaz, j.mensagem_sefaz ?? j.mensagem, erros].filter(Boolean).join(' - ') || (http >= 400 ? `Erro ${http}` : undefined);
    return {
      status: status ?? 'rejeitada', mensagem, numero: j.numero && String(j.numero), serie: j.serie && String(j.serie), chave: j.chave_nfe && String(j.chave_nfe).replace(/^NFe/, ''),
      protocolo: j.numero_protocolo ?? j.protocolo_nota_fiscal?.numero_protocolo, url_danfe: this.url(j.caminho_danfe), url_xml: this.url(j.caminho_xml_nota_fiscal), url_qrcode: j.qrcode_url, url_consulta: j.url_consulta_nf, url_cce: this.url(j.caminho_pdf_carta_correcao),
    };
  }
  async emitir(n: Linha, corpo: Linha) {
    // Em reenvio, a tentativa anterior pode ter chegado lá: consulta antes para não duplicar.
    if (n.tentativas > 0) {
      const ja = await this.consultar(n);
      if (ja && ja.status !== 'rejeitada') return ja;
    }
    return this.traduzir(await this.chamar('POST', `/v2/${this.tipo(n)}?ref=${encodeURIComponent(n.ref)}`, corpo));
  }
  async consultar(n: Linha) {
    const r = await this.chamar('GET', `/v2/${this.tipo(n)}/${encodeURIComponent(n.ref)}?completa=1`);
    return r.http === 404 ? null : this.traduzir(r);
  }
  async cancelar(n: Linha, justificativa: string) {
    return this.traduzir(await this.chamar('DELETE', `/v2/${this.tipo(n)}/${encodeURIComponent(n.ref)}`, { justificativa }));
  }
  async corrigir(n: Linha, correcao: string) {
    return this.traduzir(await this.chamar('POST', `/v2/nfe/${encodeURIComponent(n.ref)}/carta_correcao`, { correcao }));
  }
  async inutilizar(d: Linha) {
    const { http, j } = await this.chamar('POST', `/v2/${d.modelo === '65' ? 'nfce' : 'nfe'}/inutilizacao`, { cnpj: d.cnpj, serie: d.serie, numero_inicial: d.inicial, numero_final: d.final, justificativa: d.justificativa });
    return { ok: j.status === 'autorizado', mensagem: j.mensagem_sefaz ?? j.mensagem ?? `Resposta ${http}` };
  }
  async xml(n: Linha) {
    if (!n.url_xml) return null;
    try {
      const r = await this.buscar(n.url_xml, { signal: AbortSignal.timeout(30_000) });
      return r.ok ? await r.text() : null;
    } catch {
      return null;
    }
  }
}

/* ---------- Serviço ---------- */
export class Fiscal {
  bd: Banco;
  criarProvedor: (nome: string, ambiente: string, token: string) => Provedor;
  private emEnvio = new Set<number>();
  constructor(bd: Banco, criar?: Fiscal['criarProvedor']) {
    this.bd = bd;
    this.criarProvedor = criar ?? ((nome, amb, token) => (nome === 'focus' ? new Focus(amb, token) : new Simulado(bd)));
  }
  private provedorDa(n: Linha) {
    return this.criarProvedor(n.provedor, n.ambiente, lerConfig(this.bd).fiscal.token);
  }

  criar(c: Contexto, venda_id: number, modelo: '65' | '55', devolucao_id?: number): number {
    c.exigir(devolucao_id ? 'fiscal.gerir' : 'fiscal.emitir');
    const cfg = lerConfig(this.bd);
    const v = this.bd.um('SELECT * FROM vendas WHERE id = ?', venda_id);
    if (v?.status !== 'concluida') throw new Erro('Só é possível emitir nota de uma venda concluída.');
    const finalidade = devolucao_id ? 'devolucao' : 'venda';
    if (devolucao_id && modelo !== '55') throw new Erro('A devolução é feita com NF-e (modelo 55).');
    if (devolucao_id && !this.bd.um('SELECT 1 FROM devolucoes WHERE id = ? AND venda_id = ?', devolucao_id, venda_id)) throw naoAchou('Devolução');
    const ja = this.bd.um(`SELECT id, status, modelo FROM notas WHERE venda_id = ? AND finalidade = ? AND devolucao_id IS ? AND status NOT IN ('cancelada','descartada') ORDER BY id DESC`, venda_id, finalidade, devolucao_id ?? null);
    if (ja?.status === 'autorizada' || ja?.status === 'processando') throw new Erro('Esta venda já tem nota emitida.');
    if (ja && ja.modelo === modelo) return ja.id;
    if (ja) this.bd.atualizar('notas', ja.id, { status: 'descartada' });
    if (finalidade === 'venda' && v.devolvido > 0) throw new Erro('Esta venda já teve devolução. Emita a nota antes de devolver.');
    const rascunho = { modelo, finalidade, venda_id, devolucao_id: devolucao_id ?? null };
    const corpo = montarNota(this.bd, cfg, rascunho); // valida cadastro antes de criar
    return this.bd.inserir('notas', {
      ...rascunho, ref: `${modelo === '65' ? 'nfce' : 'nfe'}-${venda_id}-${Date.now().toString(36)}`, provedor: cfg.fiscal.provedor, ambiente: cfg.fiscal.provedor === 'simulado' ? 'simulacao' : cfg.fiscal.ambiente,
      valor: Math.round(Number(corpo.valor_total) * 100), criada_em: agora(),
    });
  }

  private aplicar(id: number, r: Retorno) {
    const { status, ...resto } = r;
    this.bd.atualizar('notas', id, { ...resto, mensagem: r.mensagem ?? null, status, ...(status === 'autorizada' ? { autorizada_em: agora() } : {}) });
  }

  /** Envia (ou reenvia) uma nota. Falha de conexão não perde a nota: ela continua na fila. */
  async enviar(id: number): Promise<Linha> {
    const n = this.bd.um('SELECT * FROM notas WHERE id = ?', id);
    if (!n) throw naoAchou('Nota');
    if (!['pendente', 'rejeitada', 'processando'].includes(n.status) || this.emEnvio.has(id)) return n;
    this.emEnvio.add(id);
    try {
      const prov = this.provedorDa(n);
      if (n.status === 'processando') {
        const r = await prov.consultar(n);
        if (r) this.aplicar(id, r);
        else this.bd.atualizar('notas', id, { status: 'pendente' });
      } else {
        const corpo = montarNota(this.bd, lerConfig(this.bd), n);
        this.bd.exec('UPDATE notas SET tentativas = tentativas + 1 WHERE id = ?', id);
        this.aplicar(id, await prov.emitir(n, corpo));
      }
      const nova = this.bd.um('SELECT * FROM notas WHERE id = ?', id)!;
      if (nova.status === 'autorizada' && !nova.xml) {
        const xml = await prov.xml(nova);
        if (xml) this.bd.atualizar('notas', id, { xml });
      }
    } catch (e) {
      if (e instanceof SemConexao) this.bd.atualizar('notas', id, { mensagem: `${e.message} Será reenviada automaticamente.` });
      else if (e instanceof Erro) this.bd.atualizar('notas', id, { status: 'rejeitada', mensagem: e.message });
      else throw e;
    } finally {
      this.emEnvio.delete(id);
    }
    return this.bd.um('SELECT * FROM notas WHERE id = ?', id)!;
  }

  async processarFila() {
    for (const n of this.bd.todos(`SELECT id FROM notas WHERE status IN ('pendente','processando') ORDER BY id LIMIT 50`)) await this.enviar(n.id);
    for (const n of this.bd.todos(`SELECT * FROM notas WHERE status = 'autorizada' AND xml IS NULL AND url_xml IS NOT NULL LIMIT 20`)) {
      const xml = await this.provedorDa(n).xml(n);
      if (xml) this.bd.atualizar('notas', n.id, { xml });
    }
  }

  async cancelar(c: Contexto, id: number, justificativa: string) {
    c.exigir('fiscal.gerir');
    const j = justificativa.trim();
    if (j.length < 15 || j.length > 255) throw new Erro('A SEFAZ exige uma justificativa de 15 a 255 caracteres.');
    const n = this.bd.um('SELECT * FROM notas WHERE id = ?', id);
    if (n?.status !== 'autorizada') throw new Erro('Só é possível cancelar uma nota autorizada.');
    let r: Retorno;
    try {
      r = await this.provedorDa(n).cancelar(n, j);
    } catch (e) {
      throw e instanceof SemConexao ? new Erro(`${e.message} Tente de novo em instantes.`, 503, 'SEM_CONEXAO') : e;
    }
    if (r.status !== 'cancelada') throw new Erro(`A SEFAZ não aceitou o cancelamento: ${r.mensagem ?? 'sem detalhes'}. Se o prazo passou, faça uma devolução.`, 422, 'FISCAL');
    this.bd.atualizar('notas', id, { status: 'cancelada', cancelada_em: agora(), mensagem: r.mensagem ?? 'Cancelada' });
    c.auditar('nota.cancelamento', 'nota', id, { chave: n.chave, justificativa: j });
  }

  async corrigir(c: Contexto, id: number, texto: string) {
    c.exigir('fiscal.gerir');
    const n = this.bd.um('SELECT * FROM notas WHERE id = ?', id);
    if (n?.status !== 'autorizada' || n.modelo !== '55') throw new Erro('A carta de correção só existe para NF-e autorizada.');
    if (texto.trim().length < 15) throw new Erro('Descreva a correção com pelo menos 15 caracteres.');
    const r = await this.provedorDa(n).corrigir(n, texto.trim());
    if (r.status !== 'autorizada') throw new Erro(`Correção não aceita: ${r.mensagem}`, 422, 'FISCAL');
    this.bd.atualizar('notas', id, { url_cce: r.url_cce, mensagem: 'Carta de correção registrada.' });
    c.auditar('nota.correcao', 'nota', id, { texto });
  }

  async inutilizar(c: Contexto, d: { modelo: '65' | '55'; serie: string; inicial: number; final: number; justificativa: string }) {
    c.exigir('fiscal.gerir');
    if (d.final < d.inicial || d.justificativa.trim().length < 15) throw new Erro('Confira a faixa de números e a justificativa (mínimo de 15 caracteres).');
    const cfg = lerConfig(this.bd);
    const r = await this.criarProvedor(cfg.fiscal.provedor, cfg.fiscal.ambiente, cfg.fiscal.token).inutilizar({ ...d, cnpj: limpaDoc(cfg.empresa.cnpj) });
    this.bd.inserir('inutilizacoes', { quando: agora(), ...d, resultado: r.mensagem });
    if (!r.ok) throw new Erro(`Inutilização não aceita: ${r.mensagem}`, 422, 'FISCAL');
    c.auditar('nota.inutilizacao', undefined, null, d);
  }
}
