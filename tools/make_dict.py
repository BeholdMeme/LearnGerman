"""Builds the German pronunciation dictionary: word -> English-letter respelling with the stressed
syllable in CAPITALS (e.g. bahnhof -> BAHN-hohf), using espeak-ng's German pronunciations.
usage: python make_dict.py WORDLIST [EXTRA_WORDS_FILE ...] OUT.tsv
WORDLIST: one word per line (first column). Needs the espeak-ng program."""
import re
import subprocess
import sys

# IPA (as espeak-ng prints it for German) -> English-friendly spelling
VOWELS = [  # longest first
    ("aɪ", "ai"), ("aʊ", "ow"), ("ɔø", "oy"), ("ɔʏ", "oy"), ("ɛɪ", "ay"), ("eɪ", "ay"), ("oʊ", "oh"), ("əʊ", "oh"),
    ("aː", "ah"), ("ɑː", "ah"), ("eː", "ay"), ("ɛː", "eh"), ("iː", "ee"), ("oː", "oh"), ("uː", "oo"),
    ("yː", "ew"), ("øː", "ur"), ("ɜː", "ur"), ("ɔː", "aw"),
    ("a", "ah"), ("ɑ", "ah"), ("e", "ay"), ("ɛ", "eh"), ("i", "ee"), ("ɪ", "i"), ("o", "oh"), ("ɔ", "o"),
    ("u", "oo"), ("ʊ", "u"), ("y", "ew"), ("ʏ", "ew"), ("ø", "ur"), ("œ", "ur"), ("ə", "uh"), ("ɜ", "uh"),
    ("ɐ", "uh"), ("ʌ", "uh"), ("ɒ", "o"), ("æ", "a"),
]
CONS = [
    ("tʃ", "ch"), ("dʒ", "j"), ("ts", "ts"), ("pf", "pf"),
    ("ʃ", "sh"), ("ʒ", "zh"), ("ç", "kh"), ("x", "kh"), ("ŋ", "ng"), ("j", "y"), ("ɡ", "g"), ("g", "g"),
    ("ɾ", "r"), ("r", "r"), ("ɹ", "r"), ("ʁ", "r"), ("θ", "th"), ("ð", "th"), ("w", "w"),
    ("b", "b"), ("d", "d"), ("f", "f"), ("h", "h"), ("k", "k"), ("l", "l"), ("m", "m"), ("n", "n"),
    ("p", "p"), ("s", "s"), ("t", "t"), ("v", "v"), ("z", "z"),
]
TOKENS = sorted([(k, v, True) for k, v in VOWELS] + [(k, v, False) for k, v in CONS], key=lambda x: -len(x[0]))
# consonant groups that can start a German syllable (so they move together to the next syllable)
ONSETS = {"sh t", "sh p", "sh t r", "sh p r", "sh p l", "p r", "b r", "t r", "d r", "k r", "g r", "f r", "p l",
          "b l", "k l", "g l", "f l", "sh r", "sh l", "sh n", "sh m", "sh v", "k v", "ts v", "pf l", "pf r", "s t",
          "s p", "s k"}


def tokens(ipa):
    out, i, stress = [], 0, False
    while i < len(ipa):
        c = ipa[i]
        if c == "ˈ":
            stress = True; i += 1; continue
        if c in "ˌ ʔ-":
            i += 1; continue
        for k, v, vowel in TOKENS:
            if ipa.startswith(k, i):
                out.append((v, vowel, stress and vowel))
                if vowel:
                    stress = False
                i += len(k)
                break
        else:
            return None   # unknown symbol: skip the word
    return out


def respell(ipa):
    toks = tokens(ipa)
    if not toks:
        return None
    nuclei = [i for i, t in enumerate(toks) if t[1]]
    if not nuclei:
        return None
    syls, start = [], 0
    for n, i in enumerate(nuclei):
        if n + 1 < len(nuclei):
            j = nuclei[n + 1]
            cons = toks[i + 1:j]
            # largest valid onset moves to the next syllable
            k = len(cons)
            take = 0
            for size in range(min(3, k), 0, -1):
                if size == 1 or " ".join(t[0] for t in cons[k - size:]) in ONSETS:
                    take = size
                    break
            end = j - take
        else:
            end = len(toks)
        syls.append(toks[start:end])
        start = end
    words = []
    many = len(syls) > 1
    for s in syls:
        text = "".join(t[0] for t in s)
        if many and any(t[2] for t in s):
            text = text.upper()
        words.append(text)
    return "-".join(words)


def espeak(words):
    out = subprocess.run(["espeak-ng", "-v", "de", "-q", "--ipa"], input="\n".join(w + "." for w in words),
                         capture_output=True, text=True, check=True).stdout.splitlines()
    return out


def main():
    *inputs, dest = sys.argv[1:]
    words = []
    seen = set()
    for path in inputs:
        for line in open(path, encoding="utf-8"):
            w = line.split()[0].strip().lower() if line.strip() else ""
            if re.fullmatch(r"[a-zäöüß]+", w) and w not in seen:
                seen.add(w)
                words.append(w)
    result = {}
    for i in range(0, len(words), 5000):
        chunk = words[i:i + 5000]
        ipa = espeak(chunk)
        if len(ipa) != len(chunk):
            # fall back to one call per word if lines did not line up
            ipa = [espeak([w])[0] if espeak([w]) else "" for w in chunk]
        for w, p in zip(chunk, ipa):
            p = p.strip()
            if not p or "(" in p or "?" in p or any(ch.isdigit() for ch in p):
                continue
            if w.startswith("entsch") or w.startswith("untsch"):
                p = p.replace("tʃ", "t ʃ", 1)   # ent-schuldigung, not en-tschuldigung
            r = respell(p)
            if r:
                result[w] = r
    with open(dest, "w", encoding="utf-8") as f:
        for w in sorted(result):
            f.write("%s\t%s\n" % (w, result[w]))
    print("pronunciations:", len(result), "of", len(words))


if __name__ == "__main__":
    main()
