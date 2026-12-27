export class ErroApi extends Error {
  status: number;
  dados: any;
  constructor(status: number, dados: any) {
    super(dados?.erro ?? 'Não foi possível falar com o sistema. Verifique a rede da loja.');
    this.status = status;
    this.dados = dados ?? {};
  }
}
type Pedido = { permissao: string; motivo: string; responder: (cabecalho: string | null) => void };
let pedirAutorizacao: ((p: Pedido) => void) | null = null;
let aoPerderSessao = () => {};
export const ligarAutorizacao = (f: typeof pedirAutorizacao) => { pedirAutorizacao = f; };
export const ligarSessao = (f: () => void) => { aoPerderSessao = f; };
/** Passe de quem vende com o próprio código neste computador. Fica só na memória da tela de venda. */
let passe: string | null = null;
/** Cabeçalho só aceita texto simples: a senha vai codificada. */
export const credencial = (codigo: string, senha: string) => `${encodeURIComponent(codigo.trim())}:${encodeURIComponent(senha)}`;
let aoPerderPasse = () => {};
export const usarPasse = (p: string | null, aoPerder: () => void = () => {}) => { passe = p; aoPerderPasse = aoPerder; };

/** Chama o servidor. Se faltar permissão, abre a janela "peça a liberação" e tenta de novo com o código e a senha de quem libera. */
export async function api<T = any>(metodo: string, url: string, corpo?: unknown, autorizacao?: string): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`/api${url}`, {
      method: metodo, headers: { 'x-app': '1', ...(corpo !== undefined ? { 'content-type': 'application/json' } : {}), ...(autorizacao ? { 'x-autorizacao': autorizacao } : {}), ...(passe ? { 'x-vendedor': passe } : {}) },
      body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
    });
  } catch {
    throw new ErroApi(0, null);
  }
  const j = await r.json().catch(() => null);
  if (r.ok) return j as T;
  const e = new ErroApi(r.status, j);
  if (e.dados.codigo === 'SESSAO') aoPerderSessao();
  if (e.dados.codigo === 'VENDEDOR') aoPerderPasse();
  // Senha errada volta para a mesma janela, com o aviso.
  if (pedirAutorizacao && metodo !== 'GET' && (e.dados.codigo === 'AUTORIZACAO' || (autorizacao && e.dados.codigo === 'CREDENCIAL'))) {
    const permissao = e.dados.permissao ?? ultimaPermissao;
    ultimaPermissao = permissao;
    const cab = await new Promise<string | null>((responder) => pedirAutorizacao!({ permissao, motivo: e.message, responder }));
    if (cab) return api<T>(metodo, url, corpo, cab);
  }
  throw e;
}
let ultimaPermissao = '';
export const pegar = <T = any>(url: string) => api<T>('GET', url);
export const consulta = (o: Record<string, string | number | null | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== null && v !== undefined && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};

export function baixarArquivo(nome: string, conteudo: BlobPart, tipo = 'text/csv;charset=utf-8') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([conteudo], { type: tipo }));
  a.download = nome;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const celula = (v: unknown) => {
  let s = v === null || v === undefined ? '' : String(v);
  // Evita que o Excel execute texto como fórmula.
  if (/^[=+@\t]/.test(s) || /^-(?!\d)/.test(s)) s = `'${s}`;
  return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const paraCsv = (linhas: unknown[][]) => `\ufeff${linhas.map((l) => l.map(celula).join(';')).join('\r\n')}`;

/** Lê CSV com ; , ou tabulação e aspas. */
export function lerCsv(texto: string): string[][] {
  const t = texto.replace(/^\ufeff/, '');
  const cab = t.slice(0, t.indexOf('\n') + 1 || undefined);
  const sep = [';', '\t', ','].map((s) => [s, cab.split(s).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const r: string[][] = [];
  let l: string[] = [], c = '', asp = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]!;
    if (asp) {
      if (ch === '"') { if (t[i + 1] === '"') { c += '"'; i++; } else asp = false; } else c += ch;
    } else if (ch === '"') asp = true;
    else if (ch === sep) { l.push(c); c = ''; }
    else if (ch === '\n') { l.push(c.replace(/\r$/, '')); r.push(l); l = []; c = ''; }
    else c += ch;
  }
  if (c || l.length) { l.push(c.replace(/\r$/, '')); r.push(l); }
  return r.filter((x) => x.some((y) => y.trim()));
}
/** Planilhas antigas costumam vir em Windows-1252, não em UTF-8. */
export async function lerTexto(f: File): Promise<string> {
  const b = await f.arrayBuffer();
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    return new TextDecoder('windows-1252').decode(b);
  }
}
export const imprimir = (caminho: string) => window.open(`/imprimir/${caminho}`, '_blank', 'width=900,height=760');
