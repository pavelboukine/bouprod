import { preparePixels, scaled } from './image-processing'
import type { ImageStage } from './image-processing'

async function decodeAppleRaw(file: File) {
  const { default: LibRaw } = await import('libraw-wasm')
  const decoder = new LibRaw()
  let pixels
  try {
    await decoder.open(new Uint8Array(await file.arrayBuffer()), {
      halfSize: false, outputBps: 8, outputColor: 1, useCameraWb: true,
      useCameraMatrix: 3, gamm: [1 / 2.4, 12.92],
    })
    const metadata = await decoder.metadata(true)
    if (!metadata?.dng_version || metadata.camera_make !== 'Apple' || !/^iPhone/i.test(metadata.camera_model ?? '')) {
      throw new Error('This RAW variant is unsupported. Use a DNG from an Apple iPhone.')
    }
    if (!metadata.raw_width || !metadata.raw_height || metadata.raw_width * metadata.raw_height > 64_000_000) {
      throw new Error('The RAW image dimensions are unavailable or exceed 64 megapixels.')
    }
    // imageData processes the RAW image; the decoder's thumbnail API is never used.
    pixels = await decoder.imageData()
    if (!pixels || pixels.bits !== 8 || pixels.colors !== 3 || pixels.width !== metadata.width ||
      pixels.height !== metadata.height || pixels.data.length !== pixels.width * pixels.height * 3) {
      throw new Error('The decoder did not produce the expected full-resolution RAW image.')
    }
  } finally {
    decoder.dispose()
  }

  const [width, height] = scaled(pixels.width, pixels.height, 3840)
  const canvas = new OffscreenCanvas(width, height)
  const context = canvas.getContext('2d', { colorSpace: 'srgb' })
  if (!context) throw new Error('RAW image canvas is unavailable.')
  const resized = context.createImageData(width, height)
  // Resample straight into the bounded RGBA target. No full-sized RGBA copy.
  const sx = pixels.width / width
  const sy = pixels.height / height
  for (let y = 0; y < height; y++) {
    const py = (y + 0.5) * sy - 0.5
    const top = Math.floor(py)
    const bottom = Math.min(top + 1, pixels.height - 1)
    const fy = py - top
    for (let x = 0; x < width; x++) {
      const px = (x + 0.5) * sx - 0.5
      const left = Math.floor(px)
      const right = Math.min(left + 1, pixels.width - 1)
      const fx = px - left
      const output = (y * width + x) * 4
      const a = (top * pixels.width + left) * 3
      const b = (top * pixels.width + right) * 3
      const c = (bottom * pixels.width + left) * 3
      const d = (bottom * pixels.width + right) * 3
      for (let channel = 0; channel < 3; channel++) {
        const upper = pixels.data[a + channel] * (1 - fx) + pixels.data[b + channel] * fx
        const lower = pixels.data[c + channel] * (1 - fx) + pixels.data[d + channel] * fx
        resized.data[output + channel] = upper * (1 - fy) + lower * fy
      }
      resized.data[output + 3] = 255
    }
  }
  context.putImageData(resized, 0, 0)
  return canvas
}

self.onmessage = async ({ data }: MessageEvent<{ file: File; format: string }>) => {
  const report = (stage: ImageStage) => self.postMessage({ stage })
  report('Converting image')
  let image
  try {
    image = data.format === 'image/x-adobe-dng'
      ? await decodeAppleRaw(data.file)
      : await createImageBitmap(data.file.slice(0, data.file.size, data.format), {
        imageOrientation: 'from-image', colorSpaceConversion: 'default',
      })
  } catch (error) {
    self.postMessage({ error: data.format === 'image/x-adobe-dng' && error instanceof Error
      ? `Could not decode this Apple DNG. ${error.message.slice(0, 180)}`
      : 'The photo could not be decoded. It may be damaged or unsupported by this browser.' })
    return
  }

  try {
    self.postMessage({ image: await preparePixels(image, report, (width, height) => new OffscreenCanvas(width, height)) })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'Photo preparation failed.' })
  } finally {
    if (image instanceof OffscreenCanvas) image.width = image.height = 1
  }
}
