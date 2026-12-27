/* Uso, no computador do sistema:  npm run senha -- codigo novaSenha */
import { cifrar, validarSenha } from './autenticacao.ts';
import { Banco } from './banco.ts';

const [quem, senha] = process.argv.slice(2);
if (!quem || !senha) {
  console.log('Uso: npm run senha -- codigo novaSenha');
  process.exit(1);
}
validarSenha(senha);
const bd = new Banco(process.env.BANCO || 'dados/loja.db');
const u = bd.um('SELECT id, nome FROM usuarios WHERE CAST(codigo AS TEXT) = ? OR login = ? ORDER BY CAST(codigo AS TEXT) = ? DESC', quem, quem, quem);
if (!u) console.log('Código não encontrado. Existentes:', bd.todos('SELECT codigo, nome FROM usuarios ORDER BY codigo').map((x) => `${x.codigo} (${x.nome})`).join(', '));
else {
  bd.atualizar('usuarios', u.id, { senha: cifrar(senha), trocar_senha: 1, ativo: 1 });
  bd.exec('DELETE FROM sessoes WHERE usuario_id = ?', u.id);
  console.log(`Senha de ${u.nome} redefinida. No próximo acesso o sistema pedirá uma nova.`);
}
bd.fechar();
