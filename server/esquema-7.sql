/* Trilha de segurança: o próprio banco anota toda mudança em caixa, estoque e preço, com quem fez e quem liberou.
   Cada linha leva um elo calculado a partir da anterior: apagar ou trocar uma delas quebra a corrente.
   As funções quem(), autorizou(), agora(), trilhar(), liberado(), em_movimento() e elo() vêm de banco.ts:
   um programa de fora não as tem e, por isso, não consegue gravar nestas tabelas. */
CREATE TABLE trilha (
  id INTEGER PRIMARY KEY AUTOINCREMENT, quando TEXT NOT NULL, area TEXT NOT NULL CHECK (area IN ('caixa','estoque')), acao TEXT NOT NULL,
  produto_id INTEGER, caixa_id INTEGER, ref_tipo TEXT, ref_id INTEGER, de INTEGER, para INTEGER, valor INTEGER, forma TEXT, texto TEXT,
  usuario_id INTEGER, autorizador_id INTEGER, elo TEXT
);
CREATE INDEX ix_trilha_quando ON trilha(quando);
CREATE INDEX ix_trilha_produto ON trilha(produto_id) WHERE produto_id IS NOT NULL;
CREATE TRIGGER tr_trilha_elo AFTER INSERT ON trilha BEGIN
  UPDATE trilha SET elo = elo((SELECT t.elo FROM trilha t WHERE t.id = NEW.id - 1), NEW.id, NEW.quando, NEW.area, NEW.acao, NEW.produto_id, NEW.caixa_id, NEW.ref_tipo, NEW.ref_id, NEW.de, NEW.para, NEW.valor, NEW.forma, NEW.texto, NEW.usuario_id, NEW.autorizador_id) WHERE id = NEW.id;
END;

/* ---------- Estoque ---------- */
CREATE TRIGGER tr_mov AFTER INSERT ON movimentos WHEN trilhar() BEGIN
  INSERT INTO trilha (quando, area, acao, produto_id, caixa_id, ref_tipo, ref_id, de, para, valor, forma, texto, usuario_id, autorizador_id) VALUES (agora(), 'estoque', 'mov.' || NEW.tipo, NEW.produto_id, NULL, NEW.ref_tipo, NEW.ref_id, NEW.saldo - NEW.quantidade, NEW.saldo, NEW.quantidade, NULL, NEW.obs, COALESCE(NEW.usuario_id, quem()), autorizou());
END;
CREATE TRIGGER tr_prod_novo AFTER INSERT ON produtos WHEN trilhar() BEGIN
  INSERT INTO trilha (quando, area, acao, produto_id, caixa_id, ref_tipo, ref_id, de, para, valor, forma, texto, usuario_id, autorizador_id) VALUES (agora(), 'estoque', 'produto.novo', NEW.id, NULL, NULL, NULL, NULL, NEW.preco, NULL, NULL, NULL, quem(), autorizou());
END;
CREATE TRIGGER tr_prod_preco AFTER UPDATE OF preco ON produtos WHEN trilhar() AND NEW.preco IS NOT OLD.preco BEGIN
  INSERT INTO trilha (quando, area, acao, produto_id, caixa_id, ref_tipo, ref_id, de, para, valor, forma, texto, usuario_id, autorizador_id) VALUES (agora(), 'estoque', 'produto.preco', NEW.id, NULL, NULL, NULL, OLD.preco, NEW.preco, NULL, NULL, NULL, quem(), autorizou());
END;
CREATE TRIGGER tr_prod_preco_atacado AFTER UPDATE OF preco_atacado ON produtos WHEN trilhar() AND NEW.preco_atacado IS NOT OLD.preco_atacado BEGIN
  INSERT INTO trilha (quando, area, acao, produto_id, caixa_id, ref_tipo, ref_id, de, para, valor, forma, texto, usuario_id, autorizador_id) VALUES (agora(), 'estoque', 'produto.atacado', NEW.id, NULL, NULL, NULL, OLD.preco_atacado, NEW.preco_atacado, NULL, NULL, NULL, quem(), autorizou());
