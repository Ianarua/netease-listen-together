# NetEase Listen-Together Web 🎵

一个轻量级的**网易云音乐「多人一起听」本地 Web 点歌与电脑同步播放台**。

在电脑浏览器里直接与手机端朋友实时同步听歌、搜歌点歌、顶歌/切歌/删歌、查看完整房间成员。

> [!IMPORTANT]
> **免责声明**：本项目仅供个人学习与本地辅助听歌使用，不提供任何 VIP 破解或无版权音乐下载功能。登录凭证仅保存在本机目录下的 `.cookie.txt`，服务默认仅监听 `127.0.0.1`，请勿将其暴露到公网。

---

## ✨ 核心特性

- **电脑直接同步出声**：内置同步播放器，支持 320kbps 音源播放、音量调节、一键手动对齐进度。
- **云信 WebSocket 实时长连接**：后端直连网易云信聊天室并推送给浏览器，切歌、聊天、点赞、成员变动实时同步。
- **完整多人房间管理**：
  - 支持粘贴手机端分享链接直接加入房间，也支持随时退房；
  - 展示完整在线成员列表；
  - 支持推歌、顶歌、点赞、切歌、删除本人推荐。
- **完整个人曲库与无限滚动**：内置「我喜欢的音乐」「创建歌单」「收藏歌单」与全曲库搜索。
- **零构建 · 开箱即用**：纯 Node.js + 原生 HTML/CSS/JS，无前端打包步骤；Windows 附带一键启动脚本。

---

## 📸 界面预览

![界面预览](docs/preview.png)

---

## 🚀 快速开始

### 🤖 懒人方式：直接交给 AI Agent 帮你安装

如果你正在使用支持终端工具的 AI Agent（如 Antigravity、Claude Code、Cursor、Codex 等），可以直接把下面这段话复制发给它：

```text
请帮我在本地安装并启动 NetEase Listen-Together Web 项目：
仓库地址：https://github.com/Ianarua/netease-listen-together.git

请按以下步骤执行：
1. 检查本机是否已安装 Node.js >= 18（若未安装或版本过低，请先提示我或协助安装）。
2. 将仓库克隆到一个合适的本地目录并进入目录，执行 `npm install` 安装依赖。
3. 保持默认仅监听 `127.0.0.1`（避免暴露本地 Cookie），若 3456 端口被占用则顺延至 3457 等空闲端口。
4. 启动服务（Windows 可直接运行 `launch.ps1` / `启动一起听.bat`，macOS/Linux 运行 `npm start`），并在启动成功后帮我打开浏览器访问对应地址，方便我扫码登录使用。
5. （可选）如果我是 Windows 系统，询问我是否需要在桌面创建一个指向 `启动一起听.bat` 的快捷方式。
```

### 手动安装

#### 环境要求

- [Node.js](https://nodejs.org/) **18.0.0** 及以上版本

### 1. 克隆并安装依赖

```bash
git clone https://github.com/Ianarua/netease-listen-together.git
cd netease-listen-together
npm install
```

### 2. 启动服务

- **Windows 一键启动**：直接双击项目根目录的 `启动一起听.bat`。
- **macOS / Linux / 命令行启动**：
  ```bash
  npm start
  ```
  然后在浏览器打开 `http://127.0.0.1:3456`。

### 3. 扫码登录并使用

1. 使用手机网易云音乐 App 扫码登录（登录态自动保存在本地 `.cookie.txt`）。
2. 在手机端进入任意「多人一起听」房间后点击右上角 **刷新房间**，或直接在右侧粘贴朋友发来的分享链接加入房间。
3. 点击顶部 **「▶ 开启电脑播放」** 即可直接从电脑出声同步听歌。

---

## 📁 目录结构

```text
.
├── server.js                  # Express 服务入口
├── src/
│   ├── services/
│   │   ├── netease.js         # Cookie 管理、网易云 API/EAPI 封装、成员与待播队列拉取
│   │   └── nim.js             # 云信聊天室 WebSocket 长连接与 SSE 推送桥接
│   └── routes/
│       ├── auth.js            # 扫码登录 / 状态 / 退出 (/api/auth/*)
│       ├── music.js           # 搜索 / 歌单 / 音源链接 (/api/search, /api/user/playlists 等)
│       ├── room.js            # 房间状态 / 成员 / 点歌 / 顶赞切删 / 心跳同步 / 进退房 / SSE
│       └── chat.js            # 聊天历史 / 发消息与表情 / 官方表情分组
├── public/
│   ├── index.html             # 页面结构
│   ├── style.css              # 深色主题样式
│   └── app.js                 # 前端交互与播放同步状态机
├── docs/
│   └── preview.png            # 界面预览截图
├── launch.ps1                 # Windows 智能启动脚本（端口探测 / 自动开浏览器 / 一键停服）
├── 启动一起听.bat              # Windows 双击启动入口
├── package.json
├── LICENSE
└── README.md
```

---

## ❓ 常见问题

- **部分歌曲无法推荐或无法在电脑播放？**
  受限于网易云版权或账号 VIP 权益，部分歌曲可能不支持推荐到多人房间或无法获取完整可播音源，页面会弹出对应的中文错误提示。
- **多人房间里“顶歌”和“切歌”怎么生效？**
  「顶歌」用于提升待播歌曲的排位优先级（具体排序由网易云服务端算法决定）；「切歌」在多人房间内会触发切歌请求/投票。
- **如何清除登录状态？**
  点击页面右上角「退出登录」，或手动删除项目根目录下的 `.cookie.txt`。

---

## 🙏 致谢

- [@neteasecloudmusicapienhanced/api](https://github.com/NeteaseCloudMusicApiEnhanced/api-enhanced) — 提供网易云音乐基础接口封装
- [tabidachinokaze/music-party](https://github.com/tabidachinokaze/music-party) — 参考了其公开文档中对网易云官方多人一起听协议的整理

## 📄 License

[MIT](./LICENSE)
