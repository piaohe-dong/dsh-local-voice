import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  Config, DEFAULTS, EVENT_KEYS, expandLaunchValue, normalizeConfig, parseSettingsPatch, readerBaseUrl,
} from '../lib/config.js'
import {
  PlaybackController, concatWavPcm16, parseWavPcm16, pickHint, resolveHintFile, safeSegment, scaleWavPcm16, wavSeconds,
} from '../lib/audio.js'
import {
  buildTtsPayload, cleanSpokenText, normalizeForSpeech, readFullText, splitForTts, splitOpening,
} from '../lib/reader.js'
import { deleteVoice, listVoices, promptTextPath, saveVoice } from '../lib/voices.js'
import { apply, selectReplyText } from '../index.js'

function makeWav(samples, sampleRate = 24000) {
  const buffer = Buffer.alloc(44 + samples.length * 2)
  buffer.write('RIFF', 0)
  buffer.writeUInt32LE(36 + samples.length * 2, 4)
  buffer.write('WAVE', 8)
  buffer.write('fmt ', 12)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(sampleRate, 24)
  buffer.writeUInt32LE(sampleRate * 2, 28)
  buffer.writeUInt16LE(2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(samples.length * 2, 40)
  samples.forEach((sample, index) => buffer.writeInt16LE(sample, 44 + index * 2))
  return buffer
}

function loopbackReq(method = 'GET', url = '/local-voice/state', body = undefined) {
  return {
    method,
    url,
    headers: {},
    socket: { remoteAddress: '127.0.0.1' },
    on(event, listener) {
      if (event === 'data' && body !== undefined) queueMicrotask(() => listener(Buffer.from(body)))
      if (event === 'end') queueMicrotask(() => listener())
    },
  }
}

function fakeCtx() {
  const listeners = new Map()
  const routes = new Map()
  const effects = []
  return {
    listeners,
    routes,
    effects,
    logger: () => ({ info() {}, warn() {}, debug() {} }),
    on: (event, handler) => {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(handler)
    },
    effect: (fn) => {
      const dispose = fn()
      effects.push(() => (typeof dispose === 'function' ? dispose() : undefined))
    },
    webServer: { register: (spec) => routes.set(spec.path, spec.handler) },
  }
}

async function callRoute(routes, path, method = 'GET', payload = undefined) {
  const body = payload !== undefined ? JSON.stringify(payload) : undefined
  let raw = ''
  let status = 0
  const res = {
    headersSent: false,
    writeHead(code) { status = code },
    end(text) { raw = text || '' },
  }
  await routes.get(path.split('?')[0])(loopbackReq(method, path, body), res)
  return { status, data: JSON.parse(raw) }
}

test('normalizeConfig fills defaults, clamps numbers and migrates legacy keys', () => {
  assert.deepEqual(normalizeConfig({}), { ...DEFAULTS })
  const cfg = normalizeConfig({
    enabled: false,
    volume: 5,
    readerPort: 99999,
    announceDone: false,
    sessionScope: 'bogus',
  })
  assert.equal(cfg.enabled, false)
  assert.equal(cfg.volume, 1)
  assert.equal(cfg.readerPort, 65535)
  assert.equal(cfg.eventMap.completed, '')
  assert.equal(cfg.sessionScope, 'all')
  const migrated = normalizeConfig({ readerUrl: 'http://127.0.0.1:19999/custom' })
  assert.equal(migrated.readerPort, 19999)
  assert.equal(migrated.readerTtsPath, '/custom')
  assert.equal(readerBaseUrl(migrated), 'http://127.0.0.1:19999')
  assert.equal(normalizeConfig(null).readerHost, DEFAULTS.readerHost)
  assert.equal(EVENT_KEYS.includes('completed'), true)
  assert.equal(EVENT_KEYS.includes('started'), true)
  assert.equal(normalizeConfig({}).eventMap.started, 'start', 'task-start hints are on by default')
  assert.equal(normalizeConfig({ announceDone: true }).eventMap.started, 'start')
  assert.equal(normalizeConfig({ announceStart: false }).eventMap.started, '', 'legacy switch can turn start hints off')
  assert.deepEqual(parseSettingsPatch({ eventMap: { started: 'start' } }).eventMap, { started: 'start' })
})

test('parseSettingsPatch validates all configurable groups', () => {
  const patch = parseSettingsPatch({
    sessionScope: 'pinned',
    pinnedSessionId: 's1',
    readerPort: 18126,
    readerModel: 'kokoro-v1.1-zh',
    readerParams: { lang: 'zh' },
    eventMap: { completed: 'done', forked: '' },
    maxPerMinute: 5,
  })
  assert.equal(patch.sessionScope, 'pinned')
  assert.equal(patch.readerModel, 'kokoro-v1.1-zh')
  assert.deepEqual(patch.eventMap, { completed: 'done', forked: '' })
  assert.throws(() => parseSettingsPatch({ sessionScope: 'nope' }), /sessionScope/)
  assert.throws(() => parseSettingsPatch({ readerPort: 0 }), /readerPort/)
  assert.throws(() => parseSettingsPatch({ readerParams: [] }), /readerParams/)
  assert.throws(() => parseSettingsPatch({ eventMap: [] }), /eventMap/)
})

test('Config Standard Schema validates known fields', () => {
  assert.deepEqual(Config['~standard'].validate({ readerPort: 18126 }).value, { readerPort: 18126 })
  const result = Config['~standard'].validate({ volume: 'loud', readTrigger: 'bad' })
  assert.equal(result.issues.length, 2)
})

test('pickHint supports random and rotation without immediate repeats', () => {
  const files = ['/a/01.wav', '/a/02.wav', '/a/03.wav']
  assert.equal(pickHint([]), undefined)
  assert.equal(pickHint(['/a/01.wav'], { lastPlayed: '/a/01.wav' }), '/a/01.wav')
  assert.notEqual(pickHint(files, { lastPlayed: '/a/01.wav', rng: () => 0.99 }), '/a/01.wav')
  assert.equal(pickHint(files, { random: false, lastPlayed: '/a/01.wav' }), '/a/02.wav')
  assert.equal(pickHint(files, { random: false, lastPlayed: '/a/03.wav' }), '/a/01.wav')
})

test('path segments are sanitized against traversal', () => {
  assert.equal(safeSegment('../secret'), undefined)
  assert.equal(safeSegment('a/b'), undefined)
  assert.equal(resolveHintFile('/pool', 'done', '../x.wav'), undefined)
  assert.equal(resolveHintFile('/pool', 'done', 'note.txt'), undefined)
  assert.equal(resolveHintFile('/pool', 'done', '01.wav'), join('/pool', 'done', '01.wav'))
})

test('scaleWavPcm16 scales PCM16 samples without touching system volume', () => {
  const original = makeWav([1000, -2000, 32767])
  const scaled = scaleWavPcm16(original, 0.5)
  assert.ok(scaled)
  assert.equal(scaled.readInt16LE(44), 500)
  assert.equal(scaled.readInt16LE(46), -1000)
  assert.equal(scaled.readInt16LE(48), 16384)
  assert.equal(original.readInt16LE(44), 1000)
  assert.equal(scaleWavPcm16(Buffer.alloc(10), 0.5), null)
})

test('cleanSpokenText and splitForTts respect chunk limits', () => {
  const dirty = '# 标题\n```js\nconst x = 1\n```\n看[文档](https://example.com)和`代码`。\n**重点**！'
  const clean = cleanSpokenText(dirty)
  assert.equal(clean.includes('const x = 1'), false)
  assert.equal(clean.includes('https://example.com'), false)
  assert.equal(clean.includes('**'), false)
  assert.ok(clean.includes('看文档和代码'))
  const text = '第一句比较长，需要按字数切分，不能超出模型限制。第二句也一样，请自动分段处理。第三句收尾，不要拖太长。第四句继续补充一点内容，确保总长度超过八十个字符。第五句再补充一些用于验证切段的文字，保证能 split 成多段而不是只出一段。'
  const chunks = splitForTts(text, 40)
  assert.ok(chunks.length >= 3)
  for (const chunk of chunks) assert.ok(chunk.length <= 40)
})

test('normalizeForSpeech spells identifiers without touching prose or numbers', () => {
  assert.equal(
    normalizeForSpeech('已安装 dsh-local-voice 插件，端口 18125，运行 npm test。'),
    '已安装 D S H local voice 插件，端口 18125，运行 N P M test。',
  )
  assert.equal(normalizeForSpeech('调用 API 读取 JSON 和 HTML，版本 v1.2.3，大小 3.5 MB。'), '调用 A P I 读取 JSON 和 H T M L，版本 v1.2.3，大小 3.5 M B。')
  assert.equal(normalizeForSpeech('打开 Chrome 浏览器访问 GitHub。'), '打开 Chrome 浏览器访问 GitHub。')
  assert.equal(normalizeForSpeech(''), '')
  assert.equal(cleanSpokenText('文档见 https://example.com/a?b=1 页面'), '文档见 页面')
})

test('buildTtsPayload forwards model, voice, speed and extra params', () => {
  const cfg = normalizeConfig({
    readerProtocol: 'local',
    readerModel: 'kokoro-v1.1-zh',
    readerVoice: 'zf_001',
    readerSpeed: 1.2,
    readerParams: { lang: 'zh', custom: 7 },
  })
  assert.deepEqual(buildTtsPayload(cfg, '你好'), {
    text: '你好', speed: 1.2, lang: 'zh', custom: 7, model: 'kokoro-v1.1-zh', voice: 'zf_001',
  })
  const openai = normalizeConfig({
    readerProtocol: 'openai',
    readerModel: 'cosyvoice3',
    readerVoice: 'ref',
    readerParams: { options: { seed: 7 } },
  })
  assert.deepEqual(buildTtsPayload(openai, '你好'), {
    input: '你好', speed: 1, options: { seed: 7 }, model: 'cosyvoice3', voice: 'ref',
  })
})

test('reader protocol switches default paths and keeps custom ones', () => {
  assert.equal(normalizeConfig({}).readerProtocol, 'openai')
  const openai = normalizeConfig({ readerProtocol: 'openai' })
  assert.equal(openai.readerTtsPath, '/v1/audio/speech')
  assert.equal(openai.readerVoicesPath, '/v1/audio/voices')
  const upgraded = normalizeConfig({ readerProtocol: 'openai', readerTtsPath: '/tts', readerVoicesPath: '' })
  assert.equal(upgraded.readerTtsPath, '/v1/audio/speech')
  assert.equal(upgraded.readerVoicesPath, '/v1/audio/voices')
  const back = normalizeConfig({ readerProtocol: 'local', readerTtsPath: '/v1/audio/speech' })
  assert.equal(back.readerTtsPath, '/tts')
  assert.equal(back.readerVoicesPath, '')
  const custom = normalizeConfig({ readerProtocol: 'openai', readerTtsPath: 'custom/tts' })
  assert.equal(custom.readerTtsPath, '/custom/tts')
  assert.throws(() => parseSettingsPatch({ readerProtocol: 'bogus' }), /readerProtocol/)
})

test('PCM16 WAV helpers parse, concatenate and measure audio', () => {
  const a = makeWav([100, -100])
  const b = makeWav([200, -200, 300])
  assert.equal(parseWavPcm16(a).sampleRate, 24000)
  assert.equal(wavSeconds(a), 2 / 24000)
  const merged = concatWavPcm16([a, b])
  assert.ok(merged)
  assert.equal(merged.length, 44 + 5 * 2)
  assert.equal(merged.readInt16LE(44), 100)
  assert.equal(merged.readInt16LE(44 + 4), 200)
  assert.equal(parseWavPcm16(merged).frames, 5)
  assert.equal(concatWavPcm16([a, makeWav([1], 16000)]), null, 'different sample rates cannot be merged')
  assert.equal(concatWavPcm16([a, Buffer.alloc(60)]), null, 'non-WAV input cannot be merged')
  assert.equal(wavSeconds(Buffer.alloc(60)), 0)
})

test('splitOpening cuts a short first segment only when it helps', () => {
  assert.deepEqual(splitOpening([]), [])
  assert.deepEqual(splitOpening(['短句。', '第二句。']), ['短句。', '第二句。'])
  const long = '这是一个比较长的开头句子，用来验证首段会被单独切出来，这样朗读可以在其余内容还在合成的时候就开始播放。第二句紧跟着它。'
  const split = splitOpening([long, '第三句。'])
  assert.equal(split.length, 3)
  assert.equal(split[0], '这是一个比较长的开头句子，用来验证首段会被单独切出来，这样朗读可以在其余内容还在合成的时候就开始播放。')
  assert.equal(split[1], '第二句紧跟着它。')
  assert.equal(split[2], '第三句。')
  assert.deepEqual(splitOpening(['没有标点的长句子'.repeat(8)]).length, 1)
})

test('PlaybackController stops queued jobs and aborts active job', async () => {
  const controller = new PlaybackController()
  let aborted = false
  const first = controller.enqueue('read', async ({ signal }) => {
    await new Promise((resolve) => {
      signal.addEventListener('abort', () => {
        aborted = true
        resolve()
      }, { once: true })
    })
    return { interrupted: true }
  })
  const second = controller.enqueue('hint', async () => 'played')
  controller.stop()
  const firstResult = await first
  const secondResult = await second
  assert.equal(firstResult.interrupted, true)
  assert.equal(aborted, true)
  assert.equal(secondResult.stopped, true)
})

test('apply registers framework routes, caches reply, manages hints and pinning', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'dsh-local-voice-test-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = profile
  try {
    const ctx = fakeCtx()
    apply(ctx, {
      enabled: true,
      hintsDir: join(profile, 'hints'),
      voicesDir: join(profile, 'voices'),
      modelsDir: join(profile, 'models'),
    })
    assert.ok(ctx.listeners.has('session/event'))
    assert.ok(ctx.listeners.has('approval/request'))
    assert.ok(ctx.listeners.has('user-questions/request'))
    assert.ok(ctx.routes.has('/local-voice/state'))
    assert.ok(ctx.routes.has('/local-voice/settings'))
    assert.ok(ctx.routes.has('/local-voice/reset'))
    assert.ok(ctx.routes.has('/local-voice/health'))
    assert.ok(ctx.routes.has('/local-voice/pin'))
    assert.ok(ctx.routes.has('/local-voice/preview'))
    assert.ok(ctx.routes.has('/local-voice/hints/upload'))
    assert.ok(ctx.routes.has('/local-voice/hints/delete'))
    assert.ok(ctx.routes.has('/local-voice/read'))
    assert.ok(ctx.routes.has('/local-voice/stop'))
    assert.ok(ctx.routes.has('/local-voice/last'))
    assert.ok(ctx.routes.has('/local-voice/service/start'))
    assert.ok(ctx.routes.has('/local-voice/service/stop'))

    const state = await callRoute(ctx.routes, '/local-voice/state')
    assert.equal(state.status, 200)
    assert.deepEqual(state.data.pools, {})
    assert.ok(Array.isArray(state.data.sessions))
    assert.ok(Array.isArray(state.data.hintSets), 'bundled hint sets should be listed')
    assert.ok(state.data.hintSets.some((set) => set.dir.endsWith('hints') && typeof set.label === 'string'))

    const onSessionEvent = ctx.listeners.get('session/event')[0]
    const session = { id: 's1', header: { cwd: 'C:/tmp/proj' } }
    onSessionEvent(session, { type: 'turn/start' })
    await new Promise((resolve) => setTimeout(resolve, 50))
    const afterStart = await callRoute(ctx.routes, '/local-voice/state')
    assert.equal(afterStart.data.recent.length, 0, 'an empty start pool stays silent')
    const wav = makeWav([100])
    mkdirSync(join(profile, 'hints', 'done'), { recursive: true })
    writeFileSync(join(profile, 'hints', 'done', '01.wav'), wav)
    const uploaded = await callRoute(ctx.routes, '/local-voice/hints/upload', 'POST', {
      pool: 'custom', fileName: 'a.wav', dataBase64: wav.toString('base64'),
    })
    assert.equal(uploaded.status, 200)
    assert.deepEqual(uploaded.data.pools.custom, ['a.wav'])

    onSessionEvent(session, {
      type: 'assistant/message',
      data: { message: { role: 'assistant', content: [{ type: 'text', text: '这是本轮完整回复。' }] } },
    })
    const last = await callRoute(ctx.routes, '/local-voice/last')
    assert.equal(last.data.text, '这是本轮完整回复。')
    const state2 = await callRoute(ctx.routes, '/local-voice/state')
    assert.equal(state2.data.sessions[0].label, 'proj')

    const pinned = await callRoute(ctx.routes, '/local-voice/pin', 'POST', { sessionId: 's1' })
    assert.equal(pinned.data.settings.sessionScope, 'pinned')
    assert.equal(pinned.data.settings.pinnedSessionId, 's1')

    const updated = await callRoute(ctx.routes, '/local-voice/settings', 'POST', {
      readerPort: 18126, eventMap: { completed: 'custom' },
    })
    assert.equal(updated.data.settings.readerPort, 18126)
    assert.equal(updated.data.settings.eventMap.completed, 'custom')
    assert.equal(updated.data.settings.eventMap.approval, 'approval')

    const badLaunch = await callRoute(ctx.routes, '/local-voice/service/start', 'POST', { id: 'missing' })
    assert.equal(badLaunch.status, 404)
    const stopUnknown = await callRoute(ctx.routes, '/local-voice/service/stop', 'POST', { id: 'missing' })
    assert.equal(stopUnknown.status, 200)
    assert.equal(stopUnknown.data.stopped, false)
    assert.ok(Array.isArray(stopUnknown.data.state.services))

    const deleted = await callRoute(ctx.routes, '/local-voice/hints/delete', 'POST', { pool: 'custom', fileName: 'a.wav' })
    assert.deepEqual(deleted.data.pools.custom, [])
    const reset = await callRoute(ctx.routes, '/local-voice/reset', 'POST')
    assert.equal(reset.data.settings.readerPort, DEFAULTS.readerPort)
    assert.equal(reset.data.settings.sessionScope, 'all')
    for (const fn of ctx.effects) fn()
  } finally {
    if (previous === undefined) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    rmSync(profile, { recursive: true, force: true })
  }
})

