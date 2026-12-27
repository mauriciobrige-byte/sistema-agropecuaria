/* Uso, no computador do sistema:  npm run senha -- usuario novaSenha */
import { cifrar, validarSenha } from './autenticacao.ts';
import { Banco } from './banco.ts';

const [login, senha] = process.argv.slice(2);
if (!login || !senha) {
  console.log('Uso: npm run senha -- usuario novaSenha');
  process.exit(1);
}
validarSenha(senha);
const bd = new Banco(process.env.BANCO || 'dados/loja.db');
const u = bd.um('SELECT id, nome FROM usuarios WHERE login = ?', login);
if (!u) console.log('Usuário não encontrado. Existentes:', bd.todos('SELECT login FROM usuarios').map((x) => x.login).join(', '));
else {
  bd.atualizar('usuarios', u.id, { senha: cifrar(senha), trocar_senha: 1, ativo: 1 });
  bd.exec('DELETE FROM sessoes WHERE usuario_id = ?', u.id);
  console.log(`Senha de ${u.nome} redefinida. No próximo acesso o sistema pedirá uma nova.`);
}
bd.fechar();
