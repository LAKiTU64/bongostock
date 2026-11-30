export const KUROCAT_PET_SIZE = { width: 180, height: 160 } as const

/** macOS window sizes are logical points. Other platforms keep physical-pixel sizing. */
export function compactPetLayout(scalePercent: number, displayScale: number) {
  const scale = scalePercent / (100 * displayScale)
  const width = KUROCAT_PET_SIZE.width * scale
  const height = KUROCAT_PET_SIZE.height * scale
  const left = 6 * scale
  return { scale, left, width, height, windowWidth: width + left, windowHeight: height + 5 * scale }
}
