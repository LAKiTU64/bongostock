import type { KurocatKeycap } from './runtime'

const burstLength = 4
const burstWindowMs = 1500
const enterGapMs = 450
const flourishCooldownMs = 900
const reachMs = 150
const contactMs = 55
const returnMs = 185

// The setting used to describe the whole chord. Respect an explicit boolean
// even when a persisted record still contains the previous field.
export function hydrateTailSetting(source: Record<string, unknown>) {
  const { typingMode, ...state } = source
  if (typeof state.smartTail !== 'boolean' && (typingMode !== undefined || 'smartTail' in state)) {
    state.smartTail = typingMode !== 'foot' && typingMode !== 'paws'
  }
  return state
}

function ease(t: number) {
  return t * t * (3 - 2 * t)
}

export class SmartTail {
  // Keep only the four latest timestamps, never the sequence of characters.
  private readonly times: number[] = []
  private lastFlourish = -Infinity
  private stroke?: { cap: KurocatKeycap, start: number, releaseAt: number }

  reset() {
    this.times.length = 0
    this.lastFlourish = -Infinity
    this.stroke = undefined
  }

  // The caller has already removed key repeats and suppressed private input.
  wantsEnter(code: string, now: number, shortcut: boolean) {
    if (shortcut) {
      this.times.length = 0
      return false
    }
    if (code === 'Enter' || code === 'NumpadEnter') {
      const burst = this.times.length === burstLength
        && now - this.times[0] <= burstWindowMs
        && now - this.times[this.times.length - 1] <= enterGapMs
        && now - this.lastFlourish >= flourishCooldownMs
      this.times.length = 0
      return burst
    }
    if (/^(?:Key[A-Z]|Digit\d|Space|Backquote|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Comma|Period|Slash)$/.test(code)) {
      if (this.times.length === burstLength) this.times.shift()
      this.times.push(now)
    } else if (!code.startsWith('Shift')) {
      this.times.length = 0
    }
    return false
  }

  tryStrike(cap: KurocatKeycap, now: number, flourish: boolean) {
    if (this.stroke && now < this.stroke.releaseAt + returnMs) return false
    this.stroke = { cap, start: now, releaseAt: Infinity }
    if (flourish) this.lastFlourish = now
    return true
  }

  release(now: number) {
    if (this.stroke) this.stroke.releaseAt = Math.max(now, this.stroke.start + reachMs + contactMs)
  }

  sample(now: number) {
    const stroke = this.stroke
    if (!stroke) return
    const age = Math.max(0, now - stroke.start)
    const retreat = Math.max(0, now - stroke.releaseAt)
    if (retreat >= returnMs) {
      this.stroke = undefined
      return
    }
    const reach = ease(Math.min(1, age / reachMs)) * (1 - ease(retreat / returnMs))
    const lift = age < 75 ? Math.sin(Math.PI * age / 75) * 7 : 0
    return { cap: stroke.cap, reach, lift }
  }
}
