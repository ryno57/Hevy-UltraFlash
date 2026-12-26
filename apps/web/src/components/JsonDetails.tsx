export function JsonDetails({ json }: { json: string }) {
  return (
    <details className="json-details">
      <summary>Voir le JSON brut</summary>
      <pre>{json}</pre>
    </details>
  );
}
