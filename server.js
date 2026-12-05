'use strict';

/**
 * NetPulse · 本机网络连通性探测服务
 * 仅监听 127.0.0.1，所有探测由本机发出，不依赖任何第三方服务端。
 */

const http = require('http');
const https = require('https');
const net = require('net');
const tls = require('tls');
const dns = require('dns');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const { exec } = require('child_process');

const TARGETS = require('./targets');

const GROUPS = [
  { id: 'software', title: '国际软件',   sub: '常用海外互联网服务',   accent: '#4fd1c5' },
  { id: 'ai',       title: 'AI 服务',    sub: '海外大模型 Web 端',    accent: '#2ee6a8' },
  { id: 'api',      title: 'AI 平台 API', sub: '大模型开放接口连通性', accent: '#5b8cff' },
];

const PUBLIC_DIR = path.join(__dirname, 'public');
const DEFAULT_SETTINGS = { probes: 5, timeout: 4500, concurrency: 12, proxy: '' };
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const VERSION = '1.0.0';
const PORT_START = Number(process.env.PORT) || 8788;

/* ------------------------------------------------------------------ */
/* 小工具                                                              */
/* ------------------------------------------------------------------ */
const now = () => Number(process.hrtime.bigint()) / 1e6;
const sleep = (t) => new Promise((r) => setTimeout(r, t));

function median(arr) {
  if (!arr.length) return null;
  const a = [...arr].sort((x, y) => x - y);
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

function band(v) {
  if (v == null) return 'fail';
  if (v <= 90) return 'excellent';
  if (v <= 250) return 'good';
  if (v <= 600) return 'slow';
  return 'bad';
}

/* 每个 host 一个 keep-alive agent：预热后复用同一条 TCP/TLS 连接，
   后续探测只剩一次纯往返，口径接近 ping，而不是"打开网页要多久" */
const AGENTS = new Map();
function agentFor(host) {
  let a = AGENTS.get(host);
  if (!a) {
    a = new https.Agent({
      keepAlive: true,
      keepAliveMsecs: 120000,
      maxSockets: 4,
      maxFreeSockets: 4,
    });
    AGENTS.set(host, a);
  }
  return a;
}

function clampInt(v, min, max, dft) {
  const n = parseInt(v, 10);
  if (!Number.isFinite(n)) return dft;
  return Math.min(max, Math.max(min, n));
}

function normProxy(input) {
  const raw = String(input || '').trim();
  if (!raw) return null;
  try {
    const u = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : 'http://' + raw);
    return {
      host: u.hostname,
      port: Number(u.port) || 80,
      auth: u.username ? 'Basic ' + Buffer.from(`${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`).toString('base64') : null,
      label: `${u.hostname}:${Number(u.port) || 80}`,
    };
  } catch {
    return null;
  }
}

function normSettings(body = {}) {
  return {
    probes: clampInt(body.probes, 1, 9, DEFAULT_SETTINGS.probes),
    timeout: clampInt(body.timeout, 1000, 15000, DEFAULT_SETTINGS.timeout),
    concurrency: clampInt(body.concurrency, 1, 24, DEFAULT_SETTINGS.concurrency),
    proxy: normProxy(body.proxy),
  };
}

function classifyError(e) {
  const c = (e && e.code) || '';
  if (/^(ENOTFOUND|EAI_AGAIN|EAI_FAIL|ESERVFAIL)$/.test(c)) return 'dns';
  if (c === 'ECONNREFUSED') return 'refused';
  if (/^(ECONNRESET|EPIPE|ECONNABORTED|EHOSTUNREACH|ENETUNREACH|ENETDOWN)$/.test(c)) return 'reset';
  if (/^(ETIMEDOUT|ESOCKETTIMEDOUT)$/.test(c)) return 'timeout';
  if (/CERT|SSL|TLS|SELF_SIGNED/i.test(c)) return 'tls';
  if (/ENET|ECONN/.test(c)) return 'reset';
  return 'error';
}

const publicTarget = (t) => ({
  id: t.id, name: t.name, group: t.group, host: t.host, path: t.path,
  abbr: t.abbr, color: t.color, tag: t.tag,
  url: `https://${t.host}${t.path}`,
});

