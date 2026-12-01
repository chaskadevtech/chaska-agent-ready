// Auditor de sitios para Cloudflare Workers (módulo ES). Sin dependencias.
const MAX_REDIR = 3, TIMEOUT_MS = 8000, MAX_BYTES = 1.5 * 1024 * 1024;
const BOTS = ['Googlebot', 'OAI-SearchBot', 'PerplexityBot', 'Claude-SearchBot'];

export function esc(s) {
  return String(s ?? '').replace(/[&<>"'`]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' }[c]));
}

// ---- Protección SSRF ----
// Dominios comodín que resuelven a IPs arbitrarias (incl. privadas) y TLDs reservados/internos.
const SUFIJOS_BLOQUEADOS = ['nip.io', 'sslip.io', 'localtest.me', 'lvh.me', 'traefik.me', 'xip.io', 'arpa', 'test', 'example', 'invalid', 'internal', 'localhost', 'local', 'lan', 'home', 'corp', 'intranet'];
const MSG_DNS = 'No pudimos verificar la dirección del sitio.';

function ipv4Publica(ip) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return false;
  const [a, b, c] = [+m[1], +m[2], +m[3]];
  if ([a, b, c, +m[4]].some(x => x > 255)) return false;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 0 && c === 0) return false;
  if (a === 192 && b === 168) return false;
  if (a === 198 && (b === 18 || b === 19)) return false;
  return true;
}
function ipv6Publica(ip) {
  let t = ip.toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(t);
  if (v4) {
    const p = v4[1].split('.').map(Number);
    if (p.length !== 4 || p.some(x => !(x >= 0 && x <= 255))) return false;
    t = t.slice(0, -v4[1].length) + ((p[0] << 8) | p[1]).toString(16) + ':' + ((p[2] << 8) | p[3]).toString(16);
  }
  if (!/^[0-9a-f:]+$/.test(t) || (t.match(/::/g) || []).length > 1) return false;
  let partes;
  if (t.includes('::')) {
    const [i, d] = t.split('::'); const a = i ? i.split(':') : [], b = d ? d.split(':') : [];
    if (a.length + b.length > 7) return false;
    partes = [...a, ...Array(8 - a.length - b.length).fill('0'), ...b];
  } else partes = t.split(':');
  if (partes.length !== 8 || partes.some(x => !x || x.length > 4)) return false;
  const w = partes.map(x => parseInt(x, 16));
  const v4de = () => ipv4Publica(`${w[6] >> 8}.${w[6] & 255}.${w[7] >> 8}.${w[7] & 255}`);
  if (w.slice(0, 5).every(x => x === 0) && w[5] === 0xffff) return v4de(); // ::ffff:a.b.c.d
  if (w[0] === 0x64 && w[1] === 0xff9b && w.slice(2, 6).every(x => x === 0)) return v4de(); // NAT64
  if (w[0] === 0x2002) return ipv4Publica(`${w[1] >> 8}.${w[1] & 255}.${w[2] >> 8}.${w[2] & 255}`); // 6to4
  if (w[0] === 0) return false; // ::, ::1 y el bloque 0::/8
  if ((w[0] & 0xfe00) === 0xfc00 || (w[0] & 0xffc0) === 0xfe80 || (w[0] & 0xff00) === 0xff00) return false;
  if (w[0] === 0x2001 && w[1] === 0x0db8) return false;
  return true;
}
export const ipEsPublica = ip => (String(ip).includes(':') ? ipv6Publica(String(ip)) : ipv4Publica(String(ip)));

