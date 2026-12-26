import { useCallback, useEffect, useRef, useState } from 'react';
import type { CellKind, PipelineOptions, PipelineResult, ScoreboardResult, Session } from '@hevy/core';
import { BASE_URL } from '../lib/brand';
import { buildDrafts, changeSession, editScoreboardField } from '../lib/edits';
import { decodeImageBlob } from '../lib/image';

export type SessionChoice = 'auto' | 'race' | 'quali' | 'sprint';

export interface FileInfo {
  name: string;
  url: string;
  width: number;
  height: number;
}

export type RecognizeFn = (
  image: { width: number; height: number; data: Uint8ClampedArray },
  options: PipelineOptions,
) => Promise<PipelineResult>;

export interface ScoreboardSession {
  fileInfo: FileInfo | null;
  pipeline: PipelineResult | null;
  edited: ScoreboardResult | null;
  drafts: Record<string, string>;
  busy: boolean;
  error: string | null;
  sessionChoice: SessionChoice;
  processBlob: (blob: Blob, displayName: string) => Promise<void>;
  handleFile: (file: File | null | undefined) => void;
  loadSample: (sample: string, label: string) => Promise<void>;
  handleEdit: (rowIndex: number, field: CellKind, raw: string) => void;
  handleSessionChange: (value: SessionChoice) => void;
}

/** All state for "one screenshot being analysed + reviewed". */
export function useScoreboardSession(recognize: RecognizeFn): ScoreboardSession {
  const previewUrlRef = useRef<string | null>(null);
  const [fileInfo, setFileInfo] = useState<FileInfo | null>(null);
  const [pipeline, setPipeline] = useState<PipelineResult | null>(null);
  const [edited, setEdited] = useState<ScoreboardResult | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sessionChoice, setSessionChoice] = useState<SessionChoice>('auto');

  useEffect(
    () => () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    },
    [],
  );

  const processBlob = useCallback(
    async (blob: Blob, displayName: string) => {
      setError(null);
      setBusy(true);
      setPipeline(null);
      setEdited(null);
      setDrafts({});

      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
      const url = URL.createObjectURL(blob);
      previewUrlRef.current = url;
      setFileInfo({ name: displayName, url, width: 0, height: 0 });

      try {
        const decoded = await decodeImageBlob(blob);
        setFileInfo((prev) =>
          prev ? { ...prev, width: decoded.width, height: decoded.height } : prev,
        );
        const options: PipelineOptions = {
          session: sessionChoice === 'auto' ? null : (sessionChoice as Session),
        };
        const result = await recognize(
          { width: decoded.width, height: decoded.height, data: decoded.data },
          options,
        );
        setPipeline(result);
        setEdited(result.scoreboard);
        setDrafts(buildDrafts(result.scoreboard));
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [recognize, sessionChoice],
  );

  const handleFile = useCallback(
    (file: File | null | undefined) => {
      if (!file) return;
      if (!file.type.startsWith('image/')) {
        setError('Ce fichier n’est pas une image. Dépose un PNG, JPEG ou WebP.');
        return;
      }
      void processBlob(file, file.name || 'Presse-papiers');
    },
    [processBlob],
  );

  const loadSample = useCallback(
    async (sample: string, label: string) => {
      setError(null);
      try {
        const res = await fetch(`${BASE_URL}samples/${sample}`, { cache: 'no-cache' });
        if (!res.ok) throw new Error(`Exemple introuvable (HTTP ${res.status}).`);
        const blob = await res.blob();
        await processBlob(blob, label);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [processBlob],
  );

  const handleEdit = useCallback((rowIndex: number, field: CellKind, raw: string) => {
    const key = `${rowIndex}:${field}`;
    setDrafts((prev) => ({ ...prev, [key]: raw }));
    setEdited((prev) => (prev ? editScoreboardField(prev, rowIndex, field, raw) : prev));
  }, []);

  const handleSessionChange = useCallback((value: SessionChoice) => {
    setSessionChoice(value);
    setEdited((prev) =>
      prev ? changeSession(prev, value === 'auto' ? null : (value as Session)) : prev,
    );
  }, []);

  return {
    fileInfo,
    pipeline,
    edited,
    drafts,
    busy,
    error,
    sessionChoice,
    processBlob,
    handleFile,
    loadSample,
    handleEdit,
    handleSessionChange,
  };
}
