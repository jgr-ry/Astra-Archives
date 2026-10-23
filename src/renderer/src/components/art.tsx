import type { DocKind } from '@shared/types'
import { KIND_TEXT } from '../lib/kinds'

/** Marca de Astra Archives: una estrella de cuatro puntas sobre una hoja. */
export function BrandMark({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <rect x="4" y="2.5" width="16" height="19" rx="3.5" fill="currentColor" opacity="0.16" />
      <path
        d="M12 5.5c.45 3.1 1.9 4.55 5 5-3.1.45-4.55 1.9-5 5-.45-3.1-1.9-4.55-5-5 3.1-.45 4.55-1.9 5-5Z"
        fill="currentColor"
      />
    </svg>
  )
}

/** Icono pequeño de cada tipo de documento (listas, pestañas, búsqueda). */
export function KindIcon({ kind, size = 20 }: { kind: DocKind; size?: number }) {
  const color = KIND_TEXT[kind].color
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true" style={{ flex: 'none' }}>
      {kind === 'presentation' ? (
        <>
          <rect x="1.5" y="4" width="17" height="12" rx="2.5" fill={color} />
          <rect x="4.5" y="7" width="7" height="1.6" rx=".8" fill="#fff" />
          <circle cx="13.5" cy="11.5" r="2" fill="#fff" opacity=".85" />
        </>
      ) : (
        <>
          <path
            d={
              kind === 'pdf'
                ? 'M5 1.5h7l4 4V16a2.5 2.5 0 0 1-2.5 2.5h-8.5A2.5 2.5 0 0 1 2.5 16V4A2.5 2.5 0 0 1 5 1.5Z'
                : 'M5 1.5h8.5A2.5 2.5 0 0 1 16 4v12a2.5 2.5 0 0 1-2.5 2.5H5A2.5 2.5 0 0 1 2.5 16V4A2.5 2.5 0 0 1 5 1.5Z'
            }
            transform="translate(.75 0)"
            fill={color}
          />
          {kind === 'document' && (
            <g fill="#fff">
              <rect x="6" y="6" width="8" height="1.5" rx=".75" />
              <rect x="6" y="9.25" width="8" height="1.5" rx=".75" opacity=".8" />
              <rect x="6" y="12.5" width="5" height="1.5" rx=".75" opacity=".8" />
            </g>
          )}
          {kind === 'spreadsheet' && (
            <g stroke="#fff" strokeWidth="1.3" fill="none" opacity=".95">
              <rect x="5.75" y="5.75" width="8.5" height="8.5" rx="1" />
              <path d="M5.75 10h8.5M10 5.75v8.5" />
            </g>
          )}
          {kind === 'pdf' && (
            <>
              <path d="M12.75 1.5v2.75a1.25 1.25 0 0 0 1.25 1.25h2.75" fill="#fff" opacity=".45" />
              <path
                d="M6 13.5c1.2-3.2 2.2-4.8 3-4.8.9 0 .1 3.5 1.1 3.5.8 0 1.2-1.6 2-1.6.6 0 .7.9 1.4.9"
                stroke="#fff"
                strokeWidth="1.4"
                strokeLinecap="round"
                fill="none"
              />
            </>
          )}
        </>
      )}
    </svg>
  )
}

/**
 * Miniaturas de «papel» para crear documentos. Cada una muestra la forma real del
 * documento que se va a crear: una página A4, una cuadrícula, una diapositiva 16:9…
 */
export function PaperArt({ kind }: { kind: DocKind }) {
  const color = KIND_TEXT[kind].color
  const paper = 'var(--paper)'
  const ink = 'var(--line-strong)'
  switch (kind) {
    case 'document':
      return (
        <svg width="92" height="122" viewBox="0 0 92 122" aria-hidden="true">
          <rect width="92" height="122" rx="4" fill={paper} />
          <rect x="12" y="16" width="44" height="6" rx="3" fill={color} />
          {[32, 40, 48, 56, 64].map((y, i) => (
            <rect key={y} x="12" y={y} width={i === 4 ? 46 : 68} height="3.5" rx="1.75" fill={ink} />
          ))}
          {[78, 86, 94].map((y, i) => (
            <rect key={y} x="12" y={y} width={i === 2 ? 30 : 68} height="3.5" rx="1.75" fill={ink} />
          ))}
        </svg>
      )
    case 'spreadsheet':
      return (
        <svg width="124" height="96" viewBox="0 0 124 96" aria-hidden="true">
          <rect width="124" height="96" rx="4" fill={paper} />
          <rect x="42" y="10" width="28" height="76" fill={color} opacity=".14" />
          <rect x="42" y="34" width="28" height="14" fill="none" stroke={color} strokeWidth="2" />
          <g stroke={ink} strokeWidth="1">
            {[22, 34, 48, 60, 72].map((y) => (
              <line key={y} x1="10" x2="114" y1={y} y2={y} />
            ))}
            {[42, 70, 98].map((x) => (
              <line key={x} x1={x} x2={x} y1="10" y2="86" />
            ))}
          </g>
          <rect x="10" y="10" width="104" height="76" fill="none" stroke={ink} />
        </svg>
      )
    case 'presentation':
      return (
        <svg width="140" height="80" viewBox="0 0 140 80" aria-hidden="true">
          <rect width="140" height="80" rx="4" fill={paper} />
          <rect x="14" y="16" width="62" height="7" rx="3.5" fill={ink} />
          <rect x="14" y="30" width="44" height="4" rx="2" fill={ink} opacity=".7" />
          <rect x="14" y="39" width="38" height="4" rx="2" fill={ink} opacity=".7" />
          <circle cx="104" cy="44" r="20" fill={color} />
          <rect x="84" y="56" width="40" height="12" rx="3" fill={color} opacity=".35" />
        </svg>
      )
    case 'pdf':
      return (
        <svg width="92" height="122" viewBox="0 0 92 122" aria-hidden="true">
          <path d="M4 0h64l24 24v94a4 4 0 0 1-4 4H4a4 4 0 0 1-4-4V4a4 4 0 0 1 4-4Z" fill={paper} />
          <path d="M68 0v20a4 4 0 0 0 4 4h20Z" fill={ink} />
          {[34, 42, 50, 58].map((y, i) => (
            <rect key={y} x="12" y={y} width={i === 3 ? 40 : 68} height="3.5" rx="1.75" fill={ink} />
          ))}
          <path
            d="M14 98c5-10 9-15 12-15 3.5 0 .5 11 4.5 11 3 0 4.5-5 7.5-5 2.4 0 2.6 3 5 3"
            stroke={color}
            strokeWidth="2.5"
            strokeLinecap="round"
            fill="none"
          />
          <line x1="12" x2="56" y1="106" y2="106" stroke={ink} strokeWidth="1.2" />
        </svg>
      )
  }
}
