/**
 * Hint-pool selection, software volume scaling for PCM16 WAV, Windows playback
 * and a serial playback queue with stop / interrupt support.
 * @module dsh-local-voice/lib/audio
 */
import { spawn } from 'node:child_process'
import { mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { randomUUID } from 'node:crypto'

export const AUDIO_EXTENSIONS = new Set(['.wav', '.mp3', '.ogg', '.m4a', '.flac'])
const SAFE_NAME = /^[\w\u4e00-\u9fa5.-]{1,80}$/

export function abortError(message = 'playback stopped') {
  return Object.assign(new Error(message), { name: 'AbortError' })
}

/** Validate pool / file names so user input can never escape hintsDir. */
export function safeSegment(value) {
  if (typeof value !== 'string') return undefined
  const name = value.trim()
  if (!name || name === '.' || name === '..' || name.includes('..') || name.includes('/') || name.includes('\\')) return undefined
  return SAFE_NAME.test(name) ? name : undefined
}

/** Discover all hint pools (subdirectories) under hintsDir. */
export async function listPools(hintsDir) {
  try {
    const entries = await readdir(hintsDir, { withFileTypes: true })
    return entries
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && safeSegment(entry.name))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b, 'zh'))
  } catch {
    return []
  }
}

/** List playable hint files in `<hintsDir>/<pool>/`. */
export async function listHintFiles(hintsDir, pool) {
  const safePool = safeSegment(pool)
  if (!safePool) return []
  try {
    const entries = await readdir(join(hintsDir, safePool), { withFileTypes: true })
    return entries
      .filter((entry) => entry.isFile() && AUDIO_EXTENSIONS.has(extname(entry.name).toLowerCase()))
      .map((entry) => join(hintsDir, safePool, entry.name))
      .sort((a, b) => basename(a).localeCompare(basename(b), 'zh'))
  } catch {
    return []
  }
}

/** List only filenames of a pool for the settings UI. */
export async function listPoolFiles(hintsDir, pool) {
  return (await listHintFiles(hintsDir, pool)).map((file) => basename(file))
}

/** Resolve a single clip inside a pool with traversal protection. */
export function resolveHintFile(hintsDir, pool, fileName) {
  const safePool = safeSegment(pool)
  const safeFile = safeSegment(fileName)
  if (!safePool || !safeFile || !AUDIO_EXTENSIONS.has(extname(safeFile).toLowerCase())) return undefined
  return join(hintsDir, safePool, safeFile)
}

export async function saveHintFile(hintsDir, pool, fileName, data) {
  const target = resolveHintFile(hintsDir, pool, fileName)
  if (!target) throw new Error('invalid pool or file name')
  await mkdir(join(hintsDir, safeSegment(pool)), { recursive: true })
  await writeFile(target, data)
  return target
}

export async function deleteHintFile(hintsDir, pool, fileName) {
  const target = resolveHintFile(hintsDir, pool, fileName)
  if (!target) throw new Error('invalid pool or file name')
  await unlink(target)
  return target
}

/** Pick one clip, randomly or in rotation, avoiding an immediate repeat. */
export function pickHint(files, { random = true, lastPlayed, rng = Math.random } = {}) {
  if (!Array.isArray(files) || files.length === 0) return undefined
  if (files.length === 1) return files[0]
  if (!random) {
    const index = files.indexOf(lastPlayed)
    return files[(index + 1) % files.length]
  }
  const candidates = files.filter((file) => file !== lastPlayed)
  const usable = candidates.length > 0 ? candidates : files
  return usable[Math.floor(rng() * usable.length) % usable.length]
}

/** Backwards-compatible alias. */
export const pickRandomHint = (files, lastPlayed, rng) => pickHint(files, { random: true, lastPlayed, rng })

/**
 * Parse a RIFF/WAVE buffer. Returns null unless it is uncompressed PCM 16-bit,
 * so callers can fall back to playing the file untouched.
 */
