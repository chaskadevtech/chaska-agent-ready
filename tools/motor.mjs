// Motor Chaska: de la web de un negocio a un "paquete de mejoras" listo para aplicar.
// Uso:  node tools/motor.mjs "Nombre del negocio" https://sitio.com [--pdf] [--lh] [--salida carpeta]
// Hace: 1) audita con el motor del auditor (src/auditor.js)  2) lee la portada, robots.txt y sitemap
//       3) genera con LOS DATOS REALES de la web: informe, JSON-LD borrador, robots.txt sugerido, llms.txt, meta sugeridos y APLICAR.md
// Regla: nunca inventa datos del negocio. Lo que no encuentra queda como [CONFIRMAR ...] para completarlo con el dueño.
// Es una herramienta local del titular: privada, no se publica. Sin dependencias ni claves de pago.
import { auditarUrl, validarUrl, esc } from "../src/auditor.js";
import { htmlInforme } from "./informe_visita.mjs";
import { medirLighthouse } from "./lh.mjs";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";

const AQUI = dirname(fileURLToPath(import.meta.url));
const UA = { "User-Agent": "ChaskaMotor/1.0 (+https://chaskadev.com)", Accept: "text/html,*/*;q=0.8" };
const slug = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "negocio";
const BOTS_BUSCADOR = ["OAI-SearchBot", "ChatGPT-User", "Claude-SearchBot", "Claude-User", "PerplexityBot", "Perplexity-User"];
const BOTS_ENTRENAMIENTO = ["GPTBot", "ClaudeBot", "Google-Extended", "CCBot"];
const REDES = [["facebook", /facebook\.com/], ["instagram", /instagram\.com/], ["tiktok", /tiktok\.com/], ["x", /(^|\.)(x|twitter)\.com/], ["youtube", /youtube\.com|youtu\.be/], ["linkedin", /linkedin\.com/], ["tripadvisor", /tripadvisor\./]];

