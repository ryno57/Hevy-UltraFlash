import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  evaluateScoreboard,
  mergeEvalReports,
  recognizeScoreboard,
  type EvalField,
  type EvalReport,
  type GroundTruth,
  type Session,
} from '@hevy/core';
import { createNodeRecognizer, loadImageAsRgba, parseCliArgs } from './node-io';

const { flags } = parseCliArgs(process.argv.slice(2));
const datasetDir = path.resolve(typeof flags.dataset === 'string' ? flags.dataset : 'fixtures/synthetic');
const modelDir = path.resolve(typeof flags['model-dir'] === 'string' ? flags['model-dir'] : 'apps/web/public/models');
const verbose = Boolean(flags.verbose);
const limit = typeof flags.limit === 'string' ? Number(flags.limit) : Infinity;

if (!existsSync(datasetDir)) {
  console.error(`Dataset directory not found: ${datasetDir}`);
  process.exit(1);
}

const recognizer = await createNodeRecognizer(modelDir);
const labelFiles = readdirSync(datasetDir)
  .filter((f) => f.endsWith('.json') && f !== 'manifest.json')
  .sort()
  .slice(0, Number.isFinite(limit) ? limit : undefined);

const reports: EvalReport[] = [];
const errors: Record<EvalField, string[]> = { pos: [], number: [], driver: [], result: [], bestLap: [] };
const rowErrors: string[] = [];
let latencyTotal = 0;
let latencyMax = 0;
let imagesWithErrors = 0;
const FIELDS: EvalField[] = ['pos', 'number', 'driver', 'result', 'bestLap'];

for (const labelFile of labelFiles) {
  const truth = JSON.parse(readFileSync(path.join(datasetDir, labelFile), 'utf8')) as GroundTruth & {
    file?: string;
  };
  const stem = labelFile.replace(/\.json$/, '');
  const imageFile =
    truth.file && existsSync(path.join(datasetDir, truth.file))
      ? truth.file
      : existsSync(path.join(datasetDir, `${stem}.png`))
        ? `${stem}.png`
        : `${stem}.jpg`;
  const imagePath = path.join(datasetDir, imageFile);
  if (!existsSync(imagePath)) {
    console.error(`Missing image for ${labelFile}: ${imageFile}`);
    continue;
  }

  const image = await loadImageAsRgba(imagePath);
  const result = await recognizeScoreboard(image, recognizer.recognize, {
    session: (truth.session as Session) ?? null,
  });
  const report = evaluateScoreboard(result.scoreboard, truth);
  reports.push(report);
  latencyTotal += result.timingsMs.total;
  latencyMax = Math.max(latencyMax, result.timingsMs.total);

  let hasError = false;
  if (verbose && report.rowCountMismatch) {
    rowErrors.push(`${imageFile}: row count ${report.rowCountMismatch.predicted} vs expected ${report.rowCountMismatch.expected}`);
    hasError = true;
  }
  if (verbose) {
    for (const entry of report.rows) {
      for (const field of FIELDS) {
        if (entry.fields[field] === 'correct') continue;
        hasError = true;
        const t = truth.rows[entry.row];
        const p = result.scoreboard.rows[entry.row];
        const expected =
          field === 'pos'
            ? String(t?.pos)
            : field === 'number'
              ? String(t?.number)
              : field === 'driver'
                ? t?.driver
                : field === 'result'
                  ? t?.result?.raw
                  : t?.bestLap?.raw;
        const got = !p
          ? '<missing row>'
          : field === 'pos'
            ? `${p.pos.raw} -> ${p.pos.value} [${p.pos.status}]`
            : field === 'number'
              ? `${p.number.raw} -> ${p.number.value} [${p.number.status}]`
              : field === 'driver'
                ? `${p.driver.raw} -> ${p.driver.value} [${p.driver.status}]`
                : field === 'result'
                  ? `${p.result.raw} -> kind=${p.result.kind} ms=${p.result.ms} code=${p.result.code ?? ''} [${p.result.status}]`
                  : `${p.bestLap.raw} -> ms=${p.bestLap.ms} [${p.bestLap.status}]`;
        errors[field].push(`${imageFile} row ${entry.row + 1}: expected ${JSON.stringify(expected)} got ${JSON.stringify(got)} (${entry.fields[field]})`);
      }
    }
  }
  if (hasError) imagesWithErrors++;
}

const merged = mergeEvalReports(reports);
console.log(`\nEvaluated ${reports.length} images from ${datasetDir}`);
console.log(`Latency (pipeline only): avg ${(latencyTotal / Math.max(1, reports.length)).toFixed(1)} ms, max ${latencyMax.toFixed(1)} ms`);
console.log(`Rows exact (all fields incl. driver): ${merged.rowsExact}/${merged.rowsTotal}`);
console.log(`Core rows exact (pos + n° + résultat + meilleur tour, driver optionnel): ${merged.coreRowsExact}/${merged.rowsTotal} (${((merged.coreRowsExact / Math.max(1, merged.rowsTotal)) * 100).toFixed(1)}%)`);
console.log('');
console.log('field       total  correct  abstained  wrongAccepted  coverage  autoPrecision');
for (const f of FIELDS) {
  const c = merged.fields[f];
  const cov = c.total ? (c.correct + c.wrongAccepted) / c.total : 0;
  const auto = c.correct + c.wrongAccepted ? c.correct / (c.correct + c.wrongAccepted) : 0;
  console.log(
    `${f.padEnd(11)} ${String(c.total).padStart(5)}  ${(c.correct / Math.max(1, c.total) * 100).toFixed(1).padStart(6)}%  ${(c.abstained / Math.max(1, c.total) * 100).toFixed(1).padStart(8)}%  ${String(c.wrongAccepted).padStart(12)}  ${(cov * 100).toFixed(1).padStart(7)}%  ${(auto * 100).toFixed(2).padStart(12)}%`,
  );
}
if (verbose && imagesWithErrors > 0) {
  const perField = Number.isFinite(Number(flags['show-errors'])) ? Number(flags['show-errors']) : 8;
  if (rowErrors.length > 0) {
    console.log(`\nRow-count mismatches (${rowErrors.length}):`);
    for (const e of rowErrors.slice(0, perField)) console.log('  -', e);
  }
  for (const f of FIELDS) {
    if (errors[f].length === 0) continue;
    console.log(`\n${f} errors (${errors[f].length}), first ${Math.min(perField, errors[f].length)}:`);
    for (const e of errors[f].slice(0, perField)) console.log('  -', e);
  }
}
if (reports.length === 0) process.exit(1);
