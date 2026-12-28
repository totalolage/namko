import * as Arr from "effect/Array";
import * as Fn from "effect/Function";
import * as Str from "effect/String";

/** Czech forms in order: 1, 2–4, 0 and 5+, fractions. */
export type Forms = readonly [one: string, few: string, many: string, part: string];

const known: readonly Forms[] = [
  ["lžíce", "lžíce", "lžic", "lžíce"],
  ["lžička", "lžičky", "lžiček", "lžičky"],
  ["sklenice", "sklenice", "sklenic", "sklenice"],
  ["hrnek", "hrnky", "hrnků", "hrnku"],
  ["hrst", "hrsti", "hrstí", "hrsti"],
  ["lahev", "lahve", "lahví", "lahve"],
  ["láhev", "láhve", "láhví", "láhve"],
  ["balení", "balení", "balení", "balení"],
  ["kus", "kusy", "kusů", "kusu"],
  ["gram", "gramy", "gramů", "gramu"],
  ["miligram", "miligramy", "miligramů", "miligramu"],
  ["kilogram", "kilogramy", "kilogramů", "kilogramu"],
  ["litr", "litry", "litrů", "litru"],
  ["mililitr", "mililitry", "mililitrů", "mililitru"],
  ["decilitr", "decilitry", "decilitrů", "decilitru"],
];

const table: ReadonlyMap<string, Forms> = new Map(Arr.map(known, (forms) => [forms[0], forms]));

const tableLemma: ReadonlyMap<string, string> = new Map(
  Arr.flatMap(known, (forms) => Arr.map(forms, (form) => [form, forms[0]] as const)),
);

const consonant = "[bcčdďfghjklmnňpqrřsštťvwxzž]";
const feminineKa = new RegExp(`^(.*${consonant})ka$`, "u");
const feminineA = new RegExp(`^(.*${consonant})a$`, "u");
const masculineEk = new RegExp(`^(.*${consonant})ek$`, "u");
const feminineIce = /^(.+ic)e$/u;

const ruleForms = (word: string): Forms | undefined => {
  const ka = feminineKa.exec(word)?.[1];
  if (ka !== undefined) return [word, `${ka}ky`, `${ka}ek`, `${ka}ky`];
  const a = feminineA.exec(word)?.[1];
  if (a !== undefined) return [word, `${a}y`, a, `${a}y`];
  const ek = masculineEk.exec(word)?.[1];
  if (ek !== undefined) return [word, `${ek}ky`, `${ek}ků`, `${ek}ku`];
  const ice = feminineIce.exec(word)?.[1];
  return ice === undefined ? undefined : [word, word, ice, word];
};

/** Forms of a nominative singular word, or undefined when it is not one. */
export const formsOf = (word: string): Forms | undefined =>
  table.get(word) ?? (tableLemma.has(word) ? undefined : ruleForms(word));

/** Whether `form` is among the forms of `word`. */
export const hasForm: {
  (form: string): (word: string) => boolean;
  (word: string, form: string): boolean;
} = Fn.dual(2, (word: string, form: string) => Arr.contains(formsOf(word) ?? [], form));

const candidates = (word: string) => [
  `${Str.slice(0, -1)(word)}a`,
  `${word}a`,
  `${Str.slice(0, -2)(word)}ka`,
  `${Str.slice(0, -2)(word)}ek`,
  `${word}e`,
];

/** Nominative singular words that have this word among their forms. */
export const lemmas = (word: string): readonly string[] => {
  const listed = tableLemma.get(word);
  if (listed !== undefined) return [listed];
  const own = formsOf(word) === undefined ? [] : [word];
  return [...own, ...Arr.filter(candidates(word), (l) => l !== word && hasForm(l, word))];
};

/** Index into Forms for an amount. */
export const formIndex = (amount: number) => {
  const size = Math.abs(amount);
  if (!Number.isInteger(size)) return 3;
  if (size === 1) return 0;
  return size >= 2 && size <= 4 ? 1 : 2;
};

const masculineIk = /^(\p{L}+ík)[yuů]?$/u;

/** A household may first record a declined form. Display and search never imply a conversion. */
export const quantityForms = (word: string): Forms | undefined => {
  const singular = masculineIk.exec(word)?.[1];
  if (singular === undefined) return formsOf(word);
  return [singular, `${singular}y`, `${singular}ů`, `${singular}u`];
};

export const inflect: {
  (amount: number): (word: string) => string;
  (word: string, amount: number): string;
} = Fn.dual(2, (word: string, amount: number) => quantityForms(word)?.[formIndex(amount)] ?? word);
