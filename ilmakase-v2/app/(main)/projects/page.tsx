'use client'

import { useState, useEffect, useCallback, useMemo, useRef, Suspense } from 'react'
import {
  DndContext,
  closestCenter,
  PointerSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
  arrayMove,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useProjects, type Project } from '@/hooks/useProjects'
import { useProjectWorkLogs, type ProjectWithWorkLogs } from '@/hooks/useProjectWorkLogs'
import { useProjectFolders, type ProjectFolder } from '@/hooks/useProjectFolders'
import { useAuth } from '@/hooks/useAuth'
import { useIsMobile } from '@/hooks/useIsMobile'
import { createClient } from '@/lib/supabase/client'
import { dataCache, cacheKeys } from '@/lib/cache'
import { parseAllTasks, formatProjectLine } from '@/lib/parser'
import type { WorkLog } from '@/lib/mappers'
import { useRouter, useSearchParams } from 'next/navigation'
import { Button, Card, CardContent, Input, MobileBottomNav, DesktopTabs } from '@/components/UI'
import { ProjectDetailModal, ProjectDetailPanel } from '@/components/Project'
import { useToast } from '@/contexts/ToastContext'
import { useConfirm } from '@/contexts/ConfirmContext'

// ─── 아이콘 ────────────────────────────────────────────────────────────────

function GripIcon() {
  return (
    <svg className="w-3 h-3" viewBox="0 0 16 16" fill="currentColor">
      <circle cx="5" cy="4" r="1.1" /><circle cx="5" cy="8" r="1.1" /><circle cx="5" cy="12" r="1.1" />
      <circle cx="11" cy="4" r="1.1" /><circle cx="11" cy="8" r="1.1" /><circle cx="11" cy="12" r="1.1" />
    </svg>
  )
}