test('launch profiles are configurable, bounded and expand ${pluginDir}', () => {
  const base = normalizeConfig({})
  assert.ok(Array.isArray(base.launchProfiles))
  assert.deepEqual(base.launchProfiles.map((p) => p.id), ['cosyvoice3-gpu', 'cosyvoice3-cpu'])
  assert.equal(base.launchProfiles[0].port, 18130)
  assert.equal(base.launchProfiles[0].protocol, 'openai')
  assert.equal(base.launchProfiles[0].model, 'cosyvoice3')
  assert.equal(base.launchProfiles[0].voice, 'default')
  assert.equal(base.launchProfiles[0].needsVoice, true)
  assert.deepEqual(base.launchProfiles[0].env, { GGML_VK_DISABLE_ASYNC: '1' })
  assert.equal(base.readTrigger, 'manual', 'auto full-text reading is off by default')

  const patched = parseSettingsPatch({
    launchProfiles: [
      { id: 'x', name: 'X', command: 'python', args: ['${pluginDir}/s.py', '--port', '19000'],
        cwd: '${pluginDir}', port: 19000, voice: 'v1' },
      { id: 'x', name: 'duplicate', command: 'python' },
    ],
  })
  assert.equal(patched.launchProfiles.length, 1)
  assert.equal(patched.launchProfiles[0].port, 19000)
  assert.equal(patched.launchProfiles[0].protocol, 'local')
  assert.deepEqual(patched.launchProfiles[0].requires, [])
  assert.deepEqual(patched.launchProfiles[0].env, {})
  const withEnv = parseSettingsPatch({
    launchProfiles: [{ id: 'y', command: 'x', env: { A: 1, 'B=C': 'skip', D: true } }],
  })
  assert.deepEqual(withEnv.launchProfiles[0].env, { A: '1', D: 'true' })
  assert.equal(expandLaunchValue(patched.launchProfiles[0].args[0], '/plug'), '/plug/s.py')
  assert.equal(expandLaunchValue('${modelsDir}/m.gguf', '/plug', { modelsDir: '/models' }), '/models/m.gguf')
  assert.equal(expandLaunchValue('${modelsDir}', '/plug'), join('/plug', 'models'))
  assert.equal(expandLaunchValue('${voicesDir}', '/plug', { voicesDir: '/voices' }), '/voices')
  assert.throws(() => parseSettingsPatch({ launchProfiles: {} }), /array/)
  assert.doesNotThrow(() => Config['~standard'].validate({ launchProfiles: [] }))
})

