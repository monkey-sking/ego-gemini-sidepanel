#!/usr/bin/env node
// Static validation of the store package against Chrome Web Store hard requirements.
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const errors = [];
const warns = [];
const ok = (m) => console.log(`  ✓ ${m}`);
const bad = (m) => { errors.push(m); console.log(`  ✗ ${m}`); };
const warn = (m) => { warns.push(m); console.log(`  ! ${m}`); };

const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));

console.log('manifest');
if (manifest.manifest_version === 3) ok('manifest_version = 3'); else bad('not MV3');
if (/^\d+(\.\d+){0,3}$/.test(manifest.version)) ok(`version ${manifest.version}`); else bad('bad version format');
if (manifest.name.length <= 45) ok(`name length ${manifest.name.length} ≤ 45`); else bad(`name too long (${manifest.name.length})`);
if (manifest.description.length <= 132) ok(`description length ${manifest.description.length} ≤ 132`); else bad(`description ${manifest.description.length} > 132`);
if (manifest.default_locale) ok(`default_locale ${manifest.default_locale}`); else warn('no default_locale (fine if single language)');

// referenced files exist
const refs = new Set();
const add = (p) => { if (typeof p === 'string') refs.add(p); };
if (manifest.background?.service_worker) add(manifest.background.service_worker);
for (const ic of Object.values(manifest.icons ?? {})) add(ic);
for (const ic of Object.values(manifest.action?.default_icon ?? {})) add(ic);
for (const cs of manifest.content_scripts ?? []) for (const js of cs.js ?? []) add(js);
for (const rr of manifest.declarative_net_request?.rule_resources ?? []) add(rr.path);
for (const r of refs) (existsSync(join(root, r)) ? ok(`exists: ${r}`) : bad(`missing: ${r}`));

// rules.json sanity
const rules = JSON.parse(readFileSync(join(root, 'rules.json'), 'utf8'));
if (Array.isArray(rules) && rules.every((r) => r.id && r.action && r.condition)) ok(`rules.json: ${rules.length} rule(s) valid shape`);
else bad('rules.json malformed');

// no remote code / eval in shipped JS
const jsFiles = (dir) => readdirSync(join(root, dir), { withFileTypes: true })
  .flatMap((e) => e.isDirectory() ? jsFiles(join(dir, e.name)) : (e.name.endsWith('.js') ? [join(dir, e.name)] : []));
for (const rel of jsFiles('.')) {
  if (rel.startsWith('dist') || rel.startsWith('store') || rel.startsWith('scripts')) continue;
  const src = readFileSync(join(root, rel), 'utf8');
  if (/\beval\s*\(/.test(src)) bad(`eval() in ${rel}`);
  const remoteImport = [...src.matchAll(/(?:import|importScripts)\s*\(\s*['"`](https?:[^'"`]+)/g)].map((m) => m[1]);
  if (remoteImport.length) bad(`remote import in ${rel}: ${remoteImport.join(', ')}`);
}
if (!errors.some((e) => /eval|remote import/.test(e))) ok('no eval() / remote code imports in shipped JS');

// forbidden entries in dist zips
const distDir = join(root, 'dist');
if (existsSync(distDir)) {
  const { execSync } = await import('node:child_process');
  for (const f of readdirSync(distDir).filter((f) => f.endsWith('.zip'))) {
    const list = execSync(`unzip -l "${join(distDir, f)}"`, { encoding: 'utf8' });
    if (list.includes('_metadata') || list.includes('.git/')) bad(`${f} contains forbidden entries`); else ok(`${f}: no _metadata/.git`);
  }
}

console.log(`\n${errors.length ? `FAILED (${errors.length})` : 'PASSED'}${warns.length ? `, ${warns.length} warning(s)` : ''}`);
process.exit(errors.length ? 1 : 0);
