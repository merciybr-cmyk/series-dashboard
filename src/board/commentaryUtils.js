// 원고 현황 (2026-12-23): 편찬위원별 해제 집필 순서·차수·입고 현황과 권별 프롤로그 계산. 화면과 분리해 유닛 테스트한다.
// 해제 한 편 = work_tasks의 task_type 'commentary' 한 줄. 집필 순번은 write_order, 차수는 round.
import { daysUntil } from './boardUtils.js'

export const COMMENTARY_TYPE = 'commentary'
export const PROLOGUE_TYPE = 'prologue' // 권 단위 원고: 작품(volume_work_id) 없이 volume_id로 권에 붙는다

// 업무 상태(todo…done)를 해제 흐름으로 읽는다
export const COMMENTARY_STATUS_LABELS = {
  todo: '미착수',
  in_progress: '집필 중',
  review: '입고',
  done: '완료',
}
export const COMMENTARY_STATUSES = Object.keys(COMMENTARY_STATUS_LABELS)

// 입고 = 원고가 편집부에 들어온 것(검토 중이든 완료든)
export const isReceived = t => t.status === 'review' || t.status === 'done'

export const isOverdue = (t, now = new Date()) =>
  !isReceived(t) && !!t.due_date && daysUntil(t.due_date, now) < 0

const BIG = Number.MAX_SAFE_INTEGER
const byWriteOrder = (a, b) =>
  (a.write_order ?? BIG) - (b.write_order ?? BIG)
  || (a.due_date || '9999').localeCompare(b.due_date || '9999')
  || String(a.id).localeCompare(String(b.id))

export function countStatuses(tasks, now = new Date()) {
  const c = { total: tasks.length, todo: 0, in_progress: 0, review: 0, done: 0, received: 0, overdue: 0 }
  for (const t of tasks) {
    if (c[t.status] != null) c[t.status]++
    if (isReceived(t)) c.received++
    if (isOverdue(t, now)) c.overdue++
  }
  return c
}

// 차수별 묶음. 차수 없는 것은 맨 끝 '차수 미정'. 마감일은 그 차수에서 가장 많이 쓰인 날짜(같으면 이른 날짜).
export function groupByRound(tasks, now = new Date()) {
  const map = new Map()
  for (const t of [...tasks].sort(byWriteOrder)) {
    const key = t.round ?? null
    if (!map.has(key)) map.set(key, [])
    map.get(key).push(t)
  }
  return [...map.entries()]
    .sort((a, b) => (a[0] ?? BIG) - (b[0] ?? BIG))
    .map(([round, list]) => {
      const tally = new Map()
      for (const t of list) if (t.due_date) tally.set(t.due_date, (tally.get(t.due_date) || 0) + 1)
      const due = [...tally.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null
      return { round, due, tasks: list, counts: countStatuses(list, now) }
    })
}

// 위원별 요약. 해제가 배정된 사람만, 이름순. 담당자 없는 해제는 맨 끝 '담당 미정'(member: null).
export function groupByAssignee(tasks, members, now = new Date()) {
  const byId = new Map()
  for (const t of tasks) {
    const key = t.assignee_id ?? null
    if (!byId.has(key)) byId.set(key, [])
    byId.get(key).push(t)
  }
  const nameOf = id => members.find(m => m.id === id)?.name || '알 수 없는 사용자'
  return [...byId.entries()]
    .map(([id, list]) => ({
      id,
      name: id ? nameOf(id) : '담당 미정',
      tasks: [...list].sort(byWriteOrder),
      counts: countStatuses(list, now),
      rounds: groupByRound(list, now),
    }))
    .sort((a, b) => (a.id == null) - (b.id == null) || a.name.localeCompare(b.name, 'ko'))
}

// 화면에 보이는 순서: 차수순, 차수 안에서는 집필 순번순
export function displayOrder(tasks) {
  return groupByRound(tasks).flatMap(r => r.tasks)
}

// 순서 한 칸 옮기기 (2026-12-23: 차수별 편수는 위원마다 달라도 된다 — 저작권 처리 상황에 따라 편집부가 조정)
// 같은 차수의 이웃과는 자리를 맞바꾸고, 차수 경계에서는 맞바꾸지 않고 이웃 차수로 넘어간다(그 차수의 마감일을 따른다).
// 옮긴 뒤 보이는 순서대로 순번을 1부터 다시 매기고, 바뀐 줄만 돌려준다. 옮길 수 없으면 [].
export function moveOrderPatches(tasks, id, dir) {
  const list = displayOrder(tasks).map(t => ({ ...t }))
  const i = list.findIndex(t => t.id === id)
  const j = i + (dir === 'up' ? -1 : 1)
  if (i < 0 || j < 0 || j >= list.length) return []
  const sameRound = (list[i].round ?? null) === (list[j].round ?? null)
  if (sameRound) {
    [list[i], list[j]] = [list[j], list[i]]
  } else {
    const dueOf = round => groupByRound(tasks).find(r => r.round === round)?.due ?? null
    list[i].round = list[j].round ?? null
    list[i].due_date = dueOf(list[j].round ?? null)
  }
  const before = new Map(tasks.map(t => [t.id, t]))
  const patches = []
  list.forEach((t, idx) => {
    const o = before.get(t.id)
    const patch = {}
    if (o.write_order !== idx + 1) patch.write_order = idx + 1
    if ((o.round ?? null) !== (t.round ?? null)) patch.round = t.round ?? null
    if ((o.due_date ?? null) !== (t.due_date ?? null)) patch.due_date = t.due_date ?? null
    if (Object.keys(patch).length) patches.push({ id: t.id, patch })
  })
  return patches
}

// 권별 프롤로그: 권 번호순
export function prologuesByVolume(tasks) {
  return tasks
    .filter(t => t.task_type === PROLOGUE_TYPE)
    .sort((a, b) => (a.volume?.number ?? BIG) - (b.volume?.number ?? BIG))
}

// 작품 표시용: '3권 2부' / 갈래
export function placeLabel(task) {
  const vw = task.volume_works
  if (!vw) return ''
  const vol = vw.volumes?.number
  const part = vw.volume_parts?.number
  return [vol != null ? `${vol}권` : '', part != null ? `${part}부` : ''].filter(Boolean).join(' ')
}
