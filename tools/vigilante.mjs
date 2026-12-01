// Vigilante de webs: revisa cada sitio de la lista, guarda la nota en un historial y avisa si baja.
// Uso:  node tools/vigilante.mjs [--lh]          (lee docs/mantenimiento/vigilados.json)
// Salidas: docs/mantenimiento/vigilados-historial.csv (una fila por sitio y corrida) e informe docs/mantenimiento/vigilante/AAAA-MM-DD.md
// Es la base del servicio recurrente: "cada mes revisamos tu web y te contamos si mejoro o empeoro".
// Solo lee datos publicos; no escribe en ningun sitio revisado. Codigo de salida 1 si algun sitio bajo de nota o fallo.
import { auditarUrl } from "../src/auditor.js";
import { medirLighthouse } from "./lh.mjs";
import { readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const AQUI = dirname(fileURLToPath(import.meta.url));
const DOC = join(AQUI, "..", "docs", "mantenimiento");
const LISTA = join(DOC, "vigilados.json");
const CSV = join(DOC, "vigilados-historial.csv");
const conLh = process.argv.includes("--lh");
const UMBRAL_BAJADA = 5; // puntos de nota general
const LCP_MAX_S = 2.5, PESO_MAX_KB = 2048, IMG_MAX_KB = 1500; // umbrales de web.dev para celular

function leerHistorial() {
  if (!existsSync(CSV)) return [];
  return readFileSync(CSV, "utf8").split(/\r?\n/).slice(1).filter(Boolean).map((l) => { const c = l.split(","); return { fecha: c[0], url: c[1], general: +c[3] }; });
}

async function main() {
  if (!existsSync(LISTA)) { console.error("Falta " + LISTA); process.exit(2); }
  const sitios = JSON.parse(readFileSync(LISTA, "utf8")).filter((s) => s.activo !== false);
  mkdirSync(join(DOC, "vigilante"), { recursive: true });
  if (!existsSync(CSV)) writeFileSync(CSV, "fecha,url,nombre,general,velocidad,seo_tecnico,visible_ia,datos_empresa,seguridad,lh_rendimiento,lh_accesibilidad,lh_lcp_s,estado\n", "utf8");
  const previo = leerHistorial();
  const hoy = new Date().toISOString().slice(0, 10);
  const filas = [], avisos = [];
  for (const s of sitios) {
    let r;
    try { r = await auditarUrl(s.url); } catch (e) { r = { ok: false, error: String(e.message || e) }; }
    if (!r.ok) { avisos.push(`${s.nombre}: no se pudo revisar (${r.error || "error"})`); appendFileSync(CSV, `${hoy},${s.url},"${s.nombre}",,,,,,,,,,fallo\n`); continue; }
    let lh = null;
    if (conLh) { try { lh = await medirLighthouse(r.url_final); } catch {} }
    const p = r.puntajes;
    const ant = previo.filter((x) => x.url === s.url && !isNaN(x.general)).pop();
    const delta = ant ? p.general - ant.general : null;
    let estado = ant ? (delta <= -UMBRAL_BAJADA ? "bajo" : delta >= UMBRAL_BAJADA ? "mejoro" : "igual") : "primera";
    if (estado === "bajo") avisos.push(`${s.nombre}: bajo ${-delta} puntos (${ant.general} → ${p.general})`);
    if (lh && lh.metricas.lcp_s > LCP_MAX_S) avisos.push(`${s.nombre}: el contenido principal tarda ${lh.metricas.lcp_s} s en celular (limite ${LCP_MAX_S} s)`);
    if (lh && lh.metricas.peso_total_kb > PESO_MAX_KB) avisos.push(`${s.nombre}: la pagina pesa ${lh.metricas.peso_total_kb} KB (limite ${PESO_MAX_KB} KB)`);
    if ((r.metricas.imagenes_peso_kb || 0) > IMG_MAX_KB) avisos.push(`${s.nombre}: las imagenes revisadas pesan ${r.metricas.imagenes_peso_kb} KB (limite ${IMG_MAX_KB} KB)`);
    appendFileSync(CSV, `${hoy},${s.url},"${s.nombre}",${p.general},${p.velocidad},${p.seo_tecnico},${p.visible_para_ia},${p.datos_de_empresa},${p.seguridad},${lh?.notas.rendimiento ?? ""},${lh?.notas.accesibilidad ?? ""},${lh?.metricas.lcp_s ?? ""},${estado}\n`);
    filas.push({ s, p, lh, delta, estado, top: (r.hallazgos || []).slice(0, 2).map((h) => h.que_pasa) });
  }
  const md = `# Vigilante ${hoy}\n\nSitios revisados: ${filas.length}/${sitios.length} · avisos: ${avisos.length}\n\n| Sitio | Nota | Cambio | Velocidad | Google | IA | Datos | Seguridad | Lighthouse rend./acces./LCP |\n|---|---|---|---|---|---|---|---|---|\n` +
    filas.map((f) => `| ${f.s.nombre} | ${f.p.general} | ${f.delta === null ? "primera vez" : (f.delta > 0 ? "+" : "") + f.delta} | ${f.p.velocidad} | ${f.p.seo_tecnico} | ${f.p.visible_para_ia} | ${f.p.datos_de_empresa} | ${f.p.seguridad} | ${f.lh ? `${f.lh.notas.rendimiento}/${f.lh.notas.accesibilidad}/${f.lh.metricas.lcp_s}s` : "—"} |`).join("\n") +
    `\n\n## Avisos\n${avisos.map((a) => "- " + a).join("\n") || "- ninguno"}\n\n## Primer problema por sitio\n${filas.map((f) => `- ${f.s.nombre}: ${f.top.join(" | ") || "sin problemas importantes"}`).join("\n")}\n`;
  writeFileSync(join(DOC, "vigilante", `${hoy}.md`), md, "utf8");
  console.log(`Vigilante ${hoy}: ${filas.length} sitios, ${avisos.length} avisos`);
  for (const f of filas) console.log(`  ${f.s.nombre}: ${f.p.general} (${f.estado})`);
  for (const a of avisos) console.log("  AVISO:", a);
  process.exit(avisos.length ? 1 : 0);
}
main();
