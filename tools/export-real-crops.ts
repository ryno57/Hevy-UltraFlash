import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  detectLayout,
  extractCellInk,
  INPUT_HEIGHT,
  INPUT_WIDTHS,
  motogp20InkOptions,
  motogp24FullscreenInkOptions,
  type CellKind,
  type GroundTruth,
} from '@hevy/core';
import { loadImageAsRgba, parseCliArgs } from './node-io';

/**
 * Export normalized real ink crops + labels for fine-tuning.
 *
 * Reads data/annotations/real/*.json (+ paired PNG in the same folder),
 * extracts each non-empty cell with the exact inference preprocessing, and
 * writes:
 *   <out>.json  { task, width, height, items: [{ label, file, row, kind }] }
 *   <out>.bin   concatenated float32 [N, height, width] crops (little-endian)
 *
 * Usage:
 *   npm run export-real -- --task numeric --out training/.cache/real-numeric
 *   npm run export-real -- --task numeric --exclude usaGP_quali,thaiGP_quali1,CzechGP_race \
 *       --out training/.cache/real-numeric-train
 */

const { flags } = parseCliArgs(process.argv.slice(2));
const task = flags.task === 'names' ? 'names' : 'numeric';
const datasetDir = path.resolve(typeof flags.dataset === 'string' ? flags.dataset : 'data/annotations/real');
const outBase = path.resolve(
  typeof flags.out === 'string' ? flags.out : `training/.cache/real-${task}`,
);
const exclude = new Set(
  (typeof flags.exclude === 'string' ? flags.exclude : '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
);
const only = new Set(
  (typeof flags.only === 'string' ? flags.only : '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
);

const KINDS: CellKind[] = task === 'numeric' ? ['pos', 'number', 'result', 'bestLap'] : ['driver'];
const width = INPUT_WIDTHS[task];
const height = INPUT_HEIGHT;

function labelFor(truth: GroundTruth['rows'][number], kind: CellKind): string {
  switch (kind) {
    case 'pos':
      return String(truth.pos);
    case 'number':
      return String(truth.number);
    case 'result':
      return truth.result.raw;
    case 'bestLap':
      return truth.bestLap.raw;
    case 'driver':
      return truth.driver;
  }
}

if (!existsSync(datasetDir)) {
  console.error(`Dataset directory not found: ${datasetDir}`);
  process.exit(1);
}

interface Item {
  label: string;
  file: string;
  row: number;
  kind: CellKind;
}

const items: Item[] = [];
const crops: Float32Array[] = [];
let skippedEmpty = 0;
let skippedBlank = 0;

const labelFiles = readdirSync(datasetDir)
  .filter((f) => f.endsWith('.json') && f !== 'manifest.json')
  .sort();

for (const labelFile of labelFiles) {
  const stem = labelFile.replace(/\.json$/, '');
  if ([...exclude].some((ex) => stem.includes(ex))) continue;
  if (only.size > 0 && ![...only].some((inc) => stem.includes(inc))) continue;
  const truth = JSON.parse(readFileSync(path.join(datasetDir, labelFile), 'utf8')) as GroundTruth & {
    file?: string;
  };
  const imageFile =
    truth.file && existsSync(path.join(datasetDir, truth.file))
      ? truth.file
      : existsSync(path.join(datasetDir, `${stem}.png`))
        ? `${stem}.png`
        : `${stem}.jpg`;
  const imagePath = path.join(datasetDir, imageFile);
  if (!existsSync(imagePath)) {
    console.error(`Missing image for ${labelFile}: ${imageFile}`);
    process.exit(1);
  }
  const image = await loadImageAsRgba(imagePath);
  const layout = detectLayout(image);
  if (!layout.ok || layout.rows.length !== truth.rows.length) {
    console.error(
      `Layout mismatch for ${labelFile}: detected ${layout.rows.length} rows, truth ${truth.rows.length}`,
    );
    process.exit(1);
  }
  for (const [rowIdx, rowGeo] of layout.rows.entries()) {
    const truthRow = truth.rows[rowIdx];
    for (const kind of KINDS) {
      const label = labelFor(truthRow, kind);
      if (label === '') {
        skippedBlank++;
        continue;
      }
      const extraction =
        layout.game === 'motogp20'
          ? motogp20InkOptions(rowIdx, kind)
          : layout.fullscreen
            ? motogp24FullscreenInkOptions(kind)
            : undefined;
      const crop = extractCellInk(image, rowGeo.cells[kind], kind, width, undefined, extraction);
      if (crop.empty) {
        skippedEmpty++;
        console.warn(`  skip empty crop: ${labelFile} row ${rowIdx + 1} ${kind} (label ${JSON.stringify(label)})`);
        continue;
      }
      items.push({ label, file: imageFile, row: rowIdx, kind });
      crops.push(crop.data);
    }
  }
}

if (items.length === 0) {
  console.error('No crops exported.');
  process.exit(1);
}

const all = new Float32Array(items.length * width * height);
crops.forEach((data, i) => all.set(data, i * width * height));

mkdirSync(path.dirname(outBase), { recursive: true });
writeFileSync(`${outBase}.bin`, Buffer.from(all.buffer, 0, all.byteLength));
writeFileSync(
  `${outBase}.json`,
  JSON.stringify({ task, width, height, count: items.length, items }, null, 2) + '\n',
  'utf8',
);

const byKind: Record<string, number> = {};
for (const item of items) byKind[item.kind] = (byKind[item.kind] ?? 0) + 1;
console.log(
  `Exported ${items.length} ${task} crops (${JSON.stringify(byKind)}) to ${outBase}.{json,bin} ` +
    `(skipped blank labels: ${skippedBlank}, empty crops: ${skippedEmpty})`,
);