export function parseWavPcm16(buffer) {
  if (buffer.length < 44 || buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') {
    return null
  }
  let fmt = null
  let dataStart = -1
  let dataSize = -1
  let offset = 12
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('ascii', offset, offset + 4)
    const size = buffer.readUInt32LE(offset + 4)
    const payload = offset + 8
    if (id === 'fmt ' && size >= 16 && payload + size <= buffer.length) {
      fmt = {
        audioFormat: buffer.readUInt16LE(payload),
        channels: buffer.readUInt16LE(payload + 2),
        sampleRate: buffer.readUInt32LE(payload + 4),
        bitsPerSample: buffer.readUInt16LE(payload + 14),
      }
    } else if (id === 'data') {
      dataStart = payload
      dataSize = Math.min(size, buffer.length - payload)
      break
    }
    offset = payload + size + (size % 2)
  }
  if (!fmt || fmt.audioFormat !== 1 || fmt.bitsPerSample !== 16 || dataStart < 0 || dataSize < 2) {
    return null
  }
  const frameBytes = 2 * Math.max(1, fmt.channels)
  return {
    ...fmt,
    dataStart,
    dataSize,
    frameBytes,
    frames: Math.floor(dataSize / frameBytes),
    seconds: Math.floor(dataSize / frameBytes) / Math.max(1, fmt.sampleRate),
  }
}

/** Seconds of audio in a PCM16 WAV buffer (0 when it cannot be parsed). */
export function wavSeconds(buffer) {
  return parseWavPcm16(buffer)?.seconds ?? 0
}

/**
 * Join PCM16 WAV buffers that share one format into a single WAV so several
 * synthesized chunks play back-to-back without a process start in between.
 * Returns null when any buffer is not PCM16 or the formats differ.
 */
export function concatWavPcm16(buffers) {
  if (!Array.isArray(buffers) || buffers.length === 0) return null
  const infos = buffers.map((buffer) => parseWavPcm16(buffer))
  if (infos.some((info) => !info)) return null
  const first = infos[0]
  if (infos.some((info) => info.channels !== first.channels || info.sampleRate !== first.sampleRate)) return null
  const dataBytes = infos.reduce((sum, info) => sum + info.frames * info.frameBytes, 0)
  const out = Buffer.alloc(44 + dataBytes)
  out.write('RIFF', 0)
  out.writeUInt32LE(36 + dataBytes, 4)
  out.write('WAVE', 8)
  out.write('fmt ', 12)
  out.writeUInt32LE(16, 16)
  out.writeUInt16LE(1, 20)
  out.writeUInt16LE(first.channels, 22)
  out.writeUInt32LE(first.sampleRate, 24)
  out.writeUInt32LE(first.sampleRate * first.frameBytes, 28)
  out.writeUInt16LE(first.frameBytes, 32)
  out.writeUInt16LE(16, 34)
  out.write('data', 36)
  out.writeUInt32LE(dataBytes, 40)
  let offset = 44
  buffers.forEach((buffer, index) => {
    const info = infos[index]
    const length = info.frames * info.frameBytes
    buffer.copy(out, offset, info.dataStart, info.dataStart + length)
    offset += length
  })
  return out
}

/**
 * Scale PCM 16-bit WAV samples in software without touching the system volume.
 * Returns null for non-PCM or compressed WAV so the caller can play as-is.
 */
export function scaleWavPcm16(buffer, volume) {
  const info = parseWavPcm16(buffer)
  if (!info) return null
  const out = Buffer.from(buffer)
  const samples = Math.floor(info.dataSize / 2)
  for (let i = 0; i < samples; i += 1) {
    const at = info.dataStart + i * 2
    const sample = Math.max(-32768, Math.min(32767, Math.round(out.readInt16LE(at) * volume)))
    out.writeInt16LE(sample, at)
  }
  return out
}

