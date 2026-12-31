'use strict';
// Gera dist/extension.js (a extensão com o blipflow de ../src dentro) e, com --testes, out/nucleo.js
// (só a lógica que não depende do VS Code, para os testes do node --test).
const esbuild = require('esbuild');
const { execSync } = require('child_process');
const producao = process.argv.includes('--producao');
// O commit do blipflow empacotado, que o doctor mostra.
let commit = 'desconhecido';
try { commit = execSync('git rev-parse --short HEAD', { cwd: __dirname, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || commit; } catch { /* fora de um repositório git */ }
const comum = { bundle: true, platform: 'node', target: 'node18', format: 'cjs', logLevel: 'warning', define: { BLIPFLOW_COMMIT: JSON.stringify(commit) } };
const tarefas = [
  esbuild.build({ ...comum, entryPoints: ['src/extension.ts'], outfile: 'dist/extension.js', external: ['vscode'], sourcemap: !producao, minify: producao }),
];
if (process.argv.includes('--testes')) {
  tarefas.push(esbuild.build({ ...comum, entryPoints: ['src/nucleo/index.ts'], outfile: 'out/nucleo.js' }));
}
Promise.all(tarefas).catch(() => process.exit(1));
