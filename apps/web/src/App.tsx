import { useMemo, useState } from 'react';
import { ErrorBanner, ModelErrorBanner } from './components/Banners';
import { CropGuide } from './components/CropGuide';
import { Hero } from './components/Hero';
import { PreviewPanel } from './components/PreviewPanel';
import { ResultsPanel } from './components/ResultsPanel';
import { TopBar } from './components/TopBar';
import { UploadPanel } from './components/UploadPanel';
import { useEngine } from './hooks/useEngine';
import { useScoreboardSession } from './hooks/useScoreboardSession';
import { APP_NAME, APP_VERSION, MODEL_NAME } from './lib/brand';
import { copyToClipboard } from './lib/export';

export default function App() {
  const engine = useEngine();
  const session = useScoreboardSession(engine.recognize);
  const [copied, setCopied] = useState(false);

  const jsonText = useMemo(
    () => (session.edited ? JSON.stringify(session.edited, null, 2) : ''),
    [session.edited],
  );
  const canExport = Boolean(session.edited && session.edited.rows.length > 0 && !session.busy);
  const baseName = useMemo(() => {
    const raw = (session.fileInfo?.name ?? 'classement').replace(/\.[a-z0-9]+$/i, '');
    return raw.replace(/[^a-z0-9_-]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'classement';
  }, [session.fileInfo?.name]);

  const handleCopy = async () => {
    if (!jsonText) return;
    const ok = await copyToClipboard(jsonText);
    setCopied(ok);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="app-shell">
      <TopBar state={engine.state} loadMs={engine.loadMs} />
      <main className="page">
        <Hero />
        {engine.state === 'error' && <ModelErrorBanner message={engine.error} />}

        <div className="workspace">
          <div className="col-left">
            <UploadPanel
              busy={session.busy}
              onFile={session.handleFile}
              onSample={(sample, label) => void session.loadSample(sample, label)}
            />
            {session.error && <ErrorBanner message={session.error} />}
            <PreviewPanel fileInfo={session.fileInfo} pipeline={session.pipeline} edited={session.edited} />
            <CropGuide />
          </div>

          <div className="col-right">
            <ResultsPanel
              scoreboard={session.edited}
              busy={session.busy}
              drafts={session.drafts}
              sessionChoice={session.sessionChoice}
              jsonText={jsonText}
              baseName={baseName}
              copied={copied}
              canExport={canExport}
              onEdit={session.handleEdit}
              onSessionChange={session.handleSessionChange}
              onCopy={() => void handleCopy()}
            />
            <section className="footnote">
              <p>
                <strong>Confidentialité :</strong> décodage, géométrie, OCR et validation tournent dans un Web
                Worker sur ta machine. Aucune image, aucun résultat n’est envoyé à un serveur. Les modèles{' '}
                {MODEL_NAME} et le runtime WASM sont mis en cache par le navigateur après le premier chargement.
              </p>
            </section>
          </div>
        </div>
      </main>

      <footer className="site-footer">
        <span>
          {APP_NAME} · {MODEL_NAME} v{APP_VERSION}
        </span>
        <span>MotoGP 24 &amp; MotoGP 20 · crops de résultats</span>
        <span>Modèles synthétiques v1 — à affiner avec tes captures réelles</span>
      </footer>
    </div>
  );
}
