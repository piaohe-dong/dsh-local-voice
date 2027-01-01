# 本地语音播报（dsh-local-voice）

DeepSeek Harness（DSH）的本地语音插件：任务开始、结束、需要授权/确认、出错时播放短提示音；需要时把整条回复用本地模型朗读出来。全程离线，不改系统音量，不写会话记录。

- **短提示**：按「事件 → 语音池」映射随机播放；内置 10 条由开源模型合成的默认提示音，开箱即用。
- **全文朗读**：内置 **CosyVoice3 零样本克隆**预设（经 audio.cpp 在本机 Vulkan 显卡上运行）；仓库自带一段默认参考音色，也可以上传自己的 3–10 秒录音克隆音色。
- **频率治理**：固定会话、去抖、全局冷却、每分钟上限、忽略过短回合、审批延迟触发。

> **素材声明**：仓库**不包含任何游戏原生的语音或文本素材**，也不提供相关下载地址。内置提示音与默认参考音色由开源模型 Kokoro（Apache-2.0）合成，可自由替换；你自己放入的角色音色/提示音频请自行确认授权。

用到的开源组件、官方地址与实测数据见 [docs/MODELS.md](docs/MODELS.md)。

![events](docs/images/event-map.svg)

## 安装

### 从 GitHub 直接安装（推荐）

```sh
dsh plugin --profile desktop add github:piaohe-dong/dsh-local-voice
```

也可以使用完整仓库地址：

```sh
dsh plugin --profile desktop add https://github.com/piaohe-dong/dsh-local-voice.git
```

安装在配置目录的 `node_modules` 中，之后照常打开 DSH 的「设置 → 插件 → 本地语音播报」即可。首次安装或改动 `cordis.patch.yml` / `package.json` 的 `dsh` 声明后需要重启 DSH。

### 本地目录安装（开发 / 离线）

```sh
git clone https://github.com/piaohe-dong/dsh-local-voice.git
dsh plugin --profile desktop add <本插件目录的绝对路径>
```

或在 DSH「设置 → 插件 → 添加插件」中填入目录绝对路径。之后更新 `index.js`、`lib/*`、`client.js` 可在设置页「高级 → 热重载插件代码」生效。

## 快速开始

1. **下载引擎与模型**：设置 → 插件 → 本地语音播报 →「模型服务 → 下载引擎与模型」（约 60 MB 运行时 + 2.3 GB 模型，支持断点续传，已带国内镜像回退）。也可运行 `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\fetch-engine.ps1`。
2. **按需换音色**：「参考音色」已内置 `default`。想换成自己的声音，填写名称、录音里逐字对应的话，再上传一段 3–10 秒的 16-bit WAV 即可（不需要训练）。
3. **启动并切换**：在「本地模型服务」里点 `CosyVoice3 零样本克隆（显卡 Vulkan，推荐）` 的「启动并切换」。之后点「朗读本轮全文」或回复下方的喇叭按钮即可朗读；短提示音默认已经可用。

要求：Windows 10/11（依赖 `curl.exe`、`tar.exe`）；显卡走 Vulkan（NVIDIA / AMD 均可），无显卡可用 CPU 预设（较慢）。只有自己合成提示音时才需要 Python 与 IndexTTS 2.5。

## 配置面板

设置 → 插件 → 本地语音播报：

| 分区 | 内容 |
| --- | --- |
| 总览 | 开关、会话范围、服务状态、自动朗读全文开关（默认关）、朗读/停止/检测、最近日志 |
| 会话与频率 | 固定会话、子代理、最短回合、去抖、全局冷却、每分钟上限、审批等待时间 |
| 事件与语音池 | 提示音版本切换、根目录、随机/顺序、音量、每个事件对应的池与试听、上传/删除音频 |
| 本地模型与全文 | 协议（OpenAI 兼容 / 本地 `/tts`）、端口与路径、模型、音色、语速、超时、分段字数、全文上限、额外参数、触发方式 |
| 模型服务 | 引擎与模型下载（带进度）、参考音色库（上传/试听/删除/设为当前）、启动预设与启动/停止/切换 |
| 高级 | 导出 / 导入配置、恢复默认、热重载、最近日志 |

## 事件 → 语音池

| DSH 事件 | 默认语音池 |
| --- | --- |
| `turn/start` | `start` |
| `approval/request` | `approval`（超过 `delayMs` 才响） |
| `user-questions/request` | `question`（超过 `delayMs` 才响） |
| `turn/end` completed | `done` |
| `turn/end` aborted / interrupted | `interrupted` |
| `turn/end` error / blocked / max-tokens | `error` |
| `turn/end` forked | 不播报 |

在面板「事件与语音池」里可以把任意事件设为不播报或指向别的池。

## 提示音

