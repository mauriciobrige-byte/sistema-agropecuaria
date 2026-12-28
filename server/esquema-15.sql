/* Hora em que cada pessoa quer ser lembrada de enviar os boletos do dia para pagamento. */
CREATE TABLE lembretes_boletos (
  usuario_id INTEGER PRIMARY KEY REFERENCES usuarios(id), hora TEXT NOT NULL, feito_em TEXT, adiado_ate TEXT
);
