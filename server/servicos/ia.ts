import type { ZodType } from 'zod';
import type { Banco } from '../banco.ts';
import { lerConfig } from '../config.ts';
import { Erro } from '../nucleo.ts';

/** Foto exige boa leitura; avaliar um texto curto, não. */
export const MODELOS = { foto: 'claude-sonnet-5-6', texto: 'claude-haiku-5-5' } as const;
type Parte = { type: 'text'; text: string } | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } };
type Pedido<T> = { modelo: keyof typeof MODELOS; sistema: string; conteudo: Parte[]; esquema: object; valida: ZodType<T>; exemplo: () => T };

/** Inteligência artificial (Claude, da Anthropic). Só ajuda a ler e a avaliar: nada é gravado sem uma pessoa conferir. */
export class IA {
  bd: Banco;
  buscar: typeof fetch;
  constructor(bd: Banco, buscar: typeof fetch = fetch) { this.bd = bd; this.buscar = buscar; }
  get modo() { const c = lerConfig(this.bd).ia; return c.provedor === 'claude' && !c.token ? 'nenhum' : c.provedor; }

  async pedir<T>(p: Pedido<T>): Promise<T> {
    if (this.modo === 'nenhum') throw new Erro('Cadastre a chave da inteligência artificial em Configurações, Inteligência artificial.', 422, 'IA_DESLIGADA');
    if (this.modo === 'teste') return p.exemplo();
    const corpo = { model: MODELOS[p.modelo], max_tokens: p.modelo === 'foto' ? 16_000 : 2_000, system: p.sistema, messages: [{ role: 'user', content: p.conteudo }], output_config: { format: { type: 'json_schema', schema: p.esquema } } };
    // Em casos raros a resposta vem fora do formato: vale uma segunda tentativa.
    for (let vez = 0; vez < 2; vez++) {
      const j = await this.chamar(corpo);
      if (j.stop_reason === 'refusal') throw new Erro('A inteligência artificial não quis responder a este pedido.', 422, 'IA');
      if (j.stop_reason === 'max_tokens') throw new Erro('A nota é grande demais para ler de uma vez. Mande menos páginas por vez ou use o XML.', 422, 'IA');
      const texto = (j.content ?? []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('');
      try {
        const r = p.valida.safeParse(JSON.parse(texto));
        if (r.success) return r.data;
      } catch { /* não veio JSON */ }
    }
    throw new Erro('A inteligência artificial respondeu de um jeito que o sistema não entendeu. Tente de novo.', 422, 'IA');
  }
  private async chamar(corpo: object): Promise<any> {
    const token = lerConfig(this.bd).ia.token;
    let r: Response;
    try {
      r = await this.buscar('https://api.anthropic.com/v1/messages', { method: 'POST', signal: AbortSignal.timeout(120_000), headers: { 'content-type': 'application/json', 'x-api-key': token, 'anthropic-version': '2023-06-01' }, body: JSON.stringify(corpo) });
    } catch {
      throw new Erro('Sem conexão com a inteligência artificial. Confira a internet.', 503, 'IA');
    }
    const j: any = await r.json().catch(() => ({}));
    if (r.ok) return j;
    if (r.status === 401 || r.status === 403) throw new Erro('A chave da inteligência artificial foi recusada. Confira em Configurações.', 422, 'IA');
    if (r.status === 429 || r.status >= 500) throw new Erro('A inteligência artificial está ocupada agora. Tente de novo em um minuto.', 503, 'IA');
    throw new Erro(`A inteligência artificial recusou o pedido: ${String(j.error?.message ?? r.status).slice(0, 200)}`, 422, 'IA');
  }
}
export const foto = (dataUrl: string): Parte => {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(dataUrl);
  if (!m) throw new Erro('Use fotos em JPG ou PNG.');
  return { type: 'image', source: { type: 'base64', media_type: m[1]!, data: m[2]! } };
};
