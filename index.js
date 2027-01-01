/**
 * dsh-local-voice — configurable local voice framework for DeepSeek Harness.
 *
 * The plugin itself owns no TTS engine: it integrates
 *  - pre-synthesized hint pools (e.g. IndexTTS 2.5) selected by configurable
 *    event -> pool mapping and played randomly or in rotation;
 *  - a generic local small-model HTTP service for full-reply reading, with
 *    host / port / path / model / voice / speed / extra parameters all driven
 *    by configuration;
 *  - session scope (all / pinned), cooldown and rate limits to keep multiple
 *    busy conversations from spamming audio.
 */
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'

// Hot reload support: when imported as index.js?rev=<ts>, every local module is
// imported with the same revision suffix so Node does not hand back cached code.
const MODULE_REV = new URL(import.meta.url).searchParams.get('rev')
const MODULE_SUFFIX = MODULE_REV ? `?rev=${encodeURIComponent(MODULE_REV)}` : ''
const configModule = await import(`./lib/config.js${MODULE_SUFFIX}`)
const httpModule = await import(`./lib/http.js${MODULE_SUFFIX}`)
const audioModule = await import(`./lib/audio.js${MODULE_SUFFIX}`)
const readerModule = await import(`./lib/reader.js${MODULE_SUFFIX}`)
const voicesModule = await import(`./lib/voices.js${MODULE_SUFFIX}`)

const {
  Config,
  DEFAULTS,
  EVENT_KEYS,
  expandLaunchValue,
  normalizeConfig,
  parseSettingsPatch,
  portFilePath,
  protocolPaths,
  readStoredSettings,
  resolveModelsDir,
  resolveVoicesDir,
  servicesFilePath,
  settingsFilePath,
  writeStoredSettings,
} = configModule
const { isLoopbackRequest, readJsonBody, sendJson } = httpModule
const {
  PlaybackController,
  deleteHintFile,
  listHintFiles,
  listPoolFiles,
  listPools,
  pickHint,
  playAudio,
  resolveHintFile,
  saveHintFile,
} = audioModule
const { checkReaderHealth, readFullText, warmUpReader } = readerModule
const { deleteVoice, listVoices, resolveVoiceFile, saveVoice } = voicesModule

export { Config, DEFAULTS, EVENT_KEYS, normalizeConfig }

export const name = 'dsh-local-voice'
export const inject = ['webServer']

const MAX_REPLIES = 100
const MAX_MESSAGE_REPLIES = 200
const MAX_SESSIONS = 60
const MAX_RECENT = 30

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isSubagentSession(session) {
  const header = session?.header
  if (!isRecord(header)) return false
  return header.origin === 'subagent'
    || (typeof header.delegationDepth === 'number' && header.delegationDepth > 0)
    || header.parentSession !== undefined
}

function sessionLabel(session) {
  const cwd = session?.header?.cwd
  if (typeof cwd === 'string' && cwd.trim()) {
    const parts = cwd.trim().replace(/[\\/]+$/, '').split(/[\\/]/)
    return parts[parts.length - 1] || cwd
  }
  const id = typeof session?.id === 'string' ? session.id : ''
  return id.replace(/^session-/, '').slice(0, 12) || 'dsh'
}

function assistantTextFromEvent(event) {
  const message = event?.data?.message
  if (isRecord(message) && message.role === 'assistant' && Array.isArray(message.content)) {
    let text = ''
    for (const block of message.content) {
      if (isRecord(block) && block.type === 'text' && typeof block.text === 'string') text += block.text
    }
    const trimmed = text.replace(/\s+/g, ' ').trim()
    if (trimmed) return trimmed
  }
  const stream = event?.data?.stream
  if (Array.isArray(stream)) {
    let text = ''
    for (const record of stream) {
      if (!isRecord(record) || record.type !== 'text-chunks' || !Array.isArray(record.texts)) continue
      for (const chunk of record.texts) if (typeof chunk === 'string') text += chunk
    }
    return text.replace(/\s+/g, ' ').trim()
  }
  return ''
}

/**
 * Choose the text to read. An explicit message id wins; an explicit session id
 * may only read that session's latest reply; only a bare request (hotkey /
 * settings button) falls back to the pinned or most recent session. Never
 * cross over between conversations.
 */
export function selectReplyText({ text = '', messageId = '', sessionId = '', replies, lastReply, pinnedSessionId = '' }) {
  if (typeof text === 'string' && text.trim()) return { text }
  const mid = typeof messageId === 'string' ? messageId.trim() : ''
  const sid = typeof sessionId === 'string' ? sessionId.trim() : ''
  if (mid) {
    const record = replies.get(mid)
    if (!record || (sid && record.sessionId && record.sessionId !== sid)) {
      return { status: 404, error: '找不到这条消息的文本（可能已超出缓存范围）' }
    }
    return { text: record.text }
  }
  if (sid) {
    const reply = lastReply.get(sid) || ''
    return reply ? { text: reply } : { status: 404, error: '这个会话还没有可朗读的回复' }
  }
  const target = pinnedSessionId || [...lastReply.keys()].at(-1)
  const reply = (target && lastReply.get(target)) || ''
  return reply ? { text: reply } : { status: 404, error: '还没有可朗读的回复' }
}

/** Only kill port owners that run the very program the profile launches. */
function matchesExpectedImage(profile, image, pluginDir, vars) {
  const base = (expandLaunchValue(profile.command, pluginDir, vars) || '').toLowerCase().replace(/\\/g, '/').split('/').pop() || ''
  const name = String(image || '').toLowerCase().replace(/\\/g, '/').split('/').pop()
  if (base === '${python}' || base.startsWith('python') || base === 'py' || base === 'py.exe') {
    return /^(python|pythonw|py)(\.exe)?$/.test(name)
  }
  if (base.startsWith('node')) return /^node(\.exe)?$/.test(name)
  // Any other executable (e.g. audiocpp_server.exe): only that program itself.
  return base.endsWith('.exe') && name === base
}

