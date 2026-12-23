#!/usr/bin/env python3
"""Build the AACM site.

Each page's main content lives in src/pages/<name>.html. The first line is a
meta comment:   <!--meta {"title": "...", "description": "...", "nav": "about"} -->
This script wraps every page in the shared head, header and footer and writes
<name>.html at the repo root, ready to upload to any static host.

Placeholders you can use inside a page:
  <!--court:KEY-->   a portrait grid from src/data/leadership.json[KEY]

Run:  python3 build.py
"""
import html
import json
import re
from pathlib import Path

ROOT = Path(__file__).parent


def _photo_name(p):
    """The file name only, so a path typed or stored by the admin page still lands in assets/img/people."""
    return Path(str(p.get("photo", ""))).name


def _photo(p):
    return html.escape(_photo_name(p), quote=True)


PROFILE_FIELDS = [("clan", "Clan (Abusua)"), ("hometown", "Hometown"), ("since", "Enstooled / in office since")]


def profile_html(p):
    """A 'Profile' disclosure for a person whose bio or details the admin has filled in; nothing if all are blank."""
    rows = "".join(
        f"<dt>{label}</dt><dd>{html.escape(str(p.get(k, '')).strip())}</dd>"
        for k, label in PROFILE_FIELDS if str(p.get(k, "")).strip()
    )
    bio = [b.strip() for b in str(p.get("bio", "")).strip().split("\n") if b.strip()]
    if not rows and not bio:
        return ""
    paras = "".join(f"<p>{html.escape(b)}</p>" for b in bio)
    dl = f"<dl>{rows}</dl>" if rows else ""
    return f'\n          <details class="profile"><summary>Profile</summary><div class="profile-body">{dl}{paras}</div></details>'


def _pos(p):
    """object-position style for a portrait the admin has repositioned (x, y in 0-100), else nothing."""
    try:
        x, y = float(p["x"]), float(p["y"])
    except (KeyError, TypeError, ValueError):
        return ""
    return f' style="object-position: {x:g}% {y:g}%"' if 0 <= x <= 100 and 0 <= y <= 100 else ""

PAGES = ROOT / "src" / "pages"
VERSION = "64"  # bump when CSS/JS change so browsers fetch the new files

PHONE_DISPLAY = "(224) 334-6661"
PHONE_TEL = "+12243346661"
EMAIL = "info@chicagoasanteman.org"
ADDRESS = "11070 S Western Ave, Chicago, IL 60643"
MAP_URL = "https://maps.app.goo.gl/mmgueGGtTuZAeEiD7"
SITE_URL = "https://chicagoasanteman.org"  # the official address; search engines and share previews use it
SHARE_IMAGE = "assets/img/share.jpg"     # 1200x630 picture shown when a page is shared
NOINDEX = {"offline.html"}                # pages kept out of search and the sitemap

# Fill these in when AACM opens the accounts. Until then the Donate page says online
# giving is opening soon, and the newsletter forms open the visitor's email app.
DONATE_URL = ""          # e.g. a Zeffy / PayPal / Stripe donation link
MAILCHIMP_ACTION = ""    # the "action" URL from a Mailchimp embedded signup form
FACEBOOK_URL = "https://www.facebook.com/asantemanchicago"
YOUTUBE_URL = "https://www.youtube.com/@AsantemanChicago"

# The admin page (/admin) edits src/data/settings.json. Anything set there replaces the values
# above; a value that is missing or not valid is ignored, so a typo cannot break the build.
try:
    SETTINGS = json.loads((ROOT / "src/data/settings.json").read_text())
except Exception:
    SETTINGS = {}


def _clean(key):
    return str(SETTINGS.get(key) or "").strip()


def _https(key):
    v = _clean(key)
    return html.escape(v, quote=True) if re.match(r"^https://[^\s\"'<>]+$", v) else ""


_email = _clean("email")
if re.match(r"^[^@\s<>\"']+@[^@\s<>\"']+\.[^@\s<>\"']+$", _email):
    EMAIL = _email
_digits = re.sub(r"\D", "", _clean("phone"))
if len(_digits) == 10 or (len(_digits) == 11 and _digits.startswith("1")):
    PHONE_DISPLAY = html.escape(_clean("phone"))
    PHONE_TEL = "+1" + _digits[-10:]
if _clean("address"):
    ADDRESS = html.escape(_clean("address"))
