/* Quem vendeu pediu para o caixa liberar a edição de uma venda já enviada. */
ALTER TABLE vendas ADD COLUMN pediu_edicao TEXT;
/* Mudar preço, nome e descrição passa a ter autorização própria. Quem já podia pelo cadastro continua podendo; dá para tirar em Usuários. */
UPDATE perfis SET permissoes = json_insert(permissoes, '$[#]', 'produtos.preco') WHERE permissoes NOT LIKE '%"produtos.preco"%' AND (sistema = 1 OR permissoes LIKE '%"produtos.editar"%');
UPDATE usuarios SET ajustes = json_insert(ajustes, '$.mais[#]', 'produtos.preco') WHERE EXISTS (SELECT 1 FROM json_each(ajustes, '$.mais') WHERE value = 'produtos.editar');
UPDATE usuarios SET ajustes = json_insert(ajustes, '$.menos[#]', 'produtos.preco') WHERE EXISTS (SELECT 1 FROM json_each(ajustes, '$.menos') WHERE value = 'produtos.editar');
/* Desconto é do vendedor: o caixa só recebe. */
UPDATE usuarios SET desconto_max = NULL WHERE perfil_id IN (SELECT id FROM perfis WHERE nome = 'Caixa');
UPDATE perfis SET desconto_max = 0 WHERE nome = 'Caixa';
/* Trava de desconto por produto: porcentagem máxima (0 = não entra em desconto) e preço mínimo por unidade. */
ALTER TABLE produtos ADD COLUMN desconto_max INTEGER;
ALTER TABLE produtos ADD COLUMN preco_min INTEGER;
CREATE TRIGGER tr_prod_trava AFTER UPDATE OF desconto_max, preco_min ON produtos WHEN trilhar() AND (NEW.desconto_max IS NOT OLD.desconto_max OR NEW.preco_min IS NOT OLD.preco_min) BEGIN
  INSERT INTO trilha (quando, area, acao, produto_id, texto, usuario_id, autorizador_id) VALUES (agora(), 'estoque', 'produto.trava', NEW.id,
    CASE WHEN NEW.desconto_max IS NULL AND NEW.preco_min IS NULL THEN 'Sem trava' ELSE CASE WHEN NEW.desconto_max IS NULL THEN '' WHEN NEW.desconto_max = 0 THEN 'Sem desconto' ELSE 'Até ' || replace(printf('%g', NEW.desconto_max / 100.0), '.', ',') || '%' END || CASE WHEN NEW.desconto_max IS NOT NULL AND NEW.preco_min IS NOT NULL THEN ', ' ELSE '' END || CASE WHEN NEW.preco_min IS NULL THEN '' ELSE 'mínimo de R$ ' || replace(printf('%.2f', NEW.preco_min / 100.0), '.', ',') END END, quem(), autorizou());
END;