/** `${python}` -> an absolute interpreter (DSH's own PATH may differ from a terminal). */
async function resolveCommand(command) {
  if (command !== '${python}') return command
  if (process.env.DSH_LOCAL_VOICE_PYTHON) return process.env.DSH_LOCAL_VOICE_PYTHON
  if (process.platform !== 'win32') return 'python'
  const lines = (await runTool('where.exe', ['python'])).split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  const real = lines.find((line) => !/WindowsApps/i.test(line))
  if (real) return real
  const launcher = (await runTool('where.exe', ['py'])).split(/\r?\n/).map((line) => line.trim()).find(Boolean)
  return launcher || 'python'
}

function voiceName(voice) {
  if (typeof voice === 'string') return voice
  if (voice && typeof voice === 'object') return String(voice.id ?? voice.name ?? '')
  return ''
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

function runTool(file, args) {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: 6000 }, (error, stdout) => {
      resolve(error ? '' : String(stdout || ''))
    })
  })
}

/** Return PIDs listening on a TCP port (Windows netstat; best-effort elsewhere). */
async function findListeningPids(port) {
  const pids = new Set()
  const output = process.platform === 'win32'
    ? await runTool('netstat', ['-ano'])
    : await runTool('lsof', ['-ti', `tcp:${port}`, '-sTCP:LISTEN'])
  if (process.platform !== 'win32') {
    for (const line of output.split(/\r?\n/)) {
      const pid = Number(line.trim())
      if (Number.isInteger(pid) && pid > 0) pids.add(pid)
    }
    return [...pids]
  }
  for (const line of output.split(/\r?\n/)) {
    if (!/LISTENING/i.test(line)) continue
    const cols = line.trim().split(/\s+/)
    const local = cols[1] || ''
    if (!local.endsWith(`:${port}`)) continue
    const pid = Number(cols[cols.length - 1])
    if (Number.isInteger(pid) && pid > 0) pids.add(pid)
  }
  return [...pids]
}

/** Image name of a PID, lowercase (e.g. python.exe). */
async function processImage(pid) {
  if (process.platform !== 'win32') {
    const output = await runTool('ps', ['-p', String(pid), '-o', 'comm='])
    return output.trim().toLowerCase()
  }
  const output = await runTool('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'])
  const match = /^"([^"]+)"/.exec(output.trim())
  return match ? match[1].toLowerCase() : ''
}

function discoverPort(ctx) {
  const candidates = [
    ctx.webServer?.port,
    ctx.webServer?.options?.port,
    ctx.webServer?.address?.()?.port,
  ]
  for (const candidate of candidates) {
    if (typeof candidate === 'number' && Number.isInteger(candidate) && candidate > 0) return candidate
  }
  const url = ctx.webServer?.url
  if (typeof url === 'string') {
    const match = /:(\d+)(?:\/|$)/.exec(url)
    if (match) return Number(match[1])
  }
  return undefined
}

/**
 * Build one live runtime instance. Everything stateful (listeners, routes,
 * playback queue, caches) lives here so a hot reload can dispose it and build
 * a fresh one without restarting DSH.
 */
/** Shared HTTP wrapper for every local-voice route (loopback only, JSON errors). */
function wrapRouteHandler(path, method, handler, log) {
  return async (req, res) => {
    if (!isLoopbackRequest(req)) return sendJson(res, 403, { ok: false, error: 'forbidden' })
    if (req.method !== method) return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    try {
      return await handler(req, res)
    } catch (error) {
      const status = error?.status || 500
      log?.warn?.(`${path} failed: ${error?.message ?? error}`)
      return sendJson(res, status, { ok: false, error: status === 500 ? (error?.message || 'internal error') : error.message })
    }
  }
}

