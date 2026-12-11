# Third-party notices

Lumi ships these components. Their full license texts are inside the app, next to each package
(`Contents/Resources/app.asar` and `app.asar.unpacked`, under `node_modules/`).

- **LiveKit Agents** (`@livekit/agents` and its plugins, `@livekit/rtc-node`): Apache License 2.0.
- **LiveKit models** (`@livekit/local-inference`, the voice activity detection Lumi uses to hear
  when you start and stop talking): LiveKit Model License Agreement, `MODEL_LICENSE` in that
  package. The models are used only with the LiveKit Agents framework, as that license requires.
- **FFmpeg** (`@livekit/av-darwin-arm64`, built by LiveKit without GPL or non-free components):
  LGPL 2.1 or later, see `NOTICE` in that package.
- **Electron**: MIT License.
- **Built-in character artwork** (**Lumi** in `assets/characters/lumi/` and **Yukino** in `assets/characters/yukino/`): © Narya.ai Inc. All rights reserved; not licensed
  for use outside this app.