function ChevronIcon({ open }: { open: boolean }) {
  return (
    <svg className={`w-3 h-3 transition-transform ${open ? '' : '-rotate-90'}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
    </svg>
  )
}

function DotsIcon() {
  return (
    <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor">
      <circle cx="12" cy="5" r="1.5" /><circle cx="12" cy="12" r="1.5" /><circle cx="12" cy="19" r="1.5" />
    </svg>
  )
}

// ─── Sortable 래퍼 ──────────────────────────────────────────────────────────

function SortableProjectItem({
  id,
  children,
}: {
  id: string
  children: (dragHandleProps: React.HTMLAttributes<HTMLElement>) => React.ReactNode
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id })
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.4 : 1 }}
    >
      {children({ ...attributes, ...listeners })}
    </div>
  )
}

// ─── 메인 ──────────────────────────────────────────────────────────────────

function ProjectsPageInner() {
  const { user } = useAuth()
  const router = useRouter()
  const searchParams = useSearchParams()
  const projectParam = searchParams.get('project')
  const isMobile = useIsMobile()
  const isGuest = !user
  const { toast } = useToast()
  const { confirm } = useConfirm()

  const { updateProject, createProject, deleteProject } = useProjects()
  const { projectWorkLogs, loading, initialLoadDone, updateWorkLog, deleteWorkLog, reload } = useProjectWorkLogs()
  const { folders, createFolder, renameFolder, deleteFolder, moveFolder } = useProjectFolders()

  // 선택/편집 상태
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null)
  const [editingProject, setEditingProject] = useState<Project | null>(null)

  // 새 프로젝트 폼
  const [showNewProject, setShowNewProject] = useState(false)
  const [newProjectName, setNewProjectName] = useState('')
  const [creating, setCreating] = useState(false)

  // 새 폴더 폼
  const [showNewFolder, setShowNewFolder] = useState(false)
  const [newFolderName, setNewFolderName] = useState('')
  const [creatingFolder, setCreatingFolder] = useState(false)

  // 폴더 인라인 이름 변경
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null)
  const [renamingFolderName, setRenamingFolderName] = useState('')

  // 폴더 접힘 상태
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(new Set())

  // 컨텍스트 메뉴 (폴더 ⋯ / 프로젝트 ⋯)
  const [folderMenuId, setFolderMenuId] = useState<string | null>(null)
  const [projectMenuId, setProjectMenuId] = useState<string | null>(null)

  // 프로젝트 순서 (localStorage)
  const [projectOrder, setProjectOrder] = useState<Record<string, number>>({})

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )

  // 순서 로드
  useEffect(() => {
    if (!user) return
    const saved = localStorage.getItem(`project_order_${user.id}`)
    if (saved) { try { setProjectOrder(JSON.parse(saved)) } catch { /* ignore */ } }
  }, [user])

  // 메뉴 외부 클릭 닫기
  useEffect(() => {
    if (!folderMenuId && !projectMenuId) return
    const handler = () => { setFolderMenuId(null); setProjectMenuId(null) }
    document.addEventListener('click', handler)
    return () => document.removeEventListener('click', handler)
  }, [folderMenuId, projectMenuId])

  // URL query param 자동 선택
  useEffect(() => {
    if (!projectParam || !initialLoadDone || selectedProjectId) return
    const group = projectWorkLogs.find(g => g.project?.name === projectParam)
    if (group?.project) setSelectedProjectId(group.project.id)
  }, [projectParam, initialLoadDone, projectWorkLogs, selectedProjectId])

  // 첫 프로젝트 자동 선택 (데스크톱)
  if (!selectedProjectId && !isMobile && projectWorkLogs.length > 0 && initialLoadDone) {
    const first = projectWorkLogs.find(g => g.project !== null)
    if (first?.project) setTimeout(() => setSelectedProjectId(first.project!.id), 0)
  }

  // ─── 폴더별 그룹핑 ────────────────────────────────────────────────────────

  const projectsByFolderId = useMemo(() => {
    const map = new Map<string | null, ProjectWithWorkLogs[]>()
    // 모든 폴더 초기화 (빈 폴더도 표시)
    for (const f of folders) map.set(f.id, [])
    map.set(null, [])

    for (const group of projectWorkLogs) {
      if (!group.project) continue // 미분류 work_logs는 별도 처리
      const folderId = group.project.folder_id || null
      if (!map.has(folderId)) map.set(null, []) // 삭제된 폴더 safety
      map.get(folderId)!.push(group)
    }
    return map
  }, [folders, projectWorkLogs])

  // ─── 순서 정렬 ────────────────────────────────────────────────────────────

  const sortByOrder = useCallback((items: ProjectWithWorkLogs[]) => {
    return [...items].sort((a, b) => {
      const idA = a.project?.id || '__uncategorized__'
      const idB = b.project?.id || '__uncategorized__'
      return (projectOrder[idA] ?? Infinity) - (projectOrder[idB] ?? Infinity)
    })
  }, [projectOrder])

  const handleDragEnd = useCallback((event: DragEndEvent, section: ProjectWithWorkLogs[]) => {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const ids = section.map(g => g.project?.id || '__uncategorized__')
    const oldIdx = ids.indexOf(active.id as string)
    const newIdx = ids.indexOf(over.id as string)
    if (oldIdx === -1 || newIdx === -1) return
    const newIds = arrayMove(ids, oldIdx, newIdx)
    const newOrder = { ...projectOrder }
    newIds.forEach((id, i) => { newOrder[id] = i })
    setProjectOrder(newOrder)
    if (user) localStorage.setItem(`project_order_${user.id}`, JSON.stringify(newOrder))
  }, [projectOrder, user])

  // ─── 프로젝트 폴더 이동 ───────────────────────────────────────────────────

  const handleMoveToFolder = useCallback(async (projectId: string, folderId: string | null) => {
    try {
      await updateProject(projectId, { folder_id: folderId } as Partial<Project>)
      reload()
    } catch {
      toast.error('이동에 실패했습니다.')
    }
    setProjectMenuId(null)
  }, [updateProject, reload, toast])

  // ─── 프로젝트 CRUD ────────────────────────────────────────────────────────

  const requireLogin = async () => {
    if (isGuest) {
      const ok = await confirm({ message: '이 기능을 사용하려면 로그인이 필요합니다.\n로그인 페이지로 이동할까요?', confirmLabel: '로그인' })
      if (ok) router.push('/login')
      return true
    }
    return false
  }

  const handleCreateProject = async () => {
    if (await requireLogin()) return
    if (!newProjectName.trim()) return
    try {
      setCreating(true)
      await createProject(newProjectName.trim())
      setNewProjectName('')
      setShowNewProject(false)
      reload()
    } catch { toast.error('프로젝트 생성에 실패했습니다.') }
    finally { setCreating(false) }
  }

  const handleToggleProjectStatus = async (project: Project) => {
    const isCompleting = project.status !== '완료'
    const ok = await confirm({
      message: isCompleting ? '이 프로젝트를 완료 처리하시겠습니까?' : '이 프로젝트를 진행 중으로 되돌리시겠습니까?',
      confirmLabel: isCompleting ? '완료 처리' : '진행 중으로 변경',
    })
    if (!ok) return
    try {
      await updateProject(project.id, {
        status: isCompleting ? '완료' : '진행중',
        end_date: isCompleting ? new Date().toISOString().split('T')[0] : null,
      })
      reload()
    } catch { toast.error('상태 변경에 실패했습니다.') }
  }

  const handleDeleteProject = async (project: Project) => {
    const taskCount = projectWorkLogs.find(g => g.project?.id === project.id)?.workLogs.length || 0
    const ok = await confirm({
      message: taskCount > 0
        ? `이 프로젝트에 업무 ${taskCount}개가 연결되어 있습니다.\n프로젝트만 삭제되고 업무 기록은 유지됩니다.\n삭제하시겠습니까?`
        : '이 프로젝트를 삭제하시겠습니까?',
      variant: 'danger', confirmLabel: '삭제',
    })
    if (!ok) return
    try {
      await deleteProject(project.id)
      setSelectedProjectId(null)
      reload()
    } catch { toast.error('삭제에 실패했습니다.') }
  }

  const handleSaveProject = async (updates: Partial<Project>) => {
    if (!editingProject) return
    await updateProject(editingProject.id, updates)
    reload()
  }

  // ─── 폴더 CRUD ────────────────────────────────────────────────────────────

  const handleCreateFolder = async () => {
    if (!newFolderName.trim()) return
    try {
      setCreatingFolder(true)
      await createFolder(newFolderName.trim())
      setNewFolderName('')
      setShowNewFolder(false)
    } catch { toast.error('폴더 생성에 실패했습니다.') }
    finally { setCreatingFolder(false) }
  }

  const handleRenameFolder = async (id: string) => {
    if (!renamingFolderName.trim()) { setRenamingFolderId(null); return }
    try {
      await renameFolder(id, renamingFolderName.trim())
    } catch { toast.error('이름 변경에 실패했습니다.') }
    setRenamingFolderId(null)
    setRenamingFolderName('')
  }

  const handleDeleteFolder = async (id: string) => {
    const projectCount = (projectsByFolderId.get(id) || []).length
    const ok = await confirm({
      message: projectCount > 0
        ? `폴더 안의 프로젝트 ${projectCount}개는 '폴더 없음'으로 이동됩니다.\n폴더를 삭제하시겠습니까?`
        : '폴더를 삭제하시겠습니까?',
      variant: 'danger', confirmLabel: '삭제',
    })
    if (!ok) return
    try {
      await deleteFolder(id)
      reload()
    } catch { toast.error('폴더 삭제에 실패했습니다.') }
    setFolderMenuId(null)
  }

  // ─── 업무 이동 ────────────────────────────────────────────────────────────

  const handleMoveWorkLog = async (wl: WorkLog, newDate: string) => {
    if (!user) return
    const supabase = createClient()
    const oldDate = wl.workDate
    await updateWorkLog(wl.id, { workDate: newDate })
    const { data: sourceLog } = await supabase.from('daily_logs').select('*').eq('user_id', user.id).eq('log_date', oldDate).maybeSingle()
    if (sourceLog?.raw_content) {
      const parsed = parseAllTasks(sourceLog.raw_content)
      const match = parsed.find(t => t.content === wl.content)
      if (match !== undefined) {
        const newLines = sourceLog.raw_content.split('\n').filter((_, i) => i !== match.lineIndex)
        await supabase.from('daily_logs').update({ raw_content: newLines.join('\n') }).eq('id', sourceLog.id)
      }
    }
    const taskLine = formatProjectLine(wl.keywords[0] || '미분류', wl.content)
    const { data: targetLog } = await supabase.from('daily_logs').select('*').eq('user_id', user.id).eq('log_date', newDate).maybeSingle()
    if (targetLog) {
      await supabase.from('daily_logs').update({ raw_content: targetLog.raw_content ? targetLog.raw_content + '\n' + taskLine : taskLine }).eq('id', targetLog.id)
    } else {
      await supabase.from('daily_logs').insert({ user_id: user.id, log_date: newDate, raw_content: taskLine })
    }
    dataCache.invalidate(cacheKeys.workLogs(user.id, oldDate))
    dataCache.invalidate(cacheKeys.workLogs(user.id, newDate))
    dataCache.invalidate(cacheKeys.dailyLog(user.id, oldDate))
    dataCache.invalidate(cacheKeys.dailyLog(user.id, newDate))
    dataCache.invalidatePattern('incomplete')
    dataCache.invalidatePattern('weeklyStats')
    dataCache.invalidate(cacheKeys.projectWorkLogs(user.id))
    reload()
  }

  // ─── 렌더: 프로젝트 아이템 ────────────────────────────────────────────────

  const renderProjectItem = (
    g: ProjectWithWorkLogs,
    dragHandleProps: React.HTMLAttributes<HTMLElement>
  ) => {
    const id = g.project?.id || '__uncategorized__'
    const isSelected = selectedProjectId === id
    const name = g.project?.name || '미분류'
    const currentFolderId = g.project?.folder_id || null

    return (
      <div className="relative group/proj">
        <button
          onClick={() => setSelectedProjectId(id)}
          className={`w-full text-left pl-2 pr-2 py-2.5 transition-colors flex items-center gap-1.5 ${
            isSelected ? 'bg-primary-50 border-r-2 border-primary-500' : 'hover:bg-gray-50'
          }`}
        >
          {/* 드래그 핸들 */}
          <span
            {...dragHandleProps}
            onClick={e => e.stopPropagation()}
            className="text-gray-200 hover:text-gray-400 cursor-grab active:cursor-grabbing flex-shrink-0 touch-none p-0.5"
          >
            <GripIcon />
          </span>

          {/* 내용 */}
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between mb-0.5">
              <span className={`text-sm font-medium truncate ${isSelected ? 'text-primary-700' : 'text-gray-800'}`}>
                {name}
              </span>
              <div className="flex items-center gap-1 flex-shrink-0 ml-1">
                {g.stats.overdueCount > 0 && (
                  <span className="text-[10px] bg-red-100 text-red-600 px-1 py-0.5 rounded font-medium">
                    D지남 {g.stats.overdueCount}
                  </span>
                )}
                {g.project?.status === '완료' && (
                  <span className="text-[10px] bg-emerald-100 text-emerald-600 px-1 py-0.5 rounded">완료</span>
                )}
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <div className="flex-1 h-1 bg-gray-100 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${isSelected ? 'bg-primary-500' : 'bg-gray-300'}`}
                  style={{ width: `${g.stats.completionRate}%` }}
                />
              </div>
              <span className="text-[10px] text-gray-400 flex-shrink-0">{g.stats.completedTasks}/{g.stats.totalTasks}</span>
            </div>
          </div>
        </button>

        {/* 프로젝트 ⋯ 메뉴 버튼 */}
        {g.project && (
          <div className="absolute right-2 top-1/2 -translate-y-1/2 opacity-0 group-hover/proj:opacity-100 transition-opacity">
            <button
              onClick={(e) => { e.stopPropagation(); setProjectMenuId(projectMenuId === id ? null : id) }}
              className="p-1 rounded-md hover:bg-gray-100 text-gray-300 hover:text-gray-500"
            >
              <DotsIcon />
            </button>
          </div>
        )}

        {/* 프로젝트 ⋯ 드롭다운 — 폴더로 이동 */}
        {projectMenuId === id && g.project && (
          <div
            className="absolute right-0 top-full mt-0.5 bg-white border border-gray-200 rounded-xl shadow-lg z-50 min-w-[180px] overflow-hidden py-1"
            onClick={e => e.stopPropagation()}
          >
            <div className="px-3 py-1.5 text-[10px] font-semibold text-gray-400 uppercase tracking-wider">폴더로 이동</div>
            {/* 폴더 없음 */}
            <button
              onClick={() => handleMoveToFolder(g.project!.id, null)}
              className={`w-full text-left px-3 py-2 text-sm flex items-center gap-2 transition-colors ${
                currentFolderId === null ? 'text-primary-600 bg-primary-50' : 'text-gray-700 hover:bg-gray-50'
              }`}
            >
              <span className="text-base">📄</span>
              <span>폴더 없음</span>
              {currentFolderId === null && <span className="ml-auto text-primary-500 text-xs">✓</span>}
            </button>
            {/* 각 폴더 */}
            {folders.map(f => (
              <button
                key={f.id}
                onClick={() => handleMoveToFolder(g.project!.id, f.id)}
                className={`w-full text-left px-3 py-2 text-sm flex items-center gap-2 transition-colors ${
                  currentFolderId === f.id ? 'text-primary-600 bg-primary-50' : 'text-gray-700 hover:bg-gray-50'
                }`}
              >
                <span className="text-base">📁</span>
                <span className="truncate">{f.name}</span>
                {currentFolderId === f.id && <span className="ml-auto text-primary-500 text-xs flex-shrink-0">✓</span>}
              </button>
            ))}
          </div>
        )}
      </div>
    )
  }

  // ─── 렌더: 정렬 가능한 프로젝트 목록 ─────────────────────────────────────

  const renderSortableProjects = (items: ProjectWithWorkLogs[]) => {
    if (items.length === 0) return null
    const sorted = sortByOrder(items)
    const ids = sorted.map(g => g.project?.id || '__uncategorized__')
    return (
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={e => handleDragEnd(e, sorted)}>
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          {sorted.map(g => {
            const id = g.project?.id || '__uncategorized__'
            return (
              <SortableProjectItem key={id} id={id}>
                {(dragHandleProps) => renderProjectItem(g, dragHandleProps)}
              </SortableProjectItem>
            )
          })}
        </SortableContext>
      </DndContext>
    )
  }

  // ─── 렌더: 폴더 행 ────────────────────────────────────────────────────────

  const renderFolderRow = (folder: ProjectFolder, idx: number) => {
    const isOpen = !collapsedFolders.has(folder.id)
    const items = projectsByFolderId.get(folder.id) || []
    const isRenaming = renamingFolderId === folder.id

    return (
      <div key={folder.id}>
        {/* 폴더 헤더 */}
        <div className="flex items-center group/folder px-2 py-1.5 hover:bg-gray-50/80">
          {isRenaming ? (
            <input
              autoFocus
              value={renamingFolderName}
              onChange={e => setRenamingFolderName(e.target.value)}
              onBlur={() => handleRenameFolder(folder.id)}
              onKeyDown={e => {
                if (e.key === 'Enter') handleRenameFolder(folder.id)
                if (e.key === 'Escape') { setRenamingFolderId(null); setRenamingFolderName('') }
              }}
              className="flex-1 text-sm border border-primary-300 rounded-lg px-2 py-0.5 outline-none text-gray-700"
              onClick={e => e.stopPropagation()}
            />
          ) : (
            <>
              {/* 접기/펼치기 + 이름 */}
              <button
                onClick={() => setCollapsedFolders(prev => {
                  const next = new Set(prev)
                  if (next.has(folder.id)) next.delete(folder.id)
                  else next.add(folder.id)
                  return next
                })}
                className="flex items-center gap-1.5 flex-1 min-w-0 text-left"
              >
                <span className="text-gray-400"><ChevronIcon open={isOpen} /></span>
                <span className="text-[11px] font-semibold text-gray-500 truncate">📁 {folder.name}</span>
                <span className="text-[10px] text-gray-300 flex-shrink-0 ml-0.5">{items.length}</span>
              </button>

              {/* 폴더 액션 (hover 시 표시) */}
              <div className="flex items-center gap-0.5 opacity-0 group-hover/folder:opacity-100 transition-opacity flex-shrink-0">
                <button
                  onClick={() => moveFolder(folder.id, 'up')}
                  disabled={idx === 0}
                  className="p-1 text-gray-300 hover:text-gray-500 disabled:opacity-20 disabled:cursor-not-allowed"
                  title="위로"
                >
                  <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 15l7-7 7 7" />
                  </svg>
                </button>
                <button
                  onClick={() => moveFolder(folder.id, 'down')}
                  disabled={idx === folders.length - 1}
                  className="p-1 text-gray-300 hover:text-gray-500 disabled:opacity-20 disabled:cursor-not-allowed"
                  title="아래로"
                >
                  <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                  </svg>
                </button>

                {/* 폴더 ⋯ */}
                <div className="relative">
                  <button
                    onClick={e => { e.stopPropagation(); setFolderMenuId(folderMenuId === folder.id ? null : folder.id) }}
                    className="p-1 text-gray-300 hover:text-gray-500"
                  >
                    <DotsIcon />
                  </button>
                  {folderMenuId === folder.id && (
                    <div
                      className="absolute right-0 top-full mt-0.5 bg-white border border-gray-200 rounded-xl shadow-lg z-50 min-w-[140px] overflow-hidden py-1"
                      onClick={e => e.stopPropagation()}
                    >
                      <button
                        onClick={() => { setRenamingFolderId(folder.id); setRenamingFolderName(folder.name); setFolderMenuId(null) }}
                        className="w-full text-left px-3 py-2 text-sm text-gray-700 hover:bg-gray-50"
                      >이름 변경</button>
                      <div className="border-t border-gray-100 my-1" />
                      <button
                        onClick={() => handleDeleteFolder(folder.id)}
                        className="w-full text-left px-3 py-2 text-sm text-red-500 hover:bg-red-50"
                      >폴더 삭제</button>
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        {/* 폴더 내 프로젝트 목록 */}
        {isOpen && (
          <div className="ml-3 border-l border-gray-100">
            {items.length === 0 ? (
              <div className="px-4 py-2 text-[11px] text-gray-300 italic">비어있음</div>
            ) : (
              renderSortableProjects(items)
            )}
          </div>
        )}
      </div>
    )
  }

  // ─── 선택된 프로젝트 ──────────────────────────────────────────────────────

  const selectedData = selectedProjectId
    ? projectWorkLogs.find(g => {
        if (selectedProjectId === '__uncategorized__') return g.project === null
        return g.project?.id === selectedProjectId
      })
    : null

  // ─── 모바일: 디테일 전체화면 ──────────────────────────────────────────────

  if (isMobile && selectedData) {
    return (
      <div className="min-h-screen bg-white flex flex-col">
        <ProjectDetailPanel
          project={selectedData.project}
          workLogs={selectedData.workLogs}
          stats={selectedData.stats}
          onUpdateWorkLog={updateWorkLog}
          onDeleteWorkLog={deleteWorkLog}
          onMoveWorkLog={handleMoveWorkLog}
          onEditProject={setEditingProject}
          onCompleteProject={handleToggleProjectStatus}
          onDeleteProject={handleDeleteProject}
          onBack={() => setSelectedProjectId(null)}
        />
        {editingProject && (
          <ProjectDetailModal project={editingProject} onClose={() => setEditingProject(null)} onSave={handleSaveProject} />
        )}
      </div>
    )
  }

  // ─── 전체 렌더 ────────────────────────────────────────────────────────────

  const totalProjects = projectWorkLogs.filter(g => g.project !== null).length
  const uncategorizedItems = sortByOrder(projectsByFolderId.get(null) || [])

  return (
    <div className="min-h-screen bg-gray-50">
      {/* 헤더 */}
      <header className="bg-white/80 backdrop-blur-sm sticky top-0 z-40 border-b border-gray-200">
        <div className="max-w-7xl mx-auto px-4 lg:px-6 py-3 lg:py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-primary-500 to-primary-600 flex items-center justify-center shadow-lg">
                <span className="text-xl">🍊</span>
              </div>
              <div>
                <h1 className="text-xl font-bold text-gray-900">일마카세</h1>
                <p className="text-xs text-gray-500">프로젝트</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {isGuest && (
                <>
                  <button onClick={() => router.push('/login')} className="px-4 py-2 text-sm font-medium text-gray-600 hover:text-gray-800 hover:bg-gray-100 rounded-xl transition-colors">로그인</button>
                  <button onClick={() => router.push('/signup')} className="px-4 py-2 text-sm font-medium text-white bg-primary-500 hover:bg-primary-600 rounded-xl transition-colors shadow-sm">시작하기</button>
                </>
              )}
              <Button variant="outline" onClick={async () => { if (await requireLogin()) return; setShowNewProject(true) }}>
                + 새 프로젝트
              </Button>
            </div>
          </div>
          <DesktopTabs />
        </div>
      </header>

      {/* 새 프로젝트 폼 */}
      {showNewProject && (
        <div className="max-w-7xl mx-auto px-4 lg:px-6 pt-4">
          <Card><CardContent>
            <div className="flex gap-3">
              <Input placeholder="프로젝트 이름" value={newProjectName} onChange={e => setNewProjectName(e.target.value)} onKeyDown={e => e.key === 'Enter' && handleCreateProject()} className="flex-1" />
              <Button onClick={handleCreateProject} loading={creating} disabled={!newProjectName.trim()}>만들기</Button>
              <Button variant="ghost" onClick={() => { setShowNewProject(false); setNewProjectName('') }}>취소</Button>
            </div>
          </CardContent></Card>
        </div>
      )}

      {/* 메인 */}
      {!initialLoadDone && loading ? (
        <div className="text-center py-12 text-gray-500">로딩 중...</div>
      ) : (
        <>
          {isMobile ? (
            /* ── 모바일: 프로젝트 리스트 ── */
            <main className="pb-20">
              <div className="px-4 py-3 text-xs text-gray-400 flex gap-3">
                <span>프로젝트 {totalProjects}개</span>
                <span>폴더 {folders.length}개</span>
              </div>

              {/* 폴더들 */}
              {folders.map((f, i) => renderFolderRow(f, i))}

              {/* 폴더 없음 */}
              {uncategorizedItems.length > 0 && (
                <div className={folders.length > 0 ? 'mt-2' : ''}>
                  <div className="px-4 py-2 text-[11px] font-semibold text-gray-400 uppercase tracking-wider bg-gray-50">
                    폴더 없음 ({uncategorizedItems.length})
                  </div>
                  {renderSortableProjects(uncategorizedItems)}
                </div>
              )}

              {projectWorkLogs.length === 0 && (
                <div className="px-4 py-12 text-center text-gray-400">
                  <div className="text-4xl mb-3">📁</div>
                  <p className="text-sm">데일리 로그에서 업무를 기록하면 프로젝트가 자동 생성됩니다.</p>
                </div>
              )}
            </main>
          ) : (
            /* ── 데스크톱: 마스터-디테일 ── */
            <main className="max-w-7xl mx-auto px-4 lg:px-6 py-4">
              <div className="flex gap-4 h-[calc(100vh-160px)]">

                {/* 왼쪽: 프로젝트 목록 */}
                <div className="w-1/3 min-w-[280px] max-w-[360px] flex-shrink-0 bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden flex flex-col">
                  {/* 패널 헤더 */}
                  <div className="px-4 py-3 border-b border-gray-100 flex items-center justify-between">
                    <span className="text-xs font-semibold text-gray-500">프로젝트 ({totalProjects})</span>
                    <button
                      onClick={() => setShowNewFolder(true)}
                      className="text-[11px] text-gray-400 hover:text-primary-600 hover:bg-primary-50 px-2 py-1 rounded-lg transition-colors"
                    >
                      + 새 폴더
                    </button>
                  </div>

                  {/* 새 폴더 인풋 */}
                  {showNewFolder && (
                    <div className="px-3 py-2 border-b border-gray-100 flex gap-2">
                      <input
                        autoFocus
                        value={newFolderName}
                        onChange={e => setNewFolderName(e.target.value)}
                        onKeyDown={e => { if (e.key === 'Enter') handleCreateFolder(); if (e.key === 'Escape') { setShowNewFolder(false); setNewFolderName('') } }}
                        placeholder="폴더 이름"
                        className="flex-1 text-sm border border-gray-200 rounded-lg px-2 py-1 outline-none focus:border-primary-400"
                      />
                      <button onClick={handleCreateFolder} disabled={!newFolderName.trim() || creatingFolder} className="text-xs text-white bg-primary-500 hover:bg-primary-600 px-2.5 py-1 rounded-lg disabled:opacity-50">
                        만들기
                      </button>
                      <button onClick={() => { setShowNewFolder(false); setNewFolderName('') }} className="text-xs text-gray-400 hover:text-gray-600 px-1.5">
                        취소
                      </button>
                    </div>
                  )}

                  {/* 스크롤 영역 */}
                  <div className="flex-1 overflow-y-auto">
                    {/* 폴더들 */}
                    {folders.map((f, i) => renderFolderRow(f, i))}

                    {/* 폴더 없음 */}
                    {uncategorizedItems.length > 0 && (
                      <div className={folders.length > 0 ? 'mt-1 pt-1 border-t border-gray-50' : ''}>
                        {folders.length > 0 && (
                          <div className="px-4 py-1.5 text-[10px] font-semibold text-gray-300 uppercase tracking-wider">
                            폴더 없음
                          </div>
                        )}
                        {renderSortableProjects(uncategorizedItems)}
                      </div>
                    )}

                    {projectWorkLogs.length === 0 && folders.length === 0 && (
                      <div className="px-4 py-8 text-center text-gray-400 text-sm">
                        데일리 로그에서 업무를 기록하면<br />프로젝트가 자동 생성됩니다.
                      </div>
                    )}
                  </div>

                  {/* 하단 버튼들 */}
                  <div className="border-t border-gray-100 p-2 flex gap-1">
                    <button
                      onClick={() => setShowNewFolder(true)}
                      className="flex-1 text-left px-3 py-2 text-sm text-gray-400 hover:text-primary-600 hover:bg-primary-50 rounded-lg transition-colors"
                    >
                      + 새 폴더
                    </button>
                    <button
                      onClick={() => setShowNewProject(true)}
                      className="flex-1 text-left px-3 py-2 text-sm text-gray-400 hover:text-primary-600 hover:bg-primary-50 rounded-lg transition-colors"
                    >
                      + 새 프로젝트
                    </button>
                  </div>
                </div>

                {/* 오른쪽: 업무 상세 */}
                <div className="flex-1 bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
                  {selectedData ? (
                    <ProjectDetailPanel
                      project={selectedData.project}
                      workLogs={selectedData.workLogs}
                      stats={selectedData.stats}
                      onUpdateWorkLog={updateWorkLog}
                      onDeleteWorkLog={deleteWorkLog}
                      onMoveWorkLog={handleMoveWorkLog}
                      onEditProject={setEditingProject}
                      onCompleteProject={handleToggleProjectStatus}
                      onDeleteProject={handleDeleteProject}
                    />
                  ) : (
                    <div className="h-full flex items-center justify-center text-gray-400">
                      <div className="text-center">
                        <div className="text-4xl mb-3">📁</div>
                        <p className="text-sm">프로젝트를 선택하세요</p>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </main>
          )}
        </>
      )}

      {editingProject && (
        <ProjectDetailModal project={editingProject} onClose={() => setEditingProject(null)} onSave={handleSaveProject} />
      )}
      <MobileBottomNav />
    </div>
  )
}

export default function ProjectsPage() {
  return (
    <Suspense fallback={null}>
      <ProjectsPageInner />
    </Suspense>
  )
}
