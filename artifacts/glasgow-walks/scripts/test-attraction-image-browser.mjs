import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import ts from 'typescript';

const source = (await readFile('src/attraction-image.ts', 'utf8')).replace("export { IMAGE_KEY_PATTERN, validateImageMetadata } from './attractions';", '');
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText.replaceAll('export ', '');
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
try {
  const page = await browser.newPage();
  await page.route('**/*', route => route.abort());
  await page.setContent('<!doctype html><title>Image processing test</title>');
  await page.addScriptTag({ content: code + '\nwindow.testPrepareImage = prepareImage;' });
  const result = await page.evaluate(async () => {
    const canvas = document.createElement('canvas'); canvas.width = 2000; canvas.height = 1000;
    canvas.getContext('2d').fillRect(0, 0, 2000, 1000);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    const out = await window.testPrepareImage(new File([blob], 'test.png', { type: 'image/png' }));
    const bitmap = await createImageBitmap(out.blob);
    const dimensions = [bitmap.width, bitmap.height]; bitmap.close();
    const rejects = [];
    for (const file of [new File(['bad'], 'bad.png', { type: 'image/png' }), new File([blob], 'bad.jpg', { type: 'image/jpeg' }), new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'large.png', { type: 'image/png' })]) {
      try { await window.testPrepareImage(file); rejects.push(false); } catch { rejects.push(true); }
    }
    return { dimensions, type: out.blob.type, extension: out.extension, rejects };
  });
  assert.deepEqual(result, { dimensions: [1600, 800], type: 'image/png', extension: 'png', rejects: [true, true, true] });
  console.log('Browser image checks passed: real decode, 1600px resize and re-encode, invalid bytes/type and oversize rejected.');
} finally { await browser.close(); }
