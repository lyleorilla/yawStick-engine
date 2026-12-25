#!/usr/bin/env python3
"""python check_script.py story.txt  ->  checks the script, writes story.voices.tsv"""
import re, sys, pathlib

NAMES = "narrator red blue purple karne isda gulay nena pedro anghel demonyo".split()
MAIN = NAMES[1:4]
SCENES = "studio house playground church grocery market school heaven".split()
SEATS = "tatay nanay lolo lola ate kuya bunso bisita".split()
NAME = "|".join(NAMES[1:])
CAMERA = rf"(wide|table|pan|orbit|pull|shake|(closeup|push) ({NAME})|(forward|back|left|right|up|down) [\d.]+|around -?[\d.]+)( over [\d.]+s)?"

def check(text):
    errors, voices, files, scene = [], [], set(), "studio"
    for n, row in enumerate(text.splitlines(), 1):
        row = row.strip()
        if not row or row.startswith("#"):
            continue
        key, sep, val = row.partition(":")
        key, val = key.strip().lower(), val.strip()
        low, ok = val.lower(), bool(sep and val)
        if not ok: pass
        elif key == "scene":
            ok = low in SCENES
            if ok: scene = low
        elif key == "time": ok = low in ("day", "afternoon", "night")
        elif key == "camera": ok = bool(re.fullmatch(CAMERA, low))
        elif key == "wait": ok = bool(re.fullmatch(r"\d+(\.\d+)?", low))
        elif key not in NAMES: ok = False
        elif low.startswith("(audio"):
            m = re.fullmatch(r"\(audio\s+([\w-]+\.wav)\)\s*(.+)", val, re.I)
            ok = bool(m) and m[1].lower() not in files
            if ok:
                files.add(m[1].lower())
                voices.append((m[1], key, m[2]))
        elif val.startswith("(") and val.endswith(")"):
            a = low[1:-1]
            ok = key in MAIN and bool(re.fullmatch(
                rf"stand|sit( ({'|'.join(SEATS)}))?|walk (left|right|center|front|back)|neutral|happy|angry|surprised|idle|wave|point", a))
            if ok and a.startswith("sit"):
                ok = scene == "house" if " " in a else scene in ("house", "playground", "church", "school", "market")
        if not ok:
            errors.append(f"line {n}: {row}")
    return errors, voices

if __name__ == "__main__":
    path = pathlib.Path(sys.argv[1])
    errors, voices = check(path.read_text(encoding="utf-8-sig"))
    if errors:
        print("Fix these lines:", *errors, sep="\n")
        sys.exit(1)
    out = path.with_suffix(".voices.tsv")
    out.write_text("".join("\t".join(v) + "\n" for v in voices), encoding="utf-8")
    print(f"OK. {len(voices)} voice lines listed in {out}")
