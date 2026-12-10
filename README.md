# Lumi 桌面角色

Aniwaffle 的看板娘 Lumi 住在桌面右下角，可以打字或说话和她聊天。她的声音用 Aniwaffle（Waffle TTS），LLM 和语音识别由用户自己选、自己填 key。整个 app 跑在用户电脑上，只连 Aniwaffle 和用户填了 key 的服务。

<img src="docs/lumi-speaking.png" width="240" alt="Lumi 在桌面上说话，上方是字幕"> <img src="docs/settings.png" width="320" alt="设置页">

## 运行

```bash
npm install
npm start
```

第一次打开会提示还差什么，点「Open Settings」填：

- **声音 · Aniwaffle**：API key（在 aniwaffle.com/app/keys 创建）、服务器、声音、模型。
- **大脑 · LLM**：OpenAI、Anthropic、Gemini、xAI、OpenRouter、Groq、DeepSeek、本机 Ollama，或任何 OpenAI 兼容接口。
- **耳朵 · 语音识别**：Soniox（实时）、OpenAI、Groq，或不用语音只打字。
- **人设**：默认是说日语的 Lumi；设定本身用英文写，方便调。不管人设怎么写，后面都会接上 Waffle 标签的用法和「哪些标签在画面上有动作」（`src/main/agent.js` 的 `ACTING_RULES`），让她多用这些标签。

key 存在本机 App 数据目录的 `settings.json` 里（只有当前用户能读），不用系统钥匙串，所以不会弹钥匙串授权框；界面上只显示「Saved」。

界面语言：设置页右上角 EN | 日本語 切换，马上生效（Lumi 的输入栏和菜单栏菜单一起换），存在同一个 `settings.json` 里；第一次按 Mac 的首选语言（日语 → 日本語，其他 → EN）。文字都在 `src/shared/i18n.js`，两种语言的 key 必须一一对应（`test/i18n.test.js` 会查）。这只是界面语言；Lumi 说什么语言由人设决定。

用法：

- 鼠标移到 Lumi 身上会出现输入栏；点她一下也能直接打字。拖动她可以换位置，透明的地方点得穿。
- 输入框是空的时候按住空格说话，松开发送（框里有字时空格就是打空格；没有麦克风按钮）。在别的 App 里按 ⌥⇧空格（Option+Shift+空格）开始说，再按一下发送（Electron 的全局快捷键只知道按下、不知道松开；60 秒没再按会自动发送）。
  用 OpenAI、Groq 或自定义服务时，按住期间的声音（16 kHz）在松开时一次性送去识别，识别出的字像打字一样显示在「You:」后面，再交给她回复（LiveKit 的手动轮次会丢掉松开之后才到的识别结果，而这些服务要听到停顿才出字，所以不能走 LiveKit 的那条路）；按下时先连上识别服务，Groq 松开后约 0.9 秒出字。Soniox 是边说边出字，仍走 LiveKit。
- 电话按钮是通话模式：免提，她说话时你开口就能打断她。用 Soniox 时，要听出你说了字才算打断，咳嗽、键盘声、她自己从音箱传回来的声音都不会打断她；Soniox（`stt-rt-v6`）还会边播边收到她正在说的话，用来把她的回声和你的声音分开。OpenAI、Groq 和自定义服务要等你说完才出字，所以还是有声音就打断，开外放时建议戴耳机。
- 菜单栏图标（圆形的 Lumi 头像）的菜单只有三项：隐藏 / 显示 Lumi、设置、退出。通话从她输入栏上的电话按钮开始。

开发时可以不进设置页，用环境变量：

```bash
ANIWAFFLE_API_KEY=… ANIWAFFLE_URL=https://dev.aniwaffle.com \
DESKTOP_CHARACTER_LLM_PROVIDER=openai DESKTOP_CHARACTER_LLM_API_KEY=… npm start
```

## 结构

