import { describe, it, expect } from 'vitest';
import {
  classifyRef, normalizeLang, dayKey, screenBucket, rolesJson,
} from '../../functions/_utils/analytics.js';

describe('classifyRef', () => {
  it('prefers站内来源 (pp)', () => {
    expect(classifyRef({ prevPageId: 'blog', refHost: 'www.baidu.com' })).toBe('internal');
  });
  it('classifies search engines', () => {
    expect(classifyRef({ refHost: 'www.baidu.com' })).toBe('search');
    expect(classifyRef({ refHost: 'www.google.com.hk' })).toBe('search');
    expect(classifyRef({ refHost: 'cn.bing.com' })).toBe('search');
    expect(classifyRef({ refHost: 'www.sogou.com' })).toBe('search');
    expect(classifyRef({ refHost: 'www.so.com' })).toBe('search');
    expect(classifyRef({ refHost: 'duckduckgo.com' })).toBe('search');
  });
  it('classifies social hosts', () => {
    expect(classifyRef({ refHost: 'weibo.com' })).toBe('social');
    expect(classifyRef({ refHost: 't.cn' })).toBe('social');
    expect(classifyRef({ refHost: 'www.zhihu.com' })).toBe('social');
    expect(classifyRef({ refHost: 'www.xiaohongshu.com' })).toBe('social');
    expect(classifyRef({ refHost: 'x.com' })).toBe('social');
    expect(classifyRef({ refHost: 'www.youtube.com' })).toBe('social');
  });
  it('detects wechat via host or in-app UA', () => {
    expect(classifyRef({ refHost: 'weixin.qq.com' })).toBe('wechat');
    expect(classifyRef({ refHost: '', inApp: 'wechat' })).toBe('wechat');
    expect(classifyRef({ refHost: null, inApp: 'wxwork' })).toBe('wechat');
    // 企业微信带 search 来源时仍以搜索引擎优先
    expect(classifyRef({ refHost: 'www.baidu.com', inApp: 'wechat' })).toBe('search');
  });
  it('falls back to other / direct', () => {
    expect(classifyRef({ refHost: 'example.com' })).toBe('other');
    expect(classifyRef({})).toBe('direct');
    expect(classifyRef({ refHost: '', inApp: '' })).toBe('direct');
    expect(classifyRef({ refHost: null, inApp: 'qq' })).toBe('direct');
  });
});

describe('normalizeLang', () => {
  it('merges Chinese variants', () => {
    expect(normalizeLang('zh-CN')).toBe('zh-Hans');
    expect(normalizeLang('zh-SG')).toBe('zh-Hans');
    expect(normalizeLang('zh-Hans-CN')).toBe('zh-Hans');
    expect(normalizeLang('zh')).toBe('zh-Hans');
    expect(normalizeLang('zh-TW')).toBe('zh-Hant');
    expect(normalizeLang('zh-HK')).toBe('zh-Hant');
    expect(normalizeLang('zh-MO')).toBe('zh-Hant');
    expect(normalizeLang('zh-Hant-HK')).toBe('zh-Hant');
  });
  it('merges English, keeps other primary tags', () => {
    expect(normalizeLang('en')).toBe('en');
    expect(normalizeLang('en-US')).toBe('en');
    expect(normalizeLang('fr-FR')).toBe('fr');
    expect(normalizeLang('ja')).toBe('ja');
    expect(normalizeLang('ko-KR')).toBe('ko');
  });
  it('handles empty input', () => {
    expect(normalizeLang('')).toBe('');
    expect(normalizeLang(null)).toBe('');
  });
});

describe('dayKey (UTC+8)', () => {
  it('cuts over at 16:00 UTC', () => {
    // 2026-10-27T15:59:59.999Z → 北京时间 23:59:59，仍是 27 日
    expect(dayKey(Date.parse('2026-10-27T15:59:59.999Z'))).toBe('2026-10-27');
    // 2026-10-27T16:00:00.000Z → 北京时间次日 00:00
    expect(dayKey(Date.parse('2026-10-27T16:00:00.000Z'))).toBe('2026-10-28');
  });
});

describe('screenBucket', () => {
  it('buckets widths', () => {
    expect(screenBucket(390)).toBe('s');
    expect(screenBucket(767)).toBe('s');
    expect(screenBucket(768)).toBe('m');
    expect(screenBucket(1024)).toBe('m');
    expect(screenBucket(1200)).toBe('l');
    expect(screenBucket('390')).toBe('s');
  });
  it('rejects non-numeric input', () => {
    expect(screenBucket(NaN)).toBe('');
    expect(screenBucket(undefined)).toBe('');
    expect(screenBucket(0)).toBe('');
    expect(screenBucket(-5)).toBe('');
  });
});

describe('rolesJson', () => {
  it('serializes role arrays, null otherwise', () => {
    expect(rolesJson({ sub: 'u1', roles: ['student'] })).toBe('["student"]');
    expect(rolesJson({ sub: 'u1', roles: ['admin', 'teacher'] })).toBe('["admin","teacher"]');
    expect(rolesJson({ sub: 'u1' })).toBe(null);
    expect(rolesJson({ sub: 'u1', roles: [] })).toBe(null);
    expect(rolesJson({ sub: 'u1', roles: 'admin' })).toBe(null);
    expect(rolesJson(null)).toBe(null);
  });
});
