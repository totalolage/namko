import * as Arr from "effect/Array";
import * as Str from "effect/String";
import rows from "./morfflex.json" with { type: "json" };
import type { Forms } from "./unit-forms";

/** Index into Forms for an amount. */
export const formIndex = (amount: number) => {
  const size = Math.abs(amount);
  if (!Number.isInteger(size)) return 3;
  if (size === 1) return 0;
  return size >= 2 && size <= 4 ? 1 : 2;
};

interface Paradigm {
  readonly endings: Forms;
  readonly stems: string;
}

// Keep the sorted stems packed, so mobile doesn't allocate an object for every noun.
const containsStem = (stems: string, stem: string) => {
  let start = 0;
  let end = stems.length;
  while (start < end) {
    const middle = Math.floor((start + end) / 2);
    let left = middle;
    let right = middle;
    while (left > start && stems[left - 1] !== " ") left--;
    while (right < end && stems[right] !== " ") right++;
    const candidate = Str.slice(stems, left, right);
    if (candidate === stem) return true;
    if (candidate > stem) end = left;
    else start = right + 1;
  }
  return false;
};

const byEnding = new Map<string, Paradigm[]>();
for (const row of rows) {
  const [one, few, many, part, stems] = Str.split(row, "|");
  if (
    one === undefined ||
    few === undefined ||
    many === undefined ||
    part === undefined ||
    stems === undefined
  )
    continue;
  const paradigm: Paradigm = { endings: [one, few, many, part], stems };
  for (const ending of new Set(paradigm.endings)) {
    const group = byEnding.get(ending) ?? [];
    group.push(paradigm);
    byEnding.set(ending, group);
  }
}

const longest = Math.max(...Arr.map([...byEnding.keys()], (key) => key.length));
const letters = /^\p{L}+$/u;

const readings = (word: string) => {
  const matches: Forms[] = [];
  for (let i = word.length; i >= Math.max(0, word.length - longest); i--) {
    const stem = Str.slice(word, 0, i);
    for (const { stems, endings } of byEnding.get(Str.slice(word, i)) ?? []) {
      if (!containsStem(stems, stem === "" ? "-" : stem)) continue;
      const [one, few, many, part] = endings;
      matches.push([stem + one, stem + few, stem + many, stem + part]);
    }
  }
  return matches;
};

// Prefer an exact headword (sáček is also the plural genitive of sáčko).
// Otherwise only reverse a spelling if it identifies one paradigm.
const lookup = (word: string) => {
  const matches = readings(word);
  if (matches.length <= 1) return matches[0];
  const exact = Arr.filter(matches, (forms) => forms[0] === word);
  return exact.length === 1 ? exact[0] : undefined;
};

const cache = new Map<string, Forms | undefined>();

export const quantityForms = (word: string): Forms | undefined => {
  if (!letters.test(word)) return undefined;
  if (cache.has(word)) return cache.get(word);
  const forms = lookup(word);
  if (cache.size >= 512) cache.clear();
  cache.set(word, forms);
  return forms;
};
