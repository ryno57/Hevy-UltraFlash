// Copies the ONNX Runtime Web WASM runtime into apps/web/public/ort so the
// static site can serve it without any CDN dependency. Runs automatically
// before `dev` / `build` (see apps/web/package.json).

import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const candidates = [
  path.join(root, 'node_modules', 'onnxruntime-web', 'dist'),
  path.join(root, 'apps', 'web', 'node_modules', 'onnxruntime-web', 'dist'),
];
const srcDir = candidates.find((p) => existsSync(p));
if (!srcDir) {
  console.error('onnxruntime-web is not installed. Run npm install first.');
  process.exit(1);
}

const dstDir = path.join(root, 'apps', 'web', 'public', 'ort');
mkdirSync(dstDir, { recursive: true });

const files = ['ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.mjs'];
for (const file of files) {
  const src = path.join(srcDir, file);
  const dst = path.join(dstDir, file);
  if (!existsSync(src)) {
    console.error(`Missing ORT runtime file: ${src}`);
    process.exit(1);
  }
  const same = existsSync(dst) && statSync(dst).size === statSync(src).size;
  if (!same) copyFileSync(src, dst);
}
console.log('ORT Web runtime ready in apps/web/public/ort');
