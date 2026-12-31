'use strict';
const fs = require('fs');
const path = require('path');

function lerEnv(arquivo) {
  const env = {};
  if (!fs.existsSync(arquivo)) return env;
  // Sem o BOM que o Bloco de Notas e o PowerShell 5.1 põem no começo do arquivo.
  for (const linha of fs.readFileSync(arquivo, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    if (/^\s*#/.test(linha) || !linha.includes('=')) continue;
    const i = linha.indexOf('=');
    env[linha.slice(0, i).trim()] = linha.slice(i + 1).trim();
  }
  return env;
}

function carregar(raiz = process.cwd()) {
  const env = { ...lerEnv(path.join(raiz, '.env')), ...process.env };
  const arq = path.join(raiz, 'bots.json');
  const bots = fs.existsSync(arq) ? JSON.parse(fs.readFileSync(arq, 'utf8').replace(/^\uFEFF/, '')).bots || {} : {};
  return { env, bots, raiz };
}

// Header "Key <base64(id:chave)>": forma 1 completa (authEnv) ou forma 2 (BLIP_ID_x + BLIP_ACCESSKEY_x).
function credencial(bot, env) {
  const direto = env[bot.authEnv];
  if (direto) {
    if (!/^Key\s+\S+/.test(direto)) throw new Error(`${bot.authEnv} deve começar com "Key " (um GUID é o Id da chave, não a chave)`);
    return direto;
  }
  const sufixo = String(bot.authEnv || '').replace(/^BLIP_AUTH_/, '');
  const id = env[`BLIP_ID_${sufixo}`];
  const chave = env[`BLIP_ACCESSKEY_${sufixo}`];
  if (!id || !chave) throw new Error(`defina ${bot.authEnv} ou BLIP_ID_${sufixo} + BLIP_ACCESSKEY_${sufixo} no .env`);
  return 'Key ' + Buffer.from(`${id}:${chave}`, 'utf8').toString('base64');
}

// Chave recebida por parâmetro (do cofre do editor, por exemplo), sem passar pelo .env nem pelo ambiente.
// Aceita o cabeçalho pronto ("Key <base64>") ou { id, chave } (o Id e a chave de acesso do portal).
// Nunca devolve a chave no texto de um erro.
function credencialInformada(valor) {
  if (valor && typeof valor === 'object') {
    if (!valor.id || !valor.chave) throw new Error('a credencial por parâmetro deve ter "id" e "chave"');
    return 'Key ' + Buffer.from(`${valor.id}:${valor.chave}`, 'utf8').toString('base64');
  }
  if (typeof valor !== 'string' || !/^Key\s+\S+/.test(valor.trim())) throw new Error('a credencial por parâmetro deve começar com "Key " (um GUID é o Id da chave, não a chave)');
  return valor.trim();
}

// O identificador embutido na chave, para conferir se ela é do bot certo antes de qualquer chamada.
function idDaChave(auth) {
  try { return Buffer.from(auth.replace(/^Key\s+/, ''), 'base64').toString('utf8').split(':')[0]; } catch { return null; }
}

module.exports = { lerEnv, carregar, credencial, credencialInformada, idDaChave };
