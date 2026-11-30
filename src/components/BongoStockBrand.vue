<script setup lang="ts">
import symbol from '@/assets/bongostock-symbol.svg'
</script>

<template>
  <div class="bongostock-brand">
    <img
      alt=""
      class="brand-symbol"
      :src="symbol"
    >
    <div class="brand-identity">
      <span
        aria-label="BongoStock"
        class="brand-wordmark"
        role="img"
      />
      <slot />
    </div>
  </div>
</template>

<style scoped>
.bongostock-brand {
  display: flex;
  align-items: center;
  gap: var(--brand-gap, 7px);
  min-width: 0;
}

.brand-symbol {
  flex: none;
  width: var(--brand-symbol-size, 27px);
  height: var(--brand-symbol-size, 27px);
  border: 1px solid var(--settings-line);
  border-radius: var(--brand-symbol-radius, 6px);
}

.brand-identity {
  display: grid;
  min-width: 0;
}

.brand-wordmark {
  display: block;
  width: var(--brand-wordmark-width, 95px);
  max-width: 100%;
  aspect-ratio: 131.19 / 24;
  background-color: currentColor;
  mask: url('@/assets/bongostock-wordmark.svg') center / contain no-repeat;
}
</style>
