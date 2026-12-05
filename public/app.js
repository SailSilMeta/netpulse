/* NetPulse · 前端面板逻辑 */
(() => {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const LABEL = { excellent: '优秀', good: '正常', slow: '较慢', bad: '很慢', fail: '超时' };
  const FAIL_TEXT = { timeout: '超时或无法连接', dns: 'DNS 解析失败', refused: '连接被拒绝', reset: '连接被重置', tls: 'TLS 握手失败', proxy: '代理不可用', protocol: '返回内容异常', error: '无法连接' };

  const state = {
    targets: [], groups: [], results: {},
    ip: null, browserIp: undefined,
    running: false, total: 0, doneCount: 0,
    settings: loadSettings(), autoRun: false, autoTimer: null,
    route: (localStorage.getItem('netpulse.route') || 'direct'), localProxy: '',
    ctrl: null, elapsed: null, sortMode: 'default',
  };
  const cards = {};
  let currentRun = 0;

  /* ---------------- 设置 ---------------- */
  function loadSettings() {
    const dft = { probes: 5, timeout: 4500, concurrency: 12, proxy: '' };
    try {
      const raw = JSON.parse(localStorage.getItem('netpulse.settings') || '{}');
      return { ...dft, ...raw };
    } catch { return dft; }
  }
  function saveSettings() {
    state.settings = {
      probes: parseInt($('#setProbes').value, 10) || 5,
      timeout: Math.min(15000, Math.max(1000, parseInt($('#setTimeout').value, 10) || 4500)),
      concurrency: Math.min(24, Math.max(1, parseInt($('#setConcurrency').value, 10) || 12)),
      proxy: ($('#setProxy').value || '').trim(),
    };
    try { localStorage.setItem('netpulse.settings', JSON.stringify(state.settings)); } catch {}
    refreshSettingsInputs();
  }
  function refreshSettingsInputs() {
    $('#setProbes').value = String(state.settings.probes);
    $('#setTimeout').value = state.settings.timeout;
    $('#setConcurrency').value = state.settings.concurrency;
    $('#setProxy').value = state.settings.proxy;
  }

  // 本地国旗 SVG（Windows 无法渲染国旗 emoji，改为离线图标）
  const flagImg = (code, cls) => {
    const c = String(code || '').toLowerCase();
    if (!/^[a-z]{2}$/.test(c)) return '';
    return `<img class="flag${cls ? ' ' + cls : ''}" src="/flags/${c}.svg" alt="" onerror="this.remove()">`;
  };

  // 少数数据源只给国家名，补一层名字到代码的兜底
  const NAME2CODE = {
    China: 'CN', 'Hong Kong': 'HK', Taiwan: 'TW', Macau: 'MO', 'United States': 'US',
    'United Kingdom': 'GB', Japan: 'JP', 'South Korea': 'KR', Korea: 'KR', Singapore: 'SG',
    Germany: 'DE', France: 'FR', Netherlands: 'NL', Canada: 'CA', Australia: 'AU', Russia: 'RU',
    India: 'IN', Brazil: 'BR', Switzerland: 'CH', Sweden: 'SE', Finland: 'FI', Norway: 'NO',
    Poland: 'PL', Turkey: 'TR', Thailand: 'TH', Vietnam: 'VN', Malaysia: 'MY', Indonesia: 'ID',
    Philippines: 'PH', 'United Arab Emirates': 'AE', 'Saudi Arabia': 'SA', Israel: 'IL',
    'South Africa': 'ZA', Mexico: 'MX', Argentina: 'AR', Chile: 'CL', Spain: 'ES', Italy: 'IT',
    Ireland: 'IE', Belgium: 'BE', Denmark: 'DK', Austria: 'AT', Czechia: 'CZ', 'Czech Republic': 'CZ',
    Ukraine: 'UA', 'New Zealand': 'NZ', Romania: 'RO', Hungary: 'HU', Portugal: 'PT', Greece: 'GR',
    Colombia: 'CO', Peru: 'PE', Egypt: 'EG', Nigeria: 'NG', Pakistan: 'PK', Bangladesh: 'BD',
    Iran: 'IR', Iraq: 'IQ', Kazakhstan: 'KZ',
  };
  const codeOf = (name, code) => (/^[A-Za-z]{2}$/.test(code || '') ? code : (NAME2CODE[name] || ''));

  const COUNTRY_CN = {
    China: '中国', 'Hong Kong': '中国香港', Taiwan: '中国台湾', Macau: '中国澳门',
    'United States': '美国', 'United Kingdom': '英国', Japan: '日本', 'South Korea': '韩国', Korea: '韩国',
    Singapore: '新加坡', Germany: '德国', France: '法国', Netherlands: '荷兰', Canada: '加拿大',
    Australia: '澳大利亚', Russia: '俄罗斯', India: '印度', Brazil: '巴西', Switzerland: '瑞士',
    Sweden: '瑞典', Finland: '芬兰', Norway: '挪威', Poland: '波兰', Turkey: '土耳其', Thailand: '泰国',
    Vietnam: '越南', Malaysia: '马来西亚', Indonesia: '印度尼西亚', Philippines: '菲律宾',
    'United Arab Emirates': '阿联酋', 'Saudi Arabia': '沙特阿拉伯', Israel: '以色列', 'South Africa': '南非',
    Mexico: '墨西哥', Argentina: '阿根廷', Chile: '智利', Spain: '西班牙', Italy: '意大利', Ireland: '爱尔兰',
    Belgium: '比利时', Denmark: '丹麦', Austria: '奥地利', Czechia: '捷克', 'Czech Republic': '捷克',
    Ukraine: '乌克兰', 'New Zealand': '新西兰', Romania: '罗马尼亚', Hungary: '匈牙利', Portugal: '葡萄牙',
    Greece: '希腊', Colombia: '哥伦比亚', Peru: '秘鲁', Egypt: '埃及', Nigeria: '尼日利亚',
    Pakistan: '巴基斯坦', Bangladesh: '孟加拉国', Iran: '伊朗', Iraq: '伊拉克', Kazakhstan: '哈萨克斯坦',
  };
  const cn = (name, code) => COUNTRY_CN[name] || name || code || '';

  const CITY_CN = {
    Guangzhou: '广州', Shenzhen: '深圳', Shanghai: '上海', Beijing: '北京', Hangzhou: '杭州', Chengdu: '成都',
    'Hong Kong': '香港', Macau: '澳门', Taipei: '台北', Tokyo: '东京', Osaka: '大阪', Seoul: '首尔',
    Singapore: '新加坡', Bangkok: '曼谷', 'Kuala Lumpur': '吉隆坡', Jakarta: '雅加达', Manila: '马尼拉',
    'Ho Chi Minh City': '胡志明市', Hanoi: '河内', 'Los Angeles': '洛杉矶', 'San Francisco': '旧金山',
    'San Jose': '圣何塞', Seattle: '西雅图', 'New York': '纽约', Ashburn: '阿什本', Chicago: '芝加哥',
    Dallas: '达拉斯', Miami: '迈阿密', Toronto: '多伦多', Vancouver: '温哥华', London: '伦敦',
    Manchester: '曼彻斯特', Paris: '巴黎', Frankfurt: '法兰克福', Amsterdam: '阿姆斯特丹',
    Berlin: '柏林', Munich: '慕尼黑', Zurich: '苏黎世', Milan: '米兰', Madrid: '马德里',
    Sydney: '悉尼', Melbourne: '墨尔本', Auckland: '奥克兰', Dubai: '迪拜', Mumbai: '孟买',
    Guangdong: '广东', California: '加利福尼亚', Texas: '德克萨斯', Virginia: '弗吉尼亚',
    Florida: '佛罗里达', Hesse: '黑森', 'Île-de-France': '法兰西岛', 'New South Wales': '新南威尔士',
  };
  const cityCn = (name) => (name ? CITY_CN[name] || name : '');

  /* ---------------- 初始化 ---------------- */
  async function init() {
    refreshSettingsInputs();
    try {
      const cfg = await fetch('/api/config').then((r) => r.json());
      state.targets = cfg.targets || [];
      state.groups = cfg.groups || [];
      if (cfg.env && cfg.env.proxy) {
        $('#envHint').textContent = '检测到系统环境变量代理：' + cfg.env.proxy + '（当前探测未启用，如需使用请填入上方输入框）';
      } else if (cfg.env && cfg.env.localProxy) {
        state.localProxy = cfg.env.localProxy;
        $('#setProxy').placeholder = cfg.env.localProxy;
        $('#envHint').textContent = '检测到本机代理端口 ' + cfg.env.localProxy + '，如需测试“经代理”的连通性可填入上方输入框；留空则测直连。';
      }
      state.localProxy = (cfg.env && (cfg.env.systemProxy || cfg.env.localProxy)) || state.localProxy || '';
      refreshRouteSeg();
    } catch (e) {
      $('#groups').innerHTML = '<div class="banner warn">无法连接本地探测服务，请确认 server.js 正在运行。</div>';
      return;
    }
    renderGroups();
    renderOverview();
    bindEvents();
    loadBrowserIp();
    loadIpCard(); // 出口 IP 只查一次，不触发任何板块检测
    // 默认不自动检测：由用户点击每块的「检测连通性」按板块自行发起
  }

  /* ---------------- 渲染骨架 ---------------- */
  function renderOverview() {
    const items = [
      ['整体可达', 'ovReach'],
      ['中位延迟', 'ovMedian'],
      ['最快节点', 'ovBest'],
      ['浏览器出口', 'ovBrowser'],
      ['本轮耗时', 'ovElapsed'],
    ];
    $('#overview').innerHTML = items
      .map(([label, id]) => `<div class="stat"><span>${label}</span><b id="${id}">—</b></div>`)
      .join('');
  }

  function renderGroups() {
    const root = $('#groups');
    root.innerHTML = '';
    state.groups.forEach((g) => {
      const ts = state.targets.filter((t) => t.group === g.id);
      if (!ts.length) return;
      const sec = document.createElement('section');
      sec.className = 'group';
      sec.dataset.group = g.id;
      sec.innerHTML = `
        <div class="group-head">
          <h2>${g.title}</h2><span class="count">${ts.length}</span>
          <span class="gsub">${g.sub} · 每站 ${state.settings.probes} 次取中位数（首包预热不计）</span>
          <div class="gright">
            <span class="gstats" data-g="${g.id}">待检测</span>
            <button class="recheck" data-retest="${g.id}">检测连通性</button>
          </div>
        </div>
        <div class="grid"></div>`;
      const grid = sec.querySelector('.grid');
      ts.forEach((t) => grid.appendChild(buildCard(t, g)));
      root.appendChild(sec);
    });
    updateAllGroupStats();
  }

  /* 每块独立检测：按钮文案随状态在「检测连通性 / 检测中… / 重新检测」之间切换 */
  const groupIds = (gid) => state.targets.filter((t) => t.group === gid).map((t) => t.id);
  function setGroupBtn(gid, label, disabled) {
    const btn = document.querySelector('[data-retest="' + gid + '"]');
    if (!btn) return;
    btn.textContent = label;
    btn.disabled = !!disabled;
  }
  function touchedGids(scopeIds) {
    return state.groups
      .filter((g) => state.targets.some((t) => t.group === g.id && scopeIds.includes(t.id)))
      .map((g) => g.id);
  }
  function restoreGroupBtns(gids) {
    gids.forEach((gid) => {
      const anyDone = groupIds(gid).some((id) => state.results[id]);
      setGroupBtn(gid, anyDone ? '重新检测' : '检测连通性', false);
    });
  }

  function buildCard(t, g) {
    const card = document.createElement('div');
    card.className = 'card';
    card.dataset.id = t.id;
    card.title = `${t.name} · ${t.host}${t.path}`;
    card.innerHTML = `
      <div class="card-top">
        <div class="ico">
          <span>${t.abbr}</span>
          <img src="/icons/${t.id}.svg" alt="" loading="lazy"
               onload="this.previousElementSibling.style.visibility='hidden'"
               onerror="this.remove()">
        </div>
        <div class="name">${t.name}</div>
        <div class="lat"><b>—</b><i>ms</i></div>
      </div>
      <div class="card-bot">
        <div class="pill pending">未检测</div>
        <div class="dots">${'<i class="dot pending"></i>'.repeat(state.settings.probes)}</div>
      </div>`;
    cards[t.id] = card;
    card.addEventListener('click', () => openTarget(t.id));
    return card;
  }

  /* ---------------- 事件绑定 ---------------- */
  function bindEvents() {
    $('#runBtn').addEventListener('click', () => run());
    $('#autoBtn').addEventListener('click', toggleAuto);
    bindRoute();
    $('#settingsBtn').addEventListener('click', openDrawer);
    $('#drawerClose').addEventListener('click', closeDrawer);
    $('#scrim').addEventListener('click', () => { closeDrawer(); closeModal(); });
    $('#modalClose').addEventListener('click', closeModal);
    $('#copyIp').addEventListener('click', () => {
      if (state.ip && state.ip.ip) copyText(state.ip.ip, $('#copyIp'), '已复制');
    });
    $('#ipMore').addEventListener('click', openIpModal);
    $('#saveSettings').addEventListener('click', () => { saveSettings(); closeDrawer(); });
    $('#saveAndRun').addEventListener('click', () => { saveSettings(); closeDrawer(); run(); });
    $('#exportBtn').addEventListener('click', exportJson);
    $('#copyReportBtn').addEventListener('click', copyReport);
    $('#groups').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-retest]');
      if (!btn) return;
      const gid = btn.dataset.retest;
      run(state.targets.filter((t) => t.group === gid).map((t) => t.id));
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeDrawer(); closeModal(); } });
  }

  /* ---------------- 直连 / 走代理 ---------------- */
  const routeProxy = () => (state.route === 'proxy' ? (state.settings.proxy || state.localProxy || '') : '');
  function refreshRouteSeg() {
    const seg = $('#routeSeg');
    if (!seg) return;
    if (state.route === 'proxy' && !routeProxy()) {
      state.route = 'direct';
      try { localStorage.setItem('netpulse.route', 'direct'); } catch {}
    }
    seg.querySelectorAll('.seg-btn').forEach((b) => {
      b.classList.toggle('on', b.dataset.route === state.route);
      b.disabled = state.running;
    });
    seg.title = state.route === 'proxy'
      ? '经本机代理探测（' + (routeProxy() || '未检测到代理端口') + '），更贴近你平时的体感'
      : '直连本机网络探测';
  }
  function bindRoute() {
    const seg = $('#routeSeg');
    if (!seg) return;
    seg.addEventListener('click', (e) => {
      const b = e.target.closest('.seg-btn');
      if (!b || state.running || b.classList.contains('on')) return;
      state.route = b.dataset.route === 'proxy' ? 'proxy' : 'direct';
      try { localStorage.setItem('netpulse.route', state.route); } catch {}
      refreshRouteSeg();
    });
  }

  function toggleAuto() {    state.autoRun = !state.autoRun;
    $('#autoBtn').classList.toggle('on', state.autoRun);
    $('#autoBtn').textContent = state.autoRun ? '自动重测 60s ✓' : '自动重测';
    clearInterval(state.autoTimer);
    if (state.autoRun) state.autoTimer = setInterval(() => { if (!state.running) run(); }, 60000);
  }

  /* ---------------- 执行探测 ---------------- */
  async function run(ids) {
    if (state.ctrl) { try { state.ctrl.abort(); } catch {} }
    const runId = ++currentRun;
    const ctrl = new AbortController();
    state.ctrl = ctrl;

    const scopeIds = ids && ids.length ? ids : state.targets.map((t) => t.id);
    state.running = true;
    state.total = scopeIds.length;
    state.doneCount = 0;
    state.ip = null;
    state.elapsed = null;

    const gids = touchedGids(scopeIds);
    gids.forEach((gid) => {
      if (groupIds(gid).every((id) => scopeIds.includes(id))) setGroupBtn(gid, '检测中…', true);
    });

    scopeIds.forEach(setCardPending);
    updateProgress(0);
    setRunState('active', '探测中 0/' + state.total);
    $('#runBtn').disabled = true;
    $('#runBtn').textContent = '测试中…';
    resetIpCard();

    refreshRouteSeg();
    try {
      const res = await fetch('/api/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...state.settings, proxy: routeProxy(), ids: ids && ids.length ? ids : undefined }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) throw new Error('HTTP ' + res.status);

      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop();
        for (const line of lines) {
          if (!line.trim()) continue;
          if (runId !== currentRun) break;
          try { handleEvent(JSON.parse(line), runId); } catch (e) { console.warn('bad event', e); }
        }
      }
    } catch (e) {
      if (e.name !== 'AbortError') {
        setRunState('idle', '连接失败');
        console.warn(e);
      }
      restoreGroupBtns(gids);
      refreshRouteSeg();
      return;
    }

    if (runId !== currentRun) return;
    state.running = false;
    state.ctrl = null;
    $('#runBtn').disabled = false;
    $('#runBtn').textContent = '重新测试';
    updateProgress(1);
    setRunState('done', '完成 · ' + (state.elapsed != null ? state.elapsed + 'ms' : ''));
    updateOverview();
    updateAllGroupStats();
    restoreGroupBtns(gids);
    refreshRouteSeg();
  }

  let tunNoticeShown = false;
  function showTunNotice() {
    if (tunNoticeShown) return;
    tunNoticeShown = true;
    const el = document.createElement('div');
    el.className = 'banner warn';
    el.textContent = '检测到本机 DNS 返回 198.18.x 的假 IP：说明 Clash 等代理开启了 TUN / fake-ip，此时「直连」实际已被 TUN 接管，结果可能和浏览器不一致。想对齐浏览器体验，请顶部切到「走代理」。';
    $('#groups').prepend(el);
  }

  function handleEvent(ev) {    switch (ev.type) {
      case 'start':
        state.total = ev.total;
        setRunState('active', '探测中 ' + ev.targets.length + ' 个节点');
        break;
      case 'ip':
        if (ev.data && ev.data.ok) { state.ip = ev.data; renderIP(ev.data); }
        else { renderIpFailure(ev.data); }
        break;
      case 'probe':
        applyProbe(ev);
        break;
      case 'dns':
        if (ev.dns && ev.dns.fake) showTunNotice();
        break;
      case 'target':
        applyTarget(ev);
        state.doneCount++;
        updateProgress(state.doneCount / Math.max(1, state.total));
        setRunState('active', '探测中 ' + state.doneCount + '/' + state.total);
        break;
      case 'done':
        state.elapsed = ev.elapsed != null ? ev.elapsed / 1000 : null;
        $('#ovElapsed').textContent = state.elapsed != null ? state.elapsed.toFixed(1) + ' s' : '—';
        updateOverview();
        break;
    }
  }

  function applyProbe(ev) {
    const card = cards[ev.id];
    if (!card) return;
    const dots = card.querySelector('.dots').children;
    const dot = dots[ev.index];
    if (dot) {
      dot.className = 'dot ' + (ev.ok ? 'g-' + ev.band : 'fail');
      dot.dataset.ms = String(ev.ok ? ev.ms : 1600);
      dot.style.height = barHeight(ev.ok ? ev.ms : 1600, 1000);
    }

    if (ev.ok) setLat(card, ev.ms, ev.band);
    const pill = card.querySelector('.pill');
    if (pill && pill.classList.contains('pending')) {
      pill.textContent = '探测中';
      pill.className = 'pill pending';
    }
  }

  // 柱状条：5px ~ 18px，按本卡最慢一轮归一化，保留高度差
  const barHeight = (ms, scale) => (5 + 13 * Math.min(1, (ms == null ? 1600 : ms) / scale)).toFixed(1) + 'px';

  function setLat(card, text, cls) {
    const b = card.querySelector('.lat b');
    const unit = card.querySelector('.lat i');
    b.textContent = text;
    b.className = clsOf(cls);
    unit.style.visibility = (text === '—' || text === '×') ? 'hidden' : 'visible';
  }

  const clsOf = (g) => (!g ? '' : g === 'fail' ? 'fail' : 'g-' + g);

  function applyTarget(ev) {
    state.results[ev.id] = ev;
    const card = cards[ev.id];
    if (!card) return;
    const pill = card.querySelector('.pill');

    if (ev.median != null) setLat(card, ev.median, ev.grade);
    else setLat(card, '—', 'fail');

    let text = LABEL[ev.grade] || '待测';
    if (ev.grade === 'fail') text = FAIL_TEXT[ev.kind] || '不可达';
    pill.textContent = text;
    pill.className = 'pill ' + clsOf(ev.grade);

    card.classList.add('done');
    card.classList.toggle('fail', ev.grade === 'fail');

    const t = state.targets.find((x) => x.id === ev.id);
    card.title = `${t ? t.name + ' · ' : ''}中位 ${ev.median != null ? ev.median + 'ms' : '—'} · 最快 ${ev.best != null ? ev.best + 'ms' : '—'} · ${ev.success}/${ev.total} 轮成功`;

    // 未跑完的探测点显示为浅色短柱
    const dots = card.querySelector('.dots').children;
    for (let i = 0; i < dots.length; i++) {
      if (dots[i].classList.contains('pending')) {
        dots[i].className = 'dot na';
        dots[i].style.height = '4px';
      }
    }
    // 按本卡最慢一轮归一化，让柱状条的高低差看得出来
    const all = [...dots];
    const scale = Math.max(300, ...all.map((d) => Number(d.dataset.ms) || 0));
    all.forEach((d) => {
      if (d.dataset.ms) d.style.height = barHeight(Number(d.dataset.ms), scale);
    });
    updateGroupStats(ev.id);
    updateOverview();
  }

  function setCardPending(id) {
    const card = cards[id];
    if (!card) return;
    setLat(card, '—', '');
    card.querySelector('.dots').innerHTML = '<i class="dot pending"></i>'.repeat(state.settings.probes);
    const pill = card.querySelector('.pill');
    pill.textContent = '未检测';
    pill.className = 'pill pending';
    card.classList.remove('done', 'fail', 'g-excellent', 'g-good', 'g-slow', 'g-bad');
    delete state.results[id];
  }

  /* ---------------- 统计 ---------------- */
  const median = (arr) => {
    if (!arr.length) return null;
    const a = [...arr].sort((x, y) => x - y);
    const m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  };

  function groupStats(gid) {
    const list = state.targets.filter((t) => t.group === gid);
    const done = list.map((t) => state.results[t.id]).filter(Boolean);
    const reach = done.filter((r) => r.success > 0).length;
    const med = median(done.filter((r) => r.median != null).map((r) => r.median));
    return { total: list.length, done: done.length, reach, med };
  }

  function updateGroupStats(id) {
    const t = state.targets.find((x) => x.id === id);
    if (t) renderGroupStatEl(t.group);
  }
  function updateAllGroupStats() {
    state.groups.forEach((g) => renderGroupStatEl(g.id));
  }
  function renderGroupStatEl(gid) {
    const el = document.querySelector(`.gstats[data-g="${gid}"]`);
    if (!el) return;
    const s = groupStats(gid);
    if (!s.done) {
      el.textContent = '待检测';
      return;
    }
    el.innerHTML = `可达 <b>${s.reach}/${s.total}</b>` +
      (s.med != null ? `<span class="sep"> · </span>中位 <b>${Math.round(s.med)}ms</b>` : '') +
      (s.done < s.total ? `<span class="sep"> · </span>检测中` : '');
  }

  function updateOverview() {
    const done = state.targets.map((t) => state.results[t.id]).filter(Boolean);
    const total = state.targets.length;
    if (!done.length) {
      // 未检测：概览保持空态，不显示 0/37 这种假数字
      ['ovReach', 'ovMedian', 'ovBest', 'ovElapsed'].forEach((id) => {
        const el = $('#' + id);
        if (el) { el.textContent = '—'; el.className = ''; }
      });
      return;
    }
    const reach = done.filter((r) => r.success > 0).length;
    const med = median(done.filter((r) => r.median != null).map((r) => r.median));

    const reachEl = $('#ovReach');
    if (reachEl) {
      // 分母用「已检测数」，分板块检测时不会出现 8/37 这种假总数
      reachEl.textContent = `${reach}/${done.length}`;
      reachEl.title = done.length < total ? `已检测 ${done.length} / 共 ${total} 个目标` : '';
      reachEl.className = done.length && reach === done.length ? 'mint' : (reach === 0 ? 'red' : (reach < done.length * 0.7 ? 'amber' : ''));
    }
    const medEl = $('#ovMedian');
    if (medEl) medEl.textContent = med != null ? Math.round(med) + 'ms' : '—';

    const best = done.filter((r) => r.median != null).sort((a, b) => a.median - b.median)[0];
    const bestEl = $('#ovBest');
    if (bestEl) {
      bestEl.textContent = best ? `${best.median}ms` : '—';
      bestEl.title = best ? best.id : '';
    }

    if (state.elapsed != null) $('#ovElapsed').textContent = state.elapsed.toFixed(1) + ' s';
  }

  function updateProgress(v) {
    $('#progress').firstElementChild.style.width = Math.round(Math.min(1, Math.max(0, v)) * 100) + '%';
  }

  function setRunState(kind, text) {
    const el = $('#runState');
    el.className = 'run-state' + (kind === 'active' ? ' active' : kind === 'done' ? ' done' : '');
    el.querySelector('b').textContent = text;
  }

  /* ---------------- IP 卡片 ---------------- */
  function resetIpCard() {
    $('#ipVal').textContent = '检测中…';
    $('#ipSrc').textContent = '本机直连';
    $('#ipTags').innerHTML = '<span class="tag muted">正在向多个数据源查询…</span>';
    $('#ipSub').textContent = '';
    $('#kvCountry').textContent = '—';
    $('#kvCity').textContent = '—';
    $('#kvIsp').textContent = '—';
    $('#kvType').textContent = '—';
  }

  function renderIpFailure(data) {
    $('#ipVal').textContent = '检测失败';
    $('#ipTags').innerHTML = `<span class="tag red">${data && data.error ? data.error : '所有 IP 数据源均不可达'}</span>`;
  }

  function renderIP(ip) {
    $('#ipVal').textContent = ip.ip || '未知';
    $('#ipSrc').textContent = ip.viaProxy ? '经本地代理' : '本机直连';

    const tags = [];
    const geoName = cn(ip.country, ip.countryCode);
    const geoCode = codeOf(ip.country, ip.countryCode);
    if (geoName) tags.push(`<span class="tag mint">${flagImg(geoCode)}${geoName}</span>`);
    if (ip.city) tags.push(`<span class="tag">${cityCn(ip.city)}${ip.region ? ' · ' + cityCn(ip.region) : ''}</span>`);
    if (ip.colo) tags.push(`<span class="tag">边缘节点 ${ip.colo}</span>`);
    if (ip.flags.hosting) tags.push('<span class="tag amber">机房 / 云 IP</span>');
    if (ip.flags.proxy) tags.push('<span class="tag red">代理特征</span>');
    if (ip.flags.warp) tags.push('<span class="tag mint">WARP 开启</span>');
    if (!ip.flags.hosting && !ip.flags.proxy && ip.ip) tags.push('<span class="tag mint">未见代理特征</span>');
    $('#ipTags').innerHTML = tags.join('') || '<span class="tag muted">信息有限</span>';

    const parts = [];
    if (ip.asn) parts.push(ip.asn);
    parts.push(`多源校验 ${ip.consistent ? '一致' : '存在分歧'}`);
    $('#ipSub').textContent = parts.join(' · ');

    $('#kvCountry').innerHTML = `${flagImg(geoCode)}${geoName || '—'}`;
    $('#kvCity').textContent = cityCn(ip.city) || cityCn(ip.region) || '—';
    $('#kvIsp').textContent = ip.isp || '—';
    $('#kvIsp').title = ip.isp || '';
    $('#kvType').textContent = ip.flags.hosting ? '机房 / 数据中心' : (ip.flags.proxy ? '代理出口' : (ip.flags.mobile ? '移动网络' : '住宅 / 普通网络'));
    refreshBrowserChip();
  }

  async function loadIpCard() {
    try {
      const d = await fetch('/api/ip', { cache: 'no-store' }).then((r) => r.json());
      if (d && d.ok) { state.ip = d; renderIP(d); } else renderIpFailure(d);
    } catch (e) {
      renderIpFailure({ error: '本地探测服务未响应' });
    }
  }

  function openIpModal() {
    const ip = state.ip;
    if (!ip) { toast('IP 信息尚未返回，请稍候'); return; }
    $('#modalTitle').textContent = '出口 IP 完整信息';
    const srcRows = (ip.sources || []).map((s) => `
      <tr>
        <td class="dim">${s.name}</td>
        <td>${s.ok ? s.ip : '<span class="no">失败</span>'}</td>
        <td class="dim">${s.geo || '—'}</td>
        <td class="dim">${s.ms != null ? s.ms + 'ms' : '—'}</td>
        <td class="dim">${s.note || ''}</td>
      </tr>`).join('');

    const browserRow = browserLineText();

    const flags = [
      ip.flags.hosting ? '命中机房 / IDC 段' : '未命中机房段',
      ip.flags.proxy ? '被判定为代理' : '未被判定为代理',
      ip.flags.mobile ? '移动网络' : '固定网络',
      ip.flags.warp ? 'Cloudflare WARP 已开启' : 'WARP 未开启',
    ].join(' · ');

    $('#modalBody').innerHTML = `
      <div class="kv-grid">
        <div><span>出口 IP</span><b>${ip.ip || '—'}</b></div>
        <div><span>国家 / 地区</span><b>${flagImg(codeOf(ip.country, ip.countryCode))}${cn(ip.country, ip.countryCode) || '—'}${ip.countryCode ? '（' + ip.countryCode + '）' : ''}</b></div>
        <div><span>城市 / 区域</span><b>${[cityCn(ip.city), cityCn(ip.region)].filter(Boolean).join(' / ') || '—'}</b></div>
        <div><span>时区</span><b>${ip.timezone || '—'}</b></div>
        <div><span>ISP</span><b>${ip.isp || '—'}</b></div>
        <div><span>ASN</span><b>${ip.asn || '—'}</b></div>
        <div><span>边缘节点</span><b>${ip.colo || '—'}</b></div>
        <div><span>HTTP / TLS</span><b>${[ip.httpProto, ip.tls].filter(Boolean).join(' · ') || '—'}</b></div>
      </div>

      <div class="banner ${ip.flags.proxy || ip.flags.hosting ? 'warn' : 'ok'}">
        ${flags}${ip.viaProxy ? ' ｜ 本轮探测经本地代理 ' + (ip.proxyLabel || '') : ''}
      </div>

      <div class="section-title">浏览器出口 IP</div>
      <p id="browserIpLine" style="font-size:12.5px;color:var(--ink-2);font-family:var(--mono)">${browserRow}</p>

      <div class="section-title">数据源交叉校验</div>
      <table class="table">
        <thead><tr><th>数据源</th><th>返回 IP</th><th>归属</th><th>延迟</th><th>说明</th></tr></thead>
        <tbody>${srcRows}</tbody>
      </table>

      <div style="display:flex;gap:10px;margin-top:18px">
        <button class="btn" id="ipRefresh" style="flex:1">刷新 IP 信息</button>
      </div>`;

    $('#ipRefresh').addEventListener('click', async () => {
      $('#ipRefresh').disabled = true;
      $('#ipRefresh').textContent = '刷新中…';
      loadBrowserIp();
      try {
        const data = await fetch('/api/ip', { cache: 'no-store' }).then((r) => r.json());
        if (data && data.ok) { state.ip = data; renderIP(data); openIpModal(); }
      } catch {}
    });

    openModal();
    if (state.browserIp === undefined || state.browserIp === null) loadBrowserIp();
  }

  function browserLabel(withCity) {
    if (!state.browserIp) return '无法获取';
    const g = state.browserGeo;
    if (!g) return state.browserIp;
    const parts = [flagImg(codeOf(g.country, g.countryCode)) + cn(g.country, g.countryCode)];
    if (withCity && g.city) parts.push(cityCn(g.city));
    const text = parts.filter(Boolean).join(' · ');
    return text ? `${state.browserIp}（${text}）` : state.browserIp;
  }

  function browserLineText() {
    if (state.browserIp === undefined) return '<span style="color:var(--muted-2)">检测中…</span>';
    if (state.browserIp === null) return '<span style="color:var(--muted-2)">无法获取（浏览器侧暂时连不上 IP 查询服务，可点下方刷新）</span>';
    const same = state.ip && state.browserIp === state.ip.ip;
    return `${browserLabel(true)} ` + (same
      ? '<span class="ok">与本机出口一致</span>'
      : '<span class="no">与本机出口不同（浏览器可能走了另一条代理链路）</span>');
  }

  async function loadBrowserIp() {
    const sources = ['https://api.ipify.org?format=json', 'https://ipinfo.io/json', 'https://api.myip.com'];
    state.browserIp = undefined;
    state.browserGeo = null;
    const line = $('#browserIpLine');
    if (line) line.innerHTML = browserLineText();
    let found = null;
    for (const u of sources) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      try {
        const r = await fetch(u, { signal: ctrl.signal, cache: 'no-store' });
        const j = await r.json();
        const ip = j && (j.ip || j.query);
        if (ip) { found = ip; break; }
      } catch { /* 换下一个源 */ }
      finally { clearTimeout(timer); }
    }
    state.browserIp = found;

    if (found) {
      try {
        const g = await fetch('/api/geo?ip=' + encodeURIComponent(found), { cache: 'no-store' }).then((r) => r.json());
        if (g && g.ok) state.browserGeo = g;
      } catch { /* 归属信息拿不到就只显示 IP */ }
    }

    if (line && document.body.contains(line)) line.innerHTML = browserLineText();

    const el = $('#ovBrowser');
    if (el) {
      const same = state.ip && state.browserIp && state.browserIp === state.ip.ip;
      el.innerHTML = state.browserIp ? browserLabel(false) : '无法获取';
      el.className = state.browserIp ? (same ? 'mint' : 'amber') : '';
      el.title = state.browserIp ? (same ? '浏览器与本机出口一致' : '浏览器与本机出口不同') : '浏览器无法直连 IP 查询服务';
    }
  }

  function refreshBrowserChip() {
    const el = $('#ovBrowser');
    if (!el || !state.browserIp) return;
    const same = state.ip && state.browserIp === state.ip.ip;
    el.innerHTML = browserLabel(false);
    el.className = same ? 'mint' : 'amber';
    el.title = same ? '浏览器与本机出口一致' : '浏览器与本机出口不同';
  }

  /* ---------------- 目标详情 ---------------- */
  function openTarget(id) {
    const t = state.targets.find((x) => x.id === id);
    const r = state.results[id];
    if (!t) return;
    $('#modalTitle').innerHTML = `<img src="/icons/${t.id}.svg" alt="" style="width:18px;height:18px;object-fit:contain">${t.name}`;

    const probeRows = r && r.probes && r.probes.length
      ? r.probes.map((p, i) => `
        <tr>
          <td class="dim">#${i + 1}</td>
          <td>${p.ok ? '<span class="ok">' + p.ms + 'ms</span>' : '<span class="no">失败</span>'}</td>
          <td>${p.ok ? (p.status != null ? 'HTTP ' + p.status : '—') : '—'}</td>
          <td class="dim">${p.ok ? '' : (FAIL_TEXT[p.kind] || '') + (p.error ? ' · ' + p.error : '')}</td>
        </tr>`).join('')
      : '<tr><td colspan="4" class="dim">尚未探测</td></tr>';

    $('#modalBody').innerHTML = `
      <div class="kv-grid">
        <div><span>目标域名</span><b>${t.host}</b></div>
        <div><span>探测路径</span><b>${t.path}</b></div>
        <div><span>用途</span><b>${t.tag}</b></div>
        <div><span>DNS 解析</span><b>${r && r.dnsIp ? r.dnsIp : '—'}${r && r.dnsFake ? ' <em class="fake-hint">TUN 假 IP</em>' : ''}</b></div>
        <div><span>DNS 耗时</span><b>${r && r.dnsMs != null ? r.dnsMs + 'ms' : '—'}</b></div>
        <div><span>中位 / 最快</span><b>${r && r.median != null ? r.median + 'ms / ' + r.best + 'ms' : '—'}</b></div>
        <div><span>成功轮次</span><b>${r ? r.success + '/' + r.total : '—'}</b></div>
        <div><span>最近状态码</span><b>${r && r.status != null ? 'HTTP ' + r.status : '—'}</b></div>
      </div>
      ${r && r.grade === 'fail' ? `<div class="banner warn">失败原因：${FAIL_TEXT[r.kind] || '不可达'}${r.error ? ' · ' + r.error : ''}</div>` : ''}
      ${r && r.success > 0 && r.success < r.total ? '<div class="banner warn">存在失败轮次，链路稳定性一般，可查看下方逐轮结果。</div>' : ''}
      <div class="section-title">逐轮探测</div>
      <table class="table">
        <thead><tr><th>轮次</th><th>延迟</th><th>状态</th><th>说明</th></tr></thead>
        <tbody>${probeRows}</tbody>
      </table>
      <div style="display:flex;gap:10px;margin-top:18px">
        <button class="btn" id="retestOne" style="flex:1">只测这一个节点</button>
        <a class="btn" href="https://${t.host}${t.path}" target="_blank" rel="noopener" style="text-decoration:none;display:inline-flex;align-items:center;justify-content:center;flex:1">在浏览器中打开</a>
      </div>`;

    $('#retestOne').addEventListener('click', () => { closeModal(); run([id]); });
    openModal();
  }

  /* ---------------- 抽屉 / 弹窗 ---------------- */
  function openDrawer() { $('#drawer').classList.add('open'); $('#scrim').classList.add('open'); }
  function closeDrawer() { $('#drawer').classList.remove('open'); $('#scrim').classList.remove('open'); }
  function openModal() { $('#modal').classList.add('open'); $('#scrim').classList.add('open'); }
  function closeModal() { $('#modal').classList.remove('open'); if (!$('#drawer').classList.contains('open')) $('#scrim').classList.remove('open'); }

  /* ---------------- 导出 / 复制 ---------------- */
  function exportJson() {
    const payload = {
      tool: 'NetPulse',
      generatedAt: new Date().toISOString(),
      settings: state.settings,
      egress: state.ip,
      browserIp: state.browserIp,
      targets: state.targets.map((t) => ({ id: t.id, name: t.name, group: t.group, host: t.host, ...(state.results[t.id] || {}) })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `netpulse-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  function buildReport() {
    const lines = [];
    lines.push(`NetPulse 连通性报告 · ${new Date().toLocaleString('zh-CN')}`);
    if (state.ip) lines.push(`出口 IP：${state.ip.ip} · ${state.ip.country} ${state.ip.city} · ${state.ip.isp}`);
    lines.push('');
    state.groups.forEach((g) => {
      const list = state.targets.filter((t) => t.group === g.id);
      const s = groupStats(g.id);
      lines.push(`【${g.title}】可达 ${s.reach}/${s.total}${s.med != null ? ` · 中位 ${Math.round(s.med)}ms` : ''}`);
      list.forEach((t) => {
        const r = state.results[t.id];
        if (!r) { lines.push(`  ${t.name}：未测`); return; }
        const label = r.grade === 'fail' ? (FAIL_TEXT[r.kind] || '不可达') : `${LABEL[r.grade]} ${r.median}ms`;
        lines.push(`  ${t.name.padEnd(16, ' ')} ${label}  (${r.success}/${r.total})`);
      });
      lines.push('');
    });
    return lines.join('\n');
  }

  function copyReport() {
    const done = state.targets.some((t) => state.results[t.id]);
    if (!done) { toast('还没有测试结果'); return; }
    copyText(buildReport(), $('#copyReportBtn'), '已复制报告');
  }

  function copyText(text, btn, tip) {
    const fail = () => toast('复制失败，请手动选择');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => { if (btn) flashBtn(btn, tip); }).catch(fail);
    } else fail();
  }
  function flashBtn(btn, tip) {
    const old = btn.textContent;
    btn.textContent = tip;
    setTimeout(() => { btn.textContent = old; }, 1400);
  }
  function toast(msg) {
    let el = document.querySelector('.toast');
    if (!el) {
      el = document.createElement('div');
      el.className = 'toast';
      el.style.cssText = 'position:fixed;left:50%;bottom:30px;transform:translateX(-50%);background:#fff;border:1px solid #e6ecf5;color:#334155;padding:9px 14px;border-radius:8px;font-size:12px;z-index:70;box-shadow:0 12px 30px -14px rgba(15,23,42,.35)';
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.style.opacity = '1';
    clearTimeout(el._t);
    el._t = setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .3s'; }, 1600);
  }

  init();
})();


