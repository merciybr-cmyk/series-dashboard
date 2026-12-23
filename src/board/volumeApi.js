// 권 보드의 모든 Supabase 호출. UI는 이 모듈만 통해 서버와 대화한다.
import { supabase } from '../lib/supabaseClient'
import { keyOf, snapshotOf } from '../works/workKey.js'
import { getWorks } from '../works/useWorksData.js'
import { buildSheetIndex, freshenRows } from '../works/freshSnapshot.js'

function unwrap({ data, error }) {
  if (error) throw new Error(error.message)
  return data
}

// ---------- 저장된 snapshot → 지금 시트 값 (2026-10-25) ----------
// 시트 인덱스·registry는 세션당 한 번. 시트를 못 불러오면 캐시하지 않고 저장된 값 그대로 돌려준다.
let freshCtx = null
export function _resetFreshCache() { // 테스트 전용
  freshCtx = null
}

function loadFreshCtx() {
  freshCtx = freshCtx || (async () => {
    const works = await getWorks()
    const registry = await listRegistry()
    return { index: buildSheetIndex(works), registryById: new Map(registry.map(r => [r.work_id, r])) }
  })().catch(() => {
    freshCtx = null
    return null
  })
  return freshCtx
}

async function freshen(rows) {
  const ctx = await loadFreshCtx()
  return ctx ? freshenRows(rows, ctx.registryById, ctx.index) : rows
}

async function freshenOne(row) {
  return (await freshen([row]))[0]
}

// Supabase(PostgREST)는 한 번에 최대 1000행만 돌려준다 — 끝까지 나눠 받는다.
// build는 매번 새 쿼리를 만들어야 하고, 페이지 경계가 흔들리지 않게 고유 열로 정렬해야 한다.
const PAGE_SIZE = 1000
async function selectAll(build) {
  const rows = []
  for (let from = 0; ; from += PAGE_SIZE) {
    const chunk = unwrap(await build().range(from, from + PAGE_SIZE - 1))
    rows.push(...chunk)
    if (chunk.length < PAGE_SIZE) return rows
  }
}

// ---------- volumes ----------

export async function listVolumes() {
  return unwrap(await supabase.from('volumes').select('*').order('number'))
}

export async function createVolume({ number, title }) {
  return unwrap(await supabase.from('volumes').insert({ number, title }).select().single())
}

export async function updateVolume(id, patch) {
  return unwrap(await supabase.from('volumes').update(patch).eq('id', id).select().single())
}

export async function deleteVolume(id) {
  unwrap(await supabase.from('volumes').delete().eq('id', id))
}

// ---------- 보드 로드 ----------

export async function getBoard(volumeId) {
  const volume = unwrap(await supabase.from('volumes').select('*').eq('id', volumeId).single())
  const parts = unwrap(
    await supabase.from('volume_parts').select('*').eq('volume_id', volumeId).order('number'),
  )
  const works = await freshen(unwrap(
    await supabase.from('volume_works').select('*').eq('volume_id', volumeId).order('sort_order'),
  ))
  const ids = works.map(w => w.id)
  const tasks = ids.length
    ? unwrap(await supabase.from('work_tasks').select('*').in('volume_work_id', ids).order('sort_order'))
    : []
  return { volume, parts, works, tasks }
}

// 중복 수록 뱃지용: 전체 권의 수록 현황 (권 번호 포함)
export async function listAllVolumeWorks() {
  return freshen(await selectAll(() => supabase.from('volume_works')
    .select('id, volume_id, work_id, part_id, sort_order, selection_status, work_snapshot, volumes(number, title)')
    .order('id')))
}

// ---------- works_registry ----------

// 2026-09-28: 레지스트리가 1000행을 넘어(1102) 뒤쪽 작품이 화면에서 빠지던 문제 — 나눠 받는다
export async function listRegistry() {
  return selectAll(() => supabase.from('works_registry').select('*').order('work_id'))
}

// 맵에서 찾으면 기존 ID. 없으면 insert — 동시 등록 경합(23505)이면 재조회.
export async function ensureWorkId(work, curricula, registryMap) {
  const existing = registryMap.get(keyOf(work['작품명'], work._authorBase))
  if (existing) return existing

  const row = {
    title: work['작품명'],
    author_base: work._authorBase,
    snapshot: snapshotOf(work, curricula),
  }
  const { data, error } = await supabase.from('works_registry').insert(row).select('work_id').single()
  if (!error) return data.work_id
  if (error.code === '23505') {
    const again = unwrap(
      await supabase.from('works_registry').select('work_id')
        .eq('title', row.title).eq('author_base', row.author_base).single(),
    )
    return again.work_id
  }
  throw new Error(error.message)
}

