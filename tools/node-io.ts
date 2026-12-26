import { readFileSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import * as ort from 'onnxruntime-node';
import type { RGBAImage } from '@hevy/core';
import {
  createOnnxRecognizer,
  type ModelManifest,
  type OnnxRecognizer,
  type OrtLike,
} from '@hevy/ocr';

export async function loadImageAsRgba(filePath: string): Promise<RGBAImage> {
  const { data, info } = await sharp(filePath)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (info.channels !== 4) throw new Error(`Expected RGBA after ensureAlpha, got ${info.channels} channels`);
  return {
    width: info.width,
    height: info.height,
    data: new Uint8ClampedArray(data),
  };
}

export async function createNodeRecognizer(modelDir: string): Promise<OnnxRecognizer> {
  const manifestPath = path.join(modelDir, 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as ModelManifest;
  return createOnnxRecognizer({
    ort: ort as unknown as OrtLike,
    manifest,
    resolveModel: (_task, entry) => path.join(modelDir, entry.file),
    sessionOptions: { executionProviders: ['cpu'], graphOptimizationLevel: 'all' },
  });
}

export function parseCliArgs(argv: string[]): { positional: string[]; flags: Record<string, string | true> } {
  const positional: string[] = [];
  const flags: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}