DONATE_URL = _https("donate_url")
MAILCHIMP_ACTION = _https("mailchimp_action")
# Cloudflare Web Analytics: cookie-free visit counts. Paste the site token in the admin's Site settings.
_tok = _clean("analytics_token")
ANALYTICS = (
    '<script defer src="https://static.cloudflareinsights.com/beacon.min.js" '
    f'data-cf-beacon=\'{{"token": "{_tok}"}}\'></script>\n'
    if re.match(r"^[a-f0-9]{32}$", _tok) else ""
)
FACEBOOK_URL = _https("facebook_url") or FACEBOOK_URL
YOUTUBE_URL = _https("youtube_url") or YOUTUBE_URL

LOGO = '<img src="assets/img/logo.png" alt="" width="36" height="44">'

# (key, label, href) or (group-key, label, [(key, label, href), ...])
NAV = [
    ("about", "About us", [
        ("history", "History", "history.html"),
        ("asantes", "About the Asante Kingdom", "the-asantes.html"),
        ("executive", "Chiefs and queens", "executive-team.html"),
        ("register", "Register of Stools", "register-of-stools.html"),
        ("elders", "Council of Elders", "council-of-elders.html"),
        ("manhyia", "Manhyia Palace", "manhyia-palace.html"),
        ("admin", "Administrative team", "executive-team.html#administrative"),
    ]),
    ("projects", "Our work", "projects.html"),
    ("involved-group", "Get involved", [
        ("involved", "Ways to get involved", "get-involved.html"),
        ("membership", "Membership & FAQ", "membership.html"),
        ("volunteer", "Volunteer", "volunteer.html"),
        ("sponsorship", "Development partnerships", "sponsorship.html"),
    ]),
    ("pubs", "Publications & Events", [
        ("media", "Media", "media.html"),
        ("events", "Events", "events.html"),
    ]),
    ("business", "Business", "business.html"),
    ("contact", "Contact us", "contact.html"),
]
# Pages that live inside a menu group without being a menu item themselves
GROUP_EXTRA = {"about": {"royalty", "former", "otumfuo", "about"}, "pubs": {"inauguration"}, "involved-group": {"membership-registration"}}


def nav_html(active):
    out = []
    for key, label, target in NAV:
        if isinstance(target, list):
            in_group = any(k == active for k, _, _ in target) or active in GROUP_EXTRA.get(key, ())
            cur_attr = ' aria-current="page"'
            items = "\n".join(
                f'          <a href="{h}"{cur_attr if k == active else ""}>{l.replace("&", "&amp;")}</a>'
                for k, l, h in target)
            cls = ' class="is-active"' if in_group else ""
            out.append(f'      <div class="nav-group">\n        <button type="button"{cls}>{label.replace("&", "&amp;")}</button>\n'
                       f'        <div class="nav-menu">\n{items}\n        </div>\n      </div>')
        else:
            cur = ' aria-current="page"' if key == active else ""
            out.append(f'      <a href="{target}"{cur}>{label.replace("&", "&amp;")}</a>')
    out.append('      <a class="btn btn--gold" href="membership-registration.html">Join Today</a>')
    return "\n".join(out)


# Licensed Canela: drop the web font files in assets/fonts/ (e.g. Canela-Regular.woff2,
# Canela-RegularItalic.woff2, Canela-Light.woff2) and the site switches to Canela on the
# next build. Until then headings fall back to Fraunces.
CANELA_WEIGHTS = {"thin": 100, "light": 300, "regular": 400, "medium": 500, "bold": 700, "black": 900}


def canela_css():
    rules = []
    for f in sorted((ROOT / "assets/fonts").glob("Canela-*.woff2")):
        style = f.stem.split("-", 1)[1].lower()
        italic = style.endswith("italic")
        weight = CANELA_WEIGHTS.get(style.replace("italic", "") or "regular", 400)
        rules.append('@font-face { font-family: "Canela"; src: url("assets/fonts/%s") format("woff2"); font-weight: %d; font-style: %s; font-display: swap; }'
                     % (f.name, weight, "italic" if italic else "normal"))
    return ("  <style>" + " ".join(rules) + "</style>\n") if rules else ""


def page_url(name):
    return SITE_URL + "/" if name == "index.html" else f"{SITE_URL}/{name}"


def seo_tags(meta, title):
    """Canonical address and share-preview tags, so search engines and social apps use chicagoasanteman.org."""
    name = meta.get("_file", "index.html")
    if name in NOINDEX:
        return '  <meta name="robots" content="noindex">\n'
    url, t, d = page_url(name), html.escape(title), html.escape(meta.get("description", ""))
    img = f"{SITE_URL}/{SHARE_IMAGE}"
    return (f'  <link rel="canonical" href="{url}">\n'
            f'  <meta property="og:type" content="website">\n'
            f'  <meta property="og:site_name" content="Asanteman Association of Chicago &amp; Midwest">\n'
            f'  <meta property="og:title" content="{t}">\n'
            f'  <meta property="og:description" content="{d}">\n'
            f'  <meta property="og:url" content="{url}">\n'
            f'  <meta property="og:image" content="{img}">\n'
            f'  <meta property="og:image:width" content="1200">\n'
            f'  <meta property="og:image:height" content="630">\n'
            f'  <meta property="og:image:alt" content="The chiefs of Asanteman Chicago seated in state in kente cloth">\n'
            f'  <meta name="twitter:card" content="summary_large_image">\n')


