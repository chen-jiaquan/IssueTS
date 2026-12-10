// 编码规则字段下拉选项与结构化规则转换。
// 第二项（中间配置）为固定文本，只允许数字或字母、最长 6 位，默认 issue；历史字段占位符仍兼容解析。
// 结构化配置：{ prefix: 'PRJ', middle: 'issue', seqLength: 4 }
//
// 中间配置：前端 input 与后端校验共用同一口径（1~6 位数字或字母）。
export const DEFAULT_CODE_RULE_MIDDLE = 'issue'
export const CODE_RULE_MIDDLE_PATTERN = /^[A-Za-z0-9]{1,6}$/
export const normalizeCodeRuleMiddle = (raw) => {
  const text = String(raw ?? '').trim()
  return CODE_RULE_MIDDLE_PATTERN.test(text) ? text : DEFAULT_CODE_RULE_MIDDLE
}

// 目标表 code 字段长度：projects/personnel 为 varchar(16)，issues 为 varchar(64)。
export const CODE_COLUMN_MAX_LENGTHS = { project: 16, personnel: 16, issue: 64 }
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
  project: { prefix: 'PRJ', middle: DEFAULT_CODE_RULE_MIDDLE, seqLength: 4 },
  personnel: { prefix: 'P', middle: DEFAULT_CODE_RULE_MIDDLE, seqLength: 4 },
  issue: { prefix: 'ISS', middle: DEFAULT_CODE_RULE_MIDDLE, seqLength: 4 },
}

export function codeRuleConfigToPattern(config) {
  const prefix = String(config?.prefix || '').trim().toUpperCase()
  const seqLength = Number(config?.seqLength) || 1
  // 历史配置存的是字段占位符数组，先按原样生成，直到用户保存新的中间配置。
  if (Array.isArray(config?.fields)) {
    const fields = [...new Set(config.fields)]
    return [prefix, ...fields.map((f) => `{${f}}`), `{SEQ:${seqLength}}`].filter(Boolean).join('-')
  }
  const middle = normalizeCodeRuleMiddle(config?.middle)
  return [prefix, middle, `{SEQ:${seqLength}}`].filter(Boolean).join('-')
}

export const DEFAULT_CODE_RULES = Object.fromEntries(
  Object.entries(DEFAULT_CODE_RULE_CONFIGS).map(([type, config]) => [type, codeRuleConfigToPattern(config)]),
)

// 兼容历史字符串规则：提取开头字母、中间配置与流水号位数。
export function codeRulePatternToConfig(pattern) {
  const text = String(pattern || '').trim()
  const seq = text.match(/\{SEQ(?::(\d{1,3}))?\}/)
  if (!seq) return null
  const head = text.slice(0, seq.index).replace(/^[-_\s]+|[-_\s]+$/g, '')
  const fields = [...text.matchAll(/\{([A-Z][A-Z0-9_]*)(?::\d+)?\}/g)]
    .map((m) => m[1])
    .filter((t) => t !== 'SEQ')
  if (fields.length) {
    // 历史动态字段占位符不能直接作为字面量中间配置，回落到默认值 issue。
    return { prefix: head.split('-')[0].toUpperCase(), middle: DEFAULT_CODE_RULE_MIDDLE, seqLength: Number(seq[1] || 1) }
  }
  // 新格式：PRJ-issue-{SEQ:4}，最后一段是中间配置。
  const parts = head.split('-').filter(Boolean)
  const prefix = parts.shift()?.toUpperCase() || ''
  const rawMiddle = parts.join('')
  return { prefix, middle: normalizeCodeRuleMiddle(rawMiddle), seqLength: Number(seq[1] || 1) }
}
