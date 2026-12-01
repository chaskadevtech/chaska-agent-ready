"""Contenido gemelo en Markdown: genera index.md junto a cada index.html (mismo contenido, sin cloaking).
El Worker lo sirve cuando el cliente pide Accept: text/markdown (agentes de programacion, Cloudflare, etc.).
Solo biblioteca estandar. Se llama desde construir_v2.post_proceso()."""
import re
from html.parser import HTMLParser
from pathlib import Path

SALTAR = {"script", "style", "svg", "nav", "footer", "aside", "button", "input", "select", "textarea", "noscript", "template"}
VACIOS = {"input", "br", "img", "hr", "meta", "link", "source", "wbr"}
BLOQUES = {"p", "div", "section", "header", "article", "ul", "ol", "table", "tr", "form", "figure", "details", "summary", "blockquote"}


class _MD(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.out = []
        self.skip = 0
        self.skip_tag = None
        self.en_main = False
        self.href = []
        self.listas = []
        self.pre = False

    def _nl(self, n=2):
        s = "".join(self.out)
        if s and not s.endswith("\n" * n):
            self.out.append("\n" * (n - (len(s) - len(s.rstrip("\n")))))

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "main":
            self.en_main = True
        if self.skip:
            if tag == self.skip_tag:
                self.skip += 1
            return
        if tag in VACIOS:
            if tag == "br" and self.en_main:
                self.out.append("\n")
            return
        if tag in SALTAR or "hidden" in a or a.get("aria-hidden") == "true":
            self.skip_tag = tag
            self.skip = 1
            return
        if self.skip or not self.en_main:
            return
        if re.fullmatch(r"h[1-6]", tag):
            self._nl(); self.out.append("#" * int(tag[1]) + " ")
        elif tag in ("strong", "b"):
            self.out.append("**")
        elif tag in ("em", "i"):
            self.out.append("_")
        elif tag == "code":
            self.out.append("`")
        elif tag == "a":
            self.href.append(a.get("href", ""))
            self.out.append("[")
        elif tag in ("ul", "ol"):
            self._nl(1); self.listas.append(tag)
        elif tag == "li":
            self._nl(1); self.out.append("  " * (len(self.listas) - 1) + ("1. " if self.listas and self.listas[-1] == "ol" else "- "))
        elif tag == "br":
            self.out.append("\n")
        elif tag in ("th", "td"):
            self.out.append(" | " if self.out and not "".join(self.out[-1:]).endswith("\n") else "")
        elif tag in BLOQUES:
            self._nl()

    def handle_endtag(self, tag):
        if tag == "main":
            self.en_main = False
        if self.skip:
            if tag == self.skip_tag:
                self.skip -= 1
            return
        if tag in VACIOS:
            return
        if self.skip or not self.en_main:
            return
        if re.fullmatch(r"h[1-6]", tag):
            self._nl()
        elif tag in ("strong", "b"):
            self.out.append("**")
        elif tag in ("em", "i"):
            self.out.append("_")
        elif tag == "code":
            self.out.append("`")
        elif tag == "a":
            h = self.href.pop() if self.href else ""
            self.out.append(f"]({h})" if h and not h.startswith(("javascript:", "#")) else "]")
        elif tag in ("ul", "ol"):
            if self.listas:
                self.listas.pop()
            self._nl()
        elif tag in BLOQUES or tag == "li":
            self._nl(1 if tag in ("li", "tr") else 2)

    def handle_data(self, data):
        if self.skip or not self.en_main:
            return
        self.out.append(re.sub(r"\s+", " ", data))


def a_markdown(html, url, lang):
    m = re.search(r"<title>(.*?)</title>", html, re.S)
    titulo = re.sub(r"\s+", " ", m.group(1)).strip() if m else ""
    d = re.search(r'<meta name="description" content="(.*?)"', html, re.S)
    desc = d.group(1).strip() if d else ""
    p = _MD()
    p.feed(html)
    cuerpo = "".join(p.out)
    cuerpo = re.sub(r"[ \t]+\n", "\n", cuerpo)
    cuerpo = re.sub(r" {2,}", " ", cuerpo)
    cuerpo = re.sub(r"\n{3,}", "\n\n", cuerpo).strip()
    cuerpo = re.sub(r"\[\s*\]\([^)]*\)", "", cuerpo)  # enlaces vacios (iconos)
    # enlaces-tarjeta: el texto del enlace va en una sola linea
    cuerpo = re.sub(r"\[([^\[\]]*?)\]\(([^)\s]*)\)", lambda m: "[" + re.sub(r"\s*\n+\s*", " ", m.group(1)).strip() + "](" + m.group(2) + ")", cuerpo)
    cuerpo = re.sub(r"\[(\d{2})\*\*", r"[\1 **", cuerpo)
    cuerpo = cuerpo.replace("_→_", "").replace(" →", "")
    cuerpo = re.sub(r"(?m)^_{2,}.*$", "", cuerpo)
    cuerpo = re.sub(r"\)\[", ")\n[", cuerpo)
    cuerpo = re.sub(r"\n{3,}", "\n\n", cuerpo).strip()
    cab = f"---\ntitle: {titulo}\nurl: {url}\nlang: {lang}\ndescription: {desc}\n---\n\n"
    return html_unescape(cab + cuerpo + "\n")


def html_unescape(s):
    import html
    return html.unescape(s)


def generar(out: Path, base: str):
    """Escribe index.md junto a cada index.html indexable y agrega <link rel=alternate type=text/markdown>."""
    n = 0
    rutas = []
    for f in sorted(out.rglob("index.html")):
        rel = f.parent.relative_to(out).as_posix()
        ruta = "/" if rel == "." else f"/{rel}/"
        if ruta.startswith("/portafolio/") and ruta != "/portafolio/":
            continue
        t = f.read_text(encoding="utf8")
        if 'name="robots" content="noindex' in t:
            continue
        lang = (re.search(r'<html lang="([^"]+)"', t) or [None, "es"])[1]
        md = a_markdown(t, base + ruta, lang)
        if len(md) < 400:
            continue
        (f.parent / "index.md").write_text(md, encoding="utf8", newline="\n")
        enlace = f'<link rel="alternate" type="text/markdown" href="{ruta}index.md">'
        if enlace not in t:
            f.write_text(t.replace("</head>", enlace + "</head>", 1), encoding="utf8")
        rutas.append(ruta)
        n += 1
    return n, rutas
