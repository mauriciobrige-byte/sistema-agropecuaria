/* Código de cada pessoa, permissões individuais e conferência de estoque. */
ALTER TABLE usuarios ADD COLUMN codigo INTEGER;
ALTER TABLE usuarios ADD COLUMN ajustes TEXT; -- {"mais":[],"menos":[]}: o que muda em relação ao perfil
/* Quem já entrava com um número continua com ele; os demais recebem 101, 102... */
UPDATE usuarios SET codigo = CAST(login AS INTEGER) WHERE login NOT GLOB '*[^0-9]*' AND login NOT LIKE '0%' AND length(login) BETWEEN 1 AND 6;
WITH n AS (SELECT id, ROW_NUMBER() OVER (ORDER BY id) + (SELECT MAX(100, COALESCE(MAX(codigo), 100)) FROM usuarios) AS novo FROM usuarios WHERE codigo IS NULL)
UPDATE usuarios SET codigo = n.novo FROM n WHERE n.id = usuarios.id;
CREATE UNIQUE INDEX ux_usuarios_codigo ON usuarios(codigo);

/* Permissões novas vão só para quem já fazia o trabalho correspondente. */
UPDATE perfis SET permissoes = json_insert(permissoes, '$[#]', 'clientes.ver_fiado') WHERE permissoes NOT LIKE '%"clientes.ver_fiado"%' AND permissoes LIKE '%"clientes.ver"%' AND (permissoes LIKE '%"vendas.prazo"%' OR permissoes LIKE '%"clientes.receber"%' OR permissoes LIKE '%"clientes.limite"%');
UPDATE perfis SET permissoes = json_insert(permissoes, '$[#]', 'estoque.divergencias') WHERE permissoes NOT LIKE '%"estoque.divergencias"%' AND permissoes LIKE '%"estoque.inventario"%' AND permissoes LIKE '%"relatorios.ver"%';
UPDATE perfis SET permissoes = json_insert(permissoes, '$[#]', 'config.backup') WHERE permissoes NOT LIKE '%"config.backup"%' AND sistema = 1;

CREATE TABLE conferencias (
  id INTEGER PRIMARY KEY, produto_id INTEGER NOT NULL REFERENCES produtos(id), motivo TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pendente', -- pendente, recontar, analise | conferido, acertado, mantido, retirado
  criada_em TEXT NOT NULL, criada_por INTEGER REFERENCES usuarios(id), fechada_em TEXT, fechada_por INTEGER REFERENCES usuarios(id),
  diferenca INTEGER, valor INTEGER, causa TEXT, obs TEXT
);
CREATE UNIQUE INDEX ux_conferencia_viva ON conferencias(produto_id) WHERE status IN ('pendente','recontar','analise');
CREATE INDEX ix_conferencias_fechada ON conferencias(fechada_em);
CREATE TABLE conferencia_contagens (
  id INTEGER PRIMARY KEY, conferencia_id INTEGER NOT NULL REFERENCES conferencias(id), produto_id INTEGER NOT NULL REFERENCES produtos(id),
  contado INTEGER NOT NULL, sistema INTEGER NOT NULL, custo4 INTEGER NOT NULL, movimento_id INTEGER NOT NULL DEFAULT 0,
  quando TEXT NOT NULL, usuario_id INTEGER REFERENCES usuarios(id)
);
CREATE INDEX ix_contagens_produto ON conferencia_contagens(produto_id, id);
