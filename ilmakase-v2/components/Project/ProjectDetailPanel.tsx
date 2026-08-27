'use client'

import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import type { WorkLog } from '@/lib/mappers'
import type { Project, Subtask, Memo } from '@/types'
import { calculateProgressFromSubtasks } from '@/hooks/useWorkLogs'
import DueDatePicker from '@/components/UI/DueDatePicker'
import DateMovePicker from '@/components/UI/DateMovePicker'
import { useToast } from '@/contexts/ToastContext'
import { renderBoldText } from '@/lib/richText'
import { handleBoldKeydown } from '@/lib/utils'

type TabType = 'all' | 'incomplete' | 'done'

interface ProjectDetailPanelProps {
  project: Project | null
  workLogs: WorkLog[]
  stats: { totalTasks: number; completedTasks: number; completionRate: number; overdueCount?: number; incompleteCount?: number }
  onUpdateWorkLog: (id: string, updates: Partial<WorkLog>) => Promise<WorkLog>
  onDeleteWorkLog: (id: string) => Promise<void>
  onMoveWorkLog?: (wl: WorkLog, newDate: string) => Promise<void>
  onEditProject?: (project: Project) => void
  onCompleteProject?: (project: Project) => void
  onDeleteProject?: (project: Project) => void
  onBack?: () => void
}

function getDueDateDisplay(dueDate: string, isCompleted: boolean): { label: string; className: string } | null {
  if (isCompleted) return null
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const due = new Date(dueDate + 'T00:00:00')
  const diffDays = Math.round((due.getTime() - today.getTime()) / (1000 * 60 * 60 * 24))
  const dateStr = `${due.getMonth() + 1}/${due.getDate()}`
  if (diffDays < 0) return { label: `D+${Math.abs(diffDays)} 지남(${dateStr})`, className: 'text-red-500 bg-red-50' }
  if (diffDays === 0) return { label: '오늘까지', className: 'text-amber-600 bg-amber-50' }
  if (diffDays === 1) return { label: `내일까지(${dateStr})`, className: 'text-amber-500 bg-amber-50' }
  if (diffDays <= 6) return { label: `D-${diffDays}(${dateStr})`, className: diffDays <= 3 ? 'text-amber-500 bg-amber-50' : 'text-gray-500 bg-gray-100' }
  return { label: `${dateStr}까지`, className: 'text-gray-500 bg-gray-100' }
}

function formatDateBadge(dateStr: string): string {
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const date = new Date(dateStr + 'T00:00:00')
  const diff = Math.round((today.getTime() - date.getTime()) / (1000 * 60 * 60 * 24))
  if (diff === 0) return '오늘'
  if (diff === 1) return '어제'
  return `${date.getMonth() + 1}/${date.getDate()}`
}

function formatEntryDate(dateStr: string): string {
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const date = new Date(dateStr + 'T00:00:00')
  const diff = Math.round((today.getTime() - date.getTime()) / (1000 * 60 * 60 * 24))
  const label = `${date.getMonth() + 1}/${date.getDate()}`
  if (diff === 0) return `${label} · 오늘`
  if (diff === 1) return `${label} · 어제`
  return label
}

