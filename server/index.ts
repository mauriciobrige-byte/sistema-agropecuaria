import { networkInterfaces } from 'node:os';
import { criarApp } from './app.ts';
import { Banco } from './banco.ts';
import { hoje } from './nucleo.ts';
import { rotinaDiaria } from './servicos/conferencia.ts';

const bd = new Banco(process.env.BANCO || 'dados/loja.db');
const { app, fiscal, boletos } = await criarApp(bd, { log: true });
const porta = Number(process.env.PORTA || 3333);
await app.listen({ port: porta, host: process.env.HOST || '0.0.0.0' });

console.log(`\n  Sistema da loja no ar.\n  Neste computador:  http://localhost:${porta}`);
for (const i of Object.values(networkInterfaces()).flat()) if (i?.family === 'IPv4' && !i.internal) console.log(`  Outros aparelhos:  http://${i.address}:${porta}`);
console.log('\n  Deixe esta janela aberta enquanto a loja estiver funcionando.\n');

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
    if (ultimaLista !== hoje()) {
      rotinaDiaria(bd);
      ultimaLista = hoje();
    }
    // Uma fila com defeito não pode parar a outra.
    for (const fila of [() => fiscal.processarFila(), () => boletos.rotina()]) await fila().catch((e) => console.error('Rotina automática:', e));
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
