export const KUROCAT_PET_SIZE = { width: 180, height: 160 } as const

/** macOS window sizes are logical points. Other platforms keep physical-pixel sizing. */
export function compactPetLayout(scalePercent: number, displayScale: number) {
  const scale = scalePercent / 100
  const factor = scale / displayScale
  const width = KUROCAT_PET_SIZE.width * factor
  const height = KUROCAT_PET_SIZE.height * factor
  const left = 6 * factor
  return { scale, left, width, height, windowWidth: width + left, windowHeight: height + factor }
}
