import { TimelineView } from './timeline.js';

const state = {
  projects: [],
  currentProject: null,
  clips: [],
  selectedClipId: null,
  playMode: 'source', // 'source' | 'reel'
  reelIndex: 0,
  markIn: null,
  isBusy: false,
};

const els = {
  urlImportForm: document.getElementById('urlImportForm'),
  videoUrlInput: document.getElementById('videoUrlInput'),
  importUrlBtn: document.getElementById('importUrlBtn'),
  localFileInput: document.getElementById('localFileInput'),
  demoBtn: document.getElementById('demoBtn'),
  emptyDemoBtn: document.getElementById('emptyDemoBtn'),
  projectSelect: document.getElementById('projectSelect'),
  durationPill: document.getElementById('durationPill'),
  totalDurationText: document.getElementById('totalDurationText'),
  topExportBtn: document.getElementById('topExportBtn'),

  taskBanner: document.getElementById('taskBanner'),
  taskMessage: document.getElementById('taskMessage'),
  taskPercent: document.getElementById('taskPercent'),
  taskProgressBar: document.getElementById('taskProgressBar'),

  videoPlayer: document.getElementById('videoPlayer'),
  emptyState: document.getElementById('emptyState'),
  previewModeBadge: document.getElementById('previewModeBadge'),
  previewClipLabel: document.getElementById('previewClipLabel'),

  stepBackBtn: document.getElementById('stepBackBtn'),
  playPauseBtn: document.getElementById('playPauseBtn'),
  stepFwdBtn: document.getElementById('stepFwdBtn'),
  currentTimeText: document.getElementById('currentTimeText'),
  videoDurationText: document.getElementById('videoDurationText'),
  modeSourceBtn: document.getElementById('modeSourceBtn'),
  modeReelBtn: document.getElementById('modeReelBtn'),
  markInBtn: document.getElementById('markInBtn'),
  markOutBtn: document.getElementById('markOutBtn'),
  addRangeBtn: document.getElementById('addRangeBtn'),

  clipsCountBadge: document.getElementById('clipsCountBadge'),
  highlightsCountBadge: document.getElementById('highlightsCountBadge'),
  exportsCountBadge: document.getElementById('exportsCountBadge'),

  applyMultiBtn: document.getElementById('applyMultiBtn'),
  applySingleBtn: document.getElementById('applySingleBtn'),
  fit60Btn: document.getElementById('fit60Btn'),
  clearClipsBtn: document.getElementById('clearClipsBtn'),
  clipList: document.getElementById('clipList'),
  highlightList: document.getElementById('highlightList'),

  exportQuality: document.getElementById('exportQuality'),
  exportTransition: document.getElementById('exportTransition'),
  exportBtn: document.getElementById('exportBtn'),
  exportPreviewBox: document.getElementById('exportPreviewBox'),
  exportPreviewTitle: document.getElementById('exportPreviewTitle'),
  exportDownloadLink: document.getElementById('exportDownloadLink'),
  exportPreviewVideo: document.getElementById('exportPreviewVideo'),
  exportHistoryList: document.getElementById('exportHistoryList'),

  projectTitleText: document.getElementById('projectTitleText'),
  projectMetaText: document.getElementById('projectMetaText'),
  zoomSlider: document.getElementById('zoomSlider'),
  zoomValue: document.getElementById('zoomValue'),
  timelineScroll: document.getElementById('timelineScroll'),
  timelineCanvas: document.getElementById('timelineCanvas'),
  toastContainer: document.getElementById('toastContainer'),
};

function fmtTime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const m = Math.floor(s / 60);
  const rem = s - m * 60;
  return `${String(m).padStart(2, '0')}:${rem < 10 ? '0' : ''}${rem.toFixed(1)}`;
}

function parseTimeStr(str) {
  const clean = String(str || '').trim();
  if (/^\d+(\.\d+)?$/.test(clean)) return parseFloat(clean);
  const parts = clean.split(':').map(Number);
  if (parts.length === 2 && parts.every(Number.isFinite)) {
    return parts[0] * 60 + parts[1];
  }
  return NaN;
}

