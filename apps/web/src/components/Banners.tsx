import { IconAlert } from './icons';

export function ModelErrorBanner({ message }: { message: string | null }) {
  return (
    <div className="banner banner-danger" role="alert">
      <IconAlert />
      <div>
        <strong>Impossible de charger les modèles.</strong> {message ?? ''}
        <div className="banner-sub">
          Vérifie que <code>public/models/manifest.json</code>, <code>ultraflash-numeric.onnx</code> et{' '}
          <code>ultraflash-names.onnx</code> existent, puis recharge la page.
        </div>
      </div>
    </div>
  );
}

export function ErrorBanner({ message }: { message: string }) {
  return (
    <div className="banner banner-danger" role="alert">
      <IconAlert />
      <div>{message}</div>
    </div>
  );
}
