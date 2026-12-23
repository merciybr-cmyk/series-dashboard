import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'

vi.mock('../board/volumeApi.js', () => ({
  listManuscriptTasks: vi.fn(),
  listMembers: vi.fn(),
  updateTask: vi.fn(),
}))
let currentMember = { id: 'e1', name: '윤보라', role: 'editor' }
vi.mock('../auth/AuthProvider.jsx', () => ({ useAuth: () => ({ member: currentMember }) }))

const api = await import('../board/volumeApi.js')
const { default: CommentaryPage } = await import('../board/CommentaryPage.jsx')
const { ToastProvider } = await import('../components/Toast.jsx')

const MEMBERS = [
  { id: 'e1', name: '윤보라', role: 'editor' },
  { id: 'm1', name: '최홍원', role: 'committee' },
  { id: 'm2', name: '강민규', role: 'committee' },
]
const task = (id, title, over = {}) => ({
  id, task_type: 'commentary', title: '해제 작성', status: 'todo', assignee_id: 'm1',
  write_order: 1, round: 1, due_date: '2099-01-17', note: null,
  volume_works: { id: 'vw' + id, work_snapshot: { title, author: '지은이', genre: '고전운문' }, volumes: { number: 5 }, volume_parts: { number: 3 } },
  ...over,
})
const TASKS = [
  task('a', '가시리', { status: 'review', note: '샘플 집필 완료' }),
  task('b', '오백 년 도읍지를', { write_order: 2 }),
  task('c', '속미인곡', { write_order: 11, round: 2, due_date: '2099-02-19' }),
  task('d', '향수', { assignee_id: 'm2', note: '만료' }),
  { id: 'p1', task_type: 'prologue', title: '프롤로그', status: 'todo', assignee_id: 'm1', due_date: null, volume_id: 'v1', volume: { number: 1, title: '교과서 문학의 첫 장면' }, volume_works: null },
]

beforeEach(() => {
  vi.clearAllMocks()
  currentMember = { id: 'e1', name: '윤보라', role: 'editor' }
  api.listManuscriptTasks.mockResolvedValue(TASKS)
  api.listMembers.mockResolvedValue(MEMBERS)
  api.updateTask.mockResolvedValue({})
})

const renderPage = () => render(<ToastProvider><CommentaryPage /></ToastProvider>)

test('위원 카드와 전체 요약, 차수별 집필 순서를 보여 준다', async () => {
  renderPage()
  await waitFor(() => expect(screen.getByRole('heading', { name: '원고 현황' })).toBeInTheDocument())
  expect(screen.getByText(/해제 4편 · 입고 1편/)).toBeInTheDocument()
  const cards = screen.getByRole('group', { name: '편찬위원 고르기' })
  expect(within(cards).getByRole('button', { name: /최홍원/ })).toHaveTextContent('입고 1 / 3')
  // 이름순 첫 위원(강민규)이 먼저 보인다 — 편집자는 배정된 해제가 없으므로
  expect(screen.getByRole('heading', { name: '강민규 집필 순서' })).toBeInTheDocument()
  expect(screen.getByText('만료')).toBeInTheDocument()

  await userEvent.click(within(cards).getByRole('button', { name: /최홍원/ }))
  const r1 = screen.getByRole('region', { name: '1차 집필 분량' })
  expect(within(r1).getByText('가시리')).toBeInTheDocument()
  expect(within(r1).getByText('샘플 집필 완료')).toBeInTheDocument()
  expect(within(r1).getByText('입고 1 / 2')).toBeInTheDocument()
  expect(within(r1).getByText(/마감 2099-01-17/)).toBeInTheDocument()
  expect(within(screen.getByRole('region', { name: '2차 집필 분량' })).getByText('속미인곡')).toBeInTheDocument()
})

test('위원이 로그인하면 자기 목록이 먼저 보이고, 순서·수정 버튼은 없다', async () => {
  currentMember = { id: 'm1', name: '최홍원', role: 'committee' }
  renderPage()
  await waitFor(() => expect(screen.getByRole('heading', { name: '최홍원 집필 순서' })).toBeInTheDocument())
  expect(screen.queryByRole('button', { name: '가시리 수정' })).not.toBeInTheDocument()
  expect(screen.queryByLabelText('1차 마감일')).not.toBeInTheDocument()
  // 진행 상태는 바꿀 수 있다
  await userEvent.selectOptions(screen.getByRole('combobox', { name: '오백 년 도읍지를 진행 상태' }), 'review')
  expect(api.updateTask).toHaveBeenCalledWith('b', { status: 'review' })
  await waitFor(() => expect(screen.getByRole('button', { name: /최홍원/ })).toHaveTextContent('입고 2 / 3'))
})