export function createRuntime(ctx, rawConfig = {}, options = {}) {
  const log = ctx.logger?.('local-voice') ?? console
  const settingsFile = settingsFilePath()
  const profileDir = dirname(settingsFile)
  const runtimeId = randomUUID()
  let config = normalizeConfig({ ...rawConfig, ...readStoredSettings(settingsFile) })
  const controller = new PlaybackController()
  const pluginDir = dirname(fileURLToPath(import.meta.url))
  const lastPlayed = new Map()
  const lastReply = new Map()
  const lastReplyId = new Map()
  const repliesByMessage = new Map()
  const repliesFile = join(profileDir, 'local-voice-replies.json')
  const lastSent = new Map()
  const turnStartAt = new Map()
  const sessions = new Map()
  const recent = []
  const launched = new Map()   // id -> { pid, port, startedAt, child? }
  const disposers = []
  let globalAnnounceTimes = []
  let saveChain = Promise.resolve()
  let disposed = false

  // Replies are kept per message id as well as per session: the action-bar
  // button knows exactly which message was clicked, while hotkeys and the
  // settings panel still read the latest reply. Persisted so a hot reload or
  // DSH restart does not silently lose the text of older messages.
  function loadReplyCache() {
    try {
      const stored = JSON.parse(readFileSync(repliesFile, 'utf8'))
      if (!isRecord(stored)) return
      if (isRecord(stored.messages)) {
        for (const [id, record] of Object.entries(stored.messages)) {
          if (typeof id === 'string' && id && isRecord(record) && typeof record.text === 'string') {
            repliesByMessage.set(id, {
              text: record.text.slice(0, config.readMaxChars),
              sessionId: typeof record.sessionId === 'string' ? record.sessionId : '',
            })
          }
        }
      }
      if (isRecord(stored.last)) {
        for (const [sessionId, record] of Object.entries(stored.last)) {
          const text = typeof record === 'string' ? record : (isRecord(record) && typeof record.text === 'string' ? record.text : '')
          if (!text) continue
          lastReply.delete(sessionId)
          lastReply.set(sessionId, text.slice(0, config.readMaxChars))
          if (isRecord(record) && typeof record.messageId === 'string' && record.messageId) lastReplyId.set(sessionId, record.messageId)
        }
      }
      while (repliesByMessage.size > MAX_MESSAGE_REPLIES) repliesByMessage.delete(repliesByMessage.keys().next().value)
      while (lastReply.size > MAX_REPLIES) {
        const oldest = lastReply.keys().next().value
        lastReply.delete(oldest)
        lastReplyId.delete(oldest)
      }
    } catch {
      // Missing or malformed cache: start empty.
    }
  }

  function persistReplyCache() {
    try {
      mkdirSync(profileDir, { recursive: true })
      const messages = {}
      for (const [id, record] of repliesByMessage) messages[id] = record
      const last = {}
      for (const [sessionId, text] of lastReply) last[sessionId] = { text, messageId: lastReplyId.get(sessionId) || '' }
      writeFileSync(repliesFile, `${JSON.stringify({ messages, last })}\n`, 'utf8')
    } catch {
      // Cache is best-effort; reading still works for the current process.
    }
  }

  loadReplyCache()

  // Restore PID records written by a previous runtime / DSH session so a
  // hot reload or fresh start can still stop services it did not spawn itself.
  function loadServiceRecords() {
    try {
      const stored = JSON.parse(readFileSync(servicesFilePath(), 'utf8'))
      if (!isRecord(stored)) return
      for (const [id, record] of Object.entries(stored)) {
        const pid = Number(record?.pid)
        if (!Number.isInteger(pid) || pid <= 0 || !isPidAlive(pid)) continue
        const profile = config.launchProfiles.find((item) => item.id === id)
        launched.set(id, {
          pid,
          port: Number(record?.port) || profile?.port || 0,
          startedAt: Number(record?.startedAt) || Date.now(),
        })
      }
    } catch {
      // Missing or malformed file: fall back to health-based detection.
    }
  }

  function persistServiceRecords() {
    const records = {}
    for (const [id, entry] of launched) {
      records[id] = { pid: entry.pid, port: entry.port, startedAt: entry.startedAt }
    }
    void writeStoredSettings(servicesFilePath(), records).catch(() => {})
  }

  loadServiceRecords()

  function onEvent(event, handler, options) {
    const dispose = ctx.on(event, handler, options)
    if (typeof dispose === 'function') disposers.push(dispose)
  }

  const hintsDir = () => config.hintsDir || join(pluginDir, 'sounds', 'hints')
  const modelsDir = () => resolveModelsDir(config, pluginDir)
  const voicesDir = () => resolveVoicesDir(config, pluginDir)
  const launchVars = () => ({ modelsDir: modelsDir(), voicesDir: voicesDir(), profileDir })

  function remember(sessionId, text, messageId = '') {
    if (!sessionId || !text) return
    const clipped = text.slice(0, config.readMaxChars)
    lastReply.delete(sessionId)
    lastReply.set(sessionId, clipped)
    if (messageId) {
      repliesByMessage.delete(messageId)
      repliesByMessage.set(messageId, { text: clipped, sessionId })
      lastReplyId.set(sessionId, messageId)
      while (repliesByMessage.size > MAX_MESSAGE_REPLIES) repliesByMessage.delete(repliesByMessage.keys().next().value)
    } else {
      lastReplyId.delete(sessionId)
    }
    while (lastReply.size > MAX_REPLIES) {
      const oldest = lastReply.keys().next().value
      lastReply.delete(oldest)
      lastReplyId.delete(oldest)
    }
    persistReplyCache()
  }

  function rememberSession(session) {
    const id = session?.id
    if (typeof id !== 'string' || !id) return
    const entry = sessions.get(id) || { id, label: sessionLabel(session), subagent: isSubagentSession(session) }
    entry.lastSeen = Date.now()
    entry.turn = typeof session?.header?.turn === 'number' ? session.header.turn : entry.turn
    sessions.delete(id)
    sessions.set(id, entry)
    while (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value)
  }

  function pushRecent(entry) {
    recent.unshift({ time: Date.now(), ...entry })
    if (recent.length > MAX_RECENT) recent.length = MAX_RECENT
  }

  function updateConfig(patch) {
    const run = saveChain.then(async () => {
      const next = normalizeConfig({
        ...config,
        ...patch,
        eventMap: { ...config.eventMap, ...(patch.eventMap || {}) },
        readerParams: patch.readerParams ?? config.readerParams,
      })
      await writeStoredSettings(settingsFile, next)
      config = next
      return next
    })
    saveChain = run.catch(() => {})
    return run
  }

  /** Resolve the hint pool for an event, enforcing scope and rate limits. */
  function poolForEvent(eventKey, sessionId, { isSubagent = false, waterfall = false } = {}) {
    if (!config.enabled) return undefined
    if (!EVENT_KEYS.includes(eventKey)) return undefined
    const pool = config.eventMap[eventKey]
    if (!pool) return undefined
    if (isSubagent && !config.subagents) return undefined
    if (config.sessionScope === 'pinned') {
      if (waterfall || !config.pinnedSessionId || sessionId !== config.pinnedSessionId) return undefined
    }
    const now = Date.now()
    if (sessionId) {
      const previous = lastSent.get(sessionId)
      if (previous !== undefined && now - previous < config.debounceMs) return undefined
    }
    if (config.cooldownMs > 0 && globalAnnounceTimes.length > 0 && now - globalAnnounceTimes.at(-1) < config.cooldownMs) {
      return undefined
    }
    if (config.maxPerMinute > 0) {
      globalAnnounceTimes = globalAnnounceTimes.filter((at) => now - at < 60_000)
      if (globalAnnounceTimes.length >= config.maxPerMinute) return undefined
    }
    if (sessionId) {
      lastSent.set(sessionId, now)
      if (lastSent.size > 128) {
        for (const [key, at] of lastSent) if (now - at > Math.max(config.debounceMs, 60_000)) lastSent.delete(key)
      }
    }
    globalAnnounceTimes.push(now)
    return pool
  }

  /** Play one clip from a configured pool. */
  async function announce(pool, { force = false, event = 'preview', sessionId = '', fileName = '' } = {}) {
    if (disposed || !pool) return { played: false, reason: 'no pool' }
    if (!force && !config.enabled) return { played: false, reason: 'disabled' }
    let file
    if (fileName) {
      file = resolveHintFile(hintsDir(), pool, fileName)
      if (!file) return { played: false, reason: 'invalid file' }
    } else {
      const files = await listHintFiles(hintsDir(), pool)
      file = pickHint(files, { random: config.randomHint, lastPlayed: lastPlayed.get(pool) })
      if (!file) return { played: false, reason: 'empty pool' }
    }
    if (!fileName) lastPlayed.set(pool, file)
    try {
      await controller.enqueue('hint', async ({ signal, setChild }) => {
        await playAudio(file, { volume: config.volume, signal, setChild, timeoutMs: 30_000 })
      }, { interruptReadOnHint: config.interruptReadOnHint })
      pushRecent({ event, pool, file: basename(file), sessionId, played: true })
      return { played: true, pool, file: basename(file) }
    } catch (error) {
      if (error?.name === 'AbortError') return { played: false, reason: 'stopped' }
      log.warn?.(`hint playback failed (${pool}): ${error?.message ?? error}`)
      pushRecent({ event, pool, file: basename(file), sessionId, played: false, error: error?.message })
      return { played: false, reason: 'playback error' }
    }
  }

  /** Reader settings that make a launch profile the active one. */
  function profilePatch(profile, voice = profile.voice) {
    const protocol = profile.protocol === 'openai' ? 'openai' : 'local'
    const paths = protocolPaths(protocol)
    return {
      readerEnabled: true,
      readerProtocol: protocol,
      readerModel: profile.model || '',
      readerPort: profile.port,
      readerVoice: voice || '',
      readerHealthPath: paths.health,
      readerTtsPath: paths.tts,
      readerVoicesPath: paths.voices,
    }
  }

  /** Status of every configured launch profile (process + health probe). */
  function healthConfigFor(profile) {
    return {
      ...config,
      readerEnabled: true, // service health must not depend on the reader toggle
      readerHost: '127.0.0.1',
      ...profilePatch(profile),
    }
  }

  function probeProfile(profile) {
    return checkReaderHealth(healthConfigFor(profile), 800).catch(() => ({ ok: false }))
  }

  async function serviceStatus() {
    return Promise.all(config.launchProfiles.map(async (profile) => {
      const entry = launched.get(profile.id)
      const running = !!entry && isPidAlive(entry.pid)
      if (entry && !running) launched.delete(profile.id)
      const probe = await probeProfile(profile)
      const voice = profile.voice || (Array.isArray(probe.voices) ? voiceName(probe.voices[0]) : '')
      const protocol = profile.protocol === 'openai' ? 'openai' : 'local'
      return {
        id: profile.id,
        name: profile.name,
        port: profile.port,
        voice,
        model: profile.model || '',
        protocol,
        running,
        pid: running ? entry.pid : 0,
        healthy: !!probe.ok,
        active: config.readerPort === profile.port && config.readerProtocol === protocol,
        canStop: running || !!probe.ok,
        patch: profilePatch(profile, voice),
      }
    }))
  }

  function downloadStatusPath() {
    return join(profileDir, 'local-voice-engine.json')
  }

  /** Progress of scripts/fetch-engine.ps1, shared across hot reloads via a file. */
  function readDownloadState() {
    try {
      const state = JSON.parse(readFileSync(downloadStatusPath(), 'utf8'))
      if (state?.status === 'running' && Date.now() - Number(state.updatedAt) > 20_000) {
        return { ...state, status: 'stalled' }
      }
      return state
    } catch {
      return { status: 'idle' }
    }
  }

  function engineStatus() {
    return {
      runtime: existsSync(join(pluginDir, 'tools', 'audio-cpp', 'audiocpp_server.exe')),
      model: existsSync(join(modelsDir(), 'audio-cpp', 'CosyVoice3-GGUF', 'cosyvoice3-q8_0.gguf')),
      download: readDownloadState(),
    }
  }

  /** Hint sets: every `sounds/hints*` directory, labelled by its optional label.txt. */
  async function listHintSets(currentDir) {
    const sets = []
    const seen = new Set()
    const add = async (dir) => {
      if (seen.has(dir)) return
      seen.add(dir)
      let label = basename(dir)
      try {
        const text = (await readFile(join(dir, 'label.txt'), 'utf8')).trim().split(/\r?\n/)[0]
        if (text) label = text.slice(0, 40)
      } catch {
        // No label file: the directory name is the label.
      }
      sets.push({ dir, label })
    }
    try {
      const entries = await readdir(join(pluginDir, 'sounds'), { withFileTypes: true })
      const dirs = entries.filter((entry) => entry.isDirectory() && entry.name.startsWith('hints'))
        .map((entry) => entry.name)
        .sort((a, b) => a.localeCompare(b, 'zh'))
      for (const name of dirs) await add(join(pluginDir, 'sounds', name))
    } catch {
      // No bundled sounds directory.
    }
    await add(currentDir)
    return sets
  }

  async function statePayload() {
    const pools = {}
    for (const pool of await listPools(hintsDir())) {
      pools[pool] = await listPoolFiles(hintsDir(), pool)
    }
    const sessionList = [...sessions.values()].sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0))
    let lastTextChars = 0
    for (const text of lastReply.values()) lastTextChars = Math.max(lastTextChars, text.length)
    return {
      ok: true,
      runtimeId,
      settings: config,
      defaults: DEFAULTS,
      eventKeys: EVENT_KEYS,
      hintsDir: hintsDir(),
      hintSets: await listHintSets(hintsDir()),
      modelsDir: modelsDir(),
      voicesDir: voicesDir(),
      voices: await listVoices(voicesDir()),
      engine: engineStatus(),
      pools,
      sessions: sessionList,
      reader: await checkReaderHealth(config),
      services: await serviceStatus(),
      busy: controller.busy,
      playback: controller.debugState(),
      lastTextChars,
      recent,
    }
  }

  // 自动朗读全文：由总览开关控制（readTrigger=completed），默认关闭。
  function shouldAutoRead(sessionId, subagent) {
    return config.readTrigger === 'completed'
      && config.enabled && config.readerEnabled
      && !(subagent && !config.subagents)
      && (config.sessionScope !== 'pinned' || (config.pinnedSessionId && sessionId === config.pinnedSessionId))
  }

  onEvent('session/event', (session, event) => {
    if (disposed || !isRecord(event)) return
    const sessionId = session?.id
    rememberSession(session)
    if (event.type === 'turn/start') {
      lastReply.delete(sessionId)
      lastReplyId.delete(sessionId)
      persistReplyCache()
      turnStartAt.set(sessionId, typeof event.time === 'number' ? event.time : Date.now())
      const startPool = poolForEvent('started', sessionId, { isSubagent: isSubagentSession(session) })
      if (startPool) {
        void announce(startPool, { event: 'started', sessionId }).catch((error) => {
          log.warn?.(`announce failed: ${error?.message ?? error}`)
        })
      }
      return
    }
    if (event.type === 'assistant/message' && !event.data?.interrupted) {
      const text = assistantTextFromEvent(event)
      const messageId = typeof event.data?.message?.id === 'string' ? event.data.message.id : ''
      if (text) remember(sessionId, text, messageId)
      return
    }
    if (event.type !== 'turn/end') return
    const reason = event.data?.reason
    const eventKey = typeof reason === 'string' ? reason : reason?.kind
    const subagent = isSubagentSession(session)
    const started = turnStartAt.get(sessionId)
    turnStartAt.delete(sessionId)
    const duration = typeof started === 'number' ? Date.now() - started : 0
    if (config.minDurationMs > 0 && duration < config.minDurationMs) return
    const pool = poolForEvent(eventKey, sessionId, { isSubagent: subagent })
    const autoRead = eventKey === 'completed' && shouldAutoRead(sessionId, subagent)
    const autoText = autoRead ? lastReply.get(sessionId) : ''
    if (!pool && !autoText) return
    // 顺序执行：先播完成提示音（播完），再朗读全文，避免提示音打断刚启动的朗读。
    void (async () => {
      if (pool) {
        try {
          await announce(pool, { event: eventKey, sessionId })
        } catch (error) {
          log.warn?.(`announce failed: ${error?.message ?? error}`)
        }
      }
      if (!autoText || disposed) return
      try {
        const result = await readFullText({ text: autoText, config, controller, log })
        if (result?.ok) {
          pushRecent({ event: 'auto-read', pool: '', file: '', sessionId, played: true })
        } else {
          log.warn?.(`auto full-text reading skipped: ${result?.reason ?? 'unknown'}`)
          pushRecent({ event: 'auto-read', pool: '', file: '', sessionId, played: false, error: result?.reason })
        }
      } catch (error) {
        log.warn?.(`full-text reading failed: ${error?.message ?? error}`)
        pushRecent({ event: 'auto-read', pool: '', file: '', sessionId, played: false, error: error?.message })
      }
    })()
  }, { prepend: true, global: true })

  // Waterfall hooks: fast auto-approved requests resolve before delayMs and stay silent.
  const waterfall = (eventKey) => async (_request, next) => {
    const pool = poolForEvent(eventKey, '', { waterfall: true })
    if (!pool) return next()
    const timer = setTimeout(() => {
      void announce(pool, { event: eventKey }).catch((error) => {
        log.warn?.(`announce failed: ${error?.message ?? error}`)
      })
    }, config.delayMs)
    try {
      return await next()
    } finally {
      clearTimeout(timer)
    }
  }
  onEvent('approval/request', waterfall('approval'), { prepend: true, global: true })
  onEvent('user-questions/request', waterfall('question'), { prepend: true, global: true })

  function killPid(pid) {
    try {
      process.kill(pid)
      return true
    } catch {
      return false
    }
  }

  /** Stop a configured local model service: tracked child, persisted PID, or port owner. */
  async function stopLaunch(id) {
    const profile = config.launchProfiles.find((item) => item.id === id)
    if (!profile) return { stopped: false, stillListening: false, killedPids: [] }
    const killedPids = new Set()
    const entry = launched.get(id)
    if (entry && isPidAlive(entry.pid) && killPid(entry.pid)) killedPids.add(entry.pid)
    // Also cover orphan/externally started model servers listening on this port.
    for (const pid of await findListeningPids(profile.port)) {
      if (killedPids.has(pid)) continue
      const image = await processImage(pid)
      if (matchesExpectedImage(profile, image, pluginDir, launchVars()) && killPid(pid)) killedPids.add(pid)
    }
    launched.delete(id)
    persistServiceRecords()
    let stillListening = false
    for (let attempt = 0; attempt < 16; attempt++) {
      const probe = await probeProfile(profile)
      const pids = await findListeningPids(profile.port)
      stillListening = pids.length > 0
      if (!probe.ok && !stillListening) break
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
    return { stopped: killedPids.size > 0, stillListening, killedPids: [...killedPids] }
  }

  /** Start a configured local model service and point the reader at it. */
  async function startLaunch(id) {
    const profile = config.launchProfiles.find((item) => item.id === id)
    if (!profile) throw Object.assign(new Error(`unknown launch profile: ${id}`), { status: 404 })
    const probe = healthConfigFor(profile)
    const vars = launchVars()
    const expand = (value) => expandLaunchValue(value, pluginDir, vars)
    const missing = (profile.requires || []).map(expand).filter((file) => !existsSync(file))
    if (missing.length > 0) {
      throw Object.assign(new Error(`缺少引擎或模型文件，请先在「模型服务」里点「下载引擎与模型」：${missing.join('、')}`), { status: 412 })
    }
    if (profile.needsVoice) {
      const usable = (await listVoices(voicesDir())).filter((voice) => voice.transcript)
      if (usable.length === 0) {
        throw Object.assign(new Error('还没有参考音色：请先在「模型服务 → 参考音色」上传一段录音，并填写录音里说的话'), { status: 412 })
      }
    }
    // Lazy servers only read weights on the first synthesis; do that now so the
    // first real reading starts without a pause, then switch the reader over.
    const switchTo = async (health) => {
      const voice = profile.voice || (Array.isArray(health?.voices) ? voiceName(health.voices[0]) : '')
      await warmUpReader({ ...probe, readerVoice: voice })
      await updateConfig(profilePatch(profile, voice))
    }
    const waitHealthy = async (attempts) => {
      for (let attempt = 0; attempt < attempts; attempt++) {
        const health = await checkReaderHealth(probe, 500).catch(() => ({ ok: false }))
        if (health.ok) return true
        await new Promise((resolve) => setTimeout(resolve, 500))
      }
      return false
    }
    // Already online (previous runtime, orphan record, or external start): reuse it.
    const preHealth = await checkReaderHealth(probe, 600).catch(() => ({ ok: false }))
    if (preHealth.ok) {
      await switchTo(preHealth)
      pushRecent({ event: 'service-start', pool: '', file: `${profile.name}（已在运行）`, sessionId: '', played: true })
      return { profile, already: true }
    }
    const existing = launched.get(id)
    if (existing && isPidAlive(existing.pid)) {
      if (await waitHealthy(20)) {
        await switchTo(await checkReaderHealth(probe, 800).catch(() => ({ ok: false })))
        return { profile, already: true }
      }
      throw Object.assign(new Error('service process is running but not responding'), { status: 502 })
    }
    // drop stale dead record before spawning
    if (existing) launched.delete(id)
    const command = await resolveCommand(expand(profile.command))
    const args = profile.args.map(expand)
    const cwd = expand(profile.cwd) || pluginDir
    const logPath = join(dirname(servicesFilePath()), 'local-voice-service.log')
    let logFd = null
    let stdio = 'ignore'
    try {
      logFd = openSync(logPath, 'a')
      stdio = ['ignore', logFd, logFd]
    } catch { /* logging is best-effort */ }
    let child
    try {
      child = spawn(command, args, {
        cwd,
        detached: true,
        stdio,
        windowsHide: true,
        env: { ...process.env, ...(profile.env || {}) },
      })
    } finally {
      if (logFd !== null) { try { closeSync(logFd) } catch { /* ignore */ } }
    }
    let spawnError = null
    child.on('error', (error) => {
      spawnError = error
      if (launched.get(id)?.child === child) {
        launched.delete(id)
        persistServiceRecords()
      }
      log.warn?.(`launch ${id} failed: ${error?.message ?? error}`)
    })
    child.on('exit', () => {
      if (launched.get(id)?.child === child) {
        launched.delete(id)
        persistServiceRecords()
      }
    })
    child.unref()
    launched.set(id, { pid: child.pid, port: profile.port, startedAt: Date.now(), child })
    persistServiceRecords()
    let healthy = false
    for (let attempt = 0; attempt < 60; attempt++) {
      if (spawnError) break
      const health = await checkReaderHealth(probe, 500).catch(() => ({ ok: false }))
      if (health.ok) {
        healthy = true
        break
      }
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
    if (!healthy) {
      try { if (child.pid) process.kill(child.pid) } catch { /* already gone */ }
      launched.delete(id)
      persistServiceRecords()
      let tail = ''
      try { tail = readFileSync(logPath, 'utf8').slice(-300).trim() } catch { /* no log yet */ }
      const reason = spawnError?.message || ('service did not become ready within 30s' + (tail ? ` · ${tail}` : ''))
      log.warn?.(`launch ${id} failed: ${reason}`)
      throw Object.assign(new Error(reason), { status: 502 })
    }
    await switchTo(await checkReaderHealth(probe, 800).catch(() => ({ ok: false })))
    pushRecent({ event: 'service-start', pool: '', file: profile.name, sessionId: '', played: true })
    return { profile, already: false }
  }

  // Routes are collected into a map; the shell registers dispatchers so a hot
  // reload never collides with the previous runtime's still-registered routes.
  const routes = new Map()
  const route = (path, method, handler) => {
    routes.set(path, { method, handler })
  }

  route('/local-voice/state', 'GET', async (_req, res) => sendJson(res, 200, await statePayload()))

  route('/local-voice/settings', 'POST', async (req, res) => {
    const patch = parseSettingsPatch(await readJsonBody(req))
    await updateConfig(patch)
    sendJson(res, 200, await statePayload())
  })

  route('/local-voice/reset', 'POST', async (_req, res) => {
    await updateConfig({ ...DEFAULTS, eventMap: { ...DEFAULTS.eventMap }, readerParams: {} })
    sendJson(res, 200, await statePayload())
  })

  route('/local-voice/health', 'POST', async (_req, res) => {
    sendJson(res, 200, { ok: true, reader: await checkReaderHealth(config) })
  })

  route('/local-voice/service/start', 'POST', async (req, res) => {
    const body = await readJsonBody(req)
    const id = typeof body?.id === 'string' ? body.id.trim() : ''
    const started = await startLaunch(id)
    sendJson(res, 200, {
      ok: true,
      id: started.profile.id,
      port: started.profile.port,
      already: started.already,
      state: await statePayload(),
    })
  })

  route('/local-voice/service/stop', 'POST', async (req, res) => {
    const body = await readJsonBody(req)
    const id = typeof body?.id === 'string' ? body.id.trim() : ''
    const result = await stopLaunch(id)
    sendJson(res, 200, { ok: true, ...result, state: await statePayload() })
  })

  route('/local-voice/pin', 'POST', async (req, res) => {
    const body = await readJsonBody(req)
    const sessionId = typeof body?.sessionId === 'string' ? body.sessionId.trim() : ''
    await updateConfig({ sessionScope: sessionId ? 'pinned' : 'all', pinnedSessionId: sessionId })
    sendJson(res, 200, await statePayload())
  })

  route('/local-voice/preview', 'POST', async (req, res) => {
    const body = await readJsonBody(req)
    const pool = typeof body?.pool === 'string' ? body.pool : config.eventMap.completed || 'done'
    const fileName = typeof body?.fileName === 'string' ? body.fileName : ''
    const result = await announce(pool, { force: true, event: 'preview', fileName })
    if (!result.played) return sendJson(res, 503, { ok: false, error: 'no playable clip', ...result })
    sendJson(res, 200, { ok: true, ...result })
  })

  route('/local-voice/hints/upload', 'POST', async (req, res) => {
    const body = await readJsonBody(req, 8 * 1024 * 1024)
    const { pool, fileName, dataBase64 } = body || {}
    if (typeof dataBase64 !== 'string') throw Object.assign(new Error('dataBase64 is required'), { status: 400 })
    const buffer = Buffer.from(dataBase64, 'base64')
    if (buffer.length === 0 || buffer.length > 6 * 1024 * 1024) {
      throw Object.assign(new Error('audio file must be 1B - 6MB'), { status: 413 })
    }
    await saveHintFile(hintsDir(), pool, fileName, buffer)
    sendJson(res, 200, await statePayload())
  })

  route('/local-voice/hints/delete', 'POST', async (req, res) => {
    const body = await readJsonBody(req)
    await deleteHintFile(hintsDir(), body?.pool, body?.fileName)
    sendJson(res, 200, await statePayload())
  })

  route('/local-voice/voices/upload', 'POST', async (req, res) => {
    const body = await readJsonBody(req, 24 * 1024 * 1024)
    const { name, dataBase64, transcript } = body || {}
    if (typeof dataBase64 !== 'string') throw Object.assign(new Error('dataBase64 is required'), { status: 400 })
    const buffer = Buffer.from(dataBase64, 'base64')
    if (buffer.length === 0 || buffer.length > 20 * 1024 * 1024) {
      throw Object.assign(new Error('reference audio must be 1B - 20MB'), { status: 413 })
    }
    if (buffer.toString('ascii', 0, 4) !== 'RIFF') {
      throw Object.assign(new Error('reference audio must be a WAV file'), { status: 400 })
    }
    await saveVoice(voicesDir(), name, buffer, transcript)
    sendJson(res, 200, await statePayload())
  })

  route('/local-voice/voices/delete', 'POST', async (req, res) => {
    const body = await readJsonBody(req)
    await deleteVoice(voicesDir(), body?.name)
    sendJson(res, 200, await statePayload())
  })

  route('/local-voice/voices/preview', 'POST', async (req, res) => {
    const body = await readJsonBody(req)
    const file = resolveVoiceFile(voicesDir(), body?.name)
    if (!file || !existsSync(file)) return sendJson(res, 404, { ok: false, error: 'voice not found' })
    try {
      await controller.enqueue('hint', async ({ signal, setChild }) => {
        await playAudio(file, { volume: config.volume, signal, setChild, timeoutMs: 120_000 })
      })
      sendJson(res, 200, { ok: true })
    } catch (error) {
      if (error?.name === 'AbortError') return sendJson(res, 200, { ok: false, reason: 'stopped' })
      throw error
    }
  })

  route('/local-voice/engine/fetch', 'POST', async (_req, res) => {
    const current = readDownloadState()
    if (current.status === 'running') return sendJson(res, 200, { ok: true, already: true, state: await statePayload() })
    // Hidden and unref'd, so it keeps running across a plugin hot reload and
    // reports progress through its status file. (Not `detached`: Windows
    // PowerShell exits immediately when started with DETACHED_PROCESS.)
    const child = spawn('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', join(pluginDir, 'scripts', 'fetch-engine.ps1'),
      '-Status', downloadStatusPath(),
    ], { cwd: pluginDir, stdio: 'ignore', windowsHide: true })
    child.on('error', (error) => log.warn?.(`engine fetch failed to start: ${error?.message ?? error}`))
    child.unref()
    await new Promise((resolve) => setTimeout(resolve, 400))
    sendJson(res, 200, { ok: true, state: await statePayload() })
  })

  route('/local-voice/read', 'POST', async (req, res) => {
    const body = await readJsonBody(req)
    const selected = selectReplyText({
      text: typeof body?.text === 'string' ? body.text : '',
      messageId: body?.messageId,
      sessionId: body?.sessionId,
      replies: repliesByMessage,
      lastReply,
      pinnedSessionId: config.pinnedSessionId,
    })
    if (selected.error) return sendJson(res, selected.status || 404, { ok: false, error: selected.error })
    const text = selected.text
    try {
      const result = await readFullText({ text, config, controller, log })
      if (!result.ok) {
        return sendJson(res, 503, { ok: false, error: result.reason || '朗读失败', ...result })
      }
      sendJson(res, 200, { ok: true, ...result })
    } catch (error) {
      if (error?.name === 'AbortError') return sendJson(res, 200, { ok: true, stopped: true })
      throw error
    }
  })

  route('/local-voice/stop', 'POST', async (_req, res) => {
    controller.stop()
    sendJson(res, 200, { ok: true })
  })

  route('/local-voice/last', 'GET', async (req, res) => {
    const params = new URL(req.url, 'http://127.0.0.1').searchParams
    const messageId = params.get('messageId') || ''
    const sessionId = params.get('sessionId') || ''
    let text = ''
    if (messageId) text = repliesByMessage.get(messageId)?.text || ''
    else if (sessionId) text = lastReply.get(sessionId) || ''
    else text = [...lastReply.values()].at(-1) || ''
    sendJson(res, 200, { ok: true, text })
  })

  const port = discoverPort(ctx)
  if (port) {
    void writeFile(portFilePath(), `${JSON.stringify({ port }, null, 2)}\n`, 'utf8').catch(() => {})
  }

  let deferredRegistration = null
  if (options.manageRoutes !== false) {
    // Compatibility path (called directly outside the new shell): register on
    // the next tick so a previous runtime can dispose its routes first.
    deferredRegistration = setTimeout(() => {
      deferredRegistration = null
      if (disposed) return
      for (const [path, entry] of routes) {
        const dispose = ctx.webServer.register({
          kind: 'exact',
          path,
          auth: 'anonymous',
          handler: wrapRouteHandler(path, entry.method, entry.handler, log),
        })
        if (typeof dispose === 'function') disposers.push(dispose)
      }
    }, 0)
  }

  function dispose() {
    if (disposed) return
    disposed = true
    if (deferredRegistration) {
      clearTimeout(deferredRegistration)
      deferredRegistration = null
    }
    controller.stop()
    lastPlayed.clear()
    lastReply.clear()
    lastReplyId.clear()
    repliesByMessage.clear()
    lastSent.clear()
    turnStartAt.clear()
    sessions.clear()
    for (const stop of disposers.splice(0)) {
      try { stop() } catch { /* listener already removed */ }
    }
  }

  log.info?.('ready — configurable local voice framework')
  return { dispose, statePayload, config: () => config, routes }
}

