import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const clientSource = fs.readFileSync(path.join(root, 'client.js'), 'utf8')

const sampleState = {
  ok: true,
  settings: {
    enabled: true,
    sessionScope: 'all',
    pinnedSessionId: '',
    minDurationMs: 0,
    debounceMs: 800,
    cooldownMs: 0,
    maxPerMinute: 0,
    subagents: false,
    hintsDir: '',
    randomHint: true,
    volume: 0.85,
    delayMs: 600,
    interruptReadOnHint: true,
    eventMap: { approval: 'approval', question: 'question', completed: 'done' },
    readerEnabled: true,
    readerHost: '127.0.0.1',
    readerPort: 18125,
    readerHealthPath: '/health',
    readerTtsPath: '/tts',
    readerModel: '',
    readerVoice: 'zh_CN-huayan-medium',
    readerSpeed: 1,
    readerTimeoutMs: 45000,
    readerParams: {},
    readTrigger: 'manual',
    maxChunkChars: 120,
    readMaxChars: 20000,
  },
  defaults: {},
  eventKeys: ['approval', 'question', 'completed'],
  hintsDir: '',
  pools: { done: ['test-01.wav'] },
  sessions: [{ id: 'sess-1234567890', label: '主会话', subagent: false }],
  reader: { ok: true, engine: 'piper', voices: ['zh_CN-huayan-medium'] },
  busy: false,
  lastTextChars: 0,
  recent: [],
}

function h(type, props, ...children) {
  return { type, props: props || {}, children: children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false) }
}

function createHarness(fetchImpl) {
  const hooks = []
  let hookIndex = 0
  let effects = []
  let currentTree = null
  let rendering = false
  let rerenderQueued = false

  function useState(initial) {
    const index = hookIndex++
    if (!(index in hooks)) hooks[index] = typeof initial === 'function' ? initial() : initial
    const setState = (next) => {
      const value = typeof next === 'function' ? next(hooks[index]) : next
      if (Object.is(value, hooks[index])) return
      hooks[index] = value
      if (rendering) {
        rerenderQueued = true
      } else {
        render()
      }
    }
    return [hooks[index], setState]
  }

  function useEffect(callback) {
    const index = hookIndex++
    if (hooks[index] === undefined) {
      hooks[index] = { initialized: true }
      effects.push(callback)
    }
  }

  function useRef(initial) {
    const index = hookIndex++
    if (!(index in hooks)) hooks[index] = { current: initial }
    return hooks[index]
  }

  let currentProps = {}
  function render() {
    rendering = true
    rerenderQueued = false
    hookIndex = 0
    effects = []
    currentTree = component(currentProps)
    rendering = false
    const pending = effects.slice()
    effects = []
    for (const fn of pending) fn()
    if (rerenderQueued) render()
    return currentTree
  }

  let component = () => h('div')
  const React = { createElement: h, useState, useEffect, useRef }
  const requireStub = (name) => {
    if (name === 'react') return React
    throw new Error('unexpected require: ' + name)
  }
  let loadedDefinition = null
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(definition) {
          if (definition.id !== 'dsh-local-voice') throw new Error('unexpected module id')
          loadedDefinition = definition
          definition.factory(requireStub)
        },
      },
      confirm: () => true,
    },
    document: { createElement: () => ({ click() {} }) },
    URL: { createObjectURL: () => 'blob:test', revokeObjectURL() {} },
    Blob: class {},
    FileReader: class {},
    fetch: fetchImpl,
    JSON,
    Object,
    Array,
    String,
    Number,
    Math,
    Error,
    setTimeout,
    clearTimeout,
    isFinite,
    Promise,
    console,
  }
  vm.runInNewContext(clientSource, sandbox, { filename: 'client.js' })

  const registered = {}
  const ctx = {
    slots: {
      inject: (slot, fn) => {
        registered[slot] = fn(ctx)
      },
      register: (_target, Comp) => Comp,
    },
  }
  loadedDefinition.factory(requireStub).apply(ctx)
  component = registered['plugins.bundle.config']
  function renderWith(Comp, props) {
    component = Comp
    currentProps = props || {}
    return render()
  }
  return { render, renderWith, tree: () => currentTree, registrations: registered }
}

function walk(node, visitor) {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visitor)
    return
  }
  visitor(node)
  for (const child of node.children || []) walk(child, visitor)
}

function findAll(tree, predicate) {
  const found = []
  walk(tree, (node) => { if (predicate(node)) found.push(node) })
  return found
}

