-- 注册说明文案：联系人电话改为手机（仅更新仍为旧默认值的记录，不覆盖管理员自定义说明）
UPDATE system_settings
SET value = '名称、岗位、所属公司、手机、邮箱、所属项目必填；人员编码由系统自动生成，提交后进入人员档案待审核，通过后生成用户账号',
    updated_at = now()
WHERE setting_key = 'user_registration_text:default'
  AND value = '编码、名称、岗位、联系人电话、邮箱、所属项目必填；提交后进入人员档案待审核，通过后生成用户账号';
