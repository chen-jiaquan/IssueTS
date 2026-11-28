// 前端与后端共享的工作日历口径：项目覆盖优先，未配置时回退全局日历。
export const GLOBAL_CALENDAR_PROJECT = 'ALL'

const pad2 = (n) => String(n).padStart(2, '0')
const dateKeyOf = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`

export function buildCalendarMaps(rows = []) {
  const global = new Map()
  for (const c of rows) {
    if ((c.project || GLOBAL_CALENDAR_PROJECT) === GLOBAL_CALENDAR_PROJECT) {
      global.set(Number(c.year), c)
    }
  }
  const maps = new Map([[GLOBAL_CALENDAR_PROJECT, global]])
  for (const c of rows) {
    const project = c.project || GLOBAL_CALENDAR_PROJECT
    if (project === GLOBAL_CALENDAR_PROJECT) continue
    const own = maps.get(project) || new Map(global)
    own.set(Number(c.year), c)
    maps.set(project, own)
  }
  return maps
}

export function calendarMapFor(maps, project) {
  return maps?.get(String(project || GLOBAL_CALENDAR_PROJECT))
    || maps?.get(GLOBAL_CALENDAR_PROJECT)
    || new Map()
}

export function calendarFor(maps, project, year) {
  const y = Number(year)
  return calendarMapFor(maps, project).get(y)
    || maps?.get(GLOBAL_CALENDAR_PROJECT)?.get(y)
    || null
}

export function hoursPerDayFor(date, maps, project) {
  const year = Number(String(date || '').slice(0, 4)) || new Date().getFullYear()
  return Number(calendarFor(maps, project, year)?.hours_per_day || 8)
}

// 起止日期闭区间内的工作日/工时；周末休息，节假日优先，调休补班覆盖周末。
export function calcCalendarMetrics(start, end, maps, project = GLOBAL_CALENDAR_PROJECT) {
  if (!start || !end || end < start) return { hours: 0, manDays: 0 }
  const toDate = (s) => {
    const [y, m, d] = s.split('-').map(Number)
    return new Date(Date.UTC(y, m - 1, d))
  }
  const iso = (d) => d.toISOString().slice(0, 10)
  let cur = toDate(start)
  const last = toDate(end)
  let manDays = 0
  let hours = 0
  while (cur <= last) {
    const key = iso(cur)
    const cal = calendarFor(maps, project, key.slice(0, 4))
      || { holidays: [], workdays: [], hours_per_day: 8 }
    const holiday = (cal.holidays || []).includes(key)
    const makeup = (cal.workdays || []).includes(key)
    const day = cur.getUTCDay()
    if (!holiday && (makeup || (day !== 0 && day !== 6))) {
      manDays += 1
      hours += Number(cal.hours_per_day || 8)
    }
    cur = new Date(cur.getTime() + 86400000)
  }
  return { hours: Math.round(hours * 100) / 100, manDays }
}

export { dateKeyOf as calendarDateKey }
