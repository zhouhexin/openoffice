/**
 * 智能体图标组件 - 支持 SVG/图片 URL 和纯文字两种模式
 */
import { BASE } from '../lib/api'

type Props = {
  iconText?: string | null
  iconColor?: string | null
  iconUrl?: string | null
  name?: string
  size?: number
  className?: string
}

function resolveIconSrc(iconUrl?: string | null, iconText?: string | null): string {
  const raw = iconUrl || iconText || ''
  if (!raw) return ''
  if (raw.startsWith('http')) return raw
  if (raw.startsWith('/uploads/') || raw.startsWith('/api/')) {
    return `${BASE}/api/agent-proxy/icon?url=${encodeURIComponent(raw)}`
  }
  return raw
}

export default function AgentIcon({ iconText, iconColor, iconUrl, name, size = 24, className = '' }: Props) {
  const isImageIcon = iconUrl || (iconText && (iconText.startsWith('/') || iconText.startsWith('http')))
  const imgSrc = resolveIconSrc(iconUrl, iconText)

  const fallback = (
    <span
      className={`rounded flex items-center justify-center text-white shrink-0 ${className}`}
      style={{
        width: size,
        height: size,
        fontSize: size * 0.45,
        background: iconColor || '#165dff',
        display: isImageIcon ? 'none' : 'flex',
      }}
    >
      {(iconText && !iconText.startsWith('/') && !iconText.startsWith('http') ? iconText : null) || name?.[0] || '🤖'}
    </span>
  )

  if (isImageIcon && imgSrc) {
    return (
      <>
        <img
          src={imgSrc}
          alt={name || ''}
          className={`shrink-0 object-contain ${className}`}
          style={{ width: size, height: size }}
          onError={(e) => {
            const target = e.currentTarget
            target.style.display = 'none'
            const sib = target.nextElementSibling as HTMLElement
            if (sib) sib.style.display = 'flex'
          }}
        />
        {fallback}
      </>
    )
  }

  return fallback
}
