-- 018-reader-annotation-lines.sql
-- 阅读器标注增加"线条"：线型（下划线/双划线/曲线/虚线）与线条颜色，独立于底色。
-- 空串 = 无线条 / 自动跟随底色。增量加列，对既有行默认无害。

ALTER TABLE reader_annotations ADD COLUMN style TEXT NOT NULL DEFAULT '';
ALTER TABLE reader_annotations ADD COLUMN line_color TEXT NOT NULL DEFAULT '';
