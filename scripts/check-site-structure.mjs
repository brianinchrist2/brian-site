#!/usr/bin/env node
/**
 * 站点结构一致性检查 —— 新增书目 / 新目录页时最容易漏掉的几处守卫。
 *
 * 1. reader.js 的 KNOWN_BOOKS 必须与 library/ 下真实存在的 manifest.json 一一对应
 *    （少一个是漏登记，多一个会把 404 白名单放进去）。
 * 2. 每个 manifest 的每一章 file 都必须真实存在。
 * 3. manifest.id 必须与所在目录名一致（reader 按 ?book=<目录名> 取 manifest）。
 * 4. 站点主目录（首页 / 文章首页 / 书籍总目录 / 学习材料）的顶栏必须互相可达。
 *
 * 用法：node scripts/check-site-structure.mjs       有错退出 1
 */
import { readFileSync, readdirSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SITE = join(ROOT, 'brianinchrist');
const LIB = join(SITE, 'organicchurch/library');
const READER_JS = join(LIB, 'assets/js/reader.js');

const errors = [];

// 1 + 3 + 2：书目登记与 manifest 完整性
const src = readFileSync(READER_JS, 'utf-8');
const m = src.match(/var KNOWN_BOOKS = \[([^\]]*)\]/);
if (!m) {
  errors.push('reader.js: 找不到 KNOWN_BOOKS 定义');
} else {
  const listed = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
  const onDisk = existsSync(LIB)
    ? readdirSync(LIB, { withFileTypes: true })
        .filter((d) => d.isDirectory() && existsSync(join(LIB, d.name, 'manifest.json')))
        .map((d) => d.name)
    : [];

  for (const id of onDisk) if (!listed.includes(id)) errors.push(`KNOWN_BOOKS 漏登记：${id}`);
  for (const id of listed) if (!onDisk.includes(id)) errors.push(`KNOWN_BOOKS 多登记：${id}（library/ 下没有 manifest.json）`);

  for (const id of onDisk) {
    const man = JSON.parse(readFileSync(join(LIB, id, 'manifest.json'), 'utf-8'));
    if (man.id !== id) errors.push(`${id}/manifest.json: id 为 "${man.id}"，与目录名不一致`);
    for (const part of man.parts || []) {
      for (const ch of part.chapters || []) {
        if (!ch.file) errors.push(`${id}/${ch.id}: 缺少 file`);
        else if (!existsSync(join(LIB, id, ch.file))) errors.push(`${id}/${ch.id}: 文件不存在 ${ch.file}`);
      }
    }
  }
}

// 4：主目录顶栏互达
const HUBS = [
  ['index.html', '.'],
  ['organicchurch/index.html', 'organicchurch'],
  ['organicchurch/bookshelf/index.html', 'organicchurch'],
  ['organicchurch/materials/index.html', 'organicchurch'],
  ['organicchurch/library/index.html', 'organicchurch'],
];
for (const [rel] of HUBS) {
  if (!existsSync(join(SITE, rel))) { errors.push(`缺少页面：${rel}`); continue; }
  const html = readFileSync(join(SITE, rel), 'utf-8');
  for (const label of ['著作', '学习材料']) {
    if (!new RegExp(`class="nav-link[^"]*">${label}<`).test(html)) {
      errors.push(`${rel}: 顶栏缺少「${label}」入口`);
    }
  }
}

// 5：站内指向新材料目录的链接一律用目录形式，避免 Pages 对 index.html 的一次 308
for (const [rel] of HUBS) {
  if (!existsSync(join(SITE, rel))) continue;
  const html = readFileSync(join(SITE, rel), 'utf-8');
  for (const m of html.matchAll(/href="([^"]*materials\/index\.html[^"]*)"/g)) {
    errors.push(`${rel}: 学习材料入口写成 ${m[1]}，应写成目录形式（materials/）`);
  }
}

// 6：README 里承诺的静态回退页
if (!existsSync(join(SITE, '404.html'))) {
  errors.push('缺少 404.html —— 未命中路径会静默返回首页 HTML（缺一个 .md 也看不出来）');
}

if (errors.length) {
  console.error('站点结构检查未通过：');
  for (const e of errors) console.error('  ✗ ' + e);
  process.exit(1);
}
console.log('站点结构检查通过。');
