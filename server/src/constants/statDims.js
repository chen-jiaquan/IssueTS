// 统计维度单一元数据源：对外元数据、入参白名单与透视字段映射均由这里生成。
export const DIM_FIELD = {
  owner: null, project: 'project', status: 'status', module: 'module',
  priority: 'priority', type: 'type',
}

const DICT_LABELS = {
  owner: '负责人', project: '项目', status: '状态', module: '模块', priority: '优先级', type: '类型',
}

export const STAT_DIMS = Object.keys(DIM_FIELD)
  .map((k) => ({
    key: k,
    label: DICT_LABELS[k] || k,
    mode: k === 'owner' ? 'person' : 'dict',
  }))

export const PIVOT_DIMS = Object.keys(DIM_FIELD)
