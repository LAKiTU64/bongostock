import type { Locale as AntdLocale } from 'antdv-next/dist/locale/index'

import antdEnUS from 'antdv-next/locale/en_US'
import antdZhCN from 'antdv-next/locale/zh_CN'

import type { Language } from '@/stores/general'

import { LANGUAGE } from '@/constants'

export function getAntdLocale(language: Language = LANGUAGE.EN_US) {
  const antdLanguage: Record<Language, AntdLocale> = {
    [LANGUAGE.ZH_CN]: antdZhCN,
    [LANGUAGE.EN_US]: antdEnUS,
  }

  return antdLanguage[language]
}
