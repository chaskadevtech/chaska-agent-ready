// Servidor MCP remoto de solo lectura de Chaska: POST /mcp (JSON-RPC sobre HTTP, sin sesiones).
// Sigue la especificacion MCP 2026-07-28 (sin estado: server/discover, version en _meta y cabeceras Mcp-*)
// y acepta clientes anteriores (initialize) 2025-11-25, 2025-06-18 y 2025-03-26.
// Herramientas: audit_website (auditoria publica de una web, 5 por IP y dia) y describe_chaska (servicios y enlaces).
// No escribe datos, no guarda direcciones, no ejecuta nada fuera del auditor ya publicado.
import { auditarUrl, validarUrl } from "./auditor.js";
import { revisarLimite } from "./limite.js";

const NUEVA = "2026-07-28";
const VERSIONES = [NUEVA, "2025-11-25", "2025-06-18", "2025-03-26"];
const K = "io.modelcontextprotocol/";
const INFO = { name: "chaska-auditor", title: "Chaska Developer Technologies - auditor web", version: "1.0.0" };
const INSTRUCCIONES = "Auditor web gratuito de Chaska Developer Technologies (Cusco, Peru). audit_website revisa velocidad, SEO tecnico, visibilidad para IA, datos de empresa y seguridad de una pagina publica. describe_chaska resume servicios y enlaces. Solo lectura; 5 auditorias por IP y dia. Contenido en Markdown en https://chaskadev.com/ con Accept: text/markdown.";

const SERVICIOS = [
  ["Auditorias de sistemas y flujos de trabajo", "https://chaskadev.com/servicios/auditorias/"],
  ["Ciberseguridad", "https://chaskadev.com/servicios/ciberseguridad/"],
  ["Agentes de IA", "https://chaskadev.com/servicios/agentes-ia/"],
  ["ML y prediccion", "https://chaskadev.com/servicios/ml-prediccion/"],
  ["Datos y paneles", "https://chaskadev.com/servicios/datos-automatizacion/"],
  ["Automatizacion", "https://chaskadev.com/servicios/automatizacion/"],
  ["Software a medida", "https://chaskadev.com/servicios/software-a-medida/"],
  ["Web, SEO y GEO", "https://chaskadev.com/servicios/webs-seo/"],
];

const HERRAMIENTAS = [
  {
    name: "audit_website",
    title: "Auditar una web publica",
    description: "Revisa una pagina web publica y devuelve puntajes 0-100 (general, velocidad, SEO tecnico, visible para IA, datos de empresa, seguridad) y hallazgos priorizados con como arreglarlos. Solo direcciones http(s) publicas; maximo 5 por IP y dia.",
    inputSchema: { type: "object", properties: { url: { type: "string", description: "Direccion de la web, por ejemplo https://ejemplo.com" } }, required: ["url"], additionalProperties: false },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true, destructiveHint: false },
  },
  {
    name: "describe_chaska",
    title: "Servicios y enlaces de Chaska",
    description: "Describe a Chaska Developer Technologies: servicios, idiomas, enlaces oficiales y como pedir una muestra.",
    inputSchema: { type: "object", additionalProperties: false },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false, destructiveHint: false },
  },
];

const cab = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Type": "application/json" };
const resp = (obj, status = 200, extra = {}) => new Response(JSON.stringify(obj), { status, headers: { ...cab, ...extra } });
const err = (id, code, message, status = 400, data) => resp({ jsonrpc: "2.0", id: id ?? null, error: { code, message, ...(data ? { data } : {}) } }, status);

