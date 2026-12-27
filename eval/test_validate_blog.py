import unittest
import yaml
from validate_blog import validate


POST = """---
title: "A workshop"
description: "A practical test"
publishedAt: "2026-12-26"
category: "ai-memory"
author: "joshua-jair"
tags: ["memory", "tests", "Weaver"]
---
""" + "word " * 300


class BlogValidation(unittest.TestCase):
    def test_valid(self):
        validate(POST)

    def test_bad_metadata_and_content(self):
        for old, new in [
            ("2026-12-26", "2026-02-31"),
            ("ai-memory", "unknown"),
            ("joshua-jair", "unknown"),
            ("title:", "bad: ["),
            ("tags:", "missing:"),
            ("word " * 300, "word " * 299),
            ("A workshop", "</script>"),
        ]:
            with self.subTest(old=old), self.assertRaises((ValueError, yaml.YAMLError)):
                validate(POST.replace(old, new))
