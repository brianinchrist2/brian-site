"""scripts/check_question_drift.py 的单测（P2-4 重建守卫）。

运行：python3 -m unittest tests.test_check_question_drift -v
与 reader.js 的逐位对拍在 tests/unit/question-fingerprint.test.js（vitest）。
"""
from __future__ import annotations

import copy
import io
import json
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'scripts'))
import check_question_drift as drift  # noqa: E402

BASE: dict[str, Any] = {
    'title': 't',
    'parts': [{'title': 'p', 'chapters': [
        {'id': 'ch1', 'questions': {'guided': ['G0', 'G1'], 'exploratory': ['E0'], 'practical': []}},
        {'id': 'ch2', 'questions': {'guided': ['H0']}},
    ]}],
}


class FingerprintTest(unittest.TestCase):
    def test_fnv1a_vectors_in_base36(self) -> None:
        self.assertEqual(int(drift.fingerprint(''), 36), 0x811C9DC5)
        self.assertEqual(int(drift.fingerprint('a'), 36), 0xE40C292C)
        self.assertEqual(int(drift.fingerprint('foobar'), 36), 0xBF9CF968)

    def test_counts_utf16_code_units(self) -> None:
        self.assertNotEqual(drift.fingerprint('🙏'), drift.fingerprint('\ud83d'))
        drift.fingerprint('\ud800')   # 孤立代理项不抛错（JS 端也照样算）


class CompareTest(unittest.TestCase):
    def run_main(self, old: dict[str, Any], new: dict[str, Any]) -> tuple[int, str]:
        with tempfile.TemporaryDirectory() as d:
            a, b = Path(d) / 'old.json', Path(d) / 'new.json'
            a.write_text(json.dumps(old, ensure_ascii=False), encoding='utf-8')
            b.write_text(json.dumps(new, ensure_ascii=False), encoding='utf-8')
            out = io.StringIO()
            with redirect_stdout(out):
                code = drift.main([str(a), str(b)])
            return code, out.getvalue()

    def chapters(self, data: dict[str, Any]) -> dict[str, Any]:
        return {c['id']: c for c in data['parts'][0]['chapters']}

    def test_identical(self) -> None:
        code, out = self.run_main(BASE, BASE)
        self.assertEqual(code, 0)
        self.assertIn('一致', out)

    def test_changed_question_text_is_risky(self) -> None:
        new = copy.deepcopy(BASE)
        self.chapters(new)['ch1']['questions']['guided'][1] = 'G1 revised'
        code, out = self.run_main(BASE, new)
        self.assertEqual(code, 1)
        self.assertIn(f"ch1 guided[1]: 指纹 {drift.fingerprint('G1')} → {drift.fingerprint('G1 revised')}", out)
        self.assertNotIn('guided[0]', out)

    def test_removed_question_and_chapter_are_risky(self) -> None:
        new = copy.deepcopy(BASE)
        self.chapters(new)['ch1']['questions']['guided'].pop()
        new['parts'][0]['chapters'].pop()   # 删 ch2
        code, out = self.run_main(BASE, new)
        self.assertEqual(code, 1)
        self.assertIn('ch1 guided: 题数 2 → 1（question_index 1 的作答不再显示）', out)
        self.assertIn('ch2: 整章被删除', out)

    def test_appended_question_and_new_chapter_are_not_risky(self) -> None:
        new = copy.deepcopy(BASE)
        self.chapters(new)['ch1']['questions']['exploratory'].append('E1')
        new['parts'][0]['chapters'].append({'id': 'ch3', 'questions': {'practical': ['P0']}})
        code, out = self.run_main(BASE, new)
        self.assertEqual(code, 0)
        self.assertIn('ch1 exploratory: 题数 1 → 2（末尾追加', out)
        self.assertIn('ch3: 新增章节（1 题）', out)
        self.assertNotIn('错位风险', out)

    def test_reordered_questions_are_risky(self) -> None:
        new = copy.deepcopy(BASE)
        self.chapters(new)['ch1']['questions']['guided'].reverse()
        code, out = self.run_main(BASE, new)
        self.assertEqual(code, 1)
        self.assertIn('ch1 guided[0]', out)
        self.assertIn('ch1 guided[1]', out)

    def test_bad_input_exits_2(self) -> None:
        err = io.StringIO()
        with redirect_stderr(err):
            self.assertEqual(drift.main(['/nonexistent/old.json', '/nonexistent/new.json']), 2)
            self.assertEqual(drift.main([]), 2)
        with tempfile.TemporaryDirectory() as d:
            bad = Path(d) / 'bad.json'
            bad.write_text('{"parts": [{"chapters": [{"id": "x"}, {"id": "x"}]}]}', encoding='utf-8')
            with redirect_stderr(err):
                self.assertEqual(drift.main([str(bad), str(bad)]), 2)
        self.assertIn('章节 id 重复', err.getvalue())


if __name__ == '__main__':
    unittest.main()