END;
CREATE TRIGGER tr_prod_custo4 AFTER UPDATE OF custo4 ON produtos WHEN trilhar() AND NEW.custo4 IS NOT OLD.custo4 BEGIN
  INSERT INTO trilha (quando, area, acao, produto_id, caixa_id, ref_tipo, ref_id, de, para, valor, forma, texto, usuario_id, autorizador_id) VALUES (agora(), 'estoque', 'produto.custo', NEW.id, NULL, NULL, NULL, OLD.custo4, NEW.custo4, NULL, NULL, NULL, quem(), autorizou());
END;
CREATE TRIGGER tr_prod_estoque_min AFTER UPDATE OF estoque_min ON produtos WHEN trilhar() AND NEW.estoque_min IS NOT OLD.estoque_min BEGIN
  INSERT INTO trilha (quando, area, acao, produto_id, caixa_id, ref_tipo, ref_id, de, para, valor, forma, texto, usuario_id, autorizador_id) VALUES (agora(), 'estoque', 'produto.minimo', NEW.id, NULL, NULL, NULL, OLD.estoque_min, NEW.estoque_min, NULL, NULL, NULL, quem(), autorizou());
END;
CREATE TRIGGER tr_prod_ativo AFTER UPDATE OF ativo ON produtos WHEN trilhar() AND NEW.ativo IS NOT OLD.ativo BEGIN
  INSERT INTO trilha (quando, area, acao, produto_id, caixa_id, ref_tipo, ref_id, de, para, valor, forma, texto, usuario_id, autorizador_id) VALUES (agora(), 'estoque', 'produto.ativo', NEW.id, NULL, NULL, NULL, OLD.ativo, NEW.ativo, NULL, NULL, NULL, quem(), autorizou());
END;
CREATE TRIGGER tr_prod_controla_estoque AFTER UPDATE OF controla_estoque ON produtos WHEN trilhar() AND NEW.controla_estoque IS NOT OLD.controla_estoque BEGIN
  INSERT INTO trilha (quando, area, acao, produto_id, caixa_id, ref_tipo, ref_id, de, para, valor, forma, texto, usuario_id, autorizador_id) VALUES (agora(), 'estoque', 'produto.controla', NEW.id, NULL, NULL, NULL, OLD.controla_estoque, NEW.controla_estoque, NULL, NULL, NULL, quem(), autorizou());
END;
CREATE TRIGGER tr_prod_nome AFTER UPDATE OF nome ON produtos WHEN trilhar() AND NEW.nome IS NOT OLD.nome BEGIN
  INSERT INTO trilha (quando, area, acao, produto_id, caixa_id, ref_tipo, ref_id, de, para, valor, forma, texto, usuario_id, autorizador_id) VALUES (agora(), 'estoque', 'produto.nome', NEW.id, NULL, NULL, NULL, NULL, NULL, NULL, NULL, OLD.nome || ' > ' || NEW.nome, quem(), autorizou());
END;
CREATE TRIGGER tr_prod_saldo AFTER UPDATE OF estoque ON produtos WHEN trilhar() AND NEW.estoque IS NOT OLD.estoque AND NOT em_movimento() BEGIN
  INSERT INTO trilha (quando, area, acao, produto_id, caixa_id, ref_tipo, ref_id, de, para, valor, forma, texto, usuario_id, autorizador_id) VALUES (agora(), 'estoque', 'saldo.direto', NEW.id, NULL, NULL, NULL, OLD.estoque, NEW.estoque, NEW.estoque - OLD.estoque, NULL, NULL, quem(), autorizou());