function fmtSize(bytes) {
  if (!bytes) return '0 MB';
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;
}

function showToast(msg, isError = false) {
  const cleanMsg = String(msg || '').replace(/\s+/g, ' ').trim();
  const shortMsg = cleanMsg.length > 160 ? `${cleanMsg.slice(0, 157)}...` : cleanMsg;
  const div = document.createElement('div');
  div.className = `toast${isError ? ' error' : ''}`;
  div.textContent = shortMsg;
  els.toastContainer.appendChild(div);
  setTimeout(() => div.remove(), isError ? 5000 : 3400);
}

// 初始化 Canvas 时间轴
const timeline = new TimelineView(els.timelineCanvas, els.timelineScroll, {
  onSeek(sec) {
    if (!state.currentProject) return;
    els.videoPlayer.currentTime = sec;
    timeline.setCurrentTime(sec);
    els.currentTimeText.textContent = fmtTime(sec);
  },
  onSelectClip(clipId) {
    state.selectedClipId = clipId;
    timeline.setClips(state.clips, state.selectedClipId);
    renderClipList();
  },
  onUpdateClip(clipId, start, end) {
    const clip = state.clips.find((c) => c.id === clipId);
    if (!clip) return;
    clip.start = start;
    clip.end = end;
    timeline.setClips(state.clips, state.selectedClipId);
    renderClipList();
    updateDurationSummary();
  },
});

// 监听任务 SSE 进度
function trackTask(taskId, onDone) {
  state.isBusy = true;
  els.taskBanner.classList.remove('hidden');
  els.taskMessage.textContent = '正在准备任务...';
  els.taskPercent.textContent = '0%';
  els.taskProgressBar.style.width = '0%';

  const es = new EventSource(`/api/tasks/${taskId}/events`);
  es.onmessage = (ev) => {
    const data = JSON.parse(ev.data);
    els.taskMessage.textContent = data.message || '处理中...';
    els.taskPercent.textContent = `${data.percent || 0}%`;
    els.taskProgressBar.style.width = `${data.percent || 0}%`;

    if (data.status === 'done') {
      es.close();
      state.isBusy = false;
      setTimeout(() => els.taskBanner.classList.add('hidden'), 600);
      onDone?.(data.result);
    } else if (data.status === 'error') {
      es.close();
      state.isBusy = false;
      els.taskBanner.classList.add('hidden');
      showToast(data.error || '处理失败', true);
    }
  };
  es.onerror = () => {
    es.close();
    state.isBusy = false;
    els.taskBanner.classList.add('hidden');
  };
}

// 刷新历史项目下拉框
async function refreshProjects(selectId = null) {
  const res = await fetch('/api/projects');
  const data = await res.json();
  state.projects = data.projects || [];

  els.projectSelect.innerHTML = '';
  if (state.projects.length === 0) {
    els.projectSelect.innerHTML = '<option value="">历史项目 (0)</option>';
    return;
  }

  for (const p of state.projects) {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = `${p.title} (${fmtTime(p.meta?.duration || 0)})`;
    els.projectSelect.appendChild(opt);
  }

  const targetId = selectId || state.currentProject?.id || state.projects[0].id;
  if (targetId) {
    els.projectSelect.value = targetId;
  }
}

