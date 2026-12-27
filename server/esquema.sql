CREATE TABLE config (chave TEXT PRIMARY KEY, valor TEXT NOT NULL);

CREATE TABLE perfis (
  id INTEGER PRIMARY KEY, nome TEXT NOT NULL UNIQUE, descricao TEXT, permissoes TEXT NOT NULL,
  desconto_max INTEGER NOT NULL DEFAULT 0, sistema INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE usuarios (
  id INTEGER PRIMARY KEY, nome TEXT NOT NULL, login TEXT NOT NULL UNIQUE COLLATE NOCASE,
  senha TEXT NOT NULL, pin TEXT, perfil_id INTEGER NOT NULL REFERENCES perfis(id),
  desconto_max INTEGER, comissao INTEGER NOT NULL DEFAULT 0, ativo INTEGER NOT NULL DEFAULT 1,
  trocar_senha INTEGER NOT NULL DEFAULT 0, criado_em TEXT NOT NULL
);
CREATE TABLE sessoes (
  token TEXT PRIMARY KEY, usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  criada_em TEXT NOT NULL, expira_em INTEGER NOT NULL, ip TEXT, agente TEXT
);
CREATE TABLE auditoria (
  id INTEGER PRIMARY KEY, quando TEXT NOT NULL, usuario_id INTEGER REFERENCES usuarios(id),
  autorizador_id INTEGER REFERENCES usuarios(id), acao TEXT NOT NULL, entidade TEXT, entidade_id INTEGER, detalhes TEXT
);
CREATE INDEX ix_auditoria_quando ON auditoria(quando);

CREATE TABLE categorias (id INTEGER PRIMARY KEY, nome TEXT NOT NULL UNIQUE COLLATE NOCASE, margem INTEGER, cor TEXT);
CREATE TABLE perfis_fiscais (
  id INTEGER PRIMARY KEY, nome TEXT NOT NULL UNIQUE, cfop TEXT NOT NULL DEFAULT '5102', cfop_fora TEXT NOT NULL DEFAULT '6102',
  icms_cst TEXT NOT NULL DEFAULT '102', icms_aliquota INTEGER NOT NULL DEFAULT 0, icms_reducao INTEGER NOT NULL DEFAULT 0,
  codigo_beneficio TEXT, pis_cst TEXT NOT NULL DEFAULT '49', pis_aliquota INTEGER NOT NULL DEFAULT 0,
  cofins_cst TEXT NOT NULL DEFAULT '49', cofins_aliquota INTEGER NOT NULL DEFAULT 0,
  ibscbs_cst TEXT, ibscbs_classificacao TEXT, ibs_uf_aliquota INTEGER NOT NULL DEFAULT 0,
  ibs_mun_aliquota INTEGER NOT NULL DEFAULT 0, cbs_aliquota INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE produtos (
  id INTEGER PRIMARY KEY, codigo TEXT NOT NULL UNIQUE, ean TEXT, nome TEXT NOT NULL, busca TEXT NOT NULL,
  categoria_id INTEGER REFERENCES categorias(id), marca TEXT, unidade TEXT NOT NULL DEFAULT 'UN',
  preco INTEGER NOT NULL DEFAULT 0, preco_atacado INTEGER, qtd_atacado INTEGER, margem INTEGER,
  custo4 INTEGER NOT NULL DEFAULT 0, ultimo_custo4 INTEGER NOT NULL DEFAULT 0,
  estoque INTEGER NOT NULL DEFAULT 0, estoque_min INTEGER NOT NULL DEFAULT 0, estoque_max INTEGER, local TEXT,
  controla_estoque INTEGER NOT NULL DEFAULT 1, controla_lote INTEGER NOT NULL DEFAULT 0,
  fracionado INTEGER NOT NULL DEFAULT 0, codigo_balanca TEXT,
  granel_origem_id INTEGER REFERENCES produtos(id), granel_fator INTEGER,
  exige_receita TEXT NOT NULL DEFAULT 'nao', registro_mapa TEXT, principio_ativo TEXT, classe TEXT,
  carencia TEXT, indicacao TEXT, ciclo_dias INTEGER, ciclo_texto TEXT,
  ncm TEXT, cest TEXT, origem TEXT NOT NULL DEFAULT '0', perfil_fiscal_id INTEGER REFERENCES perfis_fiscais(id),
  favorito INTEGER NOT NULL DEFAULT 0, ativo INTEGER NOT NULL DEFAULT 1, obs TEXT,
  criado_em TEXT NOT NULL, atualizado_em TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_produtos_ean ON produtos(ean) WHERE ean IS NOT NULL;
CREATE UNIQUE INDEX ux_produtos_balanca ON produtos(codigo_balanca) WHERE codigo_balanca IS NOT NULL;
CREATE INDEX ix_produtos_busca ON produtos(busca);
CREATE INDEX ix_produtos_granel ON produtos(granel_origem_id);

CREATE TABLE promocoes (
  id INTEGER PRIMARY KEY, nome TEXT NOT NULL, produto_id INTEGER REFERENCES produtos(id) ON DELETE CASCADE,
  categoria_id INTEGER REFERENCES categorias(id) ON DELETE CASCADE, tipo TEXT NOT NULL, valor INTEGER NOT NULL,
  inicio TEXT NOT NULL, fim TEXT NOT NULL, ativo INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE lotes (
  id INTEGER PRIMARY KEY, produto_id INTEGER NOT NULL REFERENCES produtos(id), lote TEXT NOT NULL,
  validade TEXT, quantidade INTEGER NOT NULL DEFAULT 0 CHECK (quantidade >= 0), criado_em TEXT NOT NULL,
  UNIQUE (produto_id, lote)
);
CREATE INDEX ix_lotes_validade ON lotes(validade) WHERE quantidade > 0;
CREATE TABLE movimentos (
  id INTEGER PRIMARY KEY, quando TEXT NOT NULL, produto_id INTEGER NOT NULL REFERENCES produtos(id),
  lote_id INTEGER REFERENCES lotes(id), tipo TEXT NOT NULL, quantidade INTEGER NOT NULL, saldo INTEGER NOT NULL,
  custo4 INTEGER NOT NULL DEFAULT 0, ref_tipo TEXT, ref_id INTEGER, usuario_id INTEGER REFERENCES usuarios(id), obs TEXT
);
CREATE INDEX ix_mov_produto ON movimentos(produto_id, id);
CREATE INDEX ix_mov_quando ON movimentos(quando);

CREATE TABLE clientes (
  id INTEGER PRIMARY KEY, nome TEXT NOT NULL, apelido TEXT, busca TEXT NOT NULL, doc TEXT, ie TEXT, indicador_ie TEXT NOT NULL DEFAULT '9',
  telefone TEXT, email TEXT, cep TEXT, logradouro TEXT, numero TEXT, complemento TEXT, bairro TEXT, municipio TEXT, uf TEXT,
  propriedade TEXT, atividade TEXT, autorizados TEXT, obs TEXT, nascimento TEXT,
  limite INTEGER NOT NULL DEFAULT 0, prazo_dias INTEGER NOT NULL DEFAULT 30, bloqueado INTEGER NOT NULL DEFAULT 0,
  credito INTEGER NOT NULL DEFAULT 0 CHECK (credito >= 0), ativo INTEGER NOT NULL DEFAULT 1, criado_em TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_clientes_doc ON clientes(doc) WHERE doc IS NOT NULL;
CREATE TABLE fornecedores (
  id INTEGER PRIMARY KEY, nome TEXT NOT NULL, fantasia TEXT, busca TEXT NOT NULL, doc TEXT, ie TEXT, telefone TEXT, email TEXT,
  vendedor TEXT, municipio TEXT, uf TEXT, prazo_entrega INTEGER NOT NULL DEFAULT 7, obs TEXT, ativo INTEGER NOT NULL DEFAULT 1, criado_em TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_fornecedores_doc ON fornecedores(doc) WHERE doc IS NOT NULL;
CREATE TABLE fornecedor_produtos (
  fornecedor_id INTEGER NOT NULL REFERENCES fornecedores(id) ON DELETE CASCADE, codigo TEXT NOT NULL,
  produto_id INTEGER NOT NULL REFERENCES produtos(id) ON DELETE CASCADE, fator INTEGER NOT NULL DEFAULT 1000,
  ultimo_custo4 INTEGER, ultima_compra TEXT, PRIMARY KEY (fornecedor_id, codigo)
);

CREATE TABLE caixas (
  id INTEGER PRIMARY KEY, usuario_id INTEGER NOT NULL REFERENCES usuarios(id), aberto_em TEXT NOT NULL,
  abertura INTEGER NOT NULL DEFAULT 0, fechado_em TEXT, contagem TEXT, esperado TEXT, diferenca INTEGER, obs TEXT
);
CREATE UNIQUE INDEX ux_caixa_aberto ON caixas(usuario_id) WHERE fechado_em IS NULL;
CREATE TABLE caixa_movimentos (
  id INTEGER PRIMARY KEY, caixa_id INTEGER NOT NULL REFERENCES caixas(id), quando TEXT NOT NULL, tipo TEXT NOT NULL,
  forma TEXT NOT NULL, valor INTEGER NOT NULL, ref_tipo TEXT, ref_id INTEGER, obs TEXT, usuario_id INTEGER REFERENCES usuarios(id)
);
CREATE INDEX ix_caixamov ON caixa_movimentos(caixa_id);
CREATE INDEX ix_caixamov_quando ON caixa_movimentos(quando);

CREATE TABLE vendas (
  id INTEGER PRIMARY KEY, chave TEXT UNIQUE, status TEXT NOT NULL, cliente_id INTEGER REFERENCES clientes(id),
  vendedor_id INTEGER NOT NULL REFERENCES usuarios(id), usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  caixa_id INTEGER REFERENCES caixas(id), doc_nota TEXT,
  subtotal INTEGER NOT NULL DEFAULT 0, desconto INTEGER NOT NULL DEFAULT 0, frete INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0, custo INTEGER NOT NULL DEFAULT 0, devolvido INTEGER NOT NULL DEFAULT 0,
  obs TEXT, retirado_por TEXT, criado_em TEXT NOT NULL, concluida_em TEXT, valido_ate TEXT, orcamento_id INTEGER REFERENCES vendas(id),
  entrega_status TEXT, entrega_data TEXT, entrega_endereco TEXT, entregador TEXT, entregue_em TEXT,
  cancelada_em TEXT, cancelamento TEXT
);
CREATE INDEX ix_vendas_concluida ON vendas(concluida_em);
CREATE INDEX ix_vendas_cliente ON vendas(cliente_id);
CREATE INDEX ix_vendas_status ON vendas(status);
CREATE TABLE venda_itens (
  id INTEGER PRIMARY KEY, venda_id INTEGER NOT NULL REFERENCES vendas(id) ON DELETE CASCADE, produto_id INTEGER NOT NULL REFERENCES produtos(id),
  nome TEXT NOT NULL, unidade TEXT NOT NULL, quantidade INTEGER NOT NULL, preco_tabela INTEGER NOT NULL, preco INTEGER NOT NULL,
  bruto INTEGER NOT NULL, desconto INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL, custo4 INTEGER NOT NULL DEFAULT 0,
  devolvido INTEGER NOT NULL DEFAULT 0, receita_id INTEGER REFERENCES receitas(id)
);
CREATE INDEX ix_vitens_venda ON venda_itens(venda_id);
CREATE INDEX ix_vitens_produto ON venda_itens(produto_id);
CREATE TABLE venda_item_lotes (
  id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL REFERENCES venda_itens(id) ON DELETE CASCADE,
  lote_id INTEGER NOT NULL REFERENCES lotes(id), quantidade INTEGER NOT NULL, devolvido INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX ix_vlotes_item ON venda_item_lotes(item_id);
CREATE INDEX ix_vlotes_lote ON venda_item_lotes(lote_id);
CREATE TABLE venda_pagamentos (
  id INTEGER PRIMARY KEY, venda_id INTEGER NOT NULL REFERENCES vendas(id) ON DELETE CASCADE, forma TEXT NOT NULL,
  valor INTEGER NOT NULL, troco INTEGER NOT NULL DEFAULT 0, parcelas INTEGER NOT NULL DEFAULT 1, detalhe TEXT
);
CREATE INDEX ix_vpag_venda ON venda_pagamentos(venda_id);
CREATE TABLE receitas (
  id INTEGER PRIMARY KEY, tipo TEXT NOT NULL, numero TEXT NOT NULL, emissao TEXT NOT NULL, profissional TEXT NOT NULL,
  registro TEXT NOT NULL, uf TEXT, art TEXT, comprador TEXT, comprador_doc TEXT, propriedade TEXT, alvo TEXT, area TEXT, obs TEXT,
  venda_id INTEGER REFERENCES vendas(id), cliente_id INTEGER REFERENCES clientes(id), retida INTEGER NOT NULL DEFAULT 0, criado_em TEXT NOT NULL
);
CREATE TABLE devolucoes (
  id INTEGER PRIMARY KEY, venda_id INTEGER NOT NULL REFERENCES vendas(id), quando TEXT NOT NULL, total INTEGER NOT NULL,
  destino TEXT NOT NULL, motivo TEXT, usuario_id INTEGER REFERENCES usuarios(id), itens TEXT NOT NULL
);

CREATE TABLE categorias_fin (id INTEGER PRIMARY KEY, nome TEXT NOT NULL UNIQUE COLLATE NOCASE, tipo TEXT NOT NULL, grupo TEXT NOT NULL);
CREATE TABLE titulos (
  id INTEGER PRIMARY KEY, tipo TEXT NOT NULL CHECK (tipo IN ('receber','pagar')), cliente_id INTEGER REFERENCES clientes(id),
  fornecedor_id INTEGER REFERENCES fornecedores(id), categoria_id INTEGER REFERENCES categorias_fin(id), descricao TEXT NOT NULL,
  documento TEXT, parcela TEXT, emissao TEXT NOT NULL, vencimento TEXT NOT NULL, valor INTEGER NOT NULL, pago INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'aberto', venda_id INTEGER REFERENCES vendas(id), compra_id INTEGER REFERENCES compras(id),
  recorrente INTEGER NOT NULL DEFAULT 0, obs TEXT, criado_em TEXT NOT NULL
);
CREATE INDEX ix_titulos_venc ON titulos(tipo, status, vencimento);
CREATE INDEX ix_titulos_cliente ON titulos(cliente_id);
CREATE TABLE baixas (
  id INTEGER PRIMARY KEY, titulo_id INTEGER NOT NULL REFERENCES titulos(id), recebimento_id INTEGER, quando TEXT NOT NULL,
  data TEXT NOT NULL, principal INTEGER NOT NULL, juros INTEGER NOT NULL DEFAULT 0, desconto INTEGER NOT NULL DEFAULT 0,
  forma TEXT NOT NULL, caixa_id INTEGER REFERENCES caixas(id), usuario_id INTEGER REFERENCES usuarios(id), estornada INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX ix_baixas_titulo ON baixas(titulo_id);
CREATE INDEX ix_baixas_data ON baixas(data);
CREATE TABLE recebimentos (
  id INTEGER PRIMARY KEY, cliente_id INTEGER NOT NULL REFERENCES clientes(id), quando TEXT NOT NULL, valor INTEGER NOT NULL,
  forma TEXT NOT NULL, usuario_id INTEGER REFERENCES usuarios(id), saldo_depois INTEGER NOT NULL
);

CREATE TABLE compras (
  id INTEGER PRIMARY KEY, fornecedor_id INTEGER NOT NULL REFERENCES fornecedores(id), numero TEXT, serie TEXT, chave TEXT UNIQUE,
  emissao TEXT, entrada_em TEXT NOT NULL, produtos INTEGER NOT NULL DEFAULT 0, acrescimos INTEGER NOT NULL DEFAULT 0,
  desconto INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'concluida',
  usuario_id INTEGER REFERENCES usuarios(id), obs TEXT, xml TEXT
);
CREATE TABLE compra_itens (
  id INTEGER PRIMARY KEY, compra_id INTEGER NOT NULL REFERENCES compras(id) ON DELETE CASCADE, produto_id INTEGER NOT NULL REFERENCES produtos(id),
  quantidade INTEGER NOT NULL, custo4 INTEGER NOT NULL, total INTEGER NOT NULL, lote_id INTEGER REFERENCES lotes(id)
);
CREATE INDEX ix_citens_compra ON compra_itens(compra_id);

CREATE TABLE notas (
  id INTEGER PRIMARY KEY, modelo TEXT NOT NULL, finalidade TEXT NOT NULL DEFAULT 'venda', ref TEXT NOT NULL UNIQUE,
  venda_id INTEGER REFERENCES vendas(id), devolucao_id INTEGER REFERENCES devolucoes(id), provedor TEXT NOT NULL, ambiente TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pendente', numero TEXT, serie TEXT, chave TEXT, protocolo TEXT, mensagem TEXT,
  url_danfe TEXT, url_xml TEXT, url_qrcode TEXT, url_consulta TEXT, url_cce TEXT, valor INTEGER NOT NULL DEFAULT 0,
  tentativas INTEGER NOT NULL DEFAULT 0, criada_em TEXT NOT NULL, autorizada_em TEXT, cancelada_em TEXT, xml TEXT, extras TEXT
);
CREATE INDEX ix_notas_venda ON notas(venda_id);
CREATE INDEX ix_notas_status ON notas(status);
CREATE TABLE inutilizacoes (id INTEGER PRIMARY KEY, quando TEXT NOT NULL, modelo TEXT, serie TEXT, inicial INTEGER, final INTEGER, justificativa TEXT, resultado TEXT);

CREATE TABLE inventarios (
  id INTEGER PRIMARY KEY, nome TEXT NOT NULL, categoria_id INTEGER REFERENCES categorias(id), status TEXT NOT NULL DEFAULT 'aberto',
  criado_em TEXT NOT NULL, concluido_em TEXT, usuario_id INTEGER REFERENCES usuarios(id)
);
CREATE TABLE inventario_itens (
  inventario_id INTEGER NOT NULL REFERENCES inventarios(id) ON DELETE CASCADE, produto_id INTEGER NOT NULL REFERENCES produtos(id),
  contado INTEGER NOT NULL, sistema INTEGER, contado_em TEXT NOT NULL, usuario_id INTEGER REFERENCES usuarios(id),
  PRIMARY KEY (inventario_id, produto_id)
);
CREATE TABLE lembretes (
  id INTEGER PRIMARY KEY, cliente_id INTEGER NOT NULL REFERENCES clientes(id), produto_id INTEGER REFERENCES produtos(id),
  venda_id INTEGER REFERENCES vendas(id), data TEXT NOT NULL, texto TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pendente', criado_em TEXT NOT NULL
);
CREATE INDEX ix_lembretes ON lembretes(status, data);
