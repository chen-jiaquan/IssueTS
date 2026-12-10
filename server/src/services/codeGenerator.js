// 统一编码生成：按系统设置中的规则拼接日期/单据必填字段/流水号，并保证目标档案内不重复。
// 流水号按项目隔离：问题、人员按所属项目；项目编码生成时尚无项目，按公司隔离。
import { pool } from '../db/pool.js'
import { HttpError, ERR } from '../utils/resp.js'
import { CODE_RULE_FIELD_SOURCE, CODE_COLUMN_MAX_LENGTHS } from '../constants/codeRules.js'
import { getCodeRule } from './settings.js'

const TABLES = { project: 'projects', personnel: 'personnel', issue: 'issues' }
const pad = (n) => String(n).padStart(2, '0')

function sanitizeCodeValue(value) {
  const text = String(value ?? '').normalize('NFKC')
    .replace(/[^\p{L}\p{N}]/gu, '')
    .slice(0, 8)
    .toUpperCase()
  return text || 'X'
}

function formatRule(rule, values) {
  return rule.replace(/\{([A-Z][A-Z0-9_]*|SEQ(?::\d{1,3})?)\}/g, (_, token) => {
    if (token.startsWith('SEQ')) {
      const width = token.includes(':') ? Number(token.split(':')[1]) : 1
      return String(values.seq).padStart(width, '0')
    }
    return values[token] ?? ''
  })
}

async function nextValue(type, scope, rule, day) {
  const safeScope = String(scope || '*').replace(/\|/g, '%7C')
  const scopeKey = `${type}|${safeScope}|${day}|${rule}`
  const { rows } = await pool.query(
    `INSERT INTO code_sequences(scope_key, next_value) VALUES ($1, 2)
     ON CONFLICT (scope_key) DO UPDATE SET next_value = code_sequences.next_value + 1
     RETURNING next_value - 1 AS next`, [scopeKey])
  return Number(rows[0].next)
}

// 生成结果必须能写入目标表的 code 字段；超限时抛出业务异常并写入服务端日志。
// HttpError 由全局中间件直接返回响应、不再进入 500 日志，因此这里显式记录。
export function assertGeneratedCodeFits(code, type, rule = '') {
  const max = CODE_COLUMN_MAX_LENGTHS[type] ?? 64
  if (code && code.length <= max) return code
  const reason = code
    ? `生成的编码长度 ${code.length} 超过 ${TABLES[type] || type}.code 字段上限 ${max}`
    : '生成了空编码'
  const error = new HttpError(500, ERR.SERVER, `${reason}（规则：${rule}）`)
  console.error(`[code-rule] ${error.message}`)
  throw error
}

// options.fields 传当前单据表单值；options.project 指定项目级规则及流水号范围。
export async function generateBusinessCode(type, options = {}) {
  const table = TABLES[type]
  if (!table) throw new HttpError(400, ERR.VALIDATION, `未知编码类型：${type}`)
  const rule = await getCodeRule(type, options.project ? [options.project] : [], null, null)
  const now = options.now instanceof Date ? options.now : new Date()
  const yyyy = String(now.getFullYear())
  const mm = pad(now.getMonth() + 1)
  const dd = pad(now.getDate())
  const doc = options.fields && typeof options.fields === 'object' ? options.fields : {}
  const projects = Array.isArray(doc.projects) ? doc.projects : (doc.projects ? [doc.projects] : [])
  const projectCode = String(options.project || doc.project || projects[0] || '')
  const companyCode = String(options.company_name || doc.company_name || '')
  const sequenceScope = String((options.scope ?? (type === 'project' ? companyCode : projectCode)) || '*')

  const values = {
    YYYY: yyyy,
    YY: yyyy.slice(-2),
    MM: mm,
    DD: dd,
    HH: pad(now.getHours()),
    MI: pad(now.getMinutes()),
    SS: pad(now.getSeconds()),
    YYYYMMDD: `${yyyy}${mm}${dd}`,
    YYMMDD: `${yyyy.slice(-2)}${mm}${dd}`,
    PROJECT: projectCode,
  }
  for (const [token, source] of Object.entries(CODE_RULE_FIELD_SOURCE)) {
    const raw = token === 'PROJECT' && doc[source] === undefined ? projectCode : doc[source]
    values[token] = sanitizeCodeValue(raw)
  }

  for (let i = 0; i < 20; i += 1) {
    const seq = await nextValue(type, sequenceScope, rule, values.YYYYMMDD)
    const code = formatRule(rule, { ...values, seq }).trim()
    assertGeneratedCodeFits(code, type, rule)
    const { rowCount } = await pool.query(`SELECT 1 FROM ${table} WHERE code=$1`, [code])
    if (!rowCount) return code
  }
  throw new HttpError(409, ERR.CONFLICT, '编码生成失败，请重试或调整编码规则')
}