/* ------------------------------------------------------------------ */
/* 代理隧道（可选）                                                     */
/* ------------------------------------------------------------------ */
function tunnelConnect(proxy, host, port, timeout) {
  return new Promise((resolve, reject) => {
    let done = false;
    const sock = net.connect({ host: proxy.host, port: proxy.port });
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      sock.destroy();
      const e = new Error('proxy timeout');
      e.code = 'PROXY_TIMEOUT';
      reject(e);
    }, timeout);

    sock.once('error', (e) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      reject(e);
    });

    sock.once('connect', () => {
      sock.write(
        `CONNECT ${host}:${port} HTTP/1.1\r\nHost: ${host}:${port}\r\nProxy-Connection: keep-alive\r\n` +
        (proxy.auth ? `Proxy-Authorization: ${proxy.auth}\r\n` : '') + '\r\n'
      );
      let buf = '';
      const onData = (chunk) => {
        buf += chunk.toString('latin1');
        const m = buf.match(/^HTTP\/1\.[01]\s+(\d{3})/);
        if (!m) {
          if (buf.length > 4096) { sock.removeListener('data', onData); sock.destroy(); }
          return;
        }
        sock.removeListener('data', onData);
        if (m[1] === '200') {
          done = true;
          clearTimeout(timer);
          sock.setNoDelay(true);
          resolve(sock);
        } else {
          done = true;
          clearTimeout(timer);
          sock.destroy();
          const e = new Error('proxy CONNECT ' + m[1]);
          e.code = 'PROXY_' + m[1];
          reject(e);
        }
      };
      sock.on('data', onData);
    });
  });
}

/* ------------------------------------------------------------------ */
/* DNS（单次探测周期内缓存，避免重复解析影响延迟）                       */
/* ------------------------------------------------------------------ */
/* Clash / mihomo 在 TUN 模式下用 198.18.0.0/15 做 fake-ip，
   命中说明本机 DNS 已被代理接管，直连其实是被 TUN 劫持的 */
const isFakeIp = (ip) => /^198\.1[89]\./.test(String(ip || ''));

function getDns(host, cache) {
  if (cache.has(host)) return Promise.resolve(cache.get(host));
  const t0 = now();
  return dns.promises.lookup(host, { family: 0, verbatim: true })
    .then((r) => {
      const info = { ip: r.address, family: r.family, ms: Math.round(now() - t0) };
      if (isFakeIp(r.address)) info.fakeIp = r.address;
      cache.set(host, info);
      return info;
    })
    .catch((e) => {
      const info = { ip: null, family: 4, ms: Math.round(now() - t0), error: e.code || e.message };
      cache.set(host, info);
      return info;
    });
}

/* ------------------------------------------------------------------ */
/* 经代理的原始 TLS 请求（先完成握手再写请求，避免 http 客户端提前发包）   */
/* ------------------------------------------------------------------ */
function dechunk(text) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const eol = text.indexOf('\r\n', i);
    if (eol < 0) break;
    const size = parseInt(text.slice(i, eol).trim(), 16);
    if (!Number.isFinite(size) || size <= 0) break;
    out += text.slice(eol + 2, eol + 2 + size);
    i = eol + 2 + size + 2;
  }
  return out;
}

