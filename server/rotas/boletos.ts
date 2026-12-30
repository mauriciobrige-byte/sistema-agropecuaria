import { z } from 'zod';
import type { Rotas } from '../app.ts';
import { filtroBusca } from '../banco.ts';
import { estadoAsaas, semConfirmar } from '../servicos/boletos.ts';
import { lerConfig } from '../config.ts';
import { hoje, naoAchou } from '../nucleo.ts';
import { data, int, periodo } from './comum.ts';

export function rotasBoletos({ bd, rota, boletos }: Rotas) {
  const CAMPOS = `b.*, t.descricao, t.parcela, t.venda_id, c.nome AS cliente, c.telefone, c.doc`;
  const DE = 'FROM boletos b JOIN titulos t ON t.id = b.titulo_id JOIN clientes c ON c.id = b.cliente_id';
  rota('GET', '/boletos', 'clientes.receber', ({ q }) => {
    boletos.conferirContas();
    const onde: string[] = [];
    const args: (string | number)[] = [];
    if (q.situacao === 'pagos') { const p = periodo(q); onde.push(`b.status = 'pago' AND b.pago_em BETWEEN ? AND ?`); args.push(p.de, p.ate); }
    else if (q.situacao === 'cancelados') onde.push(`b.status = 'cancelado'`);
    else if (q.situacao === 'vencidos') { onde.push(`b.status = 'registrado' AND b.vencimento < ?`); args.push(hoje()); }
    else onde.push(`b.status IN ('pendente','registrado','recusado','cancelando')`);
    if (q.venda) { onde.length = 0; args.length = 0; onde.push(`t.venda_id = ? AND b.status <> 'cancelado'`); args.push(Number(q.venda)); }
    if (q.cliente) { onde.push('b.cliente_id = ?'); args.push(Number(q.cliente)); }
    if (q.q) { const f = filtroBusca(`c.busca || ' ' || LOWER(t.descricao)`, q.q); onde.push(f.sql); args.push(...f.args); }
    return bd.todos(`SELECT ${CAMPOS} ${DE} WHERE ${onde.join(' AND ')} ORDER BY ${q.situacao === 'pagos' ? 'b.pago_em DESC' : 'b.vencimento'}, b.id LIMIT 500`, ...args);
  });
  /** Se a baixa automática está funcionando. */
  const estado = () => ({ ligado: lerConfig(bd).boletos.provedor === 'asaas', ...estadoAsaas(bd), sem_confirmar: semConfirmar(bd) });
  rota('GET', '/boletos/estado', 'clientes.receber', estado);
  rota('POST', '/boletos/conferir', 'clientes.receber', async () => ({ baixados: await boletos.conferirPagos(), ...estado() }));
  rota('POST', '/boletos/testar-chave', 'config.gerir', () => boletos.testarChave());
  /** Contas de clientes em aberto que ainda não têm boleto. */
  rota('GET', '/boletos/a-emitir', 'clientes.receber', ({ q }) => {
    const f = filtroBusca('c.busca', q.q ?? '');
    return bd.todos(`SELECT t.id, t.descricao, t.parcela, t.vencimento, t.valor - t.pago AS saldo, t.cliente_id, c.nome AS cliente, c.doc FROM titulos t JOIN clientes c ON c.id = t.cliente_id
      WHERE t.tipo = 'receber' AND t.status = 'aberto' ${q.venda ? 'AND t.venda_id = ?' : ''} ${q.cliente ? 'AND t.cliente_id = ?' : ''} AND NOT EXISTS (SELECT 1 FROM boletos b WHERE b.titulo_id = t.id AND b.status IN ('pendente','registrado','recusado','cancelando')) AND ${f.sql} ORDER BY t.vencimento, t.id LIMIT 300`, ...(q.venda ? [Number(q.venda)] : []), ...(q.cliente ? [Number(q.cliente)] : []), ...f.args);
  });
  rota('GET', '/boletos/:id', 'clientes.receber', ({ id }) => {
    const b = bd.um(`SELECT ${CAMPOS}, c.logradouro, c.numero, c.bairro, c.municipio, c.uf, c.cep ${DE} WHERE b.id = ?`, id);
    if (!b) throw naoAchou('Boleto');
    return b;
  });
  rota('POST', '/boletos', 'clientes.receber', async ({ c, corpo }) => {
    const ids = boletos.criar(c, corpo.titulos, corpo.vencimento ?? undefined);
    const r = [];
    for (const id of ids) r.push(await boletos.processar(id));
    return r.map((b) => ({ id: b.id, status: b.status, mensagem: b.mensagem }));
  }, z.object({ titulos: z.array(int).min(1, 'escolha pelo menos uma conta').max(60), vencimento: data.nullish() }));
  rota('POST', '/boletos/:id/conferir', 'clientes.receber', async ({ id }) => {
    const b = await boletos.processar(id);
    return { id, status: b.status, mensagem: b.mensagem, manual: !!b.manual_em && !b.confirmado_em };
  });
  rota('POST', '/boletos/:id/cancelar', 'financeiro.editar', async ({ c, id }) => {
    const b = await boletos.cancelar(c, id);
    return { id, status: b.status, mensagem: b.mensagem };
  });
  rota('POST', '/boletos/:id/baixar', 'clientes.receber', async ({ c, id, corpo }) => {
    const b = await boletos.baixarManual(c, id, corpo);
    return { id, status: b.status, manual: !!b.manual_em && !b.confirmado_em };
  }, z.object({ valor: int.min(1, 'informe o valor pago'), data }));
  rota('POST', '/boletos/:id/desfazer-baixa', 'financeiro.editar', ({ c, id }) => { boletos.desfazerManual(c, id); });
  rota('POST', '/boletos/:id/simular-pagamento', 'financeiro.editar', ({ c, id }) => boletos.simularPagamento(c, id));
}