END;
CREATE TRIGGER tr_lote_saldo AFTER UPDATE OF quantidade ON lotes WHEN trilhar() AND NEW.quantidade IS NOT OLD.quantidade AND NOT em_movimento() BEGIN
  INSERT INTO trilha (quando, area, acao, produto_id, caixa_id, ref_tipo, ref_id, de, para, valor, forma, texto, usuario_id, autorizador_id) VALUES (agora(), 'estoque', 'lote.direto', NEW.produto_id, NULL, NULL, NULL, OLD.quantidade, NEW.quantidade, NEW.quantidade - OLD.quantidade, NULL, NEW.lote, quem(), autorizou());
END;
CREATE TRIGGER tr_lote_validade AFTER UPDATE OF validade ON lotes WHEN trilhar() AND NEW.validade IS NOT OLD.validade BEGIN
  INSERT INTO trilha (quando, area, acao, produto_id, caixa_id, ref_tipo, ref_id, de, para, valor, forma, texto, usuario_id, autorizador_id) VALUES (agora(), 'estoque', 'lote.validade', NEW.produto_id, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'Lote ' || NEW.lote || ': ' || COALESCE(OLD.validade, 'sem validade') || ' > ' || COALESCE(NEW.validade, 'sem validade'), quem(), autorizou());
END;
CREATE TRIGGER tr_emb_nova AFTER INSERT ON produto_embalagens WHEN trilhar() BEGIN
  INSERT INTO trilha (quando, area, acao, produto_id, caixa_id, ref_tipo, ref_id, de, para, valor, forma, texto, usuario_id, autorizador_id) VALUES (agora(), 'estoque', 'embalagem.nova', NEW.produto_id, NULL, NULL, NULL, NULL, NEW.preco, NULL, NULL, NEW.nome, quem(), autorizou());
END;
CREATE TRIGGER tr_emb_preco AFTER UPDATE OF preco ON produto_embalagens WHEN trilhar() AND NEW.preco IS NOT OLD.preco BEGIN
  INSERT INTO trilha (quando, area, acao, produto_id, caixa_id, ref_tipo, ref_id, de, para, valor, forma, texto, usuario_id, autorizador_id) VALUES (agora(), 'estoque', 'embalagem.preco', NEW.produto_id, NULL, NULL, NULL, OLD.preco, NEW.preco, NULL, NULL, NEW.nome, quem(), autorizou());
END;
CREATE TRIGGER tr_emb_fator AFTER UPDATE OF fator ON produto_embalagens WHEN trilhar() AND NEW.fator IS NOT OLD.fator BEGIN
  INSERT INTO trilha (quando, area, acao, produto_id, caixa_id, ref_tipo, ref_id, de, para, valor, forma, texto, usuario_id, autorizador_id) VALUES (agora(), 'estoque', 'embalagem.fator', NEW.produto_id, NULL, NULL, NULL, OLD.fator, NEW.fator, NULL, NULL, NEW.nome, quem(), autorizou());
END;
CREATE TRIGGER tr_promo_nova AFTER INSERT ON promocoes WHEN trilhar() BEGIN
  INSERT INTO trilha (quando, area, acao, produto_id, caixa_id, ref_tipo, ref_id, de, para, valor, forma, texto, usuario_id, autorizador_id) VALUES (agora(), 'estoque', 'promocao.nova', NEW.produto_id, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NEW.nome, quem(), autorizou());
END;
CREATE TRIGGER tr_promo_fim AFTER DELETE ON promocoes WHEN trilhar() BEGIN
  INSERT INTO trilha (quando, area, acao, produto_id, caixa_id, ref_tipo, ref_id, de, para, valor, forma, texto, usuario_id, autorizador_id) VALUES (agora(), 'estoque', 'promocao.excluida', OLD.produto_id, NULL, NULL, NULL, NULL, NULL, NULL, NULL, OLD.nome, quem(), autorizou());
END;

/* ---------- Caixa ---------- */
CREATE TRIGGER tr_cx_abre AFTER INSERT ON caixas WHEN trilhar() BEGIN
  INSERT INTO trilha (quando, area, acao, produto_id, caixa_id, ref_tipo, ref_id, de, para, valor, forma, texto, usuario_id, autorizador_id) VALUES (agora(), 'caixa', 'caixa.abertura', NULL, NEW.id, NULL, NULL, NULL, NULL, NEW.abertura, NULL, NULL, COALESCE(NEW.usuario_id, quem()), autorizou());