// 加载指定项目到工作台
async function loadProject(projectId) {
  const res = await fetch(`/api/projects/${projectId}`);
  if (!res.ok) {
    showToast('无法加载该项目', true);
    return;
  }
  const { project } = await res.json();
  state.currentProject = project;
  state.markIn = null;
  state.playMode = 'source';
  updatePlayModeUI();

  // 加载视频
  els.emptyState.classList.add('hidden');
  els.videoPlayer.classList.remove('hidden');
  els.videoPlayer.src = `/api/media/${project.id}/video`;
  els.videoPlayer.load();

  // 更新元信息
  els.projectTitleText.textContent = project.title;
  els.projectMetaText.textContent = `${project.meta.width}×${project.meta.height} · ${project.meta.fps}fps · ${fmtTime(project.meta.duration)}`;
  els.projectMetaText.classList.remove('hidden');
  els.videoDurationText.textContent = fmtTime(project.meta.duration);

  // 启用控件
  [
    els.stepBackBtn, els.playPauseBtn, els.stepFwdBtn,
    els.markInBtn, els.markOutBtn, els.addRangeBtn,
    els.applyMultiBtn, els.applySingleBtn, els.fit60Btn, els.clearClipsBtn,
    els.zoomSlider,
  ].forEach((el) => (el.disabled = false));

  // 默认自动填入「多段高光 60s」推荐方案
  const defaultClips = (project.analysis?.multiBest60 || []).map((c, i) => ({
    id: `clip_${Date.now()}_${i}`,
    start: c.start,
    end: c.end,
    label: c.label || `高光片段 ${i + 1}`,
    score: c.score || 80,
  }));
  state.clips = defaultClips;
  state.selectedClipId = defaultClips[0]?.id || null;

  timeline.setData({
    duration: project.meta.duration,
    waveform: project.analysis?.waveform || [],
    heatCurve: project.analysis?.heatCurve || [],
    clips: state.clips,
    selectedClipId: state.selectedClipId,
  });

  renderClipList();
  renderHighlights();
  renderExports();
  updateDurationSummary();

  // 定位到第一个高光片段的开头，方便立刻预览
  if (state.clips[0]) {
    els.videoPlayer.addEventListener(
      'loadedmetadata',
      () => {
        els.videoPlayer.currentTime = state.clips[0].start;
        timeline.setCurrentTime(state.clips[0].start);
      },
      { once: true }
    );
  }
}

function getTotalClipsDuration() {
  return state.clips.reduce((sum, c) => sum + Math.max(0, c.end - c.start), 0);
}

function updateDurationSummary() {
  const total = getTotalClipsDuration();
  els.totalDurationText.textContent = `${total.toFixed(1)}s / 60s`;
  els.clipsCountBadge.textContent = String(state.clips.length);

  els.durationPill.classList.remove('state-good', 'state-over');
  if (total >= 55 && total <= 63) {
    els.durationPill.classList.add('state-good');
  } else if (total > 63) {
    els.durationPill.classList.add('state-over');
  }

  const canExport = Boolean(state.currentProject && state.clips.length > 0 && !state.isBusy);
  els.exportBtn.disabled = !canExport;
  els.topExportBtn.disabled = !canExport;
  els.exportBtn.textContent =
    state.clips.length > 1
      ? `拼接 ${state.clips.length} 段并导出 (${total.toFixed(1)}s)`
      : `剪辑并导出 MP4 (${total.toFixed(1)}s)`;
}