function rawTlsRequest(o) {
  const started = now();
  return new Promise((resolve) => {
    let settled = false;
    let tunnel = null;
    let sock = null;
    let buf = '';
    let headerBlock = '';
    let status = null;
    let headerDone = false;
    let bodyText = '';

    const finish = (r) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { if (sock) sock.destroy(); } catch {}
      try { if (tunnel) tunnel.destroy(); } catch {}
      resolve({ ...r, ms: r.ms !== undefined ? r.ms : Math.round(now() - started) });
    };

    const timer = setTimeout(() => finish({ ok: false, kind: 'timeout', error: 'timeout' }), o.timeout);

    tunnelConnect(o.proxy, o.host, o.port || 443, o.timeout)
      .then((ts) => {
        tunnel = ts;
        if (settled) { ts.destroy(); return; }
        const writeRequest = (s2) => s2.write([
          `${o.method || 'GET'} ${o.path || '/'} HTTP/1.1`,
          `Host: ${o.host}`,
          `User-Agent: ${UA}`,
          'Accept: */*',
          'Accept-Language: zh-CN,zh;q=0.9,en;q=0.8',
          'Accept-Encoding: identity',
          ...(o.headers || []),
          'Connection: close',
          '',
          '',
        ].join('\r\n'));

        if (o.secure === false) {
          sock = ts;
          writeRequest(sock);
        } else {
          sock = tls.connect({
            socket: ts,
            servername: o.host,
            ALPNProtocols: ['http/1.1'],
            rejectUnauthorized: true,
          });
          sock.once('secureConnect', () => writeRequest(sock));
        }

        sock.on('data', (chunk) => {
          const s = chunk.toString('utf8');
          if (!headerDone) {
            buf += s;
            const idx = buf.indexOf('\r\n\r\n');
            const sm = buf.match(/^HTTP\/1\.[01] (\d{3})/);
            if (sm) status = Number(sm[1]);
            if (idx >= 0) {
              headerBlock = buf.slice(0, idx);
              bodyText = buf.slice(idx + 4);
              headerDone = true;
            } else return;
          } else {
            bodyText += s;
          }
          if (!headerDone) return;
          if (o.collectBody) {
            if (o.stopAt && o.stopAt.test(bodyText)) {
              finish({ ok: true, status, text: bodyText, headerBlock });
            }
            return;
          }
          finish({ ok: true, status, text: bodyText, headerBlock });
        });

        sock.on('end', () => { if (o.collectBody) finish({ ok: true, status, text: bodyText, headerBlock }); });
        sock.on('close', () => {
          if (o.collectBody) finish({ ok: true, status, text: bodyText, headerBlock });
          else finish({ ok: false, kind: 'reset', error: 'connection closed' });
        });
        sock.on('error', (e) => finish({ ok: false, kind: classifyError(e), error: e.code || e.message }));
      })
      .catch((e) => finish({ ok: false, kind: 'proxy', error: '代理不可用 (' + ((e && e.code) || e.message) + ')' }));
  });
}

/* 经代理也能复用连接：自定义 Agent 把 CONNECT 隧道 + TLS 交给 https 客户端管理 */
class ProxyAgent extends https.Agent {
  constructor(proxy) {
    super({ keepAlive: true, keepAliveMsecs: 120000, maxSockets: 4, maxFreeSockets: 4 });
    this.proxy = proxy;
  }
  createConnection(options, cb) {
    tunnelConnect(this.proxy, options.host, options.port || 443, 8000)
      .then((raw) => {
        const s = tls.connect({
          socket: raw,
          servername: options.servername || options.host,
          rejectUnauthorized: false,
          ALPNProtocols: ['http/1.1'],
        }, () => cb(null, s));
        s.once('error', (e) => cb(e));
      })
      .catch((e) => cb(e));
  }
}
const PROXY_AGENTS = new Map();
function proxyAgentFor(proxy) {
  const key = proxy.label + '|' + (proxy.auth || '');
  let a = PROXY_AGENTS.get(key);
  if (!a) {
    a = new ProxyAgent(proxy);
    PROXY_AGENTS.set(key, a);
  }
  return a;
}

/* ------------------------------------------------------------------ */
/* 单次 HTTPS 探测：统一走 keep-alive Agent，直连与代理都能复用连接      */
/* ------------------------------------------------------------------ */
async function probeOnce(t, s, dnsInfo) {
  const start = now();
  return new Promise((resolve) => {
    let settled = false;
    let req = null;
    const timer = setTimeout(() => finish({ ok: false, kind: 'timeout', error: 'timeout' }), s.timeout);

    function finish(r) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      // 成功时不能 destroy，否则连接被拆掉，keep-alive 复用失效
      if (req && !r.ok) { try { req.destroy(); } catch {} }
      resolve({ ...r, ms: r.ms !== undefined ? r.ms : Math.round(now() - start), dnsMs: dnsInfo ? dnsInfo.ms : null });
    }

    const opts = {
      method: t.method || 'GET',
      host: t.host,
      port: t.port || 443,
      path: t.path || '/',
      servername: t.host,
      agent: s.proxy ? proxyAgentFor(s.proxy) : agentFor(t.host),
      maxHeaderSize: 65536,
      headers: {
        'User-Agent': UA,
        Accept: '*/*',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        'Accept-Encoding': 'identity',
      },
    };
    if (!s.proxy && dnsInfo && dnsInfo.ip) {
      opts.autoSelectFamily = false;
      opts.lookup = (hostname, options, cb) => {
        const callback = typeof options === 'function' ? options : cb;
        const o = (typeof options === 'object' && options) || {};
        if (o.all) callback(null, [{ address: dnsInfo.ip, family: dnsInfo.family }]);
        else callback(null, dnsInfo.ip, dnsInfo.family);
      };
    }

    try {
      req = https.request(opts, (res) => {
        const ms = Math.round(now() - start);
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { if (t.capture === 'trace' && body.length < 2048) body += c; });
        res.on('end', () => finish({
          ok: true, ms, status: res.statusCode,
          body: t.capture === 'trace' ? body : undefined,
        }));
        res.on('error', () => finish({ ok: true, ms, status: res.statusCode }));
        // 把正文读干净，连接才能回到池里被下一轮复用（计时早已在响应头处完成）
        res.resume();
      });
    } catch (e) {
      return finish({ ok: false, kind: classifyError(e), error: e.code || e.message });
    }

    req.on('error', (e) => {
      const code = (e && e.code) || '';
      if (/^HPE_/.test(code)) {
        // 收到的不是正常 HTTP 报文，通常是 TUN / 代理把连接劫持后返回了别的东西
        return finish({ ok: false, kind: 'protocol', error: '响应不是正常 HTTP（疑似被代理或 TUN 劫持）' });
      }
      finish({ ok: false, kind: classifyError(e), error: code || e.message });
    });
    req.end();
  });
}

