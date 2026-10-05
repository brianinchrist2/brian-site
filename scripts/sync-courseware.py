#!/usr/bin/env python3
"""课件数据：源 → 部署副本同步与一致性检查（P2-2）。

规则：部署副本 = 源 courseware.json 去掉每章（parts[].chapters[]）的 href，其余原样。
  href 是独立课件页"阅读正文"的相对链接（../book2/xxx.html）。部署树里没有独立页（_redirects 把旧地址 301 到阅读器），
  阅读器（reader.js）也不读它——它只在源目录的独立页里有用（它们读的是源目录的 courseware-data.js，不是部署副本）。
  zh 副本一直是这么裁的，这里把 en 也统一过来。

书目：
  oikos_church     oikos_church/zh/courseware/assets/data/courseware.json → library/oikos_church/…
  oikos_church_en  oikos_church/en/courseware/assets/data/courseware.json → library/oikos_church_en/…
  lordship_gospel  没有源，也没有生成器（scripts/convert_lordship_gospel.py 只产旧版 book2 HTML）：
                   部署副本就是手维护的唯一一份，本脚本只报告、不同步。

用法：
  python3 scripts/sync-courseware.py --check   只比对，逐字段列出差异；全部一致退出 0，有不一致退出 1
  python3 scripts/sync-courseware.py           同步：不一致的副本按规则重写（先列差异再写），已一致的不动

比对按 JSON 语义（解析后比较），不比空白与换行。写出格式与源文件相同：json.dumps(ensure_ascii=False, indent=2) + 换行，
所以源是这个格式时，写出的副本相对源只少了 href 那几行。
tests/unit/courseware-deploy-copy.test.js 断言同一规则（部署副本 == 源经裁剪后的结果）。
"""
from __future__ import annotations

import copy
import json
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
LIBRARY = ROOT / 'brianinchrist' / 'organicchurch' / 'library'
DATA = Path('courseware') / 'assets' / 'data' / 'courseware.json'
DROP_CHAPTER_KEYS = ('href',)

# 书目 id → 源目录（None = 无源，手维护）
BOOKS: dict[str, Path | None] = {
    'oikos_church': ROOT / 'oikos_church' / 'zh',
    'oikos_church_en': ROOT / 'oikos_church' / 'en',
    'lordship_gospel': None,
}
MAX_LINES = 40   # 每本书最多列出的差异条数


def deploy_view(source: dict[str, Any]) -> dict[str, Any]:
    """源 courseware.json → 部署副本应有的内容。"""
    out = copy.deepcopy(source)
    for part in out.get('parts') or []:
        for ch in part.get('chapters') or []:
            for key in DROP_CHAPTER_KEYS:
                ch.pop(key, None)
    return out


def field_diff(expected: Any, actual: Any, path: str = '') -> list[str]:
    """逐字段比较，返回差异路径清单（expected = 源裁剪后，actual = 部署副本）。"""
    if isinstance(expected, dict) and isinstance(actual, dict):
        out: list[str] = []
        for key in list(expected) + [k for k in actual if k not in expected]:
            p = f'{path}.{key}' if path else key
            if key not in actual:
                out.append(f'{p}: 部署副本缺少')
            elif key not in expected:
                out.append(f'{p}: 部署副本多出（源裁剪后没有）')
            else:
                out += field_diff(expected[key], actual[key], p)
        return out
    if isinstance(expected, list) and isinstance(actual, list):
        out = []
        for i in range(max(len(expected), len(actual))):
            p = f'{path}[{i}]'
            if i >= len(actual):
                out.append(f'{p}: 部署副本缺少')
            elif i >= len(expected):
                out.append(f'{p}: 部署副本多出')
            else:
                out += field_diff(expected[i], actual[i], p)
        return out
    if type(expected) is not type(actual) or expected != actual:
        return [f'{path}: 值不同']
    return []


def read_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding='utf-8'))


def run(write: bool) -> int:
    status = 0
    for book, src_dir in BOOKS.items():
        target = LIBRARY / book / DATA
        rel = target.relative_to(ROOT)
        if src_dir is None:
            print(f'[跳过] {book}: 无源（手维护），{rel} 不参与同步')
            continue
        source = src_dir / DATA
        expected = deploy_view(read_json(source))
        actual = read_json(target) if target.exists() else None
        diffs = ['（部署副本不存在）'] if actual is None else field_diff(expected, actual)
        if not diffs:
            print(f'[一致] {book}: {rel} == {source.relative_to(ROOT)} 去掉 href')
            continue
        print(f'[不一致] {book}: {rel} 与 {source.relative_to(ROOT)} 去掉 href 后有 {len(diffs)} 处差异')
        for line in diffs[:MAX_LINES]:
            print('    ' + line)
        if len(diffs) > MAX_LINES:
            print(f'    …（共 {len(diffs)} 处，只列前 {MAX_LINES} 处）')
        if write:
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(json.dumps(expected, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
            print(f'    → 已重写 {rel}')
        else:
            status = 1
    return status


def main(argv: list[str]) -> int:
    if argv not in ([], ['--check']):
        print('用法：python3 scripts/sync-courseware.py [--check]', file=sys.stderr)
        return 2
    try:
        return run(write=not argv)
    except (OSError, ValueError) as e:   # json.JSONDecodeError 是 ValueError
        print(f'出错：{e}', file=sys.stderr)
        return 2


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
