-- Cadastros repetidos juntados: o antigo fica só como apelido (código e código de barras) do que sobrou.
-- unido_fator: quanto do produto que ficou cabe em 1 do antigo, em milésimos.
ALTER TABLE produtos ADD COLUMN unido_id INTEGER REFERENCES produtos(id);
ALTER TABLE produtos ADD COLUMN unido_fator INTEGER;
CREATE INDEX ix_produtos_unido ON produtos(unido_id) WHERE unido_id IS NOT NULL;
