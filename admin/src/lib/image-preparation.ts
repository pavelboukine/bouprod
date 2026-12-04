import { photoFormat, preparePixels } from './image-processing'
import type { ImageStage, PreparedImage } from './image-processing'
export { isVideoFile, maxSourceImageBytes } from './image-processing'
export type { ImageStage } from './image-processing'

let preparation = Promise.resolve()

export function preparePhoto(file: File, report: (stage: ImageStage) => void, signal: AbortSignal) {
  const task = preparation.then(() => {
    signal.throwIfAborted()
    return decodePhoto(file, report, AbortSignal.any([signal, AbortSignal.timeout(60_000)]))
  })
  preparation = task.then(() => {}, () => {})
  return task
}

async function decodePhoto(file: File, report: (stage: ImageStage) => void, signal: AbortSignal): Promise<PreparedImage> {
  report('Preparing image')
  const format = await photoFormat(file)
  signal.throwIfAborted()
  if (typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined') {
    try {
      return await new Promise<PreparedImage>((resolve, reject) => {
        const worker = new Worker(new URL('./image-preparation.worker.ts', import.meta.url), { type: 'module' })
        function stop() {
          worker.terminate()
          signal.removeEventListener('abort', abort)
        }
        function abort() { stop(); reject(signal.reason) }
        signal.addEventListener('abort', abort, { once: true })
        worker.onmessage = ({ data }) => {
          if (data.stage) { report(data.stage); return }
          stop()
          if (data.error) reject(new Error(data.error))
          else resolve(data.image)
        }
        worker.onerror = () => { stop(); reject(new Error('The image worker failed.')) }
        worker.postMessage({ file, format })
      })
    } catch (error) {
      signal.throwIfAborted()
      if (format !== 'image/heic') throw error
    }
  }
  if (format === 'image/x-adobe-dng') throw new Error('This browser lacks the worker support required for full-resolution Apple DNG decoding.')
  // Some browsers support native HEIC through HTMLImageElement only.
  report('Converting image')
  const url = URL.createObjectURL(file.slice(0, file.size, format))
  try {
    const image = new Image()
    image.src = url
    try { await image.decode() } catch {
      throw new Error(format === 'image/heic'
        ? 'This browser could not decode the HEIC photo. Try the original in a recent Safari version.'
        : 'The photo could not be decoded. It may be damaged.')
    }
    signal.throwIfAborted()
    return await preparePixels(image, report, (width, height) => Object.assign(document.createElement('canvas'), { width, height }))
  } finally {
    URL.revokeObjectURL(url)
  }
}
