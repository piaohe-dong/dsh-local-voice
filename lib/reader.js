/**
 * Generic local reader: the plugin is only a framework/integrator. It talks to
 * any HTTP service that synthesizes speech, through one of two protocols:
 *  - `local`  : POST <readerTtsPath> `{ text, model, voice, speed, ...extra }`
 *  - `openai` : POST <readerTtsPath> `{ input, model, voice, speed, ...extra }`
 *               (the OpenAI-compatible speech API served by audio.cpp and others)
 * Both return `audio/wav` or JSON `{ audioBase64 }`. Host, port, paths, model,
 * voice, speed and extra request parameters all come from configuration.
 * @module dsh-local-voice/lib/reader
 */
import { unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

// Hot reload: import siblings with the same ?rev= as the entry module, so a
// reloaded reader never binds to a stale cached copy of audio.js / config.js.
const MODULE_REV = new URL(import.meta.url).searchParams.get('rev')
const MODULE_SUFFIX = MODULE_REV ? `?rev=${encodeURIComponent(MODULE_REV)}` : ''
const { abortError, concatWavPcm16, playAudio, wavSeconds } = await import(`./audio.js${MODULE_SUFFIX}`)
const { readerBaseUrl } = await import(`./config.js${MODULE_SUFFIX}`)

// Reading pipeline limits. Synthesis runs ahead of playback, and whatever is
// ready is merged into one WAV per playback, so sentences follow each other
// without a process start (or a synthesis wait) in between.
const MAX_AHEAD_CHUNKS = 12
const MAX_BATCH_CHUNKS = 8
const MAX_BATCH_SECONDS = 40

/** Strip Markdown and code so the local model reads natural prose only. */
export function cleanSpokenText(text) {
  if (typeof text !== 'string') return ''
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\bhttps?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*\|[\s:|-]+\|\s*$/gm, '')
    .replace(/[*_~]{1,3}/g, '')
    .replace(/<[a-zA-Z/][^>]*>/g, ' ')
    .replace(/\|/g, '，')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Make identifiers and abbreviations easier to read aloud: split Latin words
 * joined by `-`, `_` or `.` (dsh-local-voice -> dsh local voice) and spell out
 * short tokens that cannot be pronounced as words (dsh, npm, http, API).
 */
export function normalizeForSpeech(text) {
  if (typeof text !== 'string') return ''
  return text
    .replace(/([A-Za-z])[-_.](?=[A-Za-z])/g, '$1 ')
    .replace(/\b[A-Za-z]{2,5}\b/g, (token) => {
      const spelled = /^[A-Z]{2,3}$/.test(token) || !/[aeiouy]/.test(token.toLowerCase())
      return spelled ? token.toUpperCase().split('').join(' ') : token
    })
}

/** Split prose into chunks that stay below the local model's phoneme limit. */
export function splitForTts(text, maxChars = 120) {
  const limit = Math.max(40, Math.min(200, Number.isFinite(maxChars) ? Math.round(maxChars) : 120))
  const clean = normalizeForSpeech(cleanSpokenText(text))
  if (!clean) return []
  const units = clean.match(/[^。！？!?；;]+[。！？!?；;]?/g) || [clean]
  const chunks = []
  let current = ''
  const flush = () => {
    const value = current.trim()
    if (value) chunks.push(value)
    current = ''
  }
  for (const unit of units) {
    const piece = unit.trim()
    if (!piece) continue
    if ((current + piece).length <= limit) {
      current += piece
      continue
    }
    flush()
    if (piece.length <= limit) {
      current = piece
      continue
    }
    const clauses = piece.match(/[^，,、：:]+[，,、：:]?/g) || [piece]
    let buffer = ''
    for (const clause of clauses) {
      if ((buffer + clause).length <= limit) {
        buffer += clause
      } else {
        if (buffer) chunks.push(buffer.trim())
        buffer = ''
        let rest = clause
        while (rest.length > limit) {
          chunks.push(rest.slice(0, limit).trim())
          rest = rest.slice(limit)
        }
        buffer = rest
      }
    }
    current = buffer
  }
  flush()
  return chunks
}

/**
 * Cut a short opening segment out of the first chunk so playback can start
 * while the rest is still being synthesized. Returns the chunks unchanged
 * when the first one is already short or has no inner boundary.
 */
export function splitOpening(chunks, openingChars = 32) {
  if (!Array.isArray(chunks) || chunks.length === 0) return []
  const first = chunks[0]
  if (typeof first !== 'string' || first.length <= openingChars * 1.5) return chunks
  let head = /[^。！？!?；;]+[。！？!?；;]?/.exec(first)?.[0] ?? ''
  if (!head || head.length >= first.length || head.length > openingChars * 2) {
    const clause = /[^，,、：:]+[，,、：:]?/.exec(first)?.[0] ?? ''
    head = clause && clause.length < first.length && clause.length <= openingChars * 2 ? clause : ''
  }
  if (!head) return chunks
  const tail = first.slice(head.length).trim()
  return tail ? [head.trim(), tail, ...chunks.slice(1)] : chunks
}

/** Voice names published by an OpenAI-compatible server's voice library. */
async function fetchVoiceNames(config, timeoutMs) {
  if (!config.readerVoicesPath) return []
  try {
    const url = new URL(`${readerBaseUrl(config)}${config.readerVoicesPath}`)
    if (config.readerModel) url.searchParams.set('model', config.readerModel)
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
    if (!response.ok) return []
    const data = await response.json().catch(() => ({}))
    const list = Array.isArray(data?.voices) ? data.voices : []
    return list
      .map((voice) => (typeof voice === 'string' ? voice : voice?.id ?? voice?.name))
      .filter((voice) => typeof voice === 'string' && voice.length > 0)
  } catch {
    return []
  }
}

/** Probe the configured local model service. */
export async function checkReaderHealth(config, timeoutMs = 1500) {
  if (!config.readerEnabled) return { ok: false, error: 'reader disabled' }
  const base = readerBaseUrl(config)
  if (!config.readerHealthPath) return { ok: true, url: base, note: 'health check disabled' }
  try {
    const response = await fetch(`${base}${config.readerHealthPath}`, {
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!response.ok) return { ok: false, error: `HTTP ${response.status}`, url: base }
    const data = await response.json().catch(() => ({}))
    if (config.readerProtocol === 'openai') {
      return {
        ok: true,
        url: base,
        engine: data?.backend ? `audio.cpp (${data.backend})` : 'openai',
        model: config.readerModel || '',
        version: typeof data?.version === 'string' ? data.version : '',
        voices: await fetchVoiceNames(config, timeoutMs),
      }
    }
    return {
      ok: true,
      url: base,
      engine: data?.engine ?? 'unknown',
      model: data?.model ?? '',
      voices: Array.isArray(data?.voices) ? data.voices : [],
      ...data,
    }
  } catch (error) {
    return { ok: false, error: error?.message ?? String(error), url: base }
  }
}

export function buildTtsPayload(config, text) {
  const payload = config.readerProtocol === 'openai'
    ? { input: text, speed: config.readerSpeed, ...config.readerParams }
    : { text, speed: config.readerSpeed, ...config.readerParams }
  if (config.readerModel) payload.model = config.readerModel
  if (config.readerVoice) payload.voice = config.readerVoice
  return payload
}

/** Synthesize one chunk with the configured local model service. */
export async function synthesizeChunk(config, { text, signal }) {
  const base = readerBaseUrl(config)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error('local TTS timeout')), config.readerTimeoutMs)
  const onAbort = () => controller.abort(signal.reason)
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    const response = await fetch(`${base}${config.readerTtsPath}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'audio/wav, application/json' },
      body: JSON.stringify(buildTtsPayload(config, text)),
      signal: controller.signal,
    })
    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      throw new Error(`local TTS HTTP ${response.status}: ${detail.slice(0, 200)}`)
    }
    const contentType = response.headers.get('content-type') || ''
    if (contentType.includes('application/json')) {
      const data = await response.json()
      const encoded = data?.audioBase64 || data?.wavBase64 || data?.audio
      if (typeof encoded !== 'string') throw new Error('local TTS JSON response has no audioBase64')
      return Buffer.from(encoded, 'base64')
    }
    const buffer = Buffer.from(await response.arrayBuffer())
    if (buffer.length < 44 || buffer.toString('ascii', 0, 4) !== 'RIFF') {
      throw new Error('local TTS did not return a WAV file')
    }
    return buffer
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

/**
 * Load the model into memory before the first real request (lazy servers such
 * as audio.cpp only read weights on the first synthesis). Never throws.
 */
export async function warmUpReader(config, text = '你好') {
  try {
    await synthesizeChunk(config, { text, signal: undefined })
    return true
  } catch {
    return false
  }
}

/**
 * Read full text with the configured local model, chunk by chunk, through the
 * playback controller so hints can stop or take over at any time.
 *
 * Synthesis runs one chunk ahead of playback; every chunk that is ready when a
 * playback starts is merged into a single WAV, so playback stays continuous
 * while the engine is faster than real time.
 */
export async function readFullText({ text, config, controller, log, play = playAudio }) {
  if (!config.readerEnabled) return { ok: false, reason: 'reader disabled' }
  const chunks = splitOpening(splitForTts(String(text || '').slice(0, config.readMaxChars), config.maxChunkChars))
  if (chunks.length === 0) return { ok: false, chunks: 0, chars: 0, reason: 'empty text' }
  const health = await checkReaderHealth(config)
  if (!health.ok) {
    log?.warn?.(`local TTS reader unavailable at ${health.url}: ${health.error}`)
    return { ok: false, chunks: 0, chars: 0, reason: `reader unavailable: ${health.error}` }
  }
  return controller.enqueue('read', async ({ signal, setChild }) => {
    const ready = []
    let produced = 0
    let failure = null
    let finished = false
    let readyWaiter = null
    let roomWaiter = null
    const wake = (slot) => {
      const resolve = slot === 'ready' ? readyWaiter : roomWaiter
      if (slot === 'ready') readyWaiter = null
      else roomWaiter = null
      resolve?.()
    }
    const waitReady = () => new Promise((resolve) => {
      if (ready.length > 0 || failure || finished || signal.aborted) return resolve()
      readyWaiter = resolve
      signal.addEventListener('abort', () => {
        if (readyWaiter === resolve) { readyWaiter = null; resolve() }
      }, { once: true })
    })
    const waitRoom = () => new Promise((resolve) => {
      if (ready.length < MAX_AHEAD_CHUNKS || signal.aborted) return resolve()
      roomWaiter = resolve
      signal.addEventListener('abort', () => {
        if (roomWaiter === resolve) { roomWaiter = null; resolve() }
      }, { once: true })
    })

    const producer = (async () => {
      while (produced < chunks.length && !signal.aborted) {
        if (ready.length >= MAX_AHEAD_CHUNKS) {
          await waitRoom()
          continue
        }
        const wav = await synthesizeChunk(config, { text: chunks[produced], signal })
        ready.push(wav)
        produced += 1
        wake('ready')
      }
    })()
      .catch((error) => { failure = error })
      .finally(() => { finished = true; wake('ready') })

    const playWav = async (wav) => {
      const tempFile = join(tmpdir(), `dsh-local-voice-read-${randomUUID()}.wav`)
      await writeFile(tempFile, wav)
      try {
        await play(tempFile, {
          volume: config.readerVolume ?? config.volume,
          signal,
          setChild,
          // Playback can never outlast the audio itself by much.
          timeoutMs: Math.max(config.readerTimeoutMs, Math.ceil(wavSeconds(wav) * 1000) + 15_000),
        })
      } finally {
        await unlink(tempFile).catch(() => {})
      }
    }

    let played = 0
    try {
      while (played < chunks.length) {
        if (signal.aborted) throw abortError()
        if (ready.length === 0) {
          if (failure) throw failure
          if (finished) break
          await waitReady()
          continue
        }
        const batch = []
        let seconds = 0
        while (ready.length > 0 && batch.length < MAX_BATCH_CHUNKS) {
          const next = wavSeconds(ready[0])
          if (batch.length > 0 && seconds + next > MAX_BATCH_SECONDS) break
          batch.push(ready.shift())
          seconds += next
        }
        wake('room')
        const merged = batch.length > 1 ? concatWavPcm16(batch) : batch[0]
        if (merged) {
          await playWav(merged)
        } else {
          for (const wav of batch) await playWav(wav)
        }
        played += batch.length
      }
      await producer
      if (failure && played < chunks.length) throw failure
    } catch (error) {
      if (error?.name === 'AbortError' || signal.aborted) throw abortError()
      if (played > 0) {
        // Keep what was already read; report why the rest was dropped.
        log?.warn?.(`full-text reading stopped after ${played} chunks: ${error?.message ?? error}`)
        return { ok: false, chunks: played, chars: chunks.slice(0, played).join('').length, reason: error?.message ?? String(error) }
      }
      throw error
    }
    return { ok: true, chunks: played, chars: chunks.join('').length }
  })
}
