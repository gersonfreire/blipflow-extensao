'use strict';
// Roda os testes da extensão (testes/*.teste.js) com o node --test. Os nomes fogem dos padrões que o
// node --test da raiz do blipflow procura, para a suíte do blipflow não pegar estes arquivos.
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const arquivos = fs.readdirSync(__dirname).filter((f) => f.endsWith('.teste.js')).sort().map((f) => path.join(__dirname, f));
const r = spawnSync(process.execPath, ['--test', ...arquivos], { stdio: 'inherit' });
process.exit(r.status === null ? 1 : r.status);
