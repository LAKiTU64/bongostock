<script setup lang="ts">
import { LANGUAGE } from '@/constants'
import SettingsSelect from '@/pages/preference/components/SettingsSelect.vue'
import { useGeneralStore } from '@/stores/general'

const generalStore = useGeneralStore()
const options = [
  { label: '简体中文', value: LANGUAGE.ZH_CN },
  { label: 'English', value: LANGUAGE.EN_US },
]
</script>

<template>
  <div class="settings-row">
    <label for="settings-language">{{ $t('pages.preference.general.labels.language') }}</label>
    <SettingsSelect
      id="settings-language"
      :label="$t('pages.preference.general.labels.language')"
      :model-value="generalStore.appearance.language ?? LANGUAGE.EN_US"
      :options="options"
      @update:model-value="generalStore.appearance.language = $event"
    />
  </div>
</template>
