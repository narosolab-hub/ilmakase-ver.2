'use client'

import { useState, useEffect, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useAuth } from './useAuth'
import type { ProjectFolder } from '@/types'

export type { ProjectFolder }

export function useProjectFolders() {
  const { user } = useAuth()
  const [folders, setFolders] = useState<ProjectFolder[]>([])
  const [loading, setLoading] = useState(true)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = () => createClient() as any

  const fetchFolders = useCallback(async () => {
    if (!user) { setLoading(false); return }
    const { data, error } = await db()
      .from('project_folders')
      .select('*')
      .eq('user_id', user.id)
      .order('sort_order', { ascending: true })
    if (error) console.error('폴더 조회 실패:', error)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    setFolders((data || []).map((f: any) => ({
      id: f.id as string,
      name: f.name as string,
      sortOrder: f.sort_order as number,
      createdAt: f.created_at as string,
    })))
    setLoading(false)
  }, [user])

  useEffect(() => { fetchFolders() }, [fetchFolders])

  const createFolder = useCallback(async (name: string): Promise<ProjectFolder> => {
    if (!user) throw new Error('로그인이 필요합니다')
    const maxOrder = folders.reduce((max, f) => Math.max(max, f.sortOrder), -1)
    const { data, error } = await db()
      .from('project_folders')
      .insert({ user_id: user.id, name, sort_order: maxOrder + 1 })
      .select()
      .single()
    if (error) throw error
    const newFolder: ProjectFolder = {
      id: data.id,
      name: data.name,
      sortOrder: data.sort_order,
      createdAt: data.created_at,
    }
    setFolders(prev => [...prev, newFolder])
    return newFolder
  }, [user, folders])

  const renameFolder = useCallback(async (id: string, name: string) => {
    if (!user) return
    const { error } = await db()
      .from('project_folders')
      .update({ name })
      .eq('id', id)
      .eq('user_id', user.id)
    if (error) throw error
    setFolders(prev => prev.map(f => f.id === id ? { ...f, name } : f))
  }, [user])

  const deleteFolder = useCallback(async (id: string) => {
    if (!user) return
    // ON DELETE SET NULL → 폴더 삭제 시 프로젝트는 자동으로 미분류
    const { error } = await db()
      .from('project_folders')
      .delete()
      .eq('id', id)
      .eq('user_id', user.id)
    if (error) throw error
    setFolders(prev => prev.filter(f => f.id !== id))
  }, [user])

  // 위/아래 이동 (sort_order DB 업데이트)
  const moveFolder = useCallback(async (id: string, direction: 'up' | 'down') => {
    const idx = folders.findIndex(f => f.id === id)
    if (idx === -1) return
    if (direction === 'up' && idx === 0) return
    if (direction === 'down' && idx === folders.length - 1) return

    const swapIdx = direction === 'up' ? idx - 1 : idx + 1
    const newFolders = [...folders]
    ;[newFolders[idx], newFolders[swapIdx]] = [newFolders[swapIdx], newFolders[idx]]
    const updated = newFolders.map((f, i) => ({ ...f, sortOrder: i }))
    setFolders(updated)

    if (!user) return
    await Promise.all([
      db().from('project_folders').update({ sort_order: updated[idx].sortOrder }).eq('id', updated[idx].id),
      db().from('project_folders').update({ sort_order: updated[swapIdx].sortOrder }).eq('id', updated[swapIdx].id),
    ])
  }, [folders, user])

  return { folders, loading, createFolder, renameFolder, deleteFolder, moveFolder, reload: fetchFolders }
}