END;
CREATE TRIGGER tr_cx_fecha AFTER UPDATE OF fechado_em ON caixas WHEN trilhar() AND OLD.fechado_em IS NULL AND NEW.fechado_em IS NOT NULL BEGIN
  INSERT INTO trilha (quando, area, acao, produto_id, caixa_id, ref_tipo, ref_id, de, para, valor, forma, texto, usuario_id, autorizador_id) VALUES (agora(), 'caixa', 'caixa.fechamento', NULL, NEW.id, NULL, NULL, NULL, NULL, NEW.diferenca, NULL, NEW.obs, quem(), autorizou());
END;
CREATE TRIGGER tr_cx_parcial AFTER INSERT ON caixa_conferencias WHEN trilhar() AND NEW.tipo = 'parcial' BEGIN
  INSERT INTO trilha (quando, area, acao, produto_id, caixa_id, ref_tipo, ref_id, de, para, valor, forma, texto, usuario_id, autorizador_id) VALUES (agora(), 'caixa', 'caixa.parcial', NULL, NEW.caixa_id, NULL, NULL, NULL, NULL, NEW.diferenca, NULL, NEW.obs, COALESCE(NEW.usuario_id, quem()), autorizou());
END;
CREATE TRIGGER tr_cx_mov AFTER INSERT ON caixa_movimentos WHEN trilhar() BEGIN
  INSERT INTO trilha (quando, area, acao, produto_id, caixa_id, ref_tipo, ref_id, de, para, valor, forma, texto, usuario_id, autorizador_id) VALUES (agora(), 'caixa', 'cx.' || NEW.tipo, NULL, NEW.caixa_id, NEW.ref_tipo, NEW.ref_id, NULL, NULL, NEW.valor, NEW.forma, NEW.obs, COALESCE(NEW.usuario_id, quem()), autorizou());
END;
CREATE TRIGGER tr_venda_envio AFTER INSERT ON vendas WHEN trilhar() AND NEW.status = 'aguardando' BEGIN
  INSERT INTO trilha (quando, area, acao, produto_id, caixa_id, ref_tipo, ref_id, de, para, valor, forma, texto, usuario_id, autorizador_id) VALUES (agora(), 'caixa', 'venda.aguardando', NULL, NULL, 'venda', NEW.id, NULL, NULL, NEW.total, NULL, NULL, COALESCE(NEW.usuario_id, quem()), autorizou());
END;
CREATE TRIGGER tr_venda_status AFTER UPDATE OF status ON vendas WHEN trilhar() AND NEW.status <> OLD.status AND NEW.status IN ('aguardando','recusada','cancelada','concluida') AND OLD.status <> 'orcamento' BEGIN
  INSERT INTO trilha (quando, area, acao, produto_id, caixa_id, ref_tipo, ref_id, de, para, valor, forma, texto, usuario_id, autorizador_id) VALUES (agora(), 'caixa', 'venda.' || NEW.status, NULL, NEW.caixa_id, 'venda', NEW.id, OLD.total, NEW.total, NULL, NULL, CASE WHEN NEW.status IN ('recusada','cancelada') THEN NEW.cancelamento END, quem(), autorizou());
END;
CREATE TRIGGER tr_venda_total AFTER UPDATE OF total ON vendas WHEN trilhar() AND OLD.status = 'concluida' AND NEW.total <> OLD.total BEGIN
  INSERT INTO trilha (quando, area, acao, produto_id, caixa_id, ref_tipo, ref_id, de, para, valor, forma, texto, usuario_id, autorizador_id) VALUES (agora(), 'caixa', 'venda.total', NULL, NEW.caixa_id, 'venda', NEW.id, OLD.total, NEW.total, NULL, NULL, NULL, quem(), autorizou());