/* ------------------------------------------------------------------ */
/* 目标执行                                                            */
/* ------------------------------------------------------------------ */
async function runTarget(t, s, ctx, emit, isClosed) {
  const probes = [];
  const dnsInfo = s.proxy
    ? { ip: null, family: 4, ms: null, skipped: true }
    : await getDns(t.host, ctx.dns);
  emit({ type: 'dns', id: t.id, dns: { ms: dnsInfo.ms, ip: dnsInfo.ip, fake: !!dnsInfo.fakeIp, error: dnsInfo.error || null, skipped: !!dnsInfo.skipped } });

  if (dnsInfo.error) {
    const bad = { ok: false, kind: 'dns', error: 'DNS 解析失败 (' + dnsInfo.error + ')' };
    emit({ type: 'probe', id: t.id, index: 0, ...bad, ms: 0, band: 'fail' });
    const summary = summarize(t, [bad], dnsInfo);
    emit({ type: 'target', id: t.id, ...summary });
    return summary;
  }

  let traceInfo = null;
  let consecutiveFail = 0;

  // 预热一次：把 DNS / TCP / TLS 建起来，这次结果丢弃。
  // 之后的探测都复用这条连接，只剩纯往返延迟，口径与 ip.net.coffee 一致。
  const warm = await probeOnce(t, s, dnsInfo);
  if (warm.ok && warm.body) {
    const tr = parseTrace(warm.body);
    if (tr && tr.ip) traceInfo = tr;
  }

  for (let i = 0; i < s.probes; i++) {
    if (isClosed()) break;
    const r = await probeOnce(t, s, dnsInfo);
    probes.push(r);
    consecutiveFail = r.ok ? 0 : consecutiveFail + 1;

    if (r.ok && r.body) {
      const tr = parseTrace(r.body);
      if (tr && tr.ip) traceInfo = tr;
    }

    emit({
      type: 'probe', id: t.id, index: i,
      ok: r.ok, ms: r.ms, status: r.status || null,
      kind: r.kind || null, error: r.error || null,
      band: r.ok ? band(r.ms) : 'fail',
      trace: r.ok && r.body ? parseTrace(r.body) : null,
    });

    if (!r.ok && r.kind === 'dns') break;
    // 连续两次失败就直接判定为不可达，避免所有被墙节点都耗满超时
    if (consecutiveFail >= 2) break;
    if (i < s.probes - 1) await sleep(100);
  }

  const summary = summarize(t, probes, dnsInfo);
  if (traceInfo) summary.egressIp = traceInfo.ip;
  emit({ type: 'target', id: t.id, ...summary });
  return summary;
}