// ---------- volume_parts (부) ----------

export async function createPart(volumeId, number, title = null) {
  return unwrap(
    await supabase.from('volume_parts')
      .insert({ volume_id: volumeId, number, title, sort_order: number * 10 })
      .select().single(),
  )
}

export async function updatePart(id, patch) {
  return unwrap(await supabase.from('volume_parts').update(patch).eq('id', id).select().single())
}

export async function deletePart(id) {
  unwrap(await supabase.from('volume_parts').delete().eq('id', id))
}

export async function listAllParts() {
  return unwrap(await supabase.from('volume_parts').select('*').order('number'))
}

// ---------- volume_works ----------

export async function addWorkToVolume({ volumeId, work, curricula, registryMap, sortOrder, partId }) {
  const workId = await ensureWorkId(work, curricula, registryMap)
  const { data, error } = await supabase.from('volume_works').insert({
    volume_id: volumeId,
    work_id: workId,
    work_snapshot: snapshotOf(work, curricula),
    sort_order: sortOrder,
    part_id: partId ?? null,
  }).select().single()
  if (error) {
    if (error.code === '23505') throw new Error('이미 이 권에 있는 작품입니다')
    throw new Error(error.message)
  }
  return data
}

export async function updateVolumeWork(id, patch) {
  return freshenOne(unwrap(await supabase.from('volume_works').update(patch).eq('id', id).select().single()))
}

export async function deleteVolumeWork(id) {
  unwrap(await supabase.from('volume_works').delete().eq('id', id))
}

export async function applySortSwap(pairs) {
  for (const { id, sort_order } of pairs) {
    unwrap(await supabase.from('volume_works').update({ sort_order }).eq('id', id).select().single())
  }
}

// ---------- work_tasks ----------

export async function addTasks(volumeWorkId, items) {
  return unwrap(
    await supabase.from('work_tasks')
      .insert(items.map(it => ({ ...it, volume_work_id: volumeWorkId })))
      .select(),
  )
}

export async function updateTask(id, patch) {
  return unwrap(await supabase.from('work_tasks').update(patch).eq('id', id).select().single())
}

export async function deleteTask(id) {
  unwrap(await supabase.from('work_tasks').delete().eq('id', id))
}

// ---------- work_comments (검토 의견) ----------

export async function listComments(volumeWorkId) {
  return unwrap(
    await supabase.from('work_comments').select('*')
      .eq('volume_work_id', volumeWorkId).order('created_at'),
  )
}

export async function addComment(volumeWorkId, body) {
  return unwrap(
    await supabase.from('work_comments')
      .insert({ volume_work_id: volumeWorkId, body })
      .select().single(),
  )
}

export async function deleteComment(id) {
  unwrap(await supabase.from('work_comments').delete().eq('id', id))
}

// ---------- 전역 조회 (홈 화면) ----------

export async function listAllTasks() {
  return freshen(unwrap(
    await supabase.from('work_tasks')
      .select('*, volume_works(id, volume_id, work_id, selection_status, work_snapshot, volumes(number, title))'),
  ))
}

// 원고 현황 (2026-12-23): 해제(작품 단위)와 프롤로그(권 단위) 업무. 해제는 작품의 권·부, 프롤로그는 권과 함께
export async function listManuscriptTasks() {
  return freshen(await selectAll(() => supabase.from('work_tasks')
    .select('*, volume:volumes(number, title), volume_works(id, volume_id, part_id, work_id, selection_status, work_snapshot, volumes(number, title), volume_parts(number, title))')
    .in('task_type', ['commentary', 'prologue'])
    .order('id')))
}

export async function listAllFiles() {
  return unwrap(
    await supabase.from('files').select('id, volume_work_id, kind, name')
      .not('volume_work_id', 'is', null),
  )
}

export async function listActivity(limit = 20) {
  return unwrap(
    await supabase.from('activity_log').select('*').order('id', { ascending: false }).limit(limit),
  )
}

