<script setup>
// 用户与权限 → 许可管理：注册说明、收费版本、公司许可数
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { saveBlob } from '@/api/http'
import { listProjects } from '@/api/archives'
import {
  getLicenseOverview, saveRegistrationTexts, saveLicenseEdition, deleteLicenseEdition,
  syncLicenseCompanies, saveLicenseCompany, deleteLicenseCompany, exportLicense, saveLicenseAutoEnable,
} from '@/api/license'

const loading = ref(false)
const textSaving = ref(false)
// 公司许可管理区块默认隐藏，仅按 Ctrl+H 显示（避免敏感许可信息直接暴露）；同时阻止浏览器历史快捷键。
const companyCardVisible = ref(false)
function onGlobalKeydown(e) {
  if ((e.ctrlKey || e.metaKey) && String(e.key || '').toLowerCase() === 'h') {
    e.preventDefault()
    companyCardVisible.value = !companyCardVisible.value
  }
}
const overview = reactive({
  texts: { project_registration: '', user_registration: '' },
  editions: [],
  companies: [],
  autoEnable: true,
})
const projects = ref([])

const editionDialog = ref(false)
const editionSaving = ref(false)
const editionForm = reactive({
  code: '', name: '', description: '', default_license_count: 0,
  max_projects: 0, max_online_users: 0, price: 0, enabled: true, sort: 0,
})
const editingEdition = ref(false)

const companyDialog = ref(false)
const companySaving = ref(false)
const companyForm = reactive({
  id: null, company_name: '', edition_code: null, license_count: 0, project_count: 0,
  effective_date: '', expiry_date: '', enabled: true, note: '',
})
const editingCompany = ref(false)

const editionOptions = computed(() => {
  const list = (overview.editions || []).filter((e) => e.enabled)
  if (companyForm.edition_code && !list.some((e) => e.code === companyForm.edition_code)) {
    const current = overview.editions.find((e) => e.code === companyForm.edition_code)
    if (current) list.push(current)
  }
  return list
})
const companyOptions = computed(() => {
  const fromProjects = (projects.value || [])
    .map((p) => p.company_name)
    .filter((name) => typeof name === 'string' && name.trim())
  const names = [...new Set([...fromProjects, companyForm.company_name].filter(Boolean))]
  return names.map((name) => ({ value: name, label: name }))
})
const editionByCode = (code) => (overview.editions || []).find((e) => e.code === code)
const formatCount = (value) => Number(value || 0).toLocaleString('zh-CN')
const formatAmount = (value) => Number(value || 0).toFixed(2)
const padDate = (value) => String(value).padStart(2, '0')
const todayString = () => {
  const now = new Date()
  return `${now.getFullYear()}-${padDate(now.getMonth() + 1)}-${padDate(now.getDate())}`
}
const addOneYear = (value) => {
  if (!value) return ''
  const [year, month, day] = value.split('-').map(Number)
  const next = new Date(Date.UTC(year + 1, month - 1, day))
  if (next.getUTCMonth() !== month - 1) next.setUTCDate(0)
  return `${next.getUTCFullYear()}-${padDate(next.getUTCMonth() + 1)}-${padDate(next.getUTCDate())}`
}

async function loadAll() {
  loading.value = true
  try {
    const [data, projectList] = await Promise.all([getLicenseOverview(), listProjects()])
    overview.texts = data.texts || overview.texts
    overview.editions = data.editions || []
    overview.companies = data.companies || []
    overview.autoEnable = data.auto_enable !== false
    projects.value = projectList || []
  } catch (error) {
    ElMessage.error(error.message || '许可管理数据加载失败')
  } finally {
    loading.value = false
  }
}

async function saveAutoEnable() {
  const next = overview.autoEnable
  try {
    overview.autoEnable = await saveLicenseAutoEnable(next)
    ElMessage.success(next ? '已开启自动启动许可' : '已关闭自动启动许可，新增公司需手动启用')
  } catch (error) {
    overview.autoEnable = !next
    ElMessage.error(error.message || '自动启动许可设置保存失败')
  }
}

async function saveTexts() {
  if (!overview.texts.project_registration?.trim() || !overview.texts.user_registration?.trim()) {
    return ElMessage.warning('项目注册说明和用户注册说明均不能为空')
  }
  textSaving.value = true
  try {
    Object.assign(overview.texts, await saveRegistrationTexts({
      project_registration: overview.texts.project_registration,
      user_registration: overview.texts.user_registration,
    }))
    ElMessage.success('注册文本说明已保存')
  } catch (error) {
    ElMessage.error(error.message || '注册文本说明保存失败')
  } finally {
    textSaving.value = false
  }
}

