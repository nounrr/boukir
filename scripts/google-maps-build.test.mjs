import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveConfig } from 'vite';

test('production builds keep the root Maps key and prefer an explicit frontend key', async () => {
  const configFile = fileURLToPath(new URL('../vite.config.ts', import.meta.url));
  const before = process.cwd();
  const fixture = await mkdtemp(path.join(tmpdir(), 'boukir-maps-env-'));
  const inherited = process.env.VITE_GOOGLE_MAPS_API_KEY;
  delete process.env.VITE_GOOGLE_MAPS_API_KEY;
  try {
    await mkdir(path.join(fixture, 'frontend'));
    await writeFile(path.join(fixture, '.env.production.local'), 'VITE_GOOGLE_MAPS_API_KEY=test-root-browser-key\nSERVER_SECRET=never-public\n');
    process.chdir(fixture);
    let config = await resolveConfig({ configFile, mode: 'production' }, 'build');
    assert.equal(JSON.parse(config.define['import.meta.env.VITE_GOOGLE_MAPS_API_KEY']), 'test-root-browser-key', 'a release with only the root env stays configured');
    assert.ok(!JSON.stringify(config.define).includes('never-public'), 'server environment is not exposed');
    await writeFile(path.join(fixture, 'frontend/.env.production.local'), 'VITE_GOOGLE_MAPS_API_KEY=test-frontend-browser-key\n');
    config = await resolveConfig({ configFile, mode: 'production' }, 'build');
    assert.equal(JSON.parse(config.define['import.meta.env.VITE_GOOGLE_MAPS_API_KEY']), 'test-frontend-browser-key');
  } finally {
    process.chdir(before);
    if (inherited === undefined) delete process.env.VITE_GOOGLE_MAPS_API_KEY;
    else process.env.VITE_GOOGLE_MAPS_API_KEY = inherited;
    await rm(fixture, { recursive: true, force: true });
  }
});
