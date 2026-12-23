import {
  isReceived, isOverdue, countStatuses, groupByRound, groupByAssignee, moveOrderPatches, prologuesByVolume, placeLabel,
} from '../board/commentaryUtils.js'

const NOW = new Date(2027, 0, 20) // 2027-01-20
const t = (id, over = {}) => ({ id, status: 'todo', assignee_id: 'm1', write_order: 1, round: 1, due_date: '2027-01-17', ...over })

test('입고는 검토 중·완료, 마감 지남은 입고 전이고 마감이 지난 것만', () => {
  expect(isReceived(t('a', { status: 'review' }))).toBe(true)
  expect(isReceived(t('a', { status: 'done' }))).toBe(true)
  expect(isReceived(t('a', { status: 'in_progress' }))).toBe(false)
  expect(isOverdue(t('a'), NOW)).toBe(true)
  expect(isOverdue(t('a', { status: 'review' }), NOW)).toBe(false)
  expect(isOverdue(t('a', { due_date: '2027-02-19' }), NOW)).toBe(false)
  expect(isOverdue(t('a', { due_date: null }), NOW)).toBe(false)
})

test('countStatuses: 상태별·입고·마감 지남 편수', () => {
  const c = countStatuses([t('a'), t('b', { status: 'in_progress' }), t('c', { status: 'review' }), t('d', { status: 'done' })], NOW)
  expect(c).toEqual({ total: 4, todo: 1, in_progress: 1, review: 1, done: 1, received: 2, overdue: 2 })
})

test('groupByRound: 차수순, 안에서는 집필 순번순, 차수 없는 것은 맨 끝', () => {
  const rounds = groupByRound([
    t('c', { write_order: 11, round: 2, due_date: '2027-02-19' }),
    t('x', { write_order: null, round: null, due_date: null }),
    t('b', { write_order: 2 }),
    t('a', { write_order: 1, status: 'done' }),
  ], NOW)
  expect(rounds.map(r => r.round)).toEqual([1, 2, null])
  expect(rounds[0].tasks.map(x => x.id)).toEqual(['a', 'b'])
  expect(rounds[0].due).toBe('2027-01-17')
  expect(rounds[0].counts.received).toBe(1)
  expect(rounds[2].due).toBeNull()
})

test('groupByRound: 마감일이 섞여 있으면 가장 많이 쓰인 날짜', () => {
  const [r] = groupByRound([t('a'), t('b'), t('c', { due_date: '2027-01-24' })], NOW)
  expect(r.due).toBe('2027-01-17')
})

test('groupByAssignee: 배정된 사람만 이름순, 담당 미정은 맨 끝', () => {
  const members = [{ id: 'm1', name: '최홍원' }, { id: 'm2', name: '강민규' }, { id: 'm3', name: '윤보라' }]
  const groups = groupByAssignee([t('a'), t('b', { assignee_id: 'm2' }), t('c', { assignee_id: null }), t('d', { write_order: 0 })], members, NOW)
  expect(groups.map(g => g.name)).toEqual(['강민규', '최홍원', '담당 미정'])
  expect(groups[1].tasks.map(x => x.id)).toEqual(['d', 'a'])
  expect(groups[1].counts.total).toBe(2)
  expect(groups[1].rounds).toHaveLength(1)
})

test('moveOrderPatches: 같은 차수의 이웃과는 자리를 맞바꾼다', () => {
  const list = [t('a', { write_order: 1 }), t('b', { write_order: 2 }), t('c', { write_order: 3, round: 2, due_date: '2027-02-19' })]
  expect(moveOrderPatches(list, 'b', 'up')).toEqual([
    { id: 'b', patch: { write_order: 1 } },
    { id: 'a', patch: { write_order: 2 } },
  ])
  expect(moveOrderPatches(list, 'a', 'up')).toEqual([])
  expect(moveOrderPatches(list, 'c', 'down')).toEqual([])
  expect(moveOrderPatches(list, 'zz', 'up')).toEqual([])
})

test('moveOrderPatches: 차수 경계에서는 맞바꾸지 않고 이웃 차수로 넘어가 그 차수 마감일을 따른다', () => {
  const list = [t('a', { write_order: 1 }), t('b', { write_order: 2 }), t('c', { write_order: 3, round: 2, due_date: '2027-02-19' })]
  expect(moveOrderPatches(list, 'c', 'up')).toEqual([{ id: 'c', patch: { round: 1, due_date: '2027-01-17' } }])
  expect(moveOrderPatches(list, 'b', 'down')).toEqual([{ id: 'b', patch: { round: 2, due_date: '2027-02-19' } }])
})

test('moveOrderPatches: 순번이 비거나 겹쳐 있으면 보이는 순서대로 다시 매긴다', () => {
  const list = [t('a', { write_order: 5 }), t('b', { write_order: 5 }), t('c', { write_order: 9 })]
  expect(moveOrderPatches(list, 'c', 'up')).toEqual([
    { id: 'a', patch: { write_order: 1 } },
    { id: 'c', patch: { write_order: 2 } },
    { id: 'b', patch: { write_order: 3 } },
  ])
})

test('prologuesByVolume: 프롤로그만 권 번호순', () => {
  const rows = [
    { id: 'p2', task_type: 'prologue', volume: { number: 2 } },
    t('a', { task_type: 'commentary' }),
    { id: 'p1', task_type: 'prologue', volume: { number: 1 } },
  ]
  expect(prologuesByVolume(rows).map(r => r.id)).toEqual(['p1', 'p2'])
})

test('placeLabel: 권·부', () => {
  expect(placeLabel({ volume_works: { volumes: { number: 3 }, volume_parts: { number: 2 } } })).toBe('3권 2부')
  expect(placeLabel({ volume_works: { volumes: { number: 3 }, volume_parts: null } })).toBe('3권')
  expect(placeLabel({})).toBe('')
})
