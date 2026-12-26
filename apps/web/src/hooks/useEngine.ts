import { useCallback, useEffect, useRef, useState } from 'react';
import type { PipelineOptions, PipelineResult, RGBAImage } from '@hevy/core';
import { createWorkerClient, type WorkerClient } from '../lib/workerClient';

export type EngineState = 'loading' | 'ready' | 'error';

export interface EngineHandle {
  state: EngineState;
  loadMs: number | null;
  error: string | null;
  recognize: (image: RGBAImage, options: PipelineOptions) => Promise<PipelineResult>;
}

/**
 * Owns the inference Web Worker: boots it once, exposes readiness and a
 * promise-based recognize() that waits for model loading (or its error).
 */
export function useEngine(): EngineHandle {
  const clientRef = useRef<WorkerClient | null>(null);
  const [state, setState] = useState<EngineState>('loading');
  const [loadMs, setLoadMs] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const client = createWorkerClient();
    clientRef.current = client;
    let cancelled = false;

    client.ready
      .then((ms) => {
        if (cancelled) return;
        setLoadMs(ms);
        setError(null);
        setState('ready');
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setState('error');
        setError(err instanceof Error ? err.message : String(err));
      });

    return () => {
      cancelled = true;
      client.dispose();
      clientRef.current = null;
    };
  }, []);

  const recognize = useCallback(
    async (image: RGBAImage, options: PipelineOptions): Promise<PipelineResult> => {
      const client = clientRef.current;
      if (!client) throw new Error("Le moteur d'inférence n'est pas prêt.");
      await client.ready;
      return client.recognize(image, options);
    },
    [],
  );

  return { state, loadMs, error, recognize };
}
