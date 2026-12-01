import { manejarMcp } from "./mcp.js";
const kv = new Map(); const env = { HOLA: { get: async k => kv.get(k) ?? null, put: async (k, v) => kv.set(k, v) } };
const url = new URL("https://chaskadev.com/mcp"); const ip = () => "1.2.3.4";
const M = "io.modelcontextprotocol/";
async function call(body, headers = {}, method = "POST") {
  const r = await manejarMcp(new Request(url, { method, headers: { "Content-Type": "application/json", ...headers }, body: method === "POST" ? JSON.stringify(body) : undefined }), env, url, ip);
  const t = await r.text(); return [r.status, t ? JSON.parse(t) : null];
}
const meta = { [M + "protocolVersion"]: "2026-07-28", [M + "clientCapabilities"]: {} };
const H = (m, n) => ({ "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": m, ...(n ? { "Mcp-Name": n } : {}) });
let r;
r = await call({ jsonrpc: "2.0", id: 1, method: "server/discover", params: { _meta: meta } }, H("server/discover")); console.log("discover", r[0], r[1].result.supportedVersions, r[1].result.resultType, r[1].result._meta[M+"serverInfo"].name);
r = await call({ jsonrpc: "2.0", id: 2, method: "tools/list", params: { _meta: meta } }, H("tools/list")); console.log("tools/list", r[0], r[1].result.tools.map(t => t.name), r[1].result.ttlMs);
r = await call({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { _meta: meta, name: "describe_chaska", arguments: {} } }, H("tools/call", "describe_chaska")); console.log("describe", r[0], r[1].result.structuredContent.servicios.length);
r = await call({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { _meta: meta, name: "audit_website", arguments: { url: "http://127.0.0.1/" } } }, H("tools/call", "audit_website")); console.log("ssrf", r[0], r[1].result.isError, r[1].result.content[0].text);
r = await call({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { _meta: meta, name: "audit_website", arguments: { url: "https://chaskadev.com/" } } }, H("tools/call", "audit_website")); console.log("audit", r[0], r[1].result.isError, r[1].result.structuredContent?.puntajes?.general);
r = await call({ jsonrpc: "2.0", id: 6, method: "tools/list", params: { _meta: meta } }, { "MCP-Protocol-Version": "2026-07-28" }); console.log("sin Mcp-Method", r[0], r[1].error.code);
r = await call({ jsonrpc: "2.0", id: 7, method: "tools/list", params: { _meta: { ...meta, [M+"protocolVersion"]: "1900-01-01" } } }, { "MCP-Protocol-Version": "1900-01-01" }); console.log("version mala", r[0], r[1].error.code, r[1].error.data.supported.length);
r = await call({ jsonrpc: "2.0", id: 8, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "x", version: "1" } } }, { "MCP-Protocol-Version": "2025-06-18" }); console.log("initialize legado", r[0], r[1].result.protocolVersion);
r = await call({ jsonrpc: "2.0", method: "notifications/initialized" }); console.log("notificacion", r[0]);
r = await call(null, {}, "GET"); console.log("GET", r[0]);
r = await call({ jsonrpc: "2.0", id: 9, method: "nada", params: { _meta: meta } }, H("nada")); console.log("metodo raro", r[0], r[1].error.code);
r = await call({ jsonrpc: "2.0", id: 10, method: "tools/call", params: { _meta: meta, name: "nope" } }, H("tools/call", "nope")); console.log("tool raro", r[0], r[1].error.code);