test('auto-read runs after completed turns when enabled and reports failure when reader is offline', async () => {
  const previous = process.env.DSH_PROFILE_DIR
  const profile = mkdtempSync(join(tmpdir(), 'dsh-lv-auto-'))
  process.env.DSH_PROFILE_DIR = profile
  try {
    const ctx = fakeCtx()
    apply(ctx, { hintsDir: join(profile, 'empty-hints'), readerPort: 18125, readTrigger: 'completed' })
    const onSessionEvent = ctx.listeners.get('session/event')[0]
    const session = { id: 's-auto', header: { cwd: 'C:/tmp/proj' } }
    onSessionEvent(session, {
      type: 'assistant/message',
      data: { message: { role: 'assistant', content: [{ type: 'text', text: '自动朗读测试文本' }] } },
    })
    onSessionEvent(session, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
    await new Promise((resolve) => setTimeout(resolve, 1800))
    const state = await callRoute(ctx.routes, '/local-voice/state')
    const auto = state.data.recent.find((entry) => entry.event === 'auto-read')
    assert.ok(auto, 'completed turn with readTrigger=completed should attempt auto reading')
    assert.equal(auto.played, false, 'offline reader yields a logged failure instead of throwing')
    for (const fn of ctx.effects) fn()
  } finally {
    if (previous === undefined) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    rmSync(profile, { recursive: true, force: true })
  }
})

test('reload route rebuilds the runtime in-process without restarting DSH', async () => {
  const previous = process.env.DSH_PROFILE_DIR
  const profile = mkdtempSync(join(tmpdir(), 'dsh-lv-reload-'))
  process.env.DSH_PROFILE_DIR = profile
  try {
    const ctx = fakeCtx()
    apply(ctx, { hintsDir: join(profile, 'empty-hints') })
    assert.ok(ctx.routes.has('/local-voice/reload'))
    assert.ok(ctx.routes.has('/local-voice/version'))
    const version = await callRoute(ctx.routes, '/local-voice/version')
    assert.equal(version.status, 200)
    assert.ok(version.data.rev)
    const reloaded = await callRoute(ctx.routes, '/local-voice/reload', 'POST', {})
    assert.equal(reloaded.status, 200)
    assert.equal(reloaded.data.ok, true)
    assert.ok(reloaded.data.rev)
    assert.ok(reloaded.data.state && reloaded.data.state.ok)
    for (const fn of ctx.effects) fn()
  } finally {
    if (previous === undefined) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    rmSync(profile, { recursive: true, force: true })
  }
})

test('service start reuses an already-online service instead of spawning a duplicate', async () => {
  const http = await import('node:http')
  const server = http.createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true, engine: 'fake', voices: ['v1'] }))
      return
    }
    res.writeHead(404).end()
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const previous = process.env.DSH_PROFILE_DIR
  const profile = mkdtempSync(join(tmpdir(), 'dsh-lv-reuse-'))
  process.env.DSH_PROFILE_DIR = profile
  try {
    const ctx = fakeCtx()
    apply(ctx, {
      hintsDir: join(profile, 'empty-hints'),
      readerPort: 1,
      readerEnabled: false,
      launchProfiles: [{
        id: 'demo', name: 'Demo', command: 'python', args: ['server.py', '--port', String(port)],
        cwd: '', port, voice: 'v1',
      }],
    })
    const state = await callRoute(ctx.routes, '/local-voice/state')
    const demo = state.data.services.find((item) => item.id === 'demo')
    assert.equal(demo.healthy, true)
    assert.equal(demo.running, false)
    assert.equal(demo.canStop, true, 'healthy but untracked service must still be stoppable')

    const started = await callRoute(ctx.routes, '/local-voice/service/start', 'POST', { id: 'demo' })
    assert.equal(started.status, 200)
    assert.equal(started.data.already, true, 'already-online service should be reused, not spawned twice')
    assert.equal(started.data.state.settings.readerPort, port)
    for (const fn of ctx.effects) fn()
  } finally {
    server.close()
    if (previous === undefined) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    rmSync(profile, { recursive: true, force: true })
  }
})

