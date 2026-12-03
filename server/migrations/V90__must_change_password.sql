-- 首次登录强制改密：新建/种子账号置 true，用户自行修改密码后清零。
ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN users.must_change_password IS '首次登录或重置密码后必须修改密码';
