import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';
import { PERFIS_PADRAO } from '../shared/permissoes.ts';

export type Linha = Record<string, any>;
type Params = SQLInputValue | boolean | undefined;

const ler = (arq: string) => readFileSync(new URL(arq, import.meta.url), 'utf8');
/** Cada item leva o banco da versão N para a N+1. Nunca altere um item já publicado: acrescente outro. */
const MIGRACOES: string[] = [ler('./esquema.sql'), ler('./esquema-2.sql'), ler('./esquema-3.sql'), ler('./esquema-4.sql'), ler('./esquema-5.sql'), ler('./esquema-6.sql'), ler('./esquema-7.sql'), ler('./esquema-8.sql'), ler('./esquema-9.sql'), ler('./esquema-10.sql'), ler('./esquema-11.sql'), ler('./esquema-12.sql'), ler('./esquema-13.sql'), ler('./esquema-14.sql'), ler('./esquema-15.sql'), ler('./esquema-16.sql'), ler('./esquema-17.sql')];

export class Banco {
  readonly con: DatabaseSync;
  readonly pasta: string | null;
  private cache = new Map<string, StatementSync>();
  private nivel = 0;
  /** Quem está agindo agora. Preenchido em nucleo.ts, para a trilha de segurança saber de quem é cada mudança. */
  static quem: () => { usuario: number | null; autorizador: number | null } = () => ({ usuario: null, autorizador: null });
  static agora: () => string = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
  private livre = false;
  private silencio = false;
  private movendo = false;

  constructor(arquivo: string) {
    this.pasta = arquivo === ':memory:' ? null : path.dirname(path.resolve(arquivo));
    if (this.pasta) mkdirSync(this.pasta, { recursive: true });
    this.con = new DatabaseSync(arquivo);
    this.con.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    this.funcoes();
    const { user_version: versao } = this.con.prepare('PRAGMA user_version').get() as { user_version: number };
    if (versao > MIGRACOES.length) throw new Error('Este banco foi criado por uma versão mais nova do sistema. Atualize o sistema.');
    if (versao === MIGRACOES.length) return;
    // Quem abre pelo Iniciar.bat já guardou a cópia no ensaio. Aqui cobre quem abriu de outro jeito.
    if (versao && this.pasta && !process.env.LANCADOR && !arquivo.endsWith('.ensaio')) this.backup(`v${versao}-${Date.now()}`, 'antes-da-atualizacao', 10);
    // Tudo ou nada: ou o banco chega inteiro na versão nova, ou continua como estava.
    this.transacao(() => {
      for (let v = versao; v < MIGRACOES.length; v++) {
        this.con.exec(MIGRACOES[v]!);
        if (v === 0) this.sementes();
        this.con.exec(`PRAGMA user_version = ${v + 1}`);
      }
    });
  }

  /** Funções que os gatilhos da trilha usam (esquema-7.sql). */
  private funcoes() {
    const f = (nome: string, fn: (...a: any[]) => SQLInputValue, varargs = false) => this.con.function(nome, { varargs }, fn);
    f('quem', () => Banco.quem().usuario);
    f('autorizou', () => Banco.quem().autorizador);
    f('agora', () => Banco.agora());
    f('liberado', () => Number(this.livre));
    f('trilhar', () => Number(!this.silencio));
    f('em_movimento', () => Number(this.movendo));
    f('elo', (...a) => elo(a), true);
  }
  /** Mexe em registro protegido. Só para reorganizar cadastros repetidos: o total não muda e a trilha anota o resultado. */
  destravar<T>(fn: () => T): T {
    const antes = this.livre;
    this.livre = true;
    try { return fn(); } finally { this.livre = antes; }
  }
  /** O saldo muda junto com o movimento que o explica: a trilha anota só o movimento. */
  movimento<T>(fn: () => T): T {
    this.movendo = true;
    try { return fn(); } finally { this.movendo = false; }
  }
  /** Só para montar a loja fictícia, que inventa vendas em datas passadas. */
  semTrilha<T>(fn: () => T): T {
    this.silencio = true;
    try { return this.destravar(fn); } finally {
      this.silencio = false;
      this.exec(`UPDATE config SET valor = json_object('movimentos', (SELECT COALESCE(MAX(id), 0) FROM movimentos), 'caixa_movimentos', (SELECT COALESCE(MAX(id), 0) FROM caixa_movimentos), 'trilha', (SELECT COALESCE(MAX(id), 0) FROM trilha)) WHERE chave = 'trilha_inicio'`);
    }
  }

  private preparar(sql: string) {
    let s = this.cache.get(sql);
    if (!s) {
      s = this.con.prepare(sql);
      this.cache.set(sql, s);
    }
    return s;
  }
  private args = (p: Params[]) => p.map((v) => (v === undefined ? null : typeof v === 'boolean' ? Number(v) : v));

