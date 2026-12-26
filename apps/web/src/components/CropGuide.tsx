import { BASE_URL } from '../lib/brand';
import { IconCheck } from './icons';

export function CropGuide() {
  return (
    <section className="card guide-card">
      <div className="card-head">
        <div>
          <h2>Cadrage attendu</h2>
          <p className="card-sub">Un crop propre = 90 % de la précision.</p>
        </div>
      </div>
      <div className="guide-body">
        <div className="guide-figure">
          <img
            src={`${BASE_URL}samples/guide.png`}
            alt="Exemple de cadrage correct : du numéro de position au meilleur tour"
            loading="lazy"
          />
          <span className="guide-frame" aria-hidden />
          <span className="guide-caption">Exemple de crop valide</span>
        </div>
        <div className="guide-rules">
          <div>
            <h3 className="rule-include">
              <IconCheck /> Inclure
            </h3>
            <ul>
              <li>
                De la colonne <strong>position</strong> jusqu’à la fin du <strong>meilleur tour</strong>
              </li>
              <li>Toutes les lignes visibles du classement</li>
              <li>Une petite marge autour du tableau</li>
            </ul>
          </div>
          <div>
            <h3 className="rule-exclude">Exclure</h3>
            <ul>
              <li>Panneau pilote à gauche, drapeaux et écuries</li>
              <li>En-têtes, bandeaux et fond inutile</li>
              <li>Les captures non recadrées (MotoGP 20 complète…)</li>
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}
