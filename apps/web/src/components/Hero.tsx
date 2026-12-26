import { APP_NAME } from '../lib/brand';

export function Hero() {
  return (
    <section className="hero">
      <div>
        <h1>
          Du screenshot au <span className="accent">classement structuré</span>, en un clin d’œil.
        </h1>
        <p>
          Dépose un tableau de résultats <strong>déjà recadré</strong> (MotoGP 24 / 20). {APP_NAME} lit
          positions, numéros, écarts, chronos et meilleurs tours — et le nom du pilote en bonus — directement
          dans ton navigateur : aucune image n’est envoyée sur un serveur.
        </p>
      </div>
      <ol className="steps" aria-label="Étapes">
        <li>
          <span>1</span> Dépose ton crop
        </li>
        <li>
          <span>2</span> Lecture sur ton PC
        </li>
        <li>
          <span>3</span> Vérifie &amp; exporte
        </li>
      </ol>
    </section>
  );
}