test('reference voice library stores recordings with their transcripts', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-lv-voices-'))
  try {
    const wav = makeWav([1, 2, 3])
    await saveVoice(dir, 'alice', wav, '今天天气很好')
    await saveVoice(dir, 'bob', wav, '')
    assert.deepEqual(await listVoices(dir), [
      { name: 'alice', transcript: '今天天气很好' },
      { name: 'bob', transcript: '' },
    ])
    assert.equal(readFileSync(promptTextPath(dir), 'utf8'), 'alice|今天天气很好\n')
    await saveVoice(dir, 'alice', wav, '换一句\n带换行')
    assert.equal((await listVoices(dir))[0].transcript, '换一句 带换行')
    await deleteVoice(dir, 'alice')
    assert.deepEqual((await listVoices(dir)).map((voice) => voice.name), ['bob'])
    assert.equal(readFileSync(promptTextPath(dir), 'utf8'), '')
    await assert.rejects(saveVoice(dir, '../evil', wav, ''), /invalid voice name/)
    assert.deepEqual(await listVoices(join(dir, 'missing')), [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('settings routes manage reference voices, report engine status and preflight launches', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'dsh-lv-voices-route-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = profile
  try {
    const ctx = fakeCtx()
    apply(ctx, {
      hintsDir: join(profile, 'hints'),
      voicesDir: join(profile, 'voices'),
      modelsDir: join(profile, 'models'),
      launchProfiles: [{
        id: 'x', name: 'X', command: 'python', args: [], port: 1, requires: [join(profile, 'missing.exe')],
      }],
    })
    assert.ok(ctx.routes.has('/local-voice/voices/upload'))
    assert.ok(ctx.routes.has('/local-voice/voices/delete'))
    assert.ok(ctx.routes.has('/local-voice/voices/preview'))
    assert.ok(ctx.routes.has('/local-voice/engine/fetch'))

    const wav = makeWav([5, 6])
    const uploaded = await callRoute(ctx.routes, '/local-voice/voices/upload', 'POST', {
      name: 'me', dataBase64: wav.toString('base64'), transcript: '你好',
    })
    assert.equal(uploaded.status, 200)
    assert.deepEqual(uploaded.data.voices, [{ name: 'me', transcript: '你好' }])
    assert.equal(typeof uploaded.data.engine.runtime, 'boolean')
    assert.equal(uploaded.data.engine.model, false)
    assert.equal(uploaded.data.engine.download.status, 'idle')

    const notWav = await callRoute(ctx.routes, '/local-voice/voices/upload', 'POST', {
      name: 'x', dataBase64: Buffer.from('not a wav file').toString('base64'),
    })
    assert.equal(notWav.status, 400)

    const missing = await callRoute(ctx.routes, '/local-voice/service/start', 'POST', { id: 'x' })
    assert.equal(missing.status, 412, 'launch must fail early when a required file is missing')

    const deleted = await callRoute(ctx.routes, '/local-voice/voices/delete', 'POST', { name: 'me' })
    assert.deepEqual(deleted.data.voices, [])
    for (const fn of ctx.effects) fn()
  } finally {
    if (previous === undefined) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    rmSync(profile, { recursive: true, force: true })
  }
})

async function startFakeTts() {
  const http = await import('node:http')
  const stats = { requests: 0 }
  const server = http.createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true, engine: 'fake', voices: ['v1'] }))
      return
    }
    if (req.url === '/tts' && req.method === 'POST') {
      stats.requests += 1
      req.resume()
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'audio/wav' })
        res.end(makeWav(new Array(2400).fill(0))) // 0.1 s at 24 kHz
      })
      return
    }
    res.writeHead(404).end()
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { port: server.address().port, stats, close: () => server.close() }
}