function renderClipList() {
  if (!state.currentProject || state.clips.length === 0) {
    els.clipList.innerHTML = '<div class="list-empty">当前轨道为空，可点击上方「多段高光 60s」或在时间轴上添加片段。</div>';
    return;
  }

  els.clipList.innerHTML = '';
  state.clips.forEach((clip, idx) => {
    const item = document.createElement('div');
    item.className = `clip-item${clip.id === state.selectedClipId ? ' selected' : ''}`;
    const dur = Math.max(0, clip.end - clip.start);

    item.innerHTML = `
      <div class="clip-head">
        <span class="clip-index mono">${idx + 1}</span>
        <span class="clip-title">${escapeHtml(clip.label)}</span>
        <span class="clip-dur mono">${dur.toFixed(1)}s</span>
      </div>
      <div class="clip-controls">
        <div class="time-inputs">
          <input class="time-input" data-role="start" value="${fmtTime(clip.start)}" title="入点 (MM:SS.s)" />
          <span>-</span>
          <input class="time-input" data-role="end" value="${fmtTime(clip.end)}" title="出点 (MM:SS.s)" />
        </div>
        <div class="clip-btns">
          <button type="button" class="mini-btn" data-act="play" title="试看此片段">试看</button>
          <button type="button" class="mini-btn" data-act="up" title="上移顺序" ${idx === 0 ? 'disabled' : ''}>↑</button>
          <button type="button" class="mini-btn" data-act="down" title="下移顺序" ${idx === state.clips.length - 1 ? 'disabled' : ''}>↓</button>
          <button type="button" class="mini-btn danger" data-act="del" title="删除片段">×</button>
        </div>
      </div>
    `;

    item.addEventListener('click', (e) => {
      if (e.target.closest('button') || e.target.closest('input')) return;
      state.selectedClipId = clip.id;
      timeline.setClips(state.clips, state.selectedClipId);
      renderClipList();
      els.videoPlayer.currentTime = clip.start;
      timeline.setCurrentTime(clip.start);
    });

    const startInput = item.querySelector('[data-role="start"]');
    const endInput = item.querySelector('[data-role="end"]');
    const commitTime = () => {
      const maxDur = state.currentProject.meta.duration;
      const s = parseTimeStr(startInput.value);
      const e = parseTimeStr(endInput.value);
      if (Number.isFinite(s) && Number.isFinite(e) && e - s >= 0.5) {
        clip.start = Math.max(0, Math.min(maxDur - 0.5, Math.round(s * 10) / 10));
        clip.end = Math.min(maxDur, Math.max(clip.start + 0.5, Math.round(e * 10) / 10));
      }
      timeline.setClips(state.clips, state.selectedClipId);
      renderClipList();
      updateDurationSummary();
    };
    startInput.addEventListener('change', commitTime);
    endInput.addEventListener('change', commitTime);

    item.querySelector('[data-act="play"]').addEventListener('click', () => {
      state.playMode = 'source';
      updatePlayModeUI();
      state.selectedClipId = clip.id;
      timeline.setClips(state.clips, state.selectedClipId);
      renderClipList();
      els.videoPlayer.currentTime = clip.start;
      els.videoPlayer.play();
    });

    item.querySelector('[data-act="up"]').addEventListener('click', () => {
      if (idx <= 0) return;
      [state.clips[idx - 1], state.clips[idx]] = [state.clips[idx], state.clips[idx - 1]];
      timeline.setClips(state.clips, state.selectedClipId);
      renderClipList();
    });

    item.querySelector('[data-act="down"]').addEventListener('click', () => {
      if (idx >= state.clips.length - 1) return;
      [state.clips[idx + 1], state.clips[idx]] = [state.clips[idx], state.clips[idx + 1]];
      timeline.setClips(state.clips, state.selectedClipId);
      renderClipList();
    });

    item.querySelector('[data-act="del"]').addEventListener('click', () => {
      state.clips.splice(idx, 1);
      if (state.selectedClipId === clip.id) {
        state.selectedClipId = state.clips[0]?.id || null;
      }
      timeline.setClips(state.clips, state.selectedClipId);
      renderClipList();
      updateDurationSummary();
    });

    els.clipList.appendChild(item);
  });
}

function renderHighlights() {
  const cands = state.currentProject?.analysis?.candidates || [];
  els.highlightsCountBadge.textContent = String(cands.length);
  if (cands.length === 0) {
    els.highlightList.innerHTML = '<div class="list-empty">暂无高光推荐结果。</div>';
    return;
  }

  els.highlightList.innerHTML = '';
  cands.forEach((c, i) => {
    const div = document.createElement('div');
    div.className = 'hl-item';
    div.innerHTML = `
      <div class="hl-top">
        <span class="hl-label">#${i + 1} ${escapeHtml(c.label)}</span>
        <span class="hl-score mono">热度 ${c.score}</span>
      </div>
      <div class="hl-meter"><div class="hl-meter-fill" style="width:${Math.min(100, c.score)}%"></div></div>
      <div class="hl-bottom">
        <span class="mono">${fmtTime(c.start)} - ${fmtTime(c.end)} (${(c.end - c.start).toFixed(1)}s)</span>
        <div class="clip-btns">
          <button type="button" class="mini-btn" data-act="preview">试看</button>
          <button type="button" class="mini-btn" data-act="add">+ 加入轨道</button>
        </div>
      </div>
    `;

    div.querySelector('[data-act="preview"]').addEventListener('click', () => {
      state.playMode = 'source';
      updatePlayModeUI();
      els.videoPlayer.currentTime = c.start;
      els.videoPlayer.play();
    });

    div.querySelector('[data-act="add"]').addEventListener('click', () => {
      const newClip = {
        id: `clip_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`,
        start: c.start,
        end: c.end,
        label: c.label,
        score: c.score,
      };
      state.clips.push(newClip);
      state.selectedClipId = newClip.id;
      timeline.setClips(state.clips, state.selectedClipId);
      renderClipList();
      updateDurationSummary();
      showToast(`已加入「${c.label}」到剪辑轨`);
    });

    els.highlightList.appendChild(div);
  });
}

