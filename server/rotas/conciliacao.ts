import { z } from 'zod';
import type { Rotas } from '../app.ts';
import * as k from '../servicos/conciliacao.ts';
import { lerNota } from '../config.ts';
import { naoAchou } from '../nucleo.ts';
import { curto, int, periodo } from './comum.ts';

export function rotasConciliacao({ bd, rota }: Rotas) {
  /** Só na loja fictícia, para experimentar a página sem um banco de verdade. */
  rota('GET', '/conciliacao/exemplo', 'financeiro.ver', ({ res }) => {
    if (!lerNota(bd, 'loja_ficticia')) throw naoAchou('Extrato');
    return res.header('content-type', 'application/x-ofx').header('content-disposition', 'attachment; filename="extrato-de-exemplo.ofx"').send(k.extratoExemplo(bd));
  });
  rota('GET', '/conciliacao', 'financeiro.ver', ({ c, q }) => { const p = periodo(q); return k.painelConciliacao(c, q.conta || null, p.de, p.ate); });
  rota('POST', '/conciliacao/importar', 'financeiro.editar', ({ c, corpo }) => k.importar(c, corpo), z.object({ texto: z.string().min(20, 'o arquivo está vazio').max(10_000_000), arquivo: z.string().max(300), conta: curto.nullish() }));
  rota('POST', '/conciliacao/certas', 'financeiro.editar', ({ c, corpo }) => k.conciliarCertas(c, corpo.conta, corpo.de, corpo.ate), z.object({ conta: z.string(), de: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), ate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }));
  rota('GET', '/conciliacao/:id/opcoes', 'financeiro.editar', ({ c, id }) => k.opcoes(c, id));
  rota('POST', '/conciliacao/:id/casar', 'financeiro.editar', ({ c, id, corpo }) => k.conciliar(c, id, corpo.refs), z.object({ refs: z.array(z.string().max(60)).min(1, 'escolha o lançamento').max(200) }));
  rota('POST', '/conciliacao/:id/baixar', 'financeiro.editar', ({ c, id, corpo }) => k.baixarConta(c, id, corpo.titulo_id), z.object({ titulo_id: int }));
  rota('POST', '/conciliacao/:id/lancar', 'financeiro.editar', ({ c, id, corpo }) => k.lancarNovo(c, id, corpo), z.object({ descricao: curto.min(3, 'diga o que é'), categoria_id: int }));
  rota('POST', '/conciliacao/:id/ignorar', 'financeiro.editar', ({ c, id, corpo }) => k.ignorar(c, id, corpo.motivo), z.object({ motivo: curto.min(5, 'explique o motivo') }));
  rota('POST', '/conciliacao/:id/desfazer', 'financeiro.editar', ({ c, id }) => k.desfazer(c, id));
}
