'use client'

import { useState, useEffect, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useAuth } from './useAuth'
import { dataCache, cacheKeys } from '@/lib/cache'
import { mapWorkLog, mapWorkLogToDB, type WorkLog } from '@/lib/mappers'
import { getKSTDate } from '@/lib/utils'
import type { Project } from '@/types'

export interface ProjectStats {
  totalTasks: number
  completedTasks: number
  completionRate: number
  overdueCount: number    // 마감 지난 미완료 업무
  incompleteCount: number // 미완료 업무 (백로그 제외)
}

export interface ProjectWithWorkLogs {
  project: Project | null // null = 미분류
  workLogs: WorkLog[]     // 이미 dedup된 목록 (같은 content → 최신 날짜만)
  stats: ProjectStats
}

/**
 * carry-over로 중복된 업무를 제거: 같은 content → 가장 최신 work_date 1건만 남김
 */
function deduplicateWorkLogs(logs: WorkLog[]): WorkLog[] {
  const uniqueByContent = new Map<string, WorkLog>()
  for (const wl of logs) {
    const existing = uniqueByContent.get(wl.content)
    if (!existing || wl.workDate > existing.workDate) {
      uniqueByContent.set(wl.content, wl)
    }
  }
  return Array.from(uniqueByContent.values())
}

function calcStats(logs: WorkLog[]): ProjectStats {
  const today = getKSTDate()
  const completedTasks = logs.filter(l => l.isCompleted).length
  const overdueCount = logs.filter(l => !l.isCompleted && l.dueDate && l.dueDate < today).length
  const incompleteCount = logs.filter(l => !l.isCompleted && l.status !== 'backlog').length
  return {
    totalTasks: logs.length,
    completedTasks,
    completionRate: logs.length > 0 ? Math.round((completedTasks / logs.length) * 100) : 0,
    overdueCount,
    incompleteCount,
  }
}

export function useProjectWorkLogs() {
  const { user } = useAuth()
  const [projectWorkLogs, setProjectWorkLogs] = useState<ProjectWithWorkLogs[]>([])
  const [loading, setLoading] = useState(true)
  const [initialLoadDone, setInitialLoadDone] = useState(false)

  const fetchAll = useCallback(async () => {
    if (!user) {
      setLoading(false)
      setInitialLoadDone(true)
      return
    }

    const cacheKey = cacheKeys.projectWorkLogs(user.id)
    const cached = dataCache.getImmediate<ProjectWithWorkLogs[]>(cacheKey)
    if (cached) {
      setProjectWorkLogs(cached)
      setLoading(false)
      setInitialLoadDone(true)
    }

    try {
      if (!cached) setLoading(true)
      const supabase = createClient()

      const [projectsRes, workLogsRes] = await Promise.all([
        supabase
          .from('projects')
          .select('*')
          .eq('user_id', user.id)
          .order('created_at', { ascending: false }),
        supabase
          .from('work_logs')
          .select('*')
          .eq('user_id', user.id)
          .order('work_date', { ascending: false }),
      ])

      if (projectsRes.error) throw projectsRes.error
      if (workLogsRes.error) throw workLogsRes.error

      const projects = (projectsRes.data || []) as unknown as Project[]
      const allWorkLogs = (workLogsRes.data || []).map(mapWorkLog)

      // project_id별로 그룹핑
      const groupedByProject = new Map<string | null, WorkLog[]>()
      for (const wl of allWorkLogs) {
        const key = wl.projectId
        if (!groupedByProject.has(key)) groupedByProject.set(key, [])
        groupedByProject.get(key)!.push(wl)
      }

      const result: ProjectWithWorkLogs[] = []

      for (const project of projects) {
        const raw = groupedByProject.get(project.id) || []
        // carry-over 중복 제거: 같은 content → 최신 날짜의 1건만
        const unique = deduplicateWorkLogs(raw)
        result.push({ project, workLogs: unique, stats: calcStats(unique) })
        groupedByProject.delete(project.id)
      }

      // 미분류 (project_id가 없거나 매칭 안 된 것들)
      const uncategorized: WorkLog[] = []
      for (const [, logs] of groupedByProject) uncategorized.push(...logs)
      if (uncategorized.length > 0) {
        const unique = deduplicateWorkLogs(uncategorized)
        result.push({ project: null, workLogs: unique, stats: calcStats(unique) })
      }

      dataCache.set(cacheKey, result)
      setProjectWorkLogs(result)
    } catch (err) {
      console.error('프로젝트별 업무 조회 실패:', err)
    } finally {
      setLoading(false)
      setInitialLoadDone(true)
    }
  }, [user])

  useEffect(() => { fetchAll() }, [fetchAll])

  const updateWorkLog = useCallback(async (id: string, updates: Partial<WorkLog>) => {
    if (!user) throw new Error('로그인이 필요합니다')

    const supabase = createClient()
    const dbUpdates = mapWorkLogToDB(updates)

    const { data, error } = await supabase
      .from('work_logs')
      .update(dbUpdates)
      .eq('id', id)
      .eq('user_id', user.id)
      .select()
      .single()

    if (error) throw error

    const mapped = mapWorkLog(data)

    setProjectWorkLogs(prev => prev.map(group => {
      const updatedLogs = group.workLogs.map(wl => wl.id === id ? mapped : wl)
      return { ...group, workLogs: updatedLogs, stats: calcStats(updatedLogs) }
    }))

    dataCache.invalidate(cacheKeys.projectWorkLogs(user.id))
    return mapped
  }, [user])

  const deleteWorkLog = useCallback(async (id: string) => {
    if (!user) throw new Error('로그인이 필요합니다')

    const supabase = createClient()
    const { error } = await supabase
      .from('work_logs')
      .delete()
      .eq('id', id)
      .eq('user_id', user.id)

    if (error) throw error

    setProjectWorkLogs(prev => prev.map(group => {
      const filteredLogs = group.workLogs.filter(wl => wl.id !== id)
      return { ...group, workLogs: filteredLogs, stats: calcStats(filteredLogs) }
    }).filter(group => group.workLogs.length > 0 || group.project !== null))

    dataCache.invalidate(cacheKeys.projectWorkLogs(user.id))
  }, [user])

  return { projectWorkLogs, loading, initialLoadDone, updateWorkLog, deleteWorkLog, reload: fetchAll }
}
