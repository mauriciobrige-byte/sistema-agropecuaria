/* Mercadoria só entra no estoque depois de autorizada. Quem não autoriza manda a nota para esta fila. */
CREATE TABLE compras_pendentes (
  id INTEGER PRIMARY KEY, criada_em TEXT NOT NULL, usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  status TEXT NOT NULL DEFAULT 'esperando' CHECK (status IN ('esperando','recusada','autorizada','descartada')),
  numero TEXT, fornecedor TEXT NOT NULL, chave TEXT, itens INTEGER NOT NULL, total INTEGER NOT NULL,
  tela TEXT, fotos TEXT, decidida_em TEXT, decidida_por INTEGER REFERENCES usuarios(id), motivo TEXT, compra_id INTEGER REFERENCES compras(id)
);
CREATE INDEX ix_compras_pendentes ON compras_pendentes(status);
CREATE TRIGGER tv_compras_pendentes_d BEFORE DELETE ON compras_pendentes WHEN NOT liberado() BEGIN SELECT RAISE(ABORT, 'Registro protegido: não pode ser alterado nem apagado.'); END;
UPDATE perfis SET permissoes = json_insert(permissoes, '$[#]', 'compras.autorizar') WHERE permissoes NOT LIKE '%"compras.autorizar"%' AND (sistema = 1 OR (permissoes LIKE '%"compras.gerir"%' AND permissoes LIKE '%"estoque.divergencias"%'));

/* Sobrou muito: o que quem contou respondeu sobre nota que falta lançar (sim, nao, nao_sei). */
ALTER TABLE conferencia_motivos ADD COLUMN nota TEXT;
