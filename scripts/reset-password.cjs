#!/usr/bin/env node
'use strict';

// Reset administrativo de senha do Meu Dinheiro (Neon ou .local-data.json).
//
// Uso:
//   node scripts/reset-password.cjs --list
//   node scripts/reset-password.cjs <usuario>              (gera senha temporaria forte)
//   node scripts/reset-password.cjs <usuario> <nova-senha> (define a senha informada)
//   adicione --logout para encerrar todas as sessoes abertas do usuario
//
// Le DATABASE_URL do .env (ou aceita variavel de ambiente). Num banco Neon,
// o script funciona sem servidor e nunca imprime o hash.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');

(function loadEnv() {
  for (const file of ['.env', '.env.local']) {
    try {
      const raw = fs.readFileSync(path.join(ROOT, file), 'utf8');
      raw.split(/\r?\n/).forEach((line) => {
        const t = line.trim();
        if (!t || t.startsWith('#')) return;
        const i = t.indexOf('=');
        if (i === -1) return;
        const key = t.slice(0, i).trim();
        let val = t.slice(i + 1).trim().replace(/^["']|["']$/g, '');
        if (key && !(key in process.env)) process.env[key] = val;
      });
    } catch (e) { /* arquivo ausente: tudo bem */ }
  }
})();

const { hashPassword, verifyPassword } = require(path.join(ROOT, 'lib', 'auth.js'));

function normUser(v) {
  return String(v || '').trim().toLowerCase();
}

function genPassword() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  let out = '';
  const bytes = crypto.randomBytes(14);
  for (let i = 0; i < bytes.length; i++) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

async function getSql() {
  const { neon } = await import('@neondatabase/serverless');
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL ausente (.env). Rode no PC onde o .env existe.');
  return neon(process.env.DATABASE_URL);
}

async function main() {
  const args = process.argv.slice(2);
  const logout = args.includes('--logout');
  const rest = args.filter((a) => a !== '--logout');
  const useDb = !!process.env.DATABASE_URL;

  if (!useDb) {
    console.log('DATABASE_URL não encontrada — usando o banco local .local-data.json');
  }

  if (rest[0] === '--list') {
    if (useDb) {
      const sql = await getSql();
      const rows = await sql`SELECT id, username, created_at FROM users ORDER BY id`;
      if (!rows.length) console.log('Nenhum usuário cadastrado.');
      rows.forEach((r) => console.log(`#${r.id}  ${r.username}  (criado em ${new Date(r.created_at).toLocaleString('pt-BR')})`));
    } else {
      const db = JSON.parse(fs.readFileSync(path.join(ROOT, '.local-data.json'), 'utf8'));
      (db.users || []).forEach((u) => console.log(`#${u.id}  ${u.username}`));
    }
    return;
  }

  const username = normUser(rest[0]);
  if (!username) {
    console.log('Uso: node scripts/reset-password.cjs <usuario> [nova-senha] [--logout]');
    console.log('     node scripts/reset-password.cjs --list');
    process.exitCode = 1;
    return;
  }
  let password = rest[1] ? String(rest[1]) : '';
  const generated = !password;
  if (generated) password = genPassword();
  if (password.length < 6) {
    console.log('A senha deve ter ao menos 6 caracteres.');
    process.exitCode = 1;
    return;
  }

  const db = require(path.join(ROOT, 'lib', 'db.js'));
  const user = await db.getUserByUsername(username);
  if (!user) {
    console.log(`Usuário "${username}" não encontrado. Use --list para ver os cadastrados.`);
    process.exitCode = 1;
    return;
  }

  await db.setPassword(user.id, hashPassword(password));
  if (logout) {
    if (db.deleteSessionsForUser) await db.deleteSessionsForUser(user.id);
    else if (useDb) { const sql = await getSql(); await sql`DELETE FROM sessions WHERE user_id = ${user.id}`; }
  }

  const check = await db.getUserByUsername(username);
  const ok = !!check && verifyPassword(password, check.password_hash);
  console.log(`Senha redefinida para "${user.username}" (id ${user.id}).`);
  if (generated) console.log(`Senha temporária: ${password}`);
  console.log(ok ? 'Verificação: OK (login com a nova senha funcionará).' : 'AVISO: verificação falhou — confira o banco.');
  if (logout) console.log('Sessões abertas do usuário foram encerradas.');
  if (generated) console.log('Entre no app e troque a senha em: Mais → Dados e privacidade → Trocar senha.');
}

main().catch((e) => {
  console.error('ERRO:', e && e.message ? e.message : e);
  process.exitCode = 1;
});
