"""Tests of the selection and encoding rules. They do not need the downloads."""

import importlib.util
import json
import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location(
    "generator", Path(__file__).with_name("generate-unit-forms.py")
)
generator = importlib.util.module_from_spec(spec)
spec.loader.exec_module(generator)


def reading(one, few=(), many=(), part=()):
    return dict(zip(generator.SLOTS, (set(one), set(few), set(many), set(part))))


KUS = reading(["kus"], ["kusy"], ["kusů"], ["kusu"])


class FormSets(unittest.TestCase):
    def test_complete(self):
        self.assertEqual(generator.form_sets("kus", [KUS]), {("kus", "kusy", "kusů", "kusu")})

    def test_incomplete(self):
        self.assertEqual(generator.form_sets("kus", [reading(["kus"], [], [], ["kusu"])]), set())

    def test_variants_of_one_form(self):
        variants = reading(["kus"], ["kusy", "kusové"], ["kusů"], ["kusu"])
        self.assertEqual(generator.form_sets("kus", [variants]), set())
        self.assertEqual(generator.form_sets("kus", [KUS, variants]), set())

    def test_homonyms_keep_every_set(self):
        currency = reading(["den"], ["deny"], ["denů"], ["denu"])
        day = reading(["den"], ["dny"], ["dnů"], ["dne"])
        self.assertEqual(
            generator.form_sets("den", [day, currency]),
            {("den", "dny", "dnů", "dne"), ("den", "deny", "denů", "denu")},
        )

    def test_incomplete_homonym(self):
        agrees = reading(["kus"], [], [], ["kusu"])
        differs = reading(["kus"], [], [], ["kusa"])
        self.assertEqual(len(generator.form_sets("kus", [KUS, agrees])), 1)
        self.assertEqual(generator.form_sets("kus", [KUS, differs]), set())

    def test_lemma_is_the_nominative_singular(self):
        loaf = reading(["chléb", "chleba"], ["chleby"], ["chlebů"], ["chleba"])
        self.assertEqual(
            generator.form_sets("chléb", [loaf]), {("chléb", "chleby", "chlebů", "chleba")}
        )


class Encoding(unittest.TestCase):
    def test_committed_dictionary(self):
        rows = json.loads(generator.ASSET.read_text(encoding="utf-8"))
        forms = set(generator.decode(rows))
        generator.validate(rows, forms)
        self.assertEqual(generator.encode(forms), rows)

    def test_line(self):
        sets = {
            ("bochník", "bochníky", "bochníků", "bochníku"),
            ("balík", "balíky", "balíků", "balíku"),
        }
        self.assertEqual(generator.encode(sets), ["|y|ů|u|balík bochník"])

    def test_empty_stem(self):
        sets = {("čest", "cti", "ctí", "cti")}
        self.assertEqual(generator.encode(sets), ["čest|cti|ctí|cti|-"])
        self.assertEqual(set(generator.decode(generator.encode(sets))), sets)


class Derivations(unittest.TestCase):
    def test_marks(self):
        self.assertTrue(generator.is_regular_derivation("krájení", "krájení_^(*3et)"))
        self.assertTrue(generator.is_regular_derivation("rychlost", "rychlost_^(*3ý)"))
        self.assertFalse(generator.is_regular_derivation("koření", "koření-2_^(kuchyňské_koření)"))
        self.assertFalse(generator.is_regular_derivation("kost", "kost"))


if __name__ == "__main__":
    unittest.main()
