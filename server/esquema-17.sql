/* Acerto com os funcionários pelo que foi recebido: quando um pagamento foi desfeito, e quanto deixou de ser (ou passou a ser) à vista ao trocar a forma de pagamento. */
ALTER TABLE baixas ADD COLUMN estornada_em TEXT;
CREATE TABLE venda_trocas (
  id INTEGER PRIMARY KEY, venda_id INTEGER NOT NULL REFERENCES vendas(id), quando TEXT NOT NULL, diferenca INTEGER NOT NULL
);
CREATE INDEX ix_trocas_venda ON venda_trocas(venda_id);
CREATE INDEX IF NOT EXISTS ix_titulos_venda ON titulos(venda_id);
CREATE INDEX IF NOT EXISTS ix_devolucoes_venda ON devolucoes(venda_id);
CREATE TRIGGER tv_venda_trocas_d BEFORE DELETE ON venda_trocas WHEN NOT liberado() BEGIN SELECT RAISE(ABORT, 'Registro protegido: não pode ser alterado nem apagado.'); END;
CREATE TRIGGER tv_venda_trocas_u BEFORE UPDATE ON venda_trocas WHEN NOT liberado() BEGIN SELECT RAISE(ABORT, 'Registro protegido: não pode ser alterado nem apagado.'); END;