const LONG_TEXT = '第一句比较长，需要按字数切分，不能超出模型限制。第二句也一样，请自动分段处理。第三句收尾，不要拖太长。第四句继续补充一点内容，确保总长度超过八十个字符。第五句再补充一些用于验证切段的文字，保证能 split 成多段而不是只出一段。'

test('readFullText synthesizes ahead of playback and merges ready chunks', async () => {
  const tts = await startFakeTts()
  try {
    const config = normalizeConfig({ readerProtocol: 'local', readerPort: tts.port, maxChunkChars: 40 })
    const expected = splitOpening(splitForTts(LONG_TEXT, 40)).length
    assert.ok(expected >= 3)
    const played = []
    const result = await readFullText({
      text: LONG_TEXT,
      config,
      controller: new PlaybackController(),
      log: { warn() {} },
      play: async (file) => {
        played.push(wavSeconds(readFileSync(file)))
        await new Promise((resolve) => setTimeout(resolve, 40))
      },
    })
    assert.equal(result.ok, true)
    assert.equal(result.chunks, expected)
    assert.equal(tts.stats.requests, expected)
    assert.ok(played.length < expected, `ready chunks should be merged (${played.length} plays for ${expected} chunks)`)
    assert.ok(Math.abs(played.reduce((sum, seconds) => sum + seconds, 0) - expected * 0.1) < 1e-6)
  } finally {
    tts.close()
  }
})

