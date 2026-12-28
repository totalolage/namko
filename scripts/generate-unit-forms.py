# /// script
# requires-python = ">=3.12,<3.13"
# dependencies = ["ufal.morphodita==1.11.3.3"]
# ///
"""Generate packages/core/src/morfflex.json. Offline; see docs/unit-forms.md."""

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import zipfile
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ASSET = ROOT / "packages/core/src/morfflex.json"
CACHE = Path.home() / ".cache/namko-morph"

MODEL_SHA256 = "66fa5e9529f94b167310f80b5102e222e59e16eec9fe5f8977a5a9d5534ae0bc"
NOUNS_SHA256 = "7a908d3b272ff069b69a28121edaabf2ab0cf3d915289e8d23f546783094b38e"
DICTIONARY = "czech-morfflex2.0-pdtc1.0-220710/czech-morfflex2.0-220710.dict"

NOUN_ROW = r"\tNN[IFN]S1-----A----\t"
NOUN_TAGS = "NN???-----A----"
NO_GUESSER = 0
SLOTS = ("S1", "P1", "P2", "S2")
EMPTY_STEM = "-"
WORD = re.compile(r"[a-záčďéěíňóřšťúůýž]+")

# MorfFlex marks regular derivations, such as rychlost_^(*3ý) and krájení_^(*3et). Quality nouns
# in -ost and verbal nouns in -ní and -tí are most of the dictionary and almost never units.
DERIVED = re.compile(r"\(\*\d*\w*\)")
DERIVED_ENDINGS = ("ost", "ní", "tí")
DERIVED_UNITS = {"balení"}

EXPECTED = (
    ("balení", "balení", "balení", "balení"),
    ("balík", "balíky", "balíků", "balíku"),
    ("bochník", "bochníky", "bochníků", "bochníku"),
    ("gram", "gramy", "gramů", "gramu"),
    ("hrnec", "hrnce", "hrnců", "hrnce"),
    ("hrst", "hrsti", "hrstí", "hrsti"),
    ("konzerva", "konzervy", "konzerv", "konzervy"),
    ("kuře", "kuřata", "kuřat", "kuřete"),
    ("kus", "kusy", "kusů", "kusu"),
    ("lahev", "lahve", "lahví", "lahve"),
    ("láhev", "láhve", "láhví", "láhve"),
    ("lžička", "lžičky", "lžiček", "lžičky"),
    ("lžíce", "lžíce", "lžic", "lžíce"),
    ("pytel", "pytle", "pytlů", "pytle"),
    ("sáček", "sáčky", "sáčků", "sáčku"),
    ("sklenice", "sklenice", "sklenic", "sklenice"),
    ("stehno", "stehna", "stehen", "stehna"),
    ("stroužek", "stroužky", "stroužků", "stroužku"),
    ("vejce", "vejce", "vajec", "vejce"),
)


def verify(path, expected):
    with path.open("rb") as file:
        actual = hashlib.file_digest(file, "sha256").hexdigest()
    if actual != expected:
        sys.exit(f"{path}: expected sha256 {expected}, got {actual}")


def load_morpho(model):
    from ufal.morphodita import Morpho

    with tempfile.TemporaryDirectory() as directory, zipfile.ZipFile(model) as archive:
        morpho = Morpho.load(archive.extract(DICTIONARY, directory))
    if morpho is None:
        sys.exit(f"cannot load {DICTIONARY}")
    return morpho


def is_regular_derivation(word, lemma):
    return word.endswith(DERIVED_ENDINGS) and DERIVED.search(lemma) is not None


def read_lemmas(nouns, morpho):
    """Raw lemmas of inanimate, feminine and neuter nouns with a nominative singular."""
    xz = subprocess.Popen(["xz", "-dc", nouns], stdout=subprocess.PIPE)
    grep = subprocess.Popen(
        ["grep", "-aP", NOUN_ROW],
        stdin=xz.stdout,
        stdout=subprocess.PIPE,
        env={**os.environ, "LC_ALL": "C"},
    )
    xz.stdout.close()
    raw = set()
    for row in grep.stdout:
        lemma = row.decode().split("\t", 1)[0]
        word = morpho.rawLemma(lemma)
        if word in DERIVED_UNITS or not is_regular_derivation(word, lemma):
            raw.add(word)
    if xz.wait() != 0 or grep.wait() != 0:
        sys.exit(f"cannot read {nouns}")
    return sorted(word for word in raw if WORD.fullmatch(word))


