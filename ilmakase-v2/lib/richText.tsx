import React from 'react'

// **텍스트** + URL → 볼드/링크 렌더링
export function renderBoldText(text: string): React.ReactNode[] {
  // **bold** 또는 URL 패턴 분리
  const parts = text.split(/(https?:\/\/[^\s]+|\*\*[\s\S]+?\*\*)/g)
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={i} className="font-semibold">{part.slice(2, -2)}</strong>
    }
    if (/^https?:\/\//.test(part)) {
      return (
        <a
          key={i}
          href={part}
          target="_blank"
          rel="noopener noreferrer"
          onClick={e => e.stopPropagation()}
          className="text-primary-500 hover:text-primary-600 underline break-all"
        >
          {part}
        </a>
      )
    }
    return part
  })
}
