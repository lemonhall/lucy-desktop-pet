# Lucy Desktop Pet

Windows 11 独立 3D 桌宠。主角使用现成的 VRoid VRM 模型 **「Lucy [VRoid] [CyberPunk]」by Kaoz**（BOOTH 免费发布），在透明置顶窗口里通过 **Three.js + @pixiv/three-vrm** 实时渲染，带常开语音、长期记忆和真实桌面工具。早期原创的程序化 3D 模型仍保留，只作为没有 VRM 文件时的备用外观。

> 非官方同人/个人项目。VRM 作者 Kaoz，来源 [BOOTH item 4718874](https://booth.pm/ja/items/4718874)（页内 0 日元）。VRM 自带元数据：作者 Kaoz，标题 `Lucy [VRoid] [CyberPunk]`，`allowedUserName: Everyone`，`commercialUssageName: Disallow`，`violentUssageName: Disallow`，`sexualUssageName: Disallow`，`licenseName: Other`。**仅限本地个人非商业用途，不要再分发模型文件**；作者与 CDPR / 动画的原始权利归各自所有。仅在 Windows 11 上开发与验证。

### VRM 模型文件

- 本机文件：`resources/models/lucy.vrm`（17,334,296 bytes）。此文件已在 `.gitignore`，**不在公开仓库里**；GitHub 上克隆的代码没有它，会自动退回旧的程序化模型。要得到同样外观，从上面的 BOOTH 页面免费下载，保存为 `resources/models/lucy.vrm`。
- 加载链路：主进程 `ipcMain.handle('model:get-vrm')` 读文件 → preload `window.lucy.getVrmData()` → `src/renderer/vrmLucy.ts` 用 `GLTFLoader + VRMLoaderPlugin` 解析。贴图嵌在 VRM 内，所以 CSP 的 `connect-src` 要多给一个 `blob:`。
- 适配：VRM 0.0 朝向翻到相机方向并缩放到约 2.28 高；T-pose 的左右上臂放下成自然站姿；`blink` 表达式眨眼，`aa` 等元音表达式做说话口型；标准 humanoid 的 head/spine/hips 骨骼做跟随视线、呼吸和轻微摇摆；`vrm.update(dt)` 更新头发等 SpringBone。
- 为了不过曝，`pet.ts` 的灯光已按 MToon 材质调低（半球 0.36、主光 0.58、补光 0.12、曝光 0.95）；聊天窗与旧模型不受影响。

### 待机动作 VRMA

- 本机文件：`resources/animations/natural-idle.vrma`（5,630,824 bytes）。**gitignored，不在公开仓库里**。来源 [BOOTH「【無料】AIチャット、VTuber用『自然な立ち待機モーション』VRMA」](https://booth.pm/ja/items/8815790)，作者 手久野 愛，0 日元。作者条款：个人/商用基本都可自由使用；禁止转卖这个动作文件本身、禁止伪称自己制作；动作文件不随仓库分发。
- 加载链路：`ipcMain.handle('model:get-animation')` → preload `getAnimationData()` → `GLTFLoader + VRMAnimationLoaderPlugin`（`@pixiv/three-vrm-animation 3.6.1`）→ `gltf.userData.vrmAnimations[0]` → `createVRMAnimationClip(vrmAnim, vrm)` → `THREE.AnimationMixer(vrm.scene)`，`LoopRepeat`。
- 这条动画 **170.03 秒 / 53 条轨道**，驱动全身 humanoid 骨骼（无需再手拧手臂/手指）；文件本身不含表情轨道。我们的 `blink` 眨眼和 `aa` 说话口型仍由 expressionManager 叠加。每帧 `mixer.update(dt)` → `vrm.update(dt)`（SpringBone、表情、lookAt）。
- 动画加载成功时跳过旧的静态垂臂姿态与手动头部/脊柱摆动；如果 git clone 没有 VRM/VRMA，或者 VRMA 解析/绑定失败，则回退到旧的简化程序化模型或静态垂臂姿态。`LUCY_SMOKE_DELAY` 是仅测试用的烟雾截图延迟（默认 3800ms）。

![Lucy 桌宠](docs/preview/lucy-pet.png)

![聊天窗口](docs/preview/lucy-chat.png)

## 现在就能用

**本机请双击项目根目录的 `start-lucy.cmd` 启动**（推荐）。它会给 exe 传 `--no-sandbox`（本机 Windows 会话里 Chromium sandbox 会在创建窗口前静默崩溃），并把数据目录设为 `E:\development\lucy-desktop-pet\data`。`release\win-unpacked\Lucy Desktop Pet.exe` 未签名，第一次可能还会弹 SmartScreen，点“更多信息 → 仍要运行”。

也可以手动在当前终端执行：

```powershell
& 'E:\development\lucy-desktop-pet\release\win-unpacked\Lucy Desktop Pet.exe' --no-sandbox
```

直接双击 exe 在本机会因为上面的 sandbox 问题没有反应，请用 `start-lucy.cmd`。整个 `release\win-unpacked\` 文件夹要保持完整，可以整体拷到别处。

数据目录的选择：`LUCY_DATA_DIR` 环境变量 →（打包版）`%APPDATA%\lucy-desktop-pet` → 便携 exe 旁的 `data`。启动时会自动创建；早先 `%APPDATA%\lucy-desktop-pet` 不存在导致 `app.setPath('userData')` 抛错的问题已修复，并且任一目录不可写时会自动换下一个。

首次使用在聊天窗右上角 ⚙ 设置里填 **DeepSeek API Key**（保存后由 Electron `safeStorage` 加密；默认 `deepseek-chat` / `https://api.deepseek.com`）。也可以用环境变量 `DEEPSEEK_API_KEY` 提供 key。

- 点击桌宠本体或它头上的气泡，打开聊天窗。
- 拖动桌宠可移动位置（位置保存到配置里）。
- 托盘图标：显示/隐藏聊天、静音、设置、打开数据文件夹、退出。
- 全局快捷键：`Ctrl+Shift+L` 开/关聊天窗，`Ctrl+Shift+M` 开/关麦克风。
- 聊天窗里 Enter 发送、Shift+Enter 换行；右上角 ⟲ 清空对话，⚙ 设置里也有「退出 Lucy」。

### 从源码开发

```powershell
cd E:\development\lucy-desktop-pet
pnpm install
pnpm start                 # 普通终端：build 后启动 Electron
# 或者在 DSH / VS Code 内置终端里：
powershell -File tools\start-dev.ps1            # 清理 ELECTRON_RUN_AS_NODE 后启动
powershell -File tools\start-dev.ps1 -NoSandbox # DSH 的作业对象里 Electron sandbox 会崩（仅测试用）
```

本机在 DSH 嵌入式终端里的注意点：环境可能带 `ELECTRON_RUN_AS_NODE=1` 和受限 Job Object；此时直接跑 `electron .` 会用 Node 模式启动或崩溃。`tools\start-dev.ps1` 已处理，必要时加 `-NoSandbox`。本机启动打包版同样需要 `--no-sandbox`，所以有 `start-lucy.cmd`。

重新打包：`pnpm run pack` → `release\win-unpacked\`。`pnpm typecheck` 做 TypeScript 检查。

## 语音：常开监听，不按 V

默认开启（设置里可以关）：

1. 桌宠渲染进程用 `getUserMedia` 持续采集麦克风，`src/renderer/voice.ts` 做本地 VAD：自适应底噪、预录 6 帧、静音 8 帧收尾、最长 18 秒，16k 单声道 PCM WAV。
2. 语音交给主进程 STT：
   - **首选本地 SenseVoice**（`electron/sensevoice.ts`，sherpa-onnx）——本机复用 DSH 已安装的模型/运行时：
     `~/.dsh/speech-to-text/sensevoice/models/sensevoice-onnx/model.int8.onnx` 与 `tokens.txt`；
     addon 在 `~/.dsh/profiles/desktop/.../sherpa-onnx.node` 或 `E:\development\ura-asr\...`。
     可用 `LUCY_STT_MODEL_ROOT`、`LUCY_SHERPA_ADDON` 覆盖。
   - 其次回退 Windows 中文桌面听写（SAPI）。
   - 设置里的「自建 STT URL」可接 OpenAI 兼容 `/audio/transcriptions`（multipart 上传 wav）。
3. ASR 出文字后才进 Agent（DeepSeek Chat Completions + 工具循环）；回复先显示气泡/聊天，再 TTS：
   - **默认 Edge 神经网络语音**（`node-edge-tts`，默认 `zh-CN-XiaoyiNeural`，无需 key），更自然；
   - Edge 失败时回退 Windows `System.Speech` SAPI（默认 `Microsoft Huihui Desktop`，需要 Windows PowerShell 5.1/离线语音）；
   - 设置里「自建 TTS URL」可接 OpenAI 兼容 `/audio/speech`；
   - `ttsVoice` 填 `Neural` 语音名用 Edge；填 `Microsoft ... Desktop` 用 SAPI。
4. 播放语音时渲染进程暂停 VAD（`sound` 不再被自己的回声触发），语音结束或失败会自动恢复；回复的合成/播放失败只影响声音，不影响文字。
5. 麦克风隐私：本地 VAD + SenseVoice 都在本机；`原始音频不上传`，只有转录后的文字发给 LLM（Edge TTS 会把要朗读的回复文字发给微软语音服务）。`Ctrl+Shift+M` 随时静音；聊天窗底部显示麦克风状态。

默认是 **免唤醒** 的「自然模式」：任何清晰的短句都会被当作对 Lucy 说的。如果不想应答电视/旁人，设置里勾选「只响应叫露西/Lucy 的句子」并在「唤醒词」填 `lucy`/`露西`。当前脚本不做声纹识别，这是后续可以加的功能。

## 工具与权限

Agent 工具定义在 `electron/tools.ts`。`observe`/`action` 类自动执行并记 `audit.log`；`confirm` 类默认每次弹原生确认框，拒绝就停手不重试（设置里可关闭「每次确认」；不建议）。

| 工具 | 风险 | 说明 |
|---|---|---|
| `get_time` | observe | 当前本地时间/星期/时区 |
| `get_active_window`、`list_windows` | observe | 前台窗口 / 可见窗口列表（Win32 EnumWindows + GetWindowText） |
| `take_screenshot` | observe | 主屏截图存本地 PNG |
| `clipboard_read`、`clipboard_write` | observe / action | 读写系统剪贴板 |
| `open_url`、`open_app` | action | 默认浏览器开 http(s) URL；打开已知别名（notepad/calc/explorer/paint/terminal/code/cmd/…）或已存在绝对路径 |
| `media_control`、`volume_control` | action | 播放暂停/上一首/下一首/停止；音量加减/静音（Win32 媒体键） |
| `create_reminder`、`list_reminders`、`cancel_reminder` | action/observe | 定时提醒，到点发 Windows 通知、聊天+桌宠气泡并（若开语音）语音提醒 |
| `remember`、`recall_memory`、`forget_memory` | action/observe | 长期记忆（`memory.json`，最多 120 条，重要度 1–5） |
| `type_text` | **confirm** | 把文本通过剪贴板粘贴到当前窗口，之后恢复原剪贴板 |
| `press_hotkey` | **confirm** | 向当前窗口发送组合键（ctrl+s、alt+tab 等） |
| `run_shell` | **confirm** | 用 PowerShell 执行命令，30 秒超时，stdout/stderr 返回 Agent |

权限/密钥注意：`apiKey`、可选 `sttApiKey/ttsApiKey` 保存在主进程；发给渲染层的 `publicSettings()` 永远把后两者置空，`apiKey` 从不下发。敏感凭据不写进聊天记忆（system prompt 明确要求）。`audit.log` 只记工具名/风险/是否成功/简短摘要。

## 架构

```
electron/main.ts       Electron 主进程：窗口/托盘/热键/IPC/调度/TTS 播放派发
electron/preload.ts    contextBridge 暴露 window.lucy
electron/config.ts     settings.json + safeStorage 加密的 secret.json
electron/memory.ts     长期记忆与提醒 JSON 存储
electron/tools.ts      桌面工具 + 确认 + 审计日志 + 提醒调度
electron/agent.ts      DeepSeek Chat Completions 工具循环 + 人设 system prompt
electron/voice.ts      STT/TTS 入口（SenseVoice / HTTP / SAPI；Edge TTS / HTTP / SAPI）
electron/sensevoice.ts 本地 sherpa-onnx SenseVoice 识别
electron/ps.ts         超时安全的 pwsh/powershell 子进程与路径解析
src/renderer/pet.ts    透明桌宠窗口：Three.js 场景、拖拽/点击穿透、悬浮气泡、VAD、语音播放
src/renderer/lucyModel.ts  原创程序化 3D Lucy（约 250 个几何体；头发/眼睛/嘴/外套/紧身衣/靴子/赛博线）
src/renderer/vrmLucy.ts    加载 Kaoz VRM + VRMA 待机动作：@pixiv/three-vrm(-animation)、表情、SpringBone
src/renderer/voice.ts  渐变式能量 VAD + 16k WAV 编码
src/renderer/chat.ts   / chat.css：玻璃霓虹聊天窗 + 设置弹窗
resources/*.ps1        Windows SAPI/媒体键/窗口枚举辅助
resources/models/lucy.vrm  第三方 VRM 模型（gitignored，不上传）
resources/animations/natural-idle.vrma  第三方 VRMA 待机动作（gitignored，不上传）
tools/start-dev.ps1   开发启动器（清 ELECTRON_RUN_AS_NODE，可选 -NoSandbox）
```

窗口与输入：桌宠窗口 `380×640`、`transparent`、`frame:false`、`alwaysOnTop`（`screen-saver` 层）、`skipTaskbar`、`focusable:false`。窗口默认 `setIgnoreMouseEvents(true)` 点击穿透；主进程每 33ms 用 `screen.getCursorScreenPoint()` 轮询光标，把窗口内坐标发给渲染进程，渲染进程用 `Raycaster` 对当前 VRM 网格做命中测试（气泡也参与），只有命中模型/气泡才关闭 `ignoreMouseEvents`，透明区域仍穿透到桌面。**不再依赖 Electron `forward:true` 的 mousemove 转发**——在无边框透明非焦点窗口上它不稳定，之前所以点击/拖拽没反应。点击=开聊天；按住拖动=移动并保存位置；鼠标离开后自动恢复穿透。聊天窗在桌宠左侧打开，自定义标题栏可拖。

数据目录：开发时是仓库内 `data/`（已 gitignore）；打包版按 `LUCY_DATA_DIR` → `%APPDATA%\lucy-desktop-pet` → exe 旁 `data/` 的优先级选第一个可写的。`start-lucy.cmd` 明确用仓库的 `data/`。里面有 `settings.json`、`secret.json`、`memory.json`、`audit.log`、`screenshots/`、`logs/`、`tmp/`。`--debug-main` 才写 `logs/main-debug.log`。

自动保存/单实例：场景模式（`--smoke`）不写自动保存；本应用不读写任何暗黑存档。MVP 没有做跨进程单实例锁（Electron 的 `requestSingleInstanceLock` 在本机受限会话里崩溃过），请用托盘/设置里的「退出 Lucy」退出，不要重复启动。

## 验证记录

- `pnpm typecheck` 通过；`pnpm build` 通过；`electron-builder --win dir` 生成可运行的 `release/win-unpacked/Lucy Desktop Pet.exe`。
- 开发版 `--smoke` 自动截图：`docs/preview/lucy-pet.png`、`lucy-chat.png`、`lucy-settings.png`（smoke 下语音暂时关闭，所以设置页复选框是未勾选状态；真实默认是开启）。
- 工具自测：`get_time`、`get_active_window`、`list_windows`（16 个窗口）、`take_screenshot`、剪贴板读取、提醒创建/列出/取消、`remember/recall/forget`、拒绝 `type_text` 且未发送按键、用户同意后 `run_shell` 返回 `lucy-selftest-ok`，审计/确认路径均走通。
- 真实 DeepSeek 调用：对「用很短的口气介绍一下你自己，再顺手查一下现在本地几点。」模型自动调用 `get_time`（工具循环 1 次）并回复本地时间；未出现暗黑相关人设。
- 语音：Edge TTS（`audio/mpeg` 20592 bytes）和本地 SenseVoice（识别回 `你好，我是露西。打开记事本。`）均通过 Electron 主进程模块自测。Windows SAPI 的 TTS/STT 脚本在独立 PowerShell 下通过，但在本机 DSH 受限会话里从 Electron 子进程调用不稳定，所以代码里做了 Edge TTS → SAPI、SenseVoice → SAPI 的回退；正常桌面启动时 SAPI 应该可用。真实麦克风采集/回声消除只能在桌面交互时听感验证；本会话没有自动验证真人说话。
- VRM 截图验证：模型、32 张贴图、眨眼正常；`docs/preview/lucy-pet.png` 是 VRMA 待机动画运行后的画面。Kaoz 这份 VRM 只包含模型、humanoid 骨骼、标准表情与 SpringBone，本身没有动画；待机动作来自另一份免费 VRMA。
- VRMA 验证：启动日志 `[vrm] idle VRMA loaded; duration=170.03s tracks=53`；3.8 秒与 12 秒两次 smoke 截图姿势明显不同（自然垂手 → 略微歪头/手放身前），证明 AnimationMixer 在推进；没有报错。`VRMLookAtQuaternionProxy` 会自动创建（three-vrm 的提示，不是错误）。
- 换上动画后重新用真实 Windows 光标/鼠标输入脚本（`shots/ui_drag_test.ps1`，不进仓库）测了交互：悬停躯干后 `ignoreMouseEvents` 切成 false；拖动使窗口从 `(1299,252)` 移到 `(1448,332)`（dx=149, dy=80）；松手后单击模型出现第二个窗口（聊天窗）。拖拽/点击在动画版本仍正常。
- Electron `33.4.11`（本机这个 Windows 会话的 sandbox 限制下启动必须带 `--no-sandbox`，用项目根目录 `start-lucy.cmd`）、Three.js `0.187`、`@pixiv/three-vrm 3.6.1`、`@pixiv/three-vrm-animation 3.6.1`、Vite 8、TypeScript 5.9、node-edge-tts。`pnpm-lock.yaml` 已锁定。可回滚点：`v0.3.3`（`581374b`，无 VRMA 的静态姿态版本）和 `v0.4.0`（首个 VRMA 待机版本）。

---

> **License notice (2026-12-20):** this repository is licensed under the **MIT + NO CLAUDE License (MITNC-1.0)** — see [LICENSE](LICENSE). It supersedes earlier license statements in this README. Third-party components keep their original licenses. Upstream license: https://github.com/the-shop/mitnc
