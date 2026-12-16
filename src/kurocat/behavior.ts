// Only full-body actions are exclusive. Independent feedback (e.g. key glow)
// and the alert feed's read state / cooldown do not belong to that lock.
export class PetBehavior {
  private visible = true
  private secure = false
  private action: 'normal' | 'drag' | 'alert' = 'normal'
  private alertStart = 0
  private petUntil = 0
  chime = ''

  get dragging() {
    return this.action === 'drag'
  }

  get alerting() {
    return this.action === 'alert'
  }

  get acceptsInput() {
    return this.visible && !this.dragging
  }

  get canMoveLimbs() {
    return this.acceptsInput && !this.alerting
  }

  setEnvironment(visible: boolean, secure: boolean) {
    this.visible = visible
    this.secure = secure
    if (!visible || secure) {
      this.clearTransient()
      if (!visible) this.action = 'normal'
    }
  }

  clearTransient() {
    this.stopAlert()
    this.petUntil = 0
    this.chime = ''
  }

  startDrag() {
    this.clearTransient()
    this.action = 'drag'
  }

  endDrag() {
    if (this.dragging) this.action = 'normal'
  }

  startAlert(now: number) {
    if (!this.acceptsInput || this.secure || this.alerting) return false
    this.clearTransient()
    this.action = 'alert'
    this.alertStart = now
    return true
  }

  stopAlert() {
    if (this.alerting) this.action = 'normal'
  }

  alertSeconds(now: number, duration: number) {
    if (!this.alerting) return undefined
    const seconds = (now - this.alertStart) / 1000
    if (seconds < duration) return seconds
    this.stopAlert()
    return undefined
  }

  pet(now: number, duration: number) {
    if (!this.canMoveLimbs || this.secure) return false
    this.petUntil = Math.max(this.petUntil, now + duration)
    return true
  }

  isPetting(now: number) {
    return now < this.petUntil
  }

  announce(time: string) {
    // Consume the event once; clearing an interruption must never replay it.
    this.chime = this.canMoveLimbs && !this.secure ? time : ''
  }
}
