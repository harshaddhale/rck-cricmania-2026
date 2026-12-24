import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

// Vercel loads each of these files by itself, so one can fail to start even when the other tests pass.
test('every API file starts by itself', () => {
  const dir = new URL('../api/', import.meta.url);
  for (const file of readdirSync(dir)) assert.doesNotThrow(() => execFileSync(process.execPath, [new URL(file, dir).pathname], { stdio: 'pipe' }), file);
});
