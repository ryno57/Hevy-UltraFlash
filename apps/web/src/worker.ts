/// <reference lib="webworker" />
import {
  recognizeScoreboard,
  type PipelineOptions,
  type PipelineResult,
  type RGBAImage,
} from '@hevy/core';
import {
  createOnnxRecognizer,
  type ModelManifest,
  type OnnxRecognizer,
  type OrtLike,
} from '@hevy/ocr';
import * as ort from 'onnxruntime-web/wasm';

type InMessage =
  | { type: 'init'; baseUrl: string }
  | { type: 'recognize'; id: number; baseUrl: string; image: RGBAImage; options: PipelineOptions };

type OutMessage =
  | { type: 'ready'; loadMs: number }
  | { type: 'result'; id: number; result: PipelineResult }
  | { type: 'error'; id?: number; message: string };

const ctx = self as unknown as DedicatedWorkerGlobalScope;

let recognizer: OnnxRecognizer | null = null;
let recognizerPromise: Promise<OnnxRecognizer> | null = null;

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

async function ensureRecognizer(baseUrl: string): Promise<OnnxRecognizer> {
  if (recognizer) return recognizer;
  if (!recognizerPromise) {
    recognizerPromise = (async () => {
      const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
      // Single-threaded WASM SIMD: no COOP/COEP headers needed, predictable on old PCs.
      ort.env.wasm.wasmPaths = `${base}ort/`;
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.simd = true;
      ort.env.logLevel = 'error';

      const res = await fetch(`${base}models/manifest.json`, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`Manifest des modÃ¨les introuvable (HTTP ${res.status}).`);
      const manifest = (await res.json()) as ModelManifest;
      // Cache-bust model files when the manifest changes (same file names).
      const version = encodeURIComponent(manifest.updatedAt ?? `v${manifest.version}`);

      const rec = await createOnnxRecognizer({
        ort: ort as unknown as OrtLike,
        manifest,
        resolveModel: (_task, entry) => `${base}models/${entry.file}?v=${version}`,
        sessionOptions: { executionProviders: ['wasm'], graphOptimizationLevel: 'all' },
      });
      recognizer = rec;
      return rec;
    })();
    recognizerPromise.catch(() => {
      recognizerPromise = null;
    });
  }
  return recognizerPromise;
}

function post(message: OutMessage): void {
  ctx.postMessage(message);
}

ctx.onmessage = async (event: MessageEvent<InMessage>) => {
  const msg = event.data;
  if (msg.type === 'init') {
    const t0 = performance.now();
    try {
      await ensureRecognizer(msg.baseUrl);
      post({ type: 'ready', loadMs: Math.round(performance.now() - t0) });
    } catch (error) {
      post({ type: 'error', message: errorMessage(error) });
    }
    return;
  }
  if (msg.type === 'recognize') {
    try {
      const rec = await ensureRecognizer(msg.baseUrl);
      const result = await recognizeScoreboard(msg.image, rec.recognize, msg.options ?? {});
      post({ type: 'result', id: msg.id, result });
    } catch (error) {
      post({ type: 'error', id: msg.id, message: errorMessage(error) });
    }
  }
};
