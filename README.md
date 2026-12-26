# 剪刻工作台 · Clip Workbench

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/FizzEat/clip-workbench)

一个开箱即用、零第三方 npm 依赖的开源视频高光剪辑工作台。  
粘贴视频链接或上传本地视频，自动分析音频能量与画面转场，一键挑出 **1 分钟精彩部分**（支持单段黄金 60 秒与多段高光拼接），并在波形时间轴上自由拖拽微调、导出 MP4。

## 核心特性

- **视频链接直接导入**：基于 `yt-dlp`，支持 Bilibili、YouTube、Vimeo 等主流平台链接及 MP4 直链，同时支持本地视频上传与一键演示素材生成。
- **本地智能高光引擎**：使用 `ffmpeg` 提取音频 RMS 能量、能量突增与画面场景切换密度，生成 0~100 综合高光热度曲线，无需配置任何付费 AI Key。
- **单段 / 多段 1 分钟拼接**：
  - **多段高光 60s**：自动选出全片 3~4 处分布均匀的高潮片段拼接满 1 分钟。
  - **连续黄金 60s**：滑动窗口定位全片连续最高能的 1 分钟区间。
  - **对齐 60s**：一键按比例微调当前各片段时长，精准凑满 60 秒。
- **专业波形时间轴与合集试看**：
  - Canvas 高清绘制音频波形 + 高光热度曲线 + 可拖拽修剪片段。
  - **仅播已选合集**模式：按编排顺序自动无缝跳播所有选中片段，导出前所见即所得。
- **高质量 MP4 导出**：支持原画高码 / 1080p 标准 / 720p 轻量画质，支持 0.25s 音画柔和淡入淡出或硬切衔接。

## 快速运行

### 方式一：Docker 一键启动（推荐）

```bash
docker compose up -d --build
```

启动后访问 `http://localhost:3890`。

### 方式二：本机直接运行

确保本机已安装 `Node.js >= 20`、`ffmpeg`、`ffprobe` 与 `yt-dlp`：

```bash
# macOS 安装依赖示例
brew install ffmpeg yt-dlp

# 启动工作台
npm start
```

### 方式三：部署为公网网址（免费/低成本云平台）

本项目内置完整的 `Dockerfile` 与 `render.yaml`，推送到 GitHub 后可直接在以下支持 Docker 的平台一键部署生成公网 `https://` 网址：

1. **Render**：新建 Web Service（或 Blueprint）→ 连接你的 GitHub 仓库 → 自动识别 `Dockerfile` / `render.yaml` 部署。
2. **Zeabur / Railway / Fly.io**：新建项目 → Import from GitHub → 自动按 `Dockerfile` 构建并分配公网域名。

> 说明：由于视频下载与剪辑依赖 `ffmpeg` 和 `yt-dlp`，请使用支持容器运行的云平台，不要使用纯静态托管（如 GitHub Pages / Vercel Static）。

## 环境变量

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `HOST` | `0.0.0.0` | 服务监听地址 |
| `PORT` | `3890` | 服务端口（云平台会自动注入） |
| `MAX_PROJECTS` | `12` | 保留的最大历史项目数，超出自动清理旧缓存 |
| `MAX_UPLOAD_MB` | `500` | 本地视频上传大小上限（MB） |
| `MAX_CONCURRENT_TASKS` | `2` | 最大并发下载/剪辑任务数 |

## 快捷键

- `Space`：播放 / 暂停
- `←` / `→`：后退 / 前进 1 秒
- `I` / `O`：设置入点 / 出点
- `A`：将当前区间加入剪辑轨

## License

[MIT](./LICENSE)