  todos<T = Linha>(sql: string, ...p: Params[]): T[] {
    return this.preparar(sql).all(...this.args(p)) as T[];
  }
  um<T = Linha>(sql: string, ...p: Params[]): T | undefined {
    return this.preparar(sql).get(...this.args(p)) as T | undefined;
  }
  valor<T = number>(sql: string, ...p: Params[]): T {
    const l = this.um(sql, ...p);
    return (l ? Object.values(l)[0] : undefined) as T;
  }
  exec(sql: string, ...p: Params[]) {
    const r = this.preparar(sql).run(...this.args(p));
    return { id: Number(r.lastInsertRowid), alteradas: Number(r.changes) };
  }
  /** Os nomes de tabela e colunas vêm sempre do código, nunca da requisição. */
  inserir(tabela: string, dados: Linha): number {
    const c = Object.keys(dados).filter((k) => dados[k] !== undefined);
    return this.exec(`INSERT INTO ${tabela} (${c.join(',')}) VALUES (${c.map(() => '?').join(',')})`, ...c.map((k) => dados[k])).id;
  }
  atualizar(tabela: string, id: number, dados: Linha) {
    const c = Object.keys(dados).filter((k) => dados[k] !== undefined);
    if (c.length) this.exec(`UPDATE ${tabela} SET ${c.map((k) => `${k}=?`).join(',')} WHERE id=?`, ...c.map((k) => dados[k]), id);
  }

  /** Tudo ou nada. Uma transação dentro de outra vira um ponto de retorno: se falhar, só ela é desfeita. */
  transacao<T>(fn: () => T): T {
    const nivel = this.nivel++;
    const [abre, fecha, desfaz] = nivel
      ? [`SAVEPOINT p${nivel}`, `RELEASE p${nivel}`, `ROLLBACK TO p${nivel}; RELEASE p${nivel}`]
      : ['BEGIN IMMEDIATE', 'COMMIT', 'ROLLBACK'];
    try {
      this.con.exec(abre);
      try {
        const r = fn();
        this.con.exec(fecha);
        return r;
      } catch (e) {
        this.con.exec(desfaz);
        throw e;
      }
    } finally {
      this.nivel--;
    }
  }

  private sementes() {
    for (const p of PERFIS_PADRAO) {
      this.inserir('perfis', { ...p, permissoes: JSON.stringify(p.permissoes), sistema: p.nome === 'Administrador' ? 1 : 0 });
    }
    for (const [nome, margem] of [['Rações', 2000], ['Medicamentos veterinários', 3500], ['Defensivos', 2000], ['Sementes', 2500], ['Adubos e fertilizantes', 1800], ['Ferramentas', 4000], ['Ferragens e cercas', 3500], ['Selaria', 4500], ['Pet', 4000], ['Irrigação', 3500], ['Jardinagem', 4000]] as const) {
      this.inserir('categorias', { nome, margem });
    }
    for (const [nome, tipo, grupo] of [
      ['Venda a prazo', 'receber', 'receita'], ['Outras receitas', 'receber', 'receita'],
      ['Compra de mercadorias', 'pagar', 'mercadoria'], ['Aluguel', 'pagar', 'despesa'], ['Energia, água e internet', 'pagar', 'despesa'],
      ['Salários e encargos', 'pagar', 'despesa'], ['Impostos', 'pagar', 'imposto'], ['Frete e combustível', 'pagar', 'despesa'],
      ['Contabilidade', 'pagar', 'despesa'], ['Manutenção', 'pagar', 'despesa'], ['Outras despesas', 'pagar', 'despesa'], ['Retirada do dono', 'pagar', 'retirada'],
    ]) this.inserir('categorias_fin', { nome, tipo, grupo });
    this.inserir('perfis_fiscais', { nome: 'Simples Nacional - tributado', cfop: '5102', cfop_fora: '6102', icms_cst: '102' });
    this.inserir('perfis_fiscais', { nome: 'Simples Nacional - com substituição tributária', cfop: '5405', cfop_fora: '6404', icms_cst: '500' });
    this.inserir('perfis_fiscais', { nome: 'Simples Nacional - isento/não tributado', cfop: '5102', cfop_fora: '6102', icms_cst: '400' });
  }

  /** Cópia íntegra do banco, segura com o sistema em uso. Mantém as mais recentes de cada tipo. */
  backup(dia: string, tipo = 'loja', manter = 30): string | null {
    if (!this.pasta) return null;
    const dir = path.join(this.pasta, 'backups');
    mkdirSync(dir, { recursive: true });
    const arq = path.join(dir, `${tipo}-${dia}.db`);
    if (existsSync(arq)) unlinkSync(arq);
    this.con.prepare('VACUUM INTO ?').run(arq);
    for (const v of readdirSync(dir).filter((f) => f.startsWith(`${tipo}-`) && f.endsWith('.db')).sort().slice(0, -manter)) unlinkSync(path.join(dir, v));
    return arq;
  }
  fechar() {
    this.cache.clear();
    this.con.close();
  }
}

/** Resumo de uma linha da trilha, junto com o da linha anterior. */
export const elo = (campos: unknown[]) => createHash('sha256').update(JSON.stringify(campos.map((x) => x ?? null))).digest('base64url').slice(0, 27);

export const normaliza = (...t: (string | null | undefined)[]) =>
  t.filter(Boolean).join(' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Monta "busca LIKE ? AND busca LIKE ?" para achar todas as palavras em qualquer ordem. */
export function filtroBusca(coluna: string, texto: string): { sql: string; args: string[] } {
  const p = normaliza(texto).split(' ').filter(Boolean).slice(0, 6);
  return { sql: p.map(() => `${coluna} LIKE ? ESCAPE '\\'`).join(' AND ') || '1=1', args: p.map((x) => `%${x.replace(/[\\%_]/g, (m) => `\\${m}`)}%`) };
}
