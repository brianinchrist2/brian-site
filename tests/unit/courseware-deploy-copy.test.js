import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync, readdirSync } from 'fs';
import { join } from 'path';

// P2-2：部署副本 == 源 courseware.json 去掉每章 href（规则与 scripts/sync-courseware.py 相同）。
// 不一致时先跑 python3 scripts/sync-courseware.py --check 看差异，再跑不带参数的同步。
// lordship_gospel 没有源（手维护），不比对，只要求它和其它副本一样不带 href。

const ROOT = process.cwd();
const LIB = join(ROOT, 'brianinchrist/organicchurch/library');
const DATA = 'courseware/assets/data/courseware.json';
const SYNCED = { oikos_church: 'oikos_church/zh', oikos_church_en: 'oikos_church/en' };
const HAND_MAINTAINED = ['lordship_gospel'];   // 无源、无生成器
const DROP_CHAPTER_KEYS = ['href'];

const read = (p) => JSON.parse(readFileSync(p, 'utf-8'));
function deployView(source) {
  const out = structuredClone(source);
  for (const part of out.parts || []) {
    for (const ch of part.chapters || []) for (const k of DROP_CHAPTER_KEYS) delete ch[k];
  }
  return out;
}
function hrefPaths(o, path = '') {
  if (Array.isArray(o)) return o.flatMap((v, i) => hrefPaths(v, `${path}[${i}]`));
  if (o && typeof o === 'object') {
    return Object.entries(o).flatMap(([k, v]) => (k === 'href' ? [`${path}.${k}`] : []).concat(hrefPaths(v, `${path}.${k}`)));
  }
  return [];
}

describe('courseware deploy copies (P2-2)', () => {
  for (const [book, src] of Object.entries(SYNCED)) {
    it(`${book}: deploy copy equals ${src} source with chapter href removed`, () => {
      const source = read(join(ROOT, src, DATA));
      const copy = read(join(LIB, book, DATA));
      expect(hrefPaths(source).length).toBeGreaterThan(0);   // 源确实带 href，裁剪规则在起作用
      expect(copy).toEqual(deployView(source));
    });
  }

  it('every deploy copy is either synced from a source or explicitly hand-maintained', () => {
    const copies = readdirSync(LIB).filter((d) => existsSync(join(LIB, d, DATA))).sort();
    expect(copies).toEqual([...Object.keys(SYNCED), ...HAND_MAINTAINED].sort());
  });

  for (const book of [...Object.keys(SYNCED), ...HAND_MAINTAINED]) {
    it(`${book}: deploy copy carries no href anywhere`, () => {
      expect(hrefPaths(read(join(LIB, book, DATA)))).toEqual([]);
    });
  }
});
