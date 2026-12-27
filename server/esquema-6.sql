/* Venda aceita pelo caixa, cancelamento identificado e conferência parcial do caixa. */
ALTER TABLE vendas ADD COLUMN aceita_por INTEGER REFERENCES usuarios(id);
ALTER TABLE vendas ADD COLUMN cancelada_por INTEGER REFERENCES usuarios(id);
ALTER TABLE vendas ADD COLUMN pedido TEXT; -- enquanto espera o caixa: forma de pagamento combinada, receitas e documento da nota
UPDATE vendas SET cancelada_por = (SELECT a.usuario_id FROM auditoria a WHERE a.acao = 'venda.cancelamento' AND a.entidade_id = vendas.id ORDER BY a.id DESC LIMIT 1) WHERE status = 'cancelada';
CREATE INDEX ix_vendas_cancelada ON vendas(cancelada_em) WHERE cancelada_em IS NOT NULL;

/* O relatório fica guardado como estava na hora: um cancelamento feito depois não muda a folha já conferida. */
CREATE TABLE caixa_conferencias (
  id INTEGER PRIMARY KEY, caixa_id INTEGER NOT NULL REFERENCES caixas(id), tipo TEXT NOT NULL CHECK (tipo IN ('parcial','fechamento')),
  quando TEXT NOT NULL, usuario_id INTEGER REFERENCES usuarios(id), contagem TEXT NOT NULL, esperado TEXT NOT NULL, diferenca INTEGER NOT NULL, obs TEXT, relatorio TEXT NOT NULL
);
CREATE INDEX ix_conferencias_caixa ON caixa_conferencias(caixa_id);

/* Quem é caixa (opera a gaveta e recebe de clientes) aceita as vendas e cancela as erradas. */
UPDATE perfis SET permissoes = json_insert(permissoes, '$[#]', 'vendas.aceitar') WHERE permissoes NOT LIKE '%"vendas.aceitar"%' AND (sistema = 1 OR (permissoes LIKE '%"caixa.operar"%' AND permissoes LIKE '%"clientes.receber"%'));
UPDATE perfis SET permissoes = json_insert(permissoes, '$[#]', 'vendas.cancelar') WHERE permissoes NOT LIKE '%"vendas.cancelar"%' AND permissoes LIKE '%"caixa.operar"%' AND permissoes LIKE '%"clientes.receber"%';
UPDATE perfis SET permissoes = json_insert(permissoes, '$[#]', 'dados.exportar') WHERE permissoes NOT LIKE '%"dados.exportar"%' AND (sistema = 1 OR permissoes LIKE '%"financeiro.editar"%');

/* Conversa entre o caixa e cada vendedor. `respondida` apaga o aviso em destaque do outro lado. */
CREATE TABLE mensagens (
  id INTEGER PRIMARY KEY, vendedor_id INTEGER NOT NULL REFERENCES usuarios(id), do_caixa INTEGER NOT NULL, autor_id INTEGER NOT NULL REFERENCES usuarios(id),
  texto TEXT NOT NULL, venda_id INTEGER REFERENCES vendas(id), quando TEXT NOT NULL, lida_em TEXT, respondida INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX ix_mensagens_vendedor ON mensagens(vendedor_id, id);
CREATE INDEX ix_mensagens_pendentes ON mensagens(vendedor_id) WHERE respondida = 0;
