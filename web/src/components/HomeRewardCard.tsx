// Coque commune des cadrans de l'accueil (Daily Wheel, Daily Bonus, Quêtes) :
// même structure, mêmes tailles, même bouton, seule la couleur d'icône change.
import * as React from "react";
import "./homeRewardCard.css";

export type RewardTone = "violet" | "amber" | "emerald";

export function HomeRewardCard({
  tone,
  icon,
  title,
  subtitle,
  ready = false,
  chip,
  children,
  action,
}: {
  tone: RewardTone;
  icon: React.ReactNode;
  title: string;
  subtitle: React.ReactNode;
  ready?: boolean;
  chip?: { label: React.ReactNode; tone?: "ready" | "muted"; title?: string } | null;
  children?: React.ReactNode;
  action: { label: string; onClick: () => void; disabled?: boolean; muted?: boolean };
}) {
  return (
    <section className={`hrc${ready ? " is-ready" : ""}`} data-tone={tone}>
      <header className="hrc-head">
        <span className="hrc-icon" aria-hidden>{icon}</span>
        <div className="hrc-titles">
          <h3 className="hrc-title">{title}</h3>
          <div className="hrc-sub">
            {ready ? <span className="hrc-dot" aria-hidden /> : null}
            <span>{subtitle}</span>
          </div>
        </div>
        {chip ? (
          <span className={`hrc-chip${chip.tone === "ready" ? " is-ready" : ""}`} title={chip.title}>
            {chip.label}
          </span>
        ) : null}
      </header>

      {children ? <div className="hrc-body">{children}</div> : null}

      <button
        type="button"
        className={`hrc-btn${action.muted ? " is-muted" : ""}`}
        onClick={action.onClick}
        disabled={action.disabled}
      >
        {action.label}
      </button>
    </section>
  );
}
