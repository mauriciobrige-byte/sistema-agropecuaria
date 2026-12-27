import { docValido, limpaDoc } from './documentos.ts';
import { lerCusto, lerNumero, lerQtd, lerReais, numero2, qtd } from './numeros.ts';

/** Uma definição só para exportar e importar: o arquivo que sai daqui entra de volta sem ajuste. */
export type TipoDado = 'produtos' | 'clientes' | 'pagar' | 'receber';
export type TipoCel = 'texto' | 'dinheiro' | 'custo' | 'qtd' | 'data' | 'inteiro';
export type CampoDado = { k: string; nome: string; pistas: string[]; tipo?: TipoCel; obrigatorio?: boolean; so?: 'importar'; ler?: (s: string) => unknown };

export const normalizaCabecalho = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export const lerData = (s: string) => {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s.trim());
  return m ? `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}` : /^\d{4}-\d{2}-\d{2}/.test(s.trim()) ? s.trim().slice(0, 10) : null;
};
const digitos = (s: string) => s.replace(/\D/g, '') || null;
const simNao = (s: string) => (/^(s|sim|x|1|true|verdadeiro)$/i.test(s.trim()) ? 1 : 0);
/** O Excel come o zero da frente do CPF e do CNPJ quando a célula é número. */
export const lerDoc = (s: string) => {
  const d = limpaDoc(s);
  if (!d || docValido(d) || !/^\d+$/.test(d)) return d || null;
  return [d.padStart(11, '0'), d.padStart(14, '0')].find((x) => docValido(x)) ?? d;
};

/** "Saco 25 kg / SC / 25 / 110,00 / 789..." e uma barra | entre as embalagens. Preço vazio é proporcional. */
export type EmbDado = { nome: string; unidade: string; fator: number; preco: number | null; ean: string | null };
export const textoEmbalagens = (l: EmbDado[]) => l.map((e) => [e.nome.replace(/[/|]/g, '-'), e.unidade, qtd(e.fator).replace(/\./g, ''), e.preco === null ? '' : numero2(e.preco).replace(/\./g, ''), e.ean ?? ''].join(' / ')).join(' | ');
export const lerEmbalagens = (s: string): EmbDado[] => s.split('|').map((x) => x.split('/').map((y) => y.trim())).filter((p) => p[0]).map(([nome, unidade, fator, preco, ean]) => ({ nome: nome!, unidade: (unidade || 'UN').toUpperCase(), fator: lerQtd(fator) ?? 0, preco: lerReais(preco), ean: digitos(ean ?? '') }));

