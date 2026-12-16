<script setup lang="ts">
import { useResizeObserver } from '@vueuse/core'
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

const props = defineProps<{ selected?: string }>()
const emit = defineEmits<{ activity: [] }>()
const { locale } = useI18n()
const strip = ref<HTMLElement>()
let drag: { id: number, x: number, left: number, moved: boolean } | undefined
let suppressClick = false

function reveal() {
  const el = strip.value
  if (!el || el.scrollWidth <= el.clientWidth) return
  const active = el.querySelector<HTMLElement>('[aria-selected="true"], [aria-pressed="true"]')
  if (!active) return
  const bounds = el.getBoundingClientRect()
  const tab = active.getBoundingClientRect()
  if (tab.left < bounds.left) el.scrollLeft -= bounds.left - tab.left
  else if (tab.right > bounds.right) el.scrollLeft += tab.right - bounds.right
}

watch([() => props.selected, locale], reveal, { flush: 'post' })
useResizeObserver(strip, reveal)
defineExpose({ reset: () => {
  if (strip.value) strip.value.scrollLeft = 0
} })

function wheel(event: WheelEvent) {
  const el = strip.value
  if (!el || el.scrollWidth <= el.clientWidth) return
  const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
  const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? el.clientWidth : 1
  el.scrollLeft = Math.min(el.scrollWidth - el.clientWidth, Math.max(0, el.scrollLeft + delta * unit))
  event.preventDefault()
  event.stopPropagation()
  emit('activity')
}

function pointerDown(event: PointerEvent) {
  if (event.button !== 0 || !event.isPrimary) return
  suppressClick = false
  const el = strip.value
  if (!el || el.scrollWidth <= el.clientWidth) return
  drag = { id: event.pointerId, x: event.clientX, left: el.scrollLeft, moved: false }
  // Keep a short press a native button click, even on the star SVG.
  const target = (event.target as Element).closest('button') ?? el
  target.setPointerCapture(event.pointerId)
}

function pointerMove(event: PointerEvent) {
  if (!strip.value || !drag || drag.id !== event.pointerId) return
  const dx = event.clientX - drag.x
  if (!drag.moved && Math.abs(dx) < 4) return
  drag.moved = true
  strip.value.scrollLeft = drag.left - dx
  event.preventDefault()
  emit('activity')
}

function pointerEnd(event: PointerEvent) {
  if (drag?.id !== event.pointerId) return
  suppressClick = drag.moved && event.type === 'pointerup'
  drag = undefined
}

function onClick(event: MouseEvent) {
  if (!suppressClick || event.detail === 0) return
  suppressClick = false
  event.preventDefault()
  event.stopPropagation()
}
</script>

<template>
  <div
    ref="strip"
    class="tab-strip"
    @click.capture="onClick"
    @lostpointercapture="pointerEnd"
    @pointercancel.stop="pointerEnd"
    @pointerdown.stop="pointerDown"
    @pointermove.stop="pointerMove"
    @pointerup.stop="pointerEnd"
    @wheel="wheel"
  >
    <slot />
  </div>
</template>

<style scoped>
.tab-strip {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: var(--tab-gap);
  overflow-x: auto;
  overflow-y: hidden;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
  user-select: none;
}

.tab-strip::-webkit-scrollbar {
  display: none;
}
</style>
