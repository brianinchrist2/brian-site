#!/usr/bin/env python3
"""重建守卫：比对两份 courseware.json（旧 / 新）的题数与题目指纹，列出会影响已有作答的变化（P2-4）。

课件作答按 (书, 章, 题型, 序号) 位置存（migrations/015），题目指纹存在 question_fingerprint（migrations/017）。
重建或改动 courseware.json 之前先跑一遍，看清哪些位置换了题：

    git show HEAD:oikos_church/zh/courseware/assets/data/courseware.json > /tmp/old.json
    python3 scripts/check_question_drift.py /tmp/old.json oikos_church/zh/courseware/assets/data/courseware.json

退出码：0 = 已有位置的题目都没变（只有追加的题 / 新章节，或完全一致）；1 = 有错位风险的变化；2 = 输入有误。
错位风险：同一位置题文变了（阅读器会标「题目已更新」）、题被删（该位置的作答不再显示）、章被删。

指纹口径与 reader.js 的 textHash 逐位一致（tests/unit/question-fingerprint.test.js 对拍）：
FNV-1a 32 位，逐 UTF-16 码元，题目原文不做任何规范化，结果为无符号整数的 base36（小写）。
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

QTYPES = ('guided', 'exploratory', 'practical')   # 与 reader.js 面板的题型顺序一致
FNV_OFFSET = 0x811C9DC5
FNV_PRIME = 0x01000193
B36 = '0123456789abcdefghijklmnopqrstuvwxyz'


def fingerprint(text: str) -> str:
    """题目指纹：与 reader.js textHash(String(q)) 逐位一致。"""
    data = text.encode('utf-16-le', errors='surrogatepass')   # JS 字符串就是 UTF-16 码元序列（含孤立代理项）
    h = FNV_OFFSET
    for i in range(0, len(data), 2):
        h ^= data[i] | (data[i + 1] << 8)
        h = (h * FNV_PRIME) & 0xFFFFFFFF
    out = ''
    while True:
        h, r = divmod(h, 36)
        out = B36[r] + out
        if not h:
            return out


def load_questions(path: Path) -> dict[str, dict[str, list[str]]]:
    """{ 章 id: { 题型: [题目原文, ...] } }，按 courseware.json 里章节出现的顺序。"""
    data = json.loads(path.read_text(encoding='utf-8'))
    if not isinstance(data, dict) or not isinstance(data.get('parts'), list):
        raise ValueError(f'{path}: 不是 courseware.json（缺少 parts 数组）')
    chapters: dict[str, dict[str, list[str]]] = {}
    for part in data['parts']:
        for ch in part.get('chapters') or []:
            cid = ch.get('id')
            if not isinstance(cid, str) or not cid:
                raise ValueError(f'{path}: 有章节缺少 id')
            if cid in chapters:
                raise ValueError(f'{path}: 章节 id 重复：{cid}')
            qs = ch.get('questions') or {}
            chapters[cid] = {t: [str(q) for q in (qs.get(t) or [])] for t in QTYPES}
    return chapters


def snippet(text: str, limit: int = 60) -> str:
    text = ' '.join(text.split())
    return text if len(text) <= limit else text[:limit] + '…'


def compare(old: dict[str, dict[str, list[str]]], new: dict[str, dict[str, list[str]]]) -> tuple[list[str], list[str]]:
    """返回 (错位风险清单, 仅新增清单)。"""
    risky: list[str] = []
    added: list[str] = []
    for cid, old_types in old.items():
        if cid not in new:
            n = sum(len(v) for v in old_types.values())
            risky.append(f'{cid}: 整章被删除（原有 {n} 题，这些位置的作答不再显示）')
            continue
        for t in QTYPES:
            a, b = old_types[t], new[cid][t]
            for i in range(min(len(a), len(b))):
                fa, fb = fingerprint(a[i]), fingerprint(b[i])
                if fa != fb:
                    risky.append(f'{cid} {t}[{i}]: 指纹 {fa} → {fb}（题目已更新）\n'
                                 f'      旧：{snippet(a[i])}\n      新：{snippet(b[i])}')
            if len(b) < len(a):
                gone = str(len(b)) if len(a) - len(b) == 1 else f'{len(b)}–{len(a) - 1}'
                risky.append(f'{cid} {t}: 题数 {len(a)} → {len(b)}（question_index {gone} 的作答不再显示）')
            elif len(b) > len(a):
                added.append(f'{cid} {t}: 题数 {len(a)} → {len(b)}（末尾追加，已有作答不受影响）')
    for cid, new_types in new.items():
        if cid not in old:
            n = sum(len(v) for v in new_types.values())
            added.append(f'{cid}: 新增章节（{n} 题）')
    return risky, added


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print(__doc__.strip().split('\n')[0], file=sys.stderr)
        print('用法：python3 scripts/check_question_drift.py OLD.json NEW.json', file=sys.stderr)
        return 2
    old_path, new_path = Path(argv[0]), Path(argv[1])
    try:
        old, new = load_questions(old_path), load_questions(new_path)
    except (OSError, ValueError) as e:   # json.JSONDecodeError 是 ValueError
        print(f'输入有误：{e}', file=sys.stderr)
        return 2
    risky, added = compare(old, new)
    total_old = sum(len(v) for ch in old.values() for v in ch.values())
    total_new = sum(len(v) for ch in new.values() for v in ch.values())
    print(f'题目漂移检查：{old_path} → {new_path}')
    print(f'  章节 {len(old)} → {len(new)}，题目 {total_old} → {total_new}')
    if risky:
        print(f'\n错位风险 {len(risky)} 处：')
        for line in risky:
            print('  ' + line)
    if added:
        print(f'\n仅新增 {len(added)} 处：')
        for line in added:
            print('  ' + line)
    if not risky and not added:
        print('  一致：各章各题型题数相同，指纹逐题相同')
    elif not risky:
        print('\n已有位置的题目都没变')
    return 1 if risky else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
