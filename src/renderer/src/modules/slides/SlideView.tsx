import { memo, type ReactNode } from 'react'
import type { Presentation, Slide, SlideElement, Theme } from '@core/slides/model'
import { elementHtml, slideStyle, type RenderOptions } from '@core/slides/render'
import { cssToStyle } from './TextEditor'

/**
 * Vista de una diapositiva con el renderizador único (`@core/slides/render`). La usan el lienzo,
 * las miniaturas y el modo presentación. Cada elemento se vuelve a pintar solo si cambia.
 */

interface ElementProps {
  el: SlideElement
  theme: Theme
  mediaUrl: RenderOptions['mediaUrl']
  mode: RenderOptions['mode']
  prefix: string
  hideText: boolean
  hideCell: string | null
  anim: 'hidden' | 'enter' | undefined
}

const ElementView = memo(function ElementView(p: ElementProps) {
  const [r, c] = p.hideCell ? p.hideCell.split(':').map(Number) : []
  const html = elementHtml(p.el, p.theme, {
    mediaUrl: p.mediaUrl,
    mode: p.mode,
    idPrefix: p.prefix,
    hideTextOf: p.hideText ? p.el.id : undefined,
    hideCell: p.hideCell ? { id: p.el.id, r: r!, c: c! } : undefined,
    anim: p.anim ? { [p.el.id]: p.anim } : undefined
  })
  return <div style={{ display: 'contents' }} dangerouslySetInnerHTML={{ __html: html }} />
})

export interface SlideViewProps {
  slide: Slide
  pres: Presentation
  mediaUrl: RenderOptions['mediaUrl']
  mode: RenderOptions['mode']
  /** Prefijo único de esta vista (para los id de SVG). */
  prefix: string
  scale: number
  /** Elementos que sustituyen a los del modelo (vista previa al arrastrar). */
  overrides?: Map<string, SlideElement>
  hideTextOf?: string
  hideCell?: { id: string; r: number; c: number }
  anim?: Record<string, 'hidden' | 'enter'>
  children?: ReactNode
  className?: string
}

export function SlideView(p: SlideViewProps) {
  const style = cssToStyle(slideStyle(p.slide, p.pres, p.mediaUrl))
  return (
    <div
      className={`sl${p.className ? ` ${p.className}` : ''}`}
      style={{ ...style, transform: p.scale === 1 ? undefined : `scale(${p.scale})`, transformOrigin: '0 0' }}
    >
      {p.slide.elements.map((e) => {
        const el = p.overrides?.get(e.id) ?? e
        return (
          <ElementView
            key={e.id}
            el={el}
            theme={p.pres.theme}
            mediaUrl={p.mediaUrl}
            mode={p.mode}
            prefix={p.prefix}
            hideText={p.hideTextOf === e.id}
            hideCell={p.hideCell && p.hideCell.id === e.id ? `${p.hideCell.r}:${p.hideCell.c}` : null}
            anim={p.anim?.[e.id]}
          />
        )
      })}
      {p.children}
    </div>
  )
}
