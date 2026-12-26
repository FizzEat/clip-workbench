import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  probeVideo,
  generateThumbnail,
  downloadVideoFromUrl,
  generateDemoVideo,
  analyzeHighlights,
  exportClips,
} from './media.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const PROJECTS_DIR = path.join(DATA_DIR, 'projects');
const EXPORTS_DIR = path.join(DATA_DIR, 'exports');

fs.mkdirSync(PROJECTS_DIR, { recursive: true });
fs.mkdirSync(EXPORTS_DIR, { recursive: true });

const HOST = process.env.HOST || '0.0.0.0';
const PORT = Number(process.env.PORT || 3890);
const DEMO_MODE = process.env.DEMO_MODE === 'true';
const MAX_PROJECTS = Number(process.env.MAX_PROJECTS || (DEMO_MODE ? 6 : 12));
const MAX_UPLOAD_BYTES = Number(process.env.MAX_UPLOAD_MB || (DEMO_MODE ? 80 : 500)) * 1024 * 1024;
const MAX_CONCURRENT_TASKS = Number(process.env.MAX_CONCURRENT_TASKS || 2);
const GITHUB_REPO_URL = process.env.GITHUB_REPO_URL || 'https://github.com/FizzEat/clip-workbench';

// 内存任务表（存储导入/分析/导出任务的实时进度与结果）
const tasks = new Map();

function createTask(type) {
  const id = crypto.randomBytes(6).toString('hex');
  const task = {
    id,
    type,
    status: 'running', // running | done | error
    stage: 'queued',
    percent: 0,
    message: '准备开始...',
    result: null,
    error: null,
    listeners: new Set(),
    createdAt: Date.now(),
  };
  tasks.set(id, task);
  return task;
}

function updateTask(task, patch) {
  Object.assign(task, patch);
  const payload = JSON.stringify({
    id: task.id,
    type: task.type,
    status: task.status,
    stage: task.stage,
    percent: task.percent,
    message: task.message,
    result: task.result,
    error: task.error,
  });
  for (const res of task.listeners) {
    try {
      res.write(`data: ${payload}\n\n`);
      if (task.status !== 'running') {
        res.end();
        task.listeners.delete(res);
      }
    } catch {
      task.listeners.delete(res);
    }
  }
}

function getProjectDir(projectId) {
  return path.join(PROJECTS_DIR, projectId);
}

function getProjectJsonPath(projectId) {
  return path.join(getProjectDir(projectId), 'project.json');
}

function saveProject(project) {
  const pPath = getProjectJsonPath(project.id);
  fs.writeFileSync(pPath, JSON.stringify(project, null, 2), 'utf-8');
}

function loadProject(projectId) {
  const pPath = getProjectJsonPath(projectId);
  if (!fs.existsSync(pPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(pPath, 'utf-8'));
  } catch {
    return null;
  }
}

function listProjects() {
  if (!fs.existsSync(PROJECTS_DIR)) return [];
  const entries = fs.readdirSync(PROJECTS_DIR, { withFileTypes: true });
  const list = [];
  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    const p = loadProject(ent.name);
    if (p) {
      list.push({
        id: p.id,
        title: p.title,
        sourceUrl: p.sourceUrl,
        sourceDomain: p.sourceDomain,
        createdAt: p.createdAt,
        meta: p.meta,
        hasThumb: fs.existsSync(path.join(getProjectDir(p.id), 'thumb.jpg')),
        exports: p.exports || [],
      });
    }
  }
  return list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 2 * 1024 * 1024) {
        reject(new Error('请求体过大'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('无效的 JSON 请求体'));
      }
    });
    req.on('error', reject);
  });
}

/**
 * 支持 HTTP Range 的流式视频/文件响应，保证时间轴秒级 Seek
 */
