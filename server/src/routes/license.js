// 许可管理：注册说明（公开读取）、收费版本与公司许可数（仅管理员维护）
import { Router } from 'express'
import { authRequired, loadProfile } from '../middleware/auth.js'
import { systemAdminOnly } from '../middleware/rbac.js'
import { asyncHandler } from '../middleware/error.js'
import { validate } from '../middleware/validate.js'
import { ok } from '../utils/resp.js'
import {
  getRegistrationTexts, saveRegistrationTexts,
  listEditions, listPublicEditions, saveEdition, deleteEdition,
  listCompanies, saveCompany, deleteCompany, syncCompaniesFromProjects,
} from '../services/license.js'
import {
  registrationTextRules, editionRules, editionCodeRules, companyRules, companyIdRules,
} from '../schemas/license.js'

const router = Router()

// 登录页注册弹窗可匿名读取说明文本与启用的收费版本。
router.get('/registration-texts', asyncHandler(async (_req, res) => ok(res, await getRegistrationTexts())))
router.get('/public-editions', asyncHandler(async (_req, res) => ok(res, await listPublicEditions())))

router.use(authRequired, loadProfile, systemAdminOnly)

router.get('/overview', asyncHandler(async (_req, res) => ok(res, {
  texts: await getRegistrationTexts(),
  editions: await listEditions(),
  companies: await listCompanies(),
})))

router.put('/registration-texts', registrationTextRules, validate,
  asyncHandler(async (req, res) => ok(res, await saveRegistrationTexts(req.body, req))))

router.get('/editions', asyncHandler(async (_req, res) => ok(res, await listEditions())))
router.post('/editions', editionRules, validate,
  asyncHandler(async (req, res) => ok(res, await saveEdition(req.body))))
router.put('/editions/:code', [...editionCodeRules, ...editionRules], validate,
  asyncHandler(async (req, res) => ok(res, await saveEdition({ ...req.body, code: req.params.code }))))
router.delete('/editions/:code', editionCodeRules, validate,
  asyncHandler(async (req, res) => ok(res, await deleteEdition(req.params.code))))

router.get('/companies', asyncHandler(async (_req, res) => ok(res, await listCompanies())))
router.post('/companies/sync', asyncHandler(async (_req, res) => ok(res, await syncCompaniesFromProjects())))
router.post('/companies', companyRules, validate,
  asyncHandler(async (req, res) => ok(res, await saveCompany(req.body))))
router.put('/companies/:id', [...companyIdRules, ...companyRules], validate,
  asyncHandler(async (req, res) => ok(res, await saveCompany(req.body))))
router.delete('/companies/:id', companyIdRules, validate,
  asyncHandler(async (req, res) => ok(res, await deleteCompany(req.params.id))))

export default router