def write_seo(built):
    """sitemap.xml and robots.txt for the official address."""
    urls = "".join(f"  <url><loc>{page_url(n)}</loc></url>\n" for n in built if n not in NOINDEX)
    (ROOT / "sitemap.xml").write_text('<?xml version="1.0" encoding="UTF-8"?>\n'
                                      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + urls + "</urlset>\n")
    (ROOT / "robots.txt").write_text(f"User-agent: *\nDisallow: /admin/\n\nSitemap: {SITE_URL}/sitemap.xml\n")


def head(meta):
    body_attr = ' data-noexit' if meta.get("noexit") else ""
    title = meta["title"] if meta.get("bare_title") else f'{meta["title"]} · Asanteman Chicago & Midwest'
    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{html.escape(title)}</title>
  <meta name="description" content="{html.escape(meta.get('description', ''))}">
{seo_tags(meta, title)}  <link rel="icon" href="assets/img/favicon.png" type="image/png">
  <link rel="manifest" href="manifest.webmanifest">
  <meta name="theme-color" content="#15100b">
  <link rel="apple-touch-icon" href="assets/img/icons/apple-touch-icon.png">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-title" content="Asanteman">
  <meta name="apple-mobile-web-app-status-bar-style" content="black">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,300..600;1,9..144,300..600&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
{canela_css()}  <link rel="stylesheet" href="assets/css/site.css?v={VERSION}">
</head>
<body{body_attr}>
<a class="skip" href="#main">Skip to content</a>

<header class="site-header">
  <div class="wrap">
    <a class="brand" href="index.html" aria-label="Asanteman Association of Chicago &amp; Midwest, home">
      {LOGO}
      <span><span class="brand-name">Asanteman</span><span class="brand-sub">Chicago &amp; Midwest</span></span>
    </a>
    <button class="nav-toggle" aria-label="Menu" aria-expanded="false" aria-controls="nav"><span></span></button>
    <nav class="nav" id="nav" aria-label="Main">
{nav_html(meta.get('nav'))}
    </nav>
  </div>
</header>
<a class="donate-tab" href="donate.html">Donate</a>

<main id="main">
"""


SOCIAL_SVG = {
    "facebook": '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/></svg>',
    "youtube": '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/></svg>',
}


def social_html():
    return (f'<div class="social">'
            f'<a href="{FACEBOOK_URL}" rel="noopener" target="_blank" aria-label="AACM on Facebook">{SOCIAL_SVG["facebook"]}</a>'
            f'<a href="{YOUTUBE_URL}" rel="noopener" target="_blank" aria-label="AACM on YouTube">{SOCIAL_SVG["youtube"]}</a>'
            f'</div>')


def newsletter(idp="nl"):
    """Email signup. Posts to Mailchimp once MAILCHIMP_ACTION is set; until then it opens the visitor's email app."""
    if MAILCHIMP_ACTION:
        attrs = f'action="{MAILCHIMP_ACTION}" method="post" target="_blank" novalidate'
        note = "Thank you. Please confirm your subscription in the tab that just opened."
    else:
        attrs = f'data-mailto="{EMAIL}" data-subject="Newsletter subscription"'
        note = "Your email app should open with your request, ready to send."
    return (f'<form class="newsletter" {attrs}>'
            f'<label class="sr-only" for="{idp}-email">Email address</label>'
            f'<input type="email" id="{idp}-email" name="EMAIL" data-label="Email" placeholder="Your email address" required autocomplete="email">'
            f'<button class="btn btn--gold" type="submit">Subscribe</button>'
            f'<p class="form-status" role="status">{note}</p></form>')


