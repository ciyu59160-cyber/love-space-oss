# LoveSpace — 双人私密空间全栈架构（Web + Android Capacitor）

一套轻量、零外部数据库依赖（Node.js v22 `node:sqlite` + `ws`）、支持 Web 与原生安卓 APK 双端运行的双人专属空间开源架构。

## 核心功能架构

- **私密双人鉴权**：单机排他设备锁、HMAC 媒体签名防盗链、无公开注册入口、密保改暗号。
- **实时树洞群聊（WebSocket）**：
  - 文字、照片、GIF 原帧保留、60s 语音条录制回听、60MB 视频流式直传与内置倍速播放器（HTTP 206 Range）。
  - 纯 Node 零依赖 `.docx` / `.txt` / `.md` / `.csv` 内置文档阅读器。
  - 长按消息气泡贴表情回应、QQ 风自定义收藏表情包、90 天记录检索、撤回与自定义壁纸。
  - 可选接入兼容 OpenAI 格式的 AI 管家（支持 APP 内一键切换备用 API 通道）。
- **情侣体验板块**：
  - 纪念日日历 & 自动整数日倒计时、心情日记（多款回应）、时间线分类相册（支持视频与原图下载）。
  - 独立全屏愿望清单（支持封面图、圆梦合照与感言、烟花庆祝特效）。
  - 独立全屏经期日历（经期/预测经期/排卵期/安全期标注 + AI 周期预测）。
  - 宠爱兑换券、恋爱足迹打卡本、约会抽签与睡前真心话、时光胶囊服务端锁、恋爱月刊。
  - 4 套氛围皮肤（含深色星夜）+ 四季动态氛围粒子 + 原生安卓后台常驻消息弹窗守护服务。

## 快速启动（本地）

```bash
# 1. 安装依赖（需 Node.js >= 22.5）
npm install

# 2. 配置环境变量
cp server/.env.example server/.env
# 编辑 server/.env 填入你的密钥与可选 AI_API_KEY

# 3. 启动服务
npm start
# 浏览器访问 http://localhost:18808 （默认测试暗号：123456）
```

## 安卓原生打包说明

1. 将 `www/app.js` 中的 `BUILTIN_TUNNEL_URL` / `BUILTIN_DIRECT_URL` 改为你的服务端公网地址。
2. 执行 `npx cap add android` 或使用本仓库提供的 `android/app/src/main/` 原生后台常驻服务代码（`MainActivity.java`、`LoveSpaceKeepAliveService.java`、`LoveSpaceBootReceiver.java`）并配置你自己的发布签名证书即可打包 APK。
