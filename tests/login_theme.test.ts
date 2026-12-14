import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

process.env.PACE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pace-login-theme-'));

const { db } = await import('../server/db');
const { THEME_OPTIONS } = await import('../src/utils/theme');
const { THEME_IDS } = await import('../src/utils/themeIds');

test('login theme is unset by default, can be set, changed and cleared', () => {
  assert.equal(db.getLoginTheme(), null);
  assert.equal(db.setLoginTheme('midnight-blue'), 'midnight-blue');
  assert.equal(db.getLoginTheme(), 'midnight-blue');
  assert.equal(db.setLoginTheme('neumorphic'), 'neumorphic');
  assert.equal(db.getLoginTheme(), 'neumorphic');
  assert.equal(db.setLoginTheme(null), null);
  assert.equal(db.getLoginTheme(), null);
});

test('login theme rejects unknown themes', () => {
  assert.throws(() => db.setLoginTheme('hot-pink'), /available themes/);
  assert.equal(db.getLoginTheme(), null);
});

test('server theme list matches the themes the app offers', () => {
  assert.deepEqual([...THEME_IDS], THEME_OPTIONS.map((t) => t.id));
});
