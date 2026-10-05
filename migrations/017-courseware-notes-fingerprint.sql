-- 017-courseware-notes-fingerprint.sql
-- 课件笔记加题目指纹（P2-4）：笔记按 (题型, 序号) 位置绑定题目，数据重建后同一位置可能换了题，答案会静默错位。
-- question_fingerprint = 作答时题目原文的短哈希（reader.js textHash：FNV-1a 32 位、逐 UTF-16 码元、不做规范化、base36），
-- 阅读器渲染时与当前题目的指纹比对，不一致就标「题目已更新」（答案照常显示）。
-- 可空：NULL = 旧笔记或旧客户端写入，不参与校验。只加一列，对既有行零影响。
--
-- 部署顺序：先在远端 D1 执行本迁移，再部署 functions/ 与 reader.js（同一次 deploy-blog.sh 即可）。
--   新 notes.js 的 GET/PUT 都会读写这一列，迁移没执行就上新代码会 500
--   （阅读器按"暂时无法同步"处理，作答留在本地不丢，但同步不了）。
--   npx wrangler d1 execute brianinchrist-db --remote --file=migrations/017-courseware-notes-fingerprint.sql
-- 先迁移、后代码期间旧代码照常工作：旧 notes.js 不碰这一列。
-- SQLite 的 ADD COLUMN 没有 IF NOT EXISTS：重复执行会报 duplicate column name 并失败，不改任何数据。

ALTER TABLE courseware_notes ADD COLUMN question_fingerprint TEXT;
