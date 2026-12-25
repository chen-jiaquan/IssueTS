// 注册/项目申请链路的集成式单元测试：真实 Express 路由 + 校验器，数据库用内存替身。
import test, { after, afterEach, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import bcrypt from 'bcryptjs'
import os from 'node:os'
import path from 'node:path'
import { rm } from 'node:fs/promises'

process.env.NODE_ENV = 'test'
process.env.LICENSE_FILE_SECRET ||= 'test-only-license-file-secret-32chars'
process.env.LICENSE_FILE_PATH ||= path.join(os.tmpdir(), `issuests-license-test-${process.pid}`)
const testPrivateDir = path.join(os.tmpdir(), `issuests-private-test-${process.pid}`)
process.env.PRIVATE_DIR ||= testPrivateDir

const { default: app } = await import('../src/app.js')
const { pool } = await import('../src/db/pool.js')
const { signAccess } = await import('../src/middleware/auth.js')
const {
  updateUser, MANAGED_BUTTON_CODES, putRolePerms, getRoleActionPerms, putRoleActionPerms,
} = await import('../src/services/archives.js')
const { setIdleTimeoutMinutes, sweepIdleSessions } = await import('../src/services/sessions.js')
const { getIssueExportLimit, setIssueExportLimit } = await import('../src/services/settings.js')
const { createIssue, updateIssue, assign, getIssueBySeq, listIssues } = await import('../src/services/issues.js')
const { listNotices, listAggregatedTodos } = await import('../src/services/home.js')
const { ISSUE_FORM_FIELDS } = await import('../src/constants/issueFields.js')
const { notifyPlanOwnerChange } = await import('../src/services/issueNotices.js')
const { FILTERABLE } = await import('../src/schemas/issues.js')
const {
  nextPlanVersionNo, planCompareKey, mapPlanLinks, planVersionDeleteError, planLeafCount, snapshotStatus,
} = await import('../src/services/projectPlanVersions.js')
const {
  isLockedPlanDateStatus, shouldClearPlanVersions, resolveUpdatedPlanStatus, batchSavePlans, comparePlanOrder,
} = await import('../src/services/projectPlans.js')
const { assertProjectsVisible } = await import('../src/middleware/scope.js')
const { assertLoginCompany, assertLoginProject } = await import('../src/services/auth.js')
const { aggregateTodoQuery } = await import('../src/schemas/stats.js')
const { validationResult } = await import('express-validator')
const { denyReadonlyFields } = await import('../src/middleware/rbac.js')
const { monitorTargets } = await import('../src/services/monitor.js')
const {
  assertOnlineUserLimit, syncCompaniesFromProjects, upsertCompanyLicense,
} = await import('../src/services/license.js')
const { writeLicenseFile, readLicenseFile } = await import('../src/services/licenseFile.js')
const { DEFAULT_USER_PASSWORD } = await import('../src/services/settings.js')

const PERSONNEL_COLS = [
  'code', 'name', 'role', 'group', 'company_name', 'color', 'phone', 'email', 'day_rate', 'projects',
  'enabled', 'preset', 'status', 'applied_at', 'reviewed_by', 'reviewed_at', 'review_note',
]
const PROJECT_COLS = [
  'code', 'name', 'company_name', 'edition_code', 'note', 'color', 'contract_man_days', 'enabled', 'preset',
  'status', 'applicant', 'applied_at', 'manager_code', 'manager_name', 'manager_phone', 'manager_email',
  'reviewed_by', 'reviewed_at', 'review_note',
]
const USER_COLS = ['id', 'username', 'person', 'personnel_code', 'company_name', 'role_code', 'status', 'projects', 'preset', 'must_change_password']

const rowsOf = (rows = []) => ({ rows, rowCount: rows.length })
const compact = (sql) => String(sql).replace(/\s+/g, ' ').replace(/\s*=\s*/g, '=').trim()
const pick = (row, cols) => Object.fromEntries(cols.map((c) => [c, row?.[c] ?? null]))
const asArray = (value) => (Array.isArray(value) ? value : typeof value === 'string' ? JSON.parse(value) : [])
const baseLicenseFile = (companies = []) => ({
  version: 1,
  updated_at: new Date().toISOString(),
  auto_enable: true,
  companies,
})
const baselineLicenseCompanies = () => [
  { id: 1, company_name: '演示公司', license_count: 0, project_count: 0, enabled: true, effective_date: '2000-01-01', expiry_date: '2099-12-31' },
  { id: 2, company_name: '其他公司', license_count: 0, project_count: 0, enabled: true, effective_date: '2000-01-01', expiry_date: '2099-12-31' },
]
const setLicenseCompanies = async (companies) => {
  const current = await readLicenseFile()
  await writeLicenseFile({ ...current, companies, updated_at: new Date().toISOString() })
}
const setLicenseAutoEnable = async (enabled) => {
  const current = await readLicenseFile()
  await writeLicenseFile({ ...current, auto_enable: enabled, updated_at: new Date().toISOString() })
}

function personnelFixture(overrides = {}) {
  return {
    code: 'P001', name: '既有人员', role: 'R03', group: null, company_name: '演示公司', color: null,
    phone: '13700000000', email: 'old@example.com', day_rate: 0, projects: ['ACTIVE1'], enabled: true,
    preset: false, status: '已生效', applied_at: null, reviewed_by: null, reviewed_at: null,
    review_note: null, password_hash: 'hash', ...overrides,
  }
}

function projectFixture(overrides = {}) {
  return {
    code: 'EXIST1', name: '已有项目', company_name: '演示公司', edition_code: null, note: null, color: null,
    contract_man_days: null, enabled: false, preset: false, status: '申请中', applicant: null,
    applied_at: null, manager_code: null, manager_name: null, manager_phone: null, manager_email: null,
    reviewed_by: null, reviewed_at: null, review_note: null, ...overrides,
  }
}

function issueFixture(overrides = {}) {
  return {
    id: 1, seq: 1, code: 'ISS-1', project: 'ACTIVE1', desc: '登录页面报错', reporter: '提交人',
    owner: '原负责人', developer: '原开发', stage: '开发中', type: '缺陷', module: '登录',
    priority: 'H', impact: '中', status: '进行中', pending_test: '否', customer_test: '否',
    reported_at: null, plan_start: null, plan_end: null, resolved_at: null, customer_test_done: null,
    track: null, custom_fields: null, version: 1, created_by: 'pm', updated_at: null,
    ...overrides,
  }
}

function createDb() {
  const state = {
    roles: [
      { code: 'R01', name: '管理员' },
      { code: 'R02', name: '项目经理' },
      { code: 'R03', name: '开发工程师' },
    ],
    projects: [projectFixture({
      code: 'ACTIVE1', name: '已生效项目', company_name: '其他公司', status: '已生效', enabled: true,
    })],
    personnel: [],
    users: [
      {
        id: 1, username: 'admin', password_hash: 'hash', person: '系统管理员', personnel_code: null,
        role_code: 'R01', status: '启用', projects: ['ALL'], preset: true,
      },
      {
        id: 2, username: 'pm', password_hash: 'hash', person: '项目负责人', personnel_code: 'PM001',
        role_code: 'R02', status: '启用', projects: ['ACTIVE1'], preset: false,
      },
    ],
    sessions: [
      { id: 1, user_id: 1, username: 'admin', login_project: 'ALL' },
      { id: 2, user_id: 2, username: 'pm', login_project: 'ALL' },
    ],
    settings: [],
    appMeta: [],
    sequences: new Map(),
    editions: [{ code: 'FREE', max_online_users: 10, default_license_count: 1, max_projects: 0, enabled: true }],
    licenseCompanies: [],
    issues: [],
    issue_logs: [],
    notices: [],
    notice_types: [
      { name: '通知', enabled: true },
      { name: '公告', enabled: true },
      { name: '提醒', enabled: true },
    ],
    buttonDefs: [],
    buttonGrants: [],
    monitorPermsEnabled: false,
  }
  const calls = []
  let nextUserId = 3
  let nextSettingId = 1

  const personnelRow = (p) => pick(p, [...PERSONNEL_COLS, 'password_hash'])
  const projectRow = (p) => pick(p, PROJECT_COLS)
  const userRow = (u) => pick(u, USER_COLS)
  const noticeRow = (n) => pick(n, [
    'id', 'type', 'title', 'content', 'date', 'pinned', 'created_by', 'created_at',
    'projects', 'recipients', 'groups', 'issue_seq', 'plan_id',
  ])

  function query(sql, params = []) {
    const s = compact(sql)
    calls.push({ sql: s, params })

    if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(s)) return rowsOf([])
    if (s.startsWith('INSERT INTO code_sequences')) {
      const next = state.sequences.get(params[0]) || 1
      state.sequences.set(params[0], next + 1)
      return rowsOf([{ next }])
    }
    if (s.startsWith('SELECT code, name FROM roles ORDER BY code')) {
      return rowsOf(state.roles.map((r) => pick(r, ['code', 'name'])))
    }
    if (s.startsWith('SELECT code, name, company_name FROM projects WHERE status')) {
      return rowsOf(state.projects.filter((p) => p.status === '已生效' && p.enabled)
        .map((p) => pick(p, ['code', 'name', 'company_name'])))
    }
    if (s.startsWith('SELECT code, name, btrim(company_name) AS company_name FROM projects')) {
      return rowsOf(state.projects.filter((p) => p.status === '已生效' && p.enabled)
        .map((p) => ({ code: p.code, name: p.name, company_name: String(p.company_name ?? '').trim() })))
    }
    if (s.startsWith('SELECT code, name FROM roles WHERE code=$1 OR name=$1')) {
      const rows = state.roles.filter((r) => r.code === params[0] || r.name === params[0])
        .sort((a, b) => Number(b.code === params[0]) - Number(a.code === params[0]) || a.code.localeCompare(b.code))
      return rowsOf(rows.map((r) => pick(r, ['code', 'name'])))
    }
    if (s.startsWith('SELECT code, name FROM roles WHERE code=$1') || s.startsWith('SELECT code FROM roles WHERE code=$1')) {
      const cols = s.includes('code, name') ? ['code', 'name'] : ['code']
      return rowsOf(state.roles.filter((r) => r.code === params[0]).map((r) => pick(r, cols)))
    }
    if (s.startsWith('SELECT id, setting_key AS key, projects, value FROM system_settings')) {
      return rowsOf(state.settings
        .filter((r) => r.key === params[0] || r.key.startsWith(`${params[0]}:`))
        .map((r) => pick(r, ['id', 'key', 'projects', 'value'])))
    }
    if (s.startsWith('INSERT INTO system_settings')) {
      const row = {
        id: nextSettingId++, key: params[0], projects: asArray(params[1]), value: params[2],
      }
      state.settings.push(row)
      return rowsOf([pick(row, ['id', 'key', 'projects', 'value'])])
    }
    if (s.startsWith('UPDATE system_settings SET value=$2')) {
      const row = state.settings.find((r) => Number(r.id) === Number(params[0]))
      if (row) {
        row.value = params[1]
        if (s.includes('projects=$3')) row.projects = asArray(params[2])
      }
      return rowsOf(row ? [pick(row, ['id', 'key', 'projects', 'value'])] : [])
    }
    if (s.startsWith('SELECT value FROM app_meta WHERE key=$1') || s.includes('SELECT value FROM system_settings WHERE setting_key=$1')) {
      return rowsOf([])
    }
    if (s.startsWith('SELECT 1 FROM projects WHERE code=$1')) {
      return rowsOf(state.projects.some((p) => p.code === params[0]) ? [{}] : [])
    }
    if (s.startsWith('SELECT 1 FROM personnel WHERE code=$1')) {
      return rowsOf(state.personnel.some((p) => p.code === params[0]) ? [{}] : [])
    }
    if (s.startsWith('SELECT 1 FROM users WHERE username=$1')) {
      return rowsOf(state.users.some((u) => String(u.username).toLowerCase() === String(params[0]).toLowerCase()) ? [{}] : [])
    }
    if (s.includes('FROM personnel') && s.includes('btrim(company_name)') && s.includes('lower(trim(name))')) {
      const [company, name, exclude] = params
      return rowsOf(state.personnel.filter((p) =>
        String(p.company_name || '').trim() === String(company || '').trim()
        && String(p.name || '').trim().toLowerCase() === String(name || '').trim().toLowerCase()
        && (!exclude || p.code !== exclude)).slice(0, 1).map(personnelRow))
    }
    if (s.startsWith('SELECT status FROM personnel WHERE code=$1')) {
      const person = state.personnel.find((p) => p.code === params[0])
      return rowsOf(person ? [{ status: person.status }] : [])
    }
    if (s.includes('FROM personnel WHERE code=$1')) {
      const person = state.personnel.find((p) => p.code === params[0])
      return rowsOf(person ? [personnelRow(person)] : [])
    }
    if (s.startsWith('SELECT id FROM users WHERE personnel_code=$1 OR username')) {
      const rows = state.users.filter((u) => u.personnel_code === params[0]
        || String(u.username).toLowerCase() === String(params[1]).toLowerCase())
      return rowsOf(rows.slice(0, 1).map(userRow))
    }
    if (s.startsWith('SELECT id FROM users WHERE personnel_code=$1')) {
      return rowsOf(state.users.filter((u) => u.personnel_code === params[0]).map(userRow))
    }
    if (s.startsWith('SELECT id FROM users WHERE lower(trim(person))')
      || s.startsWith('SELECT id, username FROM users WHERE lower(trim(person))')) {
      const rows = state.users.filter((u) =>
        String(u.person ?? '').trim().toLowerCase() === String(params[0] ?? '').trim().toLowerCase()
        && String(u.company_name ?? '').trim() === String(params[1] ?? '').trim()
        && Number(u.id) !== Number(params[2]))
      return rowsOf(rows.map(userRow))
    }
    if (s.startsWith('SELECT u.id, u.username') && s.includes('FROM users u LEFT JOIN roles')
      && s.includes('btrim(u.person)')) {
      const key = String(params[0] ?? '').trim()
      const lowerKey = key.toLowerCase()
      const rows = state.users.filter((u) =>
        String(u.username ?? '').toLowerCase() === lowerKey
        || String(u.person ?? '').trim().toLowerCase() === lowerKey)
        .sort((a, b) => Number(b.username === key) - Number(a.username === key)
          || Number(String(b.person ?? '').trim() === key) - Number(String(a.person ?? '').trim() === key)
          || a.id - b.id)
      return rowsOf(rows.map((u) => ({
        ...userRow(u), role_name: state.roles.find((r) => r.code === u.role_code)?.name ?? null,
        password_hash: u.password_hash,
      })))
    }
    if (s.startsWith('SELECT u.id, u.username') && s.includes('FROM users u LEFT JOIN roles')) {
      const user = state.users.find((u) => Number(u.id) === Number(params[0]))
      if (!user) return rowsOf([])
      const role = state.roles.find((r) => r.code === user.role_code)
      return rowsOf([{ ...userRow(user), role_name: role?.name ?? null, password_hash: user.password_hash }])
    }
    if (s.startsWith('SELECT username, preset, person, personnel_code, company_name, role_code, projects FROM users WHERE id=$1')) {
      const user = state.users.find((u) => Number(u.id) === Number(params[0]))
      return rowsOf(user ? [userRow(user)] : [])
    }
    if (s.startsWith('SELECT id, username, person, personnel_code, role_code, projects FROM users WHERE id=$1')) {
      const user = state.users.find((u) => Number(u.id) === Number(params[0]))
      return rowsOf(user ? [userRow(user)] : [])
    }
    if (s.startsWith('INSERT INTO role_permissions(role_code, project_code, perm_code) SELECT role_code')
      || s.startsWith('INSERT INTO role_permissions(role_code, project_code, perm_code) SELECT $1, $2')
      || s.startsWith('INSERT INTO role_button_permissions(role_code, project_code, perm_code) SELECT role_code')
      || s.startsWith('INSERT INTO role_button_permissions(role_code, project_code, perm_code) SELECT $1, $2')
      || s.startsWith('INSERT INTO role_button_permissions(role_code, project_code, perm_code) VALUES')) {
      return rowsOf([])
    }
    if (s.startsWith('SELECT p.code FROM role_permissions')) {
      const perms = ['R01', 'R02'].includes(params[0])
      ? ['SECURITY_TAB_USERS', 'SECURITY_TAB_SETTINGS', 'SECURITY_TAB_LICENSE', 'USER_MANAGE',
        'ARCHIVE_TAB_PERSONNEL', 'ARCHIVE_TAB_PROJECTS',
        'ARCHIVE_CREATE', 'ARCHIVE_EDIT', 'ARCHIVE_DELETE', 'PLAN_IMPORT',
        ...(state.monitorPermsEnabled ? ['SECURITY_TAB_USER_MONITOR'] : [])] : []
      return rowsOf(perms.map((code) => ({ code })))
    }
    if (s.startsWith('SELECT perm_code FROM role_button_permissions')) {
      return rowsOf((state.buttonGrants || []).map((code) => ({ perm_code: code })))
    }
    if (s.startsWith('SELECT code FROM permissions WHERE is_menu=false')) {
      return rowsOf((state.buttonDefs || []).map((code) => ({ code })))
    }
    if (s.startsWith('SELECT module, field_key, mode FROM role_field_permissions')
      || s.startsWith('SELECT key, module FROM custom_fields')) {
      return rowsOf([])
    }
    if (s.startsWith('SELECT code FROM projects WHERE') && s.includes('code=ANY($1)')) {
      const codes = asArray(params[0])
      return rowsOf(state.projects.filter((p) => codes.includes(p.code)
        && (!s.includes("status='已生效'") || p.status === '已生效')).map((p) => ({ code: p.code })))
    }
    if (s.startsWith('SELECT btrim(company_name) AS company_name, count(*)::int AS project_count')) {
      const counts = new Map()
      for (const project of state.projects) {
        const company = String(project.company_name ?? '').trim()
        if (!company) continue
        counts.set(company, (counts.get(company) || 0) + 1)
      }
      return rowsOf([...counts].map(([company_name, project_count]) => ({ company_name, project_count })))
    }
    if (s.includes('AS limit_value') && s.includes('FROM license_companies')) {
      const company = String(params[0] || '').trim()
      const license = state.licenseCompanies.find((c) => String(c.company_name).trim() === company)
      if (!license) return rowsOf([])
      const column = s.includes('project_count') ? 'project_count' : 'license_count'
      return rowsOf([{
        limit_value: Number(license[column] || 0),
        enabled: license.enabled !== false,
        effective_date: license.effective_date || '2000-01-01',
        expiry_date: license.expiry_date || '2099-12-31',
      }])
    }
    if (s.startsWith('SELECT count(DISTINCT s.user_id)::int AS n FROM user_sessions')) {
      const company = String(params[0] || '').trim()
      const userIds = state.sessions
        .filter((session) => {
          if (session.ended_at) return false
          const project = state.projects.find((p) => p.code === session.login_project)
          return String(project?.company_name ?? '').trim() === company
        })
        .map((session) => session.user_id)
      return rowsOf([{ n: new Set(userIds).size }])
    }
    if (s.startsWith('SELECT count(*)::int AS n FROM projects WHERE btrim(company_name)')) {
      const company = String(params[0] || '').trim()
      const exclude = String(params[1] || '').trim()
      const n = state.projects.filter((p) =>
        String(p.company_name ?? '').trim() === company
        && p.status !== '已拒绝'
        && (!exclude || String(p.code).trim() !== exclude)).length
      return rowsOf([{ n }])
    }
    if (s.includes("FROM license_editions WHERE code='FREE'")) {
      return rowsOf(state.editions.filter((e) => e.code === 'FREE' && e.enabled))
    }
    if (s.startsWith('INSERT INTO license_companies')) {
      const company = String(params[0] || '').trim()
      let row = state.licenseCompanies.find((c) => String(c.company_name).trim() === company)
      if (!row) {
        row = { company_name: company }
        state.licenseCompanies.push(row)
      }
      Object.assign(row, { edition_code: params[1], enabled: true })
      return rowsOf([row])
    }
    if (s.startsWith('INSERT INTO personnel')) {
      const [code, name, role, group, companyName, color, phone, email, , projects, enabled, preset, status, appliedAt, passwordHash] = params
      const person = {
        code, name, role, group, company_name: companyName, color, phone, email, day_rate: 0,
        projects: asArray(projects), enabled: enabled ?? true, preset: preset ?? false, status,
        applied_at: appliedAt, reviewed_by: null, reviewed_at: null, review_note: null,
        password_hash: passwordHash,
      }
      state.personnel.push(person)
      return rowsOf([personnelRow(person)])
    }
    if (s.startsWith('UPDATE personnel SET')) {
      const person = state.personnel.find((p) => p.code === params[0])
      if (person && s.includes('projects=$2::jsonb')) {
        Object.assign(person, {
          projects: asArray(params[1]), status: params[2], enabled: params[3],
          reviewed_by: params[4], review_note: params[5],
        })
      } else if (person && s.includes('status=$2')) {
        Object.assign(person, {
          status: params[1], enabled: params[2], reviewed_by: params[3], review_note: params[4],
        })
      } else if (person && s.includes("status='已生效'")) {
        Object.assign(person, {
          projects: asArray(params[3]), status: '已生效', enabled: true,
          reviewed_by: params[4], review_note: params[5],
        })
      } else if (person) {
        person.phone = params[1] || person.phone
        person.email = params[2] || person.email
      }
      return rowsOf(person && s.includes('RETURNING') ? [personnelRow(person)] : [])
    }
    if (s.startsWith('INSERT INTO projects')) {
      const [code, name, companyName, applicant, appliedAt, managerCode, managerName, managerPhone, managerEmail] = params
      const project = projectFixture({
        code, name, company_name: companyName, applicant, applied_at: appliedAt, manager_code: managerCode,
        manager_name: managerName, manager_phone: managerPhone, manager_email: managerEmail,
      })
      state.projects.push(project)
      return rowsOf([projectRow(project)])
    }
    if (s.startsWith('DELETE FROM projects WHERE code=$1')) {
      const index = state.projects.findIndex((p) => p.code === params[0])
      if (index >= 0) state.projects.splice(index, 1)
      return rowsOf([])
    }
    if (s.startsWith('UPDATE projects SET name=COALESCE')) {
      const project = state.projects.find((p) => p.code === params[0])
      if (!project) return rowsOf([])
      const fields = ['name', 'note', 'color', 'contract_man_days', 'enabled', 'preset',
        'company_name', 'manager_name', 'manager_phone', 'manager_email']
      fields.forEach((field, i) => {
        if (params[i + 1] !== null && params[i + 1] !== undefined) project[field] = params[i + 1]
      })
      return rowsOf([projectRow(project)])
    }
    if (s.startsWith('UPDATE projects SET status=$2')) {
      const project = state.projects.find((p) => p.code === params[0])
      if (!project) return rowsOf([])
      Object.assign(project, {
        status: params[1], enabled: params[2], reviewed_by: params[3], review_note: params[4],
      })
      return rowsOf([projectRow(project)])
    }
    if (s.includes('FROM projects WHERE code=$1')) {
      const project = state.projects.find((p) => p.code === params[0])
      return rowsOf(project ? [projectRow(project)] : [])
    }
    if (s.startsWith('INSERT INTO users')) {
      const [username, passwordHash, person, personnelCode, roleCode, status, projects, preset, companyName] = params
      const user = {
        id: nextUserId++, username, password_hash: passwordHash, person, personnel_code: personnelCode,
        company_name: companyName ?? null, role_code: roleCode, status: status ?? '启用',
        projects: asArray(projects), preset: Boolean(preset), must_change_password: true,
      }
      state.users.push(user)
      return rowsOf([userRow(user)])
    }
    if (s.startsWith('UPDATE users SET password_hash=$1, must_change_password=')) {
      const user = state.users.find((u) => Number(u.id) === Number(params[2]))
      if (!user) return rowsOf([])
      user.password_hash = params[0]
      user.must_change_password = !!params[1]
      return rowsOf([userRow(user)])
    }
    if (s.startsWith('UPDATE users SET')) {
      const user = state.users.find((u) => Number(u.id) === Number(params[0]))
      if (!user) return rowsOf([])
      Object.assign(user, {
        person: params[1] ?? user.person, role_code: params[2] ?? user.role_code, status: params[3] ?? user.status,
        projects: params[4] === null ? user.projects : asArray(params[4]), password_hash: params[5] ?? user.password_hash,
        preset: params[6] ?? user.preset, personnel_code: params[7] ?? user.personnel_code,
        company_name: params[8] === undefined ? user.company_name : params[8],
        must_change_password: params[9] === null || params[9] === undefined
          ? user.must_change_password : params[9],
      })
      return rowsOf([userRow(user)])
    }
    if (s.startsWith('SELECT DISTINCT login_project FROM user_sessions')) {
      const projects = [...new Set(state.sessions
        .filter((x) => !x.ended_at)
        .map((x) => x.login_project || null))]
      return rowsOf(projects.map((login_project) => ({ login_project })))
    }
    if (s.startsWith('SELECT login_project FROM user_sessions WHERE id=$1')) {
      const session = state.sessions.find((x) => x.id === params[0])
      return rowsOf(session ? [{ login_project: session.login_project }] : [])
    }
    if (s.startsWith('UPDATE user_sessions SET ended_at')) return rowsOf([])
    if (s.startsWith('UPDATE user_sessions SET last_seen_at')) return rowsOf([{}])

    // ---------- 问题单与工作台提醒 ----------
    if (s.startsWith('SELECT enabled FROM personnel WHERE name=$1')) {
      return rowsOf(state.personnel.filter((p) => p.name === params[0])
        .map((p) => ({ enabled: p.enabled })))
    }
    if (s.startsWith('SELECT "group" FROM personnel WHERE name=$1 AND enabled=true LIMIT 1')) {
      const person = state.personnel.find((p) => p.name === params[0] && p.enabled)
      return rowsOf(person ? [{ group: person.group ?? null }] : [])
    }
    if (s.startsWith('SELECT enabled FROM projects WHERE code=$1')) {
      const project = state.projects.find((p) => p.code === params[0])
      return rowsOf(project ? [{ enabled: project.enabled }] : [])
    }
    if (s.startsWith('SELECT enabled, project_code FROM dict_items WHERE dict_key=$1 AND value=$2')) {
      return rowsOf([{ enabled: true, project_code: null }])
    }
    if (s.startsWith('SELECT i.*, (SELECT json_agg') && s.includes('FROM issues i WHERE i.seq=$1')) {
      const issue = state.issues.find((i) => Number(i.seq) === Number(params[0]))
      return rowsOf(issue ? [{ ...issue, logs: [] }] : [])
    }
    if (s.startsWith('SELECT count(*)::int AS total FROM issues')) {
      return rowsOf([{ total: state.issues.length }])
    }
    if (s.startsWith('SELECT i.*, (SELECT count(*)::int FROM issue_logs')) {
      return rowsOf(state.issues.map((i) => ({ ...i, logs_count: 0 })))
    }
    if (s.startsWith('UPDATE issues SET')) {
      const issue = state.issues.find((i) => Number(i.id) === Number(params[0]))
      if (!issue) return rowsOf([])
      const setSql = s.slice(s.indexOf('SET ') + 4, s.indexOf(' WHERE '))
      for (const m of setSql.matchAll(/(?:"?([a-z_]+)"?)\s*=\s*\$(\d+)/g)) {
        issue[m[1].replace(/"/g, '')] = params[Number(m[2]) - 1]
      }
      issue.version = Number(issue.version || 0) + 1
      issue.updated_at = new Date().toISOString()
      return rowsOf([issue])
    }
    if (s.startsWith('SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM issues')) {
      const next = state.issues.reduce((max, i) => Math.max(max, Number(i.seq) || 0), 0) + 1
      return rowsOf([{ next }])
    }
    if (s.startsWith('SELECT 1 FROM issues WHERE code=$1')) {
      return rowsOf(state.issues.some((i) => i.code === params[0]) ? [{}] : [])
    }
    if (s.startsWith('INSERT INTO issues(')) {
      const prefix = 'INSERT INTO issues('
      const cols = s.slice(s.indexOf(prefix) + prefix.length, s.indexOf(') VALUES'))
        .split(',').map((c) => c.trim().replace(/"/g, ''))
      const issue = issueFixture({
        id: state.issues.length + 1,
        seq: params[0],
        code: params[cols.indexOf('code')],
        version: 1,
        created_by: params[cols.length],
        updated_at: null,
      })
      cols.forEach((col, idx) => { issue[col] = params[idx] })
      state.issues.push(issue)
      return rowsOf([issue])
    }
    if (s.startsWith('INSERT INTO issue_logs')) {
      const [issueId, issueSeq, changedBy, fieldKey, fieldLabel, beforeValue, afterValue] = params
      state.issue_logs.push({
        issue_id: issueId, issue_seq: issueSeq, changed_by: changedBy, field_key: fieldKey,
        field_label: fieldLabel, before_value: beforeValue, after_value: afterValue,
      })
      return rowsOf([{}])
    }
    if (s.startsWith('SELECT name FROM notice_types WHERE enabled=true AND name IN')) {
      const type = ['提醒', '通知'].map((name) => state.notice_types.find((t) => t.name === name && t.enabled))
        .find(Boolean)
      return rowsOf(type ? [{ name: type.name }] : [])
    }
    if (s.startsWith('SELECT code, name FROM personnel WHERE code = ANY')) {
      const codes = asArray(params[0])
      return rowsOf(state.personnel.filter((p) => codes.includes(p.code))
        .map((p) => ({ code: p.code, name: p.name })))
    }
    if (s.startsWith('SELECT id FROM notices')) {
      return rowsOf(state.notices.map((n) => ({ id: n.id })))
    }
    if (s.startsWith('INSERT INTO notices')) {
      const [id, type, title, content, createdBy, projects, recipients, issueSeq, recipientCodes, planId] = params
      const notice = {
        id, type, title, content, date: new Date().toISOString().slice(0, 10), pinned: false,
        created_by: createdBy, created_at: new Date().toISOString(), projects: asArray(projects),
        recipients: asArray(recipients), recipient_codes: asArray(recipientCodes || []),
        groups: [], issue_seq: issueSeq ?? null, plan_id: planId ?? null,
      }
      state.notices.push(notice)
      return rowsOf([{ id: notice.id }])
    }
    if (s.startsWith('SELECT n.id, n.type, n.title, n.content') && s.includes('FROM notices n')) {
      if (!params.length) return rowsOf(state.notices.map(noticeRow))
      const [person, group, username] = params
      const rows = state.notices.filter((n) =>
        n.created_by === username
        || (!n.recipients?.length && !n.groups?.length)
        || n.recipients?.includes(person)
        || (group && n.groups?.includes(group)))
      return rowsOf(rows.map(noticeRow))
    }
    if (s.startsWith('WITH agg AS (')) {
      return rowsOf(state.issues.map((i) => ({
        source: 'issue', type: '问题', ref: String(i.id), ref_no: String(i.seq),
        ref_code: i.code || String(i.seq), title: i.desc, owner: null, owner_code: null,
        start_date: i.plan_start, due_date: i.plan_end, status: i.status,
        projects: [i.project], prio: i.priority,
      })))
    }
    if (s === 'SELECT code FROM projects') return rowsOf(state.projects.map((p) => ({ code: p.code })))
    if (s === 'SELECT * FROM work_calendars ORDER BY project, year') return rowsOf([])
    if (s === 'SELECT id FROM project_plans') return rowsOf([])

    throw new Error(`测试中未预期的 SQL: ${s}`)
  }

  return { state, calls, query }
}

let db
let server
let baseUrl
let originalQuery
let originalConnect

beforeEach(async () => {
  await writeLicenseFile(baseLicenseFile(baselineLicenseCompanies()))
  db = createDb()
  originalQuery = pool.query
  originalConnect = pool.connect
  pool.query = db.query
  pool.connect = async () => ({ query: db.query, release() {} })
  server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance))
  })
  baseUrl = `http://127.0.0.1:${server.address().port}`
})

