// 원고 현황 (2026-12-23): 편찬위원별 해제 집필 순서·입고 현황과 권별 프롤로그 입고 현황.
// (파일 이름은 처음 만들 때의 '해제 현황'을 따른다)
// 순서·차수·마감·저작권 비고는 편집부가 정하고, 진행 상태는 누구나 직접 표시한다.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '../auth/AuthProvider.jsx'
import { useToast } from '../components/Toast.jsx'
import * as api from './volumeApi.js'
import { daysUntil, dDayLabel } from './boardUtils.js'
import {
  COMMENTARY_STATUS_LABELS, COMMENTARY_STATUSES, groupByAssignee, countStatuses, isReceived, isOverdue,
  moveOrderPatches, prologuesByVolume, placeLabel, COMMENTARY_TYPE,
} from './commentaryUtils.js'

const STATUS_TONE = {
  todo: 'bg-gray-100 text-gray-700 border-gray-300',
  in_progress: 'bg-amber-50 text-amber-800 border-amber-300',
  review: 'bg-blue-50 text-blue-800 border-blue-300',
  done: 'bg-green-50 text-green-800 border-green-300',
}

const FILTERS = [
  { key: 'all', label: '전체' },
  { key: 'pending', label: '입고 전' },
  { key: 'received', label: '입고·완료' },
]

function Bar({ counts }) {
  const pct = n => (counts.total ? (n / counts.total) * 100 : 0)
  return (
    <div
      className="flex h-2 overflow-hidden rounded bg-gray-200"
      role="img"
      aria-label={`${counts.total}편 중 입고 ${counts.review}, 완료 ${counts.done}, 집필 중 ${counts.in_progress}`}
    >
      <span className="bg-green-500" style={{ width: `${pct(counts.done)}%` }} />
      <span className="bg-blue-500" style={{ width: `${pct(counts.review)}%` }} />
      <span className="bg-amber-400" style={{ width: `${pct(counts.in_progress)}%` }} />
    </div>
  )
}

function dueText(due, now) {
  if (!due) return '마감 미정'
  return `마감 ${due} (${dDayLabel(daysUntil(due, now))})`
}

