import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * 运行子进程并收集标准输出与标准错误
 */
function runCommand(cmd, args, { onStdoutLine, onStderrLine } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let outBuf = '';
    let errBuf = '';

    child.stdout.on('data', (chunk) => {
      const str = chunk.toString();
      stdout += str;
      if (onStdoutLine) {
        outBuf += str;
        const lines = outBuf.split(/\r?\n/);
        outBuf = lines.pop() ?? '';
        for (const line of lines) onStdoutLine(line);
      }
    });

    child.stderr.on('data', (chunk) => {
      const str = chunk.toString();
      stderr += str;
      if (onStderrLine) {
        errBuf += str;
        const lines = errBuf.split(/\r?\n/);
        errBuf = lines.pop() ?? '';
        for (const line of lines) onStderrLine(line);
      }
    });

    child.on('error', (err) => reject(err));
    child.on('close', (code) => {
      if (outBuf && onStdoutLine) onStdoutLine(outBuf);
      if (errBuf && onStderrLine) onStderrLine(errBuf);
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        const msg = stderr.trim().split('\n').slice(-6).join('\n') || `${cmd} 退出码 ${code}`;
        reject(new Error(msg));
      }
    });
  });
}

/**
 * 使用 ffprobe 获取视频元数据
 */
export async function probeVideo(filePath) {
  const { stdout } = await runCommand('ffprobe', [
    '-v', 'quiet',
    '-print_format', 'json',
    '-show_format',
    '-show_streams',
    filePath,
  ]);
  const info = JSON.parse(stdout);
  const videoStream = (info.streams || []).find((s) => s.codec_type === 'video');
  const audioStream = (info.streams || []).find((s) => s.codec_type === 'audio');
  const duration = parseFloat(info.format?.duration || videoStream?.duration || '0');

  let fps = 30;
  if (videoStream?.avg_frame_rate && videoStream.avg_frame_rate !== '0/0') {
    const [num, den] = videoStream.avg_frame_rate.split('/').map(Number);
    if (den) fps = Math.round((num / den) * 100) / 100;
  }

  return {
    duration: Math.max(0, Number.isFinite(duration) ? duration : 0),
    width: videoStream?.width || 1280,
    height: videoStream?.height || 720,
    fps,
    videoCodec: videoStream?.codec_name || 'unknown',
    audioCodec: audioStream?.codec_name || null,
    hasAudio: Boolean(audioStream),
    size: Number(info.format?.size || fs.statSync(filePath).size || 0),
  };
}

/**
 * 为视频生成缩略图封面
 */
export async function generateThumbnail(videoPath, thumbPath, duration = 0) {
  const seekSec = duration > 4 ? Math.min(duration * 0.15, 10) : 0;
  await runCommand('ffmpeg', [
    '-y',
    '-ss', String(seekSec.toFixed(2)),
    '-i', videoPath,
    '-vframes', '1',
    '-vf', 'scale=480:-2',
    '-q:v', '3',
    thumbPath,
  ]).catch(() => {
    // 忽略封面提取失败，非致命错误
  });
}

/**
 * 通过 yt-dlp 下载视频链接到本地项目目录
 */
