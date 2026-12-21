// 移动端页签间导航契约：仅用于 UI 跳转，不对应后端 DTO。
import type { InjectionKey, Ref } from 'vue'
import type { AggregatedTodo } from './dto'

export type MobileNavigationKind = 'issue' | 'plan' | 'todo'

export interface MobileNavigationRequest {
  kind: MobileNavigationKind
  id?: string | number
  text?: string
  status?: string
  priority?: string
  mode?: 'view' | 'edit'
}

export interface MobileNavigationTarget extends MobileNavigationRequest {
  // 同一目标重复点击时也能触发目标面板重新加载。
  token: number
}

export const mobileNavigationKey: InjectionKey<Ref<MobileNavigationTarget | null>> = Symbol('mobile-navigation')

export function manualTodoId(row: AggregatedTodo): string | number | undefined {
  return row.id ?? (row.ref as string | number | undefined) ?? row.ref_no
}

// 聚合待办的真实字段：问题用 ref_no（展示编号=问题 seq），计划用 ref（计划 id）。
// 保留 seq/plan_id/id 兜底，避免 Mock 或旧数据缺字段时跳不过去。
export function todoTargetId(row: AggregatedTodo, type: '问题' | '计划'): string | number | undefined {
  if (type === '问题') {
    return row.seq ?? (row.ref_no as string | number | undefined) ?? row.id
  }
  return (row.plan_id as string | number | undefined) ?? (row.ref as string | number | undefined) ?? row.id
}
