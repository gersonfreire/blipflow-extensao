#!/usr/bin/env node
'use strict';
require('../src/cli').executar(process.argv.slice(2)).then(
  (codigo) => { process.exitCode = codigo; },
  (e) => { console.error(`erro: ${e.message}`); process.exitCode = 2; },
);
