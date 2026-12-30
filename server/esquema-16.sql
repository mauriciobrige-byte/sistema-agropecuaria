/* Baixa de boleto feita à mão, com o comprovante do cliente, até o Asaas confirmar. E boleto apagado direto no site do Asaas, que não deve nascer de novo. */
ALTER TABLE boletos ADD COLUMN manual_em TEXT;
ALTER TABLE boletos ADD COLUMN manual_por INTEGER REFERENCES usuarios(id);
ALTER TABLE boletos ADD COLUMN confirmado_em TEXT;
ALTER TABLE boletos ADD COLUMN apagado_fora INTEGER NOT NULL DEFAULT 0;
