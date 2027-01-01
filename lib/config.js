/**
 * Fully configurable framework settings, validation and per-profile persistence.
 * @module dsh-local-voice/lib/config
 */
import { readFileSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const EVENT_KEYS = Object.freeze([
  'started', 'approval', 'question', 'completed', 'aborted', 'interrupted', 'error', 'blocked', 'max-tokens', 'forked',
])

export const EVENT_LABELS = Object.freeze({
  started: '任务开始',
  approval: '需要授权',
  question: '需要选择 / 确认',
  completed: '任务完成',
  aborted: '用户取消',
  interrupted: '任务中断',
  error: '任务出错',
  blocked: '执行受阻',
  'max-tokens': '输出截断',
  forked: '会话分叉',
})

// Endpoint layout of the two supported reader protocols. `local` is the
// original tiny contract (GET /health + POST /tts); `openai` is the
// OpenAI-compatible speech API (POST /v1/audio/speech) served by audio.cpp
// and other local servers.
export const PROTOCOL_PATHS = Object.freeze({
  local: Object.freeze({ tts: '/tts', health: '/health', voices: '' }),
  openai: Object.freeze({ tts: '/v1/audio/speech', health: '/health', voices: '/v1/audio/voices' }),
})

export function protocolPaths(protocol) {
  return PROTOCOL_PATHS[protocol] ?? PROTOCOL_PATHS.local
}

const AUDIOCPP = '${pluginDir}/tools/audio-cpp/audiocpp_server.exe'
const COSYVOICE3_MODEL = '${modelsDir}/audio-cpp/CosyVoice3-GGUF/cosyvoice3-q8_0.gguf'
const COSYVOICE3_ARGS = [
  '--no-ui',
  '--log',
  '--model', COSYVOICE3_MODEL,
  '--family', 'cosyvoice3',
  '--task', 'clon',
  '--mode', 'offline',
  '--voice-dir', '${voicesDir}',
  '--threads', '8',
  '--request-option', 'template_name=zero_shot',
]

export const DEFAULTS = Object.freeze({
  enabled: true,

  // 会话识别与频率控制
  sessionScope: 'all',          // all | pinned
  pinnedSessionId: '',
  minDurationMs: 0,
  debounceMs: 800,
  cooldownMs: 0,
  maxPerMinute: 0,
  subagents: false,

  // 预合成提示语语音池
  hintsDir: '',
  randomHint: true,
  volume: 0.85,
  delayMs: 600,
  interruptReadOnHint: true,
  eventMap: {
    started: 'start',
    approval: 'approval',
    question: 'question',
    completed: 'done',
    aborted: 'interrupted',
    interrupted: 'interrupted',
    error: 'error',
    blocked: 'error',
    'max-tokens': 'error',
    forked: '',
  },

  // 全文朗读：通用本地小模型 HTTP 接口，不绑定任何具体引擎
  readerEnabled: true,
  readerProtocol: 'openai',      // local（/tts 契约）| openai（/v1/audio/speech）
  readerHost: '127.0.0.1',
  readerPort: 18130,
  readerHealthPath: '/health',
  readerTtsPath: '/v1/audio/speech',
  readerVoicesPath: '/v1/audio/voices', // 音色列表接口（openai 协议用），留空 = 不查询
  readerModel: 'cosyvoice3',
  readerVoice: 'default',
  readerSpeed: 1,
  readerVolume: 0.9,            // 全文朗读独立音量 0–1
  readerTimeoutMs: 45000,
  readerParams: {},
  readTrigger: 'manual',        // manual | completed | off（自动朗读默认关闭）
  maxChunkChars: 120,
  readMaxChars: 20000,

  // 引擎与模型文件目录；留空 = 插件目录下的 models/ 与 voices/
  modelsDir: '',
  voicesDir: '',

  // 本地模型启动脚本：一键拉起本机 HTTP 服务并自动切换到对应端口/音色
  launchProfiles: [
    {
      id: 'cosyvoice3-gpu',
      name: 'CosyVoice3 零样本克隆（显卡 Vulkan，推荐）',
      command: AUDIOCPP,
      args: [...COSYVOICE3_ARGS, '--backend', 'vulkan', '--port', '18130'],
      cwd: '${pluginDir}',
      port: 18130,
      protocol: 'openai',
      model: 'cosyvoice3',
      voice: 'default',
      requires: [AUDIOCPP, COSYVOICE3_MODEL],
      needsVoice: true,
      // Vulkan async execution adds a constant hiss on AMD GPUs (audio.cpp
      // issue #1953); disabling it drops the noise floor by ~60 dB.
      env: { GGML_VK_DISABLE_ASYNC: '1' },
    },
    {
      id: 'cosyvoice3-cpu',
      name: 'CosyVoice3 零样本克隆（CPU 兜底，较慢）',
      command: AUDIOCPP,
      args: [...COSYVOICE3_ARGS, '--backend', 'cpu', '--port', '18131', '--request-option', 'num_inference_steps=2'],
      cwd: '${pluginDir}',
      port: 18131,
      protocol: 'openai',
      model: 'cosyvoice3',
      voice: 'default',
      requires: [AUDIOCPP, COSYVOICE3_MODEL],
      needsVoice: true,
    },
  ],
})

/** Directory of this plugin package, used to expand ${pluginDir} in launch commands. */
export function pluginDirectory() {
  return dirname(fileURLToPath(new URL('../package.json', import.meta.url)))
}

/** Directory holding engine binaries and model weights (default: <pluginDir>/models). */
export function resolveModelsDir(config = {}, pluginDir = pluginDirectory()) {
  return config.modelsDir || join(pluginDir, 'models')
}

/** Directory holding reference voices for zero-shot cloning (default: <pluginDir>/voices). */
export function resolveVoicesDir(config = {}, pluginDir = pluginDirectory()) {
  return config.voicesDir || join(pluginDir, 'voices')
}

/**
 * Expand ${pluginDir}, ${modelsDir}, ${voicesDir} and ${profileDir} in a launch
 * command. `${python}` is resolved by the caller, which knows the machine.
 */
export function expandLaunchValue(value, pluginDir = pluginDirectory(), vars = {}) {
  if (typeof value !== 'string') return value
  return value
    .replace(/\$\{pluginDir\}/g, pluginDir)
    .replace(/\$\{modelsDir\}/g, vars.modelsDir ?? join(pluginDir, 'models'))
    .replace(/\$\{voicesDir\}/g, vars.voicesDir ?? join(pluginDir, 'voices'))
    .replace(/\$\{profileDir\}/g, vars.profileDir ?? '')
}

export function normalizeLaunchProfiles(value) {
  if (!Array.isArray(value)) return DEFAULTS.launchProfiles.map((p) => ({ ...p, args: [...p.args] }))
  const profiles = []
  for (const raw of value.slice(0, 20)) {
    if (!isRecord(raw)) continue
    const id = String(raw.id || '').trim().slice(0, 40)
    if (!id || profiles.some((p) => p.id === id)) continue
    const builtin = DEFAULTS.launchProfiles.find((item) => item.id === id)
    profiles.push({
      id,
      name: pickString(raw.name, id).slice(0, 120),
      command: pickString(raw.command, 'python').slice(0, 500),
      args: (Array.isArray(raw.args) ? raw.args : []).slice(0, 40).map((a) => String(a).trim().slice(0, 500)),
      cwd: pickString(raw.cwd, '').slice(0, 500),
      port: pickNumber(raw.port, 18125, 1, 65535, true),
      protocol: ENUM_RULES.readerProtocol.includes(raw.protocol) ? raw.protocol : 'local',
      model: pickString(raw.model, '').slice(0, 120),
      voice: pickString(raw.voice, '').slice(0, 120),
      requires: (Array.isArray(raw.requires) ? raw.requires : [])
        .slice(0, 10).map((a) => String(a).trim().slice(0, 500)).filter(Boolean),
      needsVoice: raw.needsVoice === true,
      // Profiles stored before `env` existed inherit the built-in preset's
      // environment, so engine fixes reach existing settings.
      env: normalizeLaunchEnv(raw.env === undefined ? builtin?.env : raw.env),
    })
  }
  return profiles
}

/** Extra environment variables for the launched process (string -> string). */
function normalizeLaunchEnv(value) {
  if (!isRecord(value)) return {}
  const env = {}
  for (const [key, item] of Object.entries(value).slice(0, 20)) {
    const name = String(key).trim().slice(0, 100)
    if (!name || name.includes('=')) continue
    env[name] = String(item ?? '').slice(0, 500)
  }
  return env
}

export const BOOLEAN_KEYS = [
  'enabled', 'subagents', 'randomHint', 'interruptReadOnHint', 'readerEnabled',
]

export const NUMBER_RULES = {
  minDurationMs: [0, 600_000, true],
  debounceMs: [0, 600_000, true],
  cooldownMs: [0, 600_000, true],
  maxPerMinute: [0, 120, true],
  delayMs: [0, 10_000, true],
  volume: [0, 1, false],
  readerPort: [1, 65535, true],
  readerSpeed: [0.5, 2, false],
  readerVolume: [0, 1, false],
  readerTimeoutMs: [1000, 300_000, true],
  maxChunkChars: [40, 200, true],
  readMaxChars: [100, 100_000, true],
}

export const STRING_KEYS = [
  'sessionScope', 'pinnedSessionId', 'hintsDir', 'readerHost',
  'readerHealthPath', 'readerTtsPath', 'readerVoicesPath', 'readerModel', 'readerVoice', 'readTrigger',
  'modelsDir', 'voicesDir',
]

export const ENUM_RULES = {
  sessionScope: ['all', 'pinned'],
  readTrigger: ['manual', 'completed', 'off'],
  readerProtocol: ['local', 'openai'],
}

export function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function httpError(status, message) {
  return Object.assign(new Error(message), { status })
}

function pickBoolean(value, fallback) {
  return typeof value === 'boolean' ? value : fallback
}

function pickNumber(value, fallback, min, max, integer) {
  const number = typeof value === 'number' && Number.isFinite(value) ? value : fallback
  const clamped = Math.min(max, Math.max(min, number))
  return integer ? Math.round(clamped) : clamped
}

function pickString(value, fallback) {
  return typeof value === 'string' ? value.trim() : fallback
}

function pickPath(value, fallback) {
  const text = pickString(value, fallback)
  return text.startsWith('/') ? text : `/${text}`
}

function pickOptionalPath(value, fallback) {
  const text = pickString(value, '') || fallback
  return text ? (text.startsWith('/') ? text : `/${text}`) : ''
}

/** Build the base URL of the local small-model HTTP service. */
export function readerBaseUrl(config) {
  const host = config.readerHost || '127.0.0.1'
  const authority = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host
  return `http://${authority}:${config.readerPort}`
}

/** Migrate older flat config keys into the current framework schema. */
export function migrateLegacy(raw) {
  const c = isRecord(raw) ? { ...raw } : {}
  if (!isRecord(c.eventMap)) {
    const legacy = {
      started: c.announceStart !== false ? DEFAULTS.eventMap.started : '',
      approval: c.announceApproval !== false ? 'approval' : '',
      question: c.announceQuestion !== false ? 'question' : '',
      completed: c.announceDone !== false ? 'done' : '',
      aborted: c.announceInterrupted !== false ? 'interrupted' : '',
      interrupted: c.announceInterrupted !== false ? 'interrupted' : '',
      error: c.announceError !== false ? 'error' : '',
      blocked: c.announceError !== false ? 'error' : '',
      'max-tokens': c.announceError !== false ? 'error' : '',
      forked: '',
    }
    c.eventMap = legacy
  }
  if (typeof c.readerUrl === 'string' && c.readerUrl.trim() && c.readerPort === undefined) {
    try {
      const url = new URL(c.readerUrl)
      c.readerHost = url.hostname || c.readerHost
      if (url.port) c.readerPort = Number(url.port)
      if (url.pathname && url.pathname !== '/') c.readerTtsPath = url.pathname
    } catch {
      // ignore malformed legacy URL
    }
  }
  if (c.completionMode === 'off') c.readTrigger = 'off'
  if (c.completionMode === 'digest' || c.completionMode === 'first') c.readTrigger = 'completed'
  return c
}

/** Fill every option so a partial or missing config is always safe. */
export function normalizeConfig(raw) {
  const c = migrateLegacy(raw)
  const eventMap = {}
  for (const key of EVENT_KEYS) {
    const value = c.eventMap[key]
    eventMap[key] = typeof value === 'string' ? value.trim().slice(0, 60) : (DEFAULTS.eventMap[key] ?? '')
  }
  const readerParams = isRecord(c.readerParams) ? JSON.parse(JSON.stringify(c.readerParams)) : {}
  const readerProtocol = ENUM_RULES.readerProtocol.includes(c.readerProtocol)
    ? c.readerProtocol
    : DEFAULTS.readerProtocol
  const paths = protocolPaths(readerProtocol)
  // A stored path that is the other protocol's default follows the protocol
  // switch; custom paths are left untouched.
  const rawTtsPath = pickString(c.readerTtsPath, '')
  let readerTtsPath = rawTtsPath ? (rawTtsPath.startsWith('/') ? rawTtsPath : `/${rawTtsPath}`) : paths.tts
  if (readerTtsPath === PROTOCOL_PATHS.local.tts || readerTtsPath === PROTOCOL_PATHS.openai.tts) {
    readerTtsPath = paths.tts
  }
  return {
    enabled: pickBoolean(c.enabled, DEFAULTS.enabled),
    sessionScope: ENUM_RULES.sessionScope.includes(c.sessionScope) ? c.sessionScope : DEFAULTS.sessionScope,
    pinnedSessionId: pickString(c.pinnedSessionId, DEFAULTS.pinnedSessionId),
    minDurationMs: pickNumber(c.minDurationMs, DEFAULTS.minDurationMs, ...NUMBER_RULES.minDurationMs),
    debounceMs: pickNumber(c.debounceMs, DEFAULTS.debounceMs, ...NUMBER_RULES.debounceMs),
    cooldownMs: pickNumber(c.cooldownMs, DEFAULTS.cooldownMs, ...NUMBER_RULES.cooldownMs),
    maxPerMinute: pickNumber(c.maxPerMinute, DEFAULTS.maxPerMinute, ...NUMBER_RULES.maxPerMinute),
    subagents: pickBoolean(c.subagents, DEFAULTS.subagents),
    hintsDir: pickString(c.hintsDir, DEFAULTS.hintsDir),
    randomHint: pickBoolean(c.randomHint, DEFAULTS.randomHint),
    volume: pickNumber(c.volume, DEFAULTS.volume, ...NUMBER_RULES.volume),
    delayMs: pickNumber(c.delayMs, DEFAULTS.delayMs, ...NUMBER_RULES.delayMs),
    interruptReadOnHint: pickBoolean(c.interruptReadOnHint, DEFAULTS.interruptReadOnHint),
    eventMap,
    readerEnabled: pickBoolean(c.readerEnabled, DEFAULTS.readerEnabled),
    readerProtocol,
    readerHost: pickString(c.readerHost, DEFAULTS.readerHost),
    readerPort: pickNumber(c.readerPort, DEFAULTS.readerPort, ...NUMBER_RULES.readerPort),
    readerHealthPath: pickPath(c.readerHealthPath, paths.health),
    readerTtsPath,
    readerVoicesPath: pickOptionalPath(c.readerVoicesPath, paths.voices),
    readerModel: pickString(c.readerModel, DEFAULTS.readerModel),
    readerVoice: pickString(c.readerVoice, DEFAULTS.readerVoice),
    readerSpeed: pickNumber(c.readerSpeed, DEFAULTS.readerSpeed, ...NUMBER_RULES.readerSpeed),
    readerVolume: pickNumber(c.readerVolume, DEFAULTS.readerVolume, ...NUMBER_RULES.readerVolume),
    readerTimeoutMs: pickNumber(c.readerTimeoutMs, DEFAULTS.readerTimeoutMs, ...NUMBER_RULES.readerTimeoutMs),
    readerParams,
    readTrigger: ENUM_RULES.readTrigger.includes(c.readTrigger) ? c.readTrigger : DEFAULTS.readTrigger,
    maxChunkChars: pickNumber(c.maxChunkChars, DEFAULTS.maxChunkChars, ...NUMBER_RULES.maxChunkChars),
    readMaxChars: pickNumber(c.readMaxChars, DEFAULTS.readMaxChars, ...NUMBER_RULES.readMaxChars),
    modelsDir: pickString(c.modelsDir, DEFAULTS.modelsDir),
    voicesDir: pickString(c.voicesDir, DEFAULTS.voicesDir),
    launchProfiles: normalizeLaunchProfiles(c.launchProfiles),
  }
}

/** Validate a partial settings update from the local settings panel. */
export function parseSettingsPatch(body) {
  if (!isRecord(body)) throw httpError(400, 'settings must be a JSON object')
  const patch = {}
  for (const key of BOOLEAN_KEYS) {
    if (body[key] === undefined) continue
    if (typeof body[key] !== 'boolean') throw httpError(400, `${key} must be a boolean`)
    patch[key] = body[key]
  }
  for (const [key, [min, max, integer]] of Object.entries(NUMBER_RULES)) {
    if (body[key] === undefined) continue
    const value = body[key]
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
      throw httpError(400, `${key} must be a number in [${min}, ${max}]`)
    }
    patch[key] = integer ? Math.round(value) : value
  }
  for (const key of STRING_KEYS) {
    if (body[key] === undefined) continue
    if (typeof body[key] !== 'string') throw httpError(400, `${key} must be a string`)
    patch[key] = body[key].trim().slice(0, 1000)
  }
  for (const [key, allowed] of Object.entries(ENUM_RULES)) {
    if (body[key] !== undefined && !allowed.includes(body[key])) {
      throw httpError(400, `${key} must be one of ${allowed.join(', ')}`)
    }
  }
  if (body.readerParams !== undefined) {
    if (!isRecord(body.readerParams)) throw httpError(400, 'readerParams must be a JSON object')
    patch.readerParams = body.readerParams
  }
  if (body.eventMap !== undefined) {
    if (!isRecord(body.eventMap)) throw httpError(400, 'eventMap must be a JSON object')
    const eventMap = {}
    for (const [key, value] of Object.entries(body.eventMap)) {
      if (!EVENT_KEYS.includes(key)) continue
      if (typeof value !== 'string') throw httpError(400, `eventMap.${key} must be a string`)
      eventMap[key] = value.trim().slice(0, 60)
    }
    patch.eventMap = eventMap
  }
  if (body.launchProfiles !== undefined) {
    if (!Array.isArray(body.launchProfiles)) throw httpError(400, 'launchProfiles must be an array')
    patch.launchProfiles = normalizeLaunchProfiles(body.launchProfiles)
  }
  return patch
}

