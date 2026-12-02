// Themes proposes par le createur de tier list. kind=slots : items calcules depuis slots_catalog
// (lignes Rainbet uniquement, dedoublonnees par nom). Patterns = ILIKE.
export type TierTheme = {
  key: string;
  title: string;
  tagline: string;
  accent: string;
  kind: "slots" | "providers" | "free";
  patterns?: string[];
  exclude?: string[];
  providers?: string[];
};

export const TIER_THEMES: TierTheme[] = [
  { key: "big-bass", title: "Big Bass", tagline: "Toute la saga du pêcheur, du Bonanza aux Splash 1000.", accent: "#22d3ee", kind: "slots", patterns: ["%big%bass%"], exclude: ["%crash%"], providers: ["Pragmatic Play"] },
  { key: "le-hacksaw", title: "La famille « Le »", tagline: "Le Bandit, Le Pharaoh, Le Viking… le casting Hacksaw.", accent: "#f59e0b", kind: "slots", patterns: ["le %"], providers: ["Hacksaw"] },
  { key: "gates", title: "Gates of…", tagline: "Olympus, Hades, Valhalla : les portes des multiplicateurs.", accent: "#a78bfa", kind: "slots", patterns: ["gates of %"], exclude: ["%roulette%"] },
  { key: "starlight", title: "Starlight", tagline: "La princesse et toutes ses déclinaisons.", accent: "#f472b6", kind: "slots", patterns: ["%starlight%"], providers: ["Pragmatic Play"] },
  { key: "candy", title: "Sweet & Sugar", tagline: "Sweet Bonanza, Sugar Rush : le rayon bonbons.", accent: "#fb7185", kind: "slots", patterns: ["sweet bonanza%", "sugar rush%"], exclude: ["%dice%"] },
  { key: "dog-house", title: "The Dog House", tagline: "Toute la meute, Megaways compris.", accent: "#fbbf24", kind: "slots", patterns: ["%dog house%"], exclude: ["%dice%"] },
  { key: "wanted", title: "Wanted & Dead or Alive", tagline: "Les westerns qui ont fait les plus gros x.", accent: "#ef4444", kind: "slots", patterns: ["wanted%", "%dead or alive%", "%most wanted%"] },
  { key: "fishing", title: "Pêche (hors Big Bass)", tagline: "Fisherman, Fishin' Reels et tout le matériel de pêche.", accent: "#38bdf8", kind: "slots", patterns: ["%fisherman%", "%fishin%", "%fishing%"], exclude: ["%big%bass%"] },
  { key: "vampire", title: "Vampires", tagline: "Les slots qui sortent la nuit.", accent: "#dc2626", kind: "slots", patterns: ["%vampire%"] },
  { key: "book-of", title: "Book of…", tagline: "Les livres des gros providers.", accent: "#eab308", kind: "slots", patterns: ["book of %", "%book of %"], providers: ["Pragmatic Play", "Play'n GO", "Novomatic", "Hacksaw", "Nolimit"] },
  { key: "providers", title: "Providers", tagline: "Pragmatic, Hacksaw, Nolimit… qui fait les meilleures slots ?", accent: "#34d399", kind: "providers" },
  { key: "free", title: "Tier list libre", tagline: "Pars de zéro et ajoute les slots de ton choix.", accent: "#e879f9", kind: "free" },
];

export const themeByKey = (key: string) => TIER_THEMES.find((t) => t.key === key) || null;