def foot(show_news=True):
    news = f"""  <div class="wrap footer-news">
    <div>
      <h4>Newsletter</h4>
      <p class="fn-lede">News, events and stories from the Asanteman Association of Chicago &amp; Midwest.</p>
    </div>
    {newsletter("foot")}
  </div>
""" if show_news else ""
    return f"""</main>

<footer class="site-footer">
  <div class="kente kente--thin" role="presentation"></div>
{news}  <div class="wrap footer-cols">
    <div>
      <a class="brand" href="index.html">
        {LOGO}
        <span><span class="brand-name">Asanteman</span><span class="brand-sub">Chicago &amp; Midwest</span></span>
      </a>
      <p class="motto">One People, One Heritage, One Mission.</p>
      <p>A tax-exempt 501(c)(3) non-profit organization.</p>
      {social_html()}
    </div>
    <div>
      <h4>About us</h4>
      <ul>
        <li><a href="history.html">History</a></li>
        <li><a href="the-asantes.html">About the Asante Kingdom</a></li>
        <li><a href="executive-team.html">Chiefs and queens</a></li>
        <li><a href="register-of-stools.html">Register of Stools</a></li>
        <li><a href="council-of-elders.html">Council of Elders</a></li>
        <li><a href="manhyia-palace.html">Manhyia Palace</a></li>
        <li><a href="executive-team.html#administrative">Administrative team</a></li>
      </ul>
    </div>
    <div>
      <h4>Take part</h4>
      <ul>
        <li><a href="projects.html">Our work</a></li>
        <li><a href="get-involved.html">Get involved</a></li>
        <li><a href="membership.html">Membership &amp; FAQ</a></li>
        <li><a href="events.html">Events</a></li>
        <li><a href="media.html">Media</a></li>
        <li><a href="donate.html">Donate</a></li>
      </ul>
    </div>
    <div>
      <h4>Visit &amp; Contact</h4>
      <ul>
        <li><a href="{MAP_URL}">11070 S Western Ave<br>Chicago, IL 60643</a></li>
        <li><a href="mailto:{EMAIL}">{EMAIL}</a></li>
        <li><a href="tel:{PHONE_TEL}">{PHONE_DISPLAY}</a></li>
      </ul>
    </div>
  </div>
  <div class="legal">
    <div class="wrap">
      <span>© <span data-year>2026</span> Asanteman Association of Chicago &amp; Midwest. All rights reserved.</span>
      <span>Tax-exempt 501(c)(3)</span>
    </div>
  </div>
</footer>

<dialog class="exit-pop" id="exit-pop" aria-labelledby="exit-title">
  <button type="button" class="exit-close" aria-label="Close">×</button>
  <img src="assets/img/crest-mark.png" alt="" width="44" height="52">
  <div class="eyebrow">Before you go</div>
  <h2 id="exit-title">Stay close to the court.</h2>
  <p>Events, news and stories from the Asanteman Association of Chicago &amp; Midwest, sent to your inbox.</p>
  {newsletter("exit")}
  <button type="button" class="exit-skip">No thanks</button>
</dialog>

<script src="assets/js/site.js?v={VERSION}"></script>
{ANALYTICS}</body>
</html>
"""


# ---------- events (src/data/events.json) ----------
EVENTS = json.loads((ROOT / "src/data/events.json").read_text())
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


def event_card(e, past=False):
    d = e.get("date", "")
    m = re.match(r"(\d{4})-(\d{2})-(\d{2})", d)
    day, mon = (str(int(m.group(3))), MONTHS[int(m.group(2)) - 1]) if m else ("", "")
    badge = f'<div class="ev-date"><b>{day}</b><span>{mon}</span></div>' if m else ""
    href = e.get("href")
    cta = f'<a class="link-arrow" href="{html.escape(href)}">{html.escape(e.get("cta", "Details"))}</a>' if href else ""
    when = html.escape(e.get("when", ""))
    place = html.escape(e.get("place", ""))
    meta = " · ".join(x for x in (when, place) if x)
    return (f'<article class="ev{" ev--past" if past else ""}">{badge}<div class="ev-body">'
            f'<h3>{html.escape(e["title"])}</h3>'
            f'{"<p class=ev-meta>" + meta + "</p>" if meta else ""}'
            f'{"<p>" + html.escape(e["blurb"]) + "</p>" if e.get("blurb") else ""}{cta}</div></article>')


def events_block(kind):
    up = EVENTS.get("upcoming", [])
    if up:
        return '<div class="evs">' + "".join(event_card(e) for e in up) + "</div>"
    return ('<div class="ev-empty"><p><b>New dates are on the way.</b> Subscribe to hear first, or write to '
            f'<a href="mailto:{EMAIL}">{EMAIL}</a>.</p>{newsletter("ev-" + kind)}</div>')