test('readFullText stops promptly when playback is cancelled', async () => {
  const tts = await startFakeTts()
  try {
    const config = normalizeConfig({ readerProtocol: 'local', readerPort: tts.port, maxChunkChars: 40 })
    const controller = new PlaybackController()
    await assert.rejects(
      readFullText({
        text: LONG_TEXT,
        config,
        controller,
        log: { warn() {} },
        play: async (_file, { signal }) => {
          controller.stop()
          await new Promise((resolve, reject) => {
            const aborted = () => reject(Object.assign(new Error('stopped'), { name: 'AbortError' }))
            if (signal.aborted) aborted()
            else signal.addEventListener('abort', aborted, { once: true })
          })
        },
      }),
      (error) => error.name === 'AbortError',
    )
  } finally {
    tts.close()
  }
})

test('selectReplyText reads the exact clicked message and never crosses conversations', () => {
  const replies = new Map([
    ['msg-a1', { text: 'A 的第一条回复。', sessionId: 'session-a' }],
    ['msg-a2', { text: 'A 的最后一条回复。', sessionId: 'session-a' }],
    ['msg-b1', { text: 'B 的回复。', sessionId: 'session-b' }],
  ])
  const lastReply = new Map([
    ['session-a', 'A 的最后一条回复。'],
    ['session-b', 'B 的回复。'],
  ])
  const base = { replies, lastReply, pinnedSessionId: 'session-b' }

  assert.equal(selectReplyText({ ...base, messageId: 'msg-a1', sessionId: 'session-a' }).text, 'A 的第一条回复。')
  assert.equal(selectReplyText({ ...base, messageId: 'msg-a2', sessionId: 'session-a' }).text, 'A 的最后一条回复。')
  assert.equal(selectReplyText({ ...base, messageId: 'msg-b1', sessionId: 'session-b' }).text, 'B 的回复。')
  assert.equal(selectReplyText({ ...base, sessionId: 'session-a' }).text, 'A 的最后一条回复。')
  assert.equal(selectReplyText({ ...base, messageId: 'msg-a1', sessionId: 'session-b' }).status, 404, 'a message from another session must not play')
  assert.equal(selectReplyText({ ...base, messageId: 'missing' }).status, 404, 'unknown message must not fall back to the pinned session')
  assert.equal(selectReplyText({ ...base, sessionId: 'missing-session' }).status, 404, 'unknown session must not fall back to the pinned session')
  assert.equal(selectReplyText(base).text, 'B 的回复。', 'only a bare request uses the pinned session')
  assert.equal(selectReplyText({ replies, lastReply }).text, 'B 的回复。', 'bare request without pin uses the latest reply')
  assert.equal(selectReplyText({ ...base, text: '直接指定的文本' }).text, '直接指定的文本')
})