function summarize(t, probes, dnsInfo) {
  const oks = probes.filter((p) => p.ok);
  const med = oks.length ? Math.round(median(oks.map((p) => p.ms))) : null;
  const best = oks.length ? Math.min(...oks.map((p) => p.ms)) : null;
  const failed = probes.find((p) => !p.ok);
  return {
    id: t.id,
    success: oks.length,
    total: probes.length,
    median: med,
    best,
    grade: oks.length ? band(med) : 'fail',
    status: oks.length ? oks[oks.length - 1].status : null,
    kind: oks.length ? null : (failed && failed.kind) || 'error',
    error: oks.length ? null : (failed && failed.error) || 'unknown',
    dnsMs: dnsInfo ? dnsInfo.ms : null,
    dnsIp: (dnsInfo && dnsInfo.ip) || null,
    dnsFake: !!(dnsInfo && dnsInfo.fakeIp),
    probes: probes.map((p) => ({ ok: !!p.ok, ms: p.ms, status: p.status || null, kind: p.kind || null, error: p.error || null })),
  };
}

function parseTrace(text) {
  const out = {};
  String(text).split('\n').forEach((line) => {
    const i = line.indexOf('=');
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  });
  return Object.keys(out).length ? out : null;
}

/* ------------------------------------------------------------------ */
/* 通用 HTTP 抓取（用于 IP 信息）                                       */
/* ------------------------------------------------------------------ */
async function httpText(url, o = {}) {
  const u = new URL(url);
  const isHttps = u.protocol === 'https:';
  const port = Number(u.port) || (isHttps ? 443 : 80);
  const timeout = o.timeout || 6000;

  if (o.proxy) {
    const r = await rawTlsRequest({
      proxy: o.proxy,
      host: u.hostname,
      port,
      secure: isHttps,
      path: u.pathname + u.search,
      timeout,
      collectBody: true,
    });
    if (!r.ok) return { ok: false, error: r.error, url };
    const chunked = /transfer-encoding:\s*chunked/i.test(r.headerBlock || '');
    return { ok: true, status: r.status, text: chunked ? dechunk(r.text || '') : (r.text || ''), ms: r.ms, url };
  }

  const start = now();
  return new Promise((resolve) => {
    let settled = false;
    const finish = (r) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ...r, ms: Math.round(now() - start), url });
    };
    const timer = setTimeout(() => finish({ ok: false, error: 'timeout' }), timeout);

    const mod = isHttps ? https : http;
    const opts = {
      method: 'GET',
      host: u.hostname,
      port,
      path: u.pathname + u.search,
      agent: false,
      headers: {
        'User-Agent': UA,
        Accept: 'application/json,text/plain,*/*',
        'Accept-Encoding': 'identity',
        ...(o.headers || {}),
      },
    };
    if (isHttps) opts.servername = u.hostname;

    let req;
    try {
      req = mod.request(opts, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { if (body.length < 40000) body += c; });
        res.on('end', () => finish({ ok: true, status: res.statusCode, text: body }));
      });
    } catch (e) {
      return finish({ ok: false, error: e.code || e.message });
    }
    req.on('error', (e) => finish({ ok: false, error: e.code || e.message }));
    req.end();
  });
}

const safeJson = (text) => { try { return JSON.parse(text); } catch { return null; } };

/* ------------------------------------------------------------------ */
/* 任意 IP 归属查询（供前端查看“浏览器出口”的国家）                      */
/* ------------------------------------------------------------------ */
async function geoLookup(ip) {
  // 1) ipwho.is：HTTPS、字段完整
  const r1 = await httpText(`https://ipwho.is/${encodeURIComponent(ip)}`, { timeout: 5000 });
  const j1 = r1.ok ? safeJson(r1.text) : null;
  if (j1 && j1.success) {
    const conn = j1.connection || {};
    return {
      ok: true, ip,
      country: j1.country || '', countryCode: j1.country_code || '',
      city: j1.city || '', region: j1.region || '',
      isp: conn.isp || conn.org || '', asn: conn.asn ? 'AS' + conn.asn : '', flags: {},
    };
  }

  // 2) ip.sb
  const r2 = await httpText(`https://api.ip.sb/geoip/${encodeURIComponent(ip)}`, { timeout: 5000, headers: { 'User-Agent': UA } });
  const j2 = r2.ok ? safeJson(r2.text) : null;
  if (j2 && j2.ip) {
    return {
      ok: true, ip,
      country: j2.country || '', countryCode: j2.country_code || '',
      city: j2.city || '', region: j2.region || '',
      isp: j2.isp || j2.organization || '', asn: j2.asn ? 'AS' + j2.asn : '', flags: {},
    };
  }

  // 3) ip-api（纯 HTTP，可能被限流）
  const r3 = await httpText(`http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,country,countryCode,city,regionName,isp,as,proxy,hosting`, { timeout: 5000 });
  const j3 = r3.ok ? safeJson(r3.text) : null;
  if (j3 && j3.status === 'success') {
    return {
      ok: true, ip,
      country: j3.country || '', countryCode: j3.countryCode || '',
      city: j3.city || '', region: j3.regionName || '',
      isp: j3.isp || '', asn: j3.as || '',
      flags: { proxy: !!j3.proxy, hosting: !!j3.hosting },
    };
  }

  return { ok: false, ip };
}

