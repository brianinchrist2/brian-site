#!/usr/bin/env python3
"""Single-request zh->en translation with cache (gtx ignores multiple q params)."""
import json, time, urllib.parse, urllib.request, pathlib

CACHE = pathlib.Path("/tmp/en_translation_review/fix/mt_cache.json")

def load_cache():
    if CACHE.exists():
        return json.loads(CACHE.read_text(encoding="utf-8"))
    return {}

def save_cache(c):
    CACHE.write_text(json.dumps(c, ensure_ascii=False, indent=1), encoding="utf-8")

def tr_one(t, retries=4):
    url = "https://translate.googleapis.com/translate_a/single?client=gtx&sl=zh-CN&tl=en&dt=t&q=" + urllib.parse.quote(t)
    for att in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=25) as r:
                data = json.loads(r.read().decode("utf-8"))
            return "".join(x[0] for x in data[0] if x and x[0])
        except Exception as e:
            print(f"  retry {att} for {t[:24]!r}: {e}", flush=True)
            time.sleep(2 + att)
    return None

def tr_list(texts):
    cache = load_cache()
    out = []
    for i, t in enumerate(texts):
        if t in cache:
            out.append(cache[t])
            continue
        r = tr_one(t)
        if r is None:
            print(f"FAILED: {t!r}", flush=True)
            r = t  # placeholder, fix manually
        cache[t] = r
        out.append(r)
        if (i + 1) % 10 == 0:
            save_cache(cache)
            print(f"  ...{i+1}/{len(texts)}", flush=True)
        time.sleep(0.3)
    save_cache(cache)
    return out