function renderExports(previewFile = null) {
  const list = state.currentProject?.exports || [];
  els.exportsCountBadge.textContent = String(list.length);

  if (previewFile) {
    els.exportPreviewBox.classList.remove('hidden');
    els.exportPreviewTitle.textContent = `成片预览 · ${previewFile.duration}s`;
    els.exportPreviewVideo.src = `/api/exports/${previewFile.filename}`;
    els.exportDownloadLink.href = `/api/exports/${previewFile.filename}?download=1`;
  } else if (list.length === 0) {
    els.exportPreviewBox.classList.add('hidden');
  }

  if (list.length === 0) {
    els.exportHistoryList.innerHTML = '<div class="list-empty">导出后的 1 分钟成片会显示在这里，支持直接回放与下载。</div>';
    return;
  }

  els.exportHistoryList.innerHTML = '';
  for (const exp of list) {
    const card = document.createElement('div');
    card.className = 'export-card';
    card.innerHTML = `
      <div class="export-card-top">
        <strong class="mono">${exp.duration}s · ${exp.clipCount} 段拼接</strong>
        <div class="clip-btns">
          <button type="button" class="mini-btn" data-act="watch">回放</button>
          <a class="mini-btn" href="/api/exports/${exp.filename}?download=1" download>下载</a>
        </div>
      </div>
      <div class="export-card-meta mono">${exp.filename} · ${fmtSize(exp.size)}</div>
    `;
    card.querySelector('[data-act="watch"]').addEventListener('click', () => {
      els.exportPreviewBox.classList.remove('hidden');
      els.exportPreviewTitle.textContent = `成片预览 · ${exp.duration}s`;
      els.exportPreviewVideo.src = `/api/exports/${exp.filename}`;
      els.exportDownloadLink.href = `/api/exports/${exp.filename}?download=1`;
      els.exportPreviewVideo.play();
    });
    els.exportHistoryList.appendChild(card);
  }
}

function switchTab(tabName) {
  document.querySelectorAll('.tab-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tabName);
  });
  document.querySelectorAll('.tab-panel').forEach((p) => {
    p.classList.toggle('active', p.id === `tab-${tabName}`);
  });
}

function updatePlayModeUI() {
  const isReel = state.playMode === 'reel';
  els.modeSourceBtn.classList.toggle('active', !isReel);
  els.modeReelBtn.classList.toggle('active', isReel);
  els.previewModeBadge.classList.toggle('hidden', !isReel);
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// ===== 事件绑定 =====

// 1. 链接导入
els.urlImportForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (state.isBusy) return;
  const url = els.videoUrlInput.value.trim();
  if (!url) return;

  try {
    const res = await fetch('/api/projects/import-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '导入失败');

    els.videoUrlInput.value = '';
    trackTask(data.taskId, async (result) => {
      await refreshProjects(result.projectId);
      await loadProject(result.projectId);
      showToast('视频分析完成，已自动推荐 1 分钟高光方案');
    });
  } catch (err) {
    showToast(err.message, true);
  }
});

