/* npm run demo: cria um banco separado, só para experimentar. */
import { rmSync } from 'node:fs';
import { cifrar, montarUsuario, SQL_USUARIO } from './autenticacao.ts';
import { Banco } from './banco.ts';
import { CONFIG_PADRAO, gravarConfig, gravarNota } from './config.ts';
import { popularDemo } from './demo.ts';
import { somaDias, somaMeses } from '../shared/numeros.ts';
import { agora, Contexto, hoje } from './nucleo.ts';
import { salvarProduto } from './servicos/compras.ts';
import { entrar } from './servicos/estoque.ts';

const arq = process.env.BANCO || 'dados/demo.db';
try {
  for (const s of ['', '-wal', '-shm']) rmSync(arq + s, { force: true });
} catch {
  console.log('\n  A loja fictícia já está aberta em outra janela preta. Feche aquela janela e tente de novo.\n');
  process.exit(0);
}
const bd = new Banco(arq);
gravarConfig(bd, 'empresa', { ...CONFIG_PADRAO.empresa, nome: 'Agropecuária Exemplo', razao: 'Agropecuaria Exemplo Ltda', cnpj: '11222333000181', ie: '130000000', municipio: 'Cidade Exemplo', uf: 'MT', logradouro: 'Avenida Principal', numero: '100', bairro: 'Centro', cep: '78000000', telefone: '(00) 3000-1234' });
const id = bd.inserir('usuarios', { nome: 'Dono da Loja', codigo: 101, login: 'admin', senha: cifrar('demonstracao'), pin: cifrar('2580'), perfil_id: 1, criado_em: agora() });
bd.transacao(() => popularDemo(bd, id));
// Contas já pagas, para a página de limite de crédito ter o que avaliar: dois pagam em dia, um sempre atrasa.
for (const [k, cli] of bd.todos(`SELECT id FROM clientes WHERE ativo = 1 AND id NOT IN (SELECT cliente_id FROM titulos WHERE status = 'aberto' AND cliente_id IS NOT NULL AND vencimento < ?) ORDER BY id LIMIT 3`, hoje()).entries())
  for (const n of [120, 90, 60, 35]) {
    const vence = somaDias(hoje(), -n), titulo = bd.inserir('titulos', { tipo: 'receber', cliente_id: cli.id, descricao: 'Conta antiga (exemplo)', emissao: somaDias(vence, -30), vencimento: vence, valor: 45000, pago: 45000, status: 'pago', criado_em: agora() });
    bd.inserir('baixas', { titulo_id: titulo, data: k < 2 ? vence : somaDias(vence, 25), quando: agora(), principal: 45000, forma: 'pix' });
  }
// Despesas fixas de seis meses, já pagas, para a página Como vai a loja ter do que tirar o lucro.
for (let k = 0; k < 6; k++) for (const [cat, valor, dia] of [['Aluguel', 220000, 5], ['Salários e encargos', 410000, 6], ['Contabilidade', 60000, 10]] as const) {
  const vence = `${somaMeses(`${hoje().slice(0, 7)}-01`, -k).slice(0, 7)}-${String(dia).padStart(2, '0')}`;
  if (vence > hoje()) continue;
  const t = bd.inserir('titulos', { tipo: 'pagar', categoria_id: bd.valor('SELECT id FROM categorias_fin WHERE nome = ?', cat), descricao: `${cat} (exemplo)`, emissao: vence, vencimento: vence, valor, pago: valor, status: 'pago', criado_em: agora() });
  bd.inserir('baixas', { titulo_id: t, data: vence, quando: agora(), principal: valor, forma: 'pix' });
}
// Mercadoria encalhada e um preço apertado, para a página Avisos de preço ter o que mostrar.
{
  const c = new Contexto(bd, montarUsuario(bd.um(`${SQL_USUARIO} WHERE u.id = ?`, id)!));
  for (const [nome, unidade, preco, custo4, qtd, dias] of [['Sela Australiana Completa', 'UN', 98000, 6100000, 3, 210], ['Pulverizador Manual 20 L', 'UN', 28900, 1850000, 6, 130], ['Chapéu de Palha Aba Larga', 'UN', 3500, 190000, 24, 75], ['Lona Plástica 4x5 m', 'UN', 8900, 845000, 12, 90]] as const) {
    const p = salvarProduto(c, { nome, unidade, preco, ncm: '82013000', perfil_fiscal_id: 1 });
    entrar(c, p, 'implantacao', { quantidade: qtd * 1000, custo4 });
    bd.destravar(() => bd.exec('UPDATE movimentos SET quando = ? WHERE produto_id = ?', `${somaDias(hoje(), -dias)} 08:00:00`, p));
  }
}
// Só neste banco de experiência: no sistema de verdade, cada pessoa tem a própria senha.
bd.exec('UPDATE usuarios SET senha = ?', cifrar('demonstracao'));
// Libera o Pix de teste, com um botão que finge o pagamento do cliente. Em uma loja de verdade ele não existe.
gravarNota(bd, 'loja_ficticia', true);
gravarConfig(bd, 'pix', { modo: 'teste' });
gravarConfig(bd, 'ia', { provedor: 'teste', token: '' });
bd.fechar();
process.env.BANCO = arq;
console.log('Demonstração: código 101 (Dono), 102 (Ana, caixa), 103 (Bruno, vendas) ou 104 (Carla, estoque). A senha de todos é "demonstracao".');
await import('./index.ts');
