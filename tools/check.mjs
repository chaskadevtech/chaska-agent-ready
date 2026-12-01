// Revision rapida para CI o terminal: puntajes de una web y codigo de salida segun una nota minima.
// Uso:  node tools/check.mjs https://sitio.com [--min 80] [--json]
// Codigo de salida: 0 = cumple la nota minima, 1 = por debajo o no se pudo revisar, 2 = uso incorrecto.
import { auditarUrl, validarUrl } from "../src/auditor.js";

const a = process.argv.slice(2);
const url = a.find((x) => !x.startsWith("--") && !/^\d+$/.test(x));
const iMin = a.indexOf("--min");
const min = iMin >= 0 ? Number(a[iMin + 1]) : 70;
const json = a.includes("--json");
if (!url || Number.isNaN(min)) { console.error("Uso: node tools/check.mjs https://sitio.com [--min 80] [--json]"); process.exit(2); }
const v = validarUrl(url);
if (!v.ok) { console.error("Direccion no valida:", v.motivo); process.exit(2); }
const r = await auditarUrl(url);
if (!r.ok) { console.error("No se pudo revisar:", r.error); process.exit(1); }
const p = r.puntajes;
if (json) console.log(JSON.stringify({ url: r.url_final, minimo: min, cumple: p.general >= min, puntajes: p, hallazgos: r.hallazgos }, null, 2));
else {
  console.log(`${r.url_final}\n  general ${p.general} (minimo ${min}) | velocidad ${p.velocidad} | SEO ${p.seo_tecnico} | IA ${p.visible_para_ia} | datos ${p.datos_de_empresa} | seguridad ${p.seguridad}`);
  for (const h of (r.hallazgos || []).slice(0, 5)) console.log(`  - ${h.que_pasa}\n    ${h.como_arreglarlo}`);
}
process.exit(p.general >= min ? 0 : 1);
