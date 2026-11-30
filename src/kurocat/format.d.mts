import type { KeyboardColors, KurocatRuntime } from './runtime'

export const KUROCAT_COMPATIBILITY: '1.6.2'
export const MAX_SKIN_BYTES: number

export function validateSkin(
  spec: KurocatRuntime['spec'],
  kind: 'cat' | 'keyboard',
  source: string,
): { name: string, author: string } & (
  | { kind: 'cat', raw: Record<string, unknown> }
  | { kind: 'keyboard', colors: KeyboardColors }
)
