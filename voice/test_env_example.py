"""#235: voice/.env.example lists every variable the voice scripts read, so a new one can't go undocumented.
Adding a variable? Add a commented `# NAME=default` line to voice/.env.example, naming the script that reads it."""
import glob
import os
import re
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
READ = re.compile(r"""os\.(?:environ\.get\(|environ\[|getenv\()\s*["']([A-Za-z_][A-Za-z0-9_]*)["']""")
# Documented but read by a library, not by our code.
LIBRARY = {"OPENROUTER_API_KEY"}


def env_reads(src):
    return set(READ.findall(src))


def voice_reads():
    names = set()
    for path in glob.glob(os.path.join(HERE, "*.py")):
        if not os.path.basename(path).startswith("test_"):
            with open(path, encoding="utf-8") as f:
                names |= env_reads(f.read())
    return names


def example():
    with open(os.path.join(HERE, ".env.example"), encoding="utf-8") as f:
        return f.read()


class EnvExampleTest(unittest.TestCase):
    def test_env_reads_finds_index_get_and_getenv(self):
        src = 'os.environ["A"]; os.environ.get("B_C", "x"); os.getenv(\'D\'); other.get("E")'
        self.assertEqual(env_reads(src), {"A", "B_C", "D"})

    def test_example_documents_every_read_and_nothing_else(self):
        documented = set(re.findall(r"^#?\s*([A-Za-z_][A-Za-z0-9_]*)=", example(), re.M))
        reads = voice_reads()
        self.assertEqual(sorted(reads - documented), [], "missing from voice/.env.example")
        self.assertEqual(sorted(documented - reads - LIBRARY), [], "in voice/.env.example but never read")

    def test_example_sets_nothing(self):
        self.assertEqual([line for line in example().splitlines() if re.match(r"\s*[A-Za-z_]\w*=", line)], [])


if __name__ == "__main__":
    unittest.main()
