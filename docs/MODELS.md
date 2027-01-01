# 开源组件与本地模型

本插件只用开源模型与工具；以下每一项都在本机实测过。仓库**不包含模型权重和任何游戏语音素材**。

## 运行时使用

| 组件 | 地址 | 许可 | 用途 |
| --- | --- | --- | --- |
| audio.cpp v0.9.9 | https://github.com/0xShug0/audio.cpp | Apache-2.0 | 用 GGUF 权重在本机运行 TTS，提供 OpenAI 兼容接口；Windows 适用 `…-windows-x64-vulkan-portable.zip`（含 CPU + Vulkan 后端） |
| CosyVoice3 Q8 | https://github.com/FunAudioLLM/CosyVoice | Apache-2.0 | 零样本克隆模型 Fun-CosyVoice3-0.5B-2512；权重 https://huggingface.co/audio-cpp/audio.cpp-gguf （镜像：https://hf-mirror.com/audio-cpp/audio.cpp-gguf、https://modelscope.cn/models/HereIsMark/audio.cpp-gguf），Q8 约 2.3 GB |
| IndexTTS 2.5 | https://github.com/index-tts/index-tts | 见仓库内 LICENSE | 可选：批量预合成自己的短提示音（`scripts/synth_hints.py`） |

实测（i5-13490F + RX 7900 GRE，Vulkan）：CosyVoice3 10 步流匹配约 0.18 倍实时，纯中文/数字/多音字字错误率 0%，中英混排约 6.5%；CPU 后端约 1.5–2 倍实时（慢）。底噪方面，AMD 显卡上 audio.cpp 开 Vulkan 异步执行有持续嘶声（−29 dB），关闭异步（`GGML_VK_DISABLE_ASYNC=1`，预设已默认带上）后降到 −89 dB；CPU 后端约 −101 dB。

## 默认素材由它生成

| 组件 | 地址 | 许可 | 说明 |
| --- | --- | --- | --- |
| Kokoro-82M v1.1-zh（kokoro-onnx） | https://github.com/thewh1teagle/kokoro-onnx | MIT（模型 Apache-2.0） | 仓库自带的 10 条默认提示音与默认参考音色 `voices/default.wav` 由 Kokoro 合成，不含任何游戏内容；不随插件运行，只用于生成素材 |

## 开发评测用过、未随插件发布

| 组件 | 地址 | 结果 |
| --- | --- | --- |
| M5-TTS | https://github.com/ASLP-lab/M5-TTS | 中文准确，但中英混排里英文词读错比例高（约 34%），未采用 |
| Piper | https://github.com/rhasspy/piper | 2023 版可执行文件在本机崩溃，未采用 |
| sherpa-onnx + SenseVoice | https://github.com/k2-fsa/sherpa-onnx ／ https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17 | 仅用其语音识别做回读校核，不随插件发布 |

## 体积与硬件

| 项目 | 大小 |
| --- | --- |
| audio.cpp 运行时（Windows 便携版） | 约 57 MB |
| CosyVoice3 Q8 模型 | 约 2.3 GB |
| 插件自身（含默认提示音与参考音色） | 约 1.4 MB |

下载入口：设置页「模型服务 → 下载引擎与模型」，或 `scripts/fetch-engine.ps1`（运行时从 GitHub 下载并自动使用系统代理，可用 `DSH_LOCAL_VOICE_PROXY` 指定；模型走 hf-mirror / ModelScope）。显卡可走 Vulkan（NVIDIA / AMD 均可）；没有显卡时可用 CPU 预设。