function openEdition(row = null) {
  editingEdition.value = !!row
  Object.assign(editionForm, row
    ? { ...row }
    : { code: '', name: '', description: '', default_license_count: 0, max_projects: 0,
      max_online_users: 0, price: 0, enabled: true, sort: overview.editions.length * 10 })
  editionDialog.value = true
}

async function saveEdition() {
  editionSaving.value = true
  try {
    await saveLicenseEdition(editionForm)
    ElMessage.success('收费版本已保存')
    editionDialog.value = false
    await loadAll()
  } catch (error) {
    ElMessage.error(error.message || '收费版本保存失败')
  } finally {
    editionSaving.value = false
  }
}

async function removeEdition(row) {
  await ElMessageBox.confirm(`确认删除收费版本 ${row.name}？`, '删除版本', { type: 'warning' })
  try {
    await deleteLicenseEdition(row.code)
    ElMessage.success('收费版本已删除')
    await loadAll()
  } catch (error) {
    ElMessage.error(error.message || '收费版本删除失败')
  }
}

function openCompany(row = null) {
  editingCompany.value = !!row
  Object.assign(companyForm, row
    ? {
      id: row.id, company_name: row.company_name, edition_code: row.edition_code,
      license_count: row.license_count, project_count: row.project_count ?? 0,
      effective_date: row.effective_date, expiry_date: row.expiry_date,
      enabled: row.enabled, note: row.note || '',
    }
    : {
      id: null, company_name: '', edition_code: null, license_count: 0, project_count: 0,
      effective_date: todayString(), expiry_date: addOneYear(todayString()),
      enabled: overview.autoEnable, note: '',
    })
  companyDialog.value = true
}

function onEditionChange(code) {
  const edition = editionByCode(code)
  if (edition) companyForm.license_count = edition.default_license_count
}

function onEffectiveDateChange(value) {
  companyForm.expiry_date = addOneYear(value)
}

async function saveCompany() {
  companySaving.value = true
  try {
    const payload = { ...companyForm }
    if (!payload.id) delete payload.id
    await saveLicenseCompany(payload)
    ElMessage.success('公司许可信息已保存')
    companyDialog.value = false
    await loadAll()
  } catch (error) {
    ElMessage.error(error.message || '公司许可信息保存失败')
  } finally {
    companySaving.value = false
  }
}

async function removeCompany(row) {
  await ElMessageBox.confirm(`确认删除公司 ${row.company_name} 的许可配置？`, '删除许可', { type: 'warning' })
  try {
    await deleteLicenseCompany(row.id)
    ElMessage.success('公司许可配置已删除')
    await loadAll()
  } catch (error) {
    ElMessage.error(error.message || '公司许可配置删除失败')
  }
}

async function doExportLicense() {
  try {
    const blob = await exportLicense()
    const name = saveBlob(blob, `issue-license-${new Date().toISOString().slice(0, 10)}.lic`)
    ElMessage.success(`许可文件已导出：${name}`)
  } catch (error) {
    ElMessage.error(error.message || '许可文件导出失败')
  }
}

async function syncCompanies() {
  try {
    const result = await syncLicenseCompanies()
    ElMessage.success(result.created
      ? `已从项目档案同步 ${result.created} 家公司，新增记录${overview.autoEnable ? '已自动启用' : '默认为停用，需手动启用'}`
      : '没有新增公司')
    await loadAll()
  } catch (error) {
    ElMessage.error(error.message || '同步公司失败')
  }
}

onMounted(() => {
  window.addEventListener('keydown', onGlobalKeydown)
  loadAll()
})
onBeforeUnmount(() => window.removeEventListener('keydown', onGlobalKeydown))
</script>