export async function downloadVideoFromUrl(url, outDir, onProgress = () => {}) {
  fs.mkdirSync(outDir, { recursive: true });
  onProgress({ stage: 'resolving', percent: 5, message: '正在解析视频链接与元数据...' });

  let title = '未命名视频';
  let sourceDomain = '';
  try {
    sourceDomain = new URL(url).hostname.replace(/^www\./, '');
  } catch {
    sourceDomain = 'web';
  }

  // 先快速获取标题元数据
  try {
    const { stdout } = await runCommand('yt-dlp', [
      '--no-playlist',
      '--skip-download',
      '--print', '%(title)s',
      url,
    ]);
    const parsedTitle = stdout.trim().split('\n')[0]?.trim();
    if (parsedTitle) title = parsedTitle;
  } catch {
    // 某些直链可能无法提前打印 title，继续走下载流程
  }

  onProgress({ stage: 'downloading', percent: 12, message: `开始下载：${title}` });

  const outputTemplate = path.join(outDir, 'source.%(ext)s');
  const args = [
    '--no-playlist',
    '--newline',
    '--progress',
    '-f', 'bestvideo[height<=1080][ext=mp4][vcodec^=avc1]+bestaudio[ext=m4a]/bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]/best[height<=1080][ext=mp4]/best',
    '--merge-output-format', 'mp4',
    '-o', outputTemplate,
    url,
  ];

  try {
    await runCommand('yt-dlp', args, {
      onStdoutLine: (line) => {
        const m = line.match(/\[download\]\s+(\d+(?:\.\d+)?)%(?:\s+of\s+~\S+|\s+of\s+\S+)?(?:\s+at\s+(\S+))?/);
        if (m) {
          const dlPct = parseFloat(m[1]);
          const speed = m[2] ? ` (${m[2]})` : '';
          // 下载占总导入进度的 12% ~ 72%
          const overall = Math.min(72, Math.round(12 + dlPct * 0.6));
          onProgress({
            stage: 'downloading',
            percent: overall,
            message: `正在下载视频 ${dlPct.toFixed(1)}%${speed}`,
          });
        } else if (line.includes('[Merger]')) {
          onProgress({ stage: 'merging', percent: 75, message: '正在封装音视频为标准 MP4...' });
        }
      },
    });
  } catch (err) {
    const raw = String(err.message || '');
    if (/impersonat|403|forbidden|blocked|cloudflare/i.test(raw)) {
      throw new Error('该网站启用了反爬或机房 IP 拦截，当前服务器无法直接抓取。建议点击顶部「本地视频」上传文件，或在本地部署满血版使用本机网络。');
    }
    if (/sign in|login|cookies|bot/i.test(raw)) {
      throw new Error('该链接需要登录校验或触发了人机验证，公网服务器无法直接下载。请改用「本地视频」上传或本地部署使用。');
    }
    if (/unsupported url/i.test(raw)) {
      throw new Error('暂不支持解析此链接格式，请确认输入的是具体视频播放页或 MP4 直链。');
    }
    throw new Error(`视频链接抓取失败：${raw.split('\n')[0]}`);
  }

  // 定位下载后的视频文件
  const files = fs.readdirSync(outDir).filter((f) => f.startsWith('source.') && !f.endsWith('.part'));
  if (files.length === 0) {
    throw new Error('未能找到下载完成的视频文件，请确认链接可公开访问。');
  }

  let videoPath = path.join(outDir, files[0]);
  const targetMp4 = path.join(outDir, 'source.mp4');

  // 若扩展名不是 mp4，快速转封装为 mp4 以便浏览器兼容
  if (videoPath !== targetMp4) {
    onProgress({ stage: 'remuxing', percent: 77, message: '正在转换为浏览器兼容格式...' });
    await runCommand('ffmpeg', [
      '-y', '-i', videoPath,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22',
      '-c:a', 'aac', '-b:a', '128k',
      '-movflags', '+faststart',
      targetMp4,
    ]);
    fs.unlinkSync(videoPath);
    videoPath = targetMp4;
  }

  return { videoPath, title, sourceUrl: url, sourceDomain };
}

/**
 * 生成一个 150 秒带真实音画高潮起伏的演示视频，便于无外链时直接体验工作台
 */
