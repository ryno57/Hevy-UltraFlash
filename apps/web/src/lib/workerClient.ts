import type { PipelineOptions, PipelineResult, RGBAImage } from '@hevy/core';

export interface WorkerClient {
  /** Resolves with the model load duration in ms. */
  ready: Promise<number>;
  recognize(image: RGBAImage, options: PipelineOptions): Promise<PipelineResult>;
  dispose(): void;
}

/**
 * Thin typed wrapper around the inference Web Worker. The RGBA buffer is
 * transferred (zero-copy) to the worker; images never leave the machine.
 */
export function createWorkerClient(): WorkerClient {
  const worker = new Worker(new URL('../worker.ts', import.meta.url), { type: 'module' });
  const baseUrl = `${window.location.origin}${import.meta.env.BASE_URL}`;

  let resolveReady!: (ms: number) => void;
  let rejectReady!: (error: Error) => void;
  const ready = new Promise<number>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  // Avoid unhandled rejection noise; callers can still await/observe `ready`.
  ready.catch(() => undefined);

  let nextId = 1;
  const pending = new Map<number, { resolve: (r: PipelineResult) => void; reject: (e: Error) => void }>();
  let readySettled = false;
  let fatalError: Error | null = null;

  const failAll = (error: Error) => {
    fatalError = error;
    if (!readySettled) {
      readySettled = true;
      rejectReady(error);
    }
    for (const p of pending.values()) p.reject(error);
    pending.clear();
  };

  worker.onmessage = (event: MessageEvent) => {
    const msg = event.data as
      | { type: 'ready'; loadMs: number }
      | { type: 'result'; id: number; result: PipelineResult }
      | { type: 'error'; id?: number; message: string };
    if (msg.type === 'ready') {
      if (!readySettled) {
        readySettled = true;
        resolveReady(msg.loadMs);
      }
    } else if (msg.type === 'result') {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      p?.resolve(msg.result);
    } else if (msg.type === 'error') {
      if (msg.id !== undefined) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        p?.reject(new Error(msg.message));
      } else {
        failAll(new Error(msg.message));
      }
    }
  };
  worker.onerror = (event: ErrorEvent) => {
    failAll(new Error(event.message || "Erreur du moteur d'infÃ©rence."));
  };

  worker.postMessage({ type: 'init', baseUrl });

  return {
    ready,
    recognize(image, options) {
      if (fatalError) return Promise.reject(fatalError);
      return new Promise<PipelineResult>((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject });
        // Transfer the pixel buffer to avoid copying multi-MB images.
        worker.postMessage({ type: 'recognize', id, baseUrl, image, options }, [image.data.buffer]);
      });
    },
    dispose() {
      worker.terminate();
      pending.clear();
    },
  };
}
