'use client'

import { useState, useEffect } from 'react'
import {
  startOfMonth,
  endOfMonth,
  startOfWeek,
  endOfWeek,
  eachDayOfInterval,
  format,
  isSameMonth,
  isSameDay,
  addMonths,
  subMonths,
  parseISO,
} from 'date-fns'
import { ko } from 'date-fns/locale'
import { createClient } from '@/lib/supabase/client'
import { useAuth } from '@/hooks/useAuth'
import { getHolidays, buildHolidayMap } from '@/lib/holidays'

interface CalendarViewProps {
  selectedDate: string
  onDateSelect: (date: string) => void
}

interface DateStats {
  [date: string]: {
    totalProgress: number
    taskCount: number
  }
}

const WEEK_DAYS = ['일', '월', '화', '수', '목', '금', '토']

export default function CalendarView({ selectedDate, onDateSelect }: CalendarViewProps) {
  const { user } = useAuth()
  const [currentMonth, setCurrentMonth] = useState(parseISO(selectedDate))
  const [dateStats, setDateStats] = useState<DateStats>({})
  const [holidayMap, setHolidayMap] = useState<Map<string, string>>(new Map())

  useEffect(() => {
    getHolidays(currentMonth.getFullYear()).then(h => setHolidayMap(buildHolidayMap(h)))
  }, [currentMonth.getFullYear()])

  useEffect(() => {
    if (!user) return

    const fetchStats = async () => {
      const supabase = createClient()
      const monthStart = format(startOfMonth(currentMonth), 'yyyy-MM-dd')
      const monthEnd = format(endOfMonth(currentMonth), 'yyyy-MM-dd')

      const { data } = await supabase
        .from('work_logs')
        .select('work_date, progress, is_completed, content, project_id')
        .eq('user_id', user.id)
        .gte('work_date', monthStart)
        .lte('work_date', monthEnd)
        .or('status.is.null,status.neq.backlog')

      if (!data) return

      // carry-over 중복 제거: content+project_id 기준 최신 work_date 1건만
      const uniqueMap = new Map<string, typeof data[0]>()
      for (const log of data) {
        const key = `${log.project_id ?? '__none__'}:${log.content}`
        const existing = uniqueMap.get(key)
        if (!existing || log.work_date > existing.work_date) {
          uniqueMap.set(key, log)
        }
      }

      const stats: DateStats = {}
      for (const log of uniqueMap.values()) {
        const date = log.work_date
        if (!stats[date]) stats[date] = { totalProgress: 0, taskCount: 0 }
        stats[date].totalProgress += log.progress ?? 0
        stats[date].taskCount += 1
      }
      setDateStats(stats)
    }

    fetchStats()
  }, [user, currentMonth])

  const monthStart = startOfMonth(currentMonth)
  const monthEnd = endOfMonth(currentMonth)
  const calendarStart = startOfWeek(monthStart, { weekStartsOn: 0 })
  const calendarEnd = endOfWeek(monthEnd, { weekStartsOn: 0 })
  const days = eachDayOfInterval({ start: calendarStart, end: calendarEnd })

  const goToPrevMonth = () => setCurrentMonth(subMonths(currentMonth, 1))
  const goToNextMonth = () => setCurrentMonth(addMonths(currentMonth, 1))

  function getAvgProgress(dateStr: string) {
    const s = dateStats[dateStr]
    if (!s || s.taskCount === 0) return null
    return s.totalProgress / s.taskCount
  }

  function getActivityClass(dateStr: string, isCurrentMonth: boolean) {
    if (!isCurrentMonth) return 'text-gray-300'
    const avg = getAvgProgress(dateStr)
    if (avg === null) return 'text-gray-700 hover:bg-gray-100'
    if (avg >= 80) return 'bg-primary-500 text-white font-medium hover:bg-primary-600'
    if (avg >= 40) return 'bg-primary-300 text-white font-medium hover:bg-primary-400'
    return 'bg-primary-100 text-primary-700 font-medium hover:bg-primary-200'
  }

  function getTooltip(dateStr: string, isCurrentMonth: boolean) {
    const parts: string[] = []
    const holidayName = isCurrentMonth ? holidayMap.get(dateStr) : undefined
    if (holidayName) parts.push(`🎌 ${holidayName}`)
    const s = dateStats[dateStr]
    if (s && s.taskCount > 0) {
      const avg = Math.round(s.totalProgress / s.taskCount)
      parts.push(`${s.taskCount}개 업무 · 평균 ${avg}%`)
    } else if (isCurrentMonth) {
      parts.push('기록 없음')
    }
    return parts.length > 0 ? parts.join(' · ') : undefined
  }

  return (
    <div>
      {/* 월 네비게이션 */}
      <div className="flex items-center justify-between mb-4">
        <button onClick={goToPrevMonth} className="p-1.5 hover:bg-gray-100 rounded-lg transition">
          <svg className="w-5 h-5 text-gray-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
        </button>
        <h2 className="text-sm font-semibold text-gray-900">
          {format(currentMonth, 'yyyy년 M월', { locale: ko })}
        </h2>
        <button onClick={goToNextMonth} className="p-1.5 hover:bg-gray-100 rounded-lg transition">
          <svg className="w-5 h-5 text-gray-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
        </button>
      </div>

      {/* 요일 헤더 */}
      <div className="grid grid-cols-7 gap-1.5 mb-0.5">
        {WEEK_DAYS.map((day, i) => (
          <div
            key={day}
            className={`text-center text-[10px] font-medium py-0.5 ${
              i === 0 ? 'text-red-500' : i === 6 ? 'text-blue-500' : 'text-gray-400'
            }`}
          >
            {day}
          </div>
        ))}
      </div>

      {/* 날짜 그리드 */}
      <div className="grid grid-cols-7 gap-1.5">
        {days.map((day) => {
          const dateStr = format(day, 'yyyy-MM-dd')
          const isSelected = isSameDay(day, parseISO(selectedDate))
          const isCurrentMonth = isSameMonth(day, currentMonth)
          const holidayName = isCurrentMonth ? holidayMap.get(dateStr) : undefined
          const dow = day.getDay()

          const baseTextColor = !isCurrentMonth
            ? ''
            : holidayName || dow === 0
              ? 'text-red-500'
              : dow === 6
                ? 'text-blue-500'
                : ''

          const activityClass = getActivityClass(dateStr, isCurrentMonth)
          const hasActivity = getAvgProgress(dateStr) !== null
          const textColorClass = hasActivity ? '' : baseTextColor

          return (
            <button
              key={dateStr}
              onClick={() => onDateSelect(dateStr)}
              title={getTooltip(dateStr, isCurrentMonth)}
              className={`aspect-square flex items-center justify-center text-[11px] transition-all rounded-md ${activityClass} ${textColorClass} ${isSelected ? 'ring-1 ring-primary-500 font-bold' : ''}`}
            >
              {format(day, 'd')}
            </button>
          )
        })}
      </div>

      {/* 범례 */}
      <div className="flex items-center gap-2.5 mt-2">
        <span className="text-[10px] text-gray-400">진척도</span>
        {[
          { cls: 'bg-gray-100', label: '없음' },
          { cls: 'bg-primary-100', label: '낮음' },
          { cls: 'bg-primary-300', label: '보통' },
          { cls: 'bg-primary-500', label: '높음' },
        ].map(({ cls, label }) => (
          <div key={label} className="flex items-center gap-0.5">
            <div className={`w-2.5 h-2.5 rounded-sm ${cls}`} />
            <span className="text-[10px] text-gray-400">{label}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
