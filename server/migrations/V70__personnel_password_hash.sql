-- 注册时填写的登录密码以 bcrypt 哈希暂存在人员档案，审核通过下推用户时优先使用。
ALTER TABLE personnel ADD COLUMN IF NOT EXISTS password_hash varchar(255);
COMMENT ON COLUMN personnel.password_hash IS '注册时填写的登录密码哈希（bcrypt），仅用于下推用户账号；不对外展示';
