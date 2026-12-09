# Lumi 桌面角色

Aniwaffle 的看板娘 Lumi 住在桌面右下角，可以打字或说话和她聊天。她的声音用 Aniwaffle（Waffle TTS），LLM 和语音识别由用户自己选、自己填 key。整个 app 跑在用户电脑上，只连 Aniwaffle 和用户填了 key 的服务。

<img src="docs/lumi-speaking.png" width="240" alt="Lumi 在桌面上说话，上方是字幕"> <img src="docs/settings.png" width="320" alt="设置页">

## 运行

```bash
npm install
npm start
```

第一次打开会提示还差什么，点「打开设置」填：

- **声音 · Aniwaffle**：API key（在 aniwaffle.com/app/keys 创建）、服务器、声音、模型。
- **大脑 · LLM**：OpenAI、Anthropic、Gemini、xAI、OpenRouter、Groq、DeepSeek、本机 Ollama，或任何 OpenAI 兼容接口。
- **耳朵 · 语音识别**：Soniox（实时）、OpenAI、Groq，或不用语音只打字。
- **人设**：默认是日语的 Lumi。

key 用系统钥匙串加密后存在本机（Electron `safeStorage`），界面上只显示「已保存」。

用法：

- 鼠标移到 Lumi 身上会出现输入栏；点她一下也能直接打字。拖动她可以换位置，透明的地方点得穿。
- 按住麦克风按钮或空格说话，松开发送。
- 电话按钮是通话模式：免提，她说话时你开口就能打断她。
- 菜单栏图标里可以显示或隐藏 Lumi、切换模式、打开设置。

开发时可以不进设置页，用环境变量：

```bash
ANIWAFFLE_API_KEY=… ANIWAFFLE_URL=https://dev.aniwaffle.com \
LUMI_LLM_PROVIDER=openai LUMI_LLM_API_KEY=… npm start
```

## 结构

- `src/main/agent.js`：语音对话。用 LiveKit Agents JS 的 `AgentSession`，直接跑在 Electron 主进程里，不连任何 LiveKit 服务器。麦克风和播放通过 IPC 接到窗口；打断、轮次、VAD 都由框架处理。被打断时，只把她实际念到的部分记进对话历史，下一次请求 LLM 能看到。
- `src/main/waffle-tts.js`：Aniwaffle 的流式 TTS 插件（`/v1/tts/stream`），按句子 flush，会预先连好下一条 WebSocket。
- `src/shared/beats.js`：按 Waffle 的语速估算她念到了哪里（假名 1 拍、汉字 2 拍，约每秒 5.5 拍）。字幕按这个速度出字，打断时按这个位置截断。
- `src/renderer/character.*`：角色窗口。透明、置顶、点得穿；嘴型按音量在闭、半开、大开之间切换，会眨眼。
- `src/renderer/settings.*`：设置页。

## 测试

```bash
ANIWAFFLE_API_KEY=… ANIWAFFLE_URL=https://dev.aniwaffle.com npm test
```

用真的 Waffle（dev key）和本机模拟的 LLM、语音识别，测打字回复、打字打断、按住说话、通话时插话打断。没有 key 时只跑不联网的部分。

## Lumi 的图

来源是 Larissa 在 animated-waffle 的分支 `larissa/aniwaffle-lumi-update-1209`，目录 `docs/lumi-update/`（Git LFS）。规则：**Lumi 只画开心的样子，不加难过、生气、疲惫的表情。**

`assets/lumi/` 是从 `docs/lumi-update/assets/expr/` 的 970×1280 表情图生成的：底图用 `neutral`，嘴用 `mouth-open`（半开）和 `smile-open`（大开），眨眼用 `proud` 的闭眼。要重新生成，把那个目录放到 `assets/lumi-source/larissa-lumi-update-1209/expr/`（不进仓库），然后：

```bash
python3 scripts/build-lumi.py
```

同时会生成菜单栏图标和 `build/icon.png`（App 图标）。

## 打包和发版

本机打包（钥匙串里有 Developer ID 证书时会签名）：

```bash
npm run dist:mac -- -c.mac.notarize=false
```

正式版：把 `package.json` 的版本号改好，打 tag `vX.Y.Z` 推上去，`.github/workflows/release.yml` 会签名、公证，并发到 GitHub Releases。仓库需要和 companion-desk 同名的 Actions secrets：`BUILD_CERTIFICATE_BASE64`、`P12_PASSWORD`、`APPLE_ID`、`APPLE_APP_SPECIFIC_PASSWORD`、`APPLE_TEAM_ID`。

第三方许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 之后

- Windows 版。
- 和 [Catchlight](https://github.com/hyperlogue/catchlight) 配合（第二阶段）。
- 用 Soniox 的 agent 文本输入，进一步减少她听到自己声音的情况。
