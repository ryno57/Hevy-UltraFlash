import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { parseCliArgs } from './node-io';

const { flags } = parseCliArgs(process.argv.slice(2));
const manifestPath = path.resolve(typeof flags.manifest === 'string' ? flags.manifest : 'data/captures.txt');
const baseDir = typeof flags['base-dir'] === 'string' ? path.resolve(flags['base-dir']) : path.dirname(manifestPath);

if (!existsSync(manifestPath)) {
  console.error(`Manifeste introuvable : ${manifestPath}`);
  process.exit(1);
}

interface Entry {
  line: number;
  file: string;
  game: string;
  session: string;
  url: string;
  notes: string;
}

const entries: Entry[] = [];
const formatErrors: string[] = [];
for (const [i, rawLine] of readFileSync(manifestPath, 'utf8').split(/\r?\n/).entries()) {
  const line = rawLine.trim();
  if (!line || line.startsWith('#')) continue;
  const parts = line.split('|').map((p) => p.trim());
  if (parts.length < 4 || !parts[0] || !parts[1] || !parts[2] || !parts[3]) {
    formatErrors.push(`ligne ${i + 1}: format attendu "fichier | jeu | session | url | notes"`);
    continue;
  }
  entries.push({ line: i + 1, file: parts[0], game: parts[1], session: parts[2], url: parts[3], notes: parts[4] ?? '' });
}

if (entries.length === 0 && formatErrors.length === 0) {
  console.log(`Aucune capture dans ${manifestPath}.`);
  console.log('Ajoute des lignes "fichier | jeu | session | url_resultats | notes" (voir data/README.md).');
  process.exit(0);
}

const VALID_SESSIONS = new Set(['race', 'quali', 'sprint']);
let missing = 0;
let noUrl = 0;
const byGame = new Map<string, number>();
const bySession = new Map<string, number>();

console.log(`${entries.length} capture(s) déclarée(s) dans ${manifestPath}\n`);
for (const e of entries) {
  const filePath = path.resolve(baseDir, e.file);
  const exists = existsSync(filePath);
  let dims = '';
  if (exists) {
    try {
      const meta = await sharp(filePath).metadata();
      dims = `${meta.width ?? '?'}×${meta.height ?? '?'}`;
    } catch {
      dims = 'ILLISIBLE';
    }
  } else {
    missing++;
  }
  if (!/^https?:\/\//i.test(e.url)) noUrl++;
  if (!VALID_SESSIONS.has(e.session)) {
    formatErrors.push(`ligne ${e.line}: session "${e.session}" inconnue (attendu: race, quali, sprint)`);
  }
  byGame.set(e.game, (byGame.get(e.game) ?? 0) + 1);
  bySession.set(e.session, (bySession.get(e.session) ?? 0) + 1);
  console.log(
    `${exists ? 'OK ' : 'MANQUANT'} ${e.file.padEnd(34)} ${e.game.padEnd(9)} ${e.session.padEnd(6)} ${dims.padEnd(10)} ${/^https?:\/\//i.test(e.url) ? 'url ok' : 'URL INVALIDE'}`,
  );
}

console.log('\nRésumé :');
for (const [game, count] of byGame) console.log(`  ${game}: ${count}`);
for (const [session, count] of bySession) console.log(`  ${session}: ${count}`);
if (missing > 0) console.log(`  ${missing} fichier(s) introuvable(s) (chemin relatif à ${baseDir})`);
if (noUrl > 0) console.log(`  ${noUrl} URL(s) manquante(s)/invalide(s)`);
if (formatErrors.length > 0) {
  console.log('\nErreurs de format :');
  for (const err of formatErrors) console.log(`  - ${err}`);
}
process.exit(missing > 0 || noUrl > 0 || formatErrors.length > 0 ? 1 : 0);