function textOf(node) {
  if (node === null || node === undefined || node === false) return ''
  if (typeof node !== 'object') return String(node)
  return (node.children || []).map(textOf).join('')
}

test('settings panel renders editable pinned session id and gives button feedback', async () => {
  const calls = []
  const stateResponse = (payload) => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify(payload),
  })
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, options })
    if (url === '/local-voice/state') return stateResponse(sampleState)
    if (url === '/local-voice/settings') {
      const patch = JSON.parse(options.body)
      return stateResponse({
        ...sampleState,
        settings: { ...sampleState.settings, ...patch },
      })
    }
    return stateResponse({ ok: true })
  }

  const harness = createHarness(fetchImpl)
  harness.render()
  await new Promise(resolve => setImmediate(resolve))

  let tree = harness.tree()
  const sessionTab = findAll(tree, n => n.type === 'button' && n.props.role === 'tab' && /会话与频率/.test(String(n.children.join(''))))[0]
  assert.ok(sessionTab, 'session tab should be rendered')
  sessionTab.props.onClick()

  tree = harness.tree()
  const pinnedInput = findAll(tree, n => n.type === 'input' && /粘贴 DSH 会话 ID/.test(n.props.placeholder || ''))[0]
  assert.ok(pinnedInput, 'pinned session id input should be rendered')
  assert.equal(pinnedInput.props.value, '')

  const statusBar = findAll(tree, n => n.props && n.props['aria-live'] === 'polite')[0]
  assert.ok(statusBar, 'status toast should be rendered')

  // User types a session ID and blurs the input
  pinnedInput.props.onChange({ target: { value: 'sess-abc-999' } })
  tree = harness.tree()
  const updatedInput = findAll(tree, n => n.type === 'input' && /粘贴 DSH 会话 ID/.test(n.props.placeholder || ''))[0]
  assert.equal(updatedInput.props.value, 'sess-abc-999')
  updatedInput.props.onBlur()
  await new Promise(resolve => setImmediate(resolve))

  const settingsCall = calls.find(c => c.url === '/local-voice/settings')
  assert.ok(settingsCall, 'blur should persist settings')
  assert.deepEqual(JSON.parse(settingsCall.options.body), {
    pinnedSessionId: 'sess-abc-999',
    sessionScope: 'pinned',
  })

  // Switch back to overview and click an action button: busy state + spinner + toast
  const overviewTab = findAll(harness.tree(), n => n.type === 'button' && n.props.role === 'tab' && /总览/.test(String(n.children.join(''))))[0]
  overviewTab.props.onClick()
  const stopBtn = findAll(harness.tree(), n => n.type === 'button' && /停止播放/.test(n.children.join('')))[0]
  assert.ok(stopBtn, 'action button should be rendered')

  stopBtn.props.onClick()
  const busyTree = harness.tree()
  const busyStatus = findAll(busyTree, n => n.props && n.props['aria-live'] === 'polite')[0]
  assert.equal(busyStatus.props.className, 'lv-status lv-busy')
  assert.ok(busyStatus.children.join('').includes('正在停止'), 'toast should show busy feedback')
  const busyButton = findAll(busyTree, n => n.type === 'button' && /处理中/.test(n.children.join('')))[0]
  assert.ok(busyButton, 'clicked button should show spinner and busy label')
  assert.equal(busyButton.props['aria-busy'], 'true')
  assert.equal(busyButton.props.disabled, true)
  await new Promise(resolve => setImmediate(resolve))

  const styleNode = findAll(harness.tree(), n => n.type === 'style')[0]
  assert.ok(styleNode && String(styleNode.children[0]).includes('.lv-spinner'), 'panel styles and spinner should be embedded')
  assert.ok(styleNode.children[0].includes('.lv-btn:active:not(:disabled)'), 'button press feedback should be styled')
})

