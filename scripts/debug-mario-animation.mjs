#!/usr/bin/env node
/**
 * Playwright visual verification script for Character Rigging & Animation.
 * Loads a GLB model into the running Mesh Editor, applies an Auto-Rig preset,
 * previews multiple Character Animation clips, and saves screenshots for inspection.
 *
 * Usage:
 *   node scripts/debug-mario-animation.mjs [options]
 *
 * Options:
 *   --url=<url>        App URL (default: http://localhost:8080)
 *   --model=<path>     Path to GLB model (default: docs/models/mario.glb)
 *   --preset=<id>      Rig preset: humanoid | chibi | mixamo_65 | quadruped | spine_chain (default: mixamo_65)
 *   --out=<dir>        Output directory for screenshots (default: tmp/anim-debug)
 *   --clips=<csv>      Comma-separated clip IDs (default: idle,idle_heroic,walk,run,jump,wave)
 */
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(path.resolve('package.json'));
const { chromium } = require('@playwright/test');

function getArg(name, fallback) {
  const prefix = `--${name}=`;
  const found = process.argv.slice(2).find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

const appUrl = getArg('url', 'http://localhost:8080');
const modelPath = path.resolve(getArg('model', 'docs/models/mario.glb'));
const preset = getArg('preset', 'mixamo_65');
const outDir = path.resolve(getArg('out', 'tmp/anim-debug'));
const clips = getArg('clips', 'idle,idle_heroic,walk,run,jump,wave')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

fs.mkdirSync(outDir, { recursive: true });

console.log(`[debug-mario-animation] URL: ${appUrl}`);
console.log(`[debug-mario-animation] Model: ${modelPath}`);
console.log(`[debug-mario-animation] Preset: ${preset}`);
console.log(`[debug-mario-animation] Output: ${outDir}`);

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });

page.on('console', (msg) => {
  if (msg.type() === 'error') {
    console.error(`[browser error]`, msg.text());
  }
});

await page.goto(appUrl, { waitUntil: 'networkidle' });
await page.waitForTimeout(1000);

// Load model via hidden file input
await page.setInputFiles('#modelFileInput', modelPath);
await page.waitForTimeout(2000);

// Dismiss welcome/help modal if open
await page.keyboard.press('Escape');
await page.evaluate(() => {
  const hm = document.getElementById('helpModal');
  if (hm) {
    if (typeof hm.close === 'function') hm.close();
    hm.removeAttribute('open');
    hm.style.display = 'none';
  }
});
await page.waitForTimeout(300);
await page.screenshot({ path: path.join(outDir, '01_model_loaded.png') });

// Open Rigging & Weight Paint dialog
await page.evaluate(() => {
  const dlg = document.getElementById('dialog-rigging');
  if (dlg) dlg.style.display = 'flex';
});
await page.waitForTimeout(400);

// Select rig preset and run Auto-Rig Mesh
await page.selectOption('#selectRigPreset', preset);
await page.click('#btnCreateAutoRig');
await page.waitForTimeout(1500);
await page.screenshot({ path: path.join(outDir, `02_rigged_${preset}.png`) });

// Switch to Character Animation dialog
await page.evaluate(() => {
  const dlgRig = document.getElementById('dialog-rigging');
  if (dlgRig) dlgRig.style.display = 'none';
  const dlgChar = document.getElementById('dialog-character-animation');
  if (dlgChar) dlgChar.style.display = 'flex';
});
await page.waitForTimeout(400);

// Preview each requested clip and save screenshot
for (let i = 0; i < clips.length; i++) {
  const clipId = clips[i];
  const num = String(i + 3).padStart(2, '0');
  const selector = `[data-char-clip="${clipId}"]`;
  const btn = await page.$(selector);
  if (!btn) {
    console.warn(`[debug-mario-animation] Clip button not found: ${clipId}`);
    continue;
  }
  await page.click(selector);
  await page.waitForTimeout(600);
  const filePath = path.join(outDir, `${num}_${preset}_${clipId}.png`);
  await page.screenshot({ path: filePath });
  console.log(`[debug-mario-animation] Saved ${filePath}`);
}

await browser.close();
console.log('[debug-mario-animation] Finished.');
