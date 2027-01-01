/**
 * Reference voice library for zero-shot voice cloning: `<voicesDir>/<name>.wav`
 * plus a `prompt_text` file holding one `<name>|<transcript>` line per voice —
 * the layout audio.cpp's `--voice-dir` reads. The transcript must be the exact
 * text spoken in the recording.
 * @module dsh-local-voice/lib/voices
 */
import { mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'

// Hot reload: same ?rev= as the entry module (see lib/reader.js).
const MODULE_REV = new URL(import.meta.url).searchParams.get('rev')
const { safeSegment } = await import(`./audio.js${MODULE_REV ? `?rev=${encodeURIComponent(MODULE_REV)}` : ''}`)

export const VOICE_EXTENSIONS = new Set(['.wav'])

export function promptTextPath(voicesDir) {
  return join(voicesDir, 'prompt_text')
}

function invalidName() {
  return Object.assign(new Error('invalid voice name'), { status: 400 })
}

/** Map of voice name -> transcript, from the `prompt_text` file. */
export async function readPromptTexts(voicesDir) {
  const texts = new Map()
  try {
    const raw = await readFile(promptTextPath(voicesDir), 'utf8')
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed) continue
      const separator = trimmed.indexOf('|')
      if (separator <= 0) continue
      texts.set(trimmed.slice(0, separator).trim(), trimmed.slice(separator + 1).trim())
    }
  } catch {
    // No library yet.
  }
  return texts
}

async function writePromptTexts(voicesDir, texts) {
  const lines = [...texts.entries()]
    .filter(([name, text]) => name && text)
    .map(([name, text]) => `${name}|${text.replace(/[\r\n]+/g, ' ').trim()}`)
  await mkdir(voicesDir, { recursive: true })
  const target = promptTextPath(voicesDir)
  const temporary = `${target}.${process.pid}.tmp`
  await writeFile(temporary, lines.length > 0 ? `${lines.join('\n')}\n` : '', 'utf8')
  await rename(temporary, target)
}

/** Every reference voice in the library, with its transcript ('' when missing). */
export async function listVoices(voicesDir) {
  let entries = []
  try {
    entries = await readdir(voicesDir, { withFileTypes: true })
  } catch {
    return []
  }
  const texts = await readPromptTexts(voicesDir)
  return entries
    .filter((entry) => entry.isFile() && VOICE_EXTENSIONS.has(extname(entry.name).toLowerCase()))
    .map((entry) => basename(entry.name, extname(entry.name)))
    .filter((name) => safeSegment(name))
    .sort((a, b) => a.localeCompare(b, 'zh'))
    .map((name) => ({ name, transcript: texts.get(name) ?? '' }))
}

/** Absolute path of one reference recording, or undefined for an unsafe name. */
export function resolveVoiceFile(voicesDir, name) {
  const safeName = safeSegment(name)
  return safeName ? join(voicesDir, `${safeName}.wav`) : undefined
}

/** Store a reference recording and remember (or clear) its transcript. */
export async function saveVoice(voicesDir, name, data, transcript = '') {
  const safeName = safeSegment(name)
  if (!safeName) throw invalidName()
  await mkdir(voicesDir, { recursive: true })
  await writeFile(join(voicesDir, `${safeName}.wav`), data)
  const texts = await readPromptTexts(voicesDir)
  const clean = typeof transcript === 'string' ? transcript.trim().slice(0, 2000) : ''
  if (clean) texts.set(safeName, clean)
  else texts.delete(safeName)
  await writePromptTexts(voicesDir, texts)
  return safeName
}

/** Remove a reference recording and its transcript. */
export async function deleteVoice(voicesDir, name) {
  const safeName = safeSegment(name)
  if (!safeName) throw invalidName()
  await unlink(join(voicesDir, `${safeName}.wav`)).catch(() => {})
  const texts = await readPromptTexts(voicesDir)
  texts.delete(safeName)
  await writePromptTexts(voicesDir, texts)
  return safeName
}