// 2. 演示素材生成
async function startDemoImport() {
  if (state.isBusy) return;
  try {
    const res = await fetch('/api/projects/import-demo', { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '生成失败');
    trackTask(data.taskId, async (result) => {
      await refreshProjects(result.projectId);
      await loadProject(result.projectId);
      showToast('演示素材已就绪，4 处高潮已自动识别');
    });
  } catch (err) {
    showToast(err.message, true);
  }
}
els.demoBtn.addEventListener('click', startDemoImport);
els.emptyDemoBtn.addEventListener('click', startDemoImport);

// 3. 本地文件导入
els.localFileInput.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file || state.isBusy) return;
  e.target.value = '';

  try {
    els.taskBanner.classList.remove('hidden');
    els.taskMessage.textContent = `正在上传 ${file.name}...`;
    els.taskPercent.textContent = '10%';
    els.taskProgressBar.style.width = '10%';

    const res = await fetch('/api/projects/upload', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-File-Name': encodeURIComponent(file.name),
      },
      body: file,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '上传失败');

    trackTask(data.taskId, async (result) => {
      await refreshProjects(result.projectId);
      await loadProject(result.projectId);
      showToast('本地视频分析完成');
    });
  } catch (err) {
    els.taskBanner.classList.add('hidden');
    showToast(err.message, true);
  }
});

// 4. 切换历史项目
els.projectSelect.addEventListener('change', () => {
  if (els.projectSelect.value) {
    loadProject(els.projectSelect.value);
  }
});

// 5. 播放控制与合集连续试看引擎
function togglePlay() {
  if (!state.currentProject) return;
  if (els.videoPlayer.paused) {
    if (state.playMode === 'reel' && state.clips.length > 0) {
      const c = state.clips[state.reelIndex] || state.clips[0];
      if (els.videoPlayer.currentTime < c.start || els.videoPlayer.currentTime >= c.end) {
        state.reelIndex = 0;
        els.videoPlayer.currentTime = state.clips[0].start;
        els.previewClipLabel.textContent = `片段 1 / ${state.clips.length}`;
      }
    }
    els.videoPlayer.play();
  } else {
    els.videoPlayer.pause();
  }
}

els.playPauseBtn.addEventListener('click', togglePlay);
els.stepBackBtn.addEventListener('click', () => {
  els.videoPlayer.currentTime = Math.max(0, els.videoPlayer.currentTime - 2);
});
els.stepFwdBtn.addEventListener('click', () => {
  els.videoPlayer.currentTime = Math.min(state.currentProject?.meta.duration || 0, els.videoPlayer.currentTime + 2);
});

els.videoPlayer.addEventListener('play', () => {
  els.playPauseBtn.textContent = '❚❚';
});
els.videoPlayer.addEventListener('pause', () => {
  els.playPauseBtn.textContent = '▶';
});

els.videoPlayer.addEventListener('timeupdate', () => {
  const t = els.videoPlayer.currentTime;
  els.currentTimeText.textContent = fmtTime(t);
  timeline.setCurrentTime(t);

  // 合集预览模式：自动无缝跳播下一段
  if (state.playMode === 'reel' && !els.videoPlayer.paused && state.clips.length > 0) {
    const cur = state.clips[state.reelIndex];
    if (!cur) return;
    if (t >= cur.end - 0.06) {
      if (state.reelIndex + 1 < state.clips.length) {
        state.reelIndex += 1;
        const next = state.clips[state.reelIndex];
        state.selectedClipId = next.id;
        els.previewClipLabel.textContent = `片段 ${state.reelIndex + 1} / ${state.clips.length}`;
        els.videoPlayer.currentTime = next.start;
        timeline.setClips(state.clips, state.selectedClipId);
        renderClipList();
      } else {
        els.videoPlayer.pause();
        state.reelIndex = 0;
        showToast('已播完所有选中片段');
      }
    }
  }
});

els.modeSourceBtn.addEventListener('click', () => {
  state.playMode = 'source';
  updatePlayModeUI();
});

els.modeReelBtn.addEventListener('click', () => {
  if (state.clips.length === 0) {
    showToast('请先在轨道中添加至少一个片段', true);
    return;
  }
  state.playMode = 'reel';
  state.reelIndex = 0;
  updatePlayModeUI();
  els.previewClipLabel.textContent = `片段 1 / ${state.clips.length}`;
  els.videoPlayer.currentTime = state.clips[0].start;
  els.videoPlayer.play();
});