afterEach(async () => {
  server.closeAllConnections?.()
  await new Promise((resolve) => server.close(resolve))
  pool.query = originalQuery
  pool.connect = originalConnect
})

after(async () => {
  await rm(process.env.LICENSE_FILE_PATH, { force: true })
  await rm(testPrivateDir, { recursive: true, force: true })
})

async function request(path, { method = 'GET', body, token } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: res.status, data: await res.json() }
}

const adminToken = () => signAccess({ sub: 1, username: 'admin', sid: 1 })
const pmToken = () => signAccess({ sub: 2, username: 'pm', sid: 2 })

function addUser(overrides = {}) {
  const id = Math.max(...db.state.users.map((u) => u.id)) + 1
  const user = {
    id, username: `user${id}`, password_hash: 'hash', person: `用户${id}`, personnel_code: null,
    role_code: 'R03', status: '启用', projects: ['ACTIVE1'], preset: false, ...overrides, id,
  }
  db.state.users.push(user)
  db.state.sessions.push({ id, user_id: id, username: user.username, login_project: 'ALL' })
  return signAccess({ sub: id, username: user.username, sid: id })
}

const registrationPayload = (overrides = {}) => ({
  name: '王五', password: 'Pass@123', role: 'R03', company_name: '演示公司2', phone: '13900000000',
  email: 'wangwu@example.com', group: '研发组', projects: ['ACTIVE1'], ...overrides,
})

