/* Aviso de margem baixa ou de produto parado que alguém já viu e resolveu deixar como está por um tempo. */
CREATE TABLE avisos_dispensados (
  produto_id INTEGER NOT NULL REFERENCES produtos(id), tipo TEXT NOT NULL CHECK (tipo IN ('margem','parado')), ate TEXT NOT NULL, quando TEXT NOT NULL, usuario_id INTEGER REFERENCES usuarios(id),
  PRIMARY KEY (produto_id, tipo)
);
