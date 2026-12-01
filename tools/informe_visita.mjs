// Informe de visita: revision rapida de la web PUBLICA de un negocio, para entregarla en la visita (PDF/HTML).
// Uso:  node tools/informe_visita.mjs "Nombre del negocio" https://sitio.com [--salida carpeta]
//       node tools/informe_visita.mjs --csv lista.csv      (columnas: nombre,url; con encabezado)
// Usa el mismo motor del auditor publico (src/auditor.js), sin el limite diario por IP.
// El informe es PRIVADO: queda en ./informes/, no se publica ni se indexa. Es para entregar al dueño.
import { auditarUrl, esc } from "../src/auditor.js";
import { writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const AQUI = dirname(fileURLToPath(import.meta.url));
const SALIDA_DEF = join(AQUI, "..", "informes");
const WA = process.env.CHASKA_WHATSAPP || "51931042224"; // numero para el boton del informe; cambialo con la variable CHASKA_WHATSAPP
const NOMBRES = { velocidad: "Velocidad", seo_tecnico: "Cómo te encuentra Google", visible_para_ia: "Visible para ChatGPT y otras IA", datos_de_empresa: "Datos de tu negocio", seguridad: "Seguridad" };

const slug = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "negocio";
const color = (n) => (n >= 80 ? "#1f8a4c" : n >= 55 ? "#c27a00" : "#c0392b");

export function htmlInforme(nombre, r, fecha, lh = null) {
  const p = r.puntajes;
  const barras = Object.keys(NOMBRES).map((k) => `<div class="fila"><span>${NOMBRES[k]}</span><div class="barra"><i style="width:${p[k]}%;background:${color(p[k])}"></i></div><b>${p[k]}</b></div>`).join("");
  const hall = (r.hallazgos || []).slice(0, 5).map((h, i) => `<li><b>${i + 1}. ${esc(h.que_pasa)}</b><br><span>${esc(h.como_arreglarlo)}</span></li>`).join("") || "<li>No encontramos problemas importantes visibles desde fuera.</li>";
  const lab = lh ? `<h2>Medición en un celular de gama media</h2><div class="nota" style="display:block"><b>Rendimiento ${lh.notas.rendimiento}</b> · Accesibilidad ${lh.notas.accesibilidad} · Buenas prácticas ${lh.notas.buenas_practicas} · SEO ${lh.notas.seo}<br><span style="font-size:14px;color:#3a3e46">La página muestra su contenido principal en ${lh.metricas.lcp_s} s (ideal: menos de 2,5 s) y pesa ${lh.metricas.peso_total_kb} KB. Medido con Lighthouse de Google.</span></div>` : "";
  const msg = encodeURIComponent(`Hola, vi la revisión de la web de ${nombre} y quiero que me ayuden a mejorarla.`);
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Revisión de web · ${esc(nombre)}</title>
<style>*{box-sizing:border-box}body{margin:0;background:#f4f1ea;color:#14161b;font:16px/1.5 system-ui,Segoe UI,Arial,sans-serif}main{max-width:760px;margin:0 auto;padding:28px 20px 40px}
.marca{display:flex;align-items:center;gap:10px;font-weight:700;font-size:20px}.marca small{display:block;font:500 11px/1 ui-monospace,monospace;letter-spacing:.12em;color:#5c6068}
h1{font-size:28px;line-height:1.15;margin:22px 0 4px}.sub{color:#5c6068;margin:0 0 22px}
.nota{display:flex;gap:22px;align-items:center;background:#fff;border-radius:14px;padding:18px 20px;margin-bottom:18px}
.num{white-space:nowrap;flex:none;font-size:56px;font-weight:800;line-height:1;color:${color(p.general)}}.num small{font-size:18px;color:#5c6068;font-weight:600}
.fila{display:grid;grid-template-columns:210px 1fr 34px;gap:10px;align-items:center;margin:7px 0;font-size:14px}.barra{height:9px;background:#e6e1d6;border-radius:9px;overflow:hidden}.barra i{display:block;height:100%}
h2{font-size:18px;margin:26px 0 8px}ol{padding-left:0;list-style:none;margin:0}li{background:#fff;border-radius:12px;padding:12px 14px;margin:8px 0}li span{color:#3a3e46;font-size:14.5px}
.cta{background:#14161b;color:#fff;border-radius:14px;padding:20px;margin-top:26px}.cta a{display:inline-block;background:#2a5cff;color:#fff;text-decoration:none;font-weight:700;padding:11px 18px;border-radius:10px;margin-top:10px}
.pie{font-size:12.5px;color:#5c6068;margin-top:18px}@media(max-width:560px){.fila{grid-template-columns:1fr 34px}.fila .barra{grid-column:1/3;order:3}}@media print{body{background:#fff}main{padding:14px 18px}li,.nota{border:1px solid #ddd;break-inside:avoid}.cta{break-inside:avoid}}</style></head><body><main>
<div class="marca"><svg width="34" height="34" viewBox="0 0 40 40"><path d="M20 2C21.4 12.2 27.8 18.6 38 20 27.8 21.4 21.4 27.8 20 38 18.6 27.8 12.2 21.4 2 20 12.2 18.6 18.6 12.2 20 2Z" fill="#14161b"/><circle cx="31.5" cy="8.5" r="3.2" fill="#2a5cff"/></svg><div>Chaska<small>DEVELOPER TECHNOLOGIES</small></div></div>
<h1>Revisión rápida de la web de ${esc(nombre)}</h1><p class="sub">${esc(r.url_final)} · ${fecha}</p>
<div class="nota"><div class="num">${p.general}<small> / 100</small></div><div>Nota general de lo que se ve desde fuera. Más de 80 está muy bien; menos de 55 conviene arreglarlo pronto.</div></div>
${barras}${lab}<h2>Lo primero que arreglaríamos</h2><ol>${hall}</ol>
<div class="cta"><b>¿Quieres que lo arreglemos por ti?</b><br>Te armamos una muestra sin compromiso para que veas cómo quedaría.<br><a href="https://wa.me/${WA}?text=${msg}">Escríbenos por WhatsApp</a> &nbsp; <span style="opacity:.8">chaskadev.com</span></div>
<p class="pie">Diagnóstico orientativo hecho con datos públicos de tu sitio (velocidad, etiquetas, seguridad básica y visibilidad para buscadores y asistentes de IA). No es una auditoría completa ni revisa tus sistemas internos. Revisa tu propia web gratis en chaskadev.com/auditor/.</p></main></body></html>`;
}

function leerCsv(ruta) {
  return readFileSync(ruta, "utf8").split(/\r?\n/).slice(1).filter(Boolean).map((l) => { const i = l.indexOf(","); return [l.slice(0, i).replace(/^"|"$/g, ""), l.slice(i + 1).replace(/^"|"$/g, "")]; });
}

// PDF con Edge sin ventana (el PDF se abre en cualquier celular y se manda por WhatsApp como archivo).
function aPdf(html) {
  const edge = ["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe"].find(existsSync);
  if (!edge) { console.log("   (sin Edge: no se genero PDF)"); return; }
  try { execFileSync(edge, ["--headless=new", "--disable-gpu", "--no-pdf-header-footer", `--user-data-dir=${join(process.env.TEMP || ".", "edge-pdf-chaska")}`, `--print-to-pdf=${html.replace(/\.html$/, ".pdf")}`, "file:///" + html.split("\\").join("/")], { stdio: "ignore", timeout: 60000 }); } catch { /* Edge devuelve codigo 1 aunque escribe el PDF */ }
  const pdf = html.replace(/\.html$/, ".pdf");
  for (let i = 0; i < 40 && !existsSync(pdf); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
  if (!existsSync(pdf)) console.log("   (no se genero el PDF; abre el HTML y usa Imprimir > Guardar como PDF)");
}

async function main() {
  const a = process.argv.slice(2);
  const iS = a.indexOf("--salida");
  const salida = iS >= 0 ? a.splice(iS, 2)[1] : SALIDA_DEF;
  const pdf = a.includes("--pdf") ? (a.splice(a.indexOf("--pdf"), 1), true) : false;
  const iC = a.indexOf("--csv");
  const lista = iC >= 0 ? leerCsv(a[iC + 1]) : [[a[0], a[1]]];
  if (!lista[0] || !lista[0][0] || !lista[0][1]) { console.error("Uso: node tools/informe_visita.mjs \"Nombre\" https://sitio.com  |  --csv lista.csv"); process.exit(2); }
  mkdirSync(salida, { recursive: true });
  const fecha = new Date().toLocaleDateString("es-PE", { day: "numeric", month: "long", year: "numeric" });
  for (const [nombre, url] of lista) {
    const r = await auditarUrl(url);
    if (!r.ok) { console.log(`SIN INFORME ${nombre}: ${r.error || "no se pudo revisar"}`); continue; }
    const f = join(salida, `${slug(nombre)}.html`);
    writeFileSync(f, htmlInforme(nombre, r, fecha), "utf8");
    if (pdf) aPdf(f);
    const top = (r.hallazgos || []).slice(0, 2).map((h) => h.que_pasa).join(" | ");
    console.log(`OK ${nombre}: nota ${r.puntajes.general} -> ${f}\n   top: ${top}`);
  }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
