export const maxSourceImageBytes = 100 * 1024 * 1024
export type ImageStage = 'Preparing image' | 'Converting image' | 'Optimizing image'
export type PreparedImage = { primary: Blob; thumbnail: Blob; width: number; height: number }

export function isVideoFile(file: File) {
  return /\.(mp4|webm)$/i.test(file.name) || /^video\/(mp4|webm)$/.test(file.type)
}

export async function photoFormat(file: File) {
  if (file.size === 0 || file.size > maxSourceImageBytes) throw new Error('Choose a non-empty photo no larger than 100 MiB.')
  const bytes = new Uint8Array(await file.slice(0, 64).arrayBuffer())
  const word = (offset: number, length = 4) => String.fromCharCode(...bytes.slice(offset, offset + length))
  if (/\.dng$/i.test(file.name)) {
    if (word(0) !== 'II*\0' && word(0) !== 'MM\0*') throw new Error('This DNG is damaged or is not an Apple iPhone DNG.')
    return 'image/x-adobe-dng'
  }
  if (/\.(cr2|cr3|nef|arw|raf|rw2|orf|raw|tiff?)$/i.test(file.name)) {
    throw new Error('This RAW or TIFF format is unsupported. Use an Apple iPhone DNG or a supported photo.')
  }
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg'
  if ([137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte)) return 'image/png'
  if (word(0) === 'RIFF' && word(8) === 'WEBP') return 'image/webp'
  if (word(4) === 'ftyp' && (
    /^(heic|heix|hevc|hevx|mif1|msf1|tmap)$/.test(word(8)) ||
    [...Array(12).keys()].some(index => /^(heic|heix|hevc|hevx)$/.test(word(16 + index * 4)))
  )) return 'image/heic'
  throw new Error('Unsupported or damaged photo. Choose a JPEG, PNG, WebP, or HEIC/HEIF file.')
}

export function scaled(width: number, height: number, edge: number) {
  const ratio = Math.min(1, edge / Math.max(width, height))
  return [Math.max(1, Math.round(width * ratio)), Math.max(1, Math.round(height * ratio))] as const
}

export async function preparePixels(
  image: ImageBitmap | HTMLImageElement | OffscreenCanvas,
  report: (stage: ImageStage) => void,
  createCanvas: (width: number, height: number) => OffscreenCanvas | HTMLCanvasElement,
): Promise<PreparedImage> {
  const size = 'naturalWidth' in image ? [image.naturalWidth, image.naturalHeight] : [image.width, image.height]
  let primary: OffscreenCanvas | HTMLCanvasElement | undefined
  let thumbnail: OffscreenCanvas | HTMLCanvasElement | undefined
  try {
    if (size[0] * size[1] > 64_000_000) throw new Error('This photo exceeds the 64 megapixel preparation limit.')
    report('Optimizing image')
    const [width, height] = scaled(size[0], size[1], 3840)
    const [thumbWidth, thumbHeight] = scaled(width, height, 640)
    primary = createCanvas(width, height)
    thumbnail = createCanvas(thumbWidth, thumbHeight)
    const draw = (canvas: typeof primary, source: CanvasImageSource) => {
      if (!canvas) throw new Error('Image canvas is unavailable.')
      const context = canvas.getContext('2d', { alpha: true, colorSpace: 'srgb' })
      if (!context || !('drawImage' in context)) throw new Error('Image canvas is unavailable.')
      context.imageSmoothingQuality = 'high'
      context.drawImage(source, 0, 0, canvas.width, canvas.height)
    }
    draw(primary, image)
    draw(thumbnail, primary)
    if ('close' in image) image.close()
    function encodeNative(canvas: NonNullable<typeof primary>, quality: number) {
      return 'convertToBlob' in canvas
        ? canvas.convertToBlob({ type: 'image/webp', quality })
        : new Promise<Blob>((resolve, reject) => {
            canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Image encoding failed.')), 'image/webp', quality)
          })
    }
    const probe = createCanvas(1, 1)
    probe.getContext('2d')
    const nativeWebp = (await encodeNative(probe, 0.85)).type === 'image/webp'
    async function encode(canvas: NonNullable<typeof primary>, quality: number) {
      if (nativeWebp) return encodeNative(canvas, quality)
      // Safari may decode WebP but fall back to PNG when asked to encode it.
      const context = canvas.getContext('2d', { colorSpace: 'srgb' })
      if (!context || !('getImageData' in context)) throw new Error('Image pixels are unavailable.')
      try {
        const { default: encodeWebp } = await import('@jsquash/webp/encode.js')
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height)
        const encoded = await encodeWebp(pixels, { quality: Math.round(quality * 100), method: 4 })
        return new Blob([encoded], { type: 'image/webp' })
      } catch {
        return encodeNative(canvas, quality)
      }
    }
    let output = await encode(primary, 0.9)
    if (output.type === 'image/webp' && output.size > 3 * 1024 * 1024) output = await encode(primary, 0.85)
    return { primary: output, thumbnail: await encode(thumbnail, 0.82), width, height }
  } finally {
    if ('close' in image) image.close()
    if (primary) primary.width = primary.height = 1
    if (thumbnail) thumbnail.width = thumbnail.height = 1
  }
}