const applicationPayload = (overrides = {}) => ({
  name: '演示项目', company_name: '演示公司', applicant: '张三',
  applied_at: '2026-01-15T10:00:00.000Z', manager_name: '李四', manager_phone: '13800000000',
  manager_email: 'lisi@example.com', password: 'Pass@123', ...overrides,
})

async function submitRegistration(overrides = {}) {
  const res = await request('/api/registration', { method: 'POST', body: registrationPayload(overrides) })
  assert.equal(res.status, 200, JSON.stringify(res.data))
  return res.data.data
}

async function submitApplication(overrides = {}) {
  const res = await request('/api/project-applications', { method: 'POST', body: applicationPayload(overrides) })
  assert.equal(res.status, 200, JSON.stringify(res.data))
  return res.data.data
}

// ---------- 用户注册 ----------

test('注册选项只返回已生效项目，并过滤系统管理员角色', async () => {
  db.state.projects.push(projectFixture({ code: 'PENDING1', name: '待审核项目', status: '申请中' }))
  const res = await request('/api/registration/options')
  assert.equal(res.status, 200)
  assert.deepEqual(res.data.data.projects.map((p) => p.code), ['ACTIVE1'])
  assert.equal(res.data.data.projects[0].company_name, '其他公司')
  assert.ok(!res.data.data.roles.some((r) => r.code === 'R01' || r.name === '管理员'))
  assert.ok(res.data.data.roles.some((r) => r.code === 'R03'))
})

test('公开查重接口只返回是否存在，缺少参数时校验失败', async () => {
  db.state.personnel.push(personnelFixture({ company_name: '演示公司', name: '张三' }))
  const query = new URLSearchParams({ company_name: '演示公司', name: '张三' })
  const found = await request(`/api/registration/duplicate?${query}`)
  assert.equal(found.status, 200)
  // 不回传内部人员编码/公司信息，避免被匿名枚举。
  assert.deepEqual(found.data.data, { exists: true })

  const missing = await request('/api/registration/duplicate?company_name=%E6%BC%94%E7%A4%BA%E5%85%AC%E5%8F%B8')
  assert.equal(missing.status, 400)
  assert.ok(missing.data.details.some((d) => d.field === 'name'))
})

test('用户注册成功：写入待审核人员档案、生成登录账号但不提前创建用户', async () => {
  const data = await submitRegistration()
  assert.equal(data.status, '申请中')
  assert.equal(data.username, data.code.toLowerCase())
  assert.equal(data.name, '王五')
  assert.equal(db.state.users.filter((u) => u.person === '王五').length, 0)

  const person = db.state.personnel.find((p) => p.name === '王五')
  assert.equal(person.enabled, false)
  assert.equal(person.role, 'R03')
  assert.deepEqual(person.projects, ['ACTIVE1'])
  assert.ok(bcrypt.compareSync('Pass@123', person.password_hash))
  assert.ok(!JSON.stringify(data).includes('password_hash'))
})

test('用户注册参数校验覆盖必填项、密码长度、邮箱与项目列表', async () => {
  const payload = registrationPayload({ password: '123', email: 'not-an-email', projects: [] })
  delete payload.name
  const res = await request('/api/registration', { method: 'POST', body: payload })
  assert.equal(res.status, 400)
  const fields = res.data.details.map((d) => d.field)
  for (const field of ['name', 'password', 'email', 'projects']) {
    assert.ok(fields.includes(field), `应校验字段 ${field}，实际：${fields.join(',')}`)
  }
})

test('用户注册拒绝多个所属项目', async () => {
  const res = await request('/api/registration', {
    method: 'POST', body: registrationPayload({ projects: ['ACTIVE1', 'ACTIVE2'] }),
  })
  assert.equal(res.status, 400)
  assert.ok(res.data.details.some((d) => d.field === 'projects'))
  assert.equal(db.state.personnel.filter((p) => p.name === '王五').length, 0)
})

test('用户注册拒绝管理员岗位和公司+姓名重复', async () => {
  const admin = await request('/api/registration', {
    method: 'POST', body: registrationPayload({ role: 'R01' }),
  })
  assert.equal(admin.status, 403)
  assert.ok(admin.data.details.some((d) => d.field === 'role'))

  db.state.personnel.push(personnelFixture({ company_name: '演示公司2', name: '王五' }))
  const duplicate = await request('/api/registration', { method: 'POST', body: registrationPayload() })
  assert.equal(duplicate.status, 409)
  assert.ok(duplicate.data.message.includes('不允许重复注册'))
})

test('项目经理审核通过用户注册后生成用户账号并启用人员', async () => {
  const applied = await submitRegistration()
  const res = await request(`/api/registration/${applied.code}/review`, {
    method: 'PUT', body: { approve: true, note: '同意' }, token: pmToken(),
  })
  assert.equal(res.status, 200, JSON.stringify(res.data))
  assert.equal(res.data.data.status, '已生效')
  assert.equal(res.data.data.enabled, true)
  assert.equal(res.data.data.review_note, '同意')

  const person = db.state.personnel.find((p) => p.code === applied.code)
  const user = db.state.users.find((u) => u.personnel_code === applied.code)
  assert.ok(user)
  assert.equal(user.username, applied.code.toLowerCase())
  assert.equal(user.role_code, 'R03')
  assert.equal(user.status, '启用')
  assert.equal(user.company_name, '演示公司2')
  assert.equal(user.password_hash, person.password_hash)
})

test('拒绝用户注册：人员标记已拒绝且不生成登录账号', async () => {
  const applied = await submitRegistration()
  const res = await request(`/api/registration/${applied.code}/review`, {
    method: 'PUT', body: { approve: false, note: '信息不符' }, token: adminToken(),
  })
  assert.equal(res.status, 200)
  assert.equal(res.data.data.status, '已拒绝')
  assert.equal(db.state.users.filter((u) => u.personnel_code === applied.code).length, 0)
  assert.equal(db.state.personnel.find((p) => p.code === applied.code).enabled, false)
})