def business_card(b):
    """One listing from src/data/businesses.json (edited on the admin's Businesses page)."""
    val = lambda k: str(b.get(k, "")).strip()
    esc = lambda k: html.escape(val(k), quote=True)
    photo = ""
    name = Path(val("image")).name
    if name and (ROOT / "assets/img/businesses" / name).is_file():
        photo = f'<img class="biz-img" src="assets/img/businesses/{html.escape(name, quote=True)}" alt="" loading="lazy">'
    links = []
    digits = re.sub(r"[^\d+]", "", val("phone"))
    if digits:
        links.append(f'<a href="tel:{digits}">{esc("phone")}</a>')
    if re.match(r"^[^@\s<>\"']+@[^@\s<>\"']+\.[^@\s<>\"']+$", val("email")):
        links.append(f'<a href="mailto:{esc("email")}">Email</a>')
    if re.match(r"^https://[^\s\"'<>]+$", val("website")):
        links.append(f'<a href="{esc("website")}" target="_blank" rel="noopener nofollow">Website</a>')
    return ('<article class="biz">' + photo + '<div class="biz-body">'
            + (f'<p class="biz-cat">{esc("category")}</p>' if val("category") else "")
            + f'<h3>{esc("name")}</h3>'
            + (f'<p class="biz-meta">{esc("owner")}</p>' if val("owner") else "")
            + (f'<p>{esc("blurb")}</p>' if val("blurb") else "")
            + (f'<p class="biz-meta">{esc("address")}</p>' if val("address") else "")
            + (f'<p class="biz-links">{"".join(links)}</p>' if links else "")
            + "</div></article>")


def businesses_block():
    try:
        items = json.loads((ROOT / "src/data/businesses.json").read_text()).get("businesses", [])
    except Exception:
        items = []
    cards = [business_card(b) for b in items if str(b.get("name", "")).strip()]
    if cards:
        return '<div class="bizs">' + "".join(cards) + "</div>"
    return ('<div class="ev-empty"><p><b>The directory is just opening.</b> Members, '
            '<a href="#list-yours">send us your business</a> to be listed.</p></div>')


def donate_block():
    if DONATE_URL:
        return f'<p><a class="btn btn--gold" href="{DONATE_URL}" rel="noopener">Give now</a></p>'
    return ('<div class="notice"><b>Online giving opens soon.</b> Until then, to give or to ask how a gift is used, '
            f'write to <a href="mailto:{EMAIL}">{EMAIL}</a> or call <a href="tel:{PHONE_TEL}">{PHONE_DISPLAY}</a>.</div>')


# ---------- the Register of Stools ----------
TITLE_STEMS = json.loads((ROOT / "src/data/titles.json").read_text())["stems"]
REGISTER_GROUPS = [
    ("The Stool", "", "exec-stool"),
    ("Chiefs", "", "exec-chiefs"),
    ("Queen mothers", "Mmaahemaa", "exec-queens"),
    ("Council of Elders", "", "elders"),
    ("Enstooled in Ghana", "", "royalty"),
    ("Those who served before", "", "former"),
]


def title_gloss(title):
    low = title.lower().replace(" ", "")
    return " ".join(g for stem, g in TITLE_STEMS if stem in low)


def register():
    out, total = [], 0
    for label, twi, key in REGISTER_GROUPS:
        rows = []
        for p in LEADERSHIP[key]:
            name, title = html.escape(p["name"]), html.escape(p["title"])
            gloss = title_gloss(p["title"])
            g = f'<span class="reg-gloss">{html.escape(gloss)}</span>' if gloss else ""
            q = html.escape((p["title"] + " " + p["name"] + " " + gloss).lower())
            rows.append(f'<li class="reg-row" data-q="{q}"><img src="assets/img/people/{_photo(p)}" alt="" loading="lazy" width="48" height="48"{_pos(p)}>'
                        f'<span class="reg-stool"><b>{title}</b>{g}</span><span class="reg-lead" aria-hidden="true"></span><span class="reg-name">{name}</span></li>')
            total += 1
        tw = f' <span class="twi">{twi}</span>' if twi else ""
        out.append(f'<section class="reg-group"><h2>{label}{tw}</h2><ol class="reg-list">' + "".join(rows) + "</ol></section>")
    head_ = (f'<div class="reg-tools"><label class="sr-only" for="reg-q">Search the register</label>'
             f'<input type="search" id="reg-q" placeholder="Search a stool or a name" autocomplete="off">'
             f'<p class="reg-count" aria-live="polite" data-total="{total}">{total} entries</p></div>')
    return head_ + '<div class="register" id="register">' + "".join(out) + '</div><p class="reg-none" hidden>No stool or name matches that search.</p>'


def akwasidae():
    return ('<div class="adae" data-adae><div class="adae-next"><span class="eyebrow"><span class="twi">Akwasidae</span> <span class="sep">·</span> Manhyia Palace, Kumasi</span>'
            '<p class="adae-date" data-adae-next>Every sixth Sunday</p><p class="adae-in" data-adae-in></p></div>'
            '<div class="adae-after"><span class="adae-label">Then</span><ol data-adae-list></ol></div>'
            '<p class="adae-note">Akwasidae returns every 42 days, when the Asantehene sits in state. Dates here are counted from the Akwasidae of 26 April 2026; Manhyia Palace confirms each one.</p></div>')


