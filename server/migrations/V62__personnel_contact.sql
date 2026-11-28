-- 人员档案新增联系人电话与邮箱；用户注册及人员档案维护时必填。
ALTER TABLE personnel ADD COLUMN IF NOT EXISTS phone varchar(32);
ALTER TABLE personnel ADD COLUMN IF NOT EXISTS email varchar(128);
COMMENT ON COLUMN personnel.phone IS '联系人电话';
COMMENT ON COLUMN personnel.email IS '联系人邮箱';