test('用户注册审核校验登录态、角色、申请存在性与重复审核', async () => {
  const applied = await submitRegistration()
  const path = `/api/registration/${applied.code}/review`
  const body = { approve: true }

  const anonymous = await request(path, { method: 'PUT', body })
  assert.equal(anonymous.status, 401)

  const outsider = await request(path, { method: 'PUT', body, token: addUser() })
  assert.equal(outsider.status, 403)

  const missing = await request('/api/registration/NOT_EXIST/review', {
    method: 'PUT', body, token: adminToken(),
  })
  assert.equal(missing.status, 404)

  const first = await request(path, { method: 'PUT', body, token: adminToken() })
  assert.equal(first.status, 200)
  const second = await request(path, { method: 'PUT', body, token: adminToken() })
  assert.equal(second.status, 409)
})

test('审核间隔出现同名账号时用户注册审核拒绝覆盖账号', async () => {
  const applied = await submitRegistration()
  db.state.users.push({
    id: 99, username: applied.code.toLowerCase(), password_hash: 'hash', person: '冲突账号',
    personnel_code: null, role_code: 'R03', status: '启用', projects: ['ACTIVE1'], preset: false,
  })
  const res = await request(`/api/registration/${applied.code}/review`, {
    method: 'PUT', body: { approve: true }, token: adminToken(),
  })
  assert.equal(res.status, 409)
  assert.ok(res.data.message.includes('登录账号已存在'))
})

// ---------- 项目注册/申请 ----------

test('项目申请成功：项目待审核、负责人档案待审核且不提前创建账号', async () => {
  const data = await submitApplication()
  assert.equal(data.status, '申请中')
  assert.equal(data.manager_name, '李四')
  assert.equal(data.manager_phone, '13800000000')
  assert.equal(data.manager_email, 'lisi@example.com')
  assert.equal(data.enabled, false)
  assert.equal(db.state.users.filter((u) => u.person === '李四').length, 0)

  const person = db.state.personnel.find((p) => p.name === '李四')
  assert.equal(person.status, '申请中')
  assert.equal(person.enabled, false)
  assert.deepEqual(person.projects, [])
  assert.ok(bcrypt.compareSync('Pass@123', person.password_hash))
})

test('项目申请参数校验覆盖名称、负责人、邮箱和密码', async () => {
  const payload = applicationPayload({ manager_email: 'bad-email', password: '123' })
  delete payload.name
  const res = await request('/api/project-applications', { method: 'POST', body: payload })
  assert.equal(res.status, 400)
  const fields = res.data.details.map((d) => d.field)
  for (const field of ['name', 'manager_email', 'password']) {
    assert.ok(fields.includes(field), `应校验字段 ${field}，实际：${fields.join(',')}`)
  }
})

test('项目申请忽略外部传入的编码，始终按系统规则生成', async () => {
  const data = await submitApplication({ code: 'MANUAL1' })
  assert.notEqual(data.code, 'MANUAL1')
  assert.match(data.code, /^PRJ-issue-\d{4}$/)
  assert.ok(db.state.projects.some((p) => p.code === data.code))
})

test('项目申请遇到同名负责人时拒绝，确认复用后不提前授予项目权限', async () => {
  db.state.personnel.push(personnelFixture({ company_name: '演示公司', name: '李四', code: 'OLD01' }))
  const conflict = await request('/api/project-applications', { method: 'POST', body: applicationPayload() })
  assert.equal(conflict.status, 409)
  assert.ok(conflict.data.message.includes('确认使用已有人员'))

  const reused = await submitApplication({ update_existing: true })
  assert.equal(reused.manager_code, 'OLD01')
  const person = db.state.personnel.find((p) => p.code === 'OLD01')
  assert.ok(!person.projects.includes(reused.code))
  assert.equal(person.password_hash, 'hash')
})

test('项目申请不受公司项目数上限限制', async () => {
  await setLicenseCompanies([{ id: 1, company_name: '演示公司', license_count: 0, project_count: 1, enabled: true, effective_date: '2000-01-01', expiry_date: '2099-12-31' }])
  db.state.projects.push(projectFixture({
    code: 'EXIST1', name: '已有项目', company_name: '演示公司', status: '已生效', enabled: true,
  }))
  const before = db.state.projects.length
  const res = await request('/api/project-applications', { method: 'POST', body: applicationPayload() })
  assert.equal(res.status, 200, JSON.stringify(res.data))
  assert.equal(db.state.projects.length, before + 1)
})

test('项目档案新增不受公司项目数上限限制', async () => {
  await setLicenseCompanies([{ id: 1, company_name: '演示公司', license_count: 0, project_count: 1, enabled: true, effective_date: '2000-01-01', expiry_date: '2099-12-31' }])
  db.state.projects.push(projectFixture({
    code: 'EXIST1', name: '已有项目', company_name: '演示公司', status: '已生效', enabled: true,
  }))
  const before = db.state.projects.length
  const res = await request('/api/archives/projects', {
    method: 'POST', token: adminToken(),
    body: { name: '新增项目', company_name: '演示公司' },
  })
  assert.equal(res.status, 200, JSON.stringify(res.data))
  assert.equal(db.state.projects.length, before + 1)
})

test('项目档案编辑变更公司不受目标公司项目数上限限制', async () => {
  await setLicenseCompanies([{ id: 1, company_name: '演示公司', license_count: 0, project_count: 1, enabled: true, effective_date: '2000-01-01', expiry_date: '2099-12-31' }])
  db.state.projects.push(projectFixture({
    code: 'EXIST1', name: '已有项目', company_name: '演示公司', status: '已生效', enabled: true,
  }))
  const res = await request('/api/archives/projects/ACTIVE1', {
    method: 'PUT', token: adminToken(),
    body: { name: '改名', company_name: '演示公司' },
  })
  assert.equal(res.status, 200, JSON.stringify(res.data))
  assert.equal(db.state.projects.find((p) => p.code === 'ACTIVE1').company_name, '演示公司')
})

test('项目档案编辑未变更公司时正常保存', async () => {
  await setLicenseCompanies([{ id: 1, company_name: '其他公司', license_count: 0, project_count: 1, enabled: true, effective_date: '2000-01-01', expiry_date: '2099-12-31' }])
  const res = await request('/api/archives/projects/ACTIVE1', {
    method: 'PUT', token: adminToken(),
    body: { name: '改名' },
  })
  assert.equal(res.status, 200, JSON.stringify(res.data))
  assert.equal(db.state.projects.find((p) => p.code === 'ACTIVE1').name, '改名')
})

test('公司未配置许可时项目申请仍成功并按自动启用开关补建许可', async () => {
  await setLicenseCompanies([])
  const before = db.state.projects.length
  const res = await request('/api/project-applications', { method: 'POST', body: applicationPayload() })
  assert.equal(res.status, 200, JSON.stringify(res.data))
  assert.equal(db.state.projects.length, before + 1)
  const created = (await readLicenseFile()).companies.find((row) => row.company_name === '演示公司')
  assert.ok(created)
  assert.equal(created.enabled, true)
})

test('公司未配置许可时登录并发校验被拒绝', async () => {
  await setLicenseCompanies([])
  await assert.rejects(
    () => assertOnlineUserLimit('未配置公司'),
    /未配置许可/,
  )
})

test('公司许可未启用时登录并发校验被拒绝', async () => {
  await setLicenseCompanies([{
    id: 1, company_name: '演示公司', license_count: 0, project_count: 0, enabled: false,
    effective_date: '2000-01-01', expiry_date: '2099-12-31',
  }])
  await assert.rejects(
    () => assertOnlineUserLimit('演示公司'),
    /未启用/,
  )
})

test('公司许可未生效或已到期时登录并发校验被拒绝', async () => {
  const license = {
    id: 1, company_name: '演示公司', license_count: 0, project_count: 0, enabled: true,
    effective_date: '2099-01-01', expiry_date: '2099-12-31',
  }
  await setLicenseCompanies([license])
  await assert.rejects(() => assertOnlineUserLimit('演示公司'), /未生效/)
  license.effective_date = '2000-01-01'
  license.expiry_date = '2020-01-01'
  await setLicenseCompanies([license])
  await assert.rejects(() => assertOnlineUserLimit('演示公司'), /已到期/)
})

test('未指定公司主体时不参与公司许可校验', async () => {
  await setLicenseCompanies([])
  await assertOnlineUserLimit('')
})

test('从项目档案同步新增公司许可时默认启用', async () => {
  db.state.projects.push(projectFixture({
    code: 'SYNC1', name: '同步项目', company_name: '新同步公司', status: '已生效', enabled: true,
  }))
  const result = await syncCompaniesFromProjects()
  assert.equal(result.created, 1)
  const created = (await readLicenseFile()).companies.find((row) => row.company_name === '新同步公司')
  assert.ok(created)
  assert.equal(created.enabled, true)
})

test('项目申请自动建立公司许可时默认启用', async () => {
  await setLicenseCompanies([])
  const saved = await upsertCompanyLicense('自动建立公司')
  assert.equal(saved.enabled, true)
  const created = (await readLicenseFile()).companies.find((row) => row.company_name === '自动建立公司')
  assert.ok(created)
  assert.equal(created.enabled, true)
})

test('关闭自动启动许可后新增公司默认停用且需手动启用', async () => {
  const { saveCompany } = await import('../src/services/license.js')
  await setLicenseAutoEnable(false)
  assert.equal((await readLicenseFile()).auto_enable, false)
  db.state.projects.push(projectFixture({
    code: 'SYNC2', name: '同步项目2', company_name: '关闭同步公司', status: '已生效', enabled: true,
  }))
  const result = await syncCompaniesFromProjects()
  assert.equal(result.created, 1)
  const synced = (await readLicenseFile()).companies.find((row) => row.company_name === '关闭同步公司')
  assert.equal(synced.enabled, false)
  const applied = await upsertCompanyLicense('关闭申请公司')
  assert.equal(applied.enabled, false)
  const created = await saveCompany({ company_name: '手工新增公司', license_count: 0, project_count: 0 })
  assert.equal(created.enabled, false)
  const enabled = await saveCompany({ id: created.id, company_name: '手工新增公司', enabled: true })
  assert.equal(enabled.enabled, true)
})

test('自动启动许可默认开启且不覆盖已有公司的停用状态', async () => {
  const { saveCompany } = await import('../src/services/license.js')
  assert.equal((await readLicenseFile()).auto_enable, true)
  const legacy = await readLicenseFile()
  await writeLicenseFile({ version: 1, updated_at: legacy.updated_at, companies: legacy.companies })
  assert.equal((await readLicenseFile()).auto_enable, true)
  await setLicenseCompanies([{
    id: 1, company_name: '停用公司', license_count: 1, project_count: 0, enabled: false,
    effective_date: '2000-01-01', expiry_date: '2099-12-31',
  }])
  const saved = await saveCompany({ id: 1, company_name: '停用公司' })
  assert.equal(saved.enabled, false)
  const fresh = await saveCompany({ company_name: '自动启用公司', license_count: 0, project_count: 0 })
  assert.equal(fresh.enabled, true)
})

test('管理员可切换自动启动许可开关并校验参数', async () => {
  const res = await request('/api/license/auto-enable', {
    method: 'PUT', token: adminToken(), body: { enabled: false },
  })
  assert.equal(res.status, 200, JSON.stringify(res.data))
  assert.equal((await readLicenseFile()).auto_enable, false)
  const invalid = await request('/api/license/auto-enable', {
    method: 'PUT', token: adminToken(), body: { enabled: 'yes' },
  })
  assert.equal(invalid.status, 400, JSON.stringify(invalid.data))
})

test('公司许可按 license_count 拦截同时在线用户', async () => {
  await setLicenseCompanies([{
    id: 1, company_name: '其他公司', license_count: 1, project_count: 0, enabled: true,
    effective_date: '2000-01-01', expiry_date: '2099-12-31',
  }])
  db.state.sessions[0].login_project = 'ACTIVE1'
  db.state.sessions[1].login_project = 'ACTIVE1'
  await assert.rejects(
    () => assertOnlineUserLimit('其他公司'),
    /最多允许 1 个同时在线许可用户/,
  )
})

test('项目档案新增不受公司许可启用和有效期限制', async () => {
  const license = {
    id: 1, company_name: '演示公司', project_count: 0, license_count: 0, enabled: true,
    effective_date: '2099-01-01', expiry_date: '2099-12-31',
  }
  await setLicenseCompanies([license])
  const future = await request('/api/archives/projects', {
    method: 'POST', token: adminToken(),
    body: { name: '未生效公司项目', company_name: '演示公司' },
  })
  assert.equal(future.status, 200, JSON.stringify(future.data))

  license.effective_date = '2000-01-01'
  license.expiry_date = '2020-01-01'
  await setLicenseCompanies([license])
  const expired = await request('/api/archives/projects', {
    method: 'POST', token: adminToken(),
    body: { name: '过期公司项目', company_name: '演示公司' },
  })
  assert.equal(expired.status, 200, JSON.stringify(expired.data))
})

test('管理员审核通过项目申请：项目生效并下推负责人账号', async () => {
  const { code } = await submitApplication()
  const res = await request(`/api/project-applications/${code}/review`, {
    method: 'PUT', body: { approve: true, note: '批准' }, token: adminToken(),
  })
  assert.equal(res.status, 200, JSON.stringify(res.data))
  assert.equal(res.data.data.status, '已生效')
  assert.equal(res.data.data.enabled, true)
  assert.equal(res.data.data.review_note, '批准')

  const person = db.state.personnel.find((p) => p.name === '李四')
  assert.equal(person.status, '已生效')
  assert.ok(person.projects.includes(code))
  const user = db.state.users.find((u) => u.personnel_code === person.code)
  assert.ok(user)
  assert.equal(user.role_code, 'R02')
  assert.equal(user.status, '启用')
  assert.equal(user.company_name, '演示公司')
  assert.ok(user.projects.includes(code))
  assert.equal(user.password_hash, person.password_hash)
})

