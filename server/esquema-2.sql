/* Boletos, notas de despesa, nota sem venda, lista de pedidos e comissão gravada em cada venda. */
CREATE TABLE boletos (
  id INTEGER PRIMARY KEY, titulo_id INTEGER NOT NULL REFERENCES titulos(id), cliente_id INTEGER NOT NULL REFERENCES clientes(id),
  ref TEXT NOT NULL UNIQUE, provedor TEXT NOT NULL, ambiente TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pendente',
  principal INTEGER NOT NULL, valor INTEGER NOT NULL, vencimento TEXT NOT NULL, multa INTEGER NOT NULL DEFAULT 0, juros_mes INTEGER NOT NULL DEFAULT 0,
  externo TEXT, nosso_numero TEXT, linha TEXT, url_pdf TEXT, mensagem TEXT, tentativas INTEGER NOT NULL DEFAULT 0, consultado_em TEXT,
  criado_em TEXT NOT NULL, registrado_em TEXT, pago_em TEXT, valor_pago INTEGER, excedente INTEGER NOT NULL DEFAULT 0, cancelado_em TEXT,
  usuario_id INTEGER REFERENCES usuarios(id)
);
CREATE UNIQUE INDEX ux_boleto_vivo ON boletos(titulo_id) WHERE status IN ('pendente','registrado','recusado','cancelando');
CREATE INDEX ix_boletos_status ON boletos(status, vencimento);
CREATE INDEX ix_boletos_cliente ON boletos(cliente_id);

ALTER TABLE titulos ADD COLUMN codigo_barras TEXT;

ALTER TABLE compras ADD COLUMN tipo TEXT NOT NULL DEFAULT 'mercadoria';
ALTER TABLE compras ADD COLUMN categoria_id INTEGER REFERENCES categorias_fin(id);

ALTER TABLE fornecedores ADD COLUMN cep TEXT;
ALTER TABLE fornecedores ADD COLUMN logradouro TEXT;
ALTER TABLE fornecedores ADD COLUMN numero TEXT;
ALTER TABLE fornecedores ADD COLUMN bairro TEXT;

ALTER TABLE notas ADD COLUMN dados TEXT;
ALTER TABLE notas ADD COLUMN destinatario TEXT;

CREATE TABLE pedidos_estoque (
  id INTEGER PRIMARY KEY, produto_id INTEGER NOT NULL REFERENCES produtos(id), quantidade INTEGER NOT NULL DEFAULT 0, urgente INTEGER NOT NULL DEFAULT 0, obs TEXT,
  status TEXT NOT NULL DEFAULT 'sinalizado', criado_em TEXT NOT NULL, usuario_id INTEGER REFERENCES usuarios(id),
  pedido_em TEXT, pedido_por INTEGER REFERENCES usuarios(id), fechado_em TEXT
);
CREATE UNIQUE INDEX ux_pedido_vivo ON pedidos_estoque(produto_id) WHERE status IN ('sinalizado','pedido');

ALTER TABLE vendas ADD COLUMN comissao_pct INTEGER;
UPDATE vendas SET comissao_pct = (SELECT comissao FROM usuarios u WHERE u.id = vendas.vendedor_id);
CREATE INDEX ix_vendas_vendedor ON vendas(vendedor_id, concluida_em);

/* Quem vende precisa conseguir concluir a venda no próprio acesso. */
UPDATE perfis SET permissoes = json_insert(permissoes, '$[#]', 'caixa.operar') WHERE nome = 'Vendedor' AND permissoes NOT LIKE '%"caixa.operar"%';
