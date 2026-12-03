"""Bootstrap HTML served at GET / (loads the website's robot-page bundle)."""

BASE = "https://xrpcode.cornellcuprobotics.com/robot-page/v1/"


def _esc(s):
    return (str(s).replace("&", "&amp;").replace("<", "&lt;")
            .replace(">", "&gt;").replace('"', "&quot;"))


def html(name="", short_id="", ip=""):
    """Page bytes (< 2 KB); values are HTML-escaped."""
    return (
        '<!doctype html><html><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1">'
        "<title>XRP " + _esc(name) + "</title>"
        '<link rel="stylesheet" crossorigin href="' + BASE + 'robot-page.css">'
        '<script>window.__XRP_ROBOT__={"robotPageVersion":1};</script>'
        '<script type="module" crossorigin src="' + BASE + 'robot-page.js"></script>'
        '</head><body><div id="root"></div>'
        '<div id="xrp-offline" hidden style="font-family:sans-serif;padding:1em">'
        "<h2>" + _esc(name) + "</h2><p>" + _esc(short_id) + " &middot; " + _esc(ip) + "</p>"
        "<p>This page needs internet access to load XRPCode. Connect your phone to a "
        "network with internet, or use a laptop with the XRPCode app.</p></div>"
        "<script>setTimeout(function(){if(!document.getElementById('root').firstChild)"
        "document.getElementById('xrp-offline').hidden=false},8000)</script>"
        "</body></html>"
    ).encode()