test('changing reader port auto-refreshes health and voice list', async () => {
  const ok = (payload) => ({ ok: true, status: 200, text: async () => JSON.stringify(payload) })
  const current = { ...sampleState, settings: { ...sampleState.settings, readerPort: 18125 } }
  const fetchImpl = async (url, options = {}) => {
    if (url === '/local-voice/state') return ok({ ...current, settings: { ...current.settings } })
    if (url === '/local-voice/settings') {
      const patch = JSON.parse(options.body)
      current.settings = { ...current.settings, ...patch }
      return ok({ ...current, settings: { ...current.settings } })
    }
    if (url === '/local-voice/health') {
      return ok({ ok: true, reader: current.settings.readerPort === 18126
        ? { ok: true, engine: 'kokoro-onnx', voices: ['zf_001', 'zf_002'] }
        : { ok: true, engine: 'piper', voices: ['zh_CN-huayan-medium'] } })
    }
    return ok({ ok: true })
  }
  const harness = createHarness(fetchImpl)
  harness.render()
  await new Promise(resolve => setImmediate(resolve))

  const readerTab = findAll(harness.tree(), n => n.type === 'button' && n.props.role === 'tab' && /本地模型与全文/.test(String(n.children.join(''))))[0]
  readerTab.props.onClick()
  const portInput = findAll(harness.tree(), n => n.type === 'input' && n.props.type === 'number' && n.props.min === 1)[0]
  assert.ok(portInput, 'reader port field should exist')
  portInput.props.onChange({ target: { value: '18126' } })
  findAll(harness.tree(), n => n.type === 'input' && n.props.type === 'number' && n.props.min === 1)[0].props.onBlur()
  await new Promise(resolve => setTimeout(resolve, 20))

  const options = findAll(harness.tree(), n => n.type === 'option').map(n => n.props.value)
  assert.ok(options.includes('zf_001'), 'voice dropdown should auto-refresh to Kokoro voices')
  assert.ok(!options.includes('zh_CN-huayan-medium'), 'old Piper voice should be gone')
})

test('overview auto-read switch and chat full-text button registration', async () => {
  const ok = (payload) => ({ ok: true, status: 200, text: async () => JSON.stringify(payload) })
  const current = { ...sampleState, settings: { ...sampleState.settings }, services: [
    { id: 'kokoro', name: 'Kokoro', port: 18126, voice: 'zf_079', running: false, healthy: false, active: false },
  ] }
  const calls = []
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, options })
    if (url === '/local-voice/state') return ok({ ...current, settings: { ...current.settings } })
    if (url === '/local-voice/settings') {
      const patch = JSON.parse(options.body)
      current.settings = { ...current.settings, ...patch }
      return ok({ ...current, settings: { ...current.settings } })
    }
    return ok({ ok: true })
  }
  const harness = createHarness(fetchImpl)
  harness.render()
  await new Promise(resolve => setImmediate(resolve))

  const labels = findAll(harness.tree(), n => n.type === 'label' && /任务完成后自动朗读全文/.test(textOf(n)))
  assert.ok(labels.length > 0, 'auto-read switch label should render')
  const switchInput = findAll(labels[0], n => n.type === 'input' && n.props.type === 'checkbox')[0]
  assert.equal(switchInput.props.checked, false, 'auto-read must be off by default')
  switchInput.props.onChange({ target: { checked: true } })
  await new Promise(resolve => setImmediate(resolve))
  const patch = calls.filter(c => c.url === '/local-voice/settings').map(c => JSON.parse(c.options.body))
  assert.ok(patch.some(p => p.readTrigger === 'completed'), 'switch should enable automatic reading')

  assert.ok(harness.registrations['conversation.chat.assistant-actions'], 'assistant action slot should be registered')
  const ChatButton = harness.registrations['conversation.chat.assistant-actions']
  assert.equal(typeof ChatButton, 'function')

  // The button lives in the assistant action bar (after copy, before usage)
  const chatTree = ChatButton.length === 0 ? null : null
  assert.equal(harness.registrations['conversation.chat.turnTail'], undefined, 'turnTail registration should be removed')
})

test('service tab lists launch profiles with start / stop / switch actions', async () => {
  const ok = (payload) => ({ ok: true, status: 200, text: async () => JSON.stringify(payload) })
  const state = {
    ...sampleState,
    services: [{ id: 'kokoro', name: 'Kokoro 中文', port: 18126, voice: 'zf_079', running: false, healthy: true, active: true }],
  }
  const fetchImpl = async (url) => url === '/local-voice/state' ? ok(state) : ok({ ok: true })
  const harness = createHarness(fetchImpl)
  harness.render()
  await new Promise(resolve => setImmediate(resolve))

  const svcTab = findAll(harness.tree(), n => n.type === 'button' && n.props.role === 'tab' && /模型服务/.test(String(n.children.join(''))))[0]
  assert.ok(svcTab)
  svcTab.props.onClick()
  const tree = harness.tree()
  const buttons = findAll(tree, n => n.type === 'button')
  const startBtn = buttons.find(n => /已在线/.test(String(n.children.join(''))))
  assert.ok(startBtn, 'already-online profile should show 已在线')
  assert.equal(startBtn.props.disabled, true)
  const stopBtn = buttons.find(n => /停止服务/.test(String(n.children.join(''))))
  assert.ok(stopBtn, 'stop button should render')
  assert.notEqual(stopBtn.props.disabled, true, 'healthy but untracked service must still be stoppable')
  assert.ok(buttons.find(n => /仅切换配置/.test(String(n.children.join('')))))
  assert.ok(findAll(tree, n => n.type === 'textarea').length > 0, 'launch script JSON editor should render')
})

