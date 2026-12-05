/* NetPulse · 测速面板 + 使用场景评分
   数据源：Cloudflare Speed（__down / __up，均开放 CORS），走浏览器链路。
   仅在本机页面里发起请求，不上报任何结果。 */
(() => {
  const CF = 'https://speed.cloudflare.com';
  const $ = (s) => document.querySelector(s);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const mb = (bytes) => (bytes / 1048576).toFixed(1);

  const sp = {
    running: false,
    idle: [],
    lat: [],
    dl: null,
    ul: null,
    dlLat: [],
    ulLat: [],
    usedBytes: 0,
    t0: 0,
  };

  /* ---------------- 仪表盘 ---------------- */
  const G = { cx: 150, cy: 150, r: 105 };
  const TICKS = [0, 5, 10, 50, 100, 250, 500, 1000]; // 沿弧等距排布

  function initGauge() {
    const g = $('#gaugeTicks');
    if (!g) return;
    const n = TICKS.length;
    const parts = [];
    TICKS.forEach((v, i) => {
      const t = i / (n - 1);
      const a = Math.PI * (1 - t);
      const lx = G.cx + (G.r + 21) * Math.cos(a);
      const ly = G.cy - (G.r + 21) * Math.sin(a);
      parts.push(`<text x="${lx.toFixed(1)}" y="${(ly + 4).toFixed(1)}" fill="#93a1b6" font-size="11" text-anchor="middle">${v}</text>`);
    });
    g.innerHTML = parts.join('');
  }

  // 刻度等距 → 速度按分段线性映射到弧长
  function gaugeFrac(v) {
    const n = TICKS.length;
    if (v == null || v <= 0) return 0;
    for (let i = 1; i < n; i++) {
      if (v <= TICKS[i]) {
        const lo = TICKS[i - 1];
        const hi = TICKS[i];
        return (i - 1 + (v - lo) / (hi - lo)) / (n - 1);
      }
    }
    return 1;
  }

  function setGauge(v) {
    const fill = $('#gaugeFill');
    const val = $('#gaugeVal');
    const ends = $('#gaugeEnds');
    if (!fill || !val) return;
    if (v == null) {
      fill.style.strokeDashoffset = '100';
      val.textContent = '0';
      val.classList.remove('dimv');
      if (ends) ends.style.display = '';
      return;
    }
    const t = gaugeFrac(v);
    fill.style.strokeDashoffset = String(100 - t * 100);
    // 小数位随量级变化（<10 两位、<100 一位），数字感更"活"
    val.textContent = v < 0.05 ? '0' : v >= 100 ? String(Math.round(v)) : v >= 10 ? v.toFixed(1) : v.toFixed(2);
    val.classList.remove('dimv');
    if (ends) ends.style.display = 'none';
  }

  /* ---------------- 图表 ---------------- */
  function prep(canvas) {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth || 320;
    const h = canvas.clientHeight || 104;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return { ctx, w, h };
  }

  function baseLine(ctx, w, h) {
    ctx.strokeStyle = '#eef2f8';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h - 1);
    ctx.lineTo(w, h - 1);
    ctx.stroke();
  }

  function drawSpeed(el, samples, color, fillColor) {
    if (!el) return;
    const { ctx, w, h } = prep(el);
    baseLine(ctx, w, h);
    if (!samples || samples.length < 2) return;

    const tMin = samples[0].t;
    const tMax = Math.max(tMin + 1, samples[samples.length - 1].t);
    const vMax = Math.max(...samples.map((s) => s.v)) * 1.15 || 1;
    const px = (t) => ((t - tMin) / (tMax - tMin)) * (w - 2) + 1;
    const py = (v) => h - 3 - (v / vMax) * (h - 12);

    ctx.beginPath();
    samples.forEach((s, i) => (i ? ctx.lineTo(px(s.t), py(s.v)) : ctx.moveTo(px(s.t), py(s.v))));
    ctx.lineTo(px(tMax), h - 3);
    ctx.lineTo(px(samples[0].t), h - 3);
    ctx.closePath();
    ctx.fillStyle = fillColor;
    ctx.fill();

    ctx.beginPath();
    samples.forEach((s, i) => (i ? ctx.lineTo(px(s.t), py(s.v)) : ctx.moveTo(px(s.t), py(s.v))));
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.8;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }

  function drawDots(el, samples, color) {
    if (!el) return;
    const { ctx, w, h } = prep(el);
    baseLine(ctx, w, h);
    if (!samples || !samples.length) return;

    const tMin = samples[0].t;
    const tMax = Math.max(tMin + 1, samples[samples.length - 1].t);
    const vMax = Math.max(...samples.map((s) => s.v)) * 1.2 || 1;
    ctx.fillStyle = color;
    for (const s of samples) {
      const x = ((s.t - tMin) / (tMax - tMin)) * (w - 6) + 3;
      const y = h - 4 - Math.pow(s.v / vMax, 0.55) * (h - 16);
      ctx.beginPath();
      ctx.arc(x, y, 2.1, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /* ---------------- 探测小工具 ---------------- */
  // 测速源预检：确认真能拿到字节，再开始正式测速；拿不到就直接说清原因
  async function sourceProbe() {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 9000);
    const t0 = performance.now();
    try {
      const res = await fetch(`${CF}/__down?bytes=262144&r=${Math.random()}`, {
        signal: ctrl.signal,
        cache: 'no-store',
      });
      if (!res.ok) return { ok: false, err: `HTTP ${res.status}` };
      const buf = await res.arrayBuffer();
      if (!buf.byteLength) return { ok: false, err: '返回 0 字节' };
      return { ok: true, ms: performance.now() - t0, bytes: buf.byteLength };
    } catch (e) {
      const name = e && e.name === 'AbortError' ? '超时（9s）' : (e && e.name) || '网络错误';
      return { ok: false, err: name };
    } finally {
      clearTimeout(timer);
    }
  }

  async function pingOnce() {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    const t0 = performance.now();
    try {
      const res = await fetch(`${CF}/__down?bytes=0&r=${Math.random()}`, {
        signal: ctrl.signal,
        cache: 'no-store',
      });
      await res.arrayBuffer();
      return performance.now() - t0;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  const median = (arr) => {
    if (!arr.length) return null;
    const s = [...arr].sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };

  const jitterOf = (arr) => {
    if (arr.length < 2) return null;
    const d = [];
    for (let i = 1; i < arr.length; i++) d.push(Math.abs(arr[i] - arr[i - 1]));
    return median(d);
  };

  const SAMPLE_MS = 1000; // 空载/满载延迟采样间隔
  const LIVE_MS = 250;    // 速度实时刷新间隔（对齐参考站，250ms 跳一次）
  const WINDOW_MS = 1500; // 瞬时速度用最近 1.5s 的滑动窗口算，避免数字乱跳

  let latSampling = false;
  let latPhase = 'idle';

  // 延迟散点只画空载那 20 个点（满载期间的延迟只汇总成指标，不上图）
  const plottedLat = () => sp.lat.filter((s) => s.phase === 'idle');

  function pushLat(v) {
    if (v == null) return;
    sp.lat.push({ t: performance.now() - sp.t0, v, phase: latPhase });
    if (latPhase !== 'idle') return;
    const pts = plottedLat();
    drawDots($('#chartLat'), pts, '#e08a12');
    if (pts.length) setPeak('peakLat', Math.max(...pts.map((s) => s.v)), 0);
  }

  function startLatSampler() {
    latSampling = true;
    (async () => {
      let last = performance.now();
      while (latSampling) {
        const gap = performance.now() - last;
        if (gap < SAMPLE_MS) await sleep(SAMPLE_MS - gap);
        if (!latSampling) break;
        last = performance.now();
        pushLat(await pingOnce());
      }
    })();
  }

  // 与 jichangshice 一致的做法：
  //   1) 真正传完所选数据量（不是按时间截断）；
  //   2) 下载/上传都走多连接并发，先把链路上限压满；
  //   3) 平均速度丢掉开头 2s 爬坡段，只算稳态；
  //   4) 空载延迟测 20 次取中位数，抖动取相邻差值中位数。
  const STREAMS_DL = 4;
  const STREAMS_UL = 3;
  const CHUNK_DL = 10 * 1048576; // 每路每次请求 10 MB，和参考站一致
  const CHUNK_UL = 1 * 1048576;  // 上传每次 1 MB
  const PHASE_MS = 20000;        // 下载/上传各自最多 20 秒（参考站是 `c=2e4` 的硬截断）
  const RAMP_MS = 2000;
  const SAFETY_MS = 150000; // 极端慢链路的安全上限

  // 只保留爬坡期之后的采样点做平均
  function steadyAvg(samples, skipMs) {
    const arr = samples.filter((s) => s.t >= skipMs);
    if (!arr.length) return null;
    return arr.reduce((a, b) => a + b.v, 0) / arr.length;
  }

  // 最终成绩：用「爬坡结束时的字节 → 结束时的字节」直接算平均，比平均瞬时值更稳
  function steadyMbps(samples, skipMs) {
    const arr = samples.filter((s) => s.t >= skipMs && s.b != null);
    if (arr.length < 2) return null;
    const first = arr[0];
    const last = arr[arr.length - 1];
    const sec = (last.t - first.t) / 1000;
    if (sec <= 0 || last.b <= first.b) return null;
    return ((last.b - first.b) * 8) / sec / 1e6;
  }

  async function runDownload(sizeMB, hooks) {
    const cap = sizeMB * 1048576;
    const t0 = performance.now();
    const ac = new AbortController();
    // 到量或到 20 秒，先到者停（参考站就是这么截断的）
    const timer = setTimeout(() => ac.abort(), Math.min(SAFETY_MS, PHASE_MS));
    const samples = [];
    const win = [];
    let bytes = 0;

    // 与参考站同一套口径：每 250ms 定时采样一次（不管这 250ms 里有没有新数据），
    // 用「最近 1.5s 内传输字节/耗时」算瞬时速度，图表和数字才不会因为数据到达不均匀而塌成 0。
    const sample = () => {
      const now = performance.now();
      win.push([now, bytes]);
      while (win.length > 1 && now - win[0][0] > WINDOW_MS) win.shift();
      const [wT, wB] = win[0];
      const span = Math.max((now - wT) / 1000, 0.25);
      const inst = ((bytes - wB) * 8) / span / 1e6;
      samples.push({ t: now - t0, v: inst, b: bytes });
      hooks.onSample(inst, samples, bytes, inst);
      // 进度取「字节进度」和「时间进度」的较大者，和参考站一样不会卡住
      hooks.onPct(Math.min(1, Math.max(bytes / cap, (now - t0) / PHASE_MS)));
    };

    const tick = setInterval(sample, LIVE_MS);

    const worker = async () => {
      // 分块轮询：每路一次只请求 10 MB，传完立刻接着请求下一块，
      // 6 路就不会出现「有的路早传完、剩下的慢慢磨尾巴」的空转。
      try {
        while (bytes < cap) {
          const want = Math.ceil(Math.min(CHUNK_DL, cap - bytes));
          if (want <= 0) break;
          const res = await fetch(`${CF}/__down?bytes=${want}&r=${Math.random()}`, {
            cache: 'no-store',
            signal: ac.signal,
          });
          if (!res.ok || !res.body) return;
          const reader = res.body.getReader();
          while (true) {
            const chunk = await reader.read();
            if (chunk.done) break;
            bytes += chunk.value.length;
            if (bytes >= cap) { try { ac.abort(); } catch {} break; }
          }
        }
      } catch {
        /* 安全上限触发或页面切换，属正常结束 */
      }
    };

    await Promise.all(Array.from({ length: STREAMS_DL }, worker));
    clearTimeout(timer);
    clearInterval(tick);
    sample();
    const dur = Math.max(0.05, (performance.now() - t0) / 1000);
    const steady = steadyMbps(samples, RAMP_MS);
    const mbps = steady || steadyAvg(samples, RAMP_MS) || (bytes * 8) / dur / 1e6;
    return { mbps, samples, bytes, dur, peak: Math.max(mbps, ...samples.map((s) => s.v)) };
  }

  function makePart(size) {
    const buf = new Uint8Array(size);
    for (let i = 0; i < size; i += 4096) buf[i] = (i * 7) & 255;
    return new Blob([buf], { type: 'application/octet-stream' });
  }

  function runUpload(sizeMB, hooks) {
    return new Promise((resolve) => {
      const cap = sizeMB * 1048576;
      const t0 = performance.now();
      const samples = [];
      const win = [];
      const cache = new Map();
      const active = [];
      let loaded = 0;
      let settled = false;

      const blobOf = (n) => {
        let b = cache.get(n);
        if (!b) {
          b = makePart(n);
          cache.set(n, b);
        }
        return b;
      };

      const sample = () => {
        const now = performance.now();
        win.push([now, loaded]);
        while (win.length > 1 && now - win[0][0] > WINDOW_MS) win.shift();
        const [wT, wB] = win[0];
        const span = Math.max((now - wT) / 1000, 0.25);
        const inst = ((loaded - wB) * 8) / span / 1e6;
        samples.push({ t: now - t0, v: inst, b: loaded });
        hooks.onSample(inst, samples, loaded, inst);
        hooks.onPct(Math.min(1, Math.max(loaded / cap, (now - t0) / PHASE_MS)));
      };

      const tick = setInterval(sample, LIVE_MS);

      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(safety);
        clearInterval(tick);
        sample();
        const dur = Math.max(0.05, (performance.now() - t0) / 1000);
        const steady = steadyMbps(samples, RAMP_MS);
        resolve({
          mbps: steady || steadyAvg(samples, RAMP_MS) || (loaded * 8) / dur / 1e6,
          samples,
          bytes: loaded,
          dur,
          peak: Math.max(...samples.map((s) => s.v), 0),
        });
      };

      const safety = setTimeout(() => {
        active.forEach((x) => { try { x.abort(); } catch {} });
        finish();
      }, Math.min(SAFETY_MS, PHASE_MS));

      // 分块轮询上传：每次 1 MB，传完立刻发下一块；XHR 的 progress 提供块内的细粒度进度
      const chain = () => {
        if (settled) return;
        if (loaded >= cap) {
          if (!active.length) finish();
          return;
        }
        const size = Math.ceil(Math.min(CHUNK_UL, cap - loaded));
        const xhr = new XMLHttpRequest();
        let mine = 0;
        xhr.open('POST', `${CF}/__up?r=${Math.random()}`);
        xhr.setRequestHeader('Content-Type', 'application/octet-stream');
        xhr.upload.onprogress = (e) => {
          loaded += e.loaded - mine;
          mine = e.loaded;
        };
        const done = () => {
          const i = active.indexOf(xhr);
          if (i >= 0) active.splice(i, 1);
          if (settled) return;
          if (loaded >= cap) {
            if (!active.length) finish();
          } else {
            chain();
          }
        };
        xhr.onload = xhr.onerror = xhr.onabort = xhr.ontimeout = done;
        active.push(xhr);
        xhr.send(blobOf(size));
      };

      for (let i = 0; i < STREAMS_UL; i++) chain();
    });
  }

  /* ---------------- 进度 ---------------- */
  function setBar(pct) {
    const bar = $('#spBar');
    if (bar) bar.style.width = Math.max(0, Math.min(100, pct)) + '%';
  }
  function setStage(text) {
    const el = $('#spStage');
    if (el) el.textContent = text;
  }
  function setUsed(bytes) {
    sp.usedBytes = bytes;
    const el = $('#spUsed');
    if (el) el.textContent = `共用 ${mb(bytes)} MB`;
  }

  const syncTotal = () => {
    const dl = Number($('#dlSize').value);
    const ul = Number($('#ulSize').value);
    const el = $('#spTotal');
    if (el) el.textContent = String(dl + ul + 1);
  };

  /* ---------------- 场景评分 ---------------- */
  const GRADE_TEXT = { excellent: '优秀', good: '良好', mid: '一般', poor: '较差' };

  function paintScene(id, grade) {
    const el = $('#' + id);
    if (!el) return;
    if (!grade) {
      el.className = 'none';
      el.textContent = '未测速';
      return;
    }
    el.className = grade;
    el.textContent = GRADE_TEXT[grade];
  }

  function gradeScenes() {
    const lat = sp.idleLat;
    const jit = sp.idleJit;
    const dl = sp.dl ? sp.dl.mbps : null;
    const ul = sp.ul ? sp.ul.mbps : null;

    let web = null;
    if (lat != null) {
      if (dl != null && lat < 150 && dl >= 5) web = 'excellent';
      else if (lat < 300) web = 'good';
      else if (lat < 600) web = 'mid';
      else web = 'poor';
    }
    paintScene('scWeb', web);

    let video = null;
    if (dl != null) video = dl >= 25 ? 'excellent' : dl >= 8 ? 'good' : dl >= 3 ? 'mid' : 'poor';
    paintScene('scVideo', video);

    let meet = null;
    if (lat != null && ul != null) {
      if (lat < 100 && (jit == null || jit < 20) && ul >= 3) meet = 'excellent';
      else if (lat < 200 && ul >= 1.5) meet = 'good';
      else if (lat < 400 && ul >= 1) meet = 'mid';
      else meet = 'poor';
    }
    paintScene('scMeet', meet);

    let game = null;
    if (lat != null) {
      if (lat < 50 && jit != null && jit < 10) game = 'excellent';
      else if (lat < 100 && (jit == null || jit < 20)) game = 'good';
      else if (lat < 150) game = 'mid';
      else game = 'poor';
    }
    paintScene('scGame', game);
  }

  /* ---------------- 主流程 ---------------- */
  function setNum(id, v, digits) {
    const el = $('#' + id);
    if (!el) return;
    if (v == null) {
      el.textContent = '—';
      el.classList.add('dimv');
      return;
    }
    el.textContent = v.toFixed(digits == null ? 1 : digits);
    el.classList.remove('dimv');
  }
  function setPeak(id, v, digits) {
    const el = $('#' + id);
    if (!el) return;
    el.textContent = v == null ? '—' : v.toFixed(digits == null ? 1 : digits);
  }

  async function run() {
    if (sp.running) return;
    sp.running = true;
    const btn = $('#spRun');
    btn.disabled = true;
    btn.textContent = '测速中…';

    sp.t0 = performance.now();
    sp.lat = [];
    sp.dl = null;
    sp.ul = null;
    sp.idleLat = null;
    sp.idleJit = null;

    setBar(0);
    setUsed(0);
    sp.etaPhase = 'idle';
    sp.etaLeft = 0;
    sp.etaLeftMB = 0;
    sp.etaSpeed = 0;
    const etaEl = $('#spEta');
    if (etaEl) etaEl.textContent = '已用 0s';
    const etaTimer = setInterval(() => {
      if (!etaEl) return;
      const used = (performance.now() - sp.t0) / 1000;
      let remain = null;
      if (sp.etaPhase === 'idle') remain = sp.etaLeft * 0.8;
      else if (sp.etaLeftMB > 0) {
        remain = (sp.etaLeftMB * 8) / Math.max(sp.etaSpeed, 0.6);
        // 下载阶段把后面上传那段也预估进去，估算才不会短一截
        if (sp.etaPhase === 'dl' && sp.etaUlMB) {
          const ulSpeed = sp.lastUlMbps || Math.max(sp.etaSpeed * 0.65, 1);
          remain += (sp.etaUlMB * 8) / ulSpeed;
        }
        // 每段最多 20 秒，估算不能超过剩余时间
        if (sp.phaseT0) {
          const phaseLeft = Math.max(0, (PHASE_MS - (performance.now() - sp.phaseT0)) / 1000);
          remain = Math.min(remain, phaseLeft + (sp.etaPhase === 'dl' ? 21 : 0));
        }
      }
      etaEl.textContent = `已用 ${Math.round(used)}s` + (remain != null ? ` · 预计还要 ${Math.max(1, Math.round(remain))}s` : '');
    }, 500);
    ['mDl', 'mUl', 'mLat', 'mJit', 'mDlLat', 'mUlLat'].forEach((id) => setNum(id, null));
    setGauge(null);
    setPeak('peakDl', null);
    setPeak('peakUl', null);
    setPeak('peakLat', null);
    gradeScenes();
    drawSpeed($('#chartDl'), null);
    drawSpeed($('#chartUl'), null);
    drawDots($('#chartLat'), null);
    const warn = $('#spWarn');
    if (warn) { warn.hidden = true; warn.textContent = ''; }

    try {
      // 0. 测速源预检：拿不到字节就别白跑 20 秒，直接把原因说清楚
      setStage('检查测速源 · speed.cloudflare.com');
      const pre = await sourceProbe();
      if (!pre.ok) {
        setStage('测速失败：测速源不可达');
        if (warn) {
          warn.hidden = false;
          warn.textContent = `向 speed.cloudflare.com 请求 256 KB 数据失败（${pre.err}）。常见原因：① 当前代理节点屏蔽或限速了测速域名；② Clash 等规则把 speed.cloudflare.com 走了不通的节点；③ 本地运营商对该域名做了限制。处理办法：在代理规则里把 speed.cloudflare.com 设为 DIRECT 或换一个节点后重试。`;
        }
        return;
      }

      // 1. 空载延迟：空转状态测 21 次，第一次当预热丢掉，其余 20 次取中位数
      setStage('空载延迟 · 采样 20 次');
      latPhase = 'idle';
      const IDLE_N = 20;
      for (let i = 0; i <= IDLE_N; i++) {
        const v = await pingOnce();
        if (i > 0) pushLat(v); // 与参考站一致：首个包（DNS/TLS 冷启动）不上图也不入中位数
        sp.etaLeft = IDLE_N - i;
        setBar((i / IDLE_N) * 10);
        await sleep(140);
      }
      const idleVals = sp.lat.map((s) => s.v);
      sp.idleLat = median(idleVals);
      sp.idleJit = jitterOf(idleVals);
      setNum('mLat', sp.idleLat, 0);
      setNum('mJit', sp.idleJit, 0);

      // 2. 下载：6 路并发传满所选数据量，平均速度剔除前 2 秒爬坡
      const dlMB = Number($('#dlSize').value);
      setStage(`下载测试 · ${dlMB} MB`);
      latPhase = 'down';
      sp.phaseT0 = performance.now();
      sp.etaPhase = 'dl';
      sp.etaLeftMB = dlMB;
      sp.etaSpeed = 0;
      sp.etaUlMB = Number($('#ulSize').value);
      startLatSampler(); // 满载期间每秒测一次延迟
      sp.dl = await runDownload(dlMB, {
        onPct: (p) => setBar(10 + p * 50),
        onSample: (avg, samples, bytes, inst) => {
          setNum('mDl', inst != null ? inst : avg);
          setGauge(inst != null ? inst : avg); // 数字每 250ms 跳一次
          sp.etaLeftMB = Math.max(0, (dlMB * 1048576 - bytes) / 1048576);
          sp.etaSpeed = inst || 0;
          setPeak('peakDl', Math.max(avg, ...samples.map((s) => s.v)));
          drawSpeed($('#chartDl'), samples, '#2f6fe4', 'rgba(47,111,228,0.10)');
          setUsed(bytes);
        },
      });
      setUsed(sp.dl.bytes);
      if (!sp.dl.bytes) throw new Error('下载 0 字节（测速源无响应）');
      setNum('mDl', sp.dl.mbps);
      setGauge(sp.dl.mbps);
      setPeak('peakDl', sp.dl.peak);
      drawSpeed($('#chartDl'), sp.dl.samples, '#2f6fe4', 'rgba(47,111,228,0.10)');
      setNum('mDlLat', median(sp.lat.filter((s) => s.phase === 'down').map((s) => s.v)), 0);

      // 3. 上传：3 路并发传满所选数据量
      const ulMB = Number($('#ulSize').value);
      setStage(`上传测试 · ${ulMB} MB`);
      latPhase = 'up';
      sp.phaseT0 = performance.now();
      sp.etaPhase = 'ul';
      sp.etaLeftMB = ulMB;
      sp.etaSpeed = 0;
      await sleep(300);
      sp.ul = await runUpload(ulMB, {
        onPct: (p) => setBar(60 + p * 40),
        onSample: (avg, samples, bytes, inst) => {
          setNum('mUl', inst != null ? inst : avg);
          setGauge(inst != null ? inst : avg); // 上传阶段仪表盘跟上传速度走
          sp.etaLeftMB = Math.max(0, (ulMB * 1048576 - bytes) / 1048576);
          sp.etaSpeed = inst || 0;
          setPeak('peakUl', Math.max(avg, ...samples.map((s) => s.v)));
          drawSpeed($('#chartUl'), samples, '#12a150', 'rgba(18,161,80,0.10)');
          setUsed((sp.dl ? sp.dl.bytes : 0) + bytes);
        },
      });
      setUsed((sp.dl ? sp.dl.bytes : 0) + sp.ul.bytes);
      sp.lastUlMbps = sp.ul.mbps; // 留给下一次测速预估上传耗时
      setNum('mUl', sp.ul.mbps);
      setPeak('peakUl', sp.ul.peak);
      drawSpeed($('#chartUl'), sp.ul.samples, '#12a150', 'rgba(18,161,80,0.10)');
      setNum('mUlLat', median(sp.lat.filter((s) => s.phase === 'up').map((s) => s.v)), 0);
      setGauge(sp.dl.mbps); // 结束后仪表盘回到下载成绩（和参考站一致）

      setBar(100);
      setStage('测试完成');
      gradeScenes();
    } catch (err) {
      setStage('测速失败：' + (err && err.message ? err.message : '网络异常'));
    } finally {
      latSampling = false;
      sp.running = false;
      clearInterval(etaTimer);
      if (etaEl) {
        const total = Math.round((performance.now() - sp.t0) / 1000);
        etaEl.textContent = `共用时 ${total}s`;
      }
      btn.disabled = false;
      btn.textContent = '重新测速';
    }
  }

  /* ---------------- 初始化 ---------------- */
  function boot() {
    if (!$('#speedBoard')) return;
    initGauge();
    syncTotal();
    $('#dlSize').addEventListener('change', syncTotal);
    $('#ulSize').addEventListener('change', syncTotal);
    $('#spRun').addEventListener('click', run);

    const toggle = $('#ruleToggle');
    const rules = $('#rules');
    toggle.addEventListener('click', () => {
      const open = rules.hidden;
      rules.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      toggle.textContent = (open ? '▾ ' : '▸ ') + '评分规则';
    });

    let rt = 0;
    window.addEventListener('resize', () => {
      clearTimeout(rt);
      rt = setTimeout(() => {
        if (sp.dl) drawSpeed($('#chartDl'), sp.dl.samples, '#2f6fe4', 'rgba(47,111,228,0.10)');
        if (sp.ul) drawSpeed($('#chartUl'), sp.ul.samples, '#12a150', 'rgba(18,161,80,0.10)');
      }, 200);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();