export async function generateDemoVideo(outDir, onProgress = () => {}) {
  fs.mkdirSync(outDir, { recursive: true });
  const videoPath = path.join(outDir, 'source.mp4');
  const duration = 150;

  onProgress({ stage: 'generating', percent: 15, message: '正在合成 2分30秒 多高潮演示素材...' });

  // 构造带有明显 4 处能量高潮（22-38s, 60-78s, 96-114s, 128-142s）的音频表达式
  const audioExpr = [
    '0.07*sin(2*PI*220*t)',
    '+ 0.42*between(t,22,38)*(sin(2*PI*440*t)+0.5*sin(2*PI*660*t))*(0.6+0.4*sin(2*PI*4*t))',
    '+ 0.55*between(t,60,78)*(sin(2*PI*523*t)+0.6*sin(2*PI*784*t))*(0.5+0.5*sin(2*PI*6*t))',
    '+ 0.48*between(t,96,114)*(sin(2*PI*392*t)+0.6*sin(2*PI*587*t))*(0.6+0.4*sin(2*PI*5*t))',
    '+ 0.36*between(t,128,142)*(sin(2*PI*494*t)+0.5*sin(2*PI*740*t))',
  ].join('');

  // 构造画面：在几个高潮段切换不同色调与动态视觉波形，让画面检测也能捕捉到场景突变
  const videoFilter = [
    `[0:v]hue=h='if(between(t,22,38),120,if(between(t,60,78),240,if(between(t,96,114),45,if(between(t,128,142),310,0))))':s='if(between(t,22,38)+between(t,60,78)+between(t,96,114)+between(t,128,142),1.9,0.7)'[vbase]`,
    `[1:a]showwaves=s=1280x220:mode=cline:colors=0xff7a33@0.95:rate=25[waves]`,
    `[vbase][waves]overlay=0:460[vout]`,
  ].join(';');

  await runCommand('ffmpeg', [
    '-y',
    '-f', 'lavfi', '-i', `testsrc2=size=1280x720:rate=25:duration=${duration}`,
    '-f', 'lavfi', '-i', `aevalsrc='${audioExpr}':s=44100:d=${duration}`,
    '-filter_complex', videoFilter,
    '-map', '[vout]',
    '-map', '1:a',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '24', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '128k',
    '-movflags', '+faststart',
    '-progress', 'pipe:1',
    videoPath,
  ], {
    onStdoutLine: (line) => {
      if (line.startsWith('out_time_us=')) {
        const us = Number(line.split('=')[1] || 0);
        const sec = us / 1_000_000;
        const pct = Math.min(72, Math.round(15 + (sec / duration) * 57));
        onProgress({ stage: 'generating', percent: pct, message: `正在渲染演示素材 ${Math.min(100, Math.round((sec / duration) * 100))}%` });
      }
    },
  });

  return {
    videoPath,
    title: '演示素材 · 多高潮节奏测试片',
    sourceUrl: 'demo://highlight-showcase',
    sourceDomain: '本地演示',
  };
}

/**
 * 提取 8kHz 单声道 16-bit PCM 音频并计算波形与每秒能量
 */
function extractAudioFeatures(videoPath, duration) {
  return new Promise((resolve) => {
    const sampleRate = 8000;
    const totalSeconds = Math.max(1, Math.ceil(duration));
    const secSumSq = new Float64Array(totalSeconds);
    const secCount = new Uint32Array(totalSeconds);

    // 波形分辨率：固定最多 600 个柱子，用于前端高清晰绘制
    const waveBins = Math.min(600, Math.max(120, totalSeconds * 3));
    const samplesPerBin = Math.max(1, Math.floor((duration * sampleRate) / waveBins));
    const wavePeak = new Float32Array(waveBins);

    let sampleIndex = 0;
    let leftover = Buffer.alloc(0);

    const child = spawn('ffmpeg', [
      '-v', 'error',
      '-i', videoPath,
      '-vn',
      '-ac', '1',
      '-ar', String(sampleRate),
      '-f', 's16le',
      'pipe:1',
    ], { stdio: ['ignore', 'pipe', 'pipe'] });

    child.stdout.on('data', (chunk) => {
      const buf = leftover.length ? Buffer.concat([leftover, chunk]) : chunk;
      const usableLen = buf.length - (buf.length % 2);
      leftover = buf.subarray(usableLen);

      for (let i = 0; i < usableLen; i += 2) {
        const val = buf.readInt16LE(i) / 32768;
        const absVal = Math.abs(val);
        const sec = Math.floor(sampleIndex / sampleRate);
        if (sec < totalSeconds) {
          secSumSq[sec] += val * val;
          secCount[sec] += 1;
        }
        const bin = Math.floor(sampleIndex / samplesPerBin);
        if (bin < waveBins && absVal > wavePeak[bin]) {
          wavePeak[bin] = absVal;
        }
        sampleIndex += 1;
      }
    });

    child.on('error', () => {
      resolve({
        waveform: Array.from({ length: waveBins }, () => 0.1),
        rmsPerSec: Array.from({ length: totalSeconds }, () => 0),
      });
    });

    child.on('close', () => {
      const rmsPerSec = new Array(totalSeconds).fill(0);
      for (let s = 0; s < totalSeconds; s++) {
        rmsPerSec[s] = secCount[s] > 0 ? Math.sqrt(secSumSq[s] / secCount[s]) : 0;
      }
      // 归一化波形到 0~1
      let maxWave = 0.001;
      for (let i = 0; i < waveBins; i++) {
        if (wavePeak[i] > maxWave) maxWave = wavePeak[i];
      }
      const waveform = Array.from(wavePeak, (v) => Math.round((v / maxWave) * 1000) / 1000);
      resolve({ waveform, rmsPerSec });
    });
  });
}

/**
 * 使用 FFmpeg 低帧率场景检测提取画面突变时刻
 */
