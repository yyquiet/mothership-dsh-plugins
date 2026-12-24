import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildDevPackage } from '../scripts/dev-build.mjs';
import { fileURLToPath } from 'node:url';
import { thirdPartyNotices } from '../scripts/notices.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const input = file => ({inputs:{[file]:{}}});

test('notices cover all build graphs, deduplicate packages and normalize line endings', async () => {
  const graphs = [
    input('node_modules/mdast-util-from-markdown/index.js'),
    input('node_modules/@radix-ui/react-slot/dist/index.mjs'),
    input('node_modules/fflate/esm/browser.js'),
    input('node_modules/tslib/tslib.es6.mjs'),
  ];
  const text = await thirdPartyNotices(root, graphs);
  assert.equal(text, await thirdPartyNotices(root, [...graphs.toReversed(), ...graphs]));
  assert.equal(text.match(/^fflate@/gm)?.length, 1);
  assert.match(text, /Arjun Barrett/);
  assert.match(text, /Microsoft Corporation/);
  assert.match(text, /^@radix-ui\/react-slot@/m);
  assert.match(text, /^mdast-util-from-markdown@/m);
  assert.doesNotMatch(text, /\r|[ \t]$/m);
});

test('the distributed notice contains runtime parser, controls and worker license texts', async () => {
  const notices = await readFile(new URL('../THIRD_PARTY_NOTICES.txt', import.meta.url), 'utf8');
  for (const [name, version] of Object.entries(manifest.devDependencies)) {
    if (!/^(?:fflate$|@radix-ui\/|mdast-util-|micromark-extension-)/.test(name)) continue;
    assert.ok(notices.includes(`\n${name}@${version}\n`), name);
  }
  assert.match(notices, /^micromark@/m);
  assert.doesNotMatch(notices, /\r|[ \t]$/m);
});

test('isolated development builds reproduce both clients and the complete release notice', async t => {
  const stage = await mkdtemp(join(tmpdir(), 'bui-build-'));
  t.after(() => rm(stage, {recursive:true, force:true}));
  await buildDevPackage(root, stage, process.env);
  for (const file of ['client.js', 'client.openui.js', 'THIRD_PARTY_NOTICES.txt']) {
    const staged = await readFile(join(stage, file));
    const release = await readFile(join(root, file));
    assert.ok(staged.equals(release), `${file} differs from the release. Rebuild with npm run build.`);
  }
});

test('full build requires a license for code used only by the lazy chunk', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'bui-notice-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  await cp(join(root, 'scripts'), join(dir, 'scripts'), {recursive:true});
  await cp(join(root, 'package.json'), join(dir, 'package.json'));
  await symlink(join(root, 'node_modules'), join(dir, 'node_modules'), 'junction');
  const lazy = join(dir, 'src/node_modules/lazy-only');
  await mkdir(lazy, {recursive:true});
  await writeFile(join(lazy, 'package.json'), JSON.stringify({name:'lazy-only',version:'1.0.0'}));
  await writeFile(join(lazy, 'index.js'), 'export const label = "lazy";');
  await writeFile(join(dir, 'src/openui.tsx'), "export { label } from 'lazy-only';");
  await writeFile(join(dir, 'src/host.tsx'), 'export const name = "test";');
  await writeFile(join(dir, 'src/spreadsheet-worker.ts'), 'self.onmessage = () => {};');
  const build = () => promisify(execFile)(process.execPath, ['scripts/build.mjs'], {cwd:dir});
  await assert.rejects(build(), /Missing license for lazy-only@1\.0\.0/);
  await writeFile(join(lazy, 'LICENSE'), 'Test fixture license');
  await build();
  assert.match(await readFile(join(dir, 'THIRD_PARTY_NOTICES.txt'), 'utf8'), /lazy-only@1\.0\.0\n\nTest fixture license/);
});