test('拒绝项目申请：项目被拒绝且负责人档案保持禁用', async () => {
  const { code } = await submitApplication()
  const res = await request(`/api/project-applications/${code}/review`, {
    method: 'PUT', body: { approve: false }, token: adminToken(),
  })
  assert.equal(res.status, 200)
  assert.equal(res.data.data.status, '已拒绝')
  assert.equal(res.data.data.enabled, false)
  const person = db.state.personnel.find((p) => p.name === '李四')
  assert.equal(person.status, '已拒绝')
  assert.equal(person.enabled, false)
  assert.equal(db.state.users.filter((u) => u.person === '李四').length, 0)
})

test('项目申请审核校验登录态、管理员角色、申请存在性与重复审核', async () => {
  const { code } = await submitApplication()
  const path = `/api/project-applications/${code}/review`
  const body = { approve: true }

  const anonymous = await request(path, { method: 'PUT', body })
  assert.equal(anonymous.status, 401)

  const manager = await request(path, { method: 'PUT', body, token: pmToken() })
  assert.equal(manager.status, 403)

  const missing = await request('/api/project-applications/NOT_EXIST/review', {
    method: 'PUT', body, token: adminToken(),
  })
  assert.equal(missing.status, 404)

  const first = await request(path, { method: 'PUT', body, token: adminToken() })
  assert.equal(first.status, 200)
  const second = await request(path, { method: 'PUT', body, token: adminToken() })
  assert.equal(second.status, 409)
})

test('负责人档案同步失败时回滚已插入的项目申请', async () => {
  db.state.roles = db.state.roles.filter((r) => r.code !== 'R02')
  const before = db.state.projects.length
  const res = await request('/api/project-applications', { method: 'POST', body: applicationPayload() })
  assert.equal(res.status, 400)
  assert.equal(db.state.projects.length, before)
})

test('用户管理重置密码后使用新密码可通过登录校验', async () => {
  const before = db.state.users.find((u) => u.username === 'pm')
  assert.ok(!bcrypt.compareSync('NewPass@123', before.password_hash))
  await updateUser(before.id, {
    username: before.username,
    role_code: before.role_code,
    status: before.status,
    projects: before.projects,
    password: 'NewPass@123',
  }, { profile: { role_code: 'R01', role: '管理员' }, scope: null })
  const after = db.state.users.find((u) => u.id === before.id)
  assert.ok(bcrypt.compareSync('NewPass@123', after.password_hash))
})

test('用户管理重置密码接口写入新密码', async () => {
  const before = db.state.users.find((u) => u.username === 'pm')
  before.company_name = '演示公司'
  const res = await request(`/api/archives/users/${before.id}`, {
    method: 'PUT', token: adminToken(),
    body: {
      username: before.username, person: before.person, role_code: before.role_code,
      status: before.status, projects: before.projects, company_name: '演示公司', password: 'HttpPass@123',
    },
  })
  assert.equal(res.status, 200, JSON.stringify(res.data))
  const after = db.state.users.find((u) => u.id === before.id)
  assert.ok(bcrypt.compareSync('HttpPass@123', after.password_hash))
})

test('用户管理重置密码不受历史同名 person 数据影响', async () => {
  const target = db.state.users.find((u) => u.username === 'pm')
  target.company_name = '演示公司'
  db.state.users.push({ ...target, id: 99, username: 'pm2', personnel_code: null })
  const res = await request(`/api/archives/users/${target.id}`, {
    method: 'PUT', token: adminToken(),
    body: { username: target.username, role_code: target.role_code, company_name: '演示公司', password: 'DupPass@123' },
  })
  assert.equal(res.status, 200, JSON.stringify(res.data))
  const after = db.state.users.find((u) => u.id === target.id)
  assert.ok(bcrypt.compareSync('DupPass@123', after.password_hash))
})

test('用户新增所属公司必填规则与所属项目一致', async () => {
  const base = {
    username: 'newuser', person: '新用户', role_code: 'R03', projects: ['ACTIVE1'], password: 'Pass@123',
  }
  const missingForNonAdmin = await request('/api/archives/users', {
    method: 'POST', token: pmToken(), body: base,
  })
  assert.equal(missingForNonAdmin.status, 400)
  assert.ok(missingForNonAdmin.data.details.some((d) => d.field === 'company_name'))

  const adminBlank = await request('/api/archives/users', {
    method: 'POST', token: adminToken(), body: { ...base, username: 'adminblank' },
  })
  assert.equal(adminBlank.status, 200, JSON.stringify(adminBlank.data))
  assert.equal(adminBlank.data.data.company_name, null)

  const created = await request('/api/archives/users', {
    method: 'POST', token: adminToken(), body: { ...base, company_name: '演示公司' },
  })
  assert.equal(created.status, 200, JSON.stringify(created.data))
  assert.equal(created.data.data.company_name, '演示公司')

  const multi = await request('/api/archives/users', {
    method: 'POST', token: adminToken(),
    body: { ...base, username: 'multicompany', person: '多公司用户', company_name: '公司A、公司B' },
  })
  assert.equal(multi.status, 200, JSON.stringify(multi.data))
  assert.equal(multi.data.data.company_name, '公司A、公司B')
})

test('用户新增按姓名+公司判重：同名不同公司允许，同名同公司拒绝', async () => {
  const base = { person: '同名用户', role_code: 'R03', projects: ['ACTIVE1'], password: 'Pass@123' }
  const first = await request('/api/archives/users', {
    method: 'POST', token: adminToken(),
    body: { ...base, username: 'same1', company_name: '公司A' },
  })
  assert.equal(first.status, 200, JSON.stringify(first.data))

  const otherCompany = await request('/api/archives/users', {
    method: 'POST', token: adminToken(),
    body: { ...base, username: 'same2', company_name: '公司B' },
  })
  assert.equal(otherCompany.status, 200, JSON.stringify(otherCompany.data))

  const duplicate = await request('/api/archives/users', {
    method: 'POST', token: adminToken(),
    body: { ...base, username: 'same3', company_name: '公司A' },
  })
  assert.equal(duplicate.status, 409)
  assert.ok(duplicate.data.message.includes('公司「公司A」'))
})

test('登录支持用户编码和人员姓名', async () => {
  const user = db.state.users.find((u) => u.username === 'pm')
  user.password_hash = bcrypt.hashSync('Pass@123', 10)

  const byCode = await request('/api/auth/login-projects', {
    method: 'POST', body: { username: 'pm', password: 'Pass@123' },
  })
  assert.equal(byCode.status, 200, JSON.stringify(byCode.data))
  assert.equal(byCode.data.data.is_admin, false)
  assert.deepEqual(byCode.data.data.projects.map((p) => p.code), ['ACTIVE1'])

  const byName = await request('/api/auth/login-projects', {
    method: 'POST', body: { username: '项目负责人', password: 'Pass@123' },
  })
  assert.equal(byName.status, 200, JSON.stringify(byName.data))
  assert.deepEqual(byName.data.data.projects.map((p) => p.code), ['ACTIVE1'])

  const wrong = await request('/api/auth/login-projects', {
    method: 'POST', body: { username: '项目负责人', password: 'Wrong@123' },
  })
  assert.equal(wrong.status, 401)

  // 用户编码大小写容错：密码仍严格校验。
  const upper = await request('/api/auth/login-projects', {
    method: 'POST', body: { username: 'PM', password: 'Pass@123' },
  })
  assert.equal(upper.status, 200, JSON.stringify(upper.data))
  assert.deepEqual(upper.data.data.projects.map((p) => p.code), ['ACTIVE1'])

  const upperWrongPwd = await request('/api/auth/login-projects', {
    method: 'POST', body: { username: 'PM', password: 'Wrong@123' },
  })
  assert.equal(upperWrongPwd.status, 401)

  // 管理员标记下发，且允许空公司/空项目登录；非管理员空公司/空项目仍被拒绝。
  const admin = db.state.users.find((u) => u.username === 'admin')
  admin.password_hash = bcrypt.hashSync('Admin@123', 10)
  const adminOptions = await request('/api/auth/login-projects', {
    method: 'POST', body: { username: 'admin', password: 'Admin@123' },
  })
  assert.equal(adminOptions.status, 200, JSON.stringify(adminOptions.data))
  assert.equal(adminOptions.data.data.is_admin, true)
  assert.deepEqual(adminOptions.data.data.projects.map((p) => p.code), ['ACTIVE1'])

  // 管理员可不选公司与项目；普通用户仍强制选择。
  await assertLoginCompany(admin, '', '')
  await assertLoginProject(admin, '')
  await assert.rejects(() => assertLoginCompany(user, '', ''), /请选择登录公司/)
  await assert.rejects(() => assertLoginProject(user, ''), /请选择登录项目/)
})

test('人员姓名对应多个账号时提示使用编码登录', async () => {
  const hash = bcrypt.hashSync('Pass@123', 10)
  const user = db.state.users.find((u) => u.username === 'pm')
  user.password_hash = hash
  db.state.users.push({
    id: 99, username: 'pm2', password_hash: hash, person: '项目负责人', personnel_code: 'PM002',
    role_code: 'R03', status: '启用', projects: ['ACTIVE1'], preset: false,
  })

  const ambiguous = await request('/api/auth/login-projects', {
    method: 'POST', body: { username: '项目负责人', password: 'Pass@123' },
  })
  assert.equal(ambiguous.status, 400, JSON.stringify(ambiguous.data))
  assert.ok(ambiguous.data.details.some((d) => d.field === 'username'))

  const byCode = await request('/api/auth/login-projects', {
    method: 'POST', body: { username: 'pm2', password: 'Pass@123' },
  })
  assert.equal(byCode.status, 200, JSON.stringify(byCode.data))
})

test('人员档案允许同一人员分配不同公司的项目', async () => {
  db.state.projects.push(projectFixture({
    code: 'ACTIVE2', name: '另一公司项目', company_name: '演示公司', status: '已生效', enabled: true,
  }))
  const res = await request('/api/archives/personnel', {
    method: 'POST', token: adminToken(),
    body: {
      name: '跨公司人员', role: 'R03', company_name: '其他公司', phone: '13700000001',
      email: 'cross@example.com', projects: ['ACTIVE1', 'ACTIVE2'],
    },
  })
  assert.equal(res.status, 200, JSON.stringify(res.data))
  assert.deepEqual(res.data.data.projects, ['ACTIVE1', 'ACTIVE2'])
})

test('无操作自动下线配置按项目优先于全局并随登录态下发', async () => {
  await setIdleTimeoutMinutes(30)
  await setIdleTimeoutMinutes(5, { projects: ['ACTIVE1'] })
  const session = db.state.sessions.find((s) => s.id === 2)
  const originalProject = session.login_project
  session.login_project = 'ACTIVE1'
  try {
    const res = await request('/api/auth/me', { token: pmToken() })
    assert.equal(res.status, 200, JSON.stringify(res.data))
    assert.equal(res.data.data.idleTimeoutMinutes, 5)

    const admin = await request('/api/auth/me', { token: adminToken() })
    assert.equal(admin.status, 200, JSON.stringify(admin.data))
    assert.equal(admin.data.data.idleTimeoutMinutes, 30)
  } finally {
    session.login_project = originalProject
    await setIdleTimeoutMinutes(30)
    await setIdleTimeoutMinutes(30, { projects: ['ACTIVE1'] })
  }
})

test('项目级自动下线设置接口按项目读取并阻止非管理员写全局', async () => {
  const written = await request('/api/config/settings/idle-timeout', {
    method: 'PUT', token: adminToken(), body: { value: 12, projects: ['ACTIVE1'] },
  })
  assert.equal(written.status, 200, JSON.stringify(written.data))
  assert.equal(written.data.data, 12)

  const projectValue = await request('/api/config/settings/idle-timeout?project=ACTIVE1', { token: pmToken() })
  assert.equal(projectValue.status, 200, JSON.stringify(projectValue.data))
  assert.equal(projectValue.data.data, 12)

  const denied = await request('/api/config/settings/idle-timeout', {
    method: 'PUT', token: pmToken(), body: { value: 99 },
  })
  assert.equal(denied.status, 403, JSON.stringify(denied.data))

  await setIdleTimeoutMinutes(30, { projects: ['ACTIVE1'] })
})

test('空闲会话清理按会话登录项目使用不同超时', async () => {
  await setIdleTimeoutMinutes(30)
  await setIdleTimeoutMinutes(7, { projects: ['ACTIVE1'] })
  const session = db.state.sessions.find((s) => s.id === 2)
  const originalProject = session.login_project
  session.login_project = 'ACTIVE1'
  try {
    await sweepIdleSessions()
    const updates = db.calls.filter((c) => c.sql.startsWith('UPDATE user_sessions SET ended_at')
      && c.sql.includes('make_interval'))
    assert.ok(updates.some((c) => c.params[0] === 7 && c.params.includes('ACTIVE1')))
    assert.ok(updates.some((c) => c.params[0] === 30))
  } finally {
    session.login_project = originalProject
    await setIdleTimeoutMinutes(30)
    await setIdleTimeoutMinutes(30, { projects: ['ACTIVE1'] })
  }
})

