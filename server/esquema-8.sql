/* Fila do caixa pela hora do envio, e venda a prazo sempre com boleto. */
ALTER TABLE vendas ADD COLUMN enviada_em TEXT;
UPDATE vendas SET enviada_em = criado_em WHERE status IN ('aguardando','recusada');
CREATE INDEX ix_vendas_fila ON vendas(enviada_em) WHERE status = 'aguardando';
-- 'boleto' ou 'carteira': contas de venda que precisam ter um boleto vivo enquanto estiverem em aberto. As antigas ficam como estão.
ALTER TABLE titulos ADD COLUMN forma TEXT;
-- Boleto que alguém cancelou de propósito não é gerado de novo sozinho.
ALTER TABLE boletos ADD COLUMN cancelado_por INTEGER REFERENCES usuarios(id);
/* Nota fiscal como padrão em toda venda, e o que ficou por acertar com o contador. */
UPDATE config SET valor = json_set(valor, '$.emitir_nfce_auto', json('true')) WHERE chave = 'fiscal';
-- 'cancelada': a venda foi desfeita e a SEFAZ não aceitou cancelar a nota. 'pagamento': a forma de receber mudou depois da nota.
ALTER TABLE notas ADD COLUMN pendencia TEXT;
ALTER TABLE notas ADD COLUMN tributos TEXT;
/* Reforma tributária: classificação do IBS e da CBS por produto. Vazio: vale a do grupo, ou a tributação cheia. */
ALTER TABLE produtos ADD COLUMN ibscbs_classificacao TEXT;
ALTER TABLE clientes ADD COLUMN produtor_adiado INTEGER NOT NULL DEFAULT 0;

/* Mensagem direta de uma pessoa para outra. A conversa de cada vendedor com o caixa continua em "mensagens". */
CREATE TABLE recados (
  id INTEGER PRIMARY KEY, de_id INTEGER NOT NULL REFERENCES usuarios(id), para_id INTEGER NOT NULL REFERENCES usuarios(id),
  texto TEXT NOT NULL, quando TEXT NOT NULL, lida_em TEXT, respondida INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX ix_recados_par ON recados(de_id, para_id, id);
CREATE INDEX ix_recados_pendentes ON recados(para_id) WHERE respondida = 0;
CREATE TRIGGER tr_prod_indicacao AFTER UPDATE OF indicacao ON produtos WHEN trilhar() AND NEW.indicacao IS NOT OLD.indicacao BEGIN
  INSERT INTO trilha (quando, area, acao, produto_id, texto, usuario_id, autorizador_id) VALUES (agora(), 'estoque', 'produto.indicacao', NEW.id, NEW.indicacao, quem(), autorizou());
END;
/* Quem está no caixa cadastra os boletos das empresas e paga os do dia, sem ver o resto do financeiro. */
UPDATE perfis SET permissoes = json_insert(permissoes, '$[#]', 'contas.boletos') WHERE (nome = 'Caixa' OR permissoes LIKE '%financeiro.editar%') AND permissoes NOT LIKE '%contas.boletos%';