const conta = (tipo: 'pagar' | 'receber'): CampoDado[] => [
  { k: 'descricao', nome: 'Descrição', pistas: ['historico', 'conta', 'titulo'] },
  { k: 'pessoa', nome: tipo === 'pagar' ? 'Fornecedor' : 'Cliente', pistas: ['fornecedor', 'cliente', 'nome', 'razao social', 'sacado', 'cedente', 'beneficiario', 'pagador', 'favorecido'] },
  { k: 'doc', nome: 'CPF ou CNPJ', pistas: ['cpf', 'cnpj', 'cpf cnpj', 'cnpj cpf'], ler: lerDoc },
  { k: 'documento', nome: 'Número do documento', pistas: ['documento', 'numero documento', 'numero', 'nota', 'nota fiscal', 'nf', 'duplicata'] },
  { k: 'parcela', nome: 'Parcela', pistas: ['parc'] }, { k: 'categoria', nome: 'Categoria', pistas: ['plano de contas', 'centro de custo'] },
  { k: 'emissao', nome: 'Emissão', pistas: ['data emissao', 'data', 'lancamento'], tipo: 'data' }, { k: 'vencimento', nome: 'Vencimento', pistas: ['data vencimento', 'venc', 'vcto', 'dt vencimento'], tipo: 'data', obrigatorio: true },
  { k: 'valor', nome: 'Valor', pistas: ['valor original', 'valor titulo', 'vlr', 'valor parcela', 'total'], tipo: 'dinheiro', obrigatorio: true }, { k: 'pago', nome: tipo === 'pagar' ? 'Já pago' : 'Já recebido', pistas: ['pago', 'valor pago', 'recebido', 'valor recebido'], tipo: 'dinheiro' },
  { k: 'situacao', nome: 'Situação', pistas: ['status'] }, { k: 'codigo_barras', nome: 'Código do boleto', pistas: ['codigo de barras', 'linha digitavel', 'boleto'], ler: digitos }, { k: 'obs', nome: 'Observação', pistas: ['obs', 'observacoes'] },
];
export const CAMPOS: Record<TipoDado, CampoDado[]> = {
  produtos: [
    { k: 'codigo', nome: 'Código', pistas: ['cod', 'codigo interno', 'referencia', 'id'] }, { k: 'ean', nome: 'Código de barras', pistas: ['ean', 'gtin', 'cod barras', 'codbarras', 'barras'], ler: digitos },
    { k: 'nome', nome: 'Nome', pistas: ['descricao', 'produto', 'descricao produto'], obrigatorio: true }, { k: 'categoria', nome: 'Categoria', pistas: ['grupo', 'secao', 'departamento'] }, { k: 'marca', nome: 'Marca', pistas: ['fabricante'] },
    { k: 'unidade', nome: 'Unidade', pistas: ['un', 'und', 'unid'] }, { k: 'preco', nome: 'Preço de venda', pistas: ['preco', 'preco venda', 'venda', 'valor venda', 'vlr venda'], tipo: 'dinheiro' }, { k: 'custo4', nome: 'Custo', pistas: ['preco custo', 'preco de custo', 'valor custo', 'custo medio'], tipo: 'custo' },
    { k: 'estoque', nome: 'Estoque', pistas: ['saldo', 'quantidade', 'qtd', 'estoque atual'], tipo: 'qtd', ler: (s) => Math.max(0, lerQtd(s) ?? 0) }, { k: 'estoque_min', nome: 'Estoque mínimo', pistas: ['minimo', 'est min'], tipo: 'qtd' },
    { k: 'preco_atacado', nome: 'Preço de atacado', pistas: ['atacado', 'preco atacado'], tipo: 'dinheiro' }, { k: 'qtd_atacado', nome: 'Atacado a partir de', pistas: ['quantidade atacado', 'qtd atacado'], tipo: 'qtd' }, { k: 'fracionado', nome: 'Vende fracionado', pistas: ['fracionado', 'granel'], ler: simNao },
    { k: 'embalagens', nome: 'Embalagens', pistas: [], ler: lerEmbalagens },
    { k: 'ncm', nome: 'NCM', pistas: [], ler: (s) => digitos(s)?.padStart(8, '0') ?? null }, { k: 'cest', nome: 'CEST', pistas: [], ler: (s) => digitos(s)?.padStart(7, '0') ?? null }, { k: 'local', nome: 'Localização', pistas: ['local', 'prateleira'] },
    { k: 'lote', nome: 'Lote', pistas: [] }, { k: 'validade', nome: 'Validade', pistas: ['vencimento'], tipo: 'data' }, { k: 'exige_receita', nome: 'Exige receita', pistas: ['receita'], ler: (s) => normalizaCabecalho(s).replaceAll(' ', '_') },
    { k: 'registro_mapa', nome: 'Registro MAPA', pistas: ['mapa', 'registro'] }, { k: 'principio_ativo', nome: 'Princípio ativo', pistas: [] },
  ],
  clientes: [
    { k: 'nome', nome: 'Nome', pistas: ['razao social', 'cliente', 'razao'], obrigatorio: true }, { k: 'apelido', nome: 'Apelido ou fantasia', pistas: ['fantasia', 'nome fantasia', 'apelido'] }, { k: 'doc', nome: 'CPF ou CNPJ', pistas: ['cpf', 'cnpj', 'cpf cnpj', 'documento', 'cnpj cpf'], ler: lerDoc },
    { k: 'ie', nome: 'Inscrição estadual', pistas: ['ie'] }, { k: 'indicador_ie', nome: 'Contribuinte de ICMS', pistas: ['contribuinte', 'indicador ie'], ler: (s) => ({ sim: '1', isento: '2', nao: '9' } as Record<string, string>)[normalizaCabecalho(s)] ?? s.trim() },
    { k: 'telefone', nome: 'Telefone', pistas: ['celular', 'whatsapp', 'fone'] }, { k: 'email', nome: 'E-mail', pistas: ['email'] }, { k: 'cep', nome: 'CEP', pistas: [] }, { k: 'logradouro', nome: 'Endereço', pistas: ['logradouro', 'rua'] }, { k: 'numero', nome: 'Número', pistas: ['num', 'nro'] }, { k: 'complemento', nome: 'Complemento', pistas: [] },
    { k: 'bairro', nome: 'Bairro', pistas: [] }, { k: 'municipio', nome: 'Cidade', pistas: ['municipio'] }, { k: 'uf', nome: 'UF', pistas: ['estado'], ler: (s) => s.trim().toUpperCase().slice(0, 2) || null }, { k: 'propriedade', nome: 'Fazenda', pistas: ['propriedade', 'sitio'] }, { k: 'atividade', nome: 'Atividade', pistas: ['ramo'] },
    { k: 'autorizados', nome: 'Autorizados a retirar', pistas: ['autorizados'] }, { k: 'nascimento', nome: 'Nascimento', pistas: ['data nascimento', 'aniversario'], tipo: 'data' }, { k: 'limite', nome: 'Limite de crédito', pistas: ['limite', 'limite credito'], tipo: 'dinheiro' }, { k: 'prazo_dias', nome: 'Prazo (dias)', pistas: ['prazo'], tipo: 'inteiro' },
    { k: 'saldo', nome: 'Saldo devedor', pistas: ['saldo', 'devedor', 'debito'], tipo: 'dinheiro', so: 'importar', ler: (s) => Math.max(0, lerReais(s) ?? 0) || null }, { k: 'obs', nome: 'Observação', pistas: ['obs', 'observacoes'] },
  ],
  pagar: conta('pagar'), receber: conta('receber'),
};
export const NOME_DADO: Record<TipoDado, string> = { produtos: 'Produtos', clientes: 'Clientes', pagar: 'Contas a pagar', receber: 'Contas a receber' };