test('assistant message text is cached per message id, survives a reload, and rejects unknown ids', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'dsh-lv-msg-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = profile
  try {
    const ctx = fakeCtx()
    apply(ctx, { hintsDir: join(profile, 'hints'), voicesDir: join(profile, 'voices'), modelsDir: join(profile, 'models') })
    const onSessionEvent = ctx.listeners.get('session/event')[0]
    const session = { id: 'session-a', header: { cwd: 'C:/tmp/proj' } }
    onSessionEvent(session, {
      type: 'assistant/message',
      data: { message: { id: 'msg-1', role: 'assistant', content: [{ type: 'text', text: '第一条消息。' }] } },
    })
    onSessionEvent(session, {
      type: 'assistant/message',
      data: { message: { id: 'msg-2', role: 'assistant', content: [{ type: 'text', text: '第二条消息。' }] } },
    })
    onSessionEvent({ id: 'session-b', header: { cwd: 'C:/tmp/other' } }, {
      type: 'assistant/message',
      data: { message: { id: 'msg-b', role: 'assistant', content: [{ type: 'text', text: '别的会话。' }] } },
    })

    const first = await callRoute(ctx.routes, '/local-voice/last?messageId=msg-1')
    assert.equal(first.data.text, '第一条消息。')
    const second = await callRoute(ctx.routes, '/local-voice/last?messageId=msg-2')
    assert.equal(second.data.text, '第二条消息。')
    const bySession = await callRoute(ctx.routes, '/local-voice/last?sessionId=session-a')
    assert.equal(bySession.data.text, '第二条消息。')
    const otherSession = await callRoute(ctx.routes, '/local-voice/last?sessionId=session-b')
    assert.equal(otherSession.data.text, '别的会话。')

    const unknown = await callRoute(ctx.routes, '/local-voice/read', 'POST', { messageId: 'nope', sessionId: 'session-a' })
    assert.equal(unknown.status, 404)
    const unknownSession = await callRoute(ctx.routes, '/local-voice/read', 'POST', { sessionId: 'missing-session' })
    assert.equal(unknownSession.status, 404)

    for (const fn of ctx.effects) fn()
    const ctx2 = fakeCtx()
    apply(ctx2, { hintsDir: join(profile, 'hints'), voicesDir: join(profile, 'voices'), modelsDir: join(profile, 'models') })
    const restored = await callRoute(ctx2.routes, '/local-voice/last?messageId=msg-1')
    assert.equal(restored.data.text, '第一条消息。', 'message cache should survive a hot reload / restart')
    for (const fn of ctx2.effects) fn()
  } finally {
    if (previous === undefined) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    rmSync(profile, { recursive: true, force: true })
  }
})
