import unittest

from numwords import num2words


class NumWordsTest(unittest.TestCase):
    def test_cardinal(self):
        cases = {0: "zero", 7: "seven", 15: "fifteen", 40: "forty", 42: "forty-two", 100: "one hundred",
                 105: "one hundred and five", 999: "nine hundred and ninety-nine", 1001: "one thousand and one",
                 1234: "one thousand two hundred and thirty-four", 2_000_000: "two million", -3: "minus three",
                 7_000_000_005: "seven billion and five"}
        for n, words in cases.items():
            self.assertEqual(num2words(n), words)
            self.assertEqual(num2words(n, to="cardinal"), words)

    def test_ordinal(self):
        cases = {1: "first", 2: "second", 3: "third", 5: "fifth", 12: "twelfth", 20: "twentieth", 21: "twenty-first",
                 100: "one hundredth", 103: "one hundred and third"}
        for n, words in cases.items():
            self.assertEqual(num2words(n, to="ordinal"), words)

    def test_year(self):
        cases = {1984: "nineteen eighty-four", 1905: "nineteen oh five", 1900: "nineteen hundred",
                 2000: "two thousand", 2005: "two thousand and five", 2026: "twenty twenty-six"}
        for n, words in cases.items():
            self.assertEqual(num2words(n, to="year"), words)

    def test_float(self):
        self.assertEqual(num2words(3.5), "three point five")
        self.assertEqual(num2words(0.25), "zero point two five")
        self.assertEqual(num2words(2.0), "two")


if __name__ == "__main__":
    unittest.main()
