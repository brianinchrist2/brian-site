import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { spawnSync } from 'child_process';

// P2-4 对拍：题目指纹 = reader.js 的 textHash（FNV-1a 32，逐 UTF-16 码元，base36）；
// scripts/check_question_drift.py 的 fingerprint() 必须逐位一致，否则重建守卫报的变化与阅读器标的「题目已更新」对不上。
// JS 端直接取 reader.js 里的函数源码（不是复制品），任何一端改了口径这里都会失败。

const ROOT = process.cwd();
const LIB = join(ROOT, 'brianinchrist/organicchurch/library');
const READER = readFileSync(join(LIB, 'assets/js/reader.js'), 'utf-8');
const textHash = new Function(READER.match(/function textHash\(s\) \{[\s\S]*?\n {2}\}/)[0] + '\nreturn textHash;')();
const questionFp = (q) => textHash(String(q == null ? '' : q));   // 与 reader.js questionFp 相同

function pyFingerprints(texts) {
  const r = spawnSync('python3', ['-c',
    'import json, sys\nsys.path.insert(0, "scripts")\nfrom check_question_drift import fingerprint\n' +
    'print(json.dumps([fingerprint(t) for t in json.load(sys.stdin)]))'],
  { cwd: ROOT, input: JSON.stringify(texts), encoding: 'utf-8' });
  if (r.status !== 0) throw new Error('python3 failed: ' + r.stderr);
  return JSON.parse(r.stdout);
}

function allQuestions() {
  const files = ['oikos_church/zh', 'oikos_church/en'].map((d) => join(ROOT, d, 'courseware/assets/data/courseware.json'))
    .concat(['oikos_church', 'oikos_church_en', 'lordship_gospel'].map((b) => join(LIB, b, 'courseware/assets/data/courseware.json')));
  const out = [];
  for (const f of files) {
    for (const part of JSON.parse(readFileSync(f, 'utf-8')).parts) {
      for (const ch of part.chapters) {
        for (const t of ['guided', 'exploratory', 'practical']) out.push(...((ch.questions && ch.questions[t]) || []));
      }
    }
  }
  return out;
}

describe('question fingerprint: reader.js textHash vs check_question_drift.fingerprint', () => {
  it('matches the published FNV-1a 32-bit vectors', () => {
    expect(textHash('')).toBe((0x811c9dc5).toString(36));
    expect(textHash('a')).toBe((0xe40c292c).toString(36));
    expect(textHash('foobar')).toBe((0xbf9cf968).toString(36));
  });

  it('agrees bit for bit on edge cases (CJK, astral, lone surrogate, whitespace, long text)', () => {
    const samples = ['', 'a', 'foobar', '前言提出"唯独圣经"原则', '全角：标点，「引号」', 'emoji 🙏 and 𝄞',
      '\ud800 lone high', 'lone low \udc00', ' leading/trailing spaces ', 'line\nbreak\r\n\ttab', '\u0000nul',
      'x'.repeat(5000) + '尾'];
    expect(pyFingerprints(samples)).toEqual(samples.map(textHash));
  });

  it('agrees on every question in all courseware.json files', () => {
    const qs = allQuestions();
    expect(qs.length).toBeGreaterThan(1000);   // zh/en 源 + 三个部署副本
    expect(pyFingerprints(qs)).toEqual(qs.map(questionFp));
  });
});
