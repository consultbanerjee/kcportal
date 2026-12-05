#!/usr/bin/env python3
"""KC LEGAL Social - WhatsApp bulk messaging portal (stdlib only).

Run:  python3 app.py            (listens on 127.0.0.1:8090)
Data: ./data/social.db  (SQLite), ./data/secret.key
Sending drivers: 'export' (CSV for Meta Message campaigns) and 'meta' (WhatsApp Cloud API).
"""
import csv, hashlib, hmac, html, io, json, os, re, secrets, sqlite3, threading, time, urllib.request, urllib.error
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse, quote

BASE = os.path.dirname(os.path.abspath(__file__))
DATA = os.environ.get("SOCIAL_DATA", os.path.join(BASE, "data"))
os.makedirs(DATA, exist_ok=True)
DB_PATH = os.path.join(DATA, "social.db")
def make_icon(sz):
    import zlib, struct
    cx = cy = sz / 2.0
    r2 = (sz * 0.38) ** 2
    k2 = (sz * 0.17) ** 2
    rows = []
    for y in range(sz):
        row = bytearray([0])
        for x in range(sz):
            d = (x - cx) ** 2 + (y - cy) ** 2
            if d > r2:
                row += b"\x0b\x2a\x5b"
            elif d < k2:
                row += b"\xff\xff\xff"
            else:
                row += b"\xf2\x8c\x28"
        rows.append(bytes(row))
    def ch(t, d):
        c = struct.pack(">I", len(d)) + t + d
        return c + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    return b"\x89PNG\r\n\x1a\n" + ch(b"IHDR", struct.pack(">IIBBBBB", sz, sz, 8, 2, 0, 0, 0)) + ch(b"IDAT", zlib.compress(b"".join(rows), 9)) + ch(b"IEND", b"")
ICONS = {}
MANIFEST = json.dumps({"name": "KC LEGAL Social", "short_name": "KC Social", "start_url": "/", "scope": "/", "display": "standalone",
    "background_color": "#0b2a5b", "theme_color": "#0b2a5b",
    "icons": [{"src": "/icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any maskable"},
              {"src": "/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any maskable"}]})
SW = """self.addEventListener('install',e=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(clients.claim()));
self.addEventListener('fetch',e=>{});"""
SEC = "; Secure" if os.environ.get("SOCIAL_INSECURE") != "1" else ""
IST = timezone(timedelta(hours=5, minutes=30))
LOCK = threading.Lock()

def now_ist():
    return datetime.now(IST)

def db():
    c = sqlite3.connect(DB_PATH, timeout=30)
    c.row_factory = sqlite3.Row
    return c

SCHEMA = """
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, username TEXT UNIQUE, salt TEXT, pw TEXT);
CREATE TABLE IF NOT EXISTS contacts(id INTEGER PRIMARY KEY, name TEXT, phone TEXT UNIQUE, birthday TEXT, groups TEXT DEFAULT '', optout INTEGER DEFAULT 0, source TEXT DEFAULT '', created TEXT, bconf TEXT DEFAULT '', age TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS group_rules(id INTEGER PRIMARY KEY, grp TEXT UNIQUE, pattern TEXT);
CREATE TABLE IF NOT EXISTS templates(id INTEGER PRIMARY KEY, name TEXT UNIQUE, category TEXT, lang TEXT DEFAULT 'en', body TEXT);
CREATE TABLE IF NOT EXISTS campaigns(id INTEGER PRIMARY KEY, name TEXT, template TEXT, segment TEXT, var2 TEXT, schedule_at TEXT, status TEXT, kind TEXT DEFAULT 'manual', created TEXT);
CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY, campaign_id INTEGER, contact_id INTEGER, name TEXT, phone TEXT, template TEXT, var1 TEXT, var2 TEXT, status TEXT, error TEXT, wa_id TEXT, at TEXT);
CREATE TABLE IF NOT EXISTS inbox(id INTEGER PRIMARY KEY, phone TEXT, name TEXT, body TEXT, direction TEXT, at TEXT, seen INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS festivals(id INTEGER PRIMARY KEY, name TEXT, fdate TEXT, template TEXT, segment TEXT, enabled INTEGER DEFAULT 1, done_year TEXT DEFAULT '', yearly INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, at TEXT, who TEXT, what TEXT);
"""

DEFAULT_TEMPLATES = [
    ("birthday_greeting", "MARKETING", "Dear {{1}}, wishing you a very happy birthday! May the year ahead bring you good health, happiness and success. Warm regards, Raja Satyajit Banerjee, KC LEGAL"),
    ("festive_greeting", "MARKETING", "Dear {{1}}, wishing you and your family a joyous {{2}}! May this festival bring peace, prosperity and happiness to your home. Warm regards, Raja Satyajit Banerjee, KC LEGAL"),
    ("bms_foundation_day", "MARKETING", "Dear {{1}}, warm greetings on the 71st Foundation Day of Bharatiya Mazdoor Sangh, founded on 23 July 1955 at Bhopal by Shri Dattopant Thengadi ji. Let us rededicate ourselves to the cause of workers and the nation. Regards, KC LEGAL"),
    ("vishwakarma_jayanti", "MARKETING", "Dear {{1}}, warm greetings on Vishwakarma Jayanti, observed by Bharatiya Mazdoor Sangh as Rashtriya Shram Diwas (National Labour Day). Salutations to the hands that build the nation. Regards, KC LEGAL"),
    ("thengadi_jayanti", "MARKETING", "Dear {{1}}, respectful tributes on the Jayanti of Shri Dattopant Thengadi ji, founder of Bharatiya Mazdoor Sangh, born on 10 November 1920. May his thoughts on labour and nation building keep guiding us. Regards, KC LEGAL"),
    ("thengadi_smriti_divas", "MARKETING", "Dear {{1}}, we remember with deep reverence Shri Dattopant Thengadi ji, founder of Bharatiya Mazdoor Sangh, on his death anniversary (14 October). Our humble tributes to his life devoted to workers and the nation. Regards, KC LEGAL"),
]
DEFAULT_TEMPLATES += [(n + "_r", cat, "Respected" + b[4:]) for n, cat, b in list(DEFAULT_TEMPLATES) if b.startswith("Dear ")]
DEFAULT_FESTIVALS = [
    ("BMS Foundation Day", "07-23", "bms_foundation_day"),
    ("Vishwakarma Jayanti / Rashtriya Shram Diwas", "09-17", "vishwakarma_jayanti"),
    ("Dattopant Thengadi Jayanti", "11-10", "thengadi_jayanti"),
    ("Dattopant Thengadi Smriti Divas (tribute)", "10-14", "thengadi_smriti_divas"),
]

DEFAULT_RULES = [
    ("BMS-C", r"bms-?c\b|bms central"),
    ("BMS", r"\bbms\b|b\.m\.s|bharatiya mazdoor"),
    ("BMS-WB", r"wb bms|bms wb|bms\(wb\)|bms kolkata"),
    ("BMS-Kolkata", r"bms kolkata"),
    ("Cal-HC", r"cal-?hc|\bhcc\b|bahcc|calcutta high court|\bhc\b"),
    ("DRT", r"\bdrt\b"),
    ("Advocates", r"\badv\b|\badv\.|advocate|bahcc"),
    ("Shapoorji", r"shapoor"),
    ("SP", r"(?<!dy )(?<!addl )(?<!dsp )\bsp(-\d+)?\b"),
    ("Sukhobrishti", r"sukhobri|utsab samiti"),
    ("FSEZ", r"fsez|falta sez"),
    ("BLC", r"\bblc\b"),
    ("WBBC", r"\bwbbc\b"),
    ("BJP", r"\bbjp\b"),
    ("RSS", r"\brss\b"),
    ("JBA", r"\bjba\b"),
    ("HBA", r"\bhba\b"),
]

