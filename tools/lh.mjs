// Medicion de laboratorio con Lighthouse (Google, Apache-2.0) en Chrome sin ventana y perfil temporal aislado.
// Instala Lighthouse aparte: mkdir ~/.chaska-lh && cd ~/.chaska-lh && npm init -y && npm i lighthouse chrome-launcher --ignore-scripts (o define LH_DIR).
// Uso:  node tools/lh.mjs https://sitio.com [--desktop]
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { homedir, tmpdir } from "node:os";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";

const RAIZ = process.env.LH_DIR || join(homedir(), ".chaska-lh");
const CHROME = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find(existsSync);

export async function medirLighthouse(url, { escritorio = false } = {}) {
  if (!CHROME) throw new Error("No se encontro Chrome/Edge");
  const req = createRequire(join(RAIZ, "package.json"));
  const { launch } = await import(pathToFileURL(req.resolve("chrome-launcher")).href);
  const lighthouse = (await import(pathToFileURL(req.resolve("lighthouse")).href)).default;
  const perfil = mkdtempSync(join(tmpdir(), "lh-chaska-"));
  const chrome = await launch({ chromePath: CHROME, userDataDir: perfil, chromeFlags: ["--headless=new", "--disable-gpu", "--no-first-run", "--disable-extensions"] });
  try {
    const cfg = escritorio ? { extends: "lighthouse:default", settings: { formFactor: "desktop", screenEmulation: { mobile: false, width: 1350, height: 940, deviceScaleFactor: 1, disabled: false }, throttling: { rttMs: 40, throughputKbps: 10240, cpuSlowdownMultiplier: 1 } } } : undefined;
    const r = await lighthouse(url, { port: chrome.port, output: "json", logLevel: "error", onlyCategories: ["performance", "accessibility", "best-practices", "seo"] }, cfg);
    const l = r.lhr, a = l.audits;
    const nota = (k) => Math.round((l.categories[k]?.score ?? 0) * 100);
    return {
      url: l.finalDisplayedUrl, dispositivo: escritorio ? "escritorio" : "movil",
      notas: { rendimiento: nota("performance"), accesibilidad: nota("accessibility"), buenas_practicas: nota("best-practices"), seo: nota("seo") },
      metricas: { lcp_s: +(a["largest-contentful-paint"].numericValue / 1000).toFixed(2), cls: +a["cumulative-layout-shift"].numericValue.toFixed(3), tbt_ms: Math.round(a["total-blocking-time"].numericValue), fcp_s: +(a["first-contentful-paint"].numericValue / 1000).toFixed(2), peso_total_kb: Math.round((a["total-byte-weight"]?.numericValue || 0) / 1024) },
      fallos: Object.values(a).filter((x) => x.score !== null && x.score < 0.9 && x.scoreDisplayMode === "numeric" || (x.score === 0 && x.scoreDisplayMode === "binary")).slice(0, 12).map((x) => x.title),
      version: l.lighthouseVersion,
    };
  } finally {
    await chrome.kill();
    try { rmSync(perfil, { recursive: true, force: true }); } catch {}
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const url = process.argv[2];
  if (!url) { console.error("Uso: node tools/lh.mjs https://sitio.com [--desktop]"); process.exit(2); }
  medirLighthouse(url, { escritorio: process.argv.includes("--desktop") }).then((r) => console.log(JSON.stringify(r, null, 2))).catch((e) => { console.error("ERROR:", e.message); process.exit(1); });
}
