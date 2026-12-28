export const GRUPOS_PERMISSAO = [
  { grupo: 'Vendas e caixa', itens: [
    ['vendas.criar', 'Vender e fazer orçamentos'],
    ['vendas.prazo', 'Vender no boleto ou na carteira'],
    ['vendas.acima_limite', 'Liberar venda a prazo acima do limite ou para cliente em atraso'],
    ['vendas.alterar_preco', 'Alterar o preço do item na venda'],
    ['vendas.estoque_negativo', 'Vender sem saldo em estoque'],
    ['vendas.aceitar', 'Aceitar no caixa as vendas dos vendedores e trocar o vendedor'],
    ['vendas.cancelar', 'Cancelar venda'],
    ['vendas.devolver', 'Fazer troca ou devolução'],
    ['vendas.ver_todas', 'Ver vendas de todos os vendedores'],
    ['entregas.gerir', 'Organizar entregas'],
    ['caixa.operar', 'Abrir e fechar o próprio caixa'],
    ['caixa.sangria', 'Fazer sangria e suprimento'],
    ['contas.boletos', 'Cadastrar boletos das empresas e pagar os que vencem no dia'],
    ['caixa.ver_todos', 'Ver e conferir todos os caixas'],
    ['caixa.pix_manual', 'Aceitar Pix sem a confirmação do banco'],
  ] },
  { grupo: 'Produtos e estoque', itens: [
    ['produtos.ver', 'Consultar produtos'],
    ['produtos.editar', 'Cadastrar e alterar produtos e promoções'],
    ['produtos.preco', 'Alterar o valor de venda, o nome e a descrição dos produtos'],
    ['produtos.ver_custo', 'Ver custo e margem de lucro'],
    ['estoque.ajustar', 'Ajustar estoque, perdas e abrir sacos'],
    ['estoque.inventario', 'Contar estoque (conferência e inventário)'],
    ['estoque.divergencias', 'Ver diferenças das contagens e acertar o estoque'],
    ['compras.gerir', 'Preparar notas de entrada (foto, XML ou digitada)'],
    ['compras.autorizar', 'Autorizar a entrada de mercadoria no estoque'],
  ] },
  { grupo: 'Clientes', itens: [
    ['clientes.ver', 'Consultar clientes'],
    ['clientes.ver_fiado', 'Ver quanto cada cliente deve, limite e pagamentos'],
    ['clientes.editar', 'Cadastrar e alterar clientes'],
    ['clientes.limite', 'Definir limite de crédito e bloqueio'],
    ['clientes.receber', 'Receber contas de clientes'],
    ['clientes.perdoar_juros', 'Dar desconto ou dispensar juros no recebimento'],
  ] },
  { grupo: 'Fiscal e receituário', itens: [
    ['fiscal.emitir', 'Emitir NFC-e e NF-e'],
    ['fiscal.gerir', 'Cancelar, corrigir, inutilizar e exportar notas'],
    ['receitas.ver', 'Ver receituários e livro de controlados'],
  ] },
  { grupo: 'Gestão', itens: [
    ['financeiro.ver', 'Ver contas, fluxo de caixa e resultado'],
    ['financeiro.editar', 'Lançar e baixar contas'],
    ['relatorios.ver', 'Ver relatórios e indicadores da loja'],
    ['dados.exportar', 'Exportar clientes, produtos e contas para planilha'],
    ['usuarios.gerir', 'Gerenciar usuários e permissões'],
    ['config.gerir', 'Alterar configurações da loja'],
    ['config.backup', 'Baixar a cópia de segurança (contém todos os dados)'],
    ['auditoria.ver', 'Ver o registro de ações (auditoria)'],
  ] },
] as const;

export type Permissao = (typeof GRUPOS_PERMISSAO)[number]['itens'][number][0];
export const TODAS_PERMISSOES = GRUPOS_PERMISSAO.flatMap((g) => g.itens.map((i) => i[0])) as Permissao[];
export const nomePermissao = (p: string) =>
  GRUPOS_PERMISSAO.flatMap((g) => g.itens as readonly (readonly [string, string])[]).find((i) => i[0] === p)?.[1] ?? p;

/** O que a pessoa pode de fato: o perfil dela, mais o que ganhou, menos o que perdeu. */
export type Ajustes = { mais: string[]; menos: string[] };
export const permissoesDe = (perfil: readonly string[], a?: Ajustes | null): string[] =>
  a ? [...new Set([...perfil, ...a.mais])].filter((p) => !a.menos.includes(p)) : [...perfil];

export const PERFIS_PADRAO: { nome: string; descricao: string; permissoes: Permissao[]; desconto_max: number }[] = [
  { nome: 'Administrador', descricao: 'Dono da loja: acesso total', permissoes: TODAS_PERMISSOES, desconto_max: 10_000 },
  { nome: 'Gerente', descricao: 'Toca a loja, menos usuários e configurações', desconto_max: 2_000,
    permissoes: TODAS_PERMISSOES.filter((p) => !['usuarios.gerir', 'config.gerir', 'config.backup'].includes(p)) },
  { nome: 'Caixa', descricao: 'Aceita as vendas, recebe e emite nota', desconto_max: 0,
    permissoes: ['vendas.criar', 'vendas.prazo', 'vendas.aceitar', 'vendas.cancelar', 'caixa.operar', 'contas.boletos', 'produtos.ver', 'clientes.ver', 'clientes.ver_fiado', 'clientes.editar', 'clientes.receber', 'fiscal.emitir'] },
  { nome: 'Vendedor', descricao: 'Vende e faz orçamentos', desconto_max: 500,
    permissoes: ['vendas.criar', 'caixa.operar', 'produtos.ver', 'clientes.ver', 'clientes.editar', 'entregas.gerir'] },
  { nome: 'Estoquista', descricao: 'Recebe mercadoria, cuida do estoque e vende', desconto_max: 0,
    permissoes: ['vendas.criar', 'caixa.operar', 'clientes.ver', 'clientes.editar', 'produtos.ver', 'produtos.editar', 'produtos.preco', 'produtos.ver_custo', 'estoque.ajustar', 'estoque.inventario', 'compras.gerir', 'entregas.gerir'] },
  { nome: 'Financeiro', descricao: 'Contas, notas e relatórios', desconto_max: 0,
    permissoes: ['produtos.ver', 'produtos.ver_custo', 'vendas.ver_todas', 'caixa.ver_todos', 'clientes.ver', 'clientes.ver_fiado', 'clientes.editar', 'clientes.limite', 'clientes.receber', 'clientes.perdoar_juros', 'financeiro.ver', 'financeiro.editar', 'contas.boletos', 'fiscal.gerir', 'fiscal.emitir', 'receitas.ver', 'relatorios.ver', 'dados.exportar', 'compras.gerir'] },
];
