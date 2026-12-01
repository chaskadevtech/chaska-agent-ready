import test from 'node:test';
import assert from 'node:assert/strict';
import { auditarUrl, validarUrl } from './auditor.js';
import { revisarLimite } from './limite.js';

const SANO = `<!doctype html><html lang="es"><head><title>Panadería Don Pepe - Pan fresco en Cusco</title>
<meta name="description" content="Panadería artesanal en Cusco con pan fresco todos los días, pasteles por encargo y entregas a domicilio en toda la ciudad.">
<meta name="viewport" content="width=device-width"><link rel="canonical" href="https://ok.com/">
<meta property="og:title" content="a"><meta property="og:description" content="b"><meta property="og:image" content="c">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"LocalBusiness","name":"Pepe"}</script></head>
<body><h1>Pan fresco</h1><h2>Productos</h2><p>${'Hacemos pan artesanal cada mañana. '.repeat(40)}</p><img src="a.jpg" alt="pan"></body></html>`;
const H = { 'content-type': 'text/html', 'strict-transport-security': 'max-age=1', 'content-security-policy': "default-src 'self'", 'x-content-type-options': 'nosniff' };
const llamadas = [];
const DNS = { dns: async () => ['93.184.216.34'] };
const mk = (rutas) => async (u, o) => {
  llamadas.push(u);
  const x = new URL(u);
  const f = rutas[x.protocol + '//' + x.host + x.pathname] ?? rutas[x.pathname];
  return f ? f(o) : new Response('no', { status: 404 });
};
const fresco = () => ({
  'https://ok.com/': () => new Response(SANO, { status: 200, headers: H }),
  '/robots.txt': () => new Response('User-agent: *\nAllow: /\nUser-agent: PerplexityBot\nDisallow: /\n', { status: 200 }),
  '/sitemap.xml': () => new Response('<urlset></urlset>', { status: 200 }),
  'http://ok.com/': () => new Response(null, { status: 301, headers: { location: 'https://ok.com/' } }),
});

