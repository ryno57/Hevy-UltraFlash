import { useState } from 'react';
import type { PipelineResult, ScoreboardResult } from '@hevy/core';
import type { FileInfo } from '../hooks/useScoreboardSession';
import { fieldNeedsReview } from '../lib/edits';
import { FIELD_ORDER, inputAdvice } from '../lib/hints';
import { PreviewEmpty } from './EmptyStates';
import { IconAlert, IconEye } from './icons';

interface PreviewPanelProps {
  fileInfo: FileInfo | null;
  pipeline: PipelineResult | null;
  edited: ScoreboardResult | null;
}

/** Image preview + optional overlay of detected cells + timing chips. */
export function PreviewPanel({ fileInfo, pipeline, edited }: PreviewPanelProps) {
  const [showOverlay, setShowOverlay] = useState(true);
  const layoutOk = Boolean(pipeline?.layout.ok && edited && edited.rows.length > 0);
  const advice = pipeline ? inputAdvice(pipeline) : [];
  const overlayWidth = pipeline?.layout.imageWidth || fileInfo?.width || 1;
  const overlayHeight = pipeline?.layout.imageHeight || fileInfo?.height || 1;

  return (
    <section className="card preview-card">
      <div className="card-head">
        <div>
          <h2>Aperçu</h2>
          <p className="card-sub">
            {fileInfo
              ? `${fileInfo.name}${fileInfo.width ? ` · ${fileInfo.width}×${fileInfo.height}` : ''}`
              : 'Ton image apparaîtra ici avec les zones lues.'}
          </p>
        </div>
        {pipeline && layoutOk && (
          <button
            type="button"
            className={`btn btn-ghost btn-sm toggle-overlay ${showOverlay ? 'is-active' : ''}`}
            onClick={() => setShowOverlay((v) => !v)}
            aria-pressed={showOverlay}
          >
            <IconEye /> Zones
          </button>
        )}
      </div>

      {fileInfo ? (
        <div className="preview-stage">
          <div className="preview-frame">
            <img src={fileInfo.url} alt="Classement déposé" draggable={false} />
            {pipeline && layoutOk && showOverlay && edited && (
              <div className="overlay" aria-hidden>
                {edited.rows.map((row) => {
                  const geo = pipeline.layout.rows[row.index];
                  if (!geo) return null;
                  return FIELD_ORDER.map((kind) => {
                    const box = geo.cells[kind];
                    const flagged = fieldNeedsReview(edited, row.index, kind);
                    const fastest = kind === 'bestLap' && row.bestLap.fastestVisible;
                    return (
                      <div
                        key={`${row.index}:${kind}`}
                        className={`ov-box ${flagged ? 'ov-flagged' : 'ov-ok'} ${fastest ? 'ov-fastest' : ''}`}
                        style={{
                          left: `${(box.x0 / overlayWidth) * 100}%`,
                          top: `${(box.y0 / overlayHeight) * 100}%`,
                          width: `${((box.x1 - box.x0) / overlayWidth) * 100}%`,
                          height: `${((box.y1 - box.y0) / overlayHeight) * 100}%`,
                        }}
                      />
                    );
                  });
                })}
              </div>
            )}
          </div>
          {pipeline && (
            <div className="timings">
              <span className="timing-chip">Layout {Math.round(pipeline.timingsMs.layout)} ms</span>
              <span className="timing-chip">Encres {Math.round(pipeline.timingsMs.ink)} ms</span>
              <span className="timing-chip">OCR {Math.round(pipeline.timingsMs.ocr)} ms</span>
              <span className="timing-chip timing-total">Total {Math.round(pipeline.timingsMs.total)} ms</span>
              <span className="timing-chip">
                {pipeline.layout.rows.length} ligne{pipeline.layout.rows.length > 1 ? 's' : ''}
              </span>
            </div>
          )}
          {pipeline && advice.length > 0 && (
            <div className="preview-warning" role="status">
              <IconAlert />
              <div>
                <strong>Qualité d’image à vérifier :</strong> {advice.join(' ')}
              </div>
            </div>
          )}
        </div>
      ) : (
        <PreviewEmpty />
      )}
    </section>
  );
}