/* ------------------------------------------------------------------ */
/* 出口 IP 检测（多源交叉校验）                                         */
/* ------------------------------------------------------------------ */
async function detectIP(s) {
  const opts = { timeout: Math.max(4500, s.timeout), proxy: s.proxy };
  const started = now();

  const jobs = [
    httpText('https://www.cloudflare.com/cdn-cgi/trace', opts).then((r) => ({ name: 'Cloudflare Trace', ...r })),
    httpText('http://ip-api.com/json/?fields=status,country,countryCode,regionName,city,isp,org,as,asname,mobile,proxy,hosting,query,timezone', opts).then((r) => ({ name: 'ip-api', ...r })),
    httpText('https://ipinfo.io/json', opts).then((r) => ({ name: 'ipinfo.io', ...r })),
    httpText('https://api.myip.com', opts).then((r) => ({ name: 'myip.com', ...r })),
    httpText('https://api.ip.sb/geoip', { ...opts, headers: { 'User-Agent': UA, Accept: 'application/json' } }).then((r) => ({ name: 'ip.sb', ...r })),
  ];

  const settled = await Promise.all(jobs.map((p) => p.catch((e) => ({ ok: false, error: String((e && e.code) || e.message || e) }))));

  const cf = settled[0] && settled[0].ok ? parseTrace(settled[0].text) : null;
  const ipApi = settled[1] && settled[1].ok ? safeJson(settled[1].text) : null;
  const ipInfo = settled[2] && settled[2].ok ? safeJson(settled[2].text) : null;
  const myip = settled[3] && settled[3].ok ? safeJson(settled[3].text) : null;
  const ipSb = settled[4] && settled[4].ok ? safeJson(settled[4].text) : null;

  const ip = (cf && cf.ip) || (ipApi && ipApi.status === 'success' && ipApi.query) || (ipInfo && ipInfo.ip) || (myip && myip.ip) || (ipSb && ipSb.ip) || null;

  const sources = [
    { name: 'Cloudflare', ok: !!(cf && cf.ip), ip: cf ? cf.ip : null, geo: cf ? cf.loc : null, ms: settled[0] ? settled[0].ms : null, note: cf ? `colo ${cf.colo || '?'} · warp ${cf.warp || '?'}` : (settled[0] && settled[0].error) },
    { name: 'ip-api', ok: !!(ipApi && ipApi.status === 'success'), ip: ipApi ? ipApi.query : null, geo: ipApi ? `${ipApi.country || ''} ${ipApi.city || ''}`.trim() : null, ms: settled[1] ? settled[1].ms : null, note: ipApi ? `${ipApi.isp || ''}` : (settled[1] && settled[1].error) },
    { name: 'ipinfo.io', ok: !!(ipInfo && ipInfo.ip), ip: ipInfo ? ipInfo.ip : null, geo: ipInfo ? `${ipInfo.country || ''} ${ipInfo.city || ''}`.trim() : null, ms: settled[2] ? settled[2].ms : null, note: ipInfo ? (ipInfo.org || '') : (settled[2] && settled[2].error) },
    { name: 'myip.com', ok: !!(myip && myip.ip), ip: myip ? myip.ip : null, geo: myip ? `${myip.country || ''}`.trim() : null, ms: settled[3] ? settled[3].ms : null, note: myip ? (myip.country_code || '') : (settled[3] && settled[3].error) },
    { name: 'ip.sb', ok: !!(ipSb && ipSb.ip), ip: ipSb ? ipSb.ip : null, geo: ipSb ? `${ipSb.country || ''} ${ipSb.city || ''}`.trim() : null, ms: settled[4] ? settled[4].ms : null, note: ipSb ? (ipSb.asn_organization || '') : (settled[4] && settled[4].error) },
  ];

  const stat = (cf && cf.http) || '';
  return {
    ok: !!ip,
    ip,
    country: (ipApi && ipApi.country) || (ipInfo && ipInfo.country) || (myip && myip.country) || (ipSb && ipSb.country) || '',
    countryCode: (ipApi && ipApi.countryCode) || (ipInfo && ipInfo.country) || (myip && myip.country_code) || '',
    city: (ipApi && ipApi.city) || (ipInfo && ipInfo.city) || (ipSb && ipSb.city) || '',
    region: (ipApi && ipApi.regionName) || (ipInfo && ipInfo.region) || '',
    isp: (ipApi && (ipApi.isp || ipApi.org)) || (ipInfo && ipInfo.org) || (myip && myip.name) || (ipSb && ipSb.isp) || '',
    asn: (ipApi && ipApi.as) || (ipSb && ipSb.asn ? ('AS' + ipSb.asn) : '') || '',
    timezone: (ipApi && ipApi.timezone) || (ipInfo && ipInfo.timezone) || '',
    flags: {
      proxy: !!(ipApi && ipApi.proxy),
      hosting: !!(ipApi && ipApi.hosting),
      mobile: !!(ipApi && ipApi.mobile),
      warp: !!(cf && cf.warp === 'on'),
    },
    colo: (cf && cf.colo) || '',
    warp: (cf && cf.warp) || 'off',
    httpProto: stat,
    tls: (cf && cf.tls) || '',
    sources,
    consistent: (() => {
      const uniq = new Set(sources.filter((x) => x.ok && x.ip).map((x) => x.ip));
      return uniq.size <= 1;
    })(),
    viaProxy: !!s.proxy,
    elapsed: Math.round(now() - started),
  };
}

