#!/usr/bin/env node
// Run after `npx expo export --platform web`, before deploying to Cloudflare
// Pages: node scripts/fix-web-assets.mjs [dist]
//
// Expo puts assets from packages (the @expo/vector-icons fonts, React
// Navigation's back-arrow images) under dist/assets/node_modules/. Wrangler's
// `pages deploy` never uploads a folder named node_modules, so on
// app.gifttrack.app every icon was missing. This moves that folder to
// dist/assets/vendor/ and rewrites the paths in the built files to match.

import fs from 'node:fs';
import path from 'node:path';

const dist = path.resolve(process.argv[2] ?? 'dist');
const from = path.join(dist, 'assets', 'node_modules');
const to = path.join(dist, 'assets', 'vendor');
const OLD = '/assets/node_modules/';
const NEW = '/assets/vendor/';

if (!fs.existsSync(from)) {
  console.log('fix-web-assets: no assets/node_modules folder, nothing to do');
  process.exit(0);
}
if (fs.existsSync(to)) {
  console.error(`fix-web-assets: ${to} already exists`);
  process.exit(1);
}
fs.renameSync(from, to);

let rewritten = 0;
const walk = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(p);
    } else if (/\.(js|html|css|json|map)$/.test(entry.name)) {
      const text = fs.readFileSync(p, 'utf8');
      if (text.includes(OLD)) {
        fs.writeFileSync(p, text.split(OLD).join(NEW));
        rewritten++;
      }
    }
  }
};
walk(dist);

console.log(`fix-web-assets: moved assets/node_modules to assets/vendor, rewrote ${rewritten} file(s)`);
