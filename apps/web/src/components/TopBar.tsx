import { APP_NAME, MODEL_NAME } from '../lib/brand';
import type { EngineState } from '../hooks/useEngine';
import { IconAlert, IconCheck, IconShield } from './icons';

export function TopBar({ state, loadMs }: { state: EngineState; loadMs: number | null }) {
  return (
    <header className="topbar">
      <div className="brand">
        <div className="brand-mark" aria-hidden>
          <span />
          <span />
          <span />
        </div>
        <div>
          <div className="brand-name">{APP_NAME}</div>
          <div className="brand-sub">{MODEL_NAME} · lecture locale</div>
        </div>
      </div>
      <div className="topbar-right">
        <span className="local-pill">
          <IconShield /> 100 % local
        </span>
        <span className={`engine-pill engine-${state}`}>
          {state === 'loading' && (
            <>
              <i className="spinner" /> Chargement du moteur…
            </>
          )}
          {state === 'ready' && (
            <>
              <IconCheck /> Moteur prêt{loadMs !== null ? ` · ${loadMs} ms` : ''}
            </>
          )}
          {state === 'error' && (
            <>
              <IconAlert /> Moteur indisponible
            </>
          )}
        </span>
      </div>
    </header>
  );
}