END;
CREATE TRIGGER tr_venda_vendedor AFTER UPDATE OF vendedor_id ON vendas WHEN trilhar() AND OLD.status IN ('concluida','aguardando') AND NEW.vendedor_id <> OLD.vendedor_id BEGIN
  INSERT INTO trilha (quando, area, acao, produto_id, caixa_id, ref_tipo, ref_id, de, para, valor, forma, texto, usuario_id, autorizador_id) VALUES (agora(), 'caixa', 'venda.vendedor', NULL, NEW.caixa_id, 'venda', NEW.id, OLD.vendedor_id, NEW.vendedor_id, NULL, NULL, NULL, quem(), autorizou());
END;
CREATE TRIGGER tr_venda_desconto_i AFTER INSERT ON vendas WHEN trilhar() AND NEW.status = 'concluida' AND NEW.desconto > 0 BEGIN
  INSERT INTO trilha (quando, area, acao, produto_id, caixa_id, ref_tipo, ref_id, de, para, valor, forma, texto, usuario_id, autorizador_id) VALUES (agora(), 'caixa', 'venda.desconto', NULL, NEW.caixa_id, 'venda', NEW.id, NULL, NULL, NEW.desconto, NULL, NULL, quem(), autorizou());
END;
CREATE TRIGGER tr_venda_desconto_u AFTER UPDATE OF status ON vendas WHEN trilhar() AND NEW.status = 'concluida' AND OLD.status <> 'concluida' AND NEW.desconto > 0 BEGIN
  INSERT INTO trilha (quando, area, acao, produto_id, caixa_id, ref_tipo, ref_id, de, para, valor, forma, texto, usuario_id, autorizador_id) VALUES (agora(), 'caixa', 'venda.desconto', NULL, NEW.caixa_id, 'venda', NEW.id, NULL, NULL, NEW.desconto, NULL, NULL, quem(), autorizou());
END;
CREATE TRIGGER tr_conta_valor AFTER UPDATE OF valor ON titulos WHEN trilhar() AND NEW.valor <> OLD.valor BEGIN
  INSERT INTO trilha (quando, area, acao, produto_id, caixa_id, ref_tipo, ref_id, de, para, valor, forma, texto, usuario_id, autorizador_id) VALUES (agora(), 'caixa', 'conta.valor', NULL, NULL, 'titulo', NEW.id, OLD.valor, NEW.valor, NULL, NULL, NEW.descricao, quem(), autorizou());
END;
CREATE TRIGGER tr_conta_venc AFTER UPDATE OF vencimento ON titulos WHEN trilhar() AND NEW.vencimento <> OLD.vencimento BEGIN
  INSERT INTO trilha (quando, area, acao, produto_id, caixa_id, ref_tipo, ref_id, de, para, valor, forma, texto, usuario_id, autorizador_id) VALUES (agora(), 'caixa', 'conta.vencimento', NULL, NULL, 'titulo', NEW.id, NULL, NULL, NULL, NULL, NEW.descricao || ': ' || OLD.vencimento || ' > ' || NEW.vencimento, quem(), autorizou());
END;
CREATE TRIGGER tr_conta_cancela AFTER UPDATE OF status ON titulos WHEN trilhar() AND NEW.status = 'cancelado' AND OLD.status <> 'cancelado' BEGIN
  INSERT INTO trilha (quando, area, acao, produto_id, caixa_id, ref_tipo, ref_id, de, para, valor, forma, texto, usuario_id, autorizador_id) VALUES (agora(), 'caixa', 'conta.cancelada', NULL, NULL, 'titulo', NEW.id, NULL, NULL, NEW.valor, NULL, NEW.descricao, quem(), autorizou());
