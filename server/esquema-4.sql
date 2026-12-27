-- Um produto, um estoque, vários jeitos de vender. O estoque fica na unidade do produto (KG);
-- a embalagem diz quanto contém (fator, em milésimos) e o próprio preço. Preço vazio: proporcional ao do produto.
CREATE TABLE produto_embalagens (
  id INTEGER PRIMARY KEY, produto_id INTEGER NOT NULL REFERENCES produtos(id) ON DELETE CASCADE, nome TEXT NOT NULL, unidade TEXT NOT NULL,
  fator INTEGER NOT NULL CHECK (fator > 0), preco INTEGER, ean TEXT, ativo INTEGER NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX ux_embalagens_ean ON produto_embalagens(ean) WHERE ean IS NOT NULL;
CREATE INDEX ix_embalagens_produto ON produto_embalagens(produto_id);

-- Em item vendido por embalagem, quantidade e custo4 continuam na unidade do produto (é o que sai do estoque);
-- preco e preco_tabela são de cada embalagem.
ALTER TABLE venda_itens ADD COLUMN embalagem_id INTEGER REFERENCES produto_embalagens(id);
ALTER TABLE venda_itens ADD COLUMN emb_nome TEXT;
ALTER TABLE venda_itens ADD COLUMN emb_unidade TEXT;
ALTER TABLE venda_itens ADD COLUMN emb_fator INTEGER;

-- Desconto acima do limite passa a ser só do Administrador: a permissão que liberava deixa de existir.
UPDATE perfis SET permissoes = (SELECT json_group_array(value) FROM json_each(permissoes) WHERE value <> 'vendas.desconto_livre');
UPDATE usuarios SET ajustes = json_object(
  'mais', json((SELECT json_group_array(value) FROM json_each(ajustes, '$.mais') WHERE value <> 'vendas.desconto_livre')),
  'menos', json((SELECT json_group_array(value) FROM json_each(ajustes, '$.menos') WHERE value <> 'vendas.desconto_livre'))) WHERE ajustes IS NOT NULL;
UPDATE usuarios SET ajustes = NULL WHERE json_array_length(ajustes, '$.mais') = 0 AND json_array_length(ajustes, '$.menos') = 0;

-- Meta de vendas por mês. Vale do mês informado em diante, até outra ser definida; zero encerra.
CREATE TABLE metas (
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE, mes TEXT NOT NULL, valor INTEGER NOT NULL CHECK (valor >= 0),
  PRIMARY KEY (usuario_id, mes)
) WITHOUT ROWID;