// 6. 入点 / 出点 / 手动加片段
els.markInBtn.addEventListener('click', () => {
  if (!state.currentProject) return;
  const t = Math.round(els.videoPlayer.currentTime * 10) / 10;
  const sel = state.clips.find((c) => c.id === state.selectedClipId);
  if (sel && t < sel.end - 0.5) {
    sel.start = t;
    timeline.setClips(state.clips, state.selectedClipId);
    renderClipList();
    updateDurationSummary();
    showToast(`已将选中片段入点设为 ${fmtTime(t)}`);
  } else {
    state.markIn = t;
    showToast(`已记录入点 ${fmtTime(t)}，播放到结束处按 O 或「加片段」`);
  }
});

els.markOutBtn.addEventListener('click', () => {
  if (!state.currentProject) return;
  const t = Math.round(els.videoPlayer.currentTime * 10) / 10;
  const sel = state.clips.find((c) => c.id === state.selectedClipId);
  if (state.markIn !== null && t > state.markIn + 0.5) {
    addCustomClip(state.markIn, t);
    state.markIn = null;
  } else if (sel && t > sel.start + 0.5) {
    sel.end = t;
    timeline.setClips(state.clips, state.selectedClipId);
    renderClipList();
    updateDurationSummary();
    showToast(`已将选中片段出点设为 ${fmtTime(t)}`);
  }
});

function addCustomClip(start, end) {
  const maxDur = state.currentProject.meta.duration;
  const s = Math.max(0, Math.round(start * 10) / 10);
  const e = Math.min(maxDur, Math.round(end * 10) / 10);
  if (e - s < 0.5) return;
  const clip = {
    id: `clip_${Date.now()}_${Math.random().toString(16).slice(2, 5)}`,
    start: s,
    end: e,
    label: `手动片段 ${state.clips.length + 1}`,
    score: 0,
  };
  state.clips.push(clip);
  state.selectedClipId = clip.id;
  timeline.setClips(state.clips, state.selectedClipId);
  renderClipList();
  updateDurationSummary();
  showToast(`已添加片段 ${fmtTime(s)} - ${fmtTime(e)}`);
}

els.addRangeBtn.addEventListener('click', () => {
  if (!state.currentProject) return;
  const cur = els.videoPlayer.currentTime;
  const maxDur = state.currentProject.meta.duration;
  if (state.markIn !== null && cur > state.markIn + 0.5) {
    addCustomClip(state.markIn, cur);
    state.markIn = null;
  } else {
    const end = Math.min(maxDur, cur + 15);
    const start = Math.max(0, end - 15);
    addCustomClip(start, end);
  }
});

// 7. 预设方案与对齐 60s
els.applyMultiBtn.addEventListener('click', () => {
  const multi = state.currentProject?.analysis?.multiBest60 || [];
  state.clips = multi.map((c, i) => ({
    id: `clip_${Date.now()}_${i}`,
    start: c.start,
    end: c.end,
    label: c.label || `高光 ${i + 1}`,
    score: c.score || 80,
  }));
  state.selectedClipId = state.clips[0]?.id || null;
  timeline.setClips(state.clips, state.selectedClipId);
  renderClipList();
  updateDurationSummary();
  showToast('已切换为「多段高光 60s」拼接方案');
});

els.applySingleBtn.addEventListener('click', () => {
  const s = state.currentProject?.analysis?.singleBest60;
  if (!s) return;
  state.clips = [
    {
      id: `clip_${Date.now()}_single`,
      start: s.start,
      end: s.end,
      label: s.label || '连续黄金 60 秒',
      score: s.score || 85,
    },
  ];
  state.selectedClipId = state.clips[0].id;
  timeline.setClips(state.clips, state.selectedClipId);
  renderClipList();
  updateDurationSummary();
  els.videoPlayer.currentTime = s.start;
  showToast('已定位全片连续最高能 60 秒区间');
});

