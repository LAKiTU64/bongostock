type Viewport = Pick<HTMLElement, 'clientHeight' | 'scrollHeight' | 'scrollTop'>
type WheelInput = Pick<WheelEvent, 'deltaMode' | 'deltaX' | 'deltaY' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>
type KeyInput = Pick<KeyboardEvent, 'key' | 'repeat' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>
const gestureGap = 220
const minDistance = 28

// A short filtered list may not scroll at all. Conversely, restoring a saved
// offset can scroll a long list to the end without any input from the user.
export function createNewsPaging(options: {
  viewport: () => Viewport | undefined
  enabled: () => boolean
  load: (signal: AbortSignal) => void
}, now = () => performance.now()) {
  let lastInput = -Infinity
  let distance = 0
  let consumed = false
  let intent: AbortController | undefined

  function reset() {
    lastInput = -Infinity
    distance = 0
    consumed = false
    intent?.abort()
    intent = undefined
  }

  // Check both before and after native scrolling. One flick, including its
  // momentum, can consume at most one cursor even when no new rows match.
  function scroll() {
    const el = options.viewport()
    if (!el || el.clientHeight <= 0 || el.scrollHeight - el.clientHeight - el.scrollTop > 12) {
      intent?.abort()
      intent = undefined
      return
    }
    if (consumed || distance < minDistance || now() - lastInput > gestureGap) return
    consumed = true
    if (!options.enabled()) return
    intent = new AbortController()
    options.load(intent.signal)
  }

  function wheel(event: WheelInput) {
    const { deltaMode, deltaX, deltaY } = event
    if (!Number.isFinite(deltaY) || !Number.isFinite(deltaX) || ![0, 1, 2].includes(deltaMode)) return
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || Math.abs(deltaX) >= Math.abs(deltaY)) return
    if (deltaY < 0) return reset()
    const time = now()
    if (time - lastInput > gestureGap) {
      distance = 0
      consumed = false
    }
    lastInput = time
    distance += deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? minDistance : deltaY
    scroll()
  }

  function keydown(event: KeyInput) {
    if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    if (['ArrowUp', 'PageUp', 'Home'].includes(event.key)) return reset()
    if (!['ArrowDown', 'PageDown', 'End'].includes(event.key)) return
    lastInput = now()
    distance = minDistance
    consumed = false
    scroll()
  }

  return { reset, wheel, scroll, keydown }
}
