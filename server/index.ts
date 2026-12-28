import { spawn } from 'node:child_process';
import { networkInterfaces } from 'node:os';
import { criarApp } from './app.ts';
import { Banco } from './banco.ts';
import { hoje } from './nucleo.ts';
import { rotinaCopia } from './servicos/copia.ts';
import { conferidoHoje, verificar } from './servicos/seguranca.ts';
import { rotinaCredito } from './servicos/credito.ts';
import { rotinaDiaria } from './servicos/conferencia.ts';

const bd = new Banco(process.env.BANCO || 'dados/loja.db');
const { app, fiscal, boletos, pix } = await criarApp(bd, { log: true });
const porta = Number(process.env.PORTA || 3333);
/** O Iniciar.bat pede para abrir o navegador, e só quando já dá para usar. */
const abrirNavegador = () => { if (process.env.ABRIR === '1' && process.platform === 'win32') spawn('cmd', ['/c', 'start', '', `http://localhost:${porta}`], { stdio: 'ignore', detached: true }).unref(); };
try {
  await app.listen({ port: porta, host: process.env.HOST || '0.0.0.0' });
} catch (e) {
  if ((e as { code?: string }).code !== 'EADDRINUSE') throw e;
  console.log(`\n  O sistema já está aberto em outra janela. Use http://localhost:${porta}\n  Se nenhuma outra janela preta estiver aberta, reinicie o computador e tente de novo.\n`);
  abrirNavegador();
  bd.fechar();
  process.exit(0);
}

console.log(`\n  Sistema da loja no ar.\n  Neste computador:  http://localhost:${porta}`);
for (const i of Object.values(networkInterfaces()).flat()) if (i?.family === 'IPv4' && !i.internal) console.log(`  Outros aparelhos:  http://${i.address}:${porta}`);
console.log('\n  Deixe esta janela aberta enquanto a loja estiver funcionando.\n');
abrirNavegador();

let ultimoBackup = '';
let ultimaLista = '';
let ocupado = false;
async function rotina() {
  if (ocupado) return;
  ocupado = true;
  try {
    if (ultimoBackup !== hoje()) {
      bd.backup(hoje());
      ultimoBackup = hoje();
    }
    if (!conferidoHoje(bd)) {
      const r = verificar(bd);
      if (!r.ok) console.log('\n  ATENÇÃO: a conferência de segurança encontrou um problema. Veja em Segurança, no sistema.\n');
    }
    if (ultimaLista !== hoje()) {
      rotinaDiaria(bd);
      rotinaCredito(bd);
      ultimaLista = hoje();
    }
    // Uma fila com defeito não pode parar a outra.
    for (const fila of [() => fiscal.processarFila(), () => boletos.rotina(), () => pix.rotina(), () => rotinaCopia(bd)]) await fila().catch((e) => console.error('Rotina automática:', e));
  } catch (e) {
    console.error('Rotina automática:', e);
  } finally {
    ocupado = false;
  }
}
const relogio = setInterval(rotina, 30_000);
void rotina();

for (const s of ['SIGINT', 'SIGTERM'] as const) {
  process.on(s, async () => {
    clearInterval(relogio);
    await app.close();
    bd.backup(hoje());
    bd.fechar();
    process.exit(0);
  });
}
