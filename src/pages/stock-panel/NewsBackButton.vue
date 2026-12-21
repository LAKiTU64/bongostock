<script setup lang="ts">
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
</script>

<template>
  <button
    :aria-label="t('panelText.news.back')"
    class="news-back"
    :title="t('panelText.news.back')"
    type="button"
  >
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
    ><path d="m10 3-5 5 5 5" /></svg>
  </button>
</template>

<style scoped>
.news-back {
  display: grid;
  width: 21px;
  height: 19px;
  flex: none;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--panel-ink);
  cursor: pointer;
}
.news-back:hover {
  background: rgb(var(--panel-tint-rgb) / 7%);
}
.news-back:focus-visible {
  box-shadow: inset 0 0 0 1px var(--panel-muted);
}
svg {
  width: 13px;
  height: 13px;
  fill: none;
  stroke: currentcolor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}
</style>