def events_recent():
    return '<div class="evs">' + "".join(event_card(e, True) for e in EVENTS.get("recent", [])) + "</div>"


LEADERSHIP = json.loads((ROOT / "src/data/leadership.json").read_text())


# ---------- gallery photos added from the admin page (src/data/gallery-uploads.json) ----------
UPLOADS = ROOT / "assets" / "img" / "gallery" / "uploads"


def _variant(src, out, width):
    """Make a smaller JPEG of an uploaded photo (needs Pillow; returns None when it cannot)."""
    if out.exists():
        return out
    try:
        from PIL import Image, ImageOps
        out.parent.mkdir(parents=True, exist_ok=True)
        with Image.open(src) as im:
            im = ImageOps.exif_transpose(im).convert("RGB")
            if im.size[0] > width:
                im = im.resize((width, round(im.size[1] * width / im.size[0])), getattr(Image, "Resampling", Image).LANCZOS)
            im.save(out, "JPEG", quality=82, optimize=True, progressive=True)
        return out
    except Exception:
        return None


def hero_slides():
    """The home-page hero photos, from src/data/hero.json (edited in the admin's Hero pictures page)."""
    try:
        slides = json.loads((ROOT / "src/data/hero.json").read_text()).get("slides", [])
    except Exception:
        return ""
    img_ok = re.compile(r"^assets/img/[\w./-]+\.(?:jpg|jpeg|png|webp)$")
    set_ok = re.compile(r"^[\w./-]+ \d+w(?:, [\w./-]+ \d+w)*$")
    out = []
    for sl in slides:
        img = str(sl.get("image", "")).lstrip("/")
        if not img_ok.match(img) or not (ROOT / img).is_file():
            continue
        first = not out
        e = lambda k: html.escape(str(sl.get(k, "")).strip(), quote=True)
        pos = ""
        try:
            x, y = float(sl["x"]), float(sl["y"])
            if 0 <= x <= 100 and 0 <= y <= 100:
                pos = f' style="--pos: {x:g}% {y:g}%"'
        except (KeyError, TypeError, ValueError):
            pass
        srcset = str(sl.get("srcset", "")).strip()
        srcset = f' srcset="{html.escape(srcset)}" sizes="100vw"' if set_ok.match(srcset) else ""
        wh = ""
        if isinstance(sl.get("w"), int) and isinstance(sl.get("h"), int):
            wh = f' width="{sl["w"]}" height="{sl["h"]}"'
        load = ' fetchpriority="high"' if first else ' loading="lazy"'
        tag = f'<img src="{html.escape(img)}"{srcset} alt="{e("alt")}"{wh}{load}{pos}>'
        phone = str(sl.get("phone", "")).lstrip("/")
        if img_ok.match(phone) and (ROOT / phone).is_file():
            tag = f'<picture>\n          <source media="(max-width: 700px)" srcset="{html.escape(phone)}">\n          {tag}\n        </picture>'
        out.append(
            f'      <figure class="hr-slide{" is-on" if first else ""}" data-label="{e("label") or "Heritage"}" data-cap="{e("cap")}">\n        {tag}\n      </figure>'
        )
    return "\n".join(out)


GALLERY_SHAPES = {"square": "1 / 1", "wide": "4 / 3", "tall": "3 / 4"}


def _gallery_crop(ph):
    """Style for a gallery photo the admin has framed: a fixed shape, with x/y choosing what stays in view."""
    ratio = GALLERY_SHAPES.get(str(ph.get("shape", "")))
    if not ratio:
        return ""
    try:
        x, y = float(ph["x"]), float(ph["y"])
        if not (0 <= x <= 100 and 0 <= y <= 100):
            raise ValueError
    except (KeyError, TypeError, ValueError):
        x, y = 50.0, 50.0
    return f' style="aspect-ratio: {ratio}; object-fit: cover; object-position: {x:g}% {y:g}%"'


def theme_id(name):
    return re.sub(r"[^a-z0-9]+", "-", str(name).lower()).strip("-")


