#!/usr/bin/env python3
"""Builds the Celulap website in every language, with SEO extras.

Run:  python3 build.py
Makes: index.html (English), /es/index.html, /fr/index.html, ...
       sitemap.xml, robots.txt  (privacy.html, logo.svg, images are kept as-is)

To add a language: copy src/i18n/en.json to src/i18n/<code>.json, translate it,
add the code to LANGS below, run the script, upload the website folder.
"""
import html, json, os, re

SITE = "https://celulap.com"
HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, "src")

# code: (native name, og:locale, text direction)
LANGS = {
    "en": ("English", "en_US", "ltr"),
    "es": ("Español", "es_ES", "ltr"),
    "pt": ("Português", "pt_BR", "ltr"),
    "fr": ("Français", "fr_FR", "ltr"),
    "de": ("Deutsch", "de_DE", "ltr"),
    "ar": ("العربية", "ar_AR", "rtl"),
    "hi": ("हिन्दी", "hi_IN", "ltr"),
    "zh-CN": ("简体中文", "zh_CN", "ltr"),
    "ja": ("日本語", "ja_JP", "ltr"),
    "ru": ("Русский", "ru_RU", "ltr"),
    "id": ("Bahasa Indonesia", "id_ID", "ltr"),
}
APP_LANGS = ["en", "es", "pt", "fr", "de", "it", "nl", "pl", "ru", "uk", "tr", "ar", "fa", "ur", "hi",
             "bn", "id", "vi", "th", "zh-CN", "zh-TW", "ja", "ko", "tl", "sw"]


def url_for(code):
    return SITE + "/" if code == "en" else f"{SITE}/{code}/"


def esc(s):
    return html.escape(str(s), quote=True)


def build():
    template = open(os.path.join(SRC, "page.html"), encoding="utf-8").read()
    style = open(os.path.join(SRC, "style.css.part"), encoding="utf-8").read()
    script = open(os.path.join(SRC, "script.js.part"), encoding="utf-8").read()
    en = json.load(open(os.path.join(SRC, "i18n", "en.json"), encoding="utf-8"))

    hreflang = "\n".join(f'<link rel="alternate" hreflang="{c}" href="{url_for(c)}">' for c in LANGS)
    hreflang += f'\n<link rel="alternate" hreflang="x-default" href="{url_for("en")}">'

    for code, (name, locale, direction) in LANGS.items():
        path = os.path.join(SRC, "i18n", f"{code}.json")
        if not os.path.exists(path):
            print(f"  skip {code}: no translation file")
            continue
        t = json.load(open(path, encoding="utf-8"))
        # Fall back to English for anything missing.
        for k, v in en.items():
            t.setdefault(k, v)
        t["js"] = {**en["js"], **t.get("js", {})}

        faq_html = "\n      ".join(
            f"<details><summary>{esc(q)}</summary><p>{esc(a)}</p></details>" for q, a in t["faq"])
        options = "".join(
            f'<option value="{c}"{" selected" if c == code else ""}>{esc(n)}</option>' for c, (n, _, _) in LANGS.items())

        jsonld = {
            "@context": "https://schema.org",
            "@graph": [
                {"@type": "Organization", "@id": SITE + "/#org", "name": "Celulap", "url": SITE + "/",
                 "logo": SITE + "/apple-touch-icon.png", "email": "privacy@celulap.com"},
                {"@type": "WebSite", "@id": SITE + "/#website", "name": "Celulap", "url": SITE + "/",
                 "inLanguage": list(LANGS.keys()), "publisher": {"@id": SITE + "/#org"}},
                {"@type": "SoftwareApplication", "name": "Celulap", "url": url_for(code),
                 "applicationCategory": "UtilitiesApplication",
                 "operatingSystem": "Windows, macOS, ChromeOS, Linux, Web browser",
                 "description": t["appDesc"], "inLanguage": APP_LANGS,
                 "offers": {"@type": "Offer", "price": "0", "priceCurrency": "USD"},
                 "image": SITE + "/og-image.png", "publisher": {"@id": SITE + "/#org"}},
                {"@type": "FAQPage", "inLanguage": code, "mainEntity": [
                    {"@type": "Question", "name": q, "acceptedAnswer": {"@type": "Answer", "text": a}}
                    for q, a in t["faq"]]},
            ],
        }

        values = {k: esc(v) for k, v in t.items() if isinstance(v, str)}
        values.update({
            "lang": code, "dir": direction, "url": url_for(code), "ogLocale": locale,
            "home": "/" if code == "en" else f"/{code}/",
            "hreflang": hreflang, "langOptions": options, "faqHtml": faq_html,
            # "</" is escaped so the JSON can never close the script tag early.
            "jsonld": json.dumps(jsonld, ensure_ascii=False).replace("</", "<\\/"),
            "jsT": json.dumps(t["js"], ensure_ascii=False).replace("</", "<\\/"),
            "style": style, "script": script,
        })
        page = re.sub(r"\{\{(\w+)\}\}", lambda m: values.get(m.group(1), m.group(0)), template)
        left = re.findall(r"\{\{\w+\}\}", page)
        if left:
            raise SystemExit(f"{code}: unfilled placeholders {set(left)}")

        out_dir = HERE if code == "en" else os.path.join(HERE, code)
        os.makedirs(out_dir, exist_ok=True)
        open(os.path.join(out_dir, "index.html"), "w", encoding="utf-8").write(page)
        print(f"  built {code:6} → {'/' if code == 'en' else '/' + code + '/'}  ({len(page.encode()) // 1024} KB)")

    # sitemap.xml with language alternates (Google uses these to show the right language)
    built = [c for c in LANGS if os.path.exists(os.path.join(SRC, "i18n", f"{c}.json"))]
    alts = "".join(f'<xhtml:link rel="alternate" hreflang="{c}" href="{url_for(c)}"/>' for c in built)
    urls = "".join(
        f"<url><loc>{url_for(c)}</loc>{alts}<changefreq>weekly</changefreq><priority>{'1.0' if c == 'en' else '0.9'}</priority></url>"
        for c in built)
    urls += f"<url><loc>{SITE}/privacy.html</loc><changefreq>monthly</changefreq><priority>0.3</priority></url>"
    open(os.path.join(HERE, "sitemap.xml"), "w", encoding="utf-8").write(
        '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" '
        'xmlns:xhtml="http://www.w3.org/1999/xhtml">' + urls + "</urlset>\n")
    open(os.path.join(HERE, "robots.txt"), "w").write(
        f"User-agent: *\nAllow: /\n\nSitemap: {SITE}/sitemap.xml\n")
    print("  built sitemap.xml and robots.txt")


if __name__ == "__main__":
    build()
