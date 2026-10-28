import { describe, it, expect } from 'vitest';
import { isValidPageId } from '../../functions/_utils/analytics.js';

describe('isValidPageId', () => {
  it('accepts the documented shapes', () => {
    expect(isValidPageId('home')).toBe(true);
    expect(isValidPageId('blog')).toBe(true);
    expect(isValidPageId('bookshelf')).toBe(true);
    expect(isValidPageId('library')).toBe(true);
    expect(isValidPageId('post:7323')).toBe(true);
    expect(isValidPageId('post:1')).toBe(true);
    expect(isValidPageId('post:12345678')).toBe(true);
    expect(isValidPageId('book:lordship_gospel')).toBe(true);
    expect(isValidPageId('ch:lordship_gospel/ch03')).toBe(true);
    expect(isValidPageId('ch:a/B-1_x')).toBe(true);
    expect(isValidPageId('page:/reset')).toBe(true);
    expect(isValidPageId('page:/lectures/2026/foo-bar_2')).toBe(true);
  });
  it('rejects malformed or dangerous values', () => {
    expect(isValidPageId('post:123456789')).toBe(false); // 9 位超限
    expect(isValidPageId('post:abc')).toBe(false);
    expect(isValidPageId('book:Lordship')).toBe(false); // 大写不允许
    expect(isValidPageId('ch:book')).toBe(false); // 缺章节
    expect(isValidPageId('ch:book/')).toBe(false);
    expect(isValidPageId('page:/../x')).toBe(false);
    expect(isValidPageId('page:/a?b=1')).toBe(false);
    expect(isValidPageId('https://evil.com')).toBe(false);
    expect(isValidPageId('javascript:alert(1)')).toBe(false);
    expect(isValidPageId('')).toBe(false);
    expect(isValidPageId(null)).toBe(false);
    expect(isValidPageId(undefined)).toBe(false);
    expect(isValidPageId('home ')).toBe(false);
  });
});
