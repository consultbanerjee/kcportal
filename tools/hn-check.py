# One-off (owner 11.12.2026): automatic checks for tools/hn-trial.js output. python3 tools/hn-check.py in.json out.json
import json, re, sys
d = json.load(open(sys.argv[1]))

def words(s): return re.findall(r"[A-Za-z0-9]+", s or "")

def norm(s): return re.sub(r"[^a-z0-9]+", " ", (s or "").lower()).strip()

def paras_cited(h):
    out = []
    for grp in re.findall(r"\[([0-9,\-– ]+)\]", h or ""):
        for part in re.split(r"[, ]+", grp):
            if not part: continue
            m = re.match(r"(\d+)\s*[-–]\s*(\d+)", part)
            if m: out += list(range(int(m.group(1)), int(m.group(2)) + 1))
            elif part.isdigit(): out.append(int(part))
    return out

def max_para(body):
    nums = [int(x) for x in re.findall(r"(?m)^\s*\(?(\d{1,3})[.)]\s", body)]
    nums += [int(x) for x in re.findall(r"(?m)^\s*\[(\d{1,3})\]", body)]
    return max(nums) if nums else 0

def para_text(body, n):
    m = re.search(r"(?m)^\s*\[?\(?%d[.)\]]\s" % n, body)
    if not m: return None
    return re.sub(r"\s+", " ", body[m.end():m.end()+260])

def cit_in_body(c, nb):
    toks = norm(c).split()
    if not toks: return True
    return " ".join(toks) in nb

def house(h):
    return {"catch_dash": " - " in (h or "").split("Held:")[0], "held": "Held:" in (h or ""), "paras": bool(re.search(r"\[\d", h or ""))}

res = []
for it in d["items"]:
    body = it.get("body") or ""; nb = " " + norm(body) + " "; mp = max_para(body)
    row = {"id": it["folder"] + "/" + it["id"], "kind": it["kind"], "len": it["len"], "err": it.get("err"), "has_official": it.get("has_official")}
    for who in ("claude", "gemini"):
        j = it.get(who)
        if not j: row[who] = None; continue
        h = j.get("headnote", ""); pc = paras_cited(h)
        bad_cit = [p for p in (j.get("precedents") or []) if isinstance(p, dict) and p.get("citation") and not cit_in_body(p["citation"], nb)]
        bad_name = [p.get("name") for p in (j.get("precedents") or []) if isinstance(p, dict) and p.get("name") and norm(p["name"]).split()[:2] and " ".join(norm(p["name"]).split()[:2]) not in nb]
        row[who] = {"words": len(words(h)), "house": house(h), "paras": pc, "max_para": mp, "paras_out_of_range": [p for p in pc if mp and p > mp],
                    "n_prec": len(j.get("precedents") or []), "cit_not_in_text": [p.get("citation") for p in bad_cit], "names_not_in_text": bad_name,
                    "date": j.get("date_of_judgment"), "case_number": j.get("case_number"), "author": j.get("author"), "bench": j.get("bench"),
                    "result": (j.get("result") or "")[:120], "statutes": [s.get("name") for s in (j.get("statutes") or []) if isinstance(s, dict)],
                    "copy": it.get("copy_" + who), "headnote": h,
                    "precedents": j.get("precedents"), "appellants": j.get("appellants"), "respondents": j.get("respondents"),
                    "para_snips": {str(p): para_text(body, p) for p in sorted(set(pc))[:12]}}
    row["stored"] = {"date": it.get("date"), "case_no": it.get("case_no"), "judge": it.get("judge"), "title": it.get("title")}
    res.append(row)
json.dump(res, open(sys.argv[2], "w"), ensure_ascii=False)
