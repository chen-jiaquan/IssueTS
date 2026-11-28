-- 公司许可：新增生效时间与到期日，到期日默认生效后一年
ALTER TABLE license_companies
  ADD COLUMN IF NOT EXISTS effective_date date,
  ADD COLUMN IF NOT EXISTS expiry_date date;

UPDATE license_companies
SET effective_date = CURRENT_DATE
WHERE effective_date IS NULL;

UPDATE license_companies
SET expiry_date = (effective_date + interval '1 year')::date
WHERE expiry_date IS NULL;

ALTER TABLE license_companies ALTER COLUMN effective_date SET DEFAULT CURRENT_DATE;
ALTER TABLE license_companies ALTER COLUMN effective_date SET NOT NULL;
ALTER TABLE license_companies ALTER COLUMN expiry_date SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='ck_license_company_dates') THEN
    ALTER TABLE license_companies
      ADD CONSTRAINT ck_license_company_dates CHECK (expiry_date >= effective_date);
  END IF;
END $$;

COMMENT ON COLUMN license_companies.effective_date IS '许可生效日期';
COMMENT ON COLUMN license_companies.expiry_date IS '许可到期日期，默认生效后一年';