test('입고 전만 보기', async () => {
  currentMember = { id: 'm1', name: '최홍원', role: 'committee' }
  renderPage()
  await waitFor(() => screen.getByText('가시리'))
  await userEvent.click(screen.getByRole('button', { name: '입고 전' }))
  expect(screen.queryByText('가시리')).not.toBeInTheDocument()
  expect(screen.getByText('오백 년 도읍지를')).toBeInTheDocument()
})

test('편집자는 순서를 옮길 수 있다 — 차수 경계에서는 이웃 차수로 넘어간다', async () => {
  renderPage()
  await waitFor(() => screen.getByRole('heading', { name: '원고 현황' }))
  await userEvent.click(screen.getByRole('button', { name: /최홍원/ }))
  expect(screen.getByRole('button', { name: '가시리 순서 위로' })).toBeDisabled()
  await userEvent.click(screen.getByRole('button', { name: '속미인곡 순서 위로' }))
  expect(api.updateTask).toHaveBeenCalledWith('c', { write_order: 3, round: 1, due_date: '2099-01-17' })
  expect(api.updateTask).toHaveBeenCalledTimes(1)
  await waitFor(() => expect(within(screen.getByRole('region', { name: '1차 집필 분량' })).getByText('속미인곡')).toBeInTheDocument())
  expect(screen.queryByRole('region', { name: '2차 집필 분량' })).not.toBeInTheDocument()
})

test('권별 프롤로그: 담당 위원과 진행 상태를 보여 주고 바꿀 수 있다', async () => {
  renderPage()
  await waitFor(() => screen.getByRole('heading', { name: '원고 현황' }))
  const sec = screen.getByRole('region', { name: '권별 프롤로그' })
  expect(within(sec).getByText('1권')).toBeInTheDocument()
  expect(within(sec).getByText('최홍원')).toBeInTheDocument()
  expect(screen.getByText(/프롤로그 1편 중 입고 0편/)).toBeInTheDocument()
  await userEvent.selectOptions(within(sec).getByRole('combobox', { name: '1권 프롤로그 진행 상태' }), 'review')
  expect(api.updateTask).toHaveBeenCalledWith('p1', { status: 'review' })
  await waitFor(() => expect(screen.getByText(/프롤로그 1편 중 입고 1편/)).toBeInTheDocument())
  // 프롤로그는 해제 편수에 넣지 않는다
  expect(screen.getByRole('button', { name: /최홍원/ })).toHaveTextContent('입고 1 / 3')
})

test('편집자는 비고·차수·마감일을 고칠 수 있다', async () => {
  renderPage()
  await waitFor(() => screen.getByRole('heading', { name: '원고 현황' }))
  await userEvent.click(screen.getByRole('button', { name: /최홍원/ }))
  await userEvent.click(screen.getByRole('button', { name: '오백 년 도읍지를 수정' }))
  await userEvent.type(screen.getByLabelText('오백 년 도읍지를 저작권·비고'), '만료')
  await userEvent.clear(screen.getByLabelText('오백 년 도읍지를 차수'))
  await userEvent.type(screen.getByLabelText('오백 년 도읍지를 차수'), '3')
  await userEvent.click(screen.getByRole('button', { name: '저장' }))
  expect(api.updateTask).toHaveBeenCalledWith('b', { round: 3, due_date: '2099-01-17', note: '만료', assignee_id: 'm1' })
  await waitFor(() => expect(screen.getByRole('region', { name: '3차 집필 분량' })).toBeInTheDocument())
})

test('불러오지 못하면 다시 시도 단추를 보여 준다', async () => {
  api.listManuscriptTasks.mockRejectedValue(new Error('boom'))
  renderPage()
  await waitFor(() => expect(screen.getByText(/불러오지 못했습니다: boom/)).toBeInTheDocument())
  expect(screen.getByRole('button', { name: '다시 시도' })).toBeInTheDocument()
})