END;
CREATE TRIGGER tr_conta_baixa AFTER INSERT ON baixas WHEN trilhar() AND NEW.caixa_id IS NULL BEGIN
  INSERT INTO trilha (quando, area, acao, produto_id, caixa_id, ref_tipo, ref_id, de, para, valor, forma, texto, usuario_id, autorizador_id) VALUES (agora(), 'caixa', 'conta.baixa', NULL, NULL, 'titulo', NEW.titulo_id, NULL, NULL, NEW.principal + NEW.juros, NEW.forma, NULL, COALESCE(NEW.usuario_id, quem()), autorizou());
END;
CREATE TRIGGER tr_conta_desconto AFTER INSERT ON baixas WHEN trilhar() AND NEW.desconto > 0 AND NEW.forma <> 'devolucao' BEGIN
  INSERT INTO trilha (quando, area, acao, produto_id, caixa_id, ref_tipo, ref_id, de, para, valor, forma, texto, usuario_id, autorizador_id) VALUES (agora(), 'caixa', 'conta.desconto', NULL, NULL, 'titulo', NEW.titulo_id, NULL, NULL, NEW.desconto, NULL, NULL, COALESCE(NEW.usuario_id, quem()), autorizou());
END;
CREATE TRIGGER tr_conta_estorno AFTER UPDATE OF estornada ON baixas WHEN trilhar() AND NEW.estornada = 1 AND OLD.estornada = 0 BEGIN
  INSERT INTO trilha (quando, area, acao, produto_id, caixa_id, ref_tipo, ref_id, de, para, valor, forma, texto, usuario_id, autorizador_id) VALUES (agora(), 'caixa', 'conta.estorno', NULL, NULL, 'titulo', NEW.titulo_id, NULL, NULL, NEW.principal + NEW.juros, NEW.forma, NULL, quem(), autorizou());
END;

/* ---------- O que já aconteceu não se apaga nem se troca: corrige-se com um novo lançamento ---------- */
CREATE TRIGGER tv_trilha_d BEFORE DELETE ON trilha WHEN 1 BEGIN SELECT RAISE(ABORT, 'Registro protegido: não pode ser alterado nem apagado.'); END;
CREATE TRIGGER tv_trilha_u BEFORE UPDATE ON trilha WHEN OLD.elo IS NOT NULL BEGIN SELECT RAISE(ABORT, 'Registro protegido: não pode ser alterado nem apagado.'); END;
CREATE TRIGGER tv_movimentos_d BEFORE DELETE ON movimentos WHEN NOT liberado() BEGIN SELECT RAISE(ABORT, 'Registro protegido: não pode ser alterado nem apagado.'); END;
CREATE TRIGGER tv_movimentos_u BEFORE UPDATE ON movimentos WHEN NOT liberado() BEGIN SELECT RAISE(ABORT, 'Registro protegido: não pode ser alterado nem apagado.'); END;
CREATE TRIGGER tv_caixa_movimentos_d BEFORE DELETE ON caixa_movimentos WHEN NOT liberado() BEGIN SELECT RAISE(ABORT, 'Registro protegido: não pode ser alterado nem apagado.'); END;
CREATE TRIGGER tv_caixa_movimentos_u BEFORE UPDATE ON caixa_movimentos WHEN NOT liberado() BEGIN SELECT RAISE(ABORT, 'Registro protegido: não pode ser alterado nem apagado.'); END;
CREATE TRIGGER tv_caixa_conferencias_d BEFORE DELETE ON caixa_conferencias WHEN NOT liberado() BEGIN SELECT RAISE(ABORT, 'Registro protegido: não pode ser alterado nem apagado.'); END;
CREATE TRIGGER tv_caixa_conferencias_u BEFORE UPDATE ON caixa_conferencias WHEN NOT liberado() BEGIN SELECT RAISE(ABORT, 'Registro protegido: não pode ser alterado nem apagado.'); END;
CREATE TRIGGER tv_auditoria_d BEFORE DELETE ON auditoria WHEN NOT liberado() BEGIN SELECT RAISE(ABORT, 'Registro protegido: não pode ser alterado nem apagado.'); END;
CREATE TRIGGER tv_auditoria_u BEFORE UPDATE ON auditoria WHEN NOT liberado() BEGIN SELECT RAISE(ABORT, 'Registro protegido: não pode ser alterado nem apagado.'); END;
CREATE TRIGGER tv_venda_pagamentos_d BEFORE DELETE ON venda_pagamentos WHEN NOT liberado() BEGIN SELECT RAISE(ABORT, 'Registro protegido: não pode ser alterado nem apagado.'); END;
CREATE TRIGGER tv_venda_pagamentos_u BEFORE UPDATE ON venda_pagamentos WHEN NOT liberado() BEGIN SELECT RAISE(ABORT, 'Registro protegido: não pode ser alterado nem apagado.'); END;
CREATE TRIGGER tv_devolucoes_d BEFORE DELETE ON devolucoes WHEN NOT liberado() BEGIN SELECT RAISE(ABORT, 'Registro protegido: não pode ser alterado nem apagado.'); END;
CREATE TRIGGER tv_devolucoes_u BEFORE UPDATE ON devolucoes WHEN NOT liberado() BEGIN SELECT RAISE(ABORT, 'Registro protegido: não pode ser alterado nem apagado.'); END;
CREATE TRIGGER tv_caixas_d BEFORE DELETE ON caixas WHEN NOT liberado() BEGIN SELECT RAISE(ABORT, 'Registro protegido: não pode ser alterado nem apagado.'); END;
CREATE TRIGGER tv_caixas_u BEFORE UPDATE ON caixas WHEN OLD.fechado_em IS NOT NULL AND NOT liberado() BEGIN SELECT RAISE(ABORT, 'Registro protegido: não pode ser alterado nem apagado.'); END;
CREATE TRIGGER tv_vendas_d BEFORE DELETE ON vendas WHEN NOT liberado() BEGIN SELECT RAISE(ABORT, 'Registro protegido: não pode ser alterado nem apagado.'); END;
CREATE TRIGGER tv_baixas_d BEFORE DELETE ON baixas WHEN NOT liberado() BEGIN SELECT RAISE(ABORT, 'Registro protegido: não pode ser alterado nem apagado.'); END;
CREATE TRIGGER tv_produtos_d BEFORE DELETE ON produtos WHEN NOT liberado() BEGIN SELECT RAISE(ABORT, 'Registro protegido: não pode ser alterado nem apagado.'); END;

