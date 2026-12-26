import path from 'node:path';
import { recognizeScoreboard, type Session } from '@hevy/core';
import { createNodeRecognizer, loadImageAsRgba, parseCliArgs } from './node-io';

const { positional, flags } = parseCliArgs(process.argv.slice(2));
const imagePath = positional[0];
if (!imagePath) {
  console.error('Usage: npm run run-image -- <image.png> [--session race|quali|sprint] [--model-dir apps/web/public/models] [--debug]');
  process.exit(1);
}

const modelDir = path.resolve(typeof flags['model-dir'] === 'string' ? flags['model-dir'] : 'apps/web/public/models');
const sessionFlag = typeof flags.session === 'string' ? (flags.session as Session) : null;

const t0 = performance.now();
const recognizer = await createNodeRecognizer(modelDir);
const image = await loadImageAsRgba(imagePath);
const result = await recognizeScoreboard(image, recognizer.recognize, { session: sessionFlag });
const total = performance.now() - t0;

if (flags.debug) {
  console.error(
    JSON.stringify(
      {
        layout: {
          ok: result.layout.ok,
          warnings: result.layout.warnings,
          rows: result.layout.rows.length,
          rowPitch: result.layout.rowPitch,
          scale: result.layout.scale,
          badgeCenterX: result.layout.badgeCenterX,
          badgeWidth: result.layout.badgeWidth,
        },
        quality: result.quality,
        timingsMs: result.timingsMs,
        totalMs: Math.round(total),
        cells: result.cells.map((c) => ({
          row: c.row,
          kind: c.kind,
          empty: c.crop.empty,
          textRatio: Number(c.crop.textRatio.toFixed(3)),
          box: c.box,
        })),
      },
      null,
      2,
    ),
  );
}

console.log(JSON.stringify(result.scoreboard, null, 2));
