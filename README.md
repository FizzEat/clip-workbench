# 剪刻工作台 · Clip Workbench

> 粘贴视频链接或上传本地视频，自动分析音频能量与画面动态，一键挑出 **1 分钟精彩高光**（支持多段高光拼接与波形时间轴精剪）。  
> **零付费 AI Key · 零第三方 npm 依赖 · 本地满血运行 · MIT 开源**

**在线体验站（点开即用）**：https://clip-workbench.onrender.com  
*(公网体验站采用免费容器托管，首次唤醒约需 30 秒；重度剪辑推荐下方 30 秒本地满血部署)*

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/FizzEat/clip-workbench)

![剪刻工作台界面预览](./docs/preview.png)

## 为什么做这个工具？

剪一个长视频的 1 分钟高光片段，传统剪辑软件太重、在线 SaaS 收费又限流。**剪刻工作台**直接调用本机 `ffmpeg` + `yt-dlp`，把「导入链接 → 自动识别高潮 → 时间轴微调 → 多段拼接导出」压缩到一个轻量暗色网页里。

## 核心特性

- **视频链接直接导入**：基于 `yt-dlp`，支持 Bilibili、YouTube、Vimeo 等主流平台链接及 MP4 直链，同时支持本地视频上传与「一键演示素材」。
- **本地智能高光引擎**：自动计算音频 RMS 能量、突发增幅与画面场景切换密度，在波形时间轴上叠加 0~100 高光热度曲线。
- **单段 / 多段 1 分钟一键编排**：
  - **多段高光 60s**：自动挑出全片 3~4 处分布均匀的高潮段拼接凑满 1 分钟。
  - **连续黄金 60s**：滑动窗口定位全片连续最高能的 1 分钟区间。
  - **对齐 60s**：按比例微调已选片段时长，精准卡到 60 秒。
- **交互式波形时间轴 + 合集预览**：
  - 支持缩放（1x~5x）、点击跳转、直接拖拽片段左右边缘修剪入点/出点、拖拽平移。
  - **仅播已选合集**模式：自动按顺序无缝跳播所有选中片段，导出前所见即所得。
- **高质量 MP4 导出**：支持原画高码 / 1080p 标准 / 720p 轻量画质，以及 0.25s 音画柔和淡入淡出或硬切衔接。

## 在线体验站 vs 本地满血版

| 对比项 | 在线体验站（Demo Mode） | 本地部署满血版（推荐） |
| --- | --- | --- |
| 视频大小限制 | 受免费云主机限制（默认 80MB） | **无限制**（吃满本机硬件与磁盘） |
| 平台链接解析 | 部分云机房 IP 可能被风控 | **直连本机网络**，解析更稳定 |
| 导出编码速度 | 共享低配 CPU | **本机多核极速渲染** |
| 隐私与费用 | 定期自动清理缓存 | **100% 本地离线处理，完全免费** |

## 本地部署（30 秒跑起满血版）

### 方式一：Docker 一键启动（推荐）

```bash
git clone https://github.com/FizzEat/clip-workbench.git
cd clip-workbench
docker compose up -d --build
```

启动后浏览器打开 `http://localhost:3890` 即可使用。

### 方式二：本机直接运行

确保本机已安装 `Node.js >= 20`、`ffmpeg`、`ffprobe` 与 `yt-dlp`：

```bash
# macOS 安装依赖示例
brew install ffmpeg yt-dlp

# 启动工作台
git clone https://github.com/FizzEat/clip-workbench.git
cd clip-workbench
npm start
```

### 方式三：部署自己的在线体验站

点击页面顶部的 **Deploy to Render** 按钮，或将仓库导入 **Zeabur / Railway / Fly.io**，平台会自动识别 `Dockerfile` 与 `render.yaml`（默认开启 `DEMO_MODE=true` 体验站保护模式）。

## 环境变量

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `HOST` | `0.0.0.0` | 服务监听地址 |
| `PORT` | `3890` | 服务端口（云平台会自动注入） |
| `DEMO_MODE` | `false` | 设为 `true` 时开启公网体验站横幅与防爆盘限制 |
| `MAX_PROJECTS` | `12`（体验站 `6`） | 保留的最大历史项目数，超出自动清理旧缓存 |
| `MAX_UPLOAD_MB` | `500`（体验站 `80`） | 本地视频上传大小上限（MB） |
| `MAX_CONCURRENT_TASKS` | `2` | 最大并发下载/剪辑任务数 |

## 快捷键

- `Space`：播放 / 暂停
- `←` / `→`：后退 / 前进 1 秒
- `I` / `O`：设置入点 / 出点
- `A`：将当前区间加入剪辑轨

## License

[MIT](./LICENSE)