默认目录 `sounds/hints/`，每个子目录是一个语音池（`start/`、`done/`、`approval/`、`question/`、`error/`、`interrupted/` 等），支持 `.wav .mp3 .ogg .m4a .flac`。同池多条随机播放，不连续重复；空池静默跳过。

- **默认素材**：`sounds/hints/` 里的 10 条中文短提示由 Kokoro 合成（`start/done/approval/question/error` 各 2 条），不含任何游戏内容，开箱可用。
- **换一套提示音**：`sounds/` 下每个以 `hints` 开头的目录是一套（目录内 `label.txt` 第一行是显示名），面板里可一键切换；也可把自己的 `hints-xxx/` 放在那里。
- **自己合成**：`scripts/synth_hints.py` 用 IndexTTS 2.5 按同一参考音色批量生成，内置一套默认文案，也支持 `--phrases-file custom.json`（每个场景可写纯数组或 `{"lines": [...], "emo": [8 维向量]}`）。常用参数：`--no-cuda-kernel --temperature 0.4 --top-p 0.5 --top-k 8`。文件名只允许字母、数字、下划线、中文、点和连字符。

## 全文朗读

插件只连本机 HTTP 服务，支持两种协议：

| 协议 | 合成接口 | 请求体 |
| --- | --- | --- |
| `openai`（默认） | `POST /v1/audio/speech` | `{ input, model, voice, speed, ...extra }` |
| `local` | `POST /tts` | `{ text, model, voice, speed, ...extra }` |

默认使用 CosyVoice3（audio.cpp）：
- 预设：`cosyvoice3-gpu`（Vulkan，端口 18130，推荐）、`cosyvoice3-cpu`（端口 18131，兜底）。
- 默认参考音色：`voices/default.wav` + `voices/prompt_text`（文本「今天天气很好，我们慢慢走吧，不着急。」），由 Kokoro 合成。
- 添加音色：把自己的 `<名称>.wav` 放进 `voices/`，并在 `voices/prompt_text` 追加一行 `<名称>|<录音逐字文本>`；或在面板直接上传。
- 朗读管线：清理 Markdown → 规整标识符（`dsh-local-voice` 拆词、`npm` 逐字母拼读）→ 切段 → 短开头先出声 → 合成领先播放并合并连续段 → 随时可停止。

## 常用接口与命令行

仅本机回环可访问：

- `GET  /local-voice/state`、`POST /local-voice/settings`、`POST /local-voice/reset`
- `POST /local-voice/read` `{ text?, messageId?, sessionId? }`（对话内按钮带 `messageId` 精确朗读该条消息；`sessionId` 只读该会话最后一条，不会回退到其它会话；都不带时读固定会话或最新回复）、`POST /local-voice/stop`、`GET /local-voice/last`（支持 `?messageId=` / `?sessionId=`）
- `POST /local-voice/preview` `{ pool, fileName? }`、`POST /local-voice/hints/upload|delete`
- `POST /local-voice/voices/upload|delete|preview`
- `POST /local-voice/service/start|stop` `{ id }`、`POST /local-voice/health`
- `POST /local-voice/engine/fetch`、`POST /local-voice/reload`、`GET /local-voice/version`

命令行（`node scripts/read-last.mjs`）：

```sh
node scripts/read-last.mjs                       # 朗读本轮全文
node scripts/read-last.mjs --stop                # 停止
node scripts/read-last.mjs --preview done        # 试听提示音
node scripts/read-last.mjs --fetch-engine        # 下载引擎与模型
node scripts/read-last.mjs --start cosyvoice3-gpu
node scripts/read-last.mjs --stop-service cosyvoice3-gpu
node scripts/read-last.mjs --use cosyvoice3-gpu  # 只切换配置
node scripts/read-last.mjs --voice default       # 换音色
node scripts/read-last.mjs --reload              # 热重载插件代码
```

配置保存在 `<profileDir>/local-voice.json`；模型下载到 `models/`，运行时解压到 `tools/audio-cpp/`。

## 已知限制

- 只在 Windows 上测试（宿主端播放使用 `System.Media.SoundPlayer`）。
- 软件音量调节作用于 PCM 16-bit WAV；其他格式需要系统有 ffmpeg 才能转 WAV。
- 零样本克隆依赖参考录音质量：太短、有底噪或文本与实际不一致都会变差。
- Vulkan 预设已关闭异步执行（`GGML_VK_DISABLE_ASYNC=1`）以消除 AMD 显卡上的底噪；如自行修改预设请保留该环境变量。
- 本地模型服务离线时全文朗读返回 503 并记日志，短提示音不受影响。

## 自检

```sh
npm test
```

## 许可

代码 MIT。开源组件与模型许可见 [docs/MODELS.md](docs/MODELS.md)。
