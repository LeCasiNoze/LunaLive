// Export PNG d'une tier list, dessinée sur <canvas> (les CDN d'images servent tous Access-Control-Allow-Origin: *).
import { sized, type TData } from "./api";

const W = 1200;
const PAD = 40;
const HEAD = 150;
const LABEL = 132;
const TILE = 104;
const NAME_H = 22;
const GAP = 10;
const FOOT = 70;

function loadImg(src?: string): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number | number[]) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function fit(ctx: CanvasRenderingContext2D, text: string, max: number) {
  if (ctx.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t}…`;
}

function shade(hex: string, amt: number) {
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v + (amt > 0 ? (255 - v) * amt : v * amt))));
  return `rgb(${c(n >> 16)},${c((n >> 8) & 255)},${c(n & 255)})`;
}

export async function renderTierListPng(o: { title: string; author?: string; themeTitle?: string; accent: string; data: TData; showNames: boolean }) {
  await Promise.all(["400 64px Anton", "600 20px 'Space Grotesk'", "600 16px 'Chakra Petch'"].map((f) => document.fonts?.load(f).catch(() => null)));
  const nameH = o.showNames ? NAME_H : 0;
  const perRow = Math.floor((W - PAD * 2 - LABEL - GAP * 2 + GAP) / (TILE + GAP));
  const rows = o.data.tiers.map((t) => Math.max(1, Math.ceil(t.items.length / perRow)));
  const rowH = rows.map((n) => n * (TILE + nameH) + (n - 1) * GAP + GAP * 2);
  const H = PAD + HEAD + rowH.reduce((a, h) => a + h + 10, 0) + FOOT;

  const scale = 2;
  const cv = document.createElement("canvas");
  cv.width = W * scale;
  cv.height = H * scale;
  const ctx = cv.getContext("2d")!;
  ctx.scale(scale, scale);

  // fond
  ctx.fillStyle = "#0a0714";
  ctx.fillRect(0, 0, W, H);
  const glow = (x: number, y: number, r: number, c: string) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, c);
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  };
  ctx.globalAlpha = 0.5;
  glow(160, 60, 520, o.accent);
  ctx.globalAlpha = 0.28;
  glow(W - 120, H - 80, 600, "#ff4fd8");
  ctx.globalAlpha = 1;
  ctx.strokeStyle = "rgba(255,255,255,0.04)";
  ctx.lineWidth = 1;
  for (let x = 0; x < W; x += 48) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, HEAD + PAD); ctx.stroke(); }

  // en-tête
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = o.accent;
  ctx.font = "600 15px 'Chakra Petch', monospace";
  ctx.fillText(`TIER LIST${o.themeTitle ? ` · ${o.themeTitle.toUpperCase()}` : ""}`, PAD, PAD + 18);
  ctx.fillStyle = "#f5f2ff";
  ctx.font = "400 64px Anton, Impact, sans-serif";
  ctx.fillText(fit(ctx, o.title.toUpperCase(), W - PAD * 2 - 230), PAD, PAD + 86);
  if (o.author) {
    ctx.fillStyle = "rgba(214,208,245,0.7)";
    ctx.font = "500 18px 'Space Grotesk', sans-serif";
    ctx.fillText(`par ${o.author}`, PAD, PAD + 118);
  }
  ctx.textAlign = "right";
  ctx.font = "400 40px Anton, Impact, sans-serif";
  ctx.fillStyle = "#f5f2ff";
  ctx.fillText("LUNALIVE", W - PAD, PAD + 52);
  ctx.font = "600 13px 'Chakra Petch', monospace";
  ctx.fillStyle = "rgba(214,208,245,0.55)";
  ctx.fillText("CLASSE TES SLOTS", W - PAD, PAD + 74);
  ctx.textAlign = "left";

  // images
  const keys = o.data.tiers.flatMap((t) => t.items);
  const imgs = new Map<string, HTMLImageElement | null>();
  await Promise.all(keys.map(async (k) => imgs.set(k, await loadImg(sized(o.data.items[k]?.img, 256)))));

  let y = PAD + HEAD;
  o.data.tiers.forEach((t, ti) => {
    const h = rowH[ti];
    // rangée
    ctx.save();
    rr(ctx, PAD, y, W - PAD * 2, h, 18);
    const bg = ctx.createLinearGradient(PAD, 0, W - PAD, 0);
    bg.addColorStop(0, shade(t.color, -0.82));
    bg.addColorStop(0.4, "#120d22");
    bg.addColorStop(1, "#0f0b1c");
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.08)";
    ctx.stroke();
    ctx.clip();
    // pavé de label
    const lg = ctx.createLinearGradient(PAD, y, PAD + LABEL, y + h);
    lg.addColorStop(0, shade(t.color, 0.2));
    lg.addColorStop(0.55, t.color);
    lg.addColorStop(1, shade(t.color, -0.3));
    ctx.fillStyle = lg;
    ctx.fillRect(PAD, y, LABEL, h);
    const sheen = ctx.createLinearGradient(0, y, 0, y + h * 0.5);
    sheen.addColorStop(0, "rgba(255,255,255,0.32)");
    sheen.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = sheen;
    ctx.fillRect(PAD, y, LABEL, h * 0.5);
    ctx.restore();

    const label = t.label.toUpperCase();
    let fs = label.length <= 2 ? 58 : label.length <= 4 ? 40 : label.length <= 8 ? 28 : 20;
    ctx.font = `400 ${fs}px Anton, Impact, sans-serif`;
    while (ctx.measureText(label).width > LABEL - 16 && fs > 12) { fs -= 2; ctx.font = `400 ${fs}px Anton, Impact, sans-serif`; }
    ctx.fillStyle = "#0d0716";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, PAD + LABEL / 2, y + h / 2 + 2);
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";

    // tuiles
    t.items.forEach((k, i) => {
      const it = o.data.items[k];
      if (!it) return;
      const col = i % perRow;
      const row = Math.floor(i / perRow);
      const x = PAD + LABEL + GAP + col * (TILE + GAP);
      const ty = y + GAP + row * (TILE + nameH + GAP);
      ctx.save();
      rr(ctx, x, ty, TILE, TILE, 14);
      ctx.fillStyle = k.startsWith("p:") ? "#140f26" : "#1d1633";
      ctx.fill();
      ctx.clip();
      const img = imgs.get(k);
      if (img) {
        if (k.startsWith("p:")) {
          const iw = img.naturalWidth || 300;
          const ih = img.naturalHeight || 150;
          const s = Math.min((TILE * 0.72) / iw, (TILE * 0.72) / ih);
          ctx.drawImage(img, x + (TILE - iw * s) / 2, ty + (TILE - ih * s) / 2, iw * s, ih * s);
        } else {
          const s = Math.max(TILE / img.naturalWidth, TILE / img.naturalHeight);
          ctx.drawImage(img, x + (TILE - img.naturalWidth * s) / 2, ty + (TILE - img.naturalHeight * s) / 2, img.naturalWidth * s, img.naturalHeight * s);
        }
      } else {
        ctx.fillStyle = "rgba(214,208,245,0.8)";
        ctx.font = "600 12px 'Space Grotesk', sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(fit(ctx, it.n, TILE - 10), x + TILE / 2, ty + TILE / 2);
        ctx.textAlign = "left";
      }
      ctx.restore();
      rr(ctx, x + 0.5, ty + 0.5, TILE - 1, TILE - 1, 14);
      ctx.strokeStyle = "rgba(255,255,255,0.14)";
      ctx.stroke();
      if (o.showNames) {
        ctx.fillStyle = "rgba(214,208,245,0.75)";
        ctx.font = "600 11px 'Space Grotesk', sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(fit(ctx, it.n, TILE + 4), x + TILE / 2, ty + TILE + 15);
        ctx.textAlign = "left";
      }
    });
    y += h + 10;
  });

  // pied
  ctx.fillStyle = "rgba(214,208,245,0.5)";
  ctx.font = "600 14px 'Chakra Petch', monospace";
  ctx.fillText("lunalive.win/tier-list", PAD, H - 30);
  ctx.textAlign = "right";
  ctx.fillText(new Date().toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" }).toUpperCase(), W - PAD, H - 30);
  ctx.textAlign = "left";

  return new Promise<Blob>((resolve, reject) => cv.toBlob((b) => (b ? resolve(b) : reject(new Error("export_failed"))), "image/png"));
}

export async function shareOrDownload(blob: Blob, filename: string) {
  const file = new File([blob], filename, { type: "image/png" });
  const nav = navigator as any;
  if (nav.canShare?.({ files: [file] }) && window.matchMedia("(hover: none)").matches) {
    try { await nav.share({ files: [file], title: filename }); return "shared"; } catch { /* annulé → téléchargement */ }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return "downloaded";
}