- `src/main/agent.js`：语音对话。用 LiveKit Agents JS 的 `AgentSession`，直接跑在 Electron 主进程里，不连任何 LiveKit 服务器。麦克风和播放通过 IPC 接到窗口；打断、轮次、VAD 都由框架处理。被打断时，只把她实际念到的部分记进对话历史，下一次请求 LLM 能看到。
- `src/main/waffle-tts.js`：Aniwaffle 的流式 TTS 插件（`/v1/tts/stream`），按句子 flush，会预先连好下一条 WebSocket。
- `src/shared/beats.js`：按 Waffle 的语速估算她念到了哪里（假名 1 拍、汉字 2 拍，约每秒 5.5 拍）。字幕按这个速度出字，打断时按这个位置截断；表情也按这个位置看她正说到哪个 Waffle 标签。
- `src/renderer/character.*`：角色窗口。透明、置顶、点得穿；嘴型按音量在闭、半开、大开之间切换，会眨眼。她说到回复里的 Waffle 标签时会换表情、做小动作，嘴照常跟着声音：
  - `<surprised>`：睁大眼，往后一缩；同时在 `<shouting>` 里：眼睛变成白色圆眼（搞笑式吓一跳）。
  - `[gasping]`：白色圆眼，往后一缩（0.7 秒）。
  - `[laughing]`：用力眯眼笑、脸红，弹两下（0.9 秒）。
  - `<happy>`：弹一下；这句以「！」结尾时眼睛变成星星。
  - `<embarrassed>`：眯眼笑，身体歪一点。
  - `<whispering>`：往前凑一点；`<shouting>`：身体放大一点。
  - 其他标签（难过、生气、害怕、叹气、哭等）现在只靠声音演：Larissa 的素材库里没有这些表情的图。
  - 被打断、暂停或说完时马上回到平常的脸；系统开了「减少动态效果」时不做小动作。

  她边说边做 Larissa 的 11 个动作（`src/shared/gestures.js` 按她正在说的那句挑，一个接一个，每个都从站姿开始、回到站姿）：
  - 打招呼的句子（やっほー、こんにちは、hi 等）挥手，告别的句子（またね、バイバイ、bye 等）大幅挥手。挥手要对上那句话，所以前一个动作最多拖到那句开始后 1 秒；放不下就先站着。
  - `[gasping]`，或 `<surprised>` 和 `<shouting>` 同在一句：一惊、白色圆眼半秒，再拢耳朵听；`<surprised>`：眨眼、侧头拢耳朵；问句：大幅歪头凑近，问完闭眼笑；说到「わたし / 我 / I」：手放胸口；`<happy>` 或感叹句：握拳。
  - 其他句子轮流用点头、竖食指、「还有一件事」、比划长短，同一个动作不连着做。
  - 动作里她的嘴照常跟着声音动，惊讶、闭眼笑这些标签的眼睛也照样出：窗口每一帧按片段里脸的位置（`clips.json`）把嘴和眼睛贴上去。下一个动作先在另一个播放器里准备好再切过去，中间不会闪回立绘。

  她不说话时：你开口说话时拢耳朵听或凑近点头（8 秒内不重复），通话接通时挥手，挂断时大幅挥手告别。系统开了「减少动态效果」时不播动作片段。
- `src/renderer/settings.*`：设置页。没有系统标题栏，页面自己画一条 52 px 的（能拖动窗口，macOS 的红绿灯在它左边）。

界面文字全是英文。

## 测试

```bash
ANIWAFFLE_API_KEY=… ANIWAFFLE_URL=https://dev.aniwaffle.com npm test
```

用真的 Waffle（dev key）和本机模拟的 LLM、语音识别（包括一个假的 Soniox），测打字回复、打字打断、按住说话、通话时插话打断，以及通话时没有字的声音（她的回声）不会打断她。没有 key 时只跑不联网的部分。

## Lumi 的图

来源是 Larissa 在 animated-waffle 的分支 `larissa/aniwaffle-lumi-update-1209`，目录 `docs/lumi-update/`（Git LFS），素材都收在 `docs/lumi-update/library/`。

