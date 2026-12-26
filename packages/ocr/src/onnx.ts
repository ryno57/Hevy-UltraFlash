import type { InkCrop, Recognition, RecognizeBatch } from '@hevy/core';
import { cellGrammar } from '@hevy/core';
import { decodeCtcBatch } from './ctc';

export type OcrTask = 'numeric' | 'names';

export interface ModelTaskEntry {
  file: string;
  height: number;
  width: number;
  chars: string;
  blank?: number;
  trainedAt?: string;
  trainedOn?: string;
  step?: number;
  valExact?: number;
  /** Holdout real-crop exact rate when fine-tuned on real data. */
  realValExact?: number;
}

export interface ModelManifest {
  version: number;
  /** Product/engine name, e.g. "hevy". */
  engine?: string;
  /** Model family, e.g. "ultraflash". */
  model?: string;
  /** Version of the shipped model files (matches the project Build). */
  modelVersion?: string;
  updatedAt?: string;
  tasks: Partial<Record<OcrTask, ModelTaskEntry>>;
}

interface TensorLike {
  data: Float32Array | readonly number[];
  dims: readonly number[];
}

interface SessionLike {
  inputNames?: readonly string[];
  outputNames?: readonly string[];
  run(feeds: Record<string, unknown>): Promise<Record<string, TensorLike>>;
}

/**
 * Minimal structural interface satisfied by both onnxruntime-web and
 * onnxruntime-node, so this package stays runtime-agnostic.
 */
export interface OrtLike {
  Tensor: new (type: 'float32', data: Float32Array, dims: readonly number[]) => unknown;
  InferenceSession: {
    create(model: string | Uint8Array, options?: Record<string, unknown>): Promise<SessionLike>;
  };
}

export interface OnnxRecognizerOptions {
  ort: OrtLike;
  manifest: ModelManifest;
  /** Turn a manifest entry into a URL/path/buffer accepted by ORT create(). */
  resolveModel: (task: OcrTask, entry: ModelTaskEntry) => string | Uint8Array | Promise<string | Uint8Array>;
  sessionOptions?: Record<string, unknown>;
  /** Optional hook for timing/logging. */
  onTaskReady?: (task: OcrTask) => void;
}

export interface OnnxRecognizer {
  recognize: RecognizeBatch;
  manifest: ModelManifest;
  dispose?: () => Promise<void> | void;
}

function inputName(session: SessionLike): string {
  return session.inputNames?.[0] ?? 'input';
}

function outputName(session: SessionLike): string {
  return session.outputNames?.[0] ?? 'logits';
}

/**
 * Build the ONNX-backed recognizer. Both sessions are created eagerly so the
 * first screenshot does not pay the model-loading cost.
 */
export async function createOnnxRecognizer(options: OnnxRecognizerOptions): Promise<OnnxRecognizer> {
  const { ort, manifest } = options;
  const tasks: OcrTask[] = ['numeric', 'names'];
  const sessions = new Map<OcrTask, SessionLike>();
  const sessionOptions: Record<string, unknown> = {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
    ...(options.sessionOptions ?? {}),
  };

  for (const task of tasks) {
    const entry = manifest.tasks[task];
    if (!entry) throw new Error(`Model manifest is missing task "${task}"`);
    if (entry.chars.length + 1 < 2) throw new Error(`Task "${task}" has an empty charset`);
    const model = await options.resolveModel(task, entry);
    const session = await ort.InferenceSession.create(model, sessionOptions);
    sessions.set(task, session);
    options.onTaskReady?.(task);
  }

  const recognize: RecognizeBatch = async (task, crops: InkCrop[]): Promise<Recognition[]> => {
    if (crops.length === 0) return [];
    const entry = manifest.tasks[task];
    const session = sessions.get(task);
    if (!entry || !session) throw new Error(`OCR task "${task}" is not initialized`);

    const { width, height, chars } = entry;
    for (const crop of crops) {
      if (crop.width !== width || crop.height !== height) {
        throw new Error(
          `Crop size ${crop.width}x${crop.height} does not match model "${task}" (${width}x${height})`,
        );
      }
    }

    const batch = crops.length;
    const pixels = width * height;
    const input = new Float32Array(batch * pixels);
    for (let i = 0; i < batch; i++) {
      input.set(crops[i].data, i * pixels);
    }
    const tensor = new ort.Tensor('float32', input, [batch, 1, height, width]);
    const result = await session.run({ [inputName(session)]: tensor });
    const output = result[outputName(session)];
    if (!output) throw new Error(`Model "${task}" returned no output tensor`);
    const dims = output.dims;
    if (dims.length !== 3) throw new Error(`Unexpected output rank for "${task}": ${dims.join('x')}`);
    const numClasses = chars.length + 1;
    if (dims[1] !== batch || dims[2] !== numClasses) {
      throw new Error(
        `Unexpected output shape for "${task}": ${dims.join('x')} (expected [T, ${batch}, ${numClasses}])`,
      );
    }
    const grammars =
      task === 'numeric'
        ? crops.map((crop) => (crop.kind ? cellGrammar(crop.kind) : null))
        : undefined;
    return decodeCtcBatch(output.data, dims, chars, grammars);
  };

  return { recognize, manifest };
}