test('非管理员不能写入全局档案或越权项目配置', async () => {
  const globalProduct = await request('/api/archives/products', {
    method: 'POST', token: pmToken(), body: { code: 'PRODALL', projects: ['ALL'] },
  })
  assert.equal(globalProduct.status, 403, JSON.stringify(globalProduct.data))

  const emptyProduct = await request('/api/archives/products', {
    method: 'POST', token: pmToken(), body: { code: 'PRODGLOBAL', projects: [] },
  })
  assert.equal(emptyProduct.status, 403, JSON.stringify(emptyProduct.data))

  const personnel = await request('/api/archives/personnel', {
    method: 'POST', token: pmToken(), body: {
      name: '越权人员', role: 'R03', company_name: '其他公司',
      phone: '13700000009', email: 'cross2@example.com', projects: ['ALL'],
    },
  })
  assert.equal(personnel.status, 403, JSON.stringify(personnel.data))

  db.state.projects.push(projectFixture({
    code: 'ACTIVE2', name: '其他项目', company_name: '其他公司', status: '已生效', enabled: true,
  }))
  const update = await request('/api/archives/projects/ACTIVE2', {
    method: 'PUT', token: pmToken(), body: { name: '篡改项目名' },
  })
  assert.equal(update.status, 403, JSON.stringify(update.data))
  const remove = await request('/api/archives/projects/ACTIVE2', {
    method: 'DELETE', token: pmToken(),
  })
  assert.equal(remove.status, 403, JSON.stringify(remove.data))

  const dictGlobal = await request('/api/archives/dict-items', {
    method: 'POST', token: pmToken(), body: {
      dict_key: 'project', value: 'DICTALL', label: '全局字典', project_code: '',
    },
  })
  assert.equal(dictGlobal.status, 403, JSON.stringify(dictGlobal.data))
  const dictOther = await request('/api/archives/dict-items', {
    method: 'POST', token: pmToken(), body: {
      dict_key: 'project', value: 'DICT2', label: '越权字典', project_code: 'ACTIVE2',
    },
  })
  assert.equal(dictOther.status, 403, JSON.stringify(dictOther.data))
})

test('非管理员不能维护 ALL 权限模板', async () => {
  const actor = { role_code: 'R03', role: '开发工程师' }
  await assert.rejects(
    () => putRolePerms('R03', ['ISSUE_VIEW'], actor, null, 'ALL'),
    /全部项目/,
  )
  await assert.rejects(
    () => putRoleActionPerms({
      role_codes: ['R03'], project_codes: ['ALL'], button_codes: ['ISSUE_CREATE'], field_rules: [],
    }, actor, null),
    /全部项目/,
  )
})

test('Excel 导入配置读取不限页签权限，写入仍限管理员', async () => {
  const devToken = addUser({ role_code: 'R03', projects: [] })
  const read = await request('/api/config/settings/excel-import', { token: devToken })
  assert.equal(read.status, 200, JSON.stringify(read.data))

  const write = await request('/api/config/settings/excel-import', {
    method: 'PUT', token: pmToken(), body: { max_mb: 25, timeout_seconds: 20 },
  })
  assert.equal(write.status, 403, JSON.stringify(write.data))
})

test('系统设置全局值在项目范围内参与运行时解析', async () => {
  await setIssueExportLimit(7)
  assert.equal(await getIssueExportLimit('ACTIVE1', ['ACTIVE1']), 7)
  await setIssueExportLimit(2, { projects: ['ACTIVE1'] })
  assert.equal(await getIssueExportLimit('ACTIVE1', ['ACTIVE1']), 2)
})

// ---------- 问题变更工作台提醒 ----------

test('登记问题时填写负责人和开发人员会立即提醒', async () => {
  for (const [code, name] of [
    ['P911', '登记负责人'], ['P912', '登记开发'], ['P913', '登记兼任'],
  ]) {
    db.state.personnel.push(personnelFixture({ code, name, enabled: true }))
  }

  const created = await createIssue({
    project: 'ACTIVE1', desc: '登录页面报错', reporter: '提交人',
    owner_code: 'P911', developer_code: 'P912',
  }, { username: 'pm' })
  assert.equal(created.seq, 1)
  assert.equal(created.owner_code, 'P911')
  assert.equal(created.developer_code, 'P912')
  assert.equal(created.owner, '登记负责人')
  assert.equal(created.developer, '登记开发')
  assert.equal(db.state.notices.length, 2)
  assert.ok(db.state.notices.some((n) => n.recipient_codes.includes('P911')
    && n.title.includes('已分配负责人给你')))
  assert.ok(db.state.notices.some((n) => n.recipient_codes.includes('P912')
    && n.title.includes('已分配开发人员给你')))
  assert.ok(db.state.notices.every((n) => String(n.issue_seq) === '1' && n.created_by === 'pm'))

  await createIssue({
    project: 'ACTIVE1', desc: '同一人兼任', reporter: '提交人',
    owner_code: 'P913', developer_code: 'P913',
  }, { username: 'pm' })
  const merged = db.state.notices.filter((n) => n.recipient_codes.includes('P913'))
  assert.equal(merged.length, 1)
  assert.equal(merged[0].recipient_codes.length, 1)
  assert.ok(merged[0].title.includes('负责人、开发人员'))
  assert.equal(String(merged[0].issue_seq), '2')
})

test('负责人和开发人员变更会提醒新旧对应人员', async () => {
  db.state.issues.push(issueFixture())
  for (const [code, name] of [
    ['P901', '原负责人'], ['P902', '新负责人'], ['P903', '原开发'], ['P904', '新开发'],
  ]) {
    db.state.personnel.push(personnelFixture({ code, name, enabled: true }))
  }

  const result = await updateIssue(1, {
    owner: '新负责人', developer: '新开发', version: 1,
  }, { username: 'pm' })
  assert.equal(result.issue.owner, '新负责人')

  const noticeFor = (name) => db.state.notices.find((n) => n.recipients.includes(name))
  assert.ok(noticeFor('新负责人')?.title.includes('已分配负责人给你'))
  assert.ok(noticeFor('新开发')?.title.includes('已分配开发人员给你'))
  assert.ok(noticeFor('原负责人')?.title.includes('负责人已调整'))
  assert.ok(noticeFor('原开发')?.title.includes('开发人员已调整'))
  assert.ok(!db.state.notices.some((n) => n.recipients.includes('提交人')))
  assert.ok(db.state.notices.every((n) => String(n.issue_seq) === '1'))
  assert.ok(db.state.issue_logs.some((l) => l.field_key === 'owner'))
})

test('状态变更为已解决时提醒提交人且不重复提醒', async () => {
  db.state.issues.push(issueFixture())
  const first = await updateIssue(1, { status: '已解决', version: 1 }, { username: 'pm' })
  const notices = db.state.notices.filter((n) => n.recipients.includes('提交人'))
  assert.equal(notices.length, 1)
  assert.equal(notices[0].title, '问题 #1 已解决')
  assert.ok(notices[0].content.includes('登录页面报错'))
  assert.equal(notices[0].type, '提醒')

  await updateIssue(1, { status: '已解决', version: first.issue.version }, { username: 'pm' })
  assert.equal(db.state.notices.length, 1)
})

test('行内分配负责人或开发人员沿用统一提醒', async () => {
  db.state.issues.push(issueFixture())
  db.state.personnel.push(personnelFixture({ code: 'P905', name: '新负责人', enabled: true }))

  const result = await assign(1, 'owner', '新负责人', { username: 'pm' })
  assert.equal(result.issue.owner, '新负责人')
  const notice = db.state.notices.find((n) => n.recipients.includes('新负责人'))
  assert.ok(notice)
  assert.equal(notice.title, '问题 #1 已分配负责人给你')
  assert.equal(notice.type, '提醒')
})

test('工作台只向指定接收人展示提醒，仅管理员可见全部', async () => {
  db.state.issues.push(issueFixture())
  db.state.personnel.push(personnelFixture({ code: 'P906', name: '提交人', enabled: true, group: '测试组' }))
  await updateIssue(1, { status: '已解决', version: 1 }, { username: 'pm' })

  const visible = await listNotices({
    person: '提交人', username: 'other', role_code: 'R04', role: '开发人员', perms: ['DASH_VIEW'],
  }, null)
  assert.equal(visible.length, 1)
  assert.equal(visible[0].issue_seq, '1')

  const hidden = await listNotices({
    person: '无关人员', username: 'other2', role_code: 'R04', role: '开发人员', perms: ['DASH_VIEW'],
  }, null)
  assert.equal(hidden.length, 0)

  // 非管理员即使有 DASH_NOTICE 也只能看到发给自己的提醒。
  const manager = await listNotices({
    person: '无关人员', username: 'other3', role_code: 'R02', role: '项目经理', perms: ['DASH_VIEW', 'DASH_NOTICE'],
  }, null)
  assert.equal(manager.length, 0)

  const admin = await listNotices({
    person: '系统管理员', username: 'admin', role_code: 'R01', role: '管理员', perms: ['DASH_VIEW', 'DASH_NOTICE'],
  }, null)
  assert.equal(admin.length, 1)
})

// ---------- 预计开始/预计完成日期型 ----------

test('预计开始和预计完成在字段元数据中标记为日期型', () => {
  const field = (key) => ISSUE_FORM_FIELDS.find((f) => f.key === key)
  assert.equal(field('plan_start').type, 'date')
  assert.equal(field('plan_end').type, 'date')
})

test('预计开始和预计完成写入时归一为 YYYY-MM-DD', async () => {
  db.state.issues.push(issueFixture())
  const { issue } = await updateIssue(1, {
    plan_start: '2026-12-01T10:30:00Z', plan_end: '2026-12-31', version: 1,
  }, { username: 'pm' })
  assert.equal(issue.plan_start, '2026-12-01')
  assert.equal(issue.plan_end, '2026-12-31')
  assert.equal(db.state.issues[0].plan_start, '2026-12-01')
  assert.ok(db.state.issue_logs.some((l) => l.field_key === 'plan_start' && l.after_value === '2026-12-01'))
})

test('预计开始和预计完成拒绝非法日历日期', async () => {
  db.state.issues.push(issueFixture())
  await assert.rejects(
    () => updateIssue(1, { plan_start: '2026-02-30', version: 1 }, { username: 'pm' }),
    /预计开始/,
  )
})

test('问题详情把 pg DATE 序列化为纯日期字符串', async () => {
  db.state.issues.push(issueFixture({
    plan_start: new Date(2026, 11, 1), plan_end: new Date(2026, 11, 31),
  }))
  const issue = await getIssueBySeq(1)
  assert.equal(issue.plan_start, '2026-12-01')
  assert.equal(issue.plan_end, '2026-12-31')
})

test('问题列表支持单据编码模糊筛选', async () => {
  db.state.issues.push(issueFixture())
  await listIssues({ code: 'ISS-1' }, null)
  const queryCall = db.calls.find((c) => c.sql.startsWith('SELECT i.*, (SELECT count(*)::int FROM issue_logs'))
  assert.ok(queryCall)
  assert.ok(queryCall.sql.includes('code ILIKE'))
  assert.ok(queryCall.params.includes('%ISS-1%'))
})

test('问题列表支持人员编码列下拉筛选', async () => {
  for (const key of ['reporter_code', 'owner_code', 'developer_code']) {
    assert.ok(FILTERABLE.includes(key), `${key} 应列在筛选参数白名单中`)
  }
  db.state.issues.push(issueFixture({ reporter_code: 'C001', owner_code: 'P002', developer_code: 'P004' }))
  await listIssues({ reporter_code: 'C001', owner_code: 'P002', developer_code: 'P004' }, null)
  const queryCall = db.calls.find((c) => c.sql.startsWith('SELECT i.*, (SELECT count(*)::int FROM issue_logs'))
  assert.ok(queryCall)
  for (const col of ['reporter_code', 'owner_code', 'developer_code']) {
    assert.ok(queryCall.sql.includes(`(${col}=ANY(`), `${col} 应生成多选筛选条件；SQL=${queryCall.sql}`)
  }
  assert.ok(queryCall.params.some((p) => Array.isArray(p) && p.includes('C001')))
  assert.ok(queryCall.params.some((p) => Array.isArray(p) && p.includes('P002')))
  assert.ok(queryCall.params.some((p) => Array.isArray(p) && p.includes('P004')))
})

test('首页聚合待办的问题行返回单据编码用于展示', async () => {
  db.state.issues.push(issueFixture({ code: 'ISS-2026-0001' }))
  const rows = await listAggregatedTodos(['ACTIVE1'])
  assert.equal(rows.length, 1)
  assert.equal(rows[0].ref_code, 'ISS-2026-0001')
  assert.equal(rows[0].ref_no, '1')
  const queryCall = db.calls.find((c) => c.sql.startsWith('WITH agg AS ('))
  assert.ok(queryCall.sql.includes('NULLIF(i.code::text'))
  assert.ok(queryCall.sql.includes('AS ref_code'))
  assert.equal((queryCall.sql.match(/NULL::text AS ref_code/g) || []).length, 2)
})