<template>
  <div v-loading="loading">
    <el-card shadow="never" header="项目注册和用户注册文本说明" style="margin-bottom:16px">
      <el-form label-position="top">
        <el-form-item label="项目注册说明">
          <el-input v-model="overview.texts.project_registration" type="textarea" :rows="3"
            maxlength="4000" show-word-limit placeholder="登录页“项目申请”弹窗中显示的说明" />
        </el-form-item>
        <el-form-item label="用户注册说明">
          <el-input v-model="overview.texts.user_registration" type="textarea" :rows="3"
            maxlength="4000" show-word-limit placeholder="登录页“用户注册”弹窗中显示的说明" />
        </el-form-item>
      </el-form>
      <div class="toolbar">
        <el-button type="primary" :loading="textSaving" @click="saveTexts">保存文本说明</el-button>
        <span class="tip">保存后，登录页的注册弹窗会立即显示新说明。</span>
      </div>
    </el-card>

    <el-card shadow="never" header="收费版本选择及说明" style="margin-bottom:16px">
      <div class="toolbar">
        <el-button type="primary" @click="openEdition()">新增版本</el-button>
        <span class="tip">公司许可配置中选择版本后，会自动带出该版本的默认许可数。</span>
      </div>
      <div class="tip" style="margin-bottom:8px">版本中的“项目上限 / 在线用户上限”为容量参考，当前运行时仅校验公司许可数与公司项目数上限。</div>
      <el-table :data="overview.editions" size="small" border stripe>
        <el-table-column prop="code" label="编码" width="130" />
        <el-table-column prop="name" label="版本名称" width="140" />
        <el-table-column label="收费金额" width="120">
          <template #default="{ row }">¥{{ formatAmount(row.price) }}</template>
        </el-table-column>
        <el-table-column prop="description" label="版本说明" min-width="320" show-overflow-tooltip />
        <el-table-column label="默认许可数" width="120">
          <template #default="{ row }">{{ row.default_license_count === 0 ? '不限' : formatCount(row.default_license_count) }}</template>
        </el-table-column>
        <el-table-column label="项目上限（参考）" width="120">
          <template #default="{ row }">{{ row.max_projects ? formatCount(row.max_projects) : '不限' }}</template>
        </el-table-column>
        <el-table-column label="在线用户上限（参考）" width="140">
          <template #default="{ row }">{{ row.max_online_users ? formatCount(row.max_online_users) : '不限' }}</template>
        </el-table-column>
        <el-table-column label="启用" width="80">
          <template #default="{ row }">
            <el-tag :type="row.enabled ? 'success' : 'info'" size="small">{{ row.enabled ? '启用' : '停用' }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="sort" label="排序" width="80" />
        <el-table-column label="操作" width="140" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" size="small" @click="openEdition(row)">编辑</el-button>
            <el-button link type="danger" size="small" :disabled="row.preset" @click="removeEdition(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </el-card>

    <el-card v-show="companyCardVisible" shadow="never" header="公司许可数管理">
      <div class="toolbar">
        <el-button type="primary" @click="openCompany()">新增公司许可</el-button>
        <el-button @click="syncCompanies">从项目档案同步公司</el-button>
        <el-button @click="doExportLicense">导出许可</el-button>
        <el-switch v-model="overview.autoEnable" active-text="自动启动许可" @change="saveAutoEnable" />
        <span class="tip">许可数按公司维护；项目注册/新增不校验许可，未配置许可的公司会在登录时被拦截。关联项目数可在编辑弹窗调整并用于监控展示。开启“自动启动许可”后，新增或同步到表格中的公司会自动启用；关闭后新增公司默认停用，需手动启用。“导出许可”下载的是加密许可文件，请妥善保管。</span>
      </div>
      <el-table :data="overview.companies" size="small" border stripe max-height="420">
        <el-table-column prop="company_name" label="公司名称" min-width="180" show-overflow-tooltip />
        <el-table-column label="收费版本" width="140">
          <template #default="{ row }">{{ editionByCode(row.edition_code)?.name || '未选择' }}</template>
        </el-table-column>
        <el-table-column prop="edition_description" label="版本说明" min-width="260" show-overflow-tooltip />
        <el-table-column label="许可数" width="100">
          <template #default="{ row }">{{ row.license_count === 0 ? '不限' : formatCount(row.license_count) }}</template>
        </el-table-column>
        <el-table-column prop="effective_date" label="生效时间" width="120" />
        <el-table-column prop="expiry_date" label="到期日" width="120" />
        <el-table-column label="关联项目数" width="110">
          <template #default="{ row }">{{ row.project_count }}</template>
        </el-table-column>
        <el-table-column label="状态" width="80">
          <template #default="{ row }">
            <el-tag :type="row.enabled ? 'success' : 'info'" size="small">{{ row.enabled ? '启用' : '停用' }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="note" label="备注" min-width="160" show-overflow-tooltip />
        <el-table-column label="操作" width="140" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" size="small" @click="openCompany(row)">编辑</el-button>
            <el-button link type="danger" size="small" @click="removeCompany(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-empty v-if="!overview.companies.length" description="暂无公司许可配置" />
    </el-card>

    <el-dialog v-model="editionDialog" :title="editingEdition ? '编辑收费版本' : '新增收费版本'" width="560px" destroy-on-close>
      <el-form :model="editionForm" label-width="110px">
        <el-form-item label="版本编码" required>
          <el-input v-model="editionForm.code" :disabled="editingEdition" maxlength="32" placeholder="如 STANDARD" />
        </el-form-item>
        <el-form-item label="版本名称" required>
          <el-input v-model="editionForm.name" maxlength="64" />
        </el-form-item>
        <el-form-item label="收费金额">
          <el-input-number v-model="editionForm.price" :min="0" :precision="2" :step="100" controls-position="right" />
          <span class="tip" style="margin-left:8px">单位：元；0 表示不收费</span>
        </el-form-item>
        <el-form-item label="版本说明">
          <el-input v-model="editionForm.description" type="textarea" :rows="3" maxlength="2000" />
        </el-form-item>
        <el-form-item label="默认许可数">
          <el-input-number v-model="editionForm.default_license_count" :min="0" controls-position="right" />
        </el-form-item>
        <el-form-item label="项目上限（参考）">
          <el-input-number v-model="editionForm.max_projects" :min="0" controls-position="right" />
          <span class="tip" style="margin-left:8px">容量参考，0 表示不限；当前运行时不按此值拦截</span>
        </el-form-item>
        <el-form-item label="在线用户上限（参考）">
          <el-input-number v-model="editionForm.max_online_users" :min="0" controls-position="right" />
          <span class="tip" style="margin-left:8px">容量参考，0 表示不限；当前运行时不按此值拦截</span>
        </el-form-item>
        <el-form-item label="排序">
          <el-input-number v-model="editionForm.sort" controls-position="right" />
        </el-form-item>
        <el-form-item label="启用">
          <el-switch v-model="editionForm.enabled" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="editionDialog = false">取消</el-button>
        <el-button type="primary" :loading="editionSaving" @click="saveEdition">保存</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="companyDialog" :title="editingCompany ? '编辑公司许可' : '新增公司许可'" width="560px" destroy-on-close>
      <el-form :model="companyForm" label-width="110px">
        <el-form-item label="公司名称" required>
          <el-select v-model="companyForm.company_name" filterable allow-create default-first-option clearable
            maxlength="128" style="width:100%" placeholder="可输入新公司名称">
            <el-option v-for="item in companyOptions" :key="item.value" :value="item.value" :label="item.label" />
          </el-select>
        </el-form-item>
        <el-form-item label="收费版本">
          <el-select v-model="companyForm.edition_code" clearable style="width:100%" placeholder="请选择收费版本"
            @change="onEditionChange">
            <el-option v-for="item in editionOptions" :key="item.code" :value="item.code"
              :label="`${item.name}（${item.default_license_count === 0 ? '不限' : item.default_license_count}）`" />
          </el-select>
        </el-form-item>
        <el-form-item label="许可数">
          <el-input-number v-model="companyForm.license_count" :min="0" controls-position="right" style="width:180px" />
          <span class="tip" style="margin-left:8px">0 表示不限</span>
        </el-form-item>
        <el-form-item label="关联项目数">
          <el-input-number v-model="companyForm.project_count" :min="0" controls-position="right" style="width:180px" />
          <span class="tip" style="margin-left:8px">可按合同调整；同步项目档案时会刷新</span>
        </el-form-item>
        <el-form-item label="生效时间">
          <el-date-picker v-model="companyForm.effective_date" type="date" value-format="YYYY-MM-DD"
            placeholder="选择生效时间" style="width:180px" @change="onEffectiveDateChange" />
        </el-form-item>
        <el-form-item label="到期日">
          <el-date-picker v-model="companyForm.expiry_date" type="date" value-format="YYYY-MM-DD"
            placeholder="默认生效后一年" style="width:180px" />
          <span class="tip" style="margin-left:8px">修改生效时间会自动更新为一年后</span>
        </el-form-item>
        <el-form-item label="状态">
          <el-switch v-model="companyForm.enabled" />
        </el-form-item>
        <el-form-item label="备注">
          <el-input v-model="companyForm.note" maxlength="255" placeholder="选填" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="companyDialog = false">取消</el-button>
        <el-button type="primary" :loading="companySaving" @click="saveCompany">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.toolbar { display: flex; align-items: center; gap: 12px; margin-bottom: 10px; flex-wrap: wrap; }
.tip { font-size: 12px; color: var(--el-text-color-secondary); }
</style>