def gallery_uploads():
    try:
        data = json.loads((ROOT / "src/data/gallery-uploads.json").read_text())
        photos = data.get("photos", [])
        themes = [str(t).strip() for t in data.get("themes", []) if str(t).strip()]
    except Exception:
        return ""
    out = []
    for ph in photos:
        name = Path(str(ph.get("image", ""))).name
        src = UPLOADS / name
        if not name or not src.is_file():
            continue
        stem = re.sub(r"[^A-Za-z0-9_-]", "-", src.stem)
        thumb = _variant(src, UPLOADS / "t" / (stem + ".jpg"), 720)
        large = _variant(src, UPLOADS / "l" / (stem + ".jpg"), 1800)
        w, h = 720, 480
        if thumb and large:
            t_url, l_url = f"assets/img/gallery/uploads/t/{stem}.jpg", f"assets/img/gallery/uploads/l/{stem}.jpg"
            try:
                from PIL import Image
                with Image.open(thumb) as im:
                    w, h = im.size
            except Exception:
                pass
        else:
            t_url = l_url = "assets/img/gallery/uploads/" + html.escape(name, quote=True)
        alt = html.escape(str(ph.get("alt") or "Photo from an AACM gathering"), quote=True)
        theme = str(ph.get("theme", "")).strip()
        tattr = f' data-theme="{theme_id(theme)}" data-theme-name="{html.escape(theme, quote=True)}"' if theme and theme in themes and theme_id(theme) else ""
        out.append(f'<button type="button" class="shot"{tattr} data-large="{l_url}" aria-label="Enlarge photo: {alt}">'
                   f'<img src="{t_url}" alt="{alt}" width="{w}" height="{h}" loading="lazy"{_gallery_crop(ph)}></button>')
    return "\n".join(out)



def photo_width(name):
    try:
        from PIL import Image
        with Image.open(ROOT / "assets/img/people" / name) as im:
            return im.size[0]
    except Exception:
        return 0


def court(key):
    cards = []
    for i, p in enumerate(LEADERSHIP[key]):
        name, title = html.escape(p["name"]), html.escape(p["title"])
        # the lead portrait is shown large only when the photo is sharp enough for it
        cls = "seat seat--hero" if i == 0 and key != "exec-stool" and photo_width(_photo_name(p)) >= 600 else "seat"
        cards.append(f"""        <div class="{cls}">
          <div class="seat-frame"><img src="assets/img/people/{_photo(p)}" alt="{name}" loading="lazy" width="315" height="350"{_pos(p)}></div>
          <div class="stool-title">{title}</div>
          <h3>{name}</h3>{profile_html(p)}
        </div>""")
    extra = " court--feature" if key == "exec-stool" else ""
    return f'<div class="court{extra} reveal">\n' + "\n".join(cards) + "\n      </div>"


DIVISIONS = [
    # key, display name, short role, one-line blurb, chief title match, queen-mother title match
    ("akwamu", "Akwamu", "The vanguard", "The division that goes first.", "akwamuhene", "akwamuhemaa"),
    ("adonten", "Adonten", "The main body", "The centre of the formation.", "adontenhene", "adontenhemaa"),
    ("nifa", "Nifa", "The right wing", "The right hand of the stool.", "nifahene", "nifahemaa"),
    ("benkum", "Benkum", "The left wing", "The left hand of the stool.", "benkumhene", "benkumhemaa"),
    ("kyidom", "Kyidom", "The rear guard", "The division that follows and protects.", "kyidomhene", "kyidomhemaa"),
    ("gyaase", "Gyaase", "The household", "The people closest to the stool.", "gyaasehene", "gyaasehemaa"),
]


def court_data():
    people = [p for k in ("exec-chiefs", "exec-queens", "exec-officers") for p in LEADERSHIP[k]]
    out = []
    for key, name, role, blurb, chief, queen in DIVISIONS:
        holders = []
        for sub in (chief, queen):
            if not sub:
                continue
            for p in people:
                if sub in p["title"].lower().replace(" ", ""):
                    holders.append({"name": p["name"], "title": p["title"], "photo": "assets/img/people/" + _photo_name(p)})
        if not holders:
            raise SystemExit("court_data: no holder found for " + name)
        out.append({"key": key, "name": name, "role": role, "blurb": blurb, "people": holders})
    return out


# ---------- Progressive web app: manifest + service worker ----------
MANIFEST = {
    "name": "Asanteman Association of Chicago & Midwest",
    "short_name": "Asanteman",
    "description": "Asante culture, leadership and community in Chicago and the Midwest.",
    "start_url": "./index.html?source=pwa",
    "scope": "./",
    "id": "./",
    "display": "standalone",
    "orientation": "portrait-primary",
    "background_color": "#15100b",
    "theme_color": "#15100b",
    "categories": ["lifestyle", "social", "education"],
    "icons": [
        {"src": "assets/img/icons/icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any"},
        {"src": "assets/img/icons/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any"},
        {"src": "assets/img/icons/maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable"},
    ],
    "shortcuts": [
        {"name": "Leadership", "url": "./executive-team.html", "icons": [{"src": "assets/img/icons/icon-192.png", "sizes": "192x192"}]},
        {"name": "Gallery", "url": "./media.html", "icons": [{"src": "assets/img/icons/icon-192.png", "sizes": "192x192"}]},
        {"name": "Join", "url": "./membership.html", "icons": [{"src": "assets/img/icons/icon-192.png", "sizes": "192x192"}]},
    ],
}