`assets/lumi/` 是从 `library/expressions/` 的 970×1280 表情图生成的：底图用 `neutral`，嘴用 `mouth-open`（半开）和 `smile-open`（大开）。其他表情只取眼睛、眉毛和脸红，嘴一直跟着声音：眨眼和害羞用 `proud` 的闭眼，惊讶用 `surprised`，还有三张夸张的 `laugh`、`sparkle`、`startled`。要重新生成，把这些图放到 `assets/lumi-source/larissa-lumi-update-1209/expr/`（不进仓库），然后：

```bash
python3 scripts/build-lumi.py
```

同时会生成菜单栏图标（圆形）、设置页顶上的头像 `assets/lumi/avatar.png` 和 `build/icon.png`（App 图标）。

`assets/lumi/clips/` 是她的动作片段，从 `docs/lumi-update/pipeline/clips/` 的 P01–P10 和 Y01 生成（每个对应哪个动作见 `scripts/build-clips.py` 开头；P05 用她 12-09 晚上重做的版本）。Y04（星星眼、竖手指）没用：她嘴张得太大，抹掉后留下一片发白的牙。做法：照 Larissa 的 `pipeline_d.py` 跟踪脸、抹掉片段里原来的嘴、贴上底图闭着的嘴、扣掉绿幕，裁到和立绘同一张画布，按第一帧把颜色对到立绘上（视频模型把她画得暗 7–15%，不校正的话每个动作一开始她就变暗），去掉结尾站着不动的部分，存成带透明的 VP9。`clips.json` 记着每一帧脸在片段里的位置和亮度，窗口靠它把嘴和眼睛贴到动着的脸上。要重新生成，把这几个 mp4 放到 `assets/lumi-source/clips/`（不进仓库，需要 `opencv-python-headless`），然后：

```bash
python3 scripts/build-clips.py
```

## 打包和发版

本机打包（钥匙串里有 Developer ID 证书时会签名）：

```bash
npm run dist:mac -- -c.mac.notarize=false
```

正式版：在 main 上 `npm version patch|minor|major`，再 `git push --follow-tags`。tag `vX.Y.Z` 等于 `package.json` 的版本号、并且在 main 上时，`.github/workflows/release.yml` 会签名、公证，把这一版放上更新源，再把 DMG 发到 GitHub Releases。`vX.Y.Z-beta.N` 只发 GitHub 预发布，不上更新源。仓库需要和 companion-desk 同名的 Actions secrets：`BUILD_CERTIFICATE_BASE64`、`P12_PASSWORD`、`APPLE_ID`、`APPLE_APP_SPECIFIC_PASSWORD`、`APPLE_TEAM_ID`。

## 自动更新

做法照搬 waffle-vtuber 的 Streamer Assistant（`src/main/updater.cjs` 和 `patches/electron-updater+6.8.9.patch`，经 companion-desk 移植，三边保持一致）：

- 只有安装版会更新：启动 10 秒后检查一次，之后每 6 小时一次，发现新版就在后台下载。
- 下好后退出 Lumi 时自动装上，下次打开就是新版；这时菜单栏图标的提示文字会写「is ready: it installs when Lumi quits」。菜单里没有更新相关的项。

更新源是公开的 GCS bucket `aniwaffle-desktop-character-releases`（`https://storage.googleapis.com/aniwaffle-desktop-character-releases`，写在 `package.json` 的 `build.publish` 里，打进 app）。只有打 tag 的发版能写：GitHub 用 Workload Identity 登录 Google Cloud（provider `github/aniwaffle-desktop-character`，只认这个仓库的 tag；服务账号 `aniwaffle-desktop-character@brewly-390102` 只能写这个 bucket），用 `.github/scripts/publish-update-feed.mjs` 上传：带版本号的 ZIP、DMG、blockmap 只传一次、从不覆盖，`latest-mac.yml` 最后更新，而且只会往新版本走。不要手动改 bucket。

测试安装版时可以用 `DESKTOP_CHARACTER_UPDATE_FEED_URL` 换成本地的更新源。

第三方许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 之后

- Windows 版。
- 和 [Catchlight](https://github.com/hyperlogue/catchlight) 配合（第二阶段）。
