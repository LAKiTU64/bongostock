import { LANGUAGE } from '../constants'

export type Language = typeof LANGUAGE[keyof typeof LANGUAGE]

export function normalizeLanguage(locale?: string): Language {
  return typeof locale === 'string' && /^zh(?:[-_]|$)/i.test(locale) ? LANGUAGE.ZH_CN : LANGUAGE.EN_US
}