async function convertToWav(file) {
  const output = join(tmpdir(), `dsh-local-voice-${randomUUID()}.wav`)
  try {
    await new Promise((resolve, reject) => {
      const child = spawn('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-i', file, '-ar', '24000', '-ac', '1', '-c:a', 'pcm_s16le', output], {
        windowsHide: true,
        stdio: 'ignore',
      })
      child.once('error', reject)
      child.once('exit', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`))))
    })
    return output
  } catch {
    await unlink(output).catch(() => {})
    return undefined
  }
}

/**
 * Play one audio file on the host machine, resolving when playback finishes.
 * Never modifies system volume or mute state.
 */
export async function playAudio(file, options = {}) {
  const { volume = 1, signal, setChild, timeoutMs = 60_000 } = options
  if (signal?.aborted) throw abortError()
  let target = file
  const temporary = []
  try {
    if (extname(file).toLowerCase() !== '.wav') {
      const converted = await convertToWav(file)
      if (!converted) throw new Error(`unsupported audio format without ffmpeg: ${extname(file)}`)
      target = converted
      temporary.push(converted)
    }
    if (volume < 0.999) {
      const raw = await readFile(target)
      const scaled = scaleWavPcm16(raw, volume)
      if (scaled) {
        const scaledFile = join(tmpdir(), `dsh-local-voice-${randomUUID()}.wav`)
        await writeFile(scaledFile, scaled)
        target = scaledFile
        temporary.push(scaledFile)
      }
    }
    if (signal?.aborted) throw abortError()
    const script = "$ErrorActionPreference='Stop'; $p=New-Object System.Media.SoundPlayer($env:LOCAL_VOICE_FILE); $p.Load(); $p.PlaySync()"
    const encoded = Buffer.from(script, 'utf16le').toString('base64')
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded], {
      windowsHide: true,
      stdio: 'ignore',
      env: { ...process.env, LOCAL_VOICE_FILE: target },
    })
    setChild?.(child)
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        child.kill()
        reject(new Error('audio playback timed out'))
      }, timeoutMs)
      const onAbort = () => {
        child.kill()
        reject(abortError())
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      child.once('error', (error) => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        reject(error)
      })
      child.once('exit', (code) => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        if (code === 0) resolve()
        else reject(new Error(`PowerShell playback exited ${code}`))
      })
    })
  } finally {
    for (const path of temporary) {
      await unlink(path).catch(() => {})
    }
  }
}

/**
 * Serial playback queue. Supports stopping everything and letting a short hint
 * interrupt an in-progress full-text reading.
 */
export class PlaybackController {
  constructor() {
    this.queue = []
    this.draining = false
    this.activeAbort = null
    this.activeChild = null
    this.activeKind = null
  }

  get busy() {
    return this.draining || this.queue.length > 0
  }

  /** Snapshot of the queue for the settings panel and diagnostics. */
  debugState() {
    return {
      draining: this.draining,
      queued: this.queue.length,
      activeKind: this.activeKind,
      hasActiveAbort: !!this.activeAbort,
      hasActiveChild: !!this.activeChild,
      drains: this.drains,
    }
  }

  stop() {
    while (this.queue.length > 0) {
      const job = this.queue.shift()
      job.resolve({ stopped: true })
    }
    if (this.activeAbort) this.activeAbort.abort()
    if (this.activeChild) {
      try {
        this.activeChild.kill()
      } catch {
        // already gone
      }
      this.activeChild = null
    }
  }

  enqueue(kind, run, { interruptReadOnHint = false } = {}) {
    if (interruptReadOnHint && kind === 'hint' && this.activeKind === 'read') {
      this.stop()
    }
    return new Promise((resolve, reject) => {
      this.queue.push({ kind, run, resolve, reject })
      if (!this.draining) void this.drain()
    })
  }

  async drain() {
    this.drains = (this.drains || 0) + 1
    this.draining = true
    while (this.queue.length > 0) {
      const job = this.queue.shift()
      const controller = new AbortController()
      this.activeAbort = controller
      this.activeKind = job.kind
      try {
        const result = await job.run({
          signal: controller.signal,
          setChild: (child) => {
            this.activeChild = child
          },
        })
        job.resolve(result)
      } catch (error) {
        job.reject(error)
      } finally {
        this.activeChild = null
        this.activeAbort = null
        this.activeKind = null
      }
    }
    this.draining = false
  }
}
