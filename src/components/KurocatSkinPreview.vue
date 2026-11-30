<script setup lang="ts">
import { ref, watch } from 'vue'

import type { SkinEntryOfEitherKind } from '@/kurocat/catalog'

import { loadKurocat } from '@/kurocat/runtime'

const props = defineProps<{ item: SkinEntryOfEitherKind }>()
const canvas = ref<HTMLCanvasElement>()

watch([canvas, () => props.item], async ([element, item], _, onCleanup) => {
  const context = element?.getContext('2d')
  if (!context) return
  let stale = false
  onCleanup(() => {
    stale = true
  })
  const { renderer } = await loadKurocat()
  if (stale) return
  if (item.kind === 'keyboard') {
    renderer.drawKeyboardCardPreview(context, item.colors)
    return
  }

  const { skin } = item
  const state = renderer.createDefaultState()
  const draw = () => {
    if (!stale) renderer.drawScene(context, skin, state)
  }
  renderer.preloadDecorations(skin.decorations)
  renderer.preloadPartTextures(skin)
  if (skin.renderStyle) renderer.preloadSpecialAssets(skin.renderStyle, draw)
  draw()
  const images = [...Object.values(skin.partTextures ?? {}), ...(skin.decorations ?? []).flatMap(deco => deco.png ?? [])]
  await Promise.allSettled(images.map((source) => {
    const image = new Image()
    image.src = source.startsWith('data:') ? source : `data:image/png;base64,${source}`
    return image.decode()
  }))
  requestAnimationFrame(draw)
})
</script>

<template>
  <canvas
    ref="canvas"
    aria-hidden="true"
    height="128"
    width="144"
  />
</template>