test('sitio sano', async () => {
  const r = await auditarUrl('ok.com', mk(fresco()), DNS);
  assert.equal(r.ok, true);
  assert.ok(r.puntajes.general >= 85, JSON.stringify(r.puntajes));
  assert.equal(r.metricas.bots_permitidos.PerplexityBot, false);
  assert.deepEqual(r.metricas.tipos_json_ld, ['LocalBusiness']);
  assert.ok(r.hallazgos.some(h => h.categoria === 'visible_para_ia' && /PerplexityBot/.test(h.que_pasa)));
  assert.ok(!JSON.stringify(r).includes('Hacemos pan artesanal'));
});
test('sitio sin meta ni h1', async () => {
  const r = await auditarUrl('https://ok.com', mk({ ...fresco(), 'https://ok.com/': () => new Response('<html><body><div id=app></div><img src=x></body></html>', { status: 200, headers: { 'content-type': 'text/html' } }), '/robots.txt': () => new Response('', { status: 404 }) }), DNS);
  assert.ok(r.puntajes.general < 50, JSON.stringify(r.puntajes));
  assert.ok(r.puntajes.seo_tecnico < 50 && r.puntajes.visible_para_ia < 50, JSON.stringify(r.puntajes));
  assert.ok(r.hallazgos.some(h => /título principal/.test(h.que_pasa)));
  assert.ok(r.hallazgos.every((h, i) => h.prioridad === i + 1 && h.que_pasa && h.como_arreglarlo));
});
test('redirección a IP privada bloqueada', async () => {
  llamadas.length = 0;
  const f = mk({ 'https://ok.com/': () => new Response(null, { status: 302, headers: { location: 'http://192.168.1.1/admin' } }) });
  const r = await auditarUrl('https://ok.com', f, DNS);
  assert.equal(r.ok, false); assert.equal(r.bloqueado, true);
  assert.ok(!llamadas.some(u => u.includes('192.168')));
});
test('puerto 8080 bloqueado', async () => {
  llamadas.length = 0;
  const r = await auditarUrl('https://ok.com:8080/', mk(fresco()), DNS);
  assert.equal(r.bloqueado, true); assert.equal(llamadas.length, 0);
});
test('localhost, IPs, credenciales y dominios internos bloqueados', async () => {
  for (const u of ['http://localhost/', 'https://127.0.0.1', 'http://[::1]/', 'http://2130706433/', 'http://0x7f.1/', 'https://a.local', 'https://x.internal', 'https://u:p@ok.com', 'ftp://ok.com', 'file:///etc/passwd', 'https://intranet'])
    assert.equal(validarUrl(u).ok, false, u);
  assert.equal(validarUrl('https://chaskadev.com').ok, true);
  const r = await auditarUrl('http://localhost/', mk(fresco()), DNS);
  assert.equal(r.bloqueado, true);
});
test('más de 3 redirecciones', async () => {
  const r = await auditarUrl('https://ok.com', mk({ '/': () => new Response(null, { status: 302, headers: { location: '/' } }) }), DNS);
  assert.equal(r.ok, false);
});
test('cuerpo mayor al límite', async () => {
  const grande = '<html><body>' + 'a'.repeat(2 * 1024 * 1024) + '</body></html>';
  const r = await auditarUrl('https://ok.com', mk({ ...fresco(), 'https://ok.com/': () => new Response(grande, { status: 200, headers: { 'content-type': 'text/html' } }) }), DNS);
  assert.equal(r.ok, true); assert.equal(r.metricas.html_truncado, true);
  assert.ok(r.metricas.peso_html_kb <= 1536);
});
test('timeout', async () => {
  const f = (u, o) => new Promise((_, rej) => o.signal.addEventListener('abort', () => rej(new Error('abort'))));
  const r = await auditarUrl('https://ok.com', f, { ...DNS, timeoutMs: 50 });
  assert.equal(r.ok, false); assert.equal(r.timeout, true);
});
test('límite diario', async () => {
  const m = new Map(); const kv = { get: async k => m.get(k) ?? null, put: async (k, v) => m.set(k, v) };
  for (let i = 0; i < 5; i++) assert.equal((await revisarLimite(kv, '1.2.3.4')).permitido, true);
  assert.equal((await revisarLimite(kv, '1.2.3.4')).permitido, false);
  assert.equal((await revisarLimite(kv, '9.9.9.9')).permitido, true);
  assert.ok([...m.keys()].every(k => !k.includes('1.2.3.4')));
});

