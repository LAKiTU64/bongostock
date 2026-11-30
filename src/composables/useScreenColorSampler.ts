import { invoke } from '@tauri-apps/api/core'
import { message } from 'antdv-next'
import { onScopeDispose, ref } from 'vue'

import { isMac } from '@/utils/platform'
import { normalizeColor } from '@/utils/widgetColors'

const sampling = ref(false)

export function useScreenColorSampler(errorMessage: () => string) {
  const lifetime = new AbortController()
  const EyeDropper = (window as Window & {
    EyeDropper?: new () => { open: (options: { signal: AbortSignal }) => Promise<{ sRGBHex: string }> }
  }).EyeDropper
  const canSample = isMac || Boolean(EyeDropper)
  onScopeDispose(() => lifetime.abort())

  async function sampleColor(apply: (color: string) => void) {
    if (sampling.value || !canSample) return
    sampling.value = true
    try {
      const result = isMac
        ? await invoke<string | null>('sample_widget_color')
        : (await new EyeDropper!().open({ signal: lifetime.signal })).sRGBHex
      const color = normalizeColor(result)
      if (color && !lifetime.signal.aborted) apply(color)
    } catch (error) {
      if (!lifetime.signal.aborted && !(error instanceof DOMException && error.name === 'AbortError')) {
        message.error(errorMessage())
      }
    } finally {
      sampling.value = false
    }
  }

  return { canSample, sampling, sampleColor }
}
