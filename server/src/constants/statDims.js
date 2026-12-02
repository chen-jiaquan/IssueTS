// 统计维度单一元数据源：对外元数据、入参白名单与透视字段映射均由这里生成。
export const DIM_FIELD = {
  owner: null, project: 'project', status: 'status', module: 'module',
  priority: 'priority', type: 'type',
}

const DICT_LABELS = {
  project: '项目', status: '状态', module: '模块', priority: '优先级', type: '类型',
}

export const STAT_DIMS = [
  { key: 'owner', label: '负责人', mode: 'person' },
  { key: 'developer', label: '开发人员', mode: 'person' },
  ...Object.keys(DIM_FIELD).filter((k) => k !== 'owner')
    .map((k) => ({ key: k, label: DICT_LABELS[k] || k, mode: 'dict' })),
]

export const PIVOT_DIMS = Object.keys(DIM_FIELD).concat('developer')