export const casarColunas = (tipo: TipoDado, cabecalho: string[]): Record<string, number> => {
  const cab = cabecalho.map((x) => normalizaCabecalho(x.replace(/\(obrigat[oó]rio\)/i, '')));
  return Object.fromEntries(CAMPOS[tipo].map((c) => {
    // O nome exato vale mais que a pista: "Número do documento" não pode cair em "Número".
    const exato = cab.indexOf(normalizaCabecalho(c.nome));
    return [c.k, exato >= 0 ? exato : cab.findIndex((x) => c.pistas.includes(x))];
  }));
};
export function lerCampo(c: CampoDado, s: string): unknown {
  const t = s.trim();
  if (!t) return null;
  if (c.ler) return c.ler(t);
  switch (c.tipo) {
    // Valor ilegível segue como texto: o servidor recusa a linha e diz o motivo, em vez de gravar vazio.
    case 'dinheiro': return lerReais(t) ?? t;
    case 'custo': return lerCusto(t) ?? t;
    case 'qtd': return lerQtd(t) ?? t;
    case 'inteiro': return lerNumero(t, 0) ?? t;
    case 'data': return lerData(t) ?? t;
    default: return t;
  }
}
export const lerLinhas = (tipo: TipoDado, tab: string[][], mapa: Record<string, number>) =>
  tab.slice(1).map((l) => Object.fromEntries(CAMPOS[tipo].filter((c) => (mapa[c.k] ?? -1) >= 0).map((c) => [c.k, lerCampo(c, l[mapa[c.k]!] ?? '')]).filter(([, v]) => v !== null)));
