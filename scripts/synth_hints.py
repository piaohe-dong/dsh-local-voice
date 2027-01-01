#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""用 IndexTTS 2.5 以同一参考音色批量预合成短提示语音池。

示例：
    python scripts/synth_hints.py --ref-audio voice.wav --checkpoints checkpoints

依赖：index-tts 官方仓库的 `indextts` 包与 IndexTTS-2.5 权重。
生成结果写入 sounds/hints/<场景>/01.wav, 02.wav ...
"""

import argparse
import json
import os
import sys
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

# 同一音色、不同措辞：避免每次听到完全一样的一句话。
DEFAULT_PHRASES = {
    "start": [
        "任务开始了。",
        "新任务来了。",
        "开工了。",
    ],
    "approval": [
        "有个操作需要你授权，请看一下。",
        "这一步需要你点一下确认。",
        "需要你授权才能继续，麻烦看一眼。",
        "有个权限请求在等你处理。",
        "请确认一下这个操作，我才能接着做。",
    ],
    "question": [
        "有个问题需要你选择，请看一下。",
        "需要你拍个板，来选一下吧。",
        "这里有几个选项，等你决定。",
        "我这边需要你回答一下再继续。",
        "有个确认项，麻烦你选一下。",
    ],
    "done": [
        "任务完成了。",
        "搞定了，来看一下结果吧。",
        "这一轮已经跑完了。",
        "做好了，事情办妥了。",
        "全部完成，可以验收了。",
        "已经处理好了，请查收。",
    ],
    "interrupted": [
        "任务中断了。",
        "这轮被取消了，随时叫我继续。",
        "刚做到一半停下来了。",
        "先停在这里，需要的话再来。",
    ],
    "error": [
        "这轮任务出错了，请看一下。",
        "遇到点问题，需要你来处理一下。",
        "执行没成功，我停下来了。",
        "出了个小状况，来看看吧。",
    ],
}


def parse_args():
    here = Path(__file__).resolve().parent.parent
    parser = argparse.ArgumentParser(description="用 IndexTTS 2.5 批量预合成 DSH 短提示语音池")
    parser.add_argument("--ref-audio", required=True, help="参考音色 WAV（同一个文件，保证所有片段音色一致）")
    parser.add_argument("--checkpoints", default=str(here / "checkpoints"), help="IndexTTS-2.5 权重目录")
    parser.add_argument("--cfg-path", default="", help="config.yaml 路径，默认 <checkpoints>/config.yaml")
    parser.add_argument("--out", default=str(here / "sounds" / "hints"), help="输出根目录")
    parser.add_argument("--variants", type=int, default=4, help="每个场景生成几条（默认 4）")
    parser.add_argument("--lang", default="ZH", help="语言标签：ZH / EN / JA / ES / AR")
    parser.add_argument("--duration-factor", type=float, default=1.0, help="语速时长系数 0.5–2.0，数值越大越慢")
    parser.add_argument("--emo-vector", default="", help="8 维情感向量，逗号分隔（可选）")
    parser.add_argument("--phrases-file", default="", help="自定义文案 JSON：{场景: [句子, ...]}")
    parser.add_argument("--skip-existing", action="store_true", help="已存在的文件名跳过")
    parser.add_argument("--use-bf16", action="store_true", help="启用 BF16 推理（需 GPU 支持）")
    parser.add_argument("--no-cuda-kernel", action="store_true", help="不加载 BigVGAN 自定义 CUDA 核（缺少 ninja/编译器时避免报错）")
    parser.add_argument("--temperature", type=float, default=None, help="采样温度，越低越平稳（默认 0.8）")
    parser.add_argument("--top-p", type=float, default=None, help="核采样阈值（默认 0.8）")
    parser.add_argument("--top-k", type=int, default=None, help="Top-K 采样（默认 30）")
    return parser.parse_args()


def load_phrases(path):
    """Return ``{场景: {"lines": [句子, ...], "emo": [8 维向量] | None}}``.

    A scene is either a plain list of sentences or an object with ``lines``
    and an optional ``emo`` vector (高兴, 愤怒, 悲伤, 害怕, 厌恶, 忧郁, 惊讶, 平静).
    """
    if not path:
        data = DEFAULT_PHRASES
    else:
        with open(path, "r", encoding="utf-8") as fh:
            data = json.load(fh)
    if not isinstance(data, dict):
        raise ValueError("phrases-file 必须是 JSON 对象")
    phrases = {}
    for kind, value in data.items():
        if isinstance(value, list) and value:
            phrases[kind] = {"lines": [str(line) for line in value], "emo": None}
        elif isinstance(value, dict) and isinstance(value.get("lines"), list) and value["lines"]:
            emo = value.get("emo")
            if emo is not None:
                if not isinstance(emo, list) or len(emo) != 8:
                    raise ValueError(f"{kind}.emo 需要 8 个数字")
                emo = [float(x) for x in emo]
            phrases[kind] = {"lines": [str(line) for line in value["lines"]], "emo": emo}
    return phrases


def main():
    args = parse_args()
    ref_audio = Path(args.ref_audio).expanduser().resolve()
    if not ref_audio.is_file():
        raise SystemExit(f"找不到参考音色：{ref_audio}")
    checkpoints = Path(args.checkpoints).expanduser().resolve()
    cfg_path = Path(args.cfg_path).expanduser().resolve() if args.cfg_path else checkpoints / "config.yaml"
    if not cfg_path.is_file():
        raise SystemExit(f"找不到配置文件：{cfg_path}")
    out_root = Path(args.out).expanduser().resolve()
    phrases = load_phrases(args.phrases_file)

    emo_vector = None
    if args.emo_vector:
        emo_vector = [float(x) for x in args.emo_vector.split(",")]
        if len(emo_vector) != 8:
            raise SystemExit("--emo-vector 需要 8 个浮点数")

    try:
        from indextts.infer_v2_5 import IndexTTS2
    except Exception as exc:
        raise SystemExit(f"无法导入 indextts.infer_v2_5，请先在 index-tts 官方环境安装依赖：{exc}")

    print(f"加载 IndexTTS 2.5：{checkpoints}", flush=True)
    tts = IndexTTS2(
        cfg_path=str(cfg_path),
        model_dir=str(checkpoints),
        use_bf16=args.use_bf16,
        use_cuda_kernel=False if args.no_cuda_kernel else None,
    )
    generation = {}
    if args.temperature is not None:
        generation["temperature"] = args.temperature
    if args.top_p is not None:
        generation["top_p"] = args.top_p
    if args.top_k is not None:
        generation["top_k"] = args.top_k

    total = 0
    for kind, spec in phrases.items():
        lines = spec["lines"]
        emo = spec.get("emo") or emo_vector
        target_dir = out_root / kind
        target_dir.mkdir(parents=True, exist_ok=True)
        selected = lines[: max(1, args.variants)]
        for index, text in enumerate(selected, start=1):
            output = target_dir / f"{index:02d}.wav"
            if args.skip_existing and output.is_file():
                print(f"[跳过] {kind}/{output.name}", flush=True)
                continue
            print(f"[合成] {kind}/{output.name} ← {text}", flush=True)
            kwargs = dict(
                spk_audio_prompt=str(ref_audio),
                text=text,
                lang=args.lang,
                output_path=str(output),
                duration_factor=args.duration_factor,
            )
            if emo is not None:
                kwargs["emo_vector"] = emo
            kwargs.update(generation)
            tts.infer(**kwargs)
            total += 1
    print(f"完成，共生成 {total} 条语音，输出到 {out_root}", flush=True)


if __name__ == "__main__":
    main()