test('首页聚合待办支持按编号模糊筛选', async () => {
  await listAggregatedTodos(['ACTIVE1'], { code: 'ISS-2026' })
  const queryCall = db.calls.find((c) => c.sql.startsWith('WITH agg AS ('))
  assert.ok(queryCall)
  assert.ok(queryCall.sql.includes('ref_code ILIKE $8'))
  assert.ok(queryCall.sql.includes('ref_no ILIKE $8'))
  assert.ok(queryCall.sql.includes('ref ILIKE $8'))
  assert.ok(queryCall.params.includes('%ISS-2026%'))
})

test('聚合待办待办类型支持多选过滤并校验值域', async () => {
  await listAggregatedTodos(['ACTIVE1'], { type: '问题,计划' })
  const byCsv = db.calls.find((c) => c.sql.startsWith('WITH agg AS ('))
  assert.ok(byCsv)
  assert.ok(byCsv.sql.includes('cardinality($3::text[])=0 OR type=ANY($3::text[])'))
  assert.deepEqual(byCsv.params[2], ['问题', '计划'])

  await listAggregatedTodos(['ACTIVE1'], { type: ['手工', '计划'] })
  const byArray = db.calls.find((c, i) => i > db.calls.indexOf(byCsv) && c.sql.startsWith('WITH agg AS ('))
  assert.ok(byArray)
  assert.deepEqual(byArray.params[2], ['手工', '计划'])

  const badReq = { query: { type: '问题,未知类型' } }
  await Promise.all(aggregateTodoQuery.map((chain) => chain.run(badReq)))
  assert.equal(validationResult(badReq).isEmpty(), false)
})

test('工作台提醒写入时直接绑定数组，不再二次包装', async () => {
  db.state.issues.push(issueFixture())
  db.state.personnel.push(personnelFixture({ code: 'P907', name: '新负责人', enabled: true }))
  await updateIssue(1, { owner: '新负责人', version: 1 }, { username: 'pm' })
  const insert = db.calls.find((c) => c.sql.startsWith('INSERT INTO notices'))
  assert.ok(insert)
  assert.ok(insert.sql.includes('$6::text[]'))
  assert.ok(!insert.sql.includes('ARRAY[$6]::text[]'))
  assert.deepEqual(db.state.notices[0].projects, ['ACTIVE1'])
  assert.deepEqual(db.state.notices[0].recipients, ['新负责人'])
})

// ---------- 项目计划负责人提醒 ----------

const planOwnerFixture = (overrides = {}) => ({
  id: 'p1', project: 'DMS-2026', seq_no: '1.1', title: '登录模块开发',
  owner: '陈超', owner_code: 'P004', assistant1: '配合人', assistant1_codes: ['P009'],
  ...overrides,
})

test('项目计划新增负责人时只通知新负责人', async () => {
  await notifyPlanOwnerChange({ oldPlan: null, plan: planOwnerFixture(), actor: 'chen.yongk' })
  assert.equal(db.state.notices.length, 1)
  const notice = db.state.notices[0]
  assert.equal(notice.title, '项目计划「登录模块开发」已分配负责人给你')
  assert.deepEqual(notice.recipients, ['陈超'])
  assert.deepEqual(notice.recipient_codes, ['P004'])
  assert.deepEqual(notice.projects, ['DMS-2026'])
  assert.equal(notice.issue_seq, null)
  assert.equal(notice.plan_id, 'p1')
})

test('项目计划变更负责人时只通知新负责人', async () => {
  const oldPlan = planOwnerFixture({ owner: '原负责人', owner_code: 'P900' })
  await notifyPlanOwnerChange({ oldPlan, plan: planOwnerFixture(), actor: 'chen.yongk' })
  assert.equal(db.state.notices.length, 1)
  const notice = db.state.notices[0]
  assert.equal(notice.title, '项目计划「登录模块开发」负责人已变更')
  assert.ok(notice.content.includes('原负责人'))
  assert.deepEqual(notice.recipient_codes, ['P004'])
  assert.ok(!notice.recipient_codes.includes('P900'))
  assert.ok(!notice.recipient_codes.includes('P009'))
  assert.equal(notice.plan_id, 'p1')
})

test('项目计划负责人未变更或为空时不发送提醒', async () => {
  const plan = planOwnerFixture()
  await notifyPlanOwnerChange({ oldPlan: plan, plan, actor: 'chen.yongk' })
  await notifyPlanOwnerChange({ oldPlan: null, plan: planOwnerFixture({ owner: '', owner_code: '' }), actor: 'chen.yongk' })
  assert.equal(db.state.notices.length, 0)
})

// ---------- 项目计划版本 ----------

test('项目计划版本号跳过草稿并按项目内最大值递增', () => {
  const versions = [
    { id: 1, version_no: 'V1' },
    { id: 2, version_no: 'V3' },
    { id: 3, version_no: '' },
  ]
  assert.equal(nextPlanVersionNo(versions), 'V4')
  assert.equal(nextPlanVersionNo(versions, 2), 'V2')
})

test('版本对比优先按 WBS 对齐，缺失 WBS 时回退任务名称', () => {
  assert.equal(planCompareKey({ seq_no: '1.2', title: '登录模块' }), '1.2')
  assert.equal(planCompareKey({ title: '支付模块' }), '支付模块')
})

test('版本条数按末级计划条目统计，与项目计划 KPI 一致', () => {
  const rows = [
    { id: 'p1', has_children: true },
    { id: 'p2', parent_id: 'p1', has_children: false },
    { id: 'p3', parent_id: 'p1', has_children: false },
    { id: 'p4', has_children: false },
  ]
  assert.equal(planLeafCount(rows), 3)
  assert.equal(planLeafCount(rows.map(({ has_children, ...row }) => row)), 3)
  assert.equal(planLeafCount([]), 0)
})

test('版本快照缺少状态时按实际日期推导', () => {
  assert.equal(snapshotStatus({ status: '暂停' }), '暂停')
  assert.equal(snapshotStatus({ actual_start_date: '2026-12-01' }), '进行中')
  assert.equal(snapshotStatus({ actual_end_date: '2026-12-02' }), '已解决')
  assert.equal(snapshotStatus({}), '未开始')
})

test('变更版本时父子与前置任务引用映射到重新分配的项目计划编号', () => {
  const idMap = new Map([['p1', 'p11'], ['p2', 'p12'], ['p3', 'p13']])
  const linked = mapPlanLinks({ parent_id: 'p2', predecessor: 'p1,p3' }, idMap)
  assert.equal(linked.parentId, 'p12')
  assert.equal(linked.predecessor, 'p11,p13')
  const orphan = mapPlanLinks({ parent_id: 'p9', predecessor: ['p9'] }, idMap)
  assert.equal(orphan.parentId, null)
  assert.equal(orphan.predecessor, null)
})

test('删除版本只允许移除历史版本，当前版本与草稿保留', () => {
  const history = [
    { id: 1, version_no: 'V1', status: 'active', is_current: false },
    { id: 2, version_no: 'V2', status: 'active', is_current: false },
  ]
  assert.equal(planVersionDeleteError(history), null)
  assert.match(planVersionDeleteError([...history, { id: 3, version_no: 'V3', status: 'active', is_current: true }]), /V3.*当前版本/)
  assert.match(planVersionDeleteError([{ id: 4, version_no: '', status: 'draft', is_current: true }]), /草稿.*当前版本/)
  assert.equal(planVersionDeleteError([]), '版本不存在或已删除')
})

test('项目计划清空后清理孤立版本，仍有计划时保留版本', () => {
  assert.equal(shouldClearPlanVersions(0), true)
  assert.equal(shouldClearPlanVersions(1), false)
  assert.equal(shouldClearPlanVersions(5), false)
  assert.equal(shouldClearPlanVersions(undefined), false)
})

test('关闭和已解决状态锁定计划开始与完成时间', () => {
  assert.equal(isLockedPlanDateStatus('关闭'), true)
  assert.equal(isLockedPlanDateStatus('已解决'), true)
  assert.equal(isLockedPlanDateStatus('已经解决'), false)
  assert.equal(isLockedPlanDateStatus('进行中'), false)
  assert.equal(isLockedPlanDateStatus(''), false)
})

test('列表显式修改状态时保存所选值，日期变化仍派生状态', () => {
  assert.equal(resolveUpdatedPlanStatus('未开始', '进行中', null, null), '进行中')
  assert.equal(resolveUpdatedPlanStatus('未开始', '已解决', null, null), '已解决')
  assert.equal(resolveUpdatedPlanStatus('未开始', '暂停', null, null), '暂停')
  assert.equal(resolveUpdatedPlanStatus('未开始', '未开始', '2026-12-01', null), '进行中')
  assert.equal(resolveUpdatedPlanStatus('未开始', undefined, null, '2026-12-02'), '已解决')
})

test('按钮权限镜像范围只包含按钮权限页签维护的权限码', () => {
  for (const code of ['PLAN_SAVE', 'PLAN_EXPORT', 'ISSUE_CREATE', 'ARCHIVE_EDIT', 'DASH_NOTICE']) {
    assert.equal(MANAGED_BUTTON_CODES.has(code), true, `${code} 应由按钮权限页签维护`)
  }
  for (const code of ['PLAN_VIEW', 'ISSUE_VIEW', 'SECURITY_TAB_ALERTS']) {
    assert.equal(MANAGED_BUTTON_CODES.has(code), false, `${code} 是菜单权限`)
  }
  for (const code of ['ISSUE_ASSIGN', 'USER_MANAGE', 'PERMISSION_MANAGE', 'DASH_ALERT']) {
    assert.equal(MANAGED_BUTTON_CODES.has(code), false, `${code} 是未在按钮页签展示的功能权限`)
  }
})

test('项目可见性校验拒绝跨项目对象，允许全员可见对象', () => {
  const scoped = { scope: ['ACTIVE1'] }
  assert.doesNotThrow(() => assertProjectsVisible(scoped, []))
  assert.doesNotThrow(() => assertProjectsVisible(scoped, ['ACTIVE1']))
  assert.throws(() => assertProjectsVisible(scoped, ['OTHER']), (e) => e.httpStatus === 403)
  assert.throws(() => assertProjectsVisible({ scope: [] }, ['ACTIVE1']), (e) => e.httpStatus === 403)
  assert.doesNotThrow(() => assertProjectsVisible({ scope: null }, ['OTHER']))
})

test('字段只读由后端写接口拦截，未提交只读字段时放行', () => {
  const result = { status: null, body: null, next: 0 }
  const res = {
    locals: {},
    status(s) { result.status = s; return this },
    json(b) { result.body = b; return this },
  }
  const profile = { field_permissions: [{ module: 'issue', field_key: 'desc', mode: 'readonly' }] }
  const mw = denyReadonlyFields('issue')
  mw({ body: { desc: '越权修改' }, profile }, res, () => { result.next += 1 })
  assert.equal(result.next, 0)
  assert.equal(result.status, 403)
  assert.equal(result.body.code, 40301)

  mw({ body: { priority: 'H' }, profile }, res, () => { result.next += 1 })
  assert.equal(result.next, 1)

  mw({ body: { rows: [{ priority: 'H' }] }, profile }, res, () => { result.next += 1 })
  assert.equal(result.next, 2)
})

test('监控目标在可见项目为空时不放行任意项目', () => {
  assert.deepEqual(monitorTargets([], 'ACTIVE1'), ['__NONE__'])
  assert.deepEqual(monitorTargets(['ACTIVE1'], 'OTHER'), ['__NONE__'])
  assert.deepEqual(monitorTargets(null, 'ACTIVE1'), ['ACTIVE1'])
})

test('人员下推默认初始口令不使用公开固定值', () => {
  assert.notEqual(DEFAULT_USER_PASSWORD, 'Issue@2026')
  assert.ok(DEFAULT_USER_PASSWORD.length >= 6)
})

test('首次登录强制改密：改密前业务接口被拦截，成功后恢复', async () => {
  const user = db.state.users.find((u) => u.id === 1)
  const originalHash = user.password_hash
  const originalFlag = user.must_change_password
  user.password_hash = bcrypt.hashSync('OldPass@123', 10)
  user.must_change_password = true
  try {
    const blocked = await request('/api/archives/users', { token: adminToken() })
    assert.equal(blocked.status, 403, JSON.stringify(blocked.data))
    assert.equal(blocked.data.code, 40301)

    const me = await request('/api/auth/me', { token: adminToken() })
    assert.equal(me.status, 200)
    assert.equal(me.data.data.must_change_password, true)

    const wrong = await request('/api/auth/change-password', {
      method: 'POST', token: adminToken(),
      body: { old_password: 'Wrong@123', new_password: 'NewPass@123' },
    })
    assert.equal(wrong.status, 400)

    const changed = await request('/api/auth/change-password', {
      method: 'POST', token: adminToken(),
      body: { old_password: 'OldPass@123', new_password: 'NewPass@123' },
    })
    assert.equal(changed.status, 200, JSON.stringify(changed.data))
    assert.equal(user.must_change_password, false)

    const after = await request('/api/archives/users', { token: adminToken() })
    assert.equal(after.status, 200, JSON.stringify(after.data))
  } finally {
    user.password_hash = originalHash
    user.must_change_password = originalFlag
  }
})

