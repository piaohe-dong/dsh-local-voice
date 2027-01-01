#!/usr/bin/env node
/**
 * 命令行触发本地语音播报，便于绑定 Windows 热键（如 Win+Alt+R 朗读全文）。
 *
 *   node scripts/read-last.mjs                      # 朗读本轮完整回复
 *   node scripts/read-last.mjs --stop               # 停止播放
 *   node scripts/read-last.mjs --preview done       # 随机试听完成提示
 *   node scripts/read-last.mjs --use cosyvoice3-gpu # 切换本地模型（任一启动预设的 id）
 *   node scripts/read-last.mjs --voice sample       # 切换音色（参考音色名或预设音色）
 *   node scripts/read-last.mjs --start cosyvoice3-gpu   # 一键启动本地模型服务并切换配置
 *   node scripts/read-last.mjs --stop-service cosyvoice3-gpu  # 停止已启动的模型服务
 *   node scripts/read-last.mjs --fetch-engine       # 下载 CosyVoice3 引擎与模型
 *   node scripts/read-last.mjs --reload             # 热重载插件代码（不重启 DSH）
 *   node scripts/read-last.mjs --voice zf_079 --text "试听这句话"
 *   node scripts/read-last.mjs --port 12345         # 指定 DSH Web 服务端口
 */
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

function profileDir() {
  return process.env.DSH_PROFILE_DIR
    || join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'profiles', process.env.DSH_PROFILE || 'desktop')
}

function resolvePort(override) {
  if (override) return Number(override)
  try {
    const data = JSON.parse(readFileSync(join(profileDir(), 'local-voice-port.json'), 'utf8'))
    if (Number.isInteger(data.port)) return data.port
  } catch {
    // fall through
  }
  return undefined
}

const argv = process.argv.slice(2)
const flag = (name) => argv.indexOf(name)
const argOf = (name) => (flag(name) >= 0 ? argv[flag(name) + 1] : undefined)
const port = resolvePort(argOf('--port'))
if (!port || !Number.isInteger(port)) {
  console.error('无法确定 DSH Web 服务端口：请先启动 DSH，或使用 --port <端口> 指定。')
  process.exit(1)
}
const base = `http://127.0.0.1:${port}/local-voice`

async function post(endpoint, payload) {
  const response = await fetch(base + endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const data = await response.json()
  if (!response.ok || !data.ok) {
    console.error('调用失败：', data.error || `HTTP ${response.status}`)
    process.exit(1)
  }
  return data
}

async function get(endpoint) {
  const response = await fetch(base + endpoint, { headers: { accept: 'application/json' } })
  const data = await response.json()
  if (!response.ok || !data.ok) {
    console.error('调用失败：', data.error || `HTTP ${response.status}`)
    process.exit(1)
  }
  return data
}

try {
  const requests = []
  if (flag('--reload') >= 0) {
    requests.push(['/reload', {}])
  } else if (flag('--fetch-engine') >= 0) {
    requests.push(['/engine/fetch', {}])
  } else if (flag('--start') >= 0) {
    requests.push(['/service/start', { id: argOf('--start') || 'cosyvoice3-gpu' }])
  } else if (flag('--stop-service') >= 0) {
    requests.push(['/service/stop', { id: argOf('--stop-service') || '' }])
  } else if (flag('--stop') >= 0) {
    requests.push(['/stop', {}])
  } else if (flag('--use') >= 0) {
    const id = String(argOf('--use') || '')
    const state = await get('/state')
    const service = (state.services || []).find((item) => item.id === id)
    if (!service) {
      console.error('未知模型：' + id + '，可选：' + (state.services || []).map((item) => item.id).join(', '))
      process.exit(1)
    }
    requests.push(['/settings', service.patch || { readerEnabled: true, readerPort: service.port, readerVoice: service.voice }])
  } else {
    const voice = argOf('--voice')
    if (voice) requests.push(['/settings', { readerVoice: voice }])
    if (flag('--preview') >= 0) {
      requests.push(['/preview', { pool: argOf('--preview') || 'done' }])
    } else if (flag('--text') >= 0 || voice) {
      requests.push(['/read', { text: argOf('--text') || '' }])
    } else {
      requests.push(['/read', {}])
    }
  }
  for (const [endpoint, payload] of requests) {
    const data = await post(endpoint, payload)
    if (endpoint === '/settings') {
      console.log('已切换：端口', data.settings.readerPort, '模型', data.settings.readerModel || '-', '音色', data.settings.readerVoice || '-')
    } else {
      console.log('OK', JSON.stringify(data).slice(0, 200))
    }
  }
} catch (error) {
  console.error('无法连接 DSH 本地接口：', error.message)
  process.exit(1)
}