const ruta = (ip) => ({ ...fresco(), 'https://ok.com/': () => new Response(SANO, { status: 200, headers: H }) });
for (const ip of ['127.0.0.1', '169.254.169.254', '10.0.0.5', '::1', '172.20.1.1', '100.64.0.1', '::ffff:10.0.0.1', 'fd00::1', 'fe80::1', '0.0.0.0']) {
  test('host que resuelve a ' + ip + ' bloqueado', async () => {
    llamadas.length = 0;
    const r = await auditarUrl('ok.com', mk(fresco()), { dns: async () => [ip] });
    assert.equal(r.ok, false); assert.equal(r.bloqueado, true);
    assert.equal(r.error, 'No pudimos verificar la dirección del sitio.');
    assert.equal(llamadas.length, 0);
  });
}
test('una sola IP privada entre varias bloquea', async () => {
  const r = await auditarUrl('ok.com', mk(fresco()), { dns: async () => ['93.184.216.34', '10.0.0.5'] });
  assert.equal(r.bloqueado, true);
});
test('host que resuelve a IP pública (v4 y v6) pasa', async () => {
  const r = await auditarUrl('ok.com', mk(fresco()), { dns: async () => ['93.184.216.34', '2606:4700::6810:84e5'] });
  assert.equal(r.ok, true);
});
test('sufijos comodín bloqueados', async () => {
  for (const u of ['https://127.0.0.1.nip.io', 'https://a.sslip.io', 'https://x.localtest.me', 'https://a.lvh.me', 'https://a.traefik.me', 'https://a.xip.io', 'https://a.in-addr.arpa', 'https://a.test', 'https://a.example', 'https://a.invalid'])
    assert.equal(validarUrl(u).ok, false, u);
  llamadas.length = 0;
  for (const u of ['127.0.0.1.nip.io', 'a.sslip.io', 'x.localtest.me']) {
    const r = await auditarUrl(u, mk(fresco()), DNS);
    assert.equal(r.bloqueado, true, u);
  }
  assert.equal(llamadas.length, 0);
});
test('redirección cuyo destino resuelve a IP privada bloqueada', async () => {
  llamadas.length = 0;
  const dns = async h => (h === 'interno.ok.com' ? ['10.0.0.5'] : ['93.184.216.34']);
  const f = mk({ 'https://ok.com/': () => new Response(null, { status: 302, headers: { location: 'https://interno.ok.com/admin' } }) });
  const r = await auditarUrl('https://ok.com', f, { dns });
  assert.equal(r.ok, false); assert.equal(r.bloqueado, true);
  assert.ok(!llamadas.some(u => u.includes('interno')));
});
test('fallo de DNS => cerrado', async () => {
  llamadas.length = 0;
  for (const dns of [async () => { throw new Error('x'); }, async () => [], async () => null]) {
    const r = await auditarUrl('ok.com', mk(fresco()), { dns });
    assert.equal(r.ok, false); assert.equal(r.bloqueado, true);
    assert.equal(r.error, 'No pudimos verificar la dirección del sitio.');
  }
  assert.equal(llamadas.length, 0);
});
test('revisarLimite con max y prefijo', async () => {
  const m = new Map(); const kv = { get: async k => m.get(k) ?? null, put: async (k, v) => m.set(k, v) };
  for (let i = 0; i < 2; i++) assert.equal((await revisarLimite(kv, '1.1.1.1', { max: 2, prefijo: 'hola:' })).permitido, true);
  assert.equal((await revisarLimite(kv, '1.1.1.1', { max: 2, prefijo: 'hola:' })).permitido, false);
  assert.ok([...m.keys()].every(k => k.startsWith('hola:')));
});

test('peso de imagenes: se mide por content-length y baja la nota si son pesadas', async () => {
  const pesadas = SANO.replace('<img src="a.jpg" alt="pan">', '<img src="a.jpg" alt="a"><img src="b.jpg" alt="b">');
  const rutas = { ...fresco(), 'https://ok.com/': () => new Response(pesadas, { status: 200, headers: H }), '/a.jpg': () => new Response(null, { status: 200, headers: { 'content-length': String(2 * 1024 * 1024) } }), '/b.jpg': () => new Response(null, { status: 200, headers: { 'content-length': String(1024 * 1024) } }) };
  const r = await auditarUrl('ok.com', mk(rutas), DNS);
  assert.equal(r.metricas.imagenes_medidas, 2);
  assert.equal(r.metricas.imagenes_peso_kb, 3072);
  assert.equal(r.metricas.imagen_mayor_kb, 2048);
  assert.ok(r.hallazgos.some(h => /imágenes revisadas pesan 3072 KB/.test(h.que_pasa)));
});

test('JSON-LD anidado: un WebPage que cita a su empresa cuenta como dato de negocio', async () => {
  const html = SANO.replace(/<script type="application\/ld\+json">.*?<\/script>/, '<script type="application/ld+json">{"@context":"https://schema.org","@type":"WebPage","name":"x","publisher":{"@type":"LocalBusiness","name":"Pepe"}}</script>');
  const r = await auditarUrl('ok.com', mk({ ...fresco(), 'https://ok.com/': () => new Response(html, { status: 200, headers: H }) }), DNS);
  assert.ok(r.metricas.tipos_json_ld.includes('LocalBusiness'));
  assert.ok(!r.hallazgos.some(h => /ninguno describe a tu negocio/.test(h.que_pasa)));
});