async function extractSceneChanges(videoPath, duration) {
  const totalSeconds = Math.max(1, Math.ceil(duration));
  const sceneHits = new Array(totalSeconds).fill(0);

  // 对超长视频降采样到 1fps 检测场景切换，普通视频 2fps，确保分析速度快
  const detectFps = duration > 600 ? 1 : 2;

  try {
    await runCommand('ffmpeg', [
      '-v', 'info',
      '-i', videoPath,
      '-vf', `fps=${detectFps},scale=320:-2,select='gt(scene,0.22)',showinfo`,
      '-an',
      '-f', 'null',
      '-',
    ], {
      onStderrLine: (line) => {
        if (line.includes('pts_time:')) {
          const m = line.match(/pts_time:([0-9.]+)/);
          if (m) {
            const sec = Math.floor(parseFloat(m[1]));
            if (sec >= 0 && sec < totalSeconds) {
              sceneHits[sec] += 1;
            }
          }
        }
      },
    });
  } catch {
    // 场景检测失败时降级为空，不影响音频高光分析
  }

  return sceneHits;
}

/**
 * 综合音频能量 + 音频突增 + 画面切换密度，生成高光热度曲线及单段/多段 60 秒推荐方案
 */
export async function analyzeHighlights(videoPath, duration, hasAudio, onProgress = () => {}) {
  const totalSeconds = Math.max(1, Math.ceil(duration));
  onProgress({ stage: 'analyzing_audio', percent: 80, message: '正在分析音频能量与波形特征...' });

  const { waveform, rmsPerSec } = hasAudio
    ? await extractAudioFeatures(videoPath, duration)
    : {
        waveform: Array.from({ length: 240 }, () => 0.12),
        rmsPerSec: Array.from({ length: totalSeconds }, () => 0),
      };

  onProgress({ stage: 'analyzing_scene', percent: 89, message: '正在检测画面动态与精彩转场...' });
  const sceneHits = await extractSceneChanges(videoPath, duration);

  onProgress({ stage: 'scoring', percent: 95, message: '正在计算 1 分钟高光推荐方案...' });

  // 1. 归一化音频 RMS 能量（按第 95 百分位防单点爆音拉偏）
  const sortedRms = [...rmsPerSec].sort((a, b) => a - b);
  const p95 = sortedRms[Math.floor(sortedRms.length * 0.95)] || 0.001;
  const maxRms = Math.max(p95, 0.001);
  const normAudio = rmsPerSec.map((v) => Math.min(1, v / maxRms));

  // 2. 音频突发增量（当前秒相对前 4 秒均值的增幅）
  const audioDelta = normAudio.map((v, i) => {
    const start = Math.max(0, i - 4);
    let sum = 0;
    let cnt = 0;
    for (let j = start; j < i; j++) {
      sum += normAudio[j];
      cnt++;
    }
    const base = cnt > 0 ? sum / cnt : v;
    return Math.max(0, v - base);
  });

  // 3. 画面变化密度（3 秒窗口平滑）
  const normScene = sceneHits.map((_, i) => {
    let hits = 0;
    for (let j = Math.max(0, i - 1); j <= Math.min(totalSeconds - 1, i + 1); j++) {
      hits += sceneHits[j];
    }
    return Math.min(1, hits / 3);
  });

  // 4. 综合热度曲线 (0~100)
  const rawHeat = new Array(totalSeconds).fill(0);
  for (let i = 0; i < totalSeconds; i++) {
    const score = hasAudio
      ? normAudio[i] * 0.58 + audioDelta[i] * 0.22 + normScene[i] * 0.20
      : normScene[i] * 0.85 + 0.15;
    rawHeat[i] = Math.min(100, Math.round(score * 100));
  }

  // 3 点移动平滑，让热度曲线更贴合人类剪辑节奏
  const heatCurve = rawHeat.map((_, i) => {
    const prev = rawHeat[Math.max(0, i - 1)];
    const curr = rawHeat[i];
    const next = rawHeat[Math.min(totalSeconds - 1, i + 1)];
    return Math.round(prev * 0.25 + curr * 0.5 + next * 0.25);
  });

  const targetSec = Math.min(60, Math.floor(duration));

  // 方案 A：单段连续 60 秒最佳窗口
  let bestStart = 0;
  let bestSum = -1;
  if (totalSeconds <= 60) {
    bestStart = 0;
  } else {
    let windowSum = 0;
    for (let i = 0; i < targetSec; i++) windowSum += heatCurve[i];
    bestSum = windowSum;
    bestStart = 0;
    for (let i = targetSec; i < totalSeconds; i++) {
      windowSum += heatCurve[i] - heatCurve[i - targetSec];
      if (windowSum > bestSum) {
        bestSum = windowSum;
        bestStart = i - targetSec + 1;
      }
    }
  }
  const singleEnd = Math.min(duration, bestStart + targetSec);
  const singleAvg = Math.round(
    heatCurve.slice(bestStart, Math.max(bestStart + 1, Math.ceil(singleEnd))).reduce((a, b) => a + b, 0) /
      Math.max(1, Math.ceil(singleEnd) - bestStart)
  );
  const singleBest60 = {
    id: 'single-60s',
    start: bestStart,
    end: Math.round(singleEnd * 10) / 10,
    score: singleAvg,
    label: '连续黄金 60 秒',
    reason: '全片综合能量最高的连续 1 分钟高光区间',
  };

  // 方案 B：多段高光候选与自动拼接（NMS 选取分布均匀的高能片段）
  const candidates = [];
  const segLen = duration <= 75 ? Math.min(15, Math.max(5, Math.floor(duration / 3))) : 15;
  const scoredWindows = [];
  for (let s = 0; s <= Math.max(0, totalSeconds - segLen); s++) {
    let sum = 0;
    let audioSum = 0;
    let sceneSum = 0;
    for (let k = s; k < Math.min(totalSeconds, s + segLen); k++) {
      sum += heatCurve[k];
      audioSum += normAudio[k];
      sceneSum += normScene[k];
    }
    const len = Math.max(1, Math.min(totalSeconds, s + segLen) - s);
    scoredWindows.push({
      start: s,
      end: Math.min(duration, s + segLen),
      score: Math.round(sum / len),
      audioAvg: audioSum / len,
      sceneAvg: sceneSum / len,
    });
  }
  scoredWindows.sort((a, b) => b.score - a.score);

  const minGap = Math.max(4, Math.floor(segLen * 0.4));
  for (const w of scoredWindows) {
    const overlaps = candidates.some((c) => !(w.end + minGap <= c.start || w.start >= c.end + minGap));
    if (!overlaps) {
      let tag = '综合高能';
      if (w.audioAvg >= 0.65 && w.sceneAvg >= 0.45) tag = '音画双高潮';
      else if (w.audioAvg >= 0.6) tag = '声音高能峰值';
      else if (w.sceneAvg >= 0.45) tag = '画面切换密集';
      else tag = '节奏亮点';

      candidates.push({
        id: `cand-${candidates.length + 1}`,
        start: Math.round(w.start * 10) / 10,
        end: Math.round(w.end * 10) / 10,
        score: w.score,
        label: tag,
        reason: `热度 ${w.score} 分 · ${tag}`,
      });
      if (candidates.length >= 6) break;
    }
  }

  // 自动组装一套总时长尽量贴近 60 秒的多段高光方案（最多 4 段，按时间顺序排列）
  const multiBest60 = [];
  if (duration <= 62) {
    multiBest60.push({
      ...singleBest60,
      id: 'multi-1',
      label: '完整精选片段',
    });
  } else {
    const picked = candidates.slice(0, 4).sort((a, b) => a.start - b.start);
    let totalPicked = picked.reduce((acc, c) => acc + (c.end - c.start), 0);
    // 如果 4 段总时长偏短（比如每段 15s 共 60s 正好），或不足 60s，轻微扩展每段
    if (picked.length > 0 && totalPicked < 58) {
      const extraEach = Math.min(5, (60 - totalPicked) / picked.length);
      for (const seg of picked) {
        seg.start = Math.max(0, Math.round((seg.start - extraEach / 2) * 10) / 10);
        seg.end = Math.min(duration, Math.round((seg.end + extraEach / 2) * 10) / 10);
      }
    }
    picked.forEach((seg, idx) => {
      multiBest60.push({
        ...seg,
        id: `multi-${idx + 1}`,
        label: `高光 ${idx + 1} · ${seg.label}`,
      });
    });
  }

  // 候选列表按分数降序保留
  return {
    waveform,
    heatCurve,
    singleBest60,
    multiBest60,
    candidates,
  };
}