// Resolución por DNS-over-HTTPS (usa siempre el fetch global, no el simulado de la auditoría).
export async function resolverDoH(host) {
  const ips = [];
  for (const tipo of ['A', 'AAAA']) {
    const r = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${tipo}`, { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(4000) });
    if (!r.ok) throw new Error('doh');
    const j = await r.json();
    if (j.Status !== 0 && j.Status !== 3) throw new Error('doh'); // 3 = NXDOMAIN: sin registros, cae en "sin IPs"
    for (const a of j.Answer || []) if (a.type === 1 || a.type === 28) ips.push(String(a.data));
  }
  return ips;
}
// Falla cerrada: si no hay IPs, la consulta falla o cualquier IP no es pública => bloqueado.
async function verificarDns(host, dns, cache) {
  if (!cache.has(host)) cache.set(host, (async () => { const ips = await dns(host); return Array.isArray(ips) && ips.length > 0 && ips.every(ipEsPublica); })().catch(() => false));
  if (!(await cache.get(host))) { const e = new Error(MSG_DNS); e.bloqueado = true; throw e; }
}
export function validarUrl(texto) {
  let t = String(texto ?? '').trim();
  if (!t || t.length > 2048) return { ok: false, motivo: 'La dirección está vacía o es demasiado larga.' };
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(t)) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(t) && !/^[^/]*:\d+(\/|$)/.test(t)) return { ok: false, motivo: 'Solo se aceptan direcciones http o https.' };
    t = 'https://' + t;
  }
  let u;
  try { u = new URL(t); } catch { return { ok: false, motivo: 'La dirección no es válida.' }; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, motivo: 'Solo se aceptan direcciones http o https.' };
  if (u.username || u.password) return { ok: false, motivo: 'No se aceptan direcciones con usuario o contraseña.' };
  if (u.port && u.port !== '80' && u.port !== '443') return { ok: false, motivo: 'Solo se permiten los puertos normales (80 y 443).' };
  const h = u.hostname.toLowerCase().replace(/\.$/, '');
  if (!h) return { ok: false, motivo: 'Falta el nombre del sitio.' };
  if (h.startsWith('[') || h.includes(':')) return { ok: false, motivo: 'No se aceptan direcciones numéricas (IP).' };
  const ult = h.split('.').pop();
  if (/^\d+$/.test(ult) || /^0x[0-9a-f]*$/i.test(ult) || /^[\d.]+$/.test(h)) return { ok: false, motivo: 'No se aceptan direcciones numéricas (IP).' };
  if (h === 'localhost' || SUFIJOS_BLOQUEADOS.some(x => h === x || h.endsWith('.' + x))) return { ok: false, motivo: 'No se aceptan nombres de uso interno.' };
  if (!h.includes('.')) return { ok: false, motivo: 'El nombre del sitio debe tener un dominio (por ejemplo, minegocio.com).' };
  return { ok: true, url: u, host: h };
}

async function leerCuerpo(resp, max) {
  if (!resp.body) { const b = new Uint8Array(await resp.arrayBuffer()); return { bytes: b.slice(0, max), truncado: b.length > max, total: b.length }; }
  const r = resp.body.getReader(); const partes = []; let total = 0, truncado = false;
  while (true) {
    const { done, value } = await r.read();
    if (done) break;
    total += value.length;
    if (total > max) { partes.push(value.slice(0, value.length - (total - max))); truncado = true; try { await r.cancel(); } catch {} break; }
    partes.push(value);
  }
  const out = new Uint8Array(Math.min(total, max)); let o = 0;
  for (const p of partes) { out.set(p, o); o += p.length; }
  return { bytes: out, truncado, total: Math.min(total, max) };
}

// Petición segura: valida cada destino, sigue hasta 3 redirecciones, 8 s por petición.
async function pedir(urlInicial, fetchImpl, { seguir = true, max = MAX_BYTES, timeoutMs = TIMEOUT_MS, leer = true, dns, cache = new Map() } = {}) {
  let actual = urlInicial, saltos = 0;
  while (true) {
    const v = validarUrl(actual);
    if (!v.ok) { const e = new Error(v.motivo); e.bloqueado = true; throw e; }
    await verificarDns(v.host, dns, cache);
    const ctl = new AbortController();
    let timer;
    const aborto = new Promise((_, rej) => { timer = setTimeout(() => { const e = new Error('timeout'); e.timeout = true; rej(e); ctl.abort(); }, timeoutMs); });
    aborto.catch(() => {});
    try {
      const resp = await Promise.race([fetchImpl(v.url.href, { method: 'GET', redirect: 'manual', signal: ctl.signal, headers: { 'user-agent': 'ChaskaAuditor/1.0 (+https://chaskadev.com)', accept: 'text/html,*/*;q=0.5' } }), aborto]);
      if (resp.status >= 300 && resp.status < 400 && resp.headers.get('location')) {
        if (!seguir) return { resp, url: v.url, saltos, cuerpo: null };
        if (++saltos > MAX_REDIR) { const e = new Error('Demasiadas redirecciones'); e.demasiadas = true; throw e; }
        try { actual = new URL(resp.headers.get('location'), v.url).href; } catch { const e = new Error('Redirección inválida'); e.bloqueado = true; throw e; }
        try { await resp.body?.cancel(); } catch {}
        continue;
      }
      const cuerpo = leer ? await Promise.race([leerCuerpo(resp, max), aborto]) : null;
      return { resp, url: v.url, saltos, cuerpo };
    } finally { clearTimeout(timer); }
  }
}

// ---- Análisis del HTML ----
const attr = (tag, n) => { const m = tag.match(new RegExp('\\b' + n + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i')); return m ? (m[1] ?? m[2] ?? m[3] ?? '') : null; };
const tags = (html, n) => html.match(new RegExp('<' + n + '\\b[^>]*>', 'gi')) || [];
function meta(html, clave, valor) { for (const t of tags(html, 'meta')) if ((attr(t, clave) || '').toLowerCase() === valor) return attr(t, 'content'); return null; }
function textoVisible(html) {
  return html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|noscript|svg|template|head)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim();
}
function tiposJsonLd(html) {
  const tipos = new Set(); const re = /<script\b[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi; let m;
  const rec = (o, prof = 0) => { if (!o || typeof o !== 'object' || prof > 4) return; if (Array.isArray(o)) return o.forEach(x => rec(x, prof));
    const t = o['@type']; (Array.isArray(t) ? t : t ? [t] : []).forEach(x => typeof x === 'string' && tipos.add(x.slice(0, 40)));
    // Tambien entidades anidadas (publisher, about, provider...): un WebPage que cita a su empresa describe al negocio.
    for (const [k, v] of Object.entries(o)) if (k !== '@context' && v && typeof v === 'object') rec(v, prof + 1); };
  while ((m = re.exec(html))) { try { rec(JSON.parse(m[1])); } catch {} }
  return [...tipos].slice(0, 15);
}
function robotsPermite(txt, bot) {
  const grupos = []; let g = null, prevUA = false;
  for (const l0 of txt.split(/\r?\n/)) {
    const l = l0.replace(/#.*/, '').trim(); const i = l.indexOf(':'); if (i < 0) continue;
    const k = l.slice(0, i).trim().toLowerCase(), v = l.slice(i + 1).trim();
    if (k === 'user-agent') { if (!prevUA) { g = { uas: [], reglas: [] }; grupos.push(g); } g.uas.push(v.toLowerCase()); prevUA = true; }
    else { prevUA = false; if (g && (k === 'disallow' || k === 'allow')) g.reglas.push([k, v]); }
  }
  const b = bot.toLowerCase();
  const gr = grupos.filter(x => x.uas.includes(b)); const usar = gr.length ? gr : grupos.filter(x => x.uas.includes('*'));
  const reglas = usar.flatMap(x => x.reglas);
  const dis = reglas.some(([k, v]) => k === 'disallow' && v === '/'); const all = reglas.some(([k, v]) => k === 'allow' && v === '/');
  return !(dis && !all);
}

function puntuar(items) {
  const hall = []; let s = 0, p = 0;
  for (const it of items) {
    p += it.peso; s += it.peso * it.v;
    if (it.v < 1) hall.push({ categoria: it.cat, impacto: Math.round(it.peso * (1 - it.v) * 10) / 10, que_pasa: it.que, como_arreglarlo: it.como });
  }
  return { puntaje: p ? Math.round((s / p) * 100) : 0, hall };
}

export async function auditarUrl(entrada, fetchImpl = fetch, opciones = {}) {
  const timeoutMs = opciones.timeoutMs ?? TIMEOUT_MS;
  const dns = opciones.dns ?? resolverDoH, cache = new Map();
  const v0 = validarUrl(typeof entrada === 'object' && entrada ? entrada.url : entrada);
  if (!v0.ok) return { ok: false, error: esc(v0.motivo), bloqueado: true };
  const inicio = Date.now();
  let r;
  try { r = await pedir(v0.url.href, fetchImpl, { timeoutMs, dns, cache }); }
  catch (e) {
    const msg = e.timeout ? 'El sitio tardó más de 8 segundos en responder.' : e.bloqueado ? e.message : e.demasiadas ? 'El sitio redirige demasiadas veces (más de 3).' : 'No pudimos conectar con el sitio.';
    return { ok: false, error: esc(msg), bloqueado: !!e.bloqueado, timeout: !!e.timeout };
  }
  const ms = Date.now() - inicio;
  const { resp, url: fin, cuerpo } = r;
  const html = new TextDecoder('utf-8', { fatal: false }).decode(cuerpo.bytes);
  const origen = fin.origin;
  const h = n => resp.headers.get(n);
  const esHtml = /html/i.test(h('content-type') || '') || /<html|<head|<body/i.test(html.slice(0, 2000));

  // Peticiones extra (mismo sitio, mismas reglas). Un solo nivel: no se auditan páginas enlazadas.
  let robots = null, sitemap = false, httpRedirige = null;
  try { const rr = await pedir(origen + '/robots.txt', fetchImpl, { max: 256 * 1024, timeoutMs, dns, cache }); if (rr.resp.status === 200) robots = new TextDecoder().decode(rr.cuerpo.bytes); } catch {}
  try { const sr = await pedir(origen + '/sitemap.xml', fetchImpl, { max: 4096, timeoutMs, dns, cache }); sitemap = sr.resp.status === 200 && /<(urlset|sitemapindex)/i.test(new TextDecoder().decode(sr.cuerpo.bytes)); } catch {}
  try { const pr = await pedir('http://' + fin.hostname + '/', fetchImpl, { seguir: false, leer: false, timeoutMs, dns, cache }); const loc = pr.resp.headers.get('location');
    httpRedirige = pr.resp.status >= 300 && pr.resp.status < 400 && !!loc && /^https:/i.test(new URL(loc, pr.url).href); try { await pr.resp.body?.cancel(); } catch {} } catch {}

  const titulo = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]?.replace(/\s+/g, ' ').trim() || '';
  const desc = (meta(html, 'name', 'description') || '').trim();
  const h1s = (html.match(/<h1\b[^>]*>/gi) || []).length;
  const canonical = tags(html, 'link').some(t => /canonical/i.test(attr(t, 'rel') || '') && attr(t, 'href'));
  const viewport = !!meta(html, 'name', 'viewport');
  const lang = (attr((html.match(/<html\b[^>]*>/i) || [''])[0], 'lang') || '').trim();
  const jsonld = tiposJsonLd(html);
  const og = ['og:title', 'og:description', 'og:image'].filter(k => meta(html, 'property', k));
  const imgs = tags(html, 'img'); const sinAlt = imgs.filter(t => attr(t, 'alt') === null).length;
  const texto = textoVisible(html); const nTexto = texto.length;
  const bots = robots === null ? Object.fromEntries(BOTS.map(b => [b, null])) : Object.fromEntries(BOTS.map(b => [b, robotsPermite(robots, b)]));
  const pesoKB = Math.round(cuerpo.total / 1024);
  const tr = c => (c ? 1 : 0);
  // Peso de las imagenes: se miden hasta 8 distintas (cabecera content-length, sin descargarlas), con las mismas reglas SSRF.
  const srcs = [...new Set(imgs.map(t => attr(t, 'src') || attr(t, 'data-src')).filter(x => x && !/^data:/i.test(x)))].slice(0, 8);
  const medidas = await Promise.all(srcs.map(async x => {
    try { const u = new URL(x, fin); if (!/^https?:$/.test(u.protocol)) return null;
      const ir = await pedir(u.href, fetchImpl, { leer: false, timeoutMs: Math.min(timeoutMs, 4000), dns, cache });
      const n = parseInt(ir.resp.headers.get('content-length') || '', 10); try { await ir.resp.body?.cancel(); } catch {}
      return Number.isFinite(n) ? n : null; } catch { return null; }
  }));
  const conPeso = medidas.filter(n => n !== null);
  const imgKB = Math.round(conPeso.reduce((a, n) => a + n, 0) / 1024), imgMaxKB = Math.round(Math.max(0, ...conPeso) / 1024);

  const sp = (cat, peso, v, que, como) => ({ cat, peso, v, que, como });
  const vel = [
    sp('velocidad', 3, ms < 800 ? 1 : ms < 1800 ? 0.6 : ms < 3000 ? 0.3 : 0, `Tu página tardó ${ms} milisegundos en responder. Si tarda mucho, los visitantes se van antes de verla.`, 'Pide a quien administra tu web que active caché, comprima las imágenes y revise el alojamiento. Un servicio como Cloudflare suele ayudar bastante.'),
    sp('velocidad', 2, pesoKB < 100 ? 1 : pesoKB < 300 ? 0.6 : pesoKB < 1000 ? 0.3 : 0, `La página base pesa ${pesoKB} KB. Mientras más pesa, más tarda en abrirse en celulares con poca señal.`, 'Reduce código innecesario y evita incrustar imágenes o estilos enormes dentro de la página.'),
    sp('velocidad', 1, cuerpo.truncado ? 0 : 1, 'La página es tan grande que no pudimos leerla completa (más de 1,5 MB).', 'Divide el contenido en varias páginas y elimina código repetido.'),
  ];
  if (conPeso.length) vel.push(sp('velocidad', 3, imgKB < 400 ? 1 : imgKB < 1000 ? 0.6 : imgKB < 2500 ? 0.3 : 0, `Las ${conPeso.length} imágenes revisadas pesan ${imgKB} KB en total (la mayor, ${imgMaxKB} KB). Imágenes grandes son la causa más común de que una web tarde en abrirse en celular.`, 'Comprime las imágenes (formato WebP o AVIF), ajusta su tamaño al que se muestra y carga las de abajo solo cuando se necesiten.'));
  if (!esHtml) vel.push(sp('velocidad', 2, 0, 'La dirección no devuelve una página web (HTML).', 'Comprueba que la dirección lleve a una página y no a un archivo.'));
  const seo = [
    sp('seo_tecnico', 3, resp.status === 200 ? 1 : 0, `Tu página respondió con el código ${resp.status} en lugar de abrirse con normalidad.`, 'Revisa que la dirección exista y que el servidor la entregue sin errores.'),
    sp('seo_tecnico', 3, titulo ? (titulo.length >= 15 && titulo.length <= 65 ? 1 : 0.6) : 0, titulo ? `El título de tu página mide ${titulo.length} caracteres; lo ideal es entre 15 y 65 para que Google no lo corte.` : 'Tu página no tiene título. Es lo primero que se ve en Google y en la pestaña del navegador.', 'Escribe un título claro con el nombre de tu negocio y lo que haces, de entre 15 y 65 caracteres.'),
    sp('seo_tecnico', 3, desc ? (desc.length >= 70 && desc.length <= 170 ? 1 : 0.6) : 0, desc ? `La descripción de tu página mide ${desc.length} caracteres; lo ideal es entre 70 y 170.` : 'Tu página no tiene descripción. Google mostrará un texto cualquiera debajo de tu título.', 'Escribe una frase de 70 a 170 caracteres que explique qué ofreces y por qué elegirte.'),
    sp('seo_tecnico', 2, h1s === 1 ? 1 : h1s === 0 ? 0 : 0.5, h1s === 0 ? 'No hay un título principal visible (H1) en la página.' : `Hay ${h1s} títulos principales (H1); debería haber solo uno.`, 'Deja un único título principal que diga de qué trata la página y usa subtítulos para el resto.'),
    sp('seo_tecnico', 2, tr(canonical), 'No indicas cuál es la dirección oficial de la página, y Google puede confundirla con copias.', 'Añade la etiqueta "canonical" con la dirección oficial de cada página.'),
    sp('seo_tecnico', 2, tr(viewport), 'La página no se adapta al tamaño del celular.', 'Añade la etiqueta "viewport" y revisa que el diseño se vea bien en móvil.'),
    sp('seo_tecnico', 1, tr(!!lang), 'No se indica el idioma de la página, lo que confunde a buscadores y lectores de pantalla.', 'Agrega el idioma en la etiqueta principal, por ejemplo lang="es".'),
    sp('seo_tecnico', 2, tr(robots !== null), 'No existe el archivo robots.txt, que guía a los buscadores por tu sitio.', 'Crea un archivo robots.txt sencillo que permita el acceso y enlace tu mapa del sitio.'),
    sp('seo_tecnico', 2, tr(sitemap), 'No encontramos el mapa del sitio (sitemap.xml), que ayuda a Google a encontrar todas tus páginas.', 'Genera un sitemap.xml y envíalo en Google Search Console.'),
  ];
  const ia = [
    ...BOTS.map(b => sp('visible_para_ia', 1.5, bots[b] === null ? 0.7 : bots[b] ? 1 : 0, bots[b] === null ? `No podemos confirmar si ${b} puede entrar a tu sitio porque no hay robots.txt.` : `Tu archivo robots.txt bloquea a ${b}, un rastreador que alimenta buscadores y asistentes de IA.`, `Revisa robots.txt y permite el acceso a ${b} si quieres aparecer en sus respuestas.`)),
    sp('visible_para_ia', 4, nTexto >= 1000 ? 1 : nTexto >= 300 ? 0.6 : nTexto >= 100 ? 0.25 : 0, `Al abrir la página sin JavaScript solo se ve texto de unos ${nTexto} caracteres. Los asistentes de IA suelen leer solo eso, así que podrían ver tu página casi vacía.`, 'Haz que el contenido principal (qué haces, dónde, contacto) venga escrito directamente en la página y no se cargue después con scripts.'),
    sp('visible_para_ia', 2, h1s >= 1 && (html.match(/<h2\b/gi) || []).length >= 1 ? 1 : 0.3, 'La página tiene poca estructura de títulos, y a la IA le cuesta entender de qué trata cada parte.', 'Organiza el texto con un título principal y subtítulos claros.'),
  ];
  const tiposNegocio = jsonld.filter(t => /Organization|LocalBusiness|Store|Restaurant|Hotel|Service|Product|Person|Website|WebSite|Professional/i.test(t));
  const dat = [
    sp('datos_de_empresa', 4, jsonld.length ? (tiposNegocio.length ? 1 : 0.6) : 0, jsonld.length ? 'Tienes datos estructurados, pero ninguno describe a tu negocio (nombre, dirección, teléfono).' : 'No hay datos estructurados (JSON-LD): Google y la IA no reciben de forma ordenada el nombre, dirección y horario de tu negocio.', 'Añade datos estructurados tipo "LocalBusiness" u "Organization" con nombre, teléfono, dirección y horarios.'),
    sp('datos_de_empresa', 3, og.length / 3, `Al compartir tu enlace en redes faltan datos (${3 - og.length} de 3: título, descripción o imagen).`, 'Agrega las etiquetas Open Graph (og:title, og:description, og:image) para que tu enlace se vea atractivo en WhatsApp y redes.'),
    sp('datos_de_empresa', 2, imgs.length === 0 ? 1 : 1 - sinAlt / imgs.length, `${sinAlt} de ${imgs.length} imágenes no tienen el atributo de texto alternativo (alt="" vacío se acepta para imágenes decorativas). Eso perjudica la accesibilidad y la búsqueda por imágenes.`, 'Describe brevemente cada imagen importante en su atributo "alt".'),
  ];
  const seg = [
    sp('seguridad', 3, fin.protocol === 'https:' ? 1 : 0, 'Tu sitio se abre sin candado (sin HTTPS): los datos de tus visitantes viajan sin protección.', 'Instala un certificado HTTPS (suele ser gratis) y úsalo en todo el sitio.'),
    sp('seguridad', 2, httpRedirige === null ? 0.5 : httpRedirige ? 1 : 0, httpRedirige === null ? 'No pudimos comprobar si la versión sin candado redirige a la segura.' : 'Quien escribe tu dirección con http:// no es llevado automáticamente a la versión segura.', 'Configura una redirección permanente de http a https.'),
    sp('seguridad', 2, tr(!!h('strict-transport-security')), 'Falta la cabecera HSTS, que obliga a los navegadores a usar siempre la versión segura.', 'Activa la cabecera Strict-Transport-Security en tu servidor o en Cloudflare.'),
    sp('seguridad', 2, tr(!!h('content-security-policy')), 'Falta una política de contenido (CSP), que limita qué scripts pueden ejecutarse en tu página.', 'Añade la cabecera Content-Security-Policy; empieza con una política básica y ajústala.'),
    sp('seguridad', 1, /nosniff/i.test(h('x-content-type-options') || '') ? 1 : 0, 'Falta la cabecera X-Content-Type-Options, una protección sencilla contra archivos disfrazados.', 'Añade la cabecera X-Content-Type-Options con el valor "nosniff".'),
  ];

  const R = { velocidad: puntuar(vel), seo_tecnico: puntuar(seo), visible_para_ia: puntuar(ia), datos_de_empresa: puntuar(dat), seguridad: puntuar(seg) };
  const pesos = { velocidad: 1, seo_tecnico: 2, visible_para_ia: 2, datos_de_empresa: 1.5, seguridad: 1.5 };
  const sumaP = Object.values(pesos).reduce((a, b) => a + b, 0);
  const general = Math.round(Object.entries(R).reduce((a, [k, x]) => a + x.puntaje * pesos[k], 0) / sumaP);
  const hallazgos = Object.values(R).flatMap(x => x.hall).sort((a, b) => b.impacto - a.impacto).map(({ impacto, ...resto }, i) => ({ prioridad: i + 1, ...resto }));
  return {
    ok: true,
    url_final: esc(fin.href.slice(0, 200)),
    puntajes: { general, ...Object.fromEntries(Object.entries(R).map(([k, x]) => [k, x.puntaje])) },
    metricas: {
      http_status: resp.status, redirecciones: r.saltos, https: fin.protocol === 'https:', http_redirige_a_https: httpRedirige,
      tiempo_ms: ms, peso_html_kb: pesoKB, html_truncado: cuerpo.truncado,
      titulo: esc(titulo.slice(0, 120)), largo_titulo: titulo.length, largo_descripcion: desc.length, cantidad_h1: h1s,
      canonical, viewport, lang: esc(lang.slice(0, 20)), tipos_json_ld: jsonld.map(esc), open_graph: og.map(esc),
      imagenes_total: imgs.length, imagenes_sin_alt: sinAlt, imagenes_medidas: conPeso.length, imagenes_peso_kb: imgKB, imagen_mayor_kb: imgMaxKB,
      robots_txt: robots !== null, bots_permitidos: bots, sitemap_xml: sitemap,
      cabeceras: { hsts: !!h('strict-transport-security'), csp: !!h('content-security-policy'), x_content_type_options: /nosniff/i.test(h('x-content-type-options') || '') },
      caracteres_texto_visible: nTexto,
    },
    hallazgos,
  };
}
