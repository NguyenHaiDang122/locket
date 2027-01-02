'use strict';

const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env'), quiet: true });

const { loadConfig } = require('./config');
const { openDatabase } = require('./db');
const { SettingsRepository } = require('./repositories/settingsRepository');
const { hashPassword } = require('./services/securityService');

const password = process.argv[2] || '';
if (password.length < 8 || password.length > 128) {
  console.error('Cach dung: node portal/set-admin-password.js <mat_khau_tu_8_ky_tu>');
  process.exit(1);
}

const config = loadConfig();
const db = openDatabase(config.dbPath);
try {
  const settingsRepo = new SettingsRepository(db);
  settingsRepo.set('admin_password_hash', hashPassword(password), new Date().toISOString());
  console.log('Da luu mat khau Admin vao DB:', config.dbPath);
} finally {
  db.close();
}
