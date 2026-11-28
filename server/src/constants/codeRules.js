// 编码规则字段下拉选项与结构化规则转换。
// 第二项配置 = 年月日 + 当前单据允许的字段；全局默认下 PROJECT 字段锁定必选。
// 结构化配置：{ prefix: 'PRJ', fields: ['YYMMDD'], seqLength: 4 }
const DATE_FIELDS = [
  { token: 'YYMMDD', label: '年月日（YYMMDD）', sample: '261128' },
].map((f) => ({ ...f, group: '日期字段' }))

// 各单据只允许的字段，其他日期与单据字段不再提供。
const DOCUMENT_FIELDS = {
  project: [
    { token: 'NAME', label: '项目名称（NAME）', sample: '示例项目' },
    { token: 'COMPANY_NAME', label: '公司名称（COMPANY_NAME）', sample: '示例科技' },
  ],
  personnel: [
    { token: 'PROJECT', label: '所属项目（PROJECT）', sample: 'PRJ001' },
  ],
  issue: [
    { token: 'PROJECT', label: '项目（PROJECT）', sample: 'PRJ001' },
  ],
}

export const CODE_RULE_TYPES = Object.keys(DOCUMENT_FIELDS)

export const CODE_RULE_FIELD_OPTIONS = Object.fromEntries(CODE_RULE_TYPES.map((type) => [
  type,
  [...DATE_FIELDS, ...DOCUMENT_FIELDS[type].map((f) => ({ ...f, group: '单据字段' }))],
]))

export const CODE_RULE_FIELD_TOKENS_BY_TYPE = Object.fromEntries(Object.entries(CODE_RULE_FIELD_OPTIONS)
  .map(([type, fields]) => [type, fields.map((f) => f.token)]))

// 全局默认（未指定项目）时锁定必选的字段；具体项目可按需增删其他字段。
export const CODE_RULE_GLOBAL_LOCKED_TOKENS = {
  project: [],
  personnel: ['PROJECT'],
  issue: ['PROJECT'],
}

export const CODE_RULE_FIELD_TOKENS = [...new Set(Object.values(CODE_RULE_FIELD_TOKENS_BY_TYPE).flat())]
export const CODE_RULE_FIELDS = CODE_RULE_FIELD_TOKENS.map((token) => ({
  token,
  label: token,
  sample: token,
}))

// 字段占位符到单据字段的取值映射（PROJECT 由生成时显式传入首个项目）。
export const CODE_RULE_FIELD_SOURCE = {
  NAME: 'name',
  COMPANY_NAME: 'company_name',
  MANAGER_NAME: 'manager_name',
  MANAGER_PHONE: 'manager_phone',
  MANAGER_EMAIL: 'manager_email',
  ROLE: 'role',
  PHONE: 'phone',
  EMAIL: 'email',
  PROJECT: 'project',
  DESC: 'desc',
  PRIORITY: 'priority',
  STATUS: 'status',
}

export const DEFAULT_CODE_RULE_CONFIGS = {
  project: { prefix: 'PRJ', fields: ['YYMMDD'], seqLength: 4 },
  personnel: { prefix: 'P', fields: ['YYMMDD', 'PROJECT'], seqLength: 4 },
  issue: { prefix: 'ISS', fields: ['YYMMDD', 'PROJECT'], seqLength: 4 },
}

export function codeRuleConfigToPattern(config) {
  const prefix = String(config?.prefix || '').trim().toUpperCase()
  const fields = Array.isArray(config?.fields) ? [...new Set(config.fields)] : []
  const seqLength = Number(config?.seqLength) || 1
  return [prefix, ...fields.map((f) => `{${f}}`), `{SEQ:${seqLength}}`].filter(Boolean).join('-')
}

export const DEFAULT_CODE_RULES = Object.fromEntries(
  Object.entries(DEFAULT_CODE_RULE_CONFIGS).map(([type, config]) => [type, codeRuleConfigToPattern(config)]),
)

// 兼容历史字符串规则：提取开头字母、字段占位符与流水号位数。
export function codeRulePatternToConfig(pattern) {
  const text = String(pattern || '').trim()
  const seq = text.match(/\{SEQ(?::(\d{1,3}))?\}/)
  if (!seq) return null
  const firstBrace = text.indexOf('{')
  const prefix = text.slice(0, firstBrace).replace(/[-_\s]+$/g, '').trim().toUpperCase()
  const fields = [...text.matchAll(/\{([A-Z][A-Z0-9_]*)(?::\d+)?\}/g)]
    .map((m) => m[1])
    .filter((t) => t !== 'SEQ')
  return { prefix, fields: [...new Set(fields)], seqLength: Number(seq[1] || 1) }
}
