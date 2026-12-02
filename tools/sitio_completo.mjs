// Revisa TODAS las paginas de un sitio (via sitemap.xml) con el motor y, opcionalmente, Lighthouse.
// Uso: node tools/sitio_completo.mjs https://chaskadev.com [--lh] [--max 80]
// Salida: docs/auditorias/AAAA-MM-DD-<dominio>-sitio-completo.md y .json (peores paginas primero). Solo lectura.
import { auditarUrl } from "../src/auditor.js";
import { medirLighthouse } from "./lh.mjs";
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const AQUI = dirname(fileURLToPath(import.meta.url));
const a = process.argv.slice(2);
const base = (a.find((x) => x.startsWith("http")) || "").replace(/\/$/, "");
const conLh = a.includes("--lh");
const iM = a.indexOf("--max"); const max = iM >= 0 ? Number(a[iM + 1]) : 80;
if (!base) { console.error("Uso: node tools/sitio_completo.mjs https://sitio.com [--lh] [--max 80]"); process.exit(2); }

const sm = await (await fetch(base + "/sitemap.xml", { headers: { "User-Agent": "ChaskaSitioCompleto/1.0" } })).text();
const urls = [...new Set([...sm.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]))].slice(0, max);
console.log(`${urls.length} paginas en el sitemap`);
const filas = [];
for (const u of urls) {
  const f = { url: u };
  try { const r = await auditarUrl(u); if (r.ok) { f.motor = r.puntajes; f.top = (r.hallazgos || []).slice(0, 3).map((h) => h.que_pasa); } else f.error = r.error; } catch (e) { f.error = String(e.message || e); }
  if (conLh) { try { const m = await medirLighthouse(u); f.lh = m.notas; f.lcp = m.metricas.lcp_s; f.cls = m.metricas.cls; f.kb = m.metricas.peso_total_kb; f.fallos = m.fallos; } catch (e) { f.lh_error = String(e.message || e).slice(0, 80); } }
  filas.push(f);
  process.stdout.write(`${f.motor?.general ?? "ERR"}${f.lh ? "/" + f.lh.rendimiento + "," + f.lh.accesibilidad : ""} `);
}
console.log();
const orden = [...filas].sort((x, y) => (x.motor?.general ?? 0) - (y.motor?.general ?? 0) || (x.lh?.rendimiento ?? 100) - (y.lh?.rendimiento ?? 100));
const hoy = new Date().toISOString().slice(0, 10);
const dir = join(AQUI, "..", "informes"); mkdirSync(dir, { recursive: true });
const prom = (k) => Math.round(filas.filter((f) => f.motor).reduce((s, f) => s + f.motor[k], 0) / Math.max(1, filas.filter((f) => f.motor).length));
const promLh = (k) => conLh ? Math.round(filas.filter((f) => f.lh).reduce((s, f) => s + f.lh[k], 0) / Math.max(1, filas.filter((f) => f.lh).length)) : null;
const md = `# Sitio completo ${base} · ${hoy}\n\nPaginas: ${filas.length} · promedio motor: general ${prom("general")}, velocidad ${prom("velocidad")}, SEO ${prom("seo_tecnico")}, IA ${prom("visible_para_ia")}, datos ${prom("datos_de_empresa")}, seguridad ${prom("seguridad")}${conLh ? ` · promedio Lighthouse: rendimiento ${promLh("rendimiento")}, accesibilidad ${promLh("accesibilidad")}, buenas practicas ${promLh("buenas_practicas")}, SEO ${promLh("seo")}` : ""}\n\n## Peores primero\n| Pagina | Motor | Lighthouse (rend/acc/bp/seo) | LCP | CLS | KB | Primer problema |\n|---|---|---|---|---|---|---|\n` +
  orden.map((f) => `| ${f.url.replace(base, "") || "/"} | ${f.motor?.general ?? "error"} | ${f.lh ? [f.lh.rendimiento, f.lh.accesibilidad, f.lh.buenas_practicas, f.lh.seo].join("/") : "—"} | ${f.lcp ?? "—"} | ${f.cls ?? "—"} | ${f.kb ?? "—"} | ${(f.top && f.top[0]) || (f.fallos && f.fallos[0]) || f.error || ""} |`).join("\n") + "\n";
const host = new URL(base).hostname;
writeFileSync(join(dir, `${hoy}-${host}-sitio-completo.md`), md, "utf8");
writeFileSync(join(dir, `${hoy}-${host}-sitio-completo.json`), JSON.stringify(filas, null, 1), "utf8");
console.log("Informe:", join(dir, `${hoy}-${host}-sitio-completo.md`));
