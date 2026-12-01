// Límite de uso diario: 5 auditorías por IP y día. `kv` = namespace de Workers KV inyectado.
// Nota honesta: Workers KV es de consistencia eventual y get+put no es atómico. Peticiones
// simultáneas pueden leer el mismo contador y superar el máximo por unas pocas unidades.
// Es un freno de abuso razonable, no una cuota exacta.
export async function hashClave(ip, fecha, prefijo = 'aud:') {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${ip}|${fecha}`));
  return prefijo + [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}
export async function revisarLimite(kv, ip, { max = 5, prefijo = 'aud:', ahora = new Date() } = {}) {
  const fecha = ahora.toISOString().slice(0, 10);
  const clave = await hashClave(ip || 'desconocida', fecha, prefijo);
  const usadas = parseInt((await kv.get(clave)) || '0', 10) || 0;
  if (usadas >= max) return { permitido: false, usadas, restantes: 0 };
  await kv.put(clave, String(usadas + 1), { expirationTtl: 90000 }); // expira en ~25 h
  return { permitido: true, usadas: usadas + 1, restantes: max - usadas - 1 };
}