def readings(morpho, word):
    """Forms by slot for each lemma and gender that has `word` as its nominative singular."""
    from ufal.morphodita import TaggedLemmasForms

    result = TaggedLemmasForms()
    if morpho.generate(word, NOUN_TAGS, NO_GUESSER, result) != NO_GUESSER:
        return []
    found = []
    for lemma in result:
        genders = defaultdict(lambda: defaultdict(set))
        for form in lemma.forms:
            if form.tag[2] in "IFN" and form.tag[3:5] in SLOTS:
                genders[form.tag[2]][form.tag[3:5]].add(form.form)
        found.extend(slots for slots in genders.values() if word in slots["S1"])
    return found


def form_sets(word, found):
    """Every complete set of forms, or none when choosing one would be a guess."""
    if any(len(slots[slot]) > 1 for slots in found for slot in SLOTS[1:]):
        return set()
    # The lemma decides the nominative singular when the dictionary has variants of it.
    tuples = [(word, *(next(iter(slots[s]), None) for s in SLOTS[1:])) for slots in found]
    complete = {forms for forms in tuples if None not in forms}
    contradicted = any(
        not any(all(a in (None, b) for a, b in zip(forms, full)) for full in complete)
        for forms in tuples
    )
    if contradicted or any(not WORD.fullmatch(f) for forms in complete for f in forms):
        return set()
    return complete


def encode(sets):
    paradigms = defaultdict(set)
    for forms in sets:
        stem = os.path.commonprefix(forms)
        suffixes = "|".join(form[len(stem) :] for form in forms)
        paradigms[suffixes].add(stem or EMPTY_STEM)
    return [
        f"{suffixes}|{' '.join(sorted(stems))}" for suffixes, stems in sorted(paradigms.items())
    ]


def decode(lines):
    for line in lines:
        *suffixes, stems = line.split("|")
        for stem in stems.split(" "):
            yield tuple(("" if stem == EMPTY_STEM else stem) + suffix for suffix in suffixes)


def validate(lines, sets):
    decoded = list(decode(lines))
    if len(decoded) != len(sets) or set(decoded) != sets:
        sys.exit("the asset does not decode to the generated forms")
    by_word = defaultdict(set)
    for forms in decoded:
        by_word[forms[0]].add(forms)
    for forms in EXPECTED:
        if by_word[forms[0]] != {forms}:
            sys.exit(f"{forms[0]}: expected only {forms}, got {by_word[forms[0]]}")
    return by_word


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", type=Path, default=CACHE / "model.zip")
    parser.add_argument("--nouns", type=Path, default=CACHE / "nouns.xz")
    parser.add_argument("--check", action="store_true", help="compare the asset without writing it")
    args = parser.parse_args()
    verify(args.model, MODEL_SHA256)
    morpho = load_morpho(args.model)
    verify(args.nouns, NOUNS_SHA256)
    words = read_lemmas(args.nouns, morpho)
    sets = {forms for word in words for forms in form_sets(word, readings(morpho, word))}
    lines = encode(sets)
    by_word = validate(lines, sets)
    # Same layout as Biome: two spaces and one paradigm on each line.
    text = json.dumps(lines, ensure_ascii=False, indent=2) + "\n"

    if args.check:
        if not ASSET.exists() or ASSET.read_text(encoding="utf-8") != text:
            sys.exit(f"{ASSET} is out of date")
    else:
        ASSET.write_text(text, encoding="utf-8")
    homonyms = sum(len(forms) > 1 for forms in by_word.values())
    print(
        f"{len(words)} candidates, {len(by_word)} words, {homonyms} with several sets, "
        f"{len(lines)} paradigms, {len(text.encode())} bytes"
    )


if __name__ == "__main__":
    main()