SW_TEMPLATE = r"""// Generated by build.py. Do not edit by hand.
const VERSION = '__VERSION__';
const CORE = 'aacm-core-' + VERSION;
const RUNTIME = 'aacm-runtime-v1';
const PRECACHE = __PRECACHE__;
const RUNTIME_LIMIT = 120;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CORE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('aacm-core-') && k !== CORE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

const trim = async (name, max) => {
  const c = await caches.open(name);
  const keys = await c.keys();
  for (let i = 0; i < keys.length - max; i++) await c.delete(keys[i]);
};

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.pathname.indexOf('/admin/') !== -1) return; // the admin page is never cached

  // Pages: network first so content stays fresh; saved copy or the offline page when there is no signal
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(RUNTIME).then((c) => c.put(req, copy)).then(() => trim(RUNTIME, RUNTIME_LIMIT));
        return res;
      }).catch(async () => (await caches.match(req, { ignoreSearch: true })) || caches.match('offline.html'))
    );
    return;
  }

  // Own files and Google Fonts: cache first, fill the cache as things are used
  const own = url.origin === self.location.origin;
  const fonts = url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
  if (!own && !fonts) return;
  e.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok || res.type === 'opaque') {
        const copy = res.clone();
        caches.open(RUNTIME).then((c) => c.put(req, copy)).then(() => trim(RUNTIME, RUNTIME_LIMIT));
      }
      return res;
    }))
  );
});
"""


def write_pwa(pages):
    (ROOT / "manifest.webmanifest").write_text(json.dumps(MANIFEST, indent=2, ensure_ascii=False) + "\n")
    precache = ["./"] + pages + [
        "assets/css/site.css?v=" + VERSION, "assets/js/site.js?v=" + VERSION,
        "assets/img/logo.png", "assets/img/favicon.png", "assets/img/crest-mark.png", "assets/img/pattern-adinkra.png",
        "assets/img/icons/icon-192.png", "assets/img/icons/apple-touch-icon.png",
    ]
    sw = SW_TEMPLATE.replace("__VERSION__", VERSION).replace("__PRECACHE__", json.dumps(precache, indent=2))
    (ROOT / "sw.js").write_text(sw)


def build():
    built = []
    for src in sorted(PAGES.glob("*.html")):
        text = src.read_text()
        m = re.match(r"<!--meta (\{.*?\}) -->\n", text)
        if not m:
            raise SystemExit(f"{src.name}: first line must be a <!--meta {{...}} --> comment")
        meta = json.loads(m.group(1))
        meta["_file"] = src.name
        body = text[m.end():]
        body = body.replace("<!--newsletter-->", newsletter("pg")).replace("<!--social-->", social_html())
        body = body.replace("<!--events:home-->", events_block("home")).replace("<!--events:page-->", events_block("page")).replace("<!--events:recent-->", events_recent())
        body = body.replace("<!--donate-->", donate_block())
        body = body.replace("<!--businesses-->", businesses_block())
        body = body.replace("<!--gallery:uploads-->", gallery_uploads())
        if 'id="gallery-themes"' in body:
            try:
                order = [str(t).strip() for t in json.loads((ROOT / "src/data/gallery-uploads.json").read_text()).get("themes", [])]
            except Exception:
                order = []
            body = body.replace('<div class="gallery">', '<div class="gallery" data-theme-order="' + html.escape(json.dumps([t for t in order if t], ensure_ascii=False), quote=True) + '">', 1)
        if "<!--heroslides-->" in body:
            slides_html = hero_slides()
            body = body.replace("<!--heroslides-->", slides_html)
            if not slides_html:  # no photo slides: let the impact slide lead
                body = body.replace('class="hr-slide hr-slide--impact"', 'class="hr-slide hr-slide--impact is-on"')
        body = body.replace("<!--register-->", register()).replace("<!--akwasidae-->", akwasidae())
        body = re.sub(r"<!--court:([\w-]+)-->", lambda mm: court(mm.group(1)), body)
        body = body.replace("<!--courtdata-->", '<script type="application/json" id="court-data">' + json.dumps(court_data(), ensure_ascii=False).replace("</", "<\\/") + "</script>")
        (ROOT / src.name).write_text(head(meta) + "\n" + body.rstrip() + "\n\n" + foot(not meta.get("own_news")))
        built.append(src.name)
    write_pwa(built)
    write_seo(built)
    print(f"Built {len(built)} pages: {', '.join(built)}")


if __name__ == "__main__":
    build()