// ---------- files (작품 자료 — 설계 §5.1) ----------

const BUCKET = 'attachments'

export async function listFiles(volumeWorkId) {
  return unwrap(
    await supabase.from('files').select('*')
      .eq('volume_work_id', volumeWorkId).order('created_at'),
  )
}

export async function uploadFile(volumeWorkId, file) {
  // 스토리지 키는 ASCII만 허용 — 한글 파일명은 키에서 치환하고 원본명은 files.name에 보존
  const safeName = file.name.replace(/[^\w.-]+/g, '_')
  const path = `${volumeWorkId}/${Date.now()}_${safeName}`
  const { error } = await supabase.storage.from(BUCKET).upload(path, file)
  if (error) throw new Error(error.message)
  return unwrap(
    await supabase.from('files')
      .insert({ name: file.name, volume_work_id: volumeWorkId, kind: 'upload', storage_path: path })
      .select().single(),
  )
}

export async function addFileLink(volumeWorkId, name, url) {
  if (!/^https?:\/\//i.test(url)) throw new Error('링크는 http:// 또는 https:// 로 시작해야 합니다')
  return unwrap(
    await supabase.from('files')
      .insert({ name, volume_work_id: volumeWorkId, kind: 'link', url })
      .select().single(),
  )
}

export async function deleteFile(fileRow) {
  if (fileRow.kind === 'upload' && fileRow.storage_path) {
    await supabase.storage.from(BUCKET).remove([fileRow.storage_path])
  }
  unwrap(await supabase.from('files').delete().eq('id', fileRow.id))
}

export async function getFileUrl(storagePath, downloadName) {
  const { data, error } = await supabase.storage.from(BUCKET)
    .createSignedUrl(storagePath, 3600, downloadName ? { download: downloadName } : undefined)
  if (error) throw new Error(error.message)
  return data.signedUrl
}

// 자료실: volume_work_id 없는 행. 회의록 등 소용량만 업로드, 대용량은 클라우드 링크 정책.
export async function listLibraryFiles() {
  return unwrap(
    await supabase.from('files').select('*')
      .is('volume_work_id', null)
      .order('created_at', { ascending: false }),
  )
}

export async function uploadLibraryFile(file, volumeId = null) {
  const safeName = file.name.replace(/[^\w.-]+/g, '_')
  const path = `library/${Date.now()}_${safeName}`
  const { error } = await supabase.storage.from(BUCKET).upload(path, file)
  if (error) throw new Error(error.message)
  return unwrap(
    await supabase.from('files')
      .insert({ name: file.name, kind: 'upload', storage_path: path, volume_id: volumeId ?? null })
      .select().single(),
  )
}

export async function addLibraryLink(name, url, volumeId = null) {
  if (!/^https?:\/\//i.test(url)) throw new Error('링크는 http:// 또는 https:// 로 시작해야 합니다')
  return unwrap(
    await supabase.from('files')
      .insert({ name, kind: 'link', url, volume_id: volumeId ?? null })
      .select().single(),
  )
}

// ---------- genre_picks (갈래별 후보 — 권 배치 전 롱리스트) ----------

export async function listPicks() {
  return freshen(await selectAll(() => supabase.from('genre_picks').select('*').order('created_at').order('id')))
}

export async function addPick({ work, curricula, registryMap }) {
  const workId = await ensureWorkId(work, curricula, registryMap)
  const { data, error } = await supabase.from('genre_picks')
    .insert({ work_id: workId, work_snapshot: snapshotOf(work, curricula) })
    .select().single()
  if (error) {
    if (error.code === '23505') throw new Error('이미 후보 목록에 있는 작품입니다')
    throw new Error(error.message)
  }
  return data
}

export async function deletePick(id) {
  unwrap(await supabase.from('genre_picks').delete().eq('id', id))
}

// ---------- schedules (일정 — 회의·마감, 2026-08-26 결정) ----------

export async function listSchedules() {
  return unwrap(await supabase.from('schedules').select('*').order('due_date'))
}

export async function createSchedule({ title, kind, due_date, volume_id = null, attendee_ids = [], color = null }) {
  return unwrap(
    await supabase.from('schedules')
      .insert({ title, kind, due_date, volume_id, attendee_ids, color })
      .select().single(),
  )
}

export async function updateSchedule(id, patch) {
  return unwrap(await supabase.from('schedules').update(patch).eq('id', id).select().single())
}

export async function deleteSchedule(id) {
  unwrap(await supabase.from('schedules').delete().eq('id', id))
}

// ---------- 기타 ----------

export async function listMembers() {
  return unwrap(await supabase.from('members').select('id, name, role, affiliation').order('name'))
}

export async function listActivityFor(recordIds) {
  if (!recordIds.length) return []
  return unwrap(
    await supabase.from('activity_log').select('*')
      .in('record_id', recordIds).order('id', { ascending: false }).limit(5),
  )
}

// ---------- Realtime (설계 §7) ----------

export function subscribeBoard(onChange) {
  const ch = supabase.channel('board-changes')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'volume_parts' }, onChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'volume_works' }, onChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'work_tasks' }, onChange)
    .subscribe()
  return () => supabase.removeChannel(ch)
}