def init():
    with LOCK, db() as c:
        c.executescript(SCHEMA)
        for n, cat, b in DEFAULT_TEMPLATES:
            c.execute("INSERT OR IGNORE INTO templates(name,category,body) VALUES(?,?,?)", (n, cat, b))
        try:
            c.execute("ALTER TABLE contacts ADD COLUMN age TEXT DEFAULT ''")
        except Exception:
            pass
        try:
            c.execute("ALTER TABLE contacts ADD COLUMN bconf TEXT DEFAULT ''")
        except Exception:
            pass
        for g, p in DEFAULT_RULES:
            c.execute("INSERT OR IGNORE INTO group_rules(grp,pattern) VALUES(?,?)", (g, p))
        defaults = {"driver": "export", "phone_number_id": "", "token": "", "verify_token": secrets.token_hex(8),
                    "amb_birthdays": "off", "unknown_age": "respected", "ref_dob": "1981-03-08", "birthday_hour": "8", "festival_hour": "9", "per_minute": "60", "api_version": "v21.0"}
        for k, v in defaults.items():
            c.execute("INSERT OR IGNORE INTO settings(k,v) VALUES(?,?)", (k, v))
        if c.execute("SELECT COUNT(*) FROM festivals").fetchone()[0] == 0:
            pass
        try:
            c.execute("ALTER TABLE festivals ADD COLUMN yearly INTEGER DEFAULT 0")
        except Exception:
            pass
        for nm, md, tp in DEFAULT_FESTIVALS:
            if not c.execute("SELECT 1 FROM festivals WHERE template=? AND yearly=1", (tp,)).fetchone():
                c.execute("INSERT INTO festivals(name,fdate,template,segment,yearly) VALUES(?,?,?,?,1)", (nm, "2026-" + md, tp, "all"))
    keyfile = os.path.join(DATA, "secret.key")
    if not os.path.exists(keyfile):
        with open(keyfile, "w") as f:
            f.write(secrets.token_hex(32))
        os.chmod(keyfile, 0o600)

def secret():
    return open(os.path.join(DATA, "secret.key")).read().strip().encode()

def setting(k):
    with db() as c:
        r = c.execute("SELECT v FROM settings WHERE k=?", (k,)).fetchone()
    return r["v"] if r else ""

def set_setting(k, v):
    with LOCK, db() as c:
        c.execute("INSERT INTO settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", (k, v))

def audit(who, what):
    with LOCK, db() as c:
        c.execute("INSERT INTO audit(at,who,what) VALUES(?,?,?)", (now_ist().isoformat(timespec="seconds"), who, what))

# ---------- auth ----------
def hash_pw(pw, salt):
    return hashlib.pbkdf2_hmac("sha256", pw.encode(), salt.encode(), 200000).hex()

def make_cookie(user):
    exp = str(int(time.time()) + 7 * 86400)
    sig = hmac.new(secret(), f"{user}|{exp}".encode(), hashlib.sha256).hexdigest()
    return f"{user}|{exp}|{sig}"

def check_cookie(val):
    try:
        user, exp, sig = val.split("|")
        good = hmac.new(secret(), f"{user}|{exp}".encode(), hashlib.sha256).hexdigest()
        if hmac.compare_digest(sig, good) and int(exp) > time.time():
            return user
    except Exception:
        pass
    return None

# ---------- contact helpers ----------
def normalize_phone(raw):
    if not raw:
        return None
    s = raw.strip()
    plus = s.startswith("+")
    d = re.sub(r"\D", "", s)
    if not d:
        return None
    if plus:
        return d if 10 <= len(d) <= 15 else None
    if len(d) == 10 and d[0] in "6789":
        return "91" + d
    if len(d) == 11 and d[0] == "0" and d[1] in "6789":
        return "91" + d[1:]
    if len(d) == 12 and d.startswith("91") and d[2] in "6789":
        return d
    if len(d) == 13 and d.startswith("091"):
        return d[1:]
    return None

def parse_birthday(raw):
    """Returns 'MM-DD' or 'YYYY-MM-DD' (we only need MM-DD)."""
    if not raw:
        return ""
    s = raw.strip()
    m = re.match(r"^(\d{4})-(\d{2})-(\d{2})$", s)
    if m:
        return f"{m.group(2)}-{m.group(3)}"
    m = re.match(r"^--(\d{2})-(\d{2})$", s)
    if m:
        return f"{m.group(1)}-{m.group(2)}"
    m = re.match(r"^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$", s)
    if m:
        return f"{int(m.group(2)):02d}-{int(m.group(1)):02d}"
    return ""

def age_class(raw):
    """'old' = senior to the owner (born earlier), 'young' = junior, '' = birth year unknown."""
    m = re.search(r"(?<!\d)(1[89]\d\d|20[0-2]\d)(?!\d)", raw or "")
    if not m:
        return ""
    y = int(m.group(1))
    if y < 1900 or y > 2025:
        return ""
    md = parse_birthday((raw or "").strip())
    ry, rm, rd = [int(x) for x in (setting("ref_dob") or "1981-03-08").split("-")]
    if y != ry:
        return "old" if y < ry else "young"
    if not md:
        return ""
    mm, dd = int(md[:2]), int(md[3:5])
    return "old" if (mm, dd) < (rm, rd) else "young"

def salutation_template(template, ct):
    """Dear-version for juniors, Respected-version (<name>_r) for seniors."""
    try:
        age = ct["age"]
    except Exception:
        age = ""
    senior = age == "old" or (age == "" and (setting("unknown_age") or "respected") == "respected")
    if not senior:
        return template
    with db() as c:
        if c.execute("SELECT 1 FROM templates WHERE name=?", (template + "_r",)).fetchone():
            return template + "_r"
    return template

def parse_bday2(raw):
    """(MM-DD, conf) - conf '' = certain, 'amb' = DD/MM vs MM/DD cannot be told apart."""
    s = (raw or "").strip()
    md = parse_birthday(s)
    if not md:
        return "", ""
    m = re.match(r"^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$", s)
    if m and m.group(1) != m.group(2) and int(m.group(1)) <= 12 and int(m.group(2)) <= 12:
        return md, "amb"
    return md, ""

JUNK = set("""bms bmsc bms-c b.m.s hcc bahcc calhc cal-hc hc drt blc blp bjp rss jba hba fsez wbbc sp adv adv. advocate sr dr mr mrs ms md shri smt sri
 new old wb active member district committee group kolkata local driver maid msg mag mgr cl wu ac phone""".split())

def first_name(name):
    for t in re.split(r"[\s_,;()/]+", name or ""):
        t = t.strip(".-")
        if len(t) < 3 or t.lower() in JUNK or t.lower().rstrip("-0123456789") in JUNK:
            continue
        if not t.isalpha():
            continue
        return t.capitalize() if (t.islower() or t.isupper()) else t
    return ""

def groups_for(name, labels, rules):
    out = []
    hay = f"{name} {labels}".lower()
    for g, p in rules:
        if re.search(p, hay, re.I):
            out.append(g)
    return out

def import_csv(text, source="google"):
    rd = csv.DictReader(io.StringIO(text))
    with db() as c:
        rules = [(r["grp"], r["pattern"]) for r in c.execute("SELECT grp,pattern FROM group_rules")]
    added = updated = skipped = 0
    with LOCK, db() as c:
        for row in rd:
            first = (row.get("First Name") or row.get("Given Name") or "").strip()
            mid = (row.get("Middle Name") or row.get("Additional Name") or "").strip()
            last = (row.get("Last Name") or row.get("Family Name") or "").strip()
            name = (row.get("Name") or " ".join(x for x in (first, mid, last) if x)).strip()
            labels = row.get("Labels") or row.get("Group Membership") or ""
            phone = None
            for k, v in row.items():
                if k and re.match(r"(Phone \d+ - Value|Phone \d+ Value)", k) and v:
                    for part in v.split(":::"):
                        p = normalize_phone(part)
                        if p:
                            phone = p
                            break
                if phone:
                    break
            if not phone or not name:
                skipped += 1
                continue
            bd, bconf = parse_bday2(row.get("Birthday") or "")
            age = age_class(row.get("Birthday") or "")
            gl = groups_for(name, labels + " " + (row.get("Organization Name") or ""), rules) or ["Others"]
            cur = c.execute("SELECT id, groups, birthday, bconf, age FROM contacts WHERE phone=?", (phone,)).fetchone()
            if cur:
                merged = sorted(set(list(filter(None, (cur["groups"] or "").split(","))) + gl) - ({"Others"} if len(set(gl) - {"Others"}) or "Others" not in gl else set()))
                c.execute("UPDATE contacts SET name=?, birthday=?, bconf=?, age=?, groups=? WHERE id=?",
                          (name, bd or cur["birthday"], bconf if bd else cur["bconf"], age or cur["age"], ",".join(merged), cur["id"]))
                updated += 1
            else:
                c.execute("INSERT INTO contacts(name,phone,birthday,bconf,age,groups,source,created) VALUES(?,?,?,?,?,?,?,?)",
                          (name, phone, bd, bconf, age, ",".join(gl), source, now_ist().isoformat(timespec="seconds")))
                added += 1
    return added, updated, skipped

