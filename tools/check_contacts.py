"""miniapp-cs-follow-v1 (Kimi 2026-12-01 02:22 「小程序也做成跟着改，同意客服用户名放公开仓库」): validates site/contacts.json,
the PUBLIC copy of the 客服 list the owner sets in the bot (「👤 我的」→「✏️ 改联系方式」), written by the bot.
Shape: {"v":1,"rev":int>=0,"cs":[{"name","icon","user"}, 1-3 entries]}. name 1-10 chars (no markup / @ / links / spaces),
icon 👩 or 👨, user = a public Telegram username. Nothing else is allowed (no 合作联系, orders, payment, stock, ids).
Exit 0 ok / 1 invalid (prints the reason only). A missing file is ok (= the page keeps catalog.json's 客服)."""
import json, os, re, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PATH = os.path.join(ROOT, "site", "contacts.json")
USER = re.compile(r"^[A-Za-z][A-Za-z0-9_]{3,30}[A-Za-z0-9]$")
NAME_BAD = re.compile(r"[<>&@/\\\s`*_\[\]()~|#]|https?:|t\.me", re.I)
ICONS = ("👩", "👨")


def check(d):
    if not isinstance(d, dict) or set(d) != {"v", "rev", "cs"}:
        return "fields"
    if d["v"] != 1 or isinstance(d["v"], bool) or not isinstance(d["rev"], int) or isinstance(d["rev"], bool) or d["rev"] < 0:
        return "header"
    cs = d["cs"]
    if not isinstance(cs, list) or not 1 <= len(cs) <= 3:
        return "cs count"
    seen = set()
    for c in cs:
        if not isinstance(c, dict) or set(c) != {"name", "icon", "user"}:
            return "cs fields"
        n, ic, u = c["name"], c["icon"], c["user"]
        if not isinstance(n, str) or not 1 <= len(n) <= 10 or NAME_BAD.search(n) or any(ord(ch) < 32 for ch in n):
            return "name"
        if ic not in ICONS:
            return "icon"
        if not isinstance(u, str) or not USER.match(u) or u.lower().endswith("bot") or u.lower() in seen:
            return "user"
        seen.add(u.lower())
    return None


def load_cs(path=PATH):
    """-> [{"name","icon","user"}] from a valid contacts.json, else None (missing / invalid = caller's default)."""
    try:
        d = json.load(open(path, encoding="utf-8"))
    except Exception:
        return None
    if check(d):
        return None
    return [{"name": c["name"], "icon": c["icon"], "user": c["user"]} for c in d["cs"]]


def main(path=PATH):
    if not os.path.exists(path):
        print("contacts: none"); return 0
    try:
        d = json.load(open(path, encoding="utf-8"))
    except Exception:
        print("contacts: invalid json"); return 1
    e = check(d)
    print("contacts: %s" % ("ok rev=%d cs=%d" % (d["rev"], len(d["cs"])) if not e else "INVALID (%s)" % e))
    return 1 if e else 0


if __name__ == "__main__":
    sys.exit(main(*sys.argv[1:]))