// ---------- 자동 배치 (5단계, 설계 2026-09-28) ----------

// phase5.sql 미실행(컬럼·테이블 없음) 오류인가
export function isMissingSchemaError(err) {
  return /placement_batches|placement_batch_id|concept_volume_ids|curricula|schema cache|does not exist/i
    .test(err?.message || '')
}

export async function updatePickConcept(id, conceptVolumeIds) {
  return unwrap(
    await supabase.from('genre_picks').update({ concept_volume_ids: conceptVolumeIds })
      .eq('id', id).select().single(),
  )
}

export async function listPlacementBatches() {
  return unwrap(await supabase.from('placement_batches').select('*').order('created_at', { ascending: false }))
}

export async function createPlacementBatch(genre) {
  return unwrap(await supabase.from('placement_batches').insert({ genre }).select().single())
}

export async function updatePlacementBatch(id, patch) {
  return unwrap(await supabase.from('placement_batches').update(patch).eq('id', id).select().single())
}

// 자동 배치 1편 추가. 같은 권에 이미 있으면(23505) null — 호출 측이 '건너뜀'으로 처리
// selectionStatus를 주지 않으면 DB 기본값(후보) — 권별 비교에서 상태를 골라 넣을 때만 준다 (compare-status)
export async function insertPlacedWork({ volumeId, workId, workSnapshot, partId, batchId, sortOrder, selectionStatus }) {
  const { data, error } = await supabase.from('volume_works').insert({
    volume_id: volumeId,
    work_id: workId,
    work_snapshot: workSnapshot,
    part_id: partId ?? null,
    placement_batch_id: batchId,
    sort_order: sortOrder,
    ...(selectionStatus ? { selection_status: selectionStatus } : {}),
  }).select().single()
  if (error) {
    if (error.code === '23505') return null
    throw new Error(error.message)
  }
  return data
}

export async function listBatchWorks(batchId) {
  return freshen(unwrap(
    await supabase.from('volume_works')
      .select('id, volume_id, work_id, part_id, selection_status, work_snapshot, volumes(number)')
      .eq('placement_batch_id', batchId),
  ))
}

// 되돌리기 판정용: 행들에 딸린 업무·의견·자료의 volume_work_id
export async function listAttachmentRefs(volumeWorkIds) {
  if (!volumeWorkIds.length) return { tasks: [], comments: [], files: [] }
  const [t, c, f] = await Promise.all([
    supabase.from('work_tasks').select('volume_work_id').in('volume_work_id', volumeWorkIds),
    supabase.from('work_comments').select('volume_work_id').in('volume_work_id', volumeWorkIds),
    supabase.from('files').select('volume_work_id').in('volume_work_id', volumeWorkIds),
  ])
  return {
    tasks: unwrap(t).map(r => r.volume_work_id),
    comments: unwrap(c).map(r => r.volume_work_id),
    files: unwrap(f).map(r => r.volume_work_id),
  }
}

export async function deleteVolumeWorks(ids) {
  if (!ids.length) return
  unwrap(await supabase.from('volume_works').delete().in('id', ids))
}

// 주어진 부 중 아직 작품이 남아 있는 부의 id
export async function listNonEmptyPartIds(partIds) {
  if (!partIds.length) return []
  const rows = unwrap(await supabase.from('volume_works').select('part_id').in('part_id', partIds))
  return [...new Set(rows.map(r => r.part_id))]
}