# ---------- Google Contacts sync (People API, read-only) ----------
G_SCOPE = "https://www.googleapis.com/auth/contacts.readonly"
G_REDIRECT = "https://social.kclegal.us/google/callback"

def _http_json(url, data=None, headers=None):
    req = urllib.request.Request(url, data=data, headers=headers or {})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        raise RuntimeError(e.read().decode()[:300])

def g_auth_url(user):
    q = {"client_id": setting("g_client_id"), "redirect_uri": G_REDIRECT, "response_type": "code", "scope": G_SCOPE,
         "access_type": "offline", "prompt": "consent", "state": make_cookie(user)}
    return "https://accounts.google.com/o/oauth2/v2/auth?" + "&".join(f"{k}={quote(v, safe='')}" for k, v in q.items())

def g_callback(q, user):
    if check_cookie(q.get("state", [""])[0]) != user:
        return "Google connect failed (state mismatch)."
    code = q.get("code", [""])[0]
    if not code:
        return "Google connect cancelled: " + q.get("error", [""])[0]
    body = "&".join(f"{k}={quote(v, safe='')}" for k, v in {"code": code, "client_id": setting("g_client_id"), "client_secret": setting("g_client_secret"),
                    "redirect_uri": G_REDIRECT, "grant_type": "authorization_code"}.items()).encode()
    d = _http_json("https://oauth2.googleapis.com/token", body, {"Content-Type": "application/x-www-form-urlencoded"})
    if not d.get("refresh_token"):
        return "Google did not return a refresh token; try Connect again."
    set_setting("g_refresh_token", d["refresh_token"])
    audit(user, "google contacts connected")
    return "Google Contacts connected. Press Sync now."

def g_access_token():
    cid, cs, rt = setting("g_client_id"), setting("g_client_secret"), setting("g_refresh_token")
    if not (cid and cs and rt):
        raise RuntimeError("Google Contacts not connected")
    body = "&".join(f"{k}={quote(v, safe='')}" for k, v in {"client_id": cid, "client_secret": cs, "refresh_token": rt, "grant_type": "refresh_token"}.items()).encode()
    return _http_json("https://oauth2.googleapis.com/token", body, {"Content-Type": "application/x-www-form-urlencoded"})["access_token"]

def gsync():
    """Pull every Google contact (name, each phone, birthday incl. year, labels) and merge into the contacts table."""
    tok = g_access_token()
    hd = {"Authorization": "Bearer " + tok}
    gname = {}
    pt = ""
    while True:
        d = _http_json("https://people.googleapis.com/v1/contactGroups?pageSize=200" + (f"&pageToken={pt}" if pt else ""), None, hd)
        for g in d.get("contactGroups", []):
            gname[g["resourceName"]] = g.get("formattedName") or g.get("name", "")
        pt = d.get("nextPageToken", "")
        if not pt:
            break
    out = io.StringIO()
    w = csv.writer(out)
    w.writerow(["Name", "Phone 1 - Value", "Birthday", "Labels", "Organization Name"])
    n = 0
    pt = ""
    while True:
        u = ("https://people.googleapis.com/v1/people/me/connections?pageSize=1000&personFields=names,phoneNumbers,birthdays,memberships,organizations"
             + (f"&pageToken={pt}" if pt else ""))
        d = _http_json(u, None, hd)
        for p in d.get("connections", []):
            names = p.get("names") or []
            name = (names[0].get("displayName") if names else "") or ""
            bd = ""
            for b in p.get("birthdays", []) or []:
                dt = b.get("date") or {}
                if dt.get("month") and dt.get("day"):
                    bd = (f"{dt['year']:04d}-" if dt.get("year") else "--") + f"{dt['month']:02d}-{dt['day']:02d}"
                    if dt.get("year"):
                        break
            labels = ", ".join(gname.get((m.get("contactGroupMembership") or {}).get("contactGroupResourceName", ""), "") for m in p.get("memberships", []) or [])
            org = ((p.get("organizations") or [{}])[0]).get("name", "")
            for ph in p.get("phoneNumbers", []) or []:
                w.writerow([name, ph.get("canonicalForm") or ph.get("value", ""), bd, labels, org])
                n += 1
        pt = d.get("nextPageToken", "")
        if not pt:
            break
    a, u2, sk = import_csv(out.getvalue(), source="google-sync")
    msg = f"{n} numbers read: {a} added, {u2} updated, {sk} skipped"
    set_setting("g_last_sync", str(int(time.time())))
    set_setting("g_last_result", now_ist().strftime("%d-%b-%Y %H:%M") + " - " + msg)
    audit("system", "google sync: " + msg)
    return msg

def _gsync_bg():
    try:
        gsync()
    except Exception as e:
        set_setting("g_last_result", now_ist().strftime("%d-%b-%Y %H:%M") + " - FAILED: " + str(e)[:200])
        audit("system", f"google sync failed: {e}")

def render(body, v1, v2=""):
    return body.replace("{{1}}", v1).replace("{{2}}", v2)