/**
 * Plugin entry. The outer layer is intentionally tiny and stable: it owns one
 * mutable runtime plus a reload route, so updating the plugin's runtime code
 * (index.js + lib/*) takes effect via POST /local-voice/reload without
 * restarting DSH.
 */
export function apply(ctx, rawConfig = {}) {
  const log = ctx.logger?.('local-voice') ?? console
  let runtime = null
  let reloading = null
  const shellRuntimeRoutes = new Map() // path -> disposer

  function registerShellRoute(path, method, handler) {
    const register = () => ctx.webServer.register({
      kind: 'exact',
      path,
      auth: 'anonymous',
      handler: wrapRouteHandler(path, method, handler, log),
    })
    if (typeof ctx.effect === 'function') ctx.effect(register)
    else register()
  }

  // The shell owns the route registrations; each dispatcher looks up the
  // current runtime dynamically, so replacing the runtime never re-registers
  // (and never collides with) existing paths.
  function syncRuntimeRoutes() {
    const routes = runtime?.routes ?? new Map()
    for (const [path, dispose] of [...shellRuntimeRoutes]) {
      if (routes.has(path)) continue
      try { if (typeof dispose === 'function') dispose() } catch { /* already removed */ }
      shellRuntimeRoutes.delete(path)
    }
    for (const path of routes.keys()) {
      if (shellRuntimeRoutes.has(path)) continue
      const dispatcher = async (req, res) => {
        const entry = runtime?.routes?.get(path)
        if (!entry) return sendJson(res, 404, { ok: false, error: 'not found' })
        return wrapRouteHandler(path, entry.method, entry.handler, log)(req, res)
      }
      const dispose = ctx.webServer.register({ kind: 'exact', path, auth: 'anonymous', handler: dispatcher })
      shellRuntimeRoutes.set(path, dispose)
    }
  }

  runtime = createRuntime(ctx, rawConfig, { manageRoutes: false })
  syncRuntimeRoutes()

  registerShellRoute('/local-voice/reload', 'POST', async (_req, res) => {
    if (!reloading) {
      reloading = (async () => {
        const stamp = Date.now()
        const nextUrl = new URL(`./index.js?rev=${stamp}`, import.meta.url).href
        const nextModule = await import(nextUrl)
        const next = nextModule.createRuntime(ctx, rawConfig, { manageRoutes: false })
        const previous = runtime
        runtime = next
        try { previous?.dispose() } catch { /* previous runtime already stopped */ }
        syncRuntimeRoutes()
        return { rev: stamp }
      })().finally(() => { reloading = null })
    }
    const result = await reloading
    sendJson(res, 200, { ok: true, ...result, state: await runtime.statePayload() })
  })

  registerShellRoute('/local-voice/version', 'GET', async (_req, res) => {
    sendJson(res, 200, { ok: true, rev: pluginRevision() })
  })

  ctx.effect?.(() => () => {
    runtime?.dispose()
    runtime = null
    for (const dispose of shellRuntimeRoutes.values()) {
      try { if (typeof dispose === 'function') dispose() } catch { /* already removed */ }
    }
    shellRuntimeRoutes.clear()
  })
}

/** Revision marker used by the client panel to notice a hot reload. */
function pluginRevision() {
  try {
    const file = fileURLToPath(new URL('./index.js', import.meta.url))
    return String(statSync(file).mtimeMs)
  } catch {
    return '0'
  }
}
