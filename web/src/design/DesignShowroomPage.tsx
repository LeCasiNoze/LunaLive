import { Link } from "react-router-dom";
import { DESIGNS, setDesign, useDesign, type DesignId } from "./designMode";
import "./designShowroom.css";

const DETAILS: Record<DesignId, { fonts: string; palette: string[]; traits: string[] }> = {
  velours: {
    fonts: "Playfair Display · DM Sans",
    palette: ["#0b0810", "#140f1a", "#c9a45c", "#f0d9a2", "#e2334f"],
    traits: ["Titres serif en italique", "Liseré or qui tourne au survol des lives", "Grain de velours, avatars ronds sertis", "Boutons champagne"],
  },
  neon: {
    fonts: "Bebas Neue · Chakra Petch · Space Grotesk",
    palette: ["#04050c", "#080b18", "#21e6ff", "#7a8cff", "#ff2bd6"],
    traits: ["Sol quadrillé en perspective, lignes de balayage", "Angles coupés et crochets HUD", "Pastille LIVE qui clignote", "Tout en capitales, lueurs néon"],
  },
  aurora: {
    fonts: "Syne · Space Grotesk · DM Sans",
    palette: ["#070617", "#100d2a", "#8b7bff", "#4fd1ff", "#ff8bd8"],
    traits: ["Aurores animées en fond", "Verre dépoli et grandes rondeurs", "Bordure dégradée rotative sur le live à la une", "Navigation en capsule"],
  },
};

export default function DesignShowroomPage() {
  const active = useDesign();

  return (
    <main className="dsr-page">
      <header className="dsr-head">
        <span className="dsr-kicker">Refonte graphique · versions en essai</span>
        <h1>Trois directions pour LunaLive</h1>
        <p>
          Chaque version habille tout l'accueil live et la page stream (barre du haut, cartes, lecteur, chat, dock mobile),
          sur PC comme sur téléphone. Elle ne s'applique qu'à ton navigateur : les visiteurs voient toujours le site actuel.
        </p>
      </header>

      <div className="dsr-grid">
        {DESIGNS.map((d, i) => {
          const det = DETAILS[d.id];
          return (
            <article key={d.id} className="dsr-card" data-v={d.id} data-active={active === d.id ? "1" : "0"}>
              <div className="dsr-mock" aria-hidden="true">
                <div className="dsr-mock-bar">
                  <i />
                  <span />
                  <span />
                  <span />
                  <b />
                </div>
                <div className="dsr-mock-title">LunaLive</div>
                <div className="dsr-mock-feature">
                  <div className="dsr-mock-media">
                    <em>LIVE</em>
                  </div>
                  <div className="dsr-mock-side">
                    <small>À la une</small>
                    <strong>LeCasiNoze</strong>
                    <span className="dsr-mock-cta">Regarder</span>
                  </div>
                </div>
              </div>
              <div className="dsr-body">
                <div className="dsr-num">0{i + 1}</div>
                <h2>{d.name}</h2>
                <p>{d.tagline}</p>
                <div className="dsr-swatches">
                  {det.palette.map((c) => (
                    <span key={c} style={{ background: c }} title={c} />
                  ))}
                </div>
                <div className="dsr-fonts">{det.fonts}</div>
                <ul>
                  {det.traits.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ul>
                <div className="dsr-actions">
                  <Link to="/" className="dsr-btn dsr-btn--main" onClick={() => setDesign(d.id)}>
                    Voir l'accueil
                  </Link>
                  <Link to="/s/lecasinoze" className="dsr-btn" onClick={() => setDesign(d.id)}>
                    Voir un stream
                  </Link>
                </div>
              </div>
            </article>
          );
        })}
      </div>

      <footer className="dsr-foot">
        <button type="button" className="dsr-btn" onClick={() => setDesign(null)} disabled={!active}>
          {active ? "Revenir à la version actuelle" : "Tu vois la version actuelle"}
        </button>
        <span>Le sélecteur en bas à gauche permet de passer d'une version à l'autre sur n'importe quelle page.</span>
      </footer>
    </main>
  );
}