/* ------------------------------------------------------------------ */
/* 本机常见代理端口探测（仅用于在设置里给出提示，不自动启用）            */
/* ------------------------------------------------------------------ */
function detectLocalProxy() {
  const ports = [7890, 7897, 10809, 1080, 7891, 10808];
  return new Promise((resolve) => {
    const tryPort = (i) => {
      if (i >= ports.length) return resolve('');
      const port = ports[i];
      const sock = net.connect({ host: '127.0.0.1', port });
      let done = false;
      const timer = setTimeout(() => { if (!done) { done = true; sock.destroy(); tryPort(i + 1); } }, 300);
      sock.once('connect', () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        sock.destroy();
        resolve('http://127.0.0.1:' + port);
      });
      sock.once('error', () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        tryPort(i + 1);
      });
    };
    tryPort(0);
  });
}

/* ------------------------------------------------------------------ */
/* 读取 Windows 系统代理（浏览器用的就是这一条，拿来对齐最省事）          */
/* ------------------------------------------------------------------ */
function detectSystemProxy() {
  if (process.platform !== 'win32') return Promise.resolve('');
  return new Promise((resolve) => {
    exec('reg query "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings" /v ProxyEnable', (e1, out1) => {
      const enabled = /ProxyEnable\s+REG_DWORD\s+0x1/i.test(String(out1 || ''));
      if (!enabled) return resolve('');
      exec('reg query "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings" /v ProxyServer', (e2, out2) => {
        const m = String(out2 || '').match(/ProxyServer\s+REG_SZ\s+(.+)/i);
        resolve(m ? m[1].trim() : '');
      });
    });
  });
}

/* ------------------------------------------------------------------ */
/* 并发池                                                              */
/* ------------------------------------------------------------------ */
async function pool(items, n, fn) {
  const queue = items.slice();
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (queue.length) {
      const item = queue.shift();
      try { await fn(item); } catch (e) { /* 单个目标异常不影响整体 */ }
    }
  });
  await Promise.all(workers);
}

/* ------------------------------------------------------------------ */
/* 路由                                                                */
/* ------------------------------------------------------------------ */
function sendJson(res, data, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

function readJson(req) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (c) => { if (body.length < 1e5) body += c; });
    req.on('end', () => resolve(safeJson(body) || {}));
    req.on('error', () => resolve({}));
  });
}