# ---------- sending ----------
def meta_send(phone, template, lang, v1, v2):
    pnid, token, ver = setting("phone_number_id"), setting("token"), setting("api_version")
    if not pnid or not token:
        raise RuntimeError("Meta access token / phone number ID not set (Settings)")
    comps = [{"type": "body", "parameters": [{"type": "text", "text": v1}] + ([{"type": "text", "text": v2}] if v2 else [])}]
    payload = {"messaging_product": "whatsapp", "to": phone, "type": "template",
               "template": {"name": template, "language": {"code": lang or "en"}, "components": comps}}
    req = urllib.request.Request(f"https://graph.facebook.com/{ver}/{pnid}/messages", data=json.dumps(payload).encode(),
                                 headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.loads(r.read())["messages"][0]["id"]
    except urllib.error.HTTPError as e:
        raise RuntimeError(e.read().decode()[:300])

def queue_messages(campaign_id, template, contacts, var2=""):
    t = now_ist().isoformat(timespec="seconds")
    with LOCK, db() as c:
        for ct in contacts:
            c.execute("INSERT INTO messages(campaign_id,contact_id,name,phone,template,var1,var2,status,at) VALUES(?,?,?,?,?,?,?,?,?)",
                      (campaign_id, ct["id"], ct["name"], ct["phone"], salutation_template(template, ct), first_name(ct["name"]) or "Sir/Madam", var2, "queued", t))

def segment_contacts(segment):
    q = "SELECT * FROM contacts WHERE optout=0"
    args = []
    if segment == "all":
        pass
    elif segment == "birthday_today":
        q += " AND birthday=?"
        args.append(now_ist().strftime("%m-%d"))
        if setting("amb_birthdays") != "on":
            q += " AND bconf=''"
    elif segment == "has_birthday":
        q += " AND birthday!=''"
        if setting("amb_birthdays") != "on":
            q += " AND bconf=''"
    else:
        q += " AND (',' || groups || ',') LIKE ?"
        args.append(f"%,{segment},%")
    with db() as c:
        return c.execute(q, args).fetchall()

def run_queue():
    """Send queued messages with the chosen driver, paced per minute."""
    driver = setting("driver")
    if driver != "meta":
        return  # export mode: messages stay 'queued' until exported
    per_min = max(1, int(setting("per_minute") or 60))
    with db() as c:
        rows = c.execute("SELECT m.*, t.lang FROM messages m LEFT JOIN templates t ON t.name=m.template WHERE m.status='queued' LIMIT ?", (per_min,)).fetchall()
    for r in rows:
        try:
            wid = meta_send(r["phone"], r["template"], r["lang"], r["var1"], r["var2"])
            st, err = "sent", ""
        except Exception as e:
            wid, st, err = "", "failed", str(e)
        with LOCK, db() as c:
            c.execute("UPDATE messages SET status=?, error=?, wa_id=?, at=? WHERE id=?",
                      (st, err, wid, now_ist().isoformat(timespec="seconds"), r["id"]))
        if st == "failed" and "token" in err.lower():
            break

def scheduler():
    last_min = None
    while True:
        try:
            n = now_ist()
            key = n.strftime("%Y%m%d%H%M")
            if key != last_min:
                last_min = key
                tick(n)
            run_queue()
        except Exception as e:
            audit("system", f"scheduler error: {e}")
        time.sleep(15)

def tick(n):
    today = n.strftime("%Y-%m-%d")
    try:
        if setting("g_refresh_token") and time.time() - int(setting("g_last_sync") or 0) > 3 * 3600:
            set_setting("g_last_sync", str(int(time.time())))
            threading.Thread(target=_gsync_bg, daemon=True).start()
    except Exception as e:
        audit("system", f"google sync schedule error: {e}")
    with db() as c:
        due = c.execute("SELECT * FROM campaigns WHERE status='scheduled' AND schedule_at<=?", (n.isoformat(timespec="seconds"),)).fetchall()
    for cp in due:
        contacts = segment_contacts(cp["segment"])
        queue_messages(cp["id"], cp["template"], contacts, cp["var2"] or "")
        with LOCK, db() as c:
            c.execute("UPDATE campaigns SET status='queued' WHERE id=?", (cp["id"],))
        audit("system", f"campaign {cp['id']} queued {len(contacts)} messages")
    # automatic birthdays (idempotent: only contacts not yet messaged today)
    if n.hour >= int(setting("birthday_hour")):
        name = f"Birthdays {today}"
        contacts = segment_contacts("birthday_today")
        with db() as c:
            cp = c.execute("SELECT id FROM campaigns WHERE kind='birthday' AND name=?", (name,)).fetchone()
            sent_ids = set()
            if cp:
                sent_ids = {r["contact_id"] for r in c.execute("SELECT contact_id FROM messages WHERE campaign_id=?", (cp["id"],))}
        todo = [x for x in contacts if x["id"] not in sent_ids]
        if todo:
            if not cp:
                with LOCK, db() as c:
                    cur = c.execute("INSERT INTO campaigns(name,template,segment,schedule_at,status,kind,created) VALUES(?,?,?,?,?,?,?)",
                                    (name, "birthday_greeting", "birthday_today", n.isoformat(timespec="seconds"), "queued", "birthday", n.isoformat(timespec="seconds")))
                    cid = cur.lastrowid
            else:
                cid = cp["id"]
            queue_messages(cid, "birthday_greeting", todo)
            audit("system", f"birthday run: {len(todo)} contacts")
    # festivals
    if n.hour >= int(setting("festival_hour")):
        with db() as c:
            fests = c.execute("SELECT * FROM festivals WHERE enabled=1 AND (fdate=? OR (yearly=1 AND substr(fdate,6)=?)) AND done_year!=?", (today, today[5:], today)).fetchall()
        for f in fests:
            contacts = segment_contacts(f["segment"] or "all")
            with LOCK, db() as c:
                cur = c.execute("INSERT INTO campaigns(name,template,segment,var2,schedule_at,status,kind,created) VALUES(?,?,?,?,?,?,?,?)",
                                (f"{f['name']} {today}", f["template"], f["segment"] or "all", f["name"], n.isoformat(timespec="seconds"), "queued", "festival", n.isoformat(timespec="seconds")))
                cid = cur.lastrowid
                c.execute("UPDATE festivals SET done_year=? WHERE id=?", (today, f["id"]))
            with db() as c2:
                tb = c2.execute("SELECT body FROM templates WHERE name=?", (f["template"],)).fetchone()
            queue_messages(cid, f["template"], contacts, f["name"] if tb and "{{2}}" in tb["body"] else "")
            audit("system", f"festival {f['name']}: {len(contacts)} contacts")

# ---------- HTML ----------
CSS = """
body{font:14px system-ui,Arial;margin:0;background:#f4f6fa;color:#1a2233}
nav{background:#0b2a5b;padding:0 16px;display:flex;gap:4px;flex-wrap:wrap;align-items:center}
nav a{color:#fff;text-decoration:none;padding:12px 10px;font-size:13px}nav a:hover,nav a.on{background:#f28c28}
nav b{color:#fff;margin-right:14px}
@media(max-width:700px){table{display:block;overflow-x:auto}nav a{padding:10px 8px}input,select{max-width:100%}main{margin:10px auto}}
main{max-width:1100px;margin:18px auto;padding:0 14px}
.card{background:#fff;border-radius:8px;padding:16px;margin-bottom:16px;box-shadow:0 1px 3px #0001}
h2{margin:0 0 10px;font-size:16px;color:#0b2a5b}
table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid #e3e8f0;padding:6px 8px;text-align:left;font-size:13px}
th{background:#eef2f9}
input,select,textarea{font:inherit;padding:6px 8px;border:1px solid #c5cfe0;border-radius:6px;box-sizing:border-box}
textarea{width:100%;min-height:80px}
button,.btn{background:#0b2a5b;color:#fff;border:0;border-radius:6px;padding:7px 14px;cursor:pointer;text-decoration:none;display:inline-block;font:inherit}
button.o{background:#f28c28}button.g{background:#6b7a90}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px}
.stat{background:#eef2f9;border-radius:8px;padding:12px}.stat b{font-size:22px;display:block;color:#0b2a5b}
.warn{background:#fff4e0;border-left:4px solid #f28c28;padding:10px;border-radius:4px;margin-bottom:12px}
.ok{background:#e6f6ea;border-left:4px solid #2e9e4f;padding:10px;border-radius:4px;margin-bottom:12px}
.muted{color:#6b7a90;font-size:12px}
"""

NAV = [("/", "Dashboard"), ("/contacts", "Contacts"), ("/templates", "Templates"), ("/campaigns", "Campaigns"),
       ("/birthdays", "Birthdays"), ("/festivals", "Festivals"), ("/inbox", "Inbox"), ("/log", "Message log"), ("/settings", "Settings")]

def page(title, body, path="/", user=None, flash=""):
    nav = "".join(f'<a href="{u}" class="{"on" if u == path else ""}">{n}</a>' for u, n in NAV)
    fl = f'<div class="ok">{html.escape(flash)}</div>' if flash else ""
    return f"""<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" content="#0b2a5b"><link rel="apple-touch-icon" href="/icon-192.png"><title>{html.escape(title)} - KC LEGAL Social</title><style>{CSS}</style><script>if("serviceWorker" in navigator)navigator.serviceWorker.register("/sw.js")</script></head><body>
<nav><b>KC LEGAL Social</b>{nav}<span style="flex:1"></span><a href="/logout">Logout</a></nav>
<main>{fl}{body}</main></body></html>"""

E = html.escape

def mode_banner():
    if setting("driver") == "meta" and setting("token"):
        return '<div class="ok">Sending mode: WhatsApp Cloud API (live).</div>'
    return ('<div class="warn"><b>Export mode.</b> No WhatsApp API token is connected, so messages are prepared and can be '
            'downloaded as CSV for Meta\'s Message campaigns tool. Add the token in Settings to send directly.</div>')

# ---------- handlers ----------
def h_dashboard(ctx):
    with db() as c:
        tot = c.execute("SELECT COUNT(*) n FROM contacts").fetchone()["n"]
        bd = c.execute("SELECT COUNT(*) n FROM contacts WHERE birthday!=''").fetchone()["n"]
        oo = c.execute("SELECT COUNT(*) n FROM contacts WHERE optout=1").fetchone()["n"]
        q = c.execute("SELECT COUNT(*) n FROM messages WHERE status='queued'").fetchone()["n"]
        s = c.execute("SELECT COUNT(*) n FROM messages WHERE status='sent'").fetchone()["n"]
        f = c.execute("SELECT COUNT(*) n FROM messages WHERE status='failed'").fetchone()["n"]
        unread = c.execute("SELECT COUNT(*) n FROM inbox WHERE direction='in' AND seen=0").fetchone()["n"]
        grp = c.execute("SELECT grp FROM group_rules").fetchall()
    gcounts = "".join(f'<div class="stat"><b>{len(segment_contacts(g["grp"]))}</b>{E(g["grp"])}</div>' for g in grp)
    tb = len(segment_contacts("birthday_today"))
    body = mode_banner() + f"""<div class="card"><h2>Overview</h2><div class="grid">
<div class="stat"><b>{tot}</b>Contacts</div><div class="stat"><b>{bd}</b>With birthday</div>
<div class="stat"><b>{tb}</b>Birthdays today</div>{gcounts}
<div class="stat"><b>{q}</b>Queued</div><div class="stat"><b>{s}</b>Sent</div><div class="stat"><b>{f}</b>Failed</div>
<div class="stat"><b>{oo}</b>Opted out</div><div class="stat"><b>{unread}</b>Unread replies</div></div></div>
<div class="card"><h2>Start here</h2><ol><li>Contacts - import your Google Contacts CSV.</li>
<li>Campaigns - pick a template and a segment, send now or schedule.</li>
<li>Birthdays and Festivals run automatically every morning (IST).</li></ol></div>"""
    return page("Dashboard", body, "/", ctx["user"])

def h_contacts(ctx):
    q = ctx["q"].get("q", [""])[0].strip()
    g = ctx["q"].get("g", [""])[0]
    sql, args = "SELECT * FROM contacts WHERE 1=1", []
    if q:
        sql += " AND (name LIKE ? OR phone LIKE ?)"
        args += [f"%{q}%", f"%{q}%"]
    if g:
        sql += " AND (',' || groups || ',') LIKE ?"
        args.append(f"%,{g},%")
    with db() as c:
        total = c.execute(sql.replace("SELECT *", "SELECT COUNT(*) n"), args).fetchone()["n"]
        rows = c.execute(sql + " ORDER BY name LIMIT 200", args).fetchall()
        grps = c.execute("SELECT grp FROM group_rules UNION SELECT 'Others'").fetchall()
        cnt = {x["grp"]: c.execute("SELECT COUNT(*) n FROM contacts WHERE (',' || groups || ',') LIKE ?", (f"%,{x['grp']},%",)).fetchone()["n"] for x in grps}
    opts = '<option value="">All groups</option>' + "".join(f'<option {"selected" if g == x["grp"] else ""}>{E(x["grp"])}</option>' for x in grps)
    cats = "".join(f'<tr><td><a href="/contacts?g={quote(x["grp"])}">{E(x["grp"])}</a></td><td>{cnt[x["grp"]]}</td>'
                   f'<td><a class="btn g" href="/export/contacts?g={quote(x["grp"])}">CSV</a></td></tr>' for x in grps)
    tr = "".join(f'<tr><td>{E(r["name"])}</td><td>{r["phone"]}</td><td>{r["birthday"]}</td><td>{E(r["groups"])}</td>'
                 f'<td>{"opted out" if r["optout"] else ""}</td>'
                 f'<td><form method="post" action="/contacts/optout"><input type="hidden" name="id" value="{r["id"]}">'
                 f'<button class="g">{"Opt in" if r["optout"] else "Opt out"}</button></form></td></tr>' for r in rows)
    body = f"""<div class="card"><h2>Categories</h2><table><tr><th>Category</th><th>Contacts</th><th>Download</th></tr>{cats}</table>
<p class="muted">A contact can be in several categories (e.g. a BMS-C member is also in BMS). Rules are in Settings; re-import to re-apply.</p></div>
<div class="card"><h2>Import contacts (Google Contacts CSV)</h2>
<form method="post" action="/contacts/import" enctype="multipart/form-data">
<input type="file" name="file" accept=".csv" required> <button>Import</button></form>
<p class="muted">Phones are cleaned to 91XXXXXXXXXX, duplicates merged. Categories (BMS-C, BMS, Cal-HC, DRT, Shapoorji, SP, FSEZ ...) are assigned from the name, label and organisation. Birthdays like 05/01/1950 that could be DD/MM or MM/DD are kept but not sent until you allow them (Birthdays page). Contacts with no valid mobile are skipped.</p></div>
<div class="card"><h2>Add one contact</h2><form method="post" action="/contacts/add">
<input name="name" placeholder="Name" required> <input name="phone" placeholder="Mobile" required>
<input name="birthday" placeholder="Birthday DD/MM/YYYY or MM-DD"> <input name="groups" placeholder="Groups, comma separated"> <button>Add</button></form></div>
<div class="card"><h2>Contacts ({total})</h2>
<form method="get"><input name="q" value="{E(q)}" placeholder="Search name / number"> <select name="g">{opts}</select> <button>Filter</button>
<a class="btn g" href="/export/contacts?g={quote(g)}&q={quote(q)}">Download CSV</a></form><br>
<table><tr><th>Name</th><th>Phone</th><th>Birthday</th><th>Groups</th><th></th><th></th></tr>{tr}</table>
<p class="muted">Showing up to 200. Use Download CSV for the full filtered list.</p></div>"""
    return page("Contacts", body, "/contacts", ctx["user"], ctx.get("flash", ""))

def h_templates(ctx):
    with db() as c:
        rows = c.execute("SELECT * FROM templates ORDER BY name").fetchall()
    tr = "".join(f'<tr><td>{E(r["name"])}</td><td>{r["category"]}</td><td>{E(r["lang"])}</td><td>{E(r["body"])}</td></tr>' for r in rows)
    body = f"""<div class="card"><h2>Templates</h2><p class="muted">Templates must be approved in Meta WhatsApp Manager with the same name. {{{{1}}}} = recipient's name, {{{{2}}}} = festival or extra text.</p>
<table><tr><th>Name</th><th>Category</th><th>Lang</th><th>Text</th></tr>{tr}</table></div>
<div class="card"><h2>Add / update template</h2><form method="post" action="/templates/save">
<input name="name" placeholder="template_name (lowercase_underscores)" required pattern="[a-z0-9_]+">
<select name="category"><option>MARKETING</option><option>UTILITY</option></select> <input name="lang" value="en" size="5"><br><br>
<textarea name="body" placeholder="Message text with {{{{1}}}} and {{{{2}}}}" required></textarea><br><br><button>Save</button></form></div>"""
    return page("Templates", body, "/templates", ctx["user"], ctx.get("flash", ""))

def seg_options(sel=""):
    with db() as c:
        gs = [r["grp"] for r in c.execute("SELECT grp FROM group_rules")]
    opts = [("all", "All contacts"), ("has_birthday", "Contacts with birthday"), ("birthday_today", "Birthdays today")] + [(g, g) for g in gs + ["Others"]]
    return "".join(f'<option value="{E(v)}" {"selected" if v == sel else ""}>{E(l)}</option>' for v, l in opts)

def campaign_links(cid):
    with db() as c:
        ts = [x[0] for x in c.execute("SELECT DISTINCT template FROM messages WHERE campaign_id=? ORDER BY template", (cid,))]
    if len(ts) <= 1:
        return f'<a class="btn g" href="/export/campaign?id={cid}">CSV for Meta</a>'
    return " ".join(f'<a class="btn g" href="/export/campaign?id={cid}&t={t}">CSV: {t}</a>' for t in ts)

def h_campaigns(ctx):
    with db() as c:
        rows = c.execute("""SELECT cp.*, (SELECT COUNT(*) FROM messages WHERE campaign_id=cp.id) total,
            (SELECT COUNT(*) FROM messages WHERE campaign_id=cp.id AND status='sent') sent,
            (SELECT COUNT(*) FROM messages WHERE campaign_id=cp.id AND status='failed') failed
            FROM campaigns cp ORDER BY id DESC LIMIT 100""").fetchall()
        tpl = c.execute("SELECT name FROM templates").fetchall()
    to = "".join(f"<option>{E(t['name'])}</option>" for t in tpl if not t['name'].endswith('_r'))
    tr = "".join(f'<tr><td>{r["id"]}</td><td>{E(r["name"])}</td><td>{E(r["template"])}</td><td>{E(r["segment"])}</td><td>{r["schedule_at"]}</td>'
                 f'<td>{r["status"]}</td><td>{r["total"]} / {r["sent"]} / {r["failed"]}</td>'
                 f'<td>{campaign_links(r["id"])}</td></tr>' for r in rows)
    nowv = now_ist().strftime("%Y-%m-%dT%H:%M")
    body = mode_banner() + f"""<div class="card"><h2>New campaign</h2><form method="post" action="/campaigns/new">
<input name="name" placeholder="Campaign name" required> <select name="template">{to}</select>
<select name="segment">{seg_options()}</select> <input name="var2" placeholder="{{{{2}}}} e.g. Durga Puja"><br><br>
When: <input type="datetime-local" name="when" value="{nowv}"> (IST) <button class="o">Schedule</button>
<p class="muted">Opted-out contacts are always skipped. Pick a time in the past or now to send immediately.</p></form></div>
<div class="card"><h2>Campaigns</h2><table><tr><th>#</th><th>Name</th><th>Template</th><th>Segment</th><th>When</th><th>Status</th><th>Total / sent / failed</th><th></th></tr>{tr}</table></div>"""
    return page("Campaigns", body, "/campaigns", ctx["user"], ctx.get("flash", ""))

def h_birthdays(ctx):
    with db() as c:
        rows = c.execute("SELECT * FROM contacts WHERE birthday!='' ORDER BY birthday, name").fetchall()
    td = now_ist().strftime("%m-%d")
    namb = sum(1 for r in rows if r["bconf"] == "amb")
    ton = setting("amb_birthdays") == "on"
    tr = "".join(f'<tr><td>{r["birthday"]}{" (today)" if r["birthday"] == td else ""}{" ?" if r["bconf"] == "amb" else ""}</td><td>{E(r["name"])}</td><td>{r["phone"]}</td></tr>' for r in rows[:1000])
    body = f"""<div class="card"><h2>Automatic birthday greetings</h2>
<p>Every day from {setting("birthday_hour")}:00 IST the portal sends <b>birthday_greeting</b> to everyone whose birthday is today. Change the hour in Settings.</p>
<a class="btn" href="/export/birthdays">Download birthday CSV</a></div>
<div class="card"><h2>Unclear birthdays ({namb})</h2><p>{namb} contacts have a date like 05/01/1950 that can be read as 5 Jan or 1 May. They are stored as DD/MM (Indian order) and marked ?, and are <b>{"included" if ton else "not sent"}</b> for now.</p>
<form method="post" action="/settings/save"><select name="amb_birthdays"><option value="off" {"" if ton else "selected"}>Do not send unclear birthdays</option><option value="on" {"selected" if ton else ""}>Send them (read as DD/MM)</option></select> <button>Save</button></form></div>
<div class="card"><h2>Birthdays ({len(rows)})</h2><table><tr><th>MM-DD</th><th>Name</th><th>Phone</th></tr>{tr}</table></div>"""
    return page("Birthdays", body, "/birthdays", ctx["user"])

def h_festivals(ctx):
    with db() as c:
        rows = c.execute("SELECT * FROM festivals ORDER BY fdate").fetchall()
        tpl = c.execute("SELECT name FROM templates").fetchall()
    to = "".join(f"<option>{E(t['name'])}</option>" for t in tpl if not t['name'].endswith('_r'))
    tr = "".join(f'<tr><td>{r["fdate"]}</td><td>{E(r["name"])}</td><td>{E(r["template"])}</td><td>{E(r["segment"])}</td>'
                 f'<td>{"on" if r["enabled"] else "off"}</td><td>{("every year" if r["yearly"] else "once")}{" · sent" if r["done_year"] and r["done_year"][:4] == __import__("datetime").date.today().strftime("%Y") else ""}</td>'
                 f'<td><form method="post" action="/festivals/delete"><input type="hidden" name="id" value="{r["id"]}"><button class="g">Delete</button></form></td></tr>' for r in rows)
    body = f"""<div class="card"><h2>Add festival greeting</h2><form method="post" action="/festivals/add">
<input name="name" placeholder="Festival name e.g. Durga Puja" required> <input type="date" name="fdate" required>
<select name="template">{to}</select> <select name="segment">{seg_options()}</select> <button>Add</button></form>
<p class="muted">Sent automatically on the date at {setting("festival_hour")}:00 IST. Enter dates each year (festival dates change).</p></div>
<div class="card"><h2>Festival calendar</h2><table><tr><th>Date</th><th>Festival</th><th>Template</th><th>Segment</th><th>Auto</th><th>Done</th><th></th></tr>{tr}</table></div>"""
    return page("Festivals", body, "/festivals", ctx["user"], ctx.get("flash", ""))

def h_inbox(ctx):
    with db() as c:
        rows = c.execute("SELECT * FROM inbox ORDER BY id DESC LIMIT 200").fetchall()
        c.execute("UPDATE inbox SET seen=1 WHERE direction='in'")
    tr = "".join(f'<tr><td>{r["at"]}</td><td>{E(r["name"] or "")}</td><td>{r["phone"]}</td><td>{r["direction"]}</td><td>{E(r["body"])}</td></tr>' for r in rows)
    wh = f"https://social.kclegal.us/webhook  (verify token: {setting('verify_token')})"
    body = f"""<div class="card"><h2>Received messages</h2>
<p class="muted">Replies arrive here once the WhatsApp Cloud API webhook is connected: {E(wh)}. A reply of STOP from a contact marks them as opted out automatically.</p>
<table><tr><th>When</th><th>Name</th><th>Phone</th><th>Dir</th><th>Message</th></tr>{tr}</table></div>"""
    return page("Inbox", body, "/inbox", ctx["user"])

def h_log(ctx):
    st = ctx["q"].get("s", [""])[0]
    with db() as c:
        rows = c.execute("SELECT * FROM messages" + (" WHERE status=?" if st else "") + " ORDER BY id DESC LIMIT 300", ([st] if st else [])).fetchall()
        au = c.execute("SELECT * FROM audit ORDER BY id DESC LIMIT 30").fetchall()
    tr = "".join(f'<tr><td>{r["at"]}</td><td>{E(r["name"])}</td><td>{r["phone"]}</td><td>{E(r["template"])}</td><td>{r["status"]}</td><td>{E(r["error"] or "")}</td></tr>' for r in rows)
    ar = "".join(f'<tr><td>{a["at"]}</td><td>{E(a["who"])}</td><td>{E(a["what"])}</td></tr>' for a in au)
    body = f"""<div class="card"><h2>Message log</h2><a class="btn g" href="/log">All</a> <a class="btn g" href="/log?s=queued">Queued</a>
<a class="btn g" href="/log?s=sent">Sent</a> <a class="btn g" href="/log?s=failed">Failed</a><br><br>
<table><tr><th>When</th><th>Name</th><th>Phone</th><th>Template</th><th>Status</th><th>Error</th></tr>{tr}</table></div>
<div class="card"><h2>Activity</h2><table><tr><th>When</th><th>Who</th><th>What</th></tr>{ar}</table></div>"""
    return page("Log", body, "/log", ctx["user"])

def h_settings(ctx):
    s = {k: setting(k) for k in ("driver", "phone_number_id", "token", "verify_token", "birthday_hour", "festival_hour", "per_minute", "api_version")}
    with db() as c:
        rules = c.execute("SELECT * FROM group_rules").fetchall()
    rr = "".join(f'<tr><td>{E(r["grp"])}</td><td>{E(r["pattern"])}</td><td><form method="post" action="/settings/rule_delete"><input type="hidden" name="id" value="{r["id"]}"><button class="g">Delete</button></form></td></tr>' for r in rules)
    tok = "set" if s["token"] else "not set"
    gconn = "connected" if setting("g_refresh_token") else "not connected"
    gcard = f'''<div class="card"><h2>Google Contacts sync</h2><p class="muted">Pulls names, mobile numbers, birthdays (with year) and labels from your Google Contacts automatically every 3 hours. Status: <b>{gconn}</b>. Last sync: {E(setting("g_last_result") or "never")}</p>
<form method="post" action="/google/save">Client ID: <input name="g_client_id" value="{E(setting("g_client_id"))}" size="50"><br><br>
Client secret ({"set" if setting("g_client_secret") else "not set"}): <input name="g_client_secret" type="password" placeholder="leave empty to keep current" size="40"><br><br>
<button class="o">Save</button></form><br>
<a class="btn" href="/google/connect">Connect Google Contacts</a> &nbsp;
<form method="post" action="/google/sync" style="display:inline"><button class="g">Sync now</button></form></div>'''
    body = f"""<div class="card"><h2>WhatsApp sending</h2><form method="post" action="/settings/save">
Driver: <select name="driver"><option value="export" {"selected" if s["driver"] == "export" else ""}>Export CSV (Meta Message campaigns)</option>
<option value="meta" {"selected" if s["driver"] == "meta" else ""}>WhatsApp Cloud API (direct)</option></select><br><br>
Phone number ID: <input name="phone_number_id" value="{E(s['phone_number_id'])}" size="22"><br><br>
Access token ({tok}): <input name="token" placeholder="leave empty to keep current" size="40" type="password"><br><br>
API version: <input name="api_version" value="{E(s['api_version'])}" size="6"> Messages per minute: <input name="per_minute" value="{E(s['per_minute'])}" size="4"><br><br>
Birthday hour (IST): <input name="birthday_hour" value="{E(s['birthday_hour'])}" size="3"> Festival hour (IST): <input name="festival_hour" value="{E(s['festival_hour'])}" size="3"><br><br>
Webhook verify token: <code>{E(s['verify_token'])}</code> &nbsp; URL: <code>https://social.kclegal.us/webhook</code><br><br><button class="o">Save</button></form></div>
{gcard}<div class="card"><h2>Group rules</h2><p class="muted">A contact joins a group when its name or label matches the pattern (regular expression, case-insensitive). Re-import to apply to old contacts.</p>
<table><tr><th>Group</th><th>Pattern</th><th></th></tr>{rr}</table><br>
<form method="post" action="/settings/rule_add"><input name="grp" placeholder="Group name" required> <input name="pattern" placeholder="regex e.g. kc-?client" required> <button>Add rule</button></form></div>
<div class="card"><h2>Change password</h2><form method="post" action="/settings/password"><input type="password" name="pw" placeholder="New password (8+ chars)" required minlength="8"> <button>Change</button></form></div>"""
    return page("Settings", body, "/settings", ctx["user"], ctx.get("flash", ""))

# ---------- POST actions ----------
def p_import(ctx):
    raw = ctx["files"].get("file", b"")
    text = raw.decode("utf-8-sig", errors="replace")
    a, u, s = import_csv(text)
    audit(ctx["user"], f"import: {a} added, {u} updated, {s} skipped")
    return f"Imported: {a} added, {u} updated, {s} skipped (no valid mobile).", "/contacts"

def p_contact_add(ctx):
    f = ctx["form"]
    ph = normalize_phone(f.get("phone", ""))
    if not ph:
        return "Invalid mobile number.", "/contacts"
    with LOCK, db() as c:
        c.execute("INSERT OR REPLACE INTO contacts(name,phone,birthday,groups,source,created) VALUES(?,?,?,?,?,?)",
                  (f.get("name", "").strip(), ph, parse_birthday(f.get("birthday", "")) or (f.get("birthday", "") if re.match(r"^\d\d-\d\d$", f.get("birthday", "")) else ""),
                   ",".join(x.strip() for x in f.get("groups", "").split(",") if x.strip()), "manual", now_ist().isoformat(timespec="seconds")))
    return "Contact saved.", "/contacts"

def p_optout(ctx):
    with LOCK, db() as c:
        c.execute("UPDATE contacts SET optout=1-optout WHERE id=?", (ctx["form"].get("id"),))
    return "Updated.", "/contacts"

def p_tpl_save(ctx):
    f = ctx["form"]
    with LOCK, db() as c:
        c.execute("INSERT INTO templates(name,category,lang,body) VALUES(?,?,?,?) ON CONFLICT(name) DO UPDATE SET category=excluded.category, lang=excluded.lang, body=excluded.body",
                  (f["name"], f.get("category", "MARKETING"), f.get("lang", "en"), f["body"]))
    return "Template saved. Make sure the same name is approved in WhatsApp Manager.", "/templates"

def p_campaign_new(ctx):
    f = ctx["form"]
    try:
        when = datetime.strptime(f["when"], "%Y-%m-%dT%H:%M").replace(tzinfo=IST)
    except Exception:
        when = now_ist()
    with LOCK, db() as c:
        c.execute("INSERT INTO campaigns(name,template,segment,var2,schedule_at,status,created) VALUES(?,?,?,?,?,?,?)",
                  (f["name"], f["template"], f["segment"], f.get("var2", ""), when.isoformat(timespec="seconds"), "scheduled", now_ist().isoformat(timespec="seconds")))
    audit(ctx["user"], f"campaign {f['name']} scheduled {when:%Y-%m-%d %H:%M}")
    return "Campaign scheduled.", "/campaigns"

def p_fest_add(ctx):
    f = ctx["form"]
    with LOCK, db() as c:
        c.execute("INSERT INTO festivals(name,fdate,template,segment) VALUES(?,?,?,?)", (f["name"], f["fdate"], f["template"], f["segment"]))
    return "Festival added.", "/festivals"

def p_fest_del(ctx):
    with LOCK, db() as c:
        c.execute("DELETE FROM festivals WHERE id=?", (ctx["form"].get("id"),))
    return "Deleted.", "/festivals"

def p_settings(ctx):
    f = ctx["form"]
    for k in ("driver", "phone_number_id", "api_version", "per_minute", "birthday_hour", "festival_hour", "amb_birthdays", "unknown_age"):
        if k in f and f[k] != "":
            set_setting(k, f[k])
    if f.get("token"):
        set_setting("token", f["token"])
    audit(ctx["user"], "settings changed")
    return "Settings saved.", "/settings"

def p_rule_add(ctx):
    f = ctx["form"]
    try:
        re.compile(f["pattern"])
    except re.error:
        return "Invalid pattern.", "/settings"
    with LOCK, db() as c:
        c.execute("INSERT OR REPLACE INTO group_rules(grp,pattern) VALUES(?,?)", (f["grp"], f["pattern"]))
    return "Rule saved.", "/settings"

def p_rule_del(ctx):
    with LOCK, db() as c:
        c.execute("DELETE FROM group_rules WHERE id=?", (ctx["form"].get("id"),))
    return "Rule deleted.", "/settings"

def p_password(ctx):
    pw = ctx["form"].get("pw", "")
    if len(pw) < 8:
        return "Password too short.", "/settings"
    salt = secrets.token_hex(8)
    with LOCK, db() as c:
        c.execute("UPDATE users SET salt=?, pw=? WHERE username=?", (salt, hash_pw(pw, salt), ctx["user"]))
    return "Password changed.", "/settings"

def p_gsave(ctx):
    f = ctx["form"]
    if f.get("g_client_id"):
        set_setting("g_client_id", f["g_client_id"].strip())
    if f.get("g_client_secret"):
        set_setting("g_client_secret", f["g_client_secret"].strip())
    audit(ctx["user"], "google client saved")
    return "Google client saved. Now press Connect Google Contacts.", "/settings"

def p_gsync(ctx):
    if not setting("g_refresh_token"):
        return "Connect Google Contacts first.", "/settings"
    threading.Thread(target=_gsync_bg, daemon=True).start()
    return "Sync started - refresh Settings in a minute for the result.", "/settings"

POST = {"/google/save": p_gsave, "/google/sync": p_gsync, "/contacts/import": p_import, "/contacts/add": p_contact_add, "/contacts/optout": p_optout, "/templates/save": p_tpl_save,
        "/campaigns/new": p_campaign_new, "/festivals/add": p_fest_add, "/festivals/delete": p_fest_del, "/settings/save": p_settings,
        "/settings/rule_add": p_rule_add, "/settings/rule_delete": p_rule_del, "/settings/password": p_password}
GET = {"/": h_dashboard, "/contacts": h_contacts, "/templates": h_templates, "/campaigns": h_campaigns, "/birthdays": h_birthdays,
       "/festivals": h_festivals, "/inbox": h_inbox, "/log": h_log, "/settings": h_settings}

def csv_response(rows, header):
    out = io.StringIO()
    w = csv.writer(out)
    w.writerow(header)
    w.writerows(rows)
    return out.getvalue().encode("utf-8-sig")

def multipart(body, ctype):
    m = re.search(r"boundary=(.+)", ctype)
    b = m.group(1).strip('"').encode()
    form, files = {}, {}
    for part in body.split(b"--" + b)[1:-1]:
        head, _, data = part.lstrip(b"\r\n").partition(b"\r\n\r\n")
        data = data.rsplit(b"\r\n", 1)[0]
        nm = re.search(rb'name="([^"]*)"', head)
        fn = re.search(rb'filename="([^"]*)"', head)
        if nm and fn:
            files[nm.group(1).decode()] = data
        elif nm:
            form[nm.group(1).decode()] = data.decode("utf-8", "replace")
    return form, files

class H(BaseHTTPRequestHandler):
    server_version = "KCSocial"
    def log_message(self, *a):
        pass

    def user(self):
        ck = self.headers.get("Cookie", "")
        m = re.search(r"ks=([^;]+)", ck)
        return check_cookie(m.group(1)) if m else None

    def send(self, code, body, ctype="text/html; charset=utf-8", extra=None):
        if isinstance(body, str):
            body = body.encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("X-Content-Type-Options", "nosniff")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def redirect(self, to, cookie=None):
        self.send_response(303)
        self.send_header("Location", to)
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.end_headers()

    def login_page(self, msg="", setup=False):
        t = "Create admin account" if setup else "Sign in"
        self.send(200, f"""<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" content="#0b2a5b"><style>{CSS}</style>
<main style="max-width:340px"><div class="card"><h2>KC LEGAL Social - {t}</h2><p style="color:#b00">{E(msg)}</p>
<form method="post" action="/login"><input name="u" placeholder="Username" required style="width:100%"><br><br>
<input name="p" type="password" placeholder="Password" required style="width:100%"><br><br><button>{t}</button></form></div></main>""")

    def do_GET(self):
        u = urlparse(self.path)
        if u.path == "/webhook":
            q = parse_qs(u.query)
            if q.get("hub.verify_token", [""])[0] == setting("verify_token"):
                return self.send(200, q.get("hub.challenge", [""])[0], "text/plain")
            return self.send(403, "forbidden", "text/plain")
        if u.path == "/manifest.webmanifest":
            return self.send(200, MANIFEST, "application/manifest+json")
        if u.path == "/sw.js":
            return self.send(200, SW, "application/javascript", {"Service-Worker-Allowed": "/"})
        if u.path in ("/icon-192.png", "/icon-512.png"):
            sz = 192 if "192" in u.path else 512
            if sz not in ICONS:
                ICONS[sz] = make_icon(sz)
            return self.send(200, ICONS[sz], "image/png", {"Cache-Control": "public, max-age=86400"})
        if u.path == "/healthz":
            return self.send(200, "ok", "text/plain")
        if u.path == "/login":
            with db() as c:
                has = c.execute("SELECT COUNT(*) n FROM users").fetchone()["n"]
            return self.login_page(setup=not has)
        if u.path == "/logout":
            return self.redirect("/login", "ks=; Path=/; Max-Age=0")
        user = self.user()
        if not user:
            return self.redirect("/login")
        ctx = {"user": user, "q": parse_qs(u.query)}
        if u.path == "/google/connect":
            if not (setting("g_client_id") and setting("g_client_secret")):
                return self.redirect("/settings?m=" + quote("Save the Google client ID and secret first."))
            return self.redirect(g_auth_url(user))
        if u.path == "/google/callback":
            try:
                msg = g_callback(ctx["q"], user)
            except Exception as e:
                msg = "Google connect failed: " + str(e)[:150]
            return self.redirect("/settings?m=" + quote(msg))
        if u.path.startswith("/export/"):
            return self.export(u.path, ctx["q"])
        fn = GET.get(u.path)
        if not fn:
            return self.send(404, "Not found", "text/plain")
        fl = ctx["q"].get("m", [""])[0]
        ctx["flash"] = fl
        self.send(200, fn(ctx))

    def export(self, path, q):
        if path == "/export/contacts":
            sql, args = "SELECT * FROM contacts WHERE optout=0", []
            g = q.get("g", [""])[0]
            s = q.get("q", [""])[0]
            if g:
                sql += " AND (',' || groups || ',') LIKE ?"
                args.append(f"%,{g},%")
            if s:
                sql += " AND (name LIKE ? OR phone LIKE ?)"
                args += [f"%{s}%", f"%{s}%"]
            with db() as c:
                rows = [(r["name"], r["phone"], r["birthday"], r["groups"], first_name(r["name"]) or "Sir/Madam") for r in c.execute(sql + " ORDER BY name", args)]
            data = csv_response(rows, ["Name", "Phone", "Birthday(MM-DD)", "Groups", "Greeting name"])
            fname = "contacts.csv"
        elif path == "/export/birthdays":
            with db() as c:
                rows = [(r["name"], r["phone"], r["birthday"], first_name(r["name"]) or "Sir/Madam", "unclear" if r["bconf"] == "amb" else "sure") for r in c.execute("SELECT * FROM contacts WHERE birthday!='' AND optout=0 ORDER BY birthday")]
            data = csv_response(rows, ["Name", "Phone", "Birthday(MM-DD)", "Greeting name", "Date certainty"])
            fname = "birthdays.csv"
        elif path == "/export/campaign":
            cid = q.get("id", ["0"])[0]
            with db() as c:
                cp = c.execute("SELECT * FROM campaigns WHERE id=?", (cid,)).fetchone()
                if cp and not c.execute("SELECT 1 FROM messages WHERE campaign_id=?", (cid,)).fetchone():
                    pass
                tq = q.get("t", [""])[0]
                rows = [(r["phone"], r["var1"], r["var2"]) for r in c.execute("SELECT * FROM messages WHERE campaign_id=?" + (" AND template=?" if tq else ""), (cid, tq) if tq else (cid,))]
            data = csv_response(rows, ["phone", "name ({{1}})", "extra ({{2}})"])
            fname = f"campaign_{cid}{'_' + tq if tq else ''}.csv"
        else:
            return self.send(404, "Not found", "text/plain")
        self.send(200, data, "text/csv; charset=utf-8", {"Content-Disposition": f'attachment; filename="{fname}"'})

    def do_POST(self):
        u = urlparse(self.path)
        n = int(self.headers.get("Content-Length") or 0)
        if n > 60_000_000:
            return self.send(413, "Too large", "text/plain")
        body = self.rfile.read(n)
        if u.path == "/webhook":
            return self.webhook(body)
        if u.path == "/login":
            f = {k: v[0] for k, v in parse_qs(body.decode()).items()}
            with db() as c:
                has = c.execute("SELECT COUNT(*) n FROM users").fetchone()["n"]
                if not has:
                    if len(f.get("p", "")) < 8:
                        return self.login_page("Password must be 8+ characters.", True)
                    salt = secrets.token_hex(8)
                    with LOCK:
                        c.execute("INSERT INTO users(username,salt,pw) VALUES(?,?,?)", (f["u"], salt, hash_pw(f["p"], salt)))
                        c.commit()
                    return self.redirect("/", f"ks={make_cookie(f['u'])}; Path=/; HttpOnly; SameSite=Lax{SEC}; Max-Age=604800")
                r = c.execute("SELECT * FROM users WHERE username=?", (f.get("u", ""),)).fetchone()
            time.sleep(0.4)
            if r and hmac.compare_digest(r["pw"], hash_pw(f.get("p", ""), r["salt"])):
                audit(f["u"], "login")
                return self.redirect("/", f"ks={make_cookie(f['u'])}; Path=/; HttpOnly; SameSite=Lax{SEC}; Max-Age=604800")
            return self.login_page("Wrong username or password.")
        user = self.user()
        if not user:
            return self.redirect("/login")
        fn = POST.get(u.path)
        if not fn:
            return self.send(404, "Not found", "text/plain")
        ct = self.headers.get("Content-Type", "")
        if ct.startswith("multipart/"):
            form, files = multipart(body, ct)
        else:
            form, files = {k: v[0] for k, v in parse_qs(body.decode("utf-8", "replace")).items()}, {}
        msg, to = fn({"user": user, "form": form, "files": files})
        self.redirect(f"{to}?m={quote(msg)}")

    def webhook(self, body):
        try:
            data = json.loads(body)
            for ent in data.get("entry", []):
                for ch in ent.get("changes", []):
                    v = ch.get("value", {})
                    names = {c.get("wa_id"): c.get("profile", {}).get("name", "") for c in v.get("contacts", [])}
                    for m in v.get("messages", []):
                        txt = (m.get("text") or {}).get("body") or m.get("type", "")
                        ph = m.get("from", "")
                        with LOCK, db() as c:
                            c.execute("INSERT INTO inbox(phone,name,body,direction,at) VALUES(?,?,?,?,?)",
                                      (ph, names.get(ph, ""), txt, "in", now_ist().isoformat(timespec="seconds")))
                            if txt.strip().upper() in ("STOP", "UNSUBSCRIBE"):
                                c.execute("UPDATE contacts SET optout=1 WHERE phone=?", (ph,))
                    for st in v.get("statuses", []):
                        status = st.get("status")
                        if status in ("delivered", "read", "failed"):
                            with LOCK, db() as c:
                                c.execute("UPDATE messages SET status=? WHERE wa_id=? AND status IN ('sent','delivered')",
                                          (status, st.get("id")))
        except Exception as e:
            audit("webhook", f"error {e}")
        self.send(200, "ok", "text/plain")

def main():
    init()
    threading.Thread(target=scheduler, daemon=True).start()
    port = int(os.environ.get("PORT", "8090"))
    ThreadingHTTPServer(("0.0.0.0", port), H).serve_forever()

if __name__ == "__main__":
    main()
