/**
 * 高精度 Canvas 波形 + 高光热力曲线 + 多片段拖拽修剪时间轴
 */
export class TimelineView {
  constructor(canvas, scrollContainer, callbacks) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.scrollEl = scrollContainer;
    this.cb = callbacks;

    this.duration = 0;
    this.waveform = [];
    this.heatCurve = [];
    this.clips = [];
    this.selectedClipId = null;
    this.currentTime = 0;
    this.zoom = 1;

    this.rulerHeight = 26;
    this.padX = 14;
    this.dragState = null;

    this._bindEvents();
    this.resize();
  }

  setData({ duration, waveform, heatCurve, clips, selectedClipId }) {
    this.duration = duration || 0;
    this.waveform = waveform || [];
    this.heatCurve = heatCurve || [];
    this.clips = clips || [];
    this.selectedClipId = selectedClipId || null;
    this.resize();
    this.render();
  }

  setClips(clips, selectedClipId) {
    this.clips = clips;
    this.selectedClipId = selectedClipId;
    this.render();
  }

  setCurrentTime(t) {
    this.currentTime = t;
    this.render();
  }

  setZoom(zoom) {
    this.zoom = Math.max(1, Math.min(5, zoom));
    this.resize();
    this.render();
  }

  resize() {
    const viewWidth = Math.max(300, this.scrollEl.clientWidth);
    const height = Math.max(140, this.scrollEl.clientHeight);
    const cssWidth = Math.round(viewWidth * this.zoom);
    const dpr = window.devicePixelRatio || 1;

    this.cssWidth = cssWidth;
    this.cssHeight = height;
    this.canvas.style.width = `${cssWidth}px`;
    this.canvas.style.height = `${height}px`;
    this.canvas.width = Math.round(cssWidth * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  timeToX(sec) {
    if (!this.duration) return this.padX;
    const usable = this.cssWidth - this.padX * 2;
    return this.padX + (Math.max(0, Math.min(this.duration, sec)) / this.duration) * usable;
  }

  xToTime(x) {
    if (!this.duration) return 0;
    const usable = this.cssWidth - this.padX * 2;
    const ratio = (x - this.padX) / usable;
    return Math.max(0, Math.min(this.duration, ratio * this.duration));
  }

  _formatTick(sec) {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  _hitTest(x, y) {
    if (!this.duration) return { type: 'none' };
    if (y <= this.rulerHeight) return { type: 'scrub' };

    const handleRadius = 8;
    // 优先检测当前选中片段，再检测其他片段
    const ordered = [...this.clips].sort((a, b) =>
      a.id === this.selectedClipId ? -1 : b.id === this.selectedClipId ? 1 : 0
    );

    for (const clip of ordered) {
      const x1 = this.timeToX(clip.start);
      const x2 = this.timeToX(clip.end);
      if (Math.abs(x - x1) <= handleRadius) {
        return { type: 'resize-start', clip };
      }
      if (Math.abs(x - x2) <= handleRadius) {
        return { type: 'resize-end', clip };
      }
      if (x >= x1 && x <= x2) {
        return { type: 'move', clip, offsetTime: this.xToTime(x) - clip.start };
      }
    }
    return { type: 'scrub' };
  }

  _bindEvents() {
    window.addEventListener('resize', () => {
      this.resize();
      this.render();
    });

    const getLocalPos = (e) => {
      const rect = this.canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };

    this.canvas.addEventListener('mousedown', (e) => {
      if (!this.duration) return;
      const { x, y } = getLocalPos(e);
      const hit = this._hitTest(x, y);

      if (hit.type === 'scrub') {
        this.dragState = { type: 'scrub' };
        this.cb.onSeek?.(this.xToTime(x));
      } else if (hit.type === 'resize-start' || hit.type === 'resize-end' || hit.type === 'move') {
        this.cb.onSelectClip?.(hit.clip.id);
        this.dragState = {
          type: hit.type,
          clipId: hit.clip.id,
          origStart: hit.clip.start,
          origEnd: hit.clip.end,
          offsetTime: hit.offsetTime || 0,
        };
      }
    });

    window.addEventListener('mousemove', (e) => {
      const { x, y } = getLocalPos(e);

      if (!this.dragState) {
        if (!this.duration) return;
        const hit = this._hitTest(x, y);
        if (hit.type === 'resize-start' || hit.type === 'resize-end') {
          this.canvas.style.cursor = 'ew-resize';
        } else if (hit.type === 'move') {
          this.canvas.style.cursor = 'grab';
        } else {
          this.canvas.style.cursor = 'crosshair';
        }
        return;
      }

      const t = this.xToTime(x);
      if (this.dragState.type === 'scrub') {
        this.cb.onSeek?.(t);
        return;
      }

      const clip = this.clips.find((c) => c.id === this.dragState.clipId);
      if (!clip) return;
      const minLen = 1.0;

      if (this.dragState.type === 'resize-start') {
        const newStart = Math.max(0, Math.min(clip.end - minLen, Math.round(t * 10) / 10));
        this.cb.onUpdateClip?.(clip.id, newStart, clip.end);
      } else if (this.dragState.type === 'resize-end') {
        const newEnd = Math.min(this.duration, Math.max(clip.start + minLen, Math.round(t * 10) / 10));
        this.cb.onUpdateClip?.(clip.id, clip.start, newEnd);
      } else if (this.dragState.type === 'move') {
        const len = this.dragState.origEnd - this.dragState.origStart;
        let newStart = Math.round((t - this.dragState.offsetTime) * 10) / 10;
        newStart = Math.max(0, Math.min(this.duration - len, newStart));
        const newEnd = Math.round((newStart + len) * 10) / 10;
        this.cb.onUpdateClip?.(clip.id, newStart, newEnd);
      }
    });

    window.addEventListener('mouseup', () => {
      if (this.dragState) {
        this.dragState = null;
        this.canvas.style.cursor = 'crosshair';
      }
    });
  }

  render() {
    const ctx = this.ctx;
    const w = this.cssWidth;
    const h = this.cssHeight;
    const rulerH = this.rulerHeight;
    const trackTop = rulerH + 6;
    const trackH = h - trackTop - 12;

    ctx.clearRect(0, 0, w, h);

    // 标尺底色
    ctx.fillStyle = '#252321';
    ctx.fillRect(0, 0, w, rulerH);
    ctx.strokeStyle = '#383532';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, rulerH + 0.5);
    ctx.lineTo(w, rulerH + 0.5);
    ctx.stroke();

    if (!this.duration) {
      ctx.fillStyle = '#6c6863';
      ctx.font = '12px -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('导入视频后，将在此显示音频波形、高光热度曲线与可拖拽剪辑轨道', w / 2, h / 2 + 6);
      return;
    }

    // 1. 时间标尺刻度
    const usableW = w - this.padX * 2;
    const pxPerSec = usableW / this.duration;
    let step = 1;
    const candidates = [1, 2, 5, 10, 15, 30, 60, 120, 300];
    for (const s of candidates) {
      if (s * pxPerSec >= 64) {
        step = s;
        break;
      }
    }

    ctx.font = '10.5px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'left';
    for (let sec = 0; sec <= this.duration; sec += step) {
      const x = Math.round(this.timeToX(sec)) + 0.5;
      ctx.strokeStyle = '#47433f';
      ctx.beginPath();
      ctx.moveTo(x, rulerH - 8);
      ctx.lineTo(x, rulerH);
      ctx.stroke();

      ctx.fillStyle = '#9c968e';
      if (x + 38 < w) {
        ctx.fillText(this._formatTick(sec), x + 4, rulerH - 9);
      }

      // 细网格竖线
      ctx.strokeStyle = 'rgba(255,255,255,0.035)';
      ctx.beginPath();
      ctx.moveTo(x, rulerH + 1);
      ctx.lineTo(x, h);
      ctx.stroke();
    }

    // 2. 高光热度曲线（柔和暖橙面积填充 + 描边）
    if (this.heatCurve.length > 1) {
      ctx.beginPath();
      const baseLine = trackTop + trackH;
      ctx.moveTo(this.timeToX(0), baseLine);
      for (let i = 0; i < this.heatCurve.length; i++) {
        const x = this.timeToX(i);
        const norm = Math.max(0, Math.min(1, this.heatCurve[i] / 100));
        const y = baseLine - norm * (trackH * 0.92);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(this.timeToX(this.duration), baseLine);
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, trackTop, 0, baseLine);
      grad.addColorStop(0, 'rgba(235, 118, 62, 0.24)');
      grad.addColorStop(1, 'rgba(235, 118, 62, 0.02)');
      ctx.fillStyle = grad;
      ctx.fill();

      // 曲线顶线
      ctx.beginPath();
      for (let i = 0; i < this.heatCurve.length; i++) {
        const x = this.timeToX(i);
        const norm = Math.max(0, Math.min(1, this.heatCurve[i] / 100));
        const y = baseLine - norm * (trackH * 0.92);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = 'rgba(242, 134, 76, 0.72)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    // 3. 音频波形柱
    if (this.waveform.length > 0) {
      const midY = trackTop + trackH * 0.56;
      const maxBarH = trackH * 0.74;
      const barStep = usableW / this.waveform.length;
      const barW = Math.max(1, Math.min(3, barStep * 0.65));

      ctx.fillStyle = 'rgba(180, 174, 166, 0.36)';
      for (let i = 0; i < this.waveform.length; i++) {
        const amp = Math.max(0.04, this.waveform[i]);
        const bh = amp * maxBarH;
        const x = this.padX + i * barStep;
        ctx.fillRect(x, midY - bh / 2, barW, bh);
      }
    }

    // 4. 已选剪辑片段覆盖框
    this.clips.forEach((clip, idx) => {
      const x1 = this.timeToX(clip.start);
      const x2 = this.timeToX(clip.end);
      const cw = Math.max(6, x2 - x1);
      const isSel = clip.id === this.selectedClipId;

      // 片段半透明高亮区
      ctx.fillStyle = isSel ? 'rgba(235, 118, 62, 0.28)' : 'rgba(235, 118, 62, 0.16)';
      ctx.fillRect(x1, trackTop, cw, trackH);

      // 片段边框
      ctx.strokeStyle = isSel ? '#f4864b' : 'rgba(235, 118, 62, 0.7)';
      ctx.lineWidth = isSel ? 2 : 1;
      ctx.strokeRect(x1 + 0.5, trackTop + 0.5, cw - 1, trackH - 1);

      // 左右拖拽手柄
      const handleW = 5;
      ctx.fillStyle = isSel ? '#f4864b' : '#d67440';
      ctx.fillRect(x1, trackTop, handleW, trackH);
      ctx.fillRect(x2 - handleW, trackTop, handleW, trackH);

      // 顶部编号与时长标签
      const durText = `#${idx + 1} · ${(clip.end - clip.start).toFixed(1)}s`;
      if (cw > 44) {
        ctx.fillStyle = isSel ? '#f4864b' : '#2c2723';
        ctx.fillRect(x1 + handleW + 2, trackTop + 4, Math.min(cw - 14, 74), 18);
        ctx.fillStyle = isSel ? '#1a1613' : '#f0ebe4';
        ctx.font = '600 10.5px ui-monospace, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.fillText(durText, x1 + handleW + 6, trackTop + 16);
      }
    });

    // 5. 垂直播放头
    const px = this.timeToX(this.currentTime);
    ctx.strokeStyle = '#ff6b3d';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, h);
    ctx.stroke();

    // 播放头顶部小倒三角
    ctx.fillStyle = '#ff6b3d';
    ctx.beginPath();
    ctx.moveTo(px - 5, 0);
    ctx.lineTo(px + 5, 0);
    ctx.lineTo(px, 8);
    ctx.closePath();
    ctx.fill();
  }
}
