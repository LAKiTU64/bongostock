import { createI18n } from 'vue-i18n'

import { LANGUAGE } from '@/constants'

import enUS from './en-US.json'
import zhCN from './zh-CN.json'

export const i18n = createI18n({
  legacy: false,
  locale: LANGUAGE.EN_US,
  fallbackLocale: LANGUAGE.EN_US,
  messages: {
    [LANGUAGE.ZH_CN]: zhCN,
    [LANGUAGE.EN_US]: enUS,
  },
})
