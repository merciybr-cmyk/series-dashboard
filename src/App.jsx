import { useEffect, useState } from 'react'
import { createHashRouter, RouterProvider } from 'react-router-dom'
import { AuthProvider, useAuth } from './auth/AuthProvider.jsx'
import { ToastProvider } from './components/Toast.jsx'
import RequireAuth from './components/RequireAuth.jsx'
import AppLayout from './components/AppLayout.jsx'
import LoginPage from './pages/LoginPage.jsx'
import HomePage from './pages/HomePage.jsx'
import VolumesPage from './board/VolumesPage.jsx'
import VolumeBoardPage from './board/VolumeBoardPage.jsx'
import ComparePage from './board/ComparePage.jsx'
import GenrePicksPage from './board/GenrePicksPage.jsx'
import SchedulePage from './board/SchedulePage.jsx'
import LibraryPage from './board/LibraryPage.jsx'
import AutoPlacePage from './board/AutoPlacePage.jsx'
import CommentaryPage from './board/CommentaryPage.jsx'

// 초대·매직링크의 #access_token=... 해시는 라우터가 모르는 경로다.
// supabase가 세션 처리를 마치면(loading 종료) 홈으로 보낸다 — 빈 화면 방지.
function AuthCallback() {
  const { loading } = useAuth()
  useEffect(() => {
    if (!loading) window.location.hash = '#/'
  }, [loading])
  return <p className="p-8 text-gray-500">로그인 처리 중…</p>
}

// 2026-10-02: 권별 비교 편집 중 나가기 방지(useBlocker)에 데이터 라우터가 필요해 HashRouter에서 전환.
// 경로·인증 감싸기·캐치올(AuthCallback) 동작은 그대로.
// 라우터는 모듈 로드 때가 아니라 마운트 때(마운트당 한 번, useState) 만든다 — 테스트가 App을 임포트한 뒤 location.hash를 설정하기 때문.
function createAppRouter() {
  return createHashRouter([
    { path: '/login', element: <LoginPage /> },
    {
      element: (
        <RequireAuth>
          <AppLayout />
        </RequireAuth>
      ),
      children: [
        { path: '/', element: <HomePage /> },
        { path: '/picks', element: <GenrePicksPage /> },
        { path: '/volumes', element: <VolumesPage /> },
        { path: '/volumes/:id', element: <VolumeBoardPage /> },
        { path: '/compare', element: <ComparePage /> },
        { path: '/auto-place', element: <AutoPlacePage /> },
        { path: '/manuscripts', element: <CommentaryPage /> },
        { path: '/schedule', element: <SchedulePage /> },
        { path: '/library', element: <LibraryPage /> },
      ],
    },
    { path: '*', element: <AuthCallback /> },
  ])
}

export default function App() {
  const [router] = useState(() => createAppRouter())
  return (
    <AuthProvider>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </AuthProvider>
  )
}