test('首次登录强制改密期间可取消并退出登录', async () => {
  const user = db.state.users.find((u) => u.id === 1)
  const originalFlag = user.must_change_password
  user.must_change_password = true
  try {
    const blocked = await request('/api/archives/users', { token: adminToken() })
    assert.equal(blocked.status, 403, JSON.stringify(blocked.data))
    const canceled = await request('/api/auth/logout', { method: 'POST', token: adminToken() })
    assert.equal(canceled.status, 200, JSON.stringify(canceled.data))
    assert.equal(user.must_change_password, true)
  } finally {
    user.must_change_password = originalFlag
  }
})

test('按钮权限只下发后端认可的可分配非菜单权限', async () => {
  const { buttonPermsOfUser } = await import('../src/services/auth.js')
  db.state.buttonDefs = ['ARCHIVE_CREATE', 'ARCHIVE_EDIT', 'ARCHIVE_DELETE', 'DASH_TODO']
  db.state.buttonGrants = ['ARCHIVE_CREATE', 'DASH_TODO']
  const configured = await buttonPermsOfUser({ role_code: 'R02', role_name: '项目经理' }, 'ALL')
  assert.deepEqual(configured, ['ARCHIVE_CREATE'])

  db.state.buttonGrants = []
  const fallback = await buttonPermsOfUser({ role_code: 'R02', role_name: '项目经理' }, 'ALL')
  assert.deepEqual(fallback, ['ARCHIVE_CREATE', 'ARCHIVE_DELETE', 'ARCHIVE_EDIT'])
})

test('同时拥有按钮权限和角色权限页签即可保存权限配置', async () => {
  const { canWritePermissionData } = await import('../src/middleware/rbac.js')
  let nextCalled = false
  canWritePermissionData({
    profile: { perms: ['SECURITY_TAB_BUTTON_DATA', 'SECURITY_TAB_MATRIX'] },
  }, {}, () => { nextCalled = true })
  assert.equal(nextCalled, true)

  const statusCodes = []
  const res = {
    locals: {},
    status(code) { statusCodes.push(code); return this },
    json() { return this },
  }
  nextCalled = false
  canWritePermissionData({ profile: { perms: ['SECURITY_TAB_BUTTON_DATA'] } }, res, () => {
    nextCalled = true
  })
  assert.deepEqual(statusCodes, [403])
  assert.equal(nextCalled, false)
})

test('同时拥有用户管理和角色页签即可维护用户与角色', async () => {
  const { canWriteUsers, canWriteRoles } = await import('../src/middleware/rbac.js')
  const profile = { perms: ['SECURITY_TAB_USERS', 'SECURITY_TAB_ROLES'] }
  let nextCalled = 0
  canWriteUsers({ profile }, {}, () => { nextCalled += 1 })
  canWriteRoles({ profile }, {}, () => { nextCalled += 1 })
  assert.equal(nextCalled, 2)

  const statusCodes = []
  const res = {
    locals: {},
    status(code) { statusCodes.push(code); return this },
    json() { return this },
  }
  canWriteUsers({ profile: { perms: ['SECURITY_TAB_USERS'] } }, res, () => { nextCalled += 1 })
  assert.deepEqual(statusCodes, [403])
  assert.equal(nextCalled, 2)
})

test('公司许可部分更新保留未提交字段', async () => {
  const { saveCompany } = await import('../src/services/license.js')
  await setLicenseCompanies([{
    id: 1, company_name: '演示公司', license_count: 7, project_count: 3, enabled: false,
    effective_date: '2020-01-01', expiry_date: '2030-01-01', note: '原备注',
  }])
  const saved = await saveCompany({ id: 1, company_name: '演示公司' })
  assert.equal(saved.license_count, 7)
  assert.equal(saved.project_count, 3)
  assert.equal(saved.enabled, false)
  assert.equal(saved.note, '原备注')
})

test('监控查询拒绝超长公司筛选参数', async () => {
  db.state.monitorPermsEnabled = true
  const res = await request(`/api/monitor/status?company=${'x'.repeat(2001)}`, { token: adminToken() })
  assert.equal(res.status, 400, JSON.stringify(res.data))
})

test('编码规则中间配置默认 issue，并支持自定义数字字母', async () => {
  const {
    DEFAULT_CODE_RULE_CONFIGS, DEFAULT_CODE_RULES,
    codeRuleConfigToPattern, codeRulePatternToConfig,
  } = await import('../src/constants/codeRules.js')
  for (const type of ['project', 'personnel', 'issue']) {
    assert.equal(DEFAULT_CODE_RULE_CONFIGS[type].middle, 'issue')
  }
  assert.equal(DEFAULT_CODE_RULES.project, 'PRJ-issue-{SEQ:4}')
  assert.equal(codeRuleConfigToPattern({ prefix: 'PRJ', middle: 'Ab12', seqLength: 4 }), 'PRJ-Ab12-{SEQ:4}')
  assert.deepEqual(codeRulePatternToConfig('PRJ-Ab12-{SEQ:4}'), { prefix: 'PRJ', middle: 'Ab12', seqLength: 4 })
  assert.deepEqual(codeRulePatternToConfig('PRJ-{YYMMDD}-{SEQ:4}'), { prefix: 'PRJ', middle: 'issue', seqLength: 4 })
  assert.equal(codeRulePatternToConfig('ISS-{YYMMDD}-{PROJECT}-{SEQ:4}').middle, 'issue')
})

test('编码规则中间配置只接受 1~6 位数字或字母', async () => {
  const { assertCodeRuleConfig } = await import('../src/services/settings.js')
  assert.equal(assertCodeRuleConfig({ prefix: 'PRJ', middle: 'a1B2c3', seqLength: 4 }).middle, 'a1B2c3')
  for (const bad of ['', 'abcdefg', 'ab-c', '项目', undefined]) {
    assert.throws(
      () => assertCodeRuleConfig({ prefix: 'PRJ', middle: bad, seqLength: 4 }, '项目编码规则'),
      /1~6 位数字或字母/,
    )
  }
})

test('编码规则接口校验中间配置并按新结构回显', async () => {
  const body = (middle) => ({
    project: { prefix: 'PRJ', middle, seqLength: 4 },
    personnel: { prefix: 'P', middle, seqLength: 4 },
    issue: { prefix: 'ISS', middle, seqLength: 4 },
  })
  const bad = await request('/api/config/settings/code-rules', {
    method: 'PUT', body: body('abcdefg'), token: adminToken(),
  })
  assert.equal(bad.status, 400, JSON.stringify(bad.data))

  const saved = await request('/api/config/settings/code-rules', {
    method: 'PUT', body: body('issue'), token: adminToken(),
  })
  assert.equal(saved.status, 200, JSON.stringify(saved.data))
  assert.equal(saved.data.data.project.middle, 'issue')

  const read = await request('/api/config/settings/code-rules', { token: adminToken() })
  assert.equal(read.status, 200, JSON.stringify(read.data))
  assert.equal(read.data.data.issue.middle, 'issue')
})

test('生成编码超过数据库字段上限时抛异常并写服务端日志', async () => {
  const { assertGeneratedCodeFits } = await import('../src/services/codeGenerator.js')
  const originalError = console.error
  const logs = []
  console.error = (...args) => logs.push(args.join(' '))
  try {
    assert.equal(assertGeneratedCodeFits('PRJ-issue-0001', 'project'), 'PRJ-issue-0001')
    assert.throws(() => assertGeneratedCodeFits('X'.repeat(17), 'project'), /超过 projects.code 字段上限 16/)
    assert.throws(() => assertGeneratedCodeFits('X'.repeat(65), 'issue'), /超过 issues.code 字段上限 64/)
    assert.equal(logs.length, 2)
    for (const line of logs) assert.match(line, /^\[code-rule\] /)
  } finally {
    console.error = originalError
  }
})

test('批量新增计划的 INSERT 占位符与参数数量一致', async () => {
  const originalError = console.error
  console.error = () => {}
  let insertChecked = false
  const client = {
    query(sql, params = []) {
      const text = String(sql).replace(/\s+/g, ' ')
      if (text.includes('INSERT INTO project_plans')) {
        const values = text.match(/VALUES \(([^)]+)\)/)?.[1] || ''
        const placeholders = values.split(',').filter(Boolean).length
        assert.equal(placeholders, params.length, 'INSERT 占位符数量必须与实际参数数量一致')
        insertChecked = true
      }
      return rowsOf([])
    },
    release() {},
  }
  pool.connect = async () => client
  pool.query = async () => rowsOf([])
  try {
    await batchSavePlans([{
      id: 'tmp-1', project: 'ACTIVE1', parent_id: null, seq_no: '', title: '批量新增计划',
      owner: '', owner_code: '', assistant1: '', assistant1_codes: [], assistant2: '', assistant2_codes: [],
      start_date: null, end_date: null, actual_start_date: null, actual_end_date: null,
      completion_rate: 0, adjusted_hours: 0, hours: 8, man_days: 1, day_rate: 0,
      amount: 0, actual_amount: 0, sort: 0, note: '', category: '', predecessor: '',
      track: [], custom_fields: {}, meeting_board: false,
    }], { username: 'tester' }, null)
    assert.equal(insertChecked, true)
  } finally {
    console.error = originalError
  }
})

test('项目计划导入兼容项目编码 Set，错误行返回失败清单而不是 500', async () => {
  const { default: ExcelJS } = await import('exceljs')
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('项目计划')
  sheet.addRow(['项目', '序号', '计划名称'])
  sheet.addRow(['NO_SUCH_PROJECT', '1', '导入回归测试'])
  const buffer = Buffer.from(await workbook.xlsx.writeBuffer())

  const form = new FormData()
  form.append('file', new Blob([buffer]), 'plans.xlsx')
  form.append('mapping', JSON.stringify({ project: '项目', seqNo: '序号', title: '计划名称' }))
  const res = await fetch(`${baseUrl}/api/project-plans/import`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken()}` },
    body: form,
  })
  const text = await res.text()
  assert.equal(res.status, 200, text)
  const body = JSON.parse(text)
  assert.equal(body.data.imported, 0)
  assert.equal(body.data.failed, 1)
  assert.match(body.data.failUrl, /^\/api\/upload\/import-failure\//)
})

test('项目计划列表按 WBS 自然序而非 id 字符串序排列', () => {
  const rows = [
    { id: 'p172', project: 'P1', sort: 0, seq_no: '1.9' },
    { id: 'p34', project: 'P1', sort: 0, seq_no: '1.5' },
    { id: 'p35', project: 'P1', sort: 0, seq_no: '1.5.1' },
    { id: 'p9', project: 'P1', sort: 1, seq_no: '2' },
  ]
  rows.sort(comparePlanOrder)
  assert.deepEqual(rows.map((r) => r.seq_no), ['1.5', '1.5.1', '1.9', '2'])
})

test('未映射排序列时按 Excel 行号写入 sort，保证导入顺序可复现', async () => {
  const { default: ExcelJS } = await import('exceljs')
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('项目计划')
  sheet.addRow(['项目', '序号', '计划名称'])
  sheet.addRow(['ACTIVE1', '1', 'MSD 项目计划'])
  sheet.addRow(['ACTIVE1', '1.5', '系统开发'])
  sheet.addRow(['ACTIVE1', '1.5.1', '价格管理'])
  sheet.addRow(['ACTIVE1', '1.9', '项目验收'])
  const buffer = Buffer.from(await workbook.xlsx.writeBuffer())

  const inserts = []
  const client = {
    query(sql, params = []) {
      const text = String(sql).replace(/\s+/g, ' ')
      if (text.includes('INSERT INTO project_plans')) inserts.push(params)
      return rowsOf([])
    },
    release() {},
  }
  pool.connect = async () => client

  const form = new FormData()
  form.append('file', new Blob([buffer]), 'plans.xlsx')
  form.append('mapping', JSON.stringify({ project: '项目', seqNo: '序号', title: '计划名称' }))
  const res = await fetch(`${baseUrl}/api/project-plans/import`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken()}` },
    body: form,
  })
  assert.equal(res.status, 200, await res.text())
  assert.deepEqual(inserts.map((params) => params[22]), [2, 3, 4, 5])
})

test('多机扩展开关默认保持单机行为，关闭运行时写 .env 时拒绝修改连接配置', async () => {
  const { config } = await import('../src/config/index.js')
  const { getPortConfig, updatePortConfig } = await import('../src/services/envConfig.js')

  assert.equal(config.runMigrationsOnStart, true)
  assert.equal(config.backupSchedulerEnabled, true)
  assert.equal(config.allowRuntimeEnvWrite, true)
  assert.equal((await getPortConfig()).allowRuntimeEnvWrite, true)

  const original = config.allowRuntimeEnvWrite
  config.allowRuntimeEnvWrite = false
  try {
    assert.equal((await getPortConfig()).allowRuntimeEnvWrite, false)
    await assert.rejects(
      () => updatePortConfig({ appPort: 3999 }),
      (err) => err.httpStatus === 403 && err.code === 40301 && /ALLOW_RUNTIME_ENV_WRITE/.test(err.message),
    )
    const res = await fetch(`${baseUrl}/api/monitor/ports`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ appPort: 3999 }),
    })
    assert.equal(res.status, 403)
  } finally {
    config.allowRuntimeEnvWrite = original
  }
})