test('service tab shows engine download progress and the reference voice library', async () => {
  const ok = (payload) => ({ ok: true, status: 200, text: async () => JSON.stringify(payload) })
  const calls = []
  let stateCalls = 0
  const state = {
    ...sampleState,
    engine: {
      runtime: false,
      model: false,
      download: {
        status: 'running',
        received: 1073741824,
        total: 2257658336,
        message: '正在下载 CosyVoice3 Q8 模型（约 2.3 GB）',
      },
    },
    modelsDir: 'D:/plug/models',
    voices: [{ name: 'me', transcript: '今天天气很好' }, { name: 'broken', transcript: '' }],
    services: [{
      id: 'cosyvoice3-gpu', name: 'CosyVoice3', port: 18130, model: 'cosyvoice3', voice: 'me',
      protocol: 'openai', running: false, healthy: false, active: false,
      patch: { readerProtocol: 'openai', readerPort: 18130, readerModel: 'cosyvoice3', readerVoice: 'me' },
    }],
  }
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, options })
    if (url === '/local-voice/settings') return ok({ ...state, settings: { ...state.settings } })
    if (url !== '/local-voice/state') return ok({ ok: true, state })
    // Report the download as finished after the first poll so polling stops.
    stateCalls += 1
    const engine = stateCalls === 1
      ? state.engine
      : { runtime: true, model: true, download: { status: 'done', message: '引擎与模型已就绪' } }
    return ok({ ...state, engine })
  }
  const harness = createHarness(fetchImpl)
  harness.render()
  await new Promise(resolve => setImmediate(resolve))

  const svcTab = findAll(harness.tree(), n => n.type === 'button' && n.props.role === 'tab' && /模型服务/.test(String(n.children.join(''))))[0]
  svcTab.props.onClick()
  const tree = harness.tree()
  const text = textOf(tree)
  assert.ok(/1\.00 GB \/ 2\.10 GB（48%）/.test(text), 'download progress should render: ' + text.slice(0, 400))
  assert.ok(/缺录音文本/.test(text), 'voices without a transcript should be flagged')
  assert.ok(/cosyvoice3 · me/.test(text), 'service row should show model and voice')

  const fetchBtn = findAll(tree, n => n.type === 'button' && /下载引擎与模型/.test(String(n.children.join(''))))[0]
  assert.ok(fetchBtn, 'engine download button should render')
  assert.equal(fetchBtn.props.disabled, true, 'download button is disabled while downloading')

  const useBtn = findAll(tree, n => n.type === 'button' && /设为当前/.test(String(n.children.join(''))))[0]
  assert.ok(useBtn, 'voice library should offer 设为当前')
  useBtn.props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  const patch = calls.find(c => c.url === '/local-voice/settings')
  assert.deepEqual(JSON.parse(patch.options.body), { readerVoice: 'me' })

  const switchBtn = findAll(harness.tree(), n => n.type === 'button' && /仅切换配置/.test(String(n.children.join(''))))[0]
  switchBtn.props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  const patches = calls.filter(c => c.url === '/local-voice/settings').map(c => JSON.parse(c.options.body))
  assert.ok(patches.some(p => p.readerProtocol === 'openai' && p.readerPort === 18130), 'switching config should apply the profile patch')
})

