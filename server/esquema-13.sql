/* O estoquista também vende, como os vendedores: envia a venda para o caixa. */
UPDATE perfis SET permissoes = json_insert(permissoes, '$[#]', 'vendas.criar') WHERE nome = 'Estoquista' AND permissoes NOT LIKE '%"vendas.criar"%';
UPDATE perfis SET permissoes = json_insert(permissoes, '$[#]', 'caixa.operar') WHERE nome = 'Estoquista' AND permissoes NOT LIKE '%"caixa.operar"%';
UPDATE perfis SET permissoes = json_insert(permissoes, '$[#]', 'clientes.ver') WHERE nome = 'Estoquista' AND permissoes NOT LIKE '%"clientes.ver"%';
UPDATE perfis SET permissoes = json_insert(permissoes, '$[#]', 'clientes.editar') WHERE nome = 'Estoquista' AND permissoes NOT LIKE '%"clientes.editar"%';
UPDATE perfis SET descricao = 'Recebe mercadoria, cuida do estoque e vende' WHERE nome = 'Estoquista' AND descricao = 'Recebe mercadoria e cuida do estoque';