/* O que veio antes da trilha não tem linha nela. */
INSERT INTO config (chave, valor) SELECT 'trilha_inicio', json_object('movimentos', (SELECT COALESCE(MAX(id), 0) FROM movimentos), 'caixa_movimentos', (SELECT COALESCE(MAX(id), 0) FROM caixa_movimentos));

/* ---------- Pix confirmado pelo banco ---------- */
CREATE TABLE pix_cobrancas (
  id INTEGER PRIMARY KEY, chave TEXT NOT NULL, valor INTEGER NOT NULL, provedor TEXT NOT NULL, ambiente TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('aguardando','analise','pago','usado','cancelado','expirado','resolvido')),
  externo TEXT, codigo TEXT NOT NULL, pagamento TEXT, valor_pago INTEGER, criada_em TEXT NOT NULL, paga_em TEXT, usuario_id INTEGER REFERENCES usuarios(id),
  venda_id INTEGER REFERENCES vendas(id), recebimento_id INTEGER, obs TEXT
);
CREATE INDEX ix_pix_status ON pix_cobrancas(status);
CREATE INDEX ix_pix_chave ON pix_cobrancas(chave);
CREATE UNIQUE INDEX ux_pix_pagamento ON pix_cobrancas(pagamento) WHERE pagamento IS NOT NULL;
UPDATE perfis SET permissoes = json_insert(permissoes, '$[#]', 'caixa.pix_manual') WHERE permissoes NOT LIKE '%"caixa.pix_manual"%' AND (sistema = 1 OR (permissoes LIKE '%"caixa.ver_todos"%' AND permissoes LIKE '%"caixa.operar"%'));