async function handleRun(req, res) {
  const body = await readJson(req);
  const s = normSettings(body);
  const ids = Array.isArray(body.ids) ? body.ids : null;
  const list = ids ? TARGETS.filter((t) => ids.includes(t.id)) : TARGETS;

  res.writeHead(200, {
    'Content-Type': 'application/x-ndjson; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Accel-Buffering': 'no',
  });

  let closed = false;
  res.on('close', () => { closed = true; });
  const send = (obj) => { if (!closed) { try { res.write(JSON.stringify(obj) + '\n'); } catch { closed = true; } } };
  const startedAt = Date.now();

  send({
    type: 'start',
    targets: list.map(publicTarget),
    settings: { probes: s.probes, timeout: s.timeout, concurrency: s.concurrency, proxy: s.proxy ? s.proxy.label : '' },
    total: list.length,
    startedAt,
  });

  const ipTask = detectIP(s)
    .then((ip) => send({ type: 'ip', data: ip }))
    .catch((e) => send({ type: 'ip', data: { ok: false, ip: null, error: String(e.message || e) } }));

  const ctx = { dns: new Map() };
  const summaries = [];

  await pool(list, s.concurrency, async (t) => {
    if (closed) return;
    const sum = await runTarget(t, s, ctx, send, () => closed);
    summaries.push(sum);
  });

  await ipTask.catch(() => {});

  if (!closed) {
    try {
      send({ type: 'done', elapsed: Date.now() - startedAt, summaries, finishedAt: Date.now() });
      res.end();
    } catch { /* ignore */ }
  }
}

function serveStatic(pathname, res) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const abs = path.resolve(PUBLIC_DIR, '.' + rel);
  if (!abs.startsWith(PUBLIC_DIR)) {
    res.writeHead(403); res.end('forbidden'); return;
  }
  fs.readFile(abs, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Not Found'); return; }
    const ext = path.extname(abs).toLowerCase();
    const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
    res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(buf);
  });
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  try {
    if (u.pathname === '/api/config') {
      return sendJson(res, {
        version: VERSION,
        groups: GROUPS,
        targets: TARGETS.map(publicTarget),
        settings: { probes: DEFAULT_SETTINGS.probes, timeout: DEFAULT_SETTINGS.timeout, concurrency: DEFAULT_SETTINGS.concurrency, proxy: '' },
        env: {
          proxy: process.env.HTTPS_PROXY || process.env.HTTP_PROXY || '',
          localProxy: await detectLocalProxy(),
          systemProxy: await detectSystemProxy(),
        },
      });
    }
    if (u.pathname === '/api/run' && req.method === 'POST') return handleRun(req, res);
    if (u.pathname === '/api/ip') {
      const s = normSettings({ timeout: 6000 });
      return sendJson(res, await detectIP(s));
    }
    if (u.pathname === '/api/geo') {
      const ip = (u.searchParams.get('ip') || '').trim();
      if (!/^[0-9a-fA-F:.]{3,45}$/.test(ip)) return sendJson(res, { ok: false, error: 'invalid ip' }, 400);
      return sendJson(res, await geoLookup(ip));
    }
    if (u.pathname === '/api/ping') return sendJson(res, { ok: true, time: Date.now(), version: VERSION });
    if (u.pathname.startsWith('/api/')) return sendJson(res, { error: 'not found' }, 404);
    return serveStatic(u.pathname, res);
  } catch (e) {
    if (!res.headersSent) sendJson(res, { error: String(e.message || e) }, 500);
    else try { res.end(); } catch {}
  }
});

/* ------------------------------------------------------------------ */
/* 启动                                                                */
/* ------------------------------------------------------------------ */
let port = PORT_START;

function openBrowser(url) {
  if (process.env.NO_OPEN) return;
  const cmd = process.platform === 'win32' ? `start "" "${url}"`
    : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
  exec(cmd, () => {});
}

function listen(p) {
  server.removeAllListeners('error');
  server.once('error', (err) => {
    if (err.code === 'EADDRINUSE' && p < PORT_START + 12) {
      console.log(`端口 ${p} 被占用，尝试 ${p + 1} ...`);
      listen(p + 1);
    } else {
      console.error('启动失败：' + err.message);
      process.exit(1);
    }
  });
  server.listen(p, '127.0.0.1', () => {
    const url = `http://127.0.0.1:${p}`;
    console.log('');
    console.log('  NetPulse · 本机网络连通性面板  v' + VERSION);
    console.log('  ' + url);
    console.log('  探测目标 ' + TARGETS.length + ' 个 · 仅监听本机 127.0.0.1');
    console.log('  按 Ctrl+C 退出');
    console.log('');
    openBrowser(url);
  });
}

listen(port);
