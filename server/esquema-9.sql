/* Venda feita sem nenhum caixa aberto: fica marcada até o próximo caixa que abrir. Venda antiga sem caixa não é tocada. */
ALTER TABLE vendas ADD COLUMN espera_caixa INTEGER NOT NULL DEFAULT 0;

/* Motivo escrito para cada diferença de estoque e a avaliação dele. Não se apaga: um motivo novo entra embaixo do anterior. */
CREATE TABLE conferencia_motivos (
  id INTEGER PRIMARY KEY, conferencia_id INTEGER NOT NULL REFERENCES conferencias(id), quando TEXT NOT NULL, usuario_id INTEGER REFERENCES usuarios(id),
  texto TEXT NOT NULL, avaliacao TEXT NOT NULL CHECK (avaliacao IN ('combina','duvida','nao_combina')), explicacao TEXT NOT NULL, causa TEXT, verificar TEXT, por_ia INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX ix_motivos_conferencia ON conferencia_motivos(conferencia_id);
CREATE TRIGGER tv_motivos_d BEFORE DELETE ON conferencia_motivos WHEN NOT liberado() BEGIN SELECT RAISE(ABORT, 'Registro protegido: não pode ser alterado nem apagado.'); END;
CREATE TRIGGER tv_motivos_u BEFORE UPDATE ON conferencia_motivos WHEN NOT liberado() BEGIN SELECT RAISE(ABORT, 'Registro protegido: não pode ser alterado nem apagado.'); END;

/* Toda mudança de limite de crédito, com o motivo. */
CREATE TABLE limites (
  id INTEGER PRIMARY KEY, cliente_id INTEGER NOT NULL REFERENCES clientes(id), quando TEXT NOT NULL, de INTEGER NOT NULL, para INTEGER NOT NULL,
  motivo TEXT NOT NULL, sozinho INTEGER NOT NULL DEFAULT 0, usuario_id INTEGER REFERENCES usuarios(id)
);
CREATE INDEX ix_limites_cliente ON limites(cliente_id, id);

/* O que o caixa marcou em cada forma de pagamento ao conferir. */
CREATE TABLE caixa_checklist (
  conferencia_id INTEGER NOT NULL REFERENCES caixa_conferencias(id), forma TEXT NOT NULL, bateu INTEGER NOT NULL, obs TEXT, quando TEXT NOT NULL, usuario_id INTEGER REFERENCES usuarios(id),
  PRIMARY KEY (conferencia_id, forma)
);

/* Conciliação bancária */
CREATE TABLE extratos (
  id INTEGER PRIMARY KEY, conta TEXT NOT NULL, arquivo TEXT NOT NULL, de TEXT NOT NULL, ate TEXT NOT NULL, saldo INTEGER, importado_em TEXT NOT NULL, usuario_id INTEGER REFERENCES usuarios(id)
);
CREATE TABLE extrato_linhas (
  id INTEGER PRIMARY KEY, extrato_id INTEGER NOT NULL REFERENCES extratos(id), conta TEXT NOT NULL, chave TEXT NOT NULL, data TEXT NOT NULL, valor INTEGER NOT NULL, descricao TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta','conciliada','ignorada')), obs TEXT, quando TEXT, usuario_id INTEGER REFERENCES usuarios(id),
  UNIQUE (conta, chave)
);
CREATE INDEX ix_extrato_linhas ON extrato_linhas(data, status);
/* `ref` diz o lançamento do sistema: venda:12, recebimento:3, baixa:8, sangria:5, cartao:2027-01-05/debito. Cada um só casa uma vez. */
CREATE TABLE conciliacoes (linha_id INTEGER NOT NULL REFERENCES extrato_linhas(id), ref TEXT NOT NULL UNIQUE, valor INTEGER NOT NULL);
CREATE INDEX ix_conciliacoes_linha ON conciliacoes(linha_id);