/**
 * Standard Schema required by Cordis `resolveConfig`.
 * Full normalization happens in `normalizeConfig`, so partial patches stay valid.
 */
export const Config = {
  '~standard': {
    version: 1,
    vendor: 'dsh-local-voice',
    validate(value) {
      if (value === undefined || value === null) return { value }
      if (!isRecord(value)) return { issues: [{ message: 'config must be a mapping' }] }
      const issues = []
      for (const key of BOOLEAN_KEYS) {
        if (value[key] !== undefined && typeof value[key] !== 'boolean') {
          issues.push({ message: `${key} must be a boolean`, path: [key] })
        }
      }
      for (const [key, [min, max]] of Object.entries(NUMBER_RULES)) {
        const entry = value[key]
        if (entry !== undefined && (typeof entry !== 'number' || !Number.isFinite(entry) || entry < min || entry > max)) {
          issues.push({ message: `${key} must be a number in [${min}, ${max}]`, path: [key] })
        }
      }
      for (const key of STRING_KEYS) {
        if (value[key] !== undefined && typeof value[key] !== 'string') {
          issues.push({ message: `${key} must be a string`, path: [key] })
        }
      }
      for (const [key, allowed] of Object.entries(ENUM_RULES)) {
        if (value[key] !== undefined && !allowed.includes(value[key])) {
          issues.push({ message: `${key} must be one of ${allowed.join(', ')}`, path: [key] })
        }
      }
      if (value.eventMap !== undefined && !isRecord(value.eventMap)) {
        issues.push({ message: 'eventMap must be a mapping', path: ['eventMap'] })
      }
      if (value.readerParams !== undefined && !isRecord(value.readerParams)) {
        issues.push({ message: 'readerParams must be a mapping', path: ['readerParams'] })
      }
      if (value.launchProfiles !== undefined && !Array.isArray(value.launchProfiles)) {
        issues.push({ message: 'launchProfiles must be an array', path: ['launchProfiles'] })
      }
      return issues.length > 0 ? { issues } : { value }
    },
  },
  jsonSchema: {
    type: 'object',
    description: 'Configurable local voice framework for DSH.',
    properties: {
      ...Object.fromEntries(BOOLEAN_KEYS.map((key) => [key, { type: 'boolean', default: DEFAULTS[key] }])),
      ...Object.fromEntries(Object.entries(NUMBER_RULES).map(([key, [min, max]]) => [
        key, { type: 'number', minimum: min, maximum: max, default: DEFAULTS[key] },
      ])),
      ...Object.fromEntries(STRING_KEYS.map((key) => [key, { type: 'string', default: DEFAULTS[key] }])),
      ...Object.fromEntries(Object.entries(ENUM_RULES).map(([key, allowed]) => [
        key, { type: 'string', enum: allowed, default: DEFAULTS[key] },
      ])),
      eventMap: { type: 'object', default: DEFAULTS.eventMap },
      readerParams: { type: 'object', default: DEFAULTS.readerParams },
      launchProfiles: { type: 'array', default: DEFAULTS.launchProfiles },
    },
    additionalProperties: true,
  },
  simplify(value) {
    return isRecord(value) ? { ...value } : {}
  },
}

/** Per-profile JSON file holding settings edited in the Settings panel. */
export function settingsFilePath() {
  const profileDir = process.env.DSH_PROFILE_DIR
    || join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'profiles', process.env.DSH_PROFILE || 'desktop')
  return join(profileDir, 'local-voice.json')
}

/** Per-profile file holding the DSH host HTTP port for CLI hotkeys. */
export function portFilePath() {
  return join(dirname(settingsFilePath()), 'local-voice-port.json')
}

/** Per-profile file tracking PIDs of local model services launched by this plugin. */
export function servicesFilePath() {
  return join(dirname(settingsFilePath()), 'local-voice-services.json')
}

export function readStoredSettings(file) {
  try {
    const stored = JSON.parse(readFileSync(file, 'utf8'))
    if (isRecord(stored)) return stored
  } catch {
    // Missing or malformed state falls back to the plugin config.
  }
  return {}
}

export async function writeStoredSettings(file, settings) {
  await mkdir(dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.tmp`
  await writeFile(temporary, `${JSON.stringify(settings, null, 2)}\n`, 'utf8')
  await rename(temporary, file)
}
