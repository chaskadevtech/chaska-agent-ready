# chaska-agent-ready

**ES** · Herramientas abiertas para que una web sea entendida por personas **y por agentes de IA**: auditor, paquete de mejoras listo para aplicar, gemelo en Markdown y servidor MCP. Sin dependencias (Node 20+). Hecho por [Chaska Developer Technologies](https://chaskadev.com) (Cusco, Perú). Pruébalo en línea: <https://chaskadev.com/auditor/>.

**EN** · Open tools to make a website readable by people **and AI agents**: auditor, ready-to-apply improvement pack, Markdown twin and an MCP server. Zero dependencies (Node 20+).

## Qué trae
| Pieza | Archivo | Para qué sirve |
|---|---|---|
| Auditor | `src/auditor.js` | Revisa una web pública: velocidad, SEO técnico, visibilidad para IA, datos de empresa y seguridad. Protección SSRF incluida. |
| Servidor MCP | `src/mcp.js` | Expone el auditor como herramienta MCP de solo lectura (especificación 2026-07-28, sin estado, y clientes 2025-*). |
| Motor | `tools/motor.mjs` | De la web de un negocio a un **paquete de mejoras**: informe, JSON-LD borrador, `robots.txt` y `llms.txt` sugeridos, textos para Google y `APLICAR.md`. Usa solo datos reales; lo que falta queda como `[CONFIRMAR]`. |
| Informe | `tools/informe_visita.mjs` | Informe de una hoja (HTML/PDF) para entregar al dueño del negocio. |
| Lighthouse | `tools/lh.mjs` | Medición de laboratorio real (Lighthouse en Chrome sin ventana). |
| Comprobación para CI | `tools/check.mjs`, `action.yml` | Falla si la nota baja de un mínimo; sirve como GitHub Action. |
| Vigilante | `tools/vigilante.mjs` | Revisa cada mes una lista de sitios, guarda el historial y avisa si la nota baja. |
| Gemelo Markdown | `tools/md_twin.py` | Genera `index.md` junto a cada `index.html` (mismo contenido, sin trampa) para servirlo con `Accept: text/markdown`. |

## Uso rápido
```bash
npm test                                              # pruebas del auditor y del MCP
node tools/motor.mjs "Mi negocio" https://sitio.com --lh --pdf
node tools/informe_visita.mjs "Mi negocio" https://sitio.com --pdf
node tools/vigilante.mjs                              # lee docs/mantenimiento/vigilados.json
```
Variables: `CHASKA_WHATSAPP` (número del botón del informe), `LH_DIR` (carpeta donde instalaste `lighthouse` y `chrome-launcher`).

## Úsalo en tu CI (GitHub Action)
```yaml
- uses: chaskadevtech/chaska-agent-ready@v0.1.0
  with:
    url: https://tu-sitio.com
    min-score: 80
```
O en la terminal: `node tools/check.mjs https://tu-sitio.com --min 80` (código de salida 1 si baja de la nota).

## Ideas y créditos
- Convenciones del gemelo Markdown (cabeceras `Vary`, `Link rel=alternate`, `X-Robots-Tag: noindex`, `X-Markdown-Tokens`): especificación abierta [Dualmark / AEO](https://github.com/dodopayments/dualmark) (Apache-2.0). Nuestra implementación pasa su verificación 125/125.
- Protocolo: [Model Context Protocol](https://modelcontextprotocol.io).
- Lighthouse: Google, Apache-2.0.

## Límites honestos
- Es un diagnóstico de lo que se ve desde fuera; no revisa sistemas internos ni reemplaza una auditoría completa.
- No hay evidencia pública de que estos formatos aumenten por sí solos las citas de las IAs; medimos y publicamos lo que encontremos.
- No audites sitios ajenos sin permiso ni a un ritmo que moleste.

## Licencia
MIT. © 2026 Chaska Developer Technologies.
