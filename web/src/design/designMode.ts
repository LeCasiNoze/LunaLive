import * as React from "react";

// Versions graphiques en essai : activées seulement par lien (?design=<id>),
// mémorisées dans ce navigateur, jamais imposées aux visiteurs.
export const DESIGNS = [
  { id: "velours", name: "Velours Royal", tagline: "Lounge de casino privé : noir aubergine, or champagne, serif éditorial." },
  { id: "neon", name: "Néon Arcade", tagline: "Salle d'arcade la nuit : HUD, angles coupés, cyan et magenta électriques." },
  { id: "aurora", name: "Aurore Lunaire", tagline: "L'ADN Luna poussé à fond : aurores animées, verre, rondeurs, clarté." },
] as const;

export type DesignId = (typeof DESIGNS)[number]["id"];
const KEY = "ll_design_preview";
const listeners = new Set<() => void>();

function isDesign(v: unknown): v is DesignId {
  return DESIGNS.some((d) => d.id === v);
}

function apply(id: DesignId | null) {
  const root = document.documentElement;
  if (id) root.dataset.llDesign = id;
  else delete root.dataset.llDesign;
}

export function getDesign(): DesignId | null {
  const v = document.documentElement.dataset.llDesign;
  return isDesign(v) ? v : null;
}

export function setDesign(id: DesignId | null) {
  try {
    if (id) localStorage.setItem(KEY, id);
    else localStorage.removeItem(KEY);
  } catch {}
  apply(id);
  listeners.forEach((l) => l());
}

export function initDesignMode() {
  let id: DesignId | null = null;
  try {
    const q = new URLSearchParams(location.search).get("design");
    if (q === "off" || q === "actuel") localStorage.removeItem(KEY);
    else if (isDesign(q)) localStorage.setItem(KEY, q);
    const stored = localStorage.getItem(KEY);
    id = isDesign(stored) ? stored : null;
  } catch {}
  apply(id);
}

export function useDesign(): DesignId | null {
  return React.useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    getDesign,
    () => null
  );
}