/**
 * 使用 FFmpeg 执行单段精剪或多段拼接导出
 */
export async function exportClips(project, clips, options, outPath, onProgress = () => {}) {
  if (!Array.isArray(clips) || clips.length === 0) {
    throw new Error('请至少添加一个剪辑片段');
  }

  const quality = options?.quality || 'standard';
  const transition = options?.transition || 'fade'; // 'cut' | 'fade'
  const fadeDur = transition === 'fade' ? 0.25 : 0;

  const crfMap = { high: '18', standard: '21', compact: '26' };
  const crf = crfMap[quality] || '21';

  // 分辨率缩放策略（保持原比例、偶数宽高）
  let scaleFilter = 'scale=trunc(iw/2)*2:trunc(ih/2)*2';
  if (quality === 'standard') {
    scaleFilter = "scale='min(1920,iw)':'min(1080,ih)':force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2";
  } else if (quality === 'compact') {
    scaleFilter = "scale='min(1280,iw)':'min(720,ih)':force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2";
  }

  const totalOutDuration = clips.reduce((sum, c) => sum + Math.max(0.2, c.end - c.start), 0);
  const hasAudio = Boolean(project.meta?.hasAudio);

  const filterParts = [];
  const concatInputs = [];

  clips.forEach((clip, idx) => {
    const start = Math.max(0, Number(clip.start));
    const end = Math.min(project.meta.duration, Number(clip.end));
    const segDur = Math.max(0.2, end - start);

    let vChain = `[0:v]trim=start=${start.toFixed(3)}:end=${end.toFixed(3)},setpts=PTS-STARTPTS,${scaleFilter},format=yuv420p`;
    if (fadeDur > 0 && segDur > fadeDur * 2.5) {
      const fadeOutStart = Math.max(0, segDur - fadeDur);
      if (idx > 0) vChain += `,fade=t=in:st=0:d=${fadeDur}`;
      if (idx < clips.length - 1) vChain += `,fade=t=out:st=${fadeOutStart.toFixed(3)}:d=${fadeDur}`;
    }
    vChain += `[v${idx}]`;
    filterParts.push(vChain);

    if (hasAudio) {
      let aChain = `[0:a]atrim=start=${start.toFixed(3)}:end=${end.toFixed(3)},asetpts=PTS-STARTPTS`;
      if (fadeDur > 0 && segDur > fadeDur * 2.5) {
        const fadeOutStart = Math.max(0, segDur - fadeDur);
        if (idx > 0) aChain += `,afade=t=in:st=0:d=${fadeDur}`;
        if (idx < clips.length - 1) aChain += `,afade=t=out:st=${fadeOutStart.toFixed(3)}:d=${fadeDur}`;
      }
      aChain += `[a${idx}]`;
      filterParts.push(aChain);
      concatInputs.push(`[v${idx}][a${idx}]`);
    } else {
      concatInputs.push(`[v${idx}]`);
    }
  });

  if (hasAudio) {
    filterParts.push(`${concatInputs.join('')}concat=n=${clips.length}:v=1:a=1[vout][aout]`);
  } else {
    filterParts.push(`${concatInputs.join('')}concat=n=${clips.length}:v=1:a=0[vout]`);
  }

  const args = [
    '-y',
    '-i', project.videoPath,
    '-filter_complex', filterParts.join(';'),
    '-map', '[vout]',
  ];

  if (hasAudio) {
    args.push('-map', '[aout]', '-c:a', 'aac', '-b:a', '160k');
  } else {
    args.push('-an');
  }

  args.push(
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-crf', crf,
    '-movflags', '+faststart',
    '-progress', 'pipe:1',
    outPath,
  );

  onProgress({ stage: 'exporting', percent: 5, message: `正在渲染 ${clips.length} 段精彩剪辑...` });

  await runCommand('ffmpeg', args, {
    onStdoutLine: (line) => {
      if (line.startsWith('out_time_us=')) {
        const us = Number(line.split('=')[1] || 0);
        const sec = us / 1_000_000;
        const pct = Math.min(98, Math.max(5, Math.round((sec / Math.max(0.5, totalOutDuration)) * 95)));
        onProgress({
          stage: 'exporting',
          percent: pct,
          message: `正在编码导出成片 ${pct}% (${sec.toFixed(1)}s / ${totalOutDuration.toFixed(1)}s)`,
        });
      }
    },
  });

  const stat = fs.statSync(outPath);
  return {
    filename: path.basename(outPath),
    size: stat.size,
    duration: Math.round(totalOutDuration * 10) / 10,
    clipCount: clips.length,
  };
}
