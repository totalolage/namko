# Czech unit forms

[`packages/core/src/morfflex.json`](../packages/core/src/morfflex.json) lists the forms of Czech common nouns, for unit labels such as "2 bochníky". [`scripts/generate-unit-forms.py`](../scripts/generate-unit-forms.py) generates it from two pinned downloads. Do not edit it by hand.

## Format

The file is a JSON array with one string for each paradigm:

```text
|y|ů|u|balík bochník …
ejce|ejce|ajec|ejce|biov v
čest|cti|ctí|cti|-
```

Split the string at `|`. The first four fields are suffixes and the fifth is a list of stems, separated by spaces. A form is a stem followed by a suffix.

| Field | Case | Used for | Example |
| --- | --- | --- | --- |
| 1 | nominative singular | 1 | bochník |
| 2 | nominative plural | 2–4 | bochníky |
| 3 | genitive plural | 0, 5 and more | bochníků |
| 4 | genitive singular | fractions | bochníku |

- The stem is the longest common prefix of the four forms.
- The stem `-` means an empty stem. It is not part of the word.
- Paradigms and stems are unique and sorted by code point.
- A nominative singular can occur in more than one paradigm. `den` gives both `dny` (day) and `deny` (currency). Treat such a word as ambiguous. Do not use the first match.

## Selection

Candidates are raw lemmas of masculine inanimate, feminine and neuter nouns in MorfFlex CZ 2.1 that have a standard affirmative nominative singular. A word must have only lowercase Czech letters. MorphoDiTa then generates the forms with the tag `NN???-----A----` and its guesser off. The script never derives a form itself.

A word is left out when:

- one of the four forms is missing. The model has only `chleba`, not `chléb`, as the nominative singular of `chléb`, so neither word is listed.
- the plural or the genitive singular has more than one standard form.
- a homonym with missing forms contradicts the complete sets.
- it is a quality noun in `-ost` or a verbal noun in `-ní` or `-tí` that MorfFlex marks as a regular derivation, such as `zžulovatelnost` or `vyflámování`. These words are most of the dictionary and almost never units. The verbal nouns have the same four forms, so their label does not change. `balení` is kept.

Animate masculine readings are not considered, because units are things.

## Regenerate

You need `uv`, `xz` and GNU `grep`. Download the inputs once:

```sh
mkdir -p ~/.cache/namko-morph
curl -fLo ~/.cache/namko-morph/model.zip https://lindat.mff.cuni.cz/repository/bitstreams/482149a8-59c7-477d-805b-0826c63b66df/download
curl -fLo ~/.cache/namko-morph/nouns.xz https://lindat.mff.cuni.cz/repository/bitstreams/cc940076-7bf0-449b-81a4-5e10e023084e/download
```

Then run:

```sh
python3 scripts/generate-unit-forms.test.py    # selection and encoding rules, no downloads needed
uv run scripts/generate-unit-forms.py         # write the asset
uv run scripts/generate-unit-forms.py --check # fail if the asset is out of date
```

`uv` installs `ufal.morphodita` 1.11.3.3 on the first run. After that, no network is needed. Use `--model` and `--nouns` for files in another place.

The script stops if an input does not match its SHA-256, if the asset does not decode to the generated forms, or if a common unit such as `bochník`, `vejce`, `pytel` or `lžíce` has unexpected forms.

| Input | SHA-256 |
| --- | --- |
| `model.zip` | `66fa5e9529f94b167310f80b5102e222e59e16eec9fe5f8977a5a9d5534ae0bc` |
| `nouns.xz` | `7a908d3b272ff069b69a28121edaabf2ab0cf3d915289e8d23f546783094b38e` |

## Attribution and license

The packaged application serves the [dictionary credits](../apps/web/public/assets/morfflex.html) at `/assets/morfflex.html`.

`packages/core/src/morfflex.json` is adapted from these works of the Institute of Formal and Applied Linguistics, Charles University, distributed by LINDAT/CLARIAH-CZ:

- Jan Hajič, Jaroslava Hlaváčová, Marie Mikulová, Milan Straka and Barbora Štěpánková: *MorfFlex CZ 2.1*, 2024. <http://hdl.handle.net/11234/1-5833>
- Milan Straka and Jana Straková: *Czech Models (MorfFlex CZ 2.0 + PDT-C 1.0) for MorphoDiTa 220710*, 2022. <http://hdl.handle.net/11234/1-4794>

Both use [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/), and so does the asset. Changes: nouns were selected, four forms of each were kept, and the forms were grouped by paradigm.

The license covers the asset wherever it is shipped, including the web and Android builds:

- Keep this attribution and the license link available to people who receive the asset.
- Do not use the asset for commercial purposes. A commercial release needs permission from the authors or another data source.
- Share changes to the asset under the same license.

The generator uses [MorphoDiTa](https://ufal.mff.cuni.cz/morphodita) (MPL 2.0), which is not shipped with Namko. See Jana Straková, Milan Straka and Jan Hajič, [Open-Source Tools for Morphology, Lemmatization, POS Tagging and Named Entity Recognition](https://aclanthology.org/P14-5003/), ACL 2014.
