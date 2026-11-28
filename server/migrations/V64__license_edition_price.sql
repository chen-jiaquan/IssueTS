-- 许可管理：收费版本增加收费金额
ALTER TABLE license_editions
  ADD COLUMN IF NOT EXISTS price numeric(12,2) NOT NULL DEFAULT 0 CHECK (price >= 0);

COMMENT ON COLUMN license_editions.price IS '收费金额（元），0 表示免费或不收费';
