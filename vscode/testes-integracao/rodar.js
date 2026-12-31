'use strict';
// Testes de integração: abre um VS Code de verdade (baixado pelo @vscode/test-electron) com a extensão
// em desenvolvimento e uma cópia de examples/ como pasta de trabalho, e roda suite/index.js dentro dele.
// Depois, abre mais duas janelas sem pasta nenhuma (confiável e restrita) e roda suite/sem-pasta.js.
// No Linux sem tela, rode com xvfb-run. VSCODE_VERSAO escolhe a versão (padrão: stable).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { downloadAndUnzipVSCode, runTests } = require('@vscode/test-electron');

const extensao = path.join(__dirname, '..');
function pastaDeTrabalho() {
  const trabalho = fs.mkdtempSync(path.join(os.tmpdir(), 'blipflow-ext-'));
  fs.cpSync(path.join(extensao, '..', 'examples'), path.join(trabalho, 'examples'), { recursive: true });
  return trabalho;
}

// A janela sem nenhuma pasta aberta, com a confiança do VS Code valendo. O runTests sempre passa
// --disable-workspace-trust, que deixa tudo confiável; por isso o VS Code é aberto aqui direto.
// restrito: a configuração do VS Code que abre a janela sem pasta no modo restrito.
async function semPasta(restrito) {
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'blipflow-vscode-dados-'));
  fs.mkdirSync(path.join(dados, 'User'), { recursive: true });
  fs.writeFileSync(path.join(dados, 'User', 'settings.json'), JSON.stringify({ 'security.workspace.trust.emptyWindow': !restrito }));
  const vscode = await downloadAndUnzipVSCode(process.env.VSCODE_VERSAO || 'stable');
  const codigo = await new Promise((certo, erro) => spawn(vscode, [
    '--no-sandbox', '--disable-gpu-sandbox', '--disable-updates', '--disable-extensions', '--skip-welcome', '--skip-release-notes',
    '--password-store=basic', `--user-data-dir=${dados}`, `--extensions-dir=${path.join(dados, 'extensoes')}`,
    `--extensionDevelopmentPath=${extensao}`, `--extensionTestsPath=${path.join(__dirname, 'suite', 'sem-pasta.js')}`,
  ], {
    stdio: ['ignore', 'inherit', 'inherit'],
    env: { ...process.env, BLIPFLOW_TRABALHO: pastaDeTrabalho(), BLIPFLOW_REPO: path.join(extensao, '..'), BLIPFLOW_RESTRITO: restrito ? '1' : '' },
  }).on('error', erro).on('exit', (c, sinal) => certo(c ?? sinal)));
  if (codigo !== 0) throw new Error(`testes sem pasta${restrito ? ' (modo restrito)' : ''} falharam: saída ${codigo}`);
}

(async () => {
  const trabalho = pastaDeTrabalho();
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'blipflow-vscode-dados-'));
  await runTests({
    version: process.env.VSCODE_VERSAO || 'stable',
    extensionDevelopmentPath: extensao,
    extensionTestsPath: path.join(__dirname, 'suite', 'index.js'),
    extensionTestsEnv: { BLIPFLOW_TRABALHO: trabalho, BLIPFLOW_REPO: path.join(extensao, '..'), BLIPFLOW_PRINTS: process.env.BLIPFLOW_PRINTS || '' },
    launchArgs: [trabalho, '--disable-extensions', '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes', '--password-store=basic', `--user-data-dir=${dados}`],
  });
  await semPasta(false);
  await semPasta(true);
})().catch((e) => { console.error(e); process.exit(1); });
