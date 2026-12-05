// Compteur de visites du site : le front envoie une ligne par page affichée.
import { Router } from "express";
import { z } from "zod";
import crypto from "node:crypto";
import { pool } from "../db.js";
import { a } from "../utils/async.js";

export const siteVisitsRouter = Router();

const IP_SALT = process.env.SITE_VISITS_IP_SALT || "lunalive-site-visits-v1";
const BOT_UA = /bot|crawl|spider|slurp|headless|lighthouse|preview|facebookexternalhit|embedly|curl|wget|python|axios|node-fetch/i;

const schema = z.object({
  path: z.string().min(1).max(300),
  visitorId: z.string().regex(/^[a-zA-Z0-9-]{8,64}$/),
  firstVisit: z.boolean().optional(),
  userId: z.number().int().positive().optional().nullable(),
  referrer: z.string().max(2000).optional().nullable(),
  utmSource: z.string().max(160).optional().nullable(),
});

// Regroupe les URL en rubriques lisibles (toutes les fiches casino = « casinos »).
export function sectionOf(path: string): string {
  const p = path.toLowerCase();
  if (p === "/") return "accueil";
  if (p === "/casinos") return "casinos";
  if (p.startsWith("/casinos/")) return "casino-fiche";
  if (p.startsWith("/s/")) return "stream";
  const first = p.split("/")[1] || "autre";
  return first.slice(0, 40);
}

function referrerHost(ref?: string | null): string | null {
  if (!ref) return null;
  try {
    const h = new URL(ref).hostname.replace(/^www\./, "");
    return h.endsWith("lunalive.win") ? null : h.slice(0, 120);
  } catch {
    return null;
  }
}

siteVisitsRouter.post(
  "/public/page-view",
  a(async (req, res) => {
    const ua = String(req.headers["user-agent"] || "");
    if (!ua || BOT_UA.test(ua)) return res.json({ ok: true, skipped: true });

    const input = schema.safeParse(req.body || {});
    if (!input.success) return res.status(400).json({ ok: false, error: "bad_input" });

    const path = input.data.path.split("?")[0].split("#")[0] || "/";
    const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || req.ip || "";

    await pool.query(
      `INSERT INTO site_page_views
         (path, section, visitor_id, first_visit, user_id, referrer_host, utm_source, is_mobile, ip_hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        path,
        sectionOf(path),
        input.data.visitorId,
        !!input.data.firstVisit,
        input.data.userId ?? null,
        referrerHost(input.data.referrer),
        input.data.utmSource || null,
        /mobile|android|iphone/i.test(ua),
        crypto.createHash("sha256").update(IP_SALT + ip).digest("hex").slice(0, 32),
      ]
    );
    return res.json({ ok: true });
  })
);