async function traer(url, ms = 15000) {
  try {
    const r = await fetch(url, { headers: UA, redirect: "follow", signal: AbortSignal.timeout(ms) });
    const t = await r.text();
    return { ok: r.ok, status: r.status, url: r.url, texto: t.slice(0, 1_500_000) };
  } catch (e) { return { ok: false, status: 0, url, texto: "" }; }
}
const unesc = (s) => String(s).replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
const meta = (h, n) => { const m = h.match(new RegExp(`<meta[^>]+(?:name|property)=["']${n}["'][^>]*content=["']([^"']*)["']`, "i")) || h.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:name|property)=["']${n}["']`, "i")); return m ? unesc(m[1]) : ""; };

export function extraer(html, base) {
  const titulo = unesc((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [, ""])[1]);
  const host = new URL(base).hostname.replace(/^www\./, "");
  const enlaces = new Map(), redes = {}, tels = new Set(), correos = new Set();
  for (const m of html.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = m[1].trim(), txt = unesc(m[2].replace(/<[^>]+>/g, " "));
    if (/^tel:/i.test(href)) { tels.add(href.slice(4).replace(/[^\d+]/g, "")); continue; }
    if (/^mailto:/i.test(href)) { correos.add(href.slice(7).split("?")[0]); continue; }
    if (/wa\.me\/(\d+)/.test(href)) tels.add("+" + href.match(/wa\.me\/(\d+)/)[1]);
    let u; try { u = new URL(href, base); } catch { continue; }
    if (!/^https?:$/.test(u.protocol)) continue;
    const h = u.hostname.replace(/^www\./, "");
    if (h === host) { if (txt && txt.length < 60 && !/\.(jpg|png|pdf|webp|svg)$/i.test(u.pathname)) enlaces.set(u.origin + u.pathname, txt); }
    else for (const [n, re] of REDES) if (re.test(h) && !redes[n] && u.pathname.length > 1) redes[n] = u.origin + u.pathname + (/profile\.php$/.test(u.pathname) ? u.search : "");
  }
  const ld = [...html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => { try { return JSON.parse(m[1]); } catch { return null; } }).filter(Boolean);
  const parrafo = unesc((html.replace(/<(script|style|nav|footer|header)[\s\S]*?<\/\1>/gi, "").match(/<p[^>]*>([\s\S]{60,400}?)<\/p>/i) || [, ""])[1].replace(/<[^>]+>/g, " "));
  return { titulo, descripcion: meta(html, "description"), sitio: meta(html, "og:site_name"), lang: (html.match(/<html[^>]+lang=["']([^"']+)/i) || [, ""])[1], imagen_og: meta(html, "og:image"), enlaces: [...enlaces].slice(0, 14), redes, telefonos: [...tels].slice(0, 3), correos: [...correos].slice(0, 2), jsonld_existente: ld, parrafo };
}

export function robotsSugerido(actual, sitemapUrl) {
  const bloqueados = [...BOTS_BUSCADOR, ...BOTS_ENTRENAMIENTO].filter((b) => new RegExp(`user-agent:\\s*${b}\\b[\\s\\S]*?disallow:\\s*/\\s*($|\\n)`, "i").test(actual));
  let t = (actual || "User-agent: *\nAllow: /").trim() + "\n";
  const faltan = BOTS_BUSCADOR.filter((b) => !new RegExp(`user-agent:\\s*${b}\\b`, "i").test(actual));
  if (faltan.length) t += "\n# Asistentes de IA que buscan y citan (permitidos para que te encuentren)\n" + faltan.map((b) => `User-agent: ${b}\nAllow: /\n`).join("\n");
  if (!/^sitemap:/im.test(t)) t += `\nSitemap: ${sitemapUrl}\n`;
  return { texto: t, bloqueados };
}

export function jsonLdBorrador(nombre, d, url) {
  const ld = { "@context": "https://schema.org", "@type": "LocalBusiness", name: nombre, url, description: d.descripcion || d.parrafo || "[CONFIRMAR: descripcion de 1-2 frases]", telephone: d.telefonos[0] || "[CONFIRMAR telefono con codigo de pais]", email: d.correos[0] || "[CONFIRMAR correo]", address: { "@type": "PostalAddress", streetAddress: "[CONFIRMAR direccion]", addressLocality: "[CONFIRMAR ciudad]", addressCountry: "PE" }, openingHours: "[CONFIRMAR horario, ej. Mo-Su 08:00-22:00]", image: d.imagen_og || "[CONFIRMAR URL del logo o foto]" };
  const same = Object.values(d.redes); if (same.length) ld.sameAs = same;
  return ld;
}

export function llmsBorrador(nombre, d, url) {
  const items = d.enlaces.filter(([u, t]) => u !== url && u !== url.replace(/\/$/, "") && !/privacidad|privacy|terminos|terms|cookies|politica|policy/i.test(u + " " + t)).map(([u, t]) => `- [${t}](${u})`).join("\n") || "- [CONFIRMAR: paginas principales]";
  return `# ${nombre}\n> ${d.descripcion || d.parrafo || "[CONFIRMAR: resumen de 1-2 frases de que hace el negocio]"}\n\n## Paginas principales\n${items}\n\n## Contacto\n- ${d.telefonos[0] ? "Telefono/WhatsApp: " + d.telefonos[0] : "[CONFIRMAR telefono]"}${d.correos[0] ? "\n- Correo: " + d.correos[0] : ""}\n`;
}

function aPdf(html) {
  const edge = ["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe"].find(existsSync);
  if (!edge) return;
  const pdf = html.replace(/\.html$/, ".pdf");
  try { execFileSync(edge, ["--headless=new", "--disable-gpu", "--no-pdf-header-footer", `--user-data-dir=${join(process.env.TEMP || ".", "edge-pdf-chaska")}`, `--print-to-pdf=${pdf}`, "file:///" + html.split("\\").join("/")], { stdio: "ignore", timeout: 60000 }); } catch {}
  for (let i = 0; i < 40 && !existsSync(pdf); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
}

async function main() {
  const a = process.argv.slice(2);
  const conLh = a.includes("--lh") ? (a.splice(a.indexOf("--lh"), 1), true) : false;
  const pdf = a.includes("--pdf") ? (a.splice(a.indexOf("--pdf"), 1), true) : false;
  const iS = a.indexOf("--salida"); const salidaBase = iS >= 0 ? a.splice(iS, 2)[1] : join(AQUI, "..", "paquetes");
  const [nombre, entrada] = a;
  if (!nombre || !entrada) { console.error('Uso: node tools/motor.mjs "Nombre" https://sitio.com [--pdf] [--salida carpeta]'); process.exit(2); }
  const v = validarUrl(entrada); if (!v.ok) { console.error("Direccion no valida:", v.motivo); process.exit(2); }
  const r = await auditarUrl(entrada);
  if (!r.ok) { console.error("No se pudo revisar:", r.error); process.exit(1); }
  const base = r.url_final;
  const home = await traer(base); const d = extraer(home.texto, base);
  const origen = new URL(base).origin;
  const robots = await traer(origen + "/robots.txt"); const sm = await traer(origen + "/sitemap.xml");
  const rs = robotsSugerido(robots.ok ? robots.texto : "", origen + "/sitemap.xml");
  const internas = d.enlaces.map(([u, t]) => [u, t]).filter(([u, t]) => u.replace(/\/$/, "") !== base.replace(/\/$/, "") && !/privacidad|privacy|terminos|terms|cookies|politica|policy/i.test(u + " " + t)).slice(0, 4);
  const paginas = [];
  for (const [u, t] of internas) { try { const x = await auditarUrl(u); if (x.ok) paginas.push({ t, u, nota: x.puntajes.general, top: (x.hallazgos || [])[0]?.que_pasa || "" }); } catch {} }
  const dir = join(salidaBase, slug(nombre)); const pq = join(dir, "paquete"); mkdirSync(pq, { recursive: true });
  const fecha = new Date().toLocaleDateString("es-PE", { day: "numeric", month: "long", year: "numeric" });
  const informe = join(dir, "informe.html");
  let lh = null;
  if (conLh) { try { lh = await medirLighthouse(base); writeFileSync(join(dir, "lighthouse.json"), JSON.stringify(lh, null, 2), "utf8"); } catch (e) { console.log("   (Lighthouse no disponible: " + e.message + ")"); } }
  if (conLh && lh) for (const x of paginas) { try { const m = await medirLighthouse(x.u); x.lh = `Lighthouse ${m.notas.rendimiento} · LCP ${m.metricas.lcp_s} s · ${m.metricas.peso_total_kb} KB`; } catch { /* sin medicion de esa pagina */ } }
  writeFileSync(informe, htmlInforme(nombre, r, fecha, lh), "utf8");
  writeFileSync(join(pq, "jsonld-localbusiness.json"), JSON.stringify(jsonLdBorrador(nombre, d, base), null, 2), "utf8");
  writeFileSync(join(pq, "robots.sugerido.txt"), rs.texto, "utf8");
  writeFileSync(join(pq, "llms.sugerido.txt"), llmsBorrador(nombre, d, base), "utf8");
  const metaMd = `# Textos sugeridos para Google y redes\nTitulo actual (${d.titulo.length} car.): ${d.titulo || "(sin titulo)"}\nDescripcion actual (${d.descripcion.length} car.): ${d.descripcion || "(sin descripcion)"}\n\n## Para completar con el dueño\n- Titulo (50-60 car.): [CONFIRMAR: Negocio + que ofrece + ciudad]\n- Descripcion (120-160 car.): [CONFIRMAR: que ofreces, para quien y como reservar/contactar]\n- Primer parrafo visible de la web (referencia): ${d.parrafo || "(no encontrado)"}\n`;
  writeFileSync(join(pq, "meta-sugeridos.md"), metaMd, "utf8");
  const pasos = (r.hallazgos || []).map((h, i) => `${i + 1}. ${h.que_pasa}\n   Arreglo: ${h.como_arreglarlo}`).join("\n");
  const aplicar = `# Paquete de mejoras · ${nombre}\nWeb: ${base} · ${fecha} · nota general ${r.puntajes.general}/100\n\n## Antes de aplicar\nTodo lo marcado [CONFIRMAR ...] lo completa el dueño; no inventamos telefonos, direcciones ni horarios.\n${rs.bloqueados.length ? `\n**Atencion:** el robots.txt actual bloquea a: ${rs.bloqueados.join(", ")}. Decidir con el dueño (los de busqueda: ${BOTS_BUSCADOR.filter((b) => rs.bloqueados.includes(b)).join(", ") || "ninguno"}).\n` : ""}\n## Archivos listos (carpeta paquete/)\n- jsonld-localbusiness.json → pegar dentro de <script type="application/ld+json"> en la portada (datos de la web ya extraidos: ${[d.telefonos.length && "telefono", d.correos.length && "correo", Object.keys(d.redes).length && "redes"].filter(Boolean).join(", ") || "ninguno"}).\n- robots.sugerido.txt → reemplaza /robots.txt${robots.ok ? " (parte del actual conservada)" : " (la web no tenia)"}.\n- llms.sugerido.txt → publicar como /llms.txt.\n- meta-sugeridos.md → titulo y descripcion.\n${sm.ok ? "- Sitemap: ya existe." : "- Sitemap: NO existe; crear /sitemap.xml y enlazarlo en robots."}\n\n${lh ? `## Medición de laboratorio (Lighthouse ${lh.version}, ${lh.dispositivo})
Rendimiento ${lh.notas.rendimiento} · Accesibilidad ${lh.notas.accesibilidad} · Buenas prácticas ${lh.notas.buenas_practicas} · SEO ${lh.notas.seo}
LCP ${lh.metricas.lcp_s} s · CLS ${lh.metricas.cls} · TBT ${lh.metricas.tbt_ms} ms · peso ${lh.metricas.peso_total_kb} KB
Puntos por mejorar: ${lh.fallos.join('; ') || 'ninguno'}

` : ''}${paginas.length ? `## Otras páginas revisadas (${paginas.length})\n` + paginas.map((x) => `- ${x.t} (${x.u}): nota ${x.nota}${x.lh ? " · " + x.lh : ""}${x.top ? " · primero: " + x.top : ""}`).join("\n") + "\n\n" : ""}## Hallazgos del auditor (en orden)\n${pasos || "Sin problemas importantes."}\n\n## Despues de aplicar\nVolver a correr: node tools/motor.mjs "${nombre}" ${base} (la nota debe subir). Verificar en https://chaskadev.com/auditor/.\n`;
  writeFileSync(join(dir, "APLICAR.md"), aplicar, "utf8");
  if (pdf) aPdf(informe);
  console.log(`OK ${nombre}: nota ${r.puntajes.general} · redes ${Object.keys(d.redes).length} · tel ${d.telefonos.length} · enlaces ${d.enlaces.length} · bots bloqueados ${rs.bloqueados.length}\n   ${dir}`);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