els.fit60Btn.addEventListener('click', () => {
  if (!state.currentProject || state.clips.length === 0) return;
  const target = Math.min(60, state.currentProject.meta.duration);
  const total = getTotalClipsDuration();
  if (total <= 0) return;
  const ratio = target / total;
  const maxDur = state.currentProject.meta.duration;

  state.clips.forEach((c) => {
    const mid = (c.start + c.end) / 2;
    const newLen = Math.max(2, (c.end - c.start) * ratio);
    let ns = mid - newLen / 2;
    let ne = mid + newLen / 2;
    if (ns < 0) {
      ne = Math.min(maxDur, ne - ns);
      ns = 0;
    }
    if (ne > maxDur) {
      ns = Math.max(0, ns - (ne - maxDur));
      ne = maxDur;
    }
    c.start = Math.round(ns * 10) / 10;
    c.end = Math.round(ne * 10) / 10;
  });

  timeline.setClips(state.clips, state.selectedClipId);
  renderClipList();
  updateDurationSummary();
  showToast(`已将 ${state.clips.length} 段片段精准均衡至 ${getTotalClipsDuration().toFixed(1)} 秒`);
});

els.clearClipsBtn.addEventListener('click', () => {
  state.clips = [];
  state.selectedClipId = null;
  timeline.setClips(state.clips, null);
  renderClipList();
  updateDurationSummary();
});

// 8. 导出 MP4
async function startExport() {
  if (!state.currentProject || state.clips.length === 0 || state.isBusy) return;
  try {
    const res = await fetch(`/api/projects/${state.currentProject.id}/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clips: state.clips.map((c) => ({ start: c.start, end: c.end, label: c.label })),
        options: {
          quality: els.exportQuality.value,
          transition: els.exportTransition.value,
        },
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '导出任务启动失败');

    trackTask(data.taskId, async (result) => {
      const pRes = await fetch(`/api/projects/${state.currentProject.id}`);
      if (pRes.ok) {
        const pData = await pRes.json();
        state.currentProject = pData.project;
      }
      renderExports(result);
      switchTab('exports');
      showToast(`导出成功！成片时长 ${result.duration} 秒`);
    });
  } catch (err) {
    showToast(err.message, true);
  }
}
els.exportBtn.addEventListener('click', startExport);
els.topExportBtn.addEventListener('click', startExport);

// 9. 右侧标签页与时间轴缩放
document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

els.zoomSlider.addEventListener('input', () => {
  const val = parseFloat(els.zoomSlider.value);
  els.zoomValue.textContent = `${val.toFixed(1)}x`;
  timeline.setZoom(val);
});

// 10. 专业剪辑快捷键
window.addEventListener('keydown', (e) => {
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
  if (!state.currentProject) return;

  if (e.code === 'Space') {
    e.preventDefault();
    togglePlay();
  } else if (e.key === 'ArrowLeft') {
    e.preventDefault();
    els.videoPlayer.currentTime = Math.max(0, els.videoPlayer.currentTime - 1);
  } else if (e.key === 'ArrowRight') {
    e.preventDefault();
    els.videoPlayer.currentTime = Math.min(state.currentProject.meta.duration, els.videoPlayer.currentTime + 1);
  } else if (e.key.toLowerCase() === 'i') {
    els.markInBtn.click();
  } else if (e.key.toLowerCase() === 'o') {
    els.markOutBtn.click();
  } else if (e.key.toLowerCase() === 'a') {
    els.addRangeBtn.click();
  }
});

// 启动时加载运行配置与已有历史项目
(async function init() {
  try {
    const cfgRes = await fetch('/api/config');
    if (cfgRes.ok) {
      const cfg = await cfgRes.json();
      const ghLink = document.getElementById('githubStarLink');
      const demoBanner = document.getElementById('demoBanner');
      if (ghLink && cfg.githubUrl) ghLink.href = cfg.githubUrl;
      if (demoBanner && cfg.demoMode) {
        demoBanner.classList.remove('hidden');
        const link = demoBanner.querySelector('a');
        if (link && cfg.githubUrl) link.href = cfg.githubUrl;
      }
    }
  } catch {
    // 忽略配置获取异常
  }

  await refreshProjects();
  if (state.projects.length > 0) {
    await loadProject(state.projects[0].id);
  }
})();
