/* Entrada com ou sem nota fiscal, dito por quem lançou. */
ALTER TABLE compras ADD COLUMN sem_nota INTEGER NOT NULL DEFAULT 0;
/* Valor da mercadoria como veio na nota e o que foi somado a ela (IPI, ST, frete da nota). Serve para a nota de devolução. Vazio nas entradas antigas. */
ALTER TABLE compra_itens ADD COLUMN valor INTEGER;
ALTER TABLE compra_itens ADD COLUMN outras INTEGER;