test('assistant action button is an icon button in the copy/usage bar that reads and stops', async () => {
  const calls = []
  const ok = (payload) => ({ ok: true, status: 200, text: async () => JSON.stringify(payload) })
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, options })
    if (url === '/local-voice/read') return ok({ ok: true, chunks: 3, chars: 120 })
    return ok({ ok: true })
  }
  const harness = createHarness(fetchImpl)
  const Button = harness.registrations['conversation.chat.assistant-actions']
  assert.equal(typeof Button, 'function')

  let tree = harness.renderWith(Button, { sessionId: 'sess-1', messageId: 'm-1' })
  const button = findAll(tree, n => n.type === 'button')[0]
  assert.ok(button, 'icon button should render')
  assert.equal(button.props['aria-label'], '朗读全文')
  assert.ok(findAll(tree, n => n.type === 'svg').length > 0, 'speaker icon should render')

  button.props.onClick()
  assert.equal(findAll(harness.tree(), n => n.type === 'button')[0].props['aria-label'], '停止朗读')
  await new Promise(resolve => setImmediate(resolve))
  const readCall = calls.find(c => c.url === '/local-voice/read')
  assert.ok(readCall, 'click should call /local-voice/read')
  assert.deepEqual(JSON.parse(readCall.options.body), { messageId: 'm-1', sessionId: 'sess-1' })
  assert.equal(findAll(harness.tree(), n => n.type === 'button')[0].props['aria-label'], '朗读全文')
})

test('overview volume slider commits readerVolume independently from hint volume', async () => {
  const ok = (payload) => ({ ok: true, status: 200, text: async () => JSON.stringify(payload) })
  const state = { ...sampleState, settings: { ...sampleState.settings, readerVolume: 0.9, volume: 0.5 } }
  const calls = []
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, options })
    if (url === '/local-voice/state') return ok(state)
    if (url === '/local-voice/settings') {
      const patch = JSON.parse(options.body)
      Object.assign(state.settings, patch)
      return ok({ ...state, settings: { ...state.settings } })
    }
    return ok({ ok: true })
  }
  const harness = createHarness(fetchImpl)
  harness.render()
  await new Promise(resolve => setImmediate(resolve))

  const slider = findAll(harness.tree(), n => n.type === 'input' && n.props.type === 'range')[0]
  assert.ok(slider, 'reader volume slider should render in overview')
  assert.equal(slider.props.value, '90')
  slider.props.onChange({ target: { value: '40' } })
  findAll(harness.tree(), n => n.type === 'input' && n.props.type === 'range')[0].props.onMouseUp()
  await new Promise(resolve => setImmediate(resolve))
  const patch = calls.filter(c => c.url === '/local-voice/settings').map(c => JSON.parse(c.options.body))
  assert.ok(patch.some(p => p.readerVolume === 0.4), 'slider should persist readerVolume')
  assert.ok(!patch.some(p => 'volume' in p), 'hint volume must stay untouched')
})

test('the read button reports interrupted and failed reads instead of undefined', async () => {
  const ok = (payload) => ({ ok: true, status: 200, text: async () => JSON.stringify(payload) })
  const fail = (payload) => ({ ok: false, status: 503, text: async () => JSON.stringify(payload) })
  let mode = 'done'
  const fetchImpl = async (url) => {
    if (url === '/local-voice/read') {
      if (mode === 'done') return ok({ ok: true, chunks: 3, chars: 120 })
      if (mode === 'stopped') return ok({ ok: true, stopped: true })
      return fail({ ok: false, error: 'reader unavailable' })
    }
    if (url === '/local-voice/state') return ok(sampleState)
    return ok({ ok: true })
  }
  const harness = createHarness(fetchImpl)
  harness.render()
  await new Promise(resolve => setImmediate(resolve))

  const readerTab = findAll(harness.tree(), n => n.type === 'button' && n.props.role === 'tab' && /本地模型与全文/.test(String(n.children.join(''))))[0]
  assert.ok(readerTab, 'reader tab should render')
  readerTab.props.onClick()

  const readBtn = findAll(harness.tree(), n => n.type === 'button' && /朗读本轮全文/.test(String(n.children.join(''))))[0]
  assert.ok(readBtn, 'read button should render')

  readBtn.props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  let status = findAll(harness.tree(), n => n.props && n.props['aria-live'] === 'polite')[0]
  assert.ok(/3 段 \/ 120 字/.test(textOf(status)), 'finished read should report segments and characters: ' + textOf(status))

  mode = 'stopped'
  readBtn.props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  status = findAll(harness.tree(), n => n.props && n.props['aria-live'] === 'polite')[0]
  assert.ok(/朗读已停止/.test(textOf(status)), 'interrupted read should say so: ' + textOf(status))

  mode = 'failed'
  readBtn.props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  status = findAll(harness.tree(), n => n.props && n.props['aria-live'] === 'polite')[0]
  assert.ok(/reader unavailable/.test(textOf(status)), 'failed read should report the reason: ' + textOf(status))
})