export default function CommentaryPage() {
  const { member } = useAuth()
  const { show } = useToast()
  const isEditor = member?.role === 'editor'

  const [tasks, setTasks] = useState([])
  const [members, setMembers] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [selected, setSelected] = useState(undefined) // 위원 id (담당 미정은 null). undefined = 아직 안 고름
  const [filter, setFilter] = useState('all')
  const [editing, setEditing] = useState(null) // { id, round, due_date, note, assignee_id }
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => {
    setLoading(true)
    setError(null)
    Promise.all([api.listManuscriptTasks(), api.listMembers()])
      .then(([t, m]) => { setTasks(t); setMembers(m) })
      .catch(err => setError(err.message))
      .finally(() => setLoading(false))
  }, [])
  useEffect(load, [load])

  const now = useMemo(() => new Date(), [])
  const commentary = useMemo(() => tasks.filter(t => t.task_type === COMMENTARY_TYPE), [tasks])
  const prologues = useMemo(() => prologuesByVolume(tasks), [tasks])
  const groups = useMemo(() => groupByAssignee(commentary, members, now), [commentary, members, now])
  const overall = useMemo(() => countStatuses(commentary, now), [commentary, now])
  const prologueCounts = useMemo(() => countStatuses(prologues, now), [prologues, now])
  const nameOf = id => members.find(m => m.id === id)?.name || '담당 미정'

  // 처음에는 내 해제가 있으면 나, 없으면 첫 위원
  const current = useMemo(() => {
    if (!groups.length) return null
    return groups.find(g => g.id === selected && selected !== undefined)
      || groups.find(g => g.id === member?.id)
      || groups[0]
  }, [groups, selected, member])

  const applyPatches = useCallback(async patches => {
    if (!patches.length) return
    setBusy(true)
    try {
      await Promise.all(patches.map(p => api.updateTask(p.id, p.patch)))
      setTasks(prev => prev.map(t => {
        const hit = patches.find(p => p.id === t.id)
        return hit ? { ...t, ...hit.patch } : t
      }))
    } catch (err) {
      show(`저장하지 못했습니다: ${err.message}`)
      load()
    } finally {
      setBusy(false)
    }
  }, [show, load])

  const changeStatus = (task, status) => applyPatches([{ id: task.id, patch: { status } }])

  const move = (task, dir) => applyPatches(moveOrderPatches(current.tasks, task.id, dir))

  const changeRoundDue = (round, due) => {
    const list = round.tasks.filter(t => (t.due_date || '') !== due)
    applyPatches(list.map(t => ({ id: t.id, patch: { due_date: due || null } })))
  }

  const saveEdit = async () => {
    const roundNum = editing.round === '' ? null : Number(editing.round)
    if (roundNum != null && (!Number.isInteger(roundNum) || roundNum < 1)) {
      show('차수는 1 이상의 숫자로 적어 주세요')
      return
    }
    // 차수만 바꾸고 마감일은 그대로 뒀다면, 옮겨 가는 차수의 마감일을 따른다
    const before = tasks.find(t => t.id === editing.id)
    let due = editing.due_date || null
    if (before && (before.round ?? null) !== roundNum && due === (before.due_date ?? null)) {
      const target = current?.rounds.find(r => r.round === roundNum)
      if (target) due = target.due
    }
    await applyPatches([{
      id: editing.id,
      patch: {
        round: roundNum,
        due_date: due,
        note: editing.note.trim() || null,
        assignee_id: editing.assignee_id || null,
      },
    }])
    setEditing(null)
  }

  if (loading) return <p className="text-gray-500">불러오는 중…</p>
  if (error) {
    return (
      <div>
        <p className="text-red-700">원고 현황을 불러오지 못했습니다: {error}</p>
        <button onClick={load} className="mt-2 rounded border px-3 py-1 text-sm">다시 시도</button>
      </div>
    )
  }

  const shown = t => filter === 'all' || (filter === 'received' ? isReceived(t) : !isReceived(t))

  return (
    <div className="mx-auto max-w-6xl">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <h1 className="text-2xl font-bold">원고 현황</h1>
        <p className="text-sm text-gray-600">
          해제 {overall.total}편 · 입고 {overall.received}편(완료 {overall.done}) · 집필 중 {overall.in_progress}편
          {overall.overdue > 0 && <span className="font-semibold text-red-700"> · 마감 지남 {overall.overdue}편</span>}
          {prologues.length > 0 && <span> · 프롤로그 {prologueCounts.total}편 중 입고 {prologueCounts.received}편</span>}
        </p>
      </div>

      {prologues.length > 0 && (
        <section className="mt-4" aria-label="권별 프롤로그">
          <h2 className="text-lg font-semibold">권별 프롤로그</h2>
          <ul className="mt-2 grid grid-cols-2 gap-2 lg:grid-cols-4">
            {prologues.map(p => {
              const label = `${p.volume?.number ?? '?'}권 프롤로그`
              return (
                <li key={p.id} className="rounded border border-gray-200 bg-white p-2 text-sm">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-medium">{p.volume?.number ?? '?'}권</span>
                    <span className="text-gray-600">{nameOf(p.assignee_id)}</span>
                  </div>
                  <p className="truncate text-xs text-gray-500" title={p.volume?.title || ''}>{p.volume?.title || ''}</p>
                  <div className="mt-1.5 flex items-center gap-2">
                    <select
                      value={p.status}
                      disabled={busy}
                      onChange={e => changeStatus(p, e.target.value)}
                      aria-label={`${label} 진행 상태`}
                      className={`rounded border px-1 py-0.5 text-sm ${STATUS_TONE[p.status] || ''}`}
                    >
                      {COMMENTARY_STATUSES.map(s => <option key={s} value={s}>{COMMENTARY_STATUS_LABELS[s]}</option>)}
                    </select>
                    {isEditor ? (
                      <input
                        type="date"
                        value={p.due_date || ''}
                        disabled={busy}
                        onChange={e => applyPatches([{ id: p.id, patch: { due_date: e.target.value || null } }])}
                        aria-label={`${label} 마감일`}
                        className="min-w-0 flex-1 rounded border border-gray-300 px-1 py-0.5 text-xs"
                      />
                    ) : (
                      <span className={`text-xs ${isOverdue(p, now) ? 'font-semibold text-red-700' : 'text-gray-500'}`}>{dueText(p.due_date, now)}</span>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {!groups.length ? (
        <p className="mt-6 text-gray-500">아직 배정된 해제가 없습니다.</p>
      ) : (
        <>
          <h2 className="mt-6 text-lg font-semibold">작품 해제</h2>
          <div className="mt-2 grid grid-cols-2 gap-3 lg:grid-cols-4" role="group" aria-label="편찬위원 고르기">
            {groups.map(g => {
              const on = current?.id === g.id
              return (
                <button
                  key={g.id ?? 'none'}
                  type="button"
                  aria-pressed={on}
                  onClick={() => { setSelected(g.id); setEditing(null) }}
                  className={`rounded-lg border p-3 text-left ${on ? 'border-blue-500 bg-blue-50 ring-1 ring-blue-500' : 'border-gray-200 bg-white hover:border-gray-400'}`}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-semibold">{g.name}</span>
                    <span className="text-sm text-gray-600">입고 {g.counts.received} / {g.counts.total}</span>
                  </div>
                  <div className="mt-2"><Bar counts={g.counts} /></div>
                  <p className="mt-2 text-xs text-gray-600">
                    완료 {g.counts.done} · 입고 {g.counts.review} · 집필 중 {g.counts.in_progress} · 미착수 {g.counts.todo}
                  </p>
                  {g.counts.overdue > 0 && <p className="mt-1 text-xs font-semibold text-red-700">마감 지남 {g.counts.overdue}편</p>}
                </button>
              )
            })}
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <h3 className="text-base font-semibold">{current.name} 집필 순서</h3>
            <div className="flex gap-1" role="group" aria-label="보기">
              {FILTERS.map(f => (
                <button
                  key={f.key}
                  type="button"
                  aria-pressed={filter === f.key}
                  onClick={() => setFilter(f.key)}
                  className={`rounded-full border px-3 py-0.5 text-sm ${filter === f.key ? 'border-blue-600 bg-blue-600 text-white' : 'border-gray-300 bg-white text-gray-700'}`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <span className="text-xs text-gray-500">
              <span className="mr-2 inline-block h-2 w-2 rounded-sm bg-green-500 align-middle" /> 완료
              <span className="mx-2 inline-block h-2 w-2 rounded-sm bg-blue-500 align-middle" /> 입고
              <span className="mx-2 inline-block h-2 w-2 rounded-sm bg-amber-400 align-middle" /> 집필 중
            </span>
          </div>

          {current.rounds.map(round => {
            const rows = round.tasks.filter(shown)
            return (
              <section key={round.round ?? 'none'} className="mt-4" aria-label={round.round != null ? `${round.round}차 집필 분량` : '차수 미정'}>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-t border border-gray-300 bg-gray-100 px-3 py-2 text-sm">
                  <span className="font-semibold">{round.round != null ? `${round.round}차 집필 분량` : '차수 미정'}</span>
                  <span className={round.due && daysUntil(round.due, now) < 0 && round.counts.received < round.counts.total ? 'font-semibold text-red-700' : 'text-gray-700'}>
                    {dueText(round.due, now)}
                  </span>
                  <span className="text-gray-700">입고 {round.counts.received} / {round.counts.total}</span>
                  <span className="w-32"><Bar counts={round.counts} /></span>
                  {isEditor && round.round != null && (
                    <label className="ml-auto flex items-center gap-1 text-xs text-gray-600">
                      마감일 바꾸기
                      <input
                        type="date"
                        value={round.due || ''}
                        disabled={busy}
                        onChange={e => changeRoundDue(round, e.target.value)}
                        aria-label={`${round.round}차 마감일`}
                        className="rounded border border-gray-300 px-1 py-0.5"
                      />
                    </label>
                  )}
                </div>
                {!rows.length ? (
                  <p className="border border-t-0 border-gray-300 px-3 py-3 text-sm text-gray-500">이 차수에는 해당하는 작품이 없습니다.</p>
                ) : (
                  <table className="w-full border border-t-0 border-gray-300 text-sm">
                    <thead className="sr-only">
                      <tr><th>순번</th><th>작품</th><th>수록</th><th>저작권·비고</th><th>진행</th><th>관리</th></tr>
                    </thead>
                    <tbody>
                      {rows.map(t => {
                        const snap = t.volume_works?.work_snapshot || {}
                        const title = snap.title || '(작품 없음)'
                        const isEdit = editing?.id === t.id
                        const idx = current.tasks.findIndex(x => x.id === t.id)
                        return (
                          <tr key={t.id} className="border-t border-gray-200 align-top">
                            <td className="w-12 px-3 py-2 text-right tabular-nums text-gray-500">{t.write_order ?? '–'}</td>
                            <td className="px-2 py-2">
                              <span className="font-medium">{title}</span>
                              {snap.author && <span className="text-gray-600"> ({snap.author})</span>}
                              {isOverdue(t, now) && <span className="ml-2 rounded bg-red-100 px-1.5 py-0.5 text-xs font-semibold text-red-800">마감 지남</span>}
                            </td>
                            <td className="w-32 whitespace-nowrap px-2 py-2 text-gray-600">
                              {placeLabel(t)}{snap.genre ? ` · ${snap.genre}` : ''}
                            </td>
                            <td className="w-72 px-2 py-2 text-gray-700">
                              {isEdit ? (
                                <div className="flex flex-col gap-1">
                                  <label className="flex items-center gap-1 text-xs">
                                    <span className="w-10 shrink-0">비고</span>
                                    <input
                                      value={editing.note}
                                      onChange={e => setEditing({ ...editing, note: e.target.value })}
                                      aria-label={`${title} 저작권·비고`}
                                      className="w-full rounded border border-gray-300 px-1 py-0.5"
                                    />
                                  </label>
                                  <div className="flex flex-wrap items-center gap-2 text-xs">
                                    <label className="flex items-center gap-1">
                                      <span className="w-10 shrink-0">차수</span>
                                      <input
                                        type="number" min="1"
                                        value={editing.round}
                                        onChange={e => setEditing({ ...editing, round: e.target.value })}
                                        aria-label={`${title} 차수`}
                                        className="w-14 rounded border border-gray-300 px-1 py-0.5"
                                      />
                                    </label>
                                    <label className="flex items-center gap-1">
                                      마감
                                      <input
                                        type="date"
                                        value={editing.due_date}
                                        onChange={e => setEditing({ ...editing, due_date: e.target.value })}
                                        aria-label={`${title} 마감일`}
                                        className="rounded border border-gray-300 px-1 py-0.5"
                                      />
                                    </label>
                                  </div>
                                  <label className="flex items-center gap-1 text-xs">
                                    <span className="w-10 shrink-0">담당</span>
                                    <select
                                      value={editing.assignee_id}
                                      onChange={e => setEditing({ ...editing, assignee_id: e.target.value })}
                                      aria-label={`${title} 담당 위원`}
                                      className="rounded border border-gray-300 px-1 py-0.5"
                                    >
                                      <option value="">담당 미정</option>
                                      {members.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
                                    </select>
                                  </label>
                                </div>
                              ) : (
                                t.note || <span className="text-gray-400">–</span>
                              )}
                            </td>
                            <td className="w-28 px-2 py-2">
                              <select
                                value={t.status}
                                disabled={busy}
                                onChange={e => changeStatus(t, e.target.value)}
                                aria-label={`${title} 진행 상태`}
                                className={`w-full rounded border px-1 py-0.5 text-sm ${STATUS_TONE[t.status] || ''}`}
                              >
                                {COMMENTARY_STATUSES.map(s => <option key={s} value={s}>{COMMENTARY_STATUS_LABELS[s]}</option>)}
                              </select>
                            </td>
                            {isEditor && (
                              <td className="w-36 whitespace-nowrap px-2 py-2 text-right">
                                {isEdit ? (
                                  <>
                                    <button type="button" disabled={busy} onClick={saveEdit} className="rounded bg-blue-600 px-2 py-0.5 text-xs text-white">저장</button>
                                    <button type="button" onClick={() => setEditing(null)} className="ml-1 rounded border px-2 py-0.5 text-xs">취소</button>
                                  </>
                                ) : (
                                  <>
                                    <button type="button" disabled={busy || idx <= 0} onClick={() => move(t, 'up')} aria-label={`${title} 순서 위로`} className="rounded border px-1.5 py-0.5 text-xs disabled:opacity-30">↑</button>
                                    <button type="button" disabled={busy || idx >= current.tasks.length - 1} onClick={() => move(t, 'down')} aria-label={`${title} 순서 아래로`} className="ml-1 rounded border px-1.5 py-0.5 text-xs disabled:opacity-30">↓</button>
                                    <button
                                      type="button"
                                      onClick={() => setEditing({ id: t.id, round: t.round ?? '', due_date: t.due_date || '', note: t.note || '', assignee_id: t.assignee_id || '' })}
                                      aria-label={`${title} 수정`}
                                      className="ml-1 rounded border px-2 py-0.5 text-xs"
                                    >
                                      수정
                                    </button>
                                  </>
                                )}
                              </td>
                            )}
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                )}
              </section>
            )
          })}
          <p className="mt-4 text-xs text-gray-500">
            진행 상태는 누구나 바꿀 수 있습니다. 순서·차수·마감일·비고는 편집부 담당자만 고칩니다. 차수별 편수는 위원마다 달라도 됩니다.
          </p>
        </>
      )}
    </div>
  )
}