export default function ProjectDetailPanel({
  project,
  workLogs,
  stats,
  onUpdateWorkLog,
  onDeleteWorkLog,
  onMoveWorkLog,
  onEditProject,
  onCompleteProject,
  onDeleteProject,
  onBack,
}: ProjectDetailPanelProps) {
  const { toast } = useToast()
  const menuRef = useRef<HTMLDivElement>(null)

  const [activeTab, setActiveTab] = useState<TabType>('all')
  const [showMenu, setShowMenu] = useState(false)
  const [expandedTasks, setExpandedTasks] = useState<Set<string>>(new Set())
  const [localWorkLogs, setLocalWorkLogs] = useState<WorkLog[]>(workLogs)
  const [addingMemoFor, setAddingMemoFor] = useState<string | null>(null)
  const [newMemoText, setNewMemoText] = useState('')
  const [editingMemoKey, setEditingMemoKey] = useState<string | null>(null)
  const [editMemoText, setEditMemoText] = useState('')
  const [expandedMemos, setExpandedMemos] = useState<Set<string>>(new Set())
  const [newSubtaskText, setNewSubtaskText] = useState<Record<string, string>>({})
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)

  // prop 변경 시 sync (프로젝트 전환 등)
  useEffect(() => { setLocalWorkLogs(workLogs) }, [workLogs])

  // ⋯ 메뉴 외부 클릭 닫기
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setShowMenu(false)
    }
    if (showMenu) document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [showMenu])

  const incompleteCount = useMemo(
    () => localWorkLogs.filter(wl => !wl.isCompleted && wl.status !== 'backlog').length,
    [localWorkLogs]
  )
  const doneCount = useMemo(
    () => localWorkLogs.filter(wl => wl.isCompleted).length,
    [localWorkLogs]
  )

  // 탭 필터 + 정렬: 미완료 먼저(최신순), 완료 나중(최신순)
  const filteredLogs = useMemo(() => {
    let logs = [...localWorkLogs]
    if (activeTab === 'incomplete') logs = logs.filter(wl => !wl.isCompleted && wl.status !== 'backlog')
    else if (activeTab === 'done') logs = logs.filter(wl => wl.isCompleted)
    return logs.sort((a, b) => {
      if (a.isCompleted !== b.isCompleted) return a.isCompleted ? 1 : -1
      return b.workDate.localeCompare(a.workDate)
    })
  }, [localWorkLogs, activeTab])

  const toggleTask = useCallback((id: string) => {
    setExpandedTasks(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const handleToggleComplete = useCallback(async (wl: WorkLog) => {
    const newCompleted = !wl.isCompleted
    const newProgress = calculateProgressFromSubtasks(wl.subtasks, newCompleted, newCompleted ? 100 : wl.progress)
    setLocalWorkLogs(prev => prev.map(w => w.id === wl.id ? { ...w, isCompleted: newCompleted, progress: newProgress } : w))
    try {
      await onUpdateWorkLog(wl.id, { isCompleted: newCompleted, progress: newProgress })
    } catch {
      setLocalWorkLogs(prev => prev.map(w => w.id === wl.id ? wl : w))
      toast.error('업데이트에 실패했습니다.')
    }
  }, [onUpdateWorkLog, toast])

  const handleProgressChange = useCallback(async (wl: WorkLog, progress: number) => {
    setLocalWorkLogs(prev => prev.map(w => w.id === wl.id ? { ...w, progress } : w))
    try {
      await onUpdateWorkLog(wl.id, { progress })
    } catch {
      setLocalWorkLogs(prev => prev.map(w => w.id === wl.id ? wl : w))
      toast.error('업데이트에 실패했습니다.')
    }
  }, [onUpdateWorkLog, toast])

  const handleAddMemo = useCallback(async (wl: WorkLog, content: string) => {
    if (!content.trim()) return
    const newMemo: Memo = { id: crypto.randomUUID(), content: content.trim(), created_at: wl.workDate }
    const updatedMemos = [...(wl.memos || []), newMemo]
    setAddingMemoFor(null)
    setNewMemoText('')
    await onUpdateWorkLog(wl.id, { memos: updatedMemos })
  }, [onUpdateWorkLog])

  const handleDeleteMemo = useCallback(async (wl: WorkLog, memoId: string) => {
    const updatedMemos = (wl.memos || []).filter(m => m.id !== memoId)
    await onUpdateWorkLog(wl.id, { memos: updatedMemos.length > 0 ? updatedMemos : null })
  }, [onUpdateWorkLog])

  const handleEditMemoSave = useCallback(async (wl: WorkLog, memoId: string, newContent: string) => {
    if (!newContent.trim()) return
    const updatedMemos = (wl.memos || []).map(m => m.id === memoId ? { ...m, content: newContent.trim() } : m)
    setEditingMemoKey(null)
    setEditMemoText('')
    await onUpdateWorkLog(wl.id, { memos: updatedMemos })
  }, [onUpdateWorkLog])

  const handleSetDueDate = useCallback(async (wl: WorkLog, dueDate: string | null) => {
    await onUpdateWorkLog(wl.id, { dueDate })
  }, [onUpdateWorkLog])

  const handleToggleSubtask = useCallback(async (wl: WorkLog, subtaskId: string) => {
    if (!wl.subtasks) return
    const updated = wl.subtasks.map(s => s.id === subtaskId ? { ...s, is_completed: !s.is_completed } : s)
    const newProgress = calculateProgressFromSubtasks(updated, wl.isCompleted)
    await onUpdateWorkLog(wl.id, { subtasks: updated as unknown as Subtask[], progress: newProgress })
  }, [onUpdateWorkLog])

  const handleAddSubtask = useCallback(async (wl: WorkLog) => {
    const text = newSubtaskText[wl.id]?.trim()
    if (!text) return
    const newSubtask: Subtask = { id: crypto.randomUUID(), content: text, is_completed: false }
    const updated = [...(wl.subtasks || []), newSubtask]
    const newProgress = calculateProgressFromSubtasks(updated, wl.isCompleted)
    await onUpdateWorkLog(wl.id, { subtasks: updated as unknown as Subtask[], progress: newProgress })
    setNewSubtaskText(prev => ({ ...prev, [wl.id]: '' }))
  }, [onUpdateWorkLog, newSubtaskText])

  const handleDeleteSubtask = useCallback(async (wl: WorkLog, subtaskId: string) => {
    if (!wl.subtasks) return
    const updated = wl.subtasks.filter(s => s.id !== subtaskId)
    const newProgress = calculateProgressFromSubtasks(updated.length > 0 ? updated : null, wl.isCompleted, wl.progress)
    await onUpdateWorkLog(wl.id, {
      subtasks: updated.length > 0 ? updated as unknown as Subtask[] : null,
      progress: newProgress,
    })
  }, [onUpdateWorkLog])

  const handleEditSubtask = useCallback(async (wl: WorkLog, subtaskId: string, newContent: string) => {
    if (!wl.subtasks) return
    const trimmed = newContent.trim()
    if (!trimmed) return
    const updated = wl.subtasks.map(s => s.id === subtaskId ? { ...s, content: trimmed } : s)
    await onUpdateWorkLog(wl.id, { subtasks: updated as unknown as Subtask[] })
  }, [onUpdateWorkLog])

  const handleDeleteWorkLog = useCallback(async (id: string) => {
    const prevLogs = localWorkLogs
    setLocalWorkLogs(prev => prev.filter(w => w.id !== id))
    setConfirmDelete(null)
    try {
      await onDeleteWorkLog(id)
    } catch {
      setLocalWorkLogs(prevLogs)
      toast.error('삭제에 실패했습니다.')
    }
  }, [onDeleteWorkLog, localWorkLogs, toast])

  const renderTaskCard = useCallback((wl: WorkLog) => {
    const isExpanded = expandedTasks.has(wl.id)
    const hasSubtasks = !!(wl.subtasks && wl.subtasks.length > 0)
    const dueDateDisplay = wl.dueDate ? getDueDateDisplay(wl.dueDate, wl.isCompleted) : null
    const subtasksDone = hasSubtasks ? wl.subtasks!.filter(s => s.is_completed).length : 0
    const subtasksTotal = hasSubtasks ? wl.subtasks!.length : 0

    return (
      <div
        key={wl.id}
        className={`rounded-xl border transition-all ${
          isExpanded
            ? 'border-primary-200 bg-white shadow-sm'
            : 'border-gray-100 bg-white hover:border-gray-200'
        }`}
      >
        {/* 업무 헤더 */}
        <div className="flex items-start gap-2.5 px-3 py-2.5">
          {/* 체크박스 — 독립 클릭 */}
          <button
            onClick={(e) => { e.stopPropagation(); handleToggleComplete(wl) }}
            className={`mt-0.5 w-5 h-5 rounded-md border-2 flex items-center justify-center flex-shrink-0 transition-all ${
              wl.isCompleted
                ? 'bg-primary-500 border-primary-500 text-white'
                : 'border-gray-300 hover:border-primary-400'
            }`}
          >
            {wl.isCompleted && (
              <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
              </svg>
            )}
          </button>

          {/* 내용 + 뱃지 — 클릭으로 펼침 */}
          <div className="flex-1 min-w-0 cursor-pointer" onClick={() => toggleTask(wl.id)}>
            <p className={`text-sm leading-relaxed ${wl.isCompleted ? 'text-gray-400 line-through' : 'text-gray-800 font-medium'}`}>
              {wl.content}
            </p>
            <div className="flex items-center gap-1.5 mt-1 flex-wrap">
              <span className="text-[11px] text-gray-400">{formatDateBadge(wl.workDate)}</span>
              {!wl.isCompleted && wl.progress > 0 && (
                <span className="text-[11px] text-primary-500 font-medium bg-primary-50 px-1.5 py-0.5 rounded">
                  {wl.progress}%
                </span>
              )}
              {hasSubtasks && (
                <span className="text-[11px] px-1.5 py-0.5 bg-gray-100 text-gray-500 rounded">
                  세부 {subtasksDone}/{subtasksTotal}
                </span>
              )}
              {dueDateDisplay && (
                <span className={`text-[11px] px-1.5 py-0.5 rounded ${dueDateDisplay.className}`}>
                  {dueDateDisplay.label}
                </span>
              )}
              {wl.memos && wl.memos.length > 0 && !isExpanded && (
                <span className="text-[11px] text-gray-400 bg-gray-100 px-1.5 py-0.5 rounded">
                  메모 {wl.memos.length}
                </span>
              )}
            </div>
          </div>

          {/* 펼침 아이콘 */}
          <button
            onClick={() => toggleTask(wl.id)}
            className="mt-1 text-gray-300 hover:text-gray-500 flex-shrink-0"
          >
            <svg
              className={`w-4 h-4 transition-transform ${isExpanded ? 'rotate-180' : ''}`}
              fill="none" viewBox="0 0 24 24" stroke="currentColor"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
            </svg>
          </button>
        </div>

        {/* 상세 영역 */}
        {isExpanded && (
          <div className="px-3 pb-3 space-y-2.5">
            <div className="border-t border-gray-100 pt-2.5" />

            {/* 진척도 + 마감 + 이동 */}
            <div className="flex items-center gap-4 flex-wrap">
              {!hasSubtasks && (
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[11px] text-gray-400 flex-shrink-0">진척도</span>
                  <div className="flex gap-1">
                    {[0, 25, 50, 75, 100].map((pct) => (
                      <button
                        key={pct}
                        onClick={() => handleProgressChange(wl, pct)}
                        className={`px-2 py-0.5 text-[11px] rounded-md transition-colors ${
                          wl.progress === pct
                            ? 'bg-primary-500 text-white'
                            : 'bg-gray-100 text-gray-500 hover:bg-gray-200'
                        }`}
                      >
                        {pct}%
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-gray-400">마감</span>
                <DueDatePicker
                  value={wl.dueDate || null}
                  onChange={(date) => handleSetDueDate(wl, date)}
                  compact
                />
              </div>
              {onMoveWorkLog && (
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-gray-400">이동</span>
                  <DateMovePicker
                    currentDate={wl.workDate}
                    onMove={(date) => onMoveWorkLog(wl, date)}
                    compact
                  />
                </div>
              )}
            </div>

            {/* 세부 업무 */}
            <div className="bg-gray-50 rounded-lg border border-gray-100 overflow-hidden">
              <div className="px-3 py-2 flex items-center justify-between border-b border-gray-100">
                <span className="text-[11px] font-semibold text-gray-500">세부 업무</span>
                {hasSubtasks && (
                  <span className="text-[10px] text-gray-400">{subtasksDone}/{subtasksTotal} 완료</span>
                )}
              </div>
              <div className="px-3 py-1.5">
                {wl.subtasks?.map(st => (
                  <div
                    key={st.id}
                    className="flex items-center gap-2.5 py-1.5 px-1.5 -mx-1.5 rounded-lg group/sub border border-transparent focus-within:border-primary-300 focus-within:bg-primary-50/30 transition-colors"
                  >
                    <button
                      onClick={() => handleToggleSubtask(wl, st.id)}
                      className={`w-4 h-4 rounded border-2 flex items-center justify-center flex-shrink-0 transition-all ${
                        st.is_completed ? 'bg-emerald-500 border-emerald-500 text-white' : 'border-gray-300 hover:border-emerald-400'
                      }`}
                    >
                      {st.is_completed && (
                        <svg className="w-2.5 h-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                        </svg>
                      )}
                    </button>
                    <input
                      type="text"
                      defaultValue={st.content}
                      onBlur={(e) => {
                        const val = e.target.value.trim()
                        if (val && val !== st.content) handleEditSubtask(wl, st.id, val)
                        else e.target.value = st.content
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                        if (e.key === 'Escape') {
                          (e.target as HTMLInputElement).value = st.content;
                          (e.target as HTMLInputElement).blur()
                        }
                      }}
                      className={`text-[13px] flex-1 bg-transparent outline-none px-0 py-0.5 ${
                        st.is_completed ? 'text-gray-400 line-through' : 'text-gray-700'
                      }`}
                    />
                    {st.created_at && (
                      <span className="text-[10px] text-gray-300 flex-shrink-0">{formatEntryDate(st.created_at)}</span>
                    )}
                    <button
                      onClick={() => handleDeleteSubtask(wl, st.id)}
                      className="text-gray-300 hover:text-red-400 opacity-0 group-hover/sub:opacity-100 text-xs p-0.5"
                    >
                      <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                  </div>
                ))}
                <div className="flex items-center gap-2 py-1.5">
                  <div className="w-4 h-4 flex items-center justify-center flex-shrink-0">
                    <span className="text-gray-300 text-sm">+</span>
                  </div>
                  <input
                    type="text"
                    value={newSubtaskText[wl.id] || ''}
                    onChange={e => setNewSubtaskText(prev => ({ ...prev, [wl.id]: e.target.value }))}
                    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleAddSubtask(wl) } }}
                    placeholder="세부 업무 추가..."
                    className="flex-1 text-[13px] bg-transparent placeholder-gray-300 focus:outline-none"
                  />
                </div>
              </div>
            </div>

            {/* 메모 */}
            <div>
              <span className="text-[11px] font-semibold text-gray-500 mb-2 block">메모</span>
              <div className="space-y-2">
                {(wl.memos || []).map(memo => {
                  const isMemoExpanded = expandedMemos.has(memo.id)
                  const isLong = memo.content.length > 120 || memo.content.split('\n').length > 3
                  const memoKey = `${wl.id}:${memo.id}`
                  const isEditingThis = editingMemoKey === memoKey
                  return (
                    <div key={memo.id} className="group bg-gray-50 rounded-lg border border-gray-100 p-2 pl-4">
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-[10px] text-gray-400">{formatEntryDate(memo.created_at)}</span>
                        {!isEditingThis && (
                          <div className="flex gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                            <button
                              onClick={() => { setEditingMemoKey(memoKey); setEditMemoText(memo.content) }}
                              className="text-[11px] text-gray-400 hover:text-primary-500"
                            >수정</button>
                            <button
                              onClick={() => handleDeleteMemo(wl, memo.id)}
                              className="text-[11px] text-gray-400 hover:text-red-500"
                            >삭제</button>
                          </div>
                        )}
                      </div>
                      {isEditingThis ? (
                        <div className="space-y-1.5">
                          <textarea
                            value={editMemoText}
                            onChange={e => { setEditMemoText(e.target.value); e.target.style.height = 'auto'; e.target.style.height = e.target.scrollHeight + 'px' }}
                            onKeyDown={e => handleBoldKeydown(e, editMemoText, setEditMemoText)}
                            ref={el => { if (el) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px' } }}
                            rows={1}
                            autoFocus
                            className="w-full text-[12px] text-gray-500 leading-relaxed p-2 border border-primary-300 rounded-lg resize-none outline-none bg-white overflow-hidden"
                          />
                          <div className="flex gap-1.5 justify-end">
                            <button
                              onClick={() => { setEditingMemoKey(null); setEditMemoText('') }}
                              className="text-xs text-gray-500 hover:text-gray-700 px-2 py-1"
                            >취소</button>
                            <button
                              onClick={() => handleEditMemoSave(wl, memo.id, editMemoText)}
                              disabled={!editMemoText.trim()}
                              className="text-xs text-white bg-primary-500 hover:bg-primary-600 px-2.5 py-1 rounded-lg disabled:opacity-50"
                            >저장</button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <p className={`text-[12px] text-gray-500 whitespace-pre-wrap leading-relaxed ${!isMemoExpanded && isLong ? 'line-clamp-3' : ''}`}>
                            {renderBoldText(memo.content)}
                          </p>
                          {isLong && (
                            <button
                              onClick={() => setExpandedMemos(prev => {
                                const next = new Set(prev)
                                if (next.has(memo.id)) next.delete(memo.id); else next.add(memo.id)
                                return next
                              })}
                              className="text-[11px] text-primary-500 hover:text-primary-600 mt-1"
                            >
                              {isMemoExpanded ? '접기' : '더 보기'}
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  )
                })}
                {addingMemoFor === wl.id ? (
                  <div className="space-y-1.5">
                    <textarea
                      value={newMemoText}
                      onChange={e => { setNewMemoText(e.target.value); e.target.style.height = 'auto'; e.target.style.height = e.target.scrollHeight + 'px' }}
                      onKeyDown={e => handleBoldKeydown(e, newMemoText, setNewMemoText)}
                      rows={1}
                      autoFocus
                      placeholder="메모를 입력하세요..."
                      className="w-full text-[12px] text-gray-500 leading-relaxed p-2.5 border border-gray-200 rounded-lg resize-none outline-none focus:border-primary-400 bg-white overflow-hidden"
                    />
                    <div className="flex gap-1.5 justify-end">
                      <button
                        onClick={() => { setAddingMemoFor(null); setNewMemoText('') }}
                        className="text-xs text-gray-500 px-2 py-1"
                      >취소</button>
                      <button
                        onClick={() => handleAddMemo(wl, newMemoText)}
                        disabled={!newMemoText.trim()}
                        className="text-xs text-white bg-primary-500 hover:bg-primary-600 px-2.5 py-1 rounded-lg disabled:opacity-50"
                      >저장</button>
                    </div>
                  </div>
                ) : (
                  <button
                    onClick={() => setAddingMemoFor(wl.id)}
                    className="w-full py-1.5 text-[13px] text-gray-400 hover:text-gray-500 bg-gray-50 rounded-lg hover:bg-gray-100 transition-colors"
                  >
                    + 메모 추가
                  </button>
                )}
              </div>
            </div>

            {/* 삭제 */}
            <div className="flex justify-end pt-1">
              {confirmDelete === wl.id ? (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-red-500">정말 삭제할까요?</span>
                  <button
                    onClick={() => handleDeleteWorkLog(wl.id)}
                    className="text-xs px-2 py-0.5 bg-red-500 text-white rounded-lg"
                  >삭제</button>
                  <button
                    onClick={() => setConfirmDelete(null)}
                    className="text-xs text-gray-400"
                  >취소</button>
                </div>
              ) : (
                <button
                  onClick={() => setConfirmDelete(wl.id)}
                  className="text-xs text-gray-300 hover:text-red-400"
                >삭제</button>
              )}
            </div>
          </div>
        )}
      </div>
    )
  }, [
    expandedTasks, expandedMemos, addingMemoFor, newMemoText,
    editingMemoKey, editMemoText, newSubtaskText, confirmDelete,
    toggleTask, handleToggleComplete, handleProgressChange,
    handleSetDueDate, handleToggleSubtask, handleAddSubtask,
    handleDeleteSubtask, handleEditSubtask,
    handleAddMemo, handleDeleteMemo, handleEditMemoSave,
    handleDeleteWorkLog, onMoveWorkLog,
  ])

  const projectName = project?.name || '미분류'

  return (
    <div className="h-full flex flex-col">
      {/* 헤더 */}
      <div className="flex-shrink-0 px-5 pt-5 pb-4 border-b border-gray-200 bg-white">
        <div className="flex items-start justify-between gap-3">
          {/* 좌: 뒤로가기 + 프로젝트명 + 진행률 */}
          <div className="flex items-start gap-2 flex-1 min-w-0">
            {onBack && (
              <button
                onClick={onBack}
                className="mt-0.5 p-1.5 -ml-1.5 hover:bg-gray-100 rounded-lg transition flex-shrink-0 lg:hidden"
              >
                <svg className="w-5 h-5 text-gray-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                </svg>
              </button>
            )}
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold text-gray-900 truncate">{projectName}</h2>
                {project?.status === '완료' && (
                  <span className="text-xs bg-emerald-100 text-emerald-700 px-2 py-0.5 rounded-full flex-shrink-0">완료</span>
                )}
              </div>
              <div className="flex items-center gap-2 mt-1.5">
                <span className="text-sm text-gray-500">{stats.completedTasks}/{stats.totalTasks} 완료</span>
                <div className="flex-1 max-w-[100px] h-1.5 bg-gray-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-primary-500 rounded-full transition-all"
                    style={{ width: `${stats.completionRate}%` }}
                  />
                </div>
                <span className="text-sm font-medium text-primary-600">{stats.completionRate}%</span>
              </div>
            </div>
          </div>

          {/* 우: ⋯ 드롭다운 메뉴 */}
          {project && (
            <div className="relative flex-shrink-0" ref={menuRef}>
              <button
                onClick={() => setShowMenu(v => !v)}
                className="p-2 rounded-xl hover:bg-gray-100 transition-colors text-gray-400 hover:text-gray-600"
                aria-label="프로젝트 메뉴"
              >
                {/* 세로 점 3개 */}
                <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor">
                  <circle cx="12" cy="5" r="1.5" />
                  <circle cx="12" cy="12" r="1.5" />
                  <circle cx="12" cy="19" r="1.5" />
                </svg>
              </button>

              {showMenu && (
                <div className="absolute right-0 top-full mt-1 bg-white border border-gray-200 rounded-xl shadow-lg z-50 min-w-[160px] overflow-hidden py-1">
                  {onEditProject && (
                    <button
                      onClick={() => { onEditProject(project); setShowMenu(false) }}
                      className="w-full text-left px-4 py-2.5 text-sm text-gray-700 hover:bg-gray-50 transition-colors"
                    >
                      상세 정보 편집
                    </button>
                  )}
                  {onCompleteProject && (
                    <button
                      onClick={() => { onCompleteProject(project); setShowMenu(false) }}
                      className="w-full text-left px-4 py-2.5 text-sm text-gray-700 hover:bg-gray-50 transition-colors"
                    >
                      {project.status === '완료' ? '진행 중으로 변경' : '프로젝트 완료'}
                    </button>
                  )}
                  {onDeleteProject && (
                    <>
                      <div className="border-t border-gray-100 my-1" />
                      <button
                        onClick={() => { onDeleteProject(project); setShowMenu(false) }}
                        className="w-full text-left px-4 py-2.5 text-sm text-red-500 hover:bg-red-50 transition-colors"
                      >
                        프로젝트 삭제
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* 탭 필터 */}
        <div className="flex gap-1 mt-4">
          {([
            { key: 'all' as TabType, label: '전체', count: localWorkLogs.length },
            { key: 'incomplete' as TabType, label: '미완료', count: incompleteCount },
            { key: 'done' as TabType, label: '완료', count: doneCount },
          ]).map(({ key, label, count }) => (
            <button
              key={key}
              onClick={() => setActiveTab(key)}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-sm rounded-lg transition-colors ${
                activeTab === key
                  ? 'bg-primary-500 text-white font-medium'
                  : 'text-gray-500 hover:bg-gray-100'
              }`}
            >
              {label}
              <span className={`text-xs tabular-nums ${activeTab === key ? 'text-primary-100' : 'text-gray-400'}`}>
                {count}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* 업무 목록 */}
      <div className="flex-1 overflow-y-auto px-4 py-3">
        {localWorkLogs.length === 0 ? (
          <div className="py-12 text-center text-gray-400">
            <div className="text-3xl mb-3">📋</div>
            <p className="text-sm">등록된 업무가 없습니다</p>
            <p className="text-xs mt-1 text-gray-300">데일리 로그에서 업무를 기록하면 여기에 표시돼요</p>
          </div>
        ) : filteredLogs.length === 0 ? (
          <div className="py-8 text-center text-gray-400 text-sm">해당 업무가 없습니다</div>
        ) : (
          <div className="space-y-1.5">
            {filteredLogs.map(wl => renderTaskCard(wl))}
          </div>
        )}
      </div>
    </div>
  )
}
