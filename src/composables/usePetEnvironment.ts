import { invoke } from '@tauri-apps/api/core'
import { warn } from '@tauri-apps/plugin-log'
import { onScopeDispose, ref, watch } from 'vue'

import { useCatStore } from '@/stores/cat'
import { isMac } from '@/utils/platform'

interface PetEnvironment {
  fullscreen: boolean
  audioActive: boolean
}

export function usePetEnvironment() {
  const cat = useCatStore()
  const fullscreenHidden = ref(false)
  const musicHeadphones = ref(false)
  const chime = ref('')

  if (isMac) {
    watch(() => cat.window.fullscreenOverlay, enabled => invoke('set_fullscreen_overlay', { enabled }), { immediate: true })
  }

  watch([() => cat.window.autoHideFullscreen, () => cat.musicHeadphones, () => cat.window.visible], ([fullscreen, audio, visible], _, cleanup) => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let audioSince = 0
    let audioLastSeen = 0
    if (!fullscreen || !visible) fullscreenHidden.value = false
    if (!audio || !visible) musicHeadphones.value = false
    if (!visible || (!fullscreen && !audio)) return

    async function sample() {
      try {
        const result = await invoke<PetEnvironment>('pet_environment', { checkFullscreen: fullscreen, checkAudio: audio })
        if (stopped) return
        fullscreenHidden.value = result.fullscreen
        const now = Date.now()
        if (result.audioActive) {
          if (!audioSince) audioSince = now
          audioLastSeen = now
          if (now - audioSince >= 1000) musicHeadphones.value = true
        } else if (now - audioLastSeen > 1700) {
          audioSince = 0
          musicHeadphones.value = false
        }
      } catch (error) {
        if (stopped) return
        fullscreenHidden.value = false
        musicHeadphones.value = false
        void warn(`[pet] Environment observer: ${String(error)}`)
        return
      }
      if (!stopped) timer = setTimeout(sample, fullscreen ? 500 : 1000)
    }

    void sample()
    cleanup(() => {
      stopped = true
      clearTimeout(timer)
    })
  }, { immediate: true })

  watch(() => cat.hourlyAnnouncement, (enabled, _, cleanup) => {
    chime.value = ''
    if (!enabled) return
    let clearChime: ReturnType<typeof setTimeout> | undefined
    let nextHour: ReturnType<typeof setTimeout>
    function schedule() {
      const now = new Date()
      const hour = new Date(now)
      hour.setHours(now.getHours() + 1, 0, 0, 0)
      nextHour = setTimeout(() => {
        if (Date.now() - hour.getTime() < 5000 && cat.window.visible && !fullscreenHidden.value) {
          chime.value = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(hour)
          clearChime = setTimeout(() => {
            chime.value = ''
          }, 5000)
        }
        schedule()
      }, Math.max(1, hour.getTime() - now.getTime()))
    }
    schedule()
    cleanup(() => {
      clearTimeout(nextHour)
      clearTimeout(clearChime)
    })
  }, { immediate: true })

  onScopeDispose(() => {
    chime.value = ''
  })
  return { fullscreenHidden, musicHeadphones, chime }
}