export async function manejarMcp(req, env, url, ipDe) {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: { Allow: "POST" } });
  if (req.method !== "POST") return resp({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Usa POST" } }, 405, { Allow: "POST" });
  const o = req.headers.get("Origin");
  if (o && o !== url.origin) return resp({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Origen no permitido" } }, 403);
  const texto = await req.text();
  if (new TextEncoder().encode(texto).length > 4096) return err(null, -32600, "Solicitud demasiado grande", 413);
  let m; try { m = JSON.parse(texto); } catch { return err(null, -32700, "JSON invalido"); }
  if (!m || typeof m !== "object" || Array.isArray(m) || m.jsonrpc !== "2.0" || typeof m.method !== "string") return err(m?.id, -32600, "Solicitud JSON-RPC invalida");
  const id = m.id;
  if (id === undefined) return new Response(null, { status: 202, headers: { "X-Content-Type-Options": "nosniff" } }); // notificacion

  const params = m.params && typeof m.params === "object" ? m.params : {};
  const meta = params._meta && typeof params._meta === "object" ? params._meta : {};
  const hVer = req.headers.get("MCP-Protocol-Version");
  const mVer = meta[K + "protocolVersion"];
  const ver = mVer || hVer || "2025-03-26";
  if (!VERSIONES.includes(ver)) return err(id, -32022, "Unsupported protocol version", 400, { supported: VERSIONES, requested: String(ver).slice(0, 20) });
  const nuevo = ver === NUEVA;
  if (nuevo) {
    if (hVer !== ver) return err(id, -32020, `Header mismatch: MCP-Protocol-Version '${hVer}' no coincide con '${ver}'`);
    if (meta[K + "clientCapabilities"] === undefined) return err(id, -32602, "Falta _meta clientCapabilities");
    if (req.headers.get("Mcp-Method") !== m.method) return err(id, -32020, "Header mismatch: Mcp-Method");
    if (m.method === "tools/call" && req.headers.get("Mcp-Name") !== params.name) return err(id, -32020, "Header mismatch: Mcp-Name");
  }
  const completo = (r) => (nuevo ? { resultType: "complete", ...r } : r);
  const cache = (r) => (nuevo ? { ...r, ttlMs: 3600000, cacheScope: "public" } : r);
  const ok = (r) => resp({ jsonrpc: "2.0", id, result: r });

  switch (m.method) {
    case "server/discover":
      return ok(cache(completo({ supportedVersions: VERSIONES, capabilities: { tools: {} }, instructions: INSTRUCCIONES, _meta: { [K + "serverInfo"]: INFO } })));
    case "initialize": // clientes anteriores a 2026-07-28
      return ok({ protocolVersion: VERSIONES.includes(params.protocolVersion) ? params.protocolVersion : "2025-06-18", capabilities: { tools: {} }, serverInfo: INFO, instructions: INSTRUCCIONES });
    case "ping":
      return ok({});
    case "tools/list":
      return ok(cache(completo({ tools: HERRAMIENTAS })));
    case "tools/call": {
      const args = params.arguments && typeof params.arguments === "object" ? params.arguments : {};
      if (params.name === "describe_chaska") {
        const sc = { nombre: "Chaska Developer Technologies", sitio: "https://chaskadev.com/", idiomas: ["es", "en", "pt"], servicios: SERVICIOS.map(([n, u]) => ({ nombre: n, url: u })), auditor_gratis: "https://chaskadev.com/auditor/", contenido_markdown: "Pide cualquier pagina con Accept: text/markdown", contacto: "Pide una muestra sin compromiso por WhatsApp desde https://chaskadev.com/contacto/", politica_de_precios: "Sin precios publicos; se cotiza por WhatsApp" };
        return ok(completo({ content: [{ type: "text", text: JSON.stringify(sc) }], structuredContent: sc, isError: false }));
      }
      if (params.name === "audit_website") {
        const fallo = (t) => ok(completo({ content: [{ type: "text", text: t }], isError: true }));
        if (typeof args.url !== "string") return fallo("Falta el argumento url.");
        const v = validarUrl(args.url);
        if (!v.ok) return fallo(v.motivo);
        const lim = await revisarLimite(env.HOLA, ipDe(req), { max: 5, prefijo: "mcp:" });
        if (!lim.permitido) return fallo("Se alcanzo el maximo de 5 auditorias gratis por dia. Vuelve manana o usa https://chaskadev.com/auditor/.");
        const r = await auditarUrl(args.url);
        if (!r.ok) return fallo(r.error || "No se pudo revisar esa direccion.");
        const sc = { url_final: r.url_final, puntajes: r.puntajes, metricas: r.metricas, hallazgos: r.hallazgos, restantes_hoy: lim.restantes, informe: "https://chaskadev.com/auditor/" };
        return ok(completo({ content: [{ type: "text", text: JSON.stringify(sc) }], structuredContent: sc, isError: false }));
      }
      return err(id, -32602, `Unknown tool: ${String(params.name).slice(0, 60)}`);
    }
    default:
      return err(id, -32601, "Method not found", 404);
  }
}