function streamFile(req, res, filePath, contentType, downloadName = null) {
  if (!fs.existsSync(filePath)) {
    res.writeHead(404);
    res.end('Not Found');
    return;
  }
  const stat = fs.statSync(filePath);
  const total = stat.size;
  const headers = {
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
  };
  if (downloadName) {
    headers['Content-Disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(downloadName)}`;
  }

  const range = req.headers.range;
  if (range) {
    const match = range.match(/bytes=(\d*)-(\d*)/);
    if (match) {
      const start = match[1] ? parseInt(match[1], 10) : 0;
      const end = match[2] ? Math.min(parseInt(match[2], 10), total - 1) : total - 1;
      if (start >= total || start > end) {
        res.writeHead(416, { 'Content-Range': `bytes */${total}` });
        res.end();
        return;
      }
      res.writeHead(206, {
        ...headers,
        'Content-Range': `bytes ${start}-${end}/${total}`,
        'Content-Length': end - start + 1,
      });
      fs.createReadStream(filePath, { start, end }).pipe(res);
      return;
    }
  }

  res.writeHead(200, { ...headers, 'Content-Length': total });
  fs.createReadStream(filePath).pipe(res);
}

function countRunningTasks() {
  let count = 0;
  for (const t of tasks.values()) {
    if (t.status === 'running') count++;
  }
  return count;
}

/**
 * 公网部署防爆盘：当历史项目超过上限时自动清理最旧的项目与成片
 */
function pruneOldProjects() {
  const all = listProjects();
  if (all.length <= MAX_PROJECTS) return;
  const toDelete = all.slice(MAX_PROJECTS);
  for (const p of toDelete) {
    for (const exp of p.exports || []) {
      if (exp.filename) {
        fs.rmSync(path.join(EXPORTS_DIR, exp.filename), { force: true });
      }
    }
    fs.rmSync(getProjectDir(p.id), { recursive: true, force: true });
  }
}

/**
 * 公共收尾流程：探测视频元数据 -> 生成封面 -> 分析高光 -> 保存项目
 */
async function finalizeProject(task, projectId, { videoPath, title, sourceUrl, sourceDomain }) {
  const outDir = getProjectDir(projectId);
  updateTask(task, { stage: 'probing', percent: 76, message: '正在读取视频编码与时长信息...' });
  const meta = await probeVideo(videoPath);
  if (!meta.duration || meta.duration < 1) {
    throw new Error('无法读取有效的视频时长，请检查文件是否损坏。');
  }

  const thumbPath = path.join(outDir, 'thumb.jpg');
  await generateThumbnail(videoPath, thumbPath, meta.duration);

  const analysis = await analyzeHighlights(videoPath, meta.duration, meta.hasAudio, (p) => {
    updateTask(task, p);
  });

  const project = {
    id: projectId,
    title,
    sourceUrl,
    sourceDomain,
    videoPath,
    createdAt: Date.now(),
    meta,
    analysis,
    exports: [],
  };
  saveProject(project);
  pruneOldProjects();

  updateTask(task, {
    status: 'done',
    stage: 'done',
    percent: 100,
    message: '分析完成，已生成 1 分钟精彩推荐方案',
    result: { projectId },
  });
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
};

const server = http.createServer(async (req, res) => {
  try {
    const urlObj = new URL(req.url, `http://127.0.0.1:${PORT}`);
    const pathname = urlObj.pathname;

    // 0. 健康检查与运行模式配置
    if (req.method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, runningTasks: countRunningTasks(), demoMode: DEMO_MODE });
    }
    if (req.method === 'GET' && pathname === '/api/config') {
      return sendJson(res, 200, {
        demoMode: DEMO_MODE,
        maxUploadMb: Math.round(MAX_UPLOAD_BYTES / 1024 / 1024),
        githubUrl: GITHUB_REPO_URL,
      });
    }

    // 1. 项目列表
    if (req.method === 'GET' && pathname === '/api/projects') {
      return sendJson(res, 200, { projects: listProjects() });
    }

    // 2. 通过链接导入视频
    if (req.method === 'POST' && pathname === '/api/projects/import-url') {
      if (countRunningTasks() >= MAX_CONCURRENT_TASKS) {
        return sendJson(res, 429, { error: '当前正在处理的任务较多，请稍候片刻再试' });
      }
      const body = await readJsonBody(req);
      const videoUrl = String(body.url || '').trim();
      if (!/^https?:\/\//i.test(videoUrl)) {
        return sendJson(res, 400, { error: '请输入以 http:// 或 https:// 开头的有效视频链接' });
      }
      const task = createTask('import');
      const projectId = `p_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
      const outDir = getProjectDir(projectId);

      // 异步执行下载与高光分析
      (async () => {
        try {
          const downloaded = await downloadVideoFromUrl(videoUrl, outDir, (p) => updateTask(task, p));
          await finalizeProject(task, projectId, downloaded);
        } catch (err) {
          fs.rmSync(outDir, { recursive: true, force: true });
          updateTask(task, {
            status: 'error',
            stage: 'error',
            error: err.message || '链接导入失败',
            message: `导入失败：${err.message || '未知错误'}`,
          });
        }
      })();

      return sendJson(res, 202, { taskId: task.id, projectId });
    }

    // 3. 一键生成多高潮演示视频
    if (req.method === 'POST' && pathname === '/api/projects/import-demo') {
      const task = createTask('import');
      const projectId = `p_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
      const outDir = getProjectDir(projectId);

      (async () => {
        try {
          const demo = await generateDemoVideo(outDir, (p) => updateTask(task, p));
          await finalizeProject(task, projectId, demo);
        } catch (err) {
          fs.rmSync(outDir, { recursive: true, force: true });
          updateTask(task, {
            status: 'error',
            stage: 'error',
            error: err.message || '演示素材生成失败',
            message: `生成失败：${err.message || '未知错误'}`,
          });
        }
      })();

      return sendJson(res, 202, { taskId: task.id, projectId });
    }

    // 4. 本地视频流式上传
    if (req.method === 'POST' && pathname === '/api/projects/upload') {
      if (countRunningTasks() >= MAX_CONCURRENT_TASKS) {
        return sendJson(res, 429, { error: '当前正在处理的任务较多，请稍候片刻再试' });
      }
      const contentLen = Number(req.headers['content-length'] || 0);
      if (contentLen > MAX_UPLOAD_BYTES) {
        const limitMb = Math.round(MAX_UPLOAD_BYTES / 1024 / 1024);
        const hint = DEMO_MODE
          ? `当前为公网体验站（单文件限 ${limitMb}MB），去 GitHub 本地部署即可解锁无限制满血版`
          : `上传文件不能超过 ${limitMb}MB`;
        return sendJson(res, 413, { error: hint });
      }
      const rawName = decodeURIComponent(req.headers['x-file-name'] || 'local-video.mp4');
      const ext = path.extname(rawName).toLowerCase() || '.mp4';
      const safeTitle = path.basename(rawName, ext) || '本地视频';
      const projectId = `p_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
      const outDir = getProjectDir(projectId);
      fs.mkdirSync(outDir, { recursive: true });
      const uploadPath = path.join(outDir, `source${ext}`);

      const writeStream = fs.createWriteStream(uploadPath);
      await new Promise((resolve, reject) => {
        req.pipe(writeStream);
        writeStream.on('finish', resolve);
        writeStream.on('error', reject);
        req.on('error', reject);
      });

      const task = createTask('import');
      (async () => {
        try {
          await finalizeProject(task, projectId, {
            videoPath: uploadPath,
            title: safeTitle,
            sourceUrl: `local://${rawName}`,
            sourceDomain: '本地文件',
          });
        } catch (err) {
          fs.rmSync(outDir, { recursive: true, force: true });
          updateTask(task, {
            status: 'error',
            stage: 'error',
            error: err.message || '视频解析失败',
            message: `解析失败：${err.message || '未知错误'}`,
          });
        }
      })();

      return sendJson(res, 202, { taskId: task.id, projectId });
    }

    // 5. 获取 / 删除单个项目
    const projMatch = pathname.match(/^\/api\/projects\/([a-zA-Z0-9_-]+)$/);
    if (projMatch) {
      const projectId = projMatch[1];
      if (req.method === 'GET') {
        const project = loadProject(projectId);
        if (!project) return sendJson(res, 404, { error: '项目不存在' });
        return sendJson(res, 200, { project });
      }
      if (req.method === 'DELETE') {
        fs.rmSync(getProjectDir(projectId), { recursive: true, force: true });
        return sendJson(res, 200, { ok: true });
      }
    }

    // 6. 导出剪辑成片（支持单段 60s 或多段高光拼接）
    const exportMatch = pathname.match(/^\/api\/projects\/([a-zA-Z0-9_-]+)\/export$/);
    if (req.method === 'POST' && exportMatch) {
      const projectId = exportMatch[1];
      const project = loadProject(projectId);
      if (!project) return sendJson(res, 404, { error: '项目不存在' });

      const body = await readJsonBody(req);
      const clips = Array.isArray(body.clips) ? body.clips : [];
      if (clips.length === 0) {
        return sendJson(res, 400, { error: '剪辑轨道为空，请先选择至少一个片段' });
      }

      const task = createTask('export');
      const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
      const filename = `clip_${projectId}_${stamp}.mp4`;
      const outPath = path.join(EXPORTS_DIR, filename);

      (async () => {
        try {
          const result = await exportClips(project, clips, body.options || {}, outPath, (p) => {
            updateTask(task, p);
          });
          const exportRecord = {
            ...result,
            createdAt: Date.now(),
            quality: body.options?.quality || 'standard',
            transition: body.options?.transition || 'fade',
          };
          project.exports = [exportRecord, ...(project.exports || [])].slice(0, 10);
          saveProject(project);

          updateTask(task, {
            status: 'done',
            stage: 'done',
            percent: 100,
            message: '成片导出完成！',
            result: exportRecord,
          });
        } catch (err) {
          fs.rmSync(outPath, { force: true });
          updateTask(task, {
            status: 'error',
            stage: 'error',
            error: err.message || '导出失败',
            message: `导出失败：${err.message || '未知错误'}`,
          });
        }
      })();

      return sendJson(res, 202, { taskId: task.id });
    }

    // 7. SSE 任务进度流
    const sseMatch = pathname.match(/^\/api\/tasks\/([a-zA-Z0-9]+)\/events$/);
    if (req.method === 'GET' && sseMatch) {
      const task = tasks.get(sseMatch[1]);
      if (!task) return sendJson(res, 404, { error: '任务不存在' });

      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      const snap = JSON.stringify({
        id: task.id,
        type: task.type,
        status: task.status,
        stage: task.stage,
        percent: task.percent,
        message: task.message,
        result: task.result,
        error: task.error,
      });
      res.write(`data: ${snap}\n\n`);
      if (task.status !== 'running') {
        res.end();
        return;
      }
      task.listeners.add(res);
      req.on('close', () => task.listeners.delete(res));
      return;
    }

    // 8. 原视频流 & 缩略图
    const mediaMatch = pathname.match(/^\/api\/media\/([a-zA-Z0-9_-]+)\/(video|thumb)$/);
    if (req.method === 'GET' && mediaMatch) {
      const [, projectId, kind] = mediaMatch;
      const project = loadProject(projectId);
      if (!project) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
      if (kind === 'video') {
        const ext = path.extname(project.videoPath).toLowerCase();
        const mime = ext === '.webm' ? 'video/webm' : ext === '.mov' ? 'video/quicktime' : 'video/mp4';
        return streamFile(req, res, project.videoPath, mime);
      }
      const thumbPath = path.join(getProjectDir(projectId), 'thumb.jpg');
      return streamFile(req, res, thumbPath, 'image/jpeg');
    }

    // 9. 导出文件预览与下载
    const expFileMatch = pathname.match(/^\/api\/exports\/([a-zA-Z0-9_.-]+\.mp4)$/);
    if (req.method === 'GET' && expFileMatch) {
      const filename = expFileMatch[1];
      const filePath = path.join(EXPORTS_DIR, filename);
      const isDownload = urlObj.searchParams.get('download') === '1';
      return streamFile(req, res, filePath, 'video/mp4', isDownload ? filename : null);
    }

    // 10. 静态前端资源
    let relPath = pathname === '/' ? '/index.html' : pathname;
    const safePath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
    const fullPath = path.join(PUBLIC_DIR, safePath);
    if (fullPath.startsWith(PUBLIC_DIR) && fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
      const ext = path.extname(fullPath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      fs.createReadStream(fullPath).pipe(res);
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  } catch (err) {
    console.error('[Server Error]', err);
    sendJson(res, 500, { error: err.message || '服务器内部错误' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`剪刻工作台已启动: http://${HOST === '0.0.0.0' ? '127.0.0.1' : HOST}:${PORT}`);
});
