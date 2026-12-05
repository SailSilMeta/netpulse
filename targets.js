'use strict';

// 探测目标：每个目标用一条极轻量、稳定的 HTTPS 路径
// 只要 TCP + TLS 握手完成并拿到 HTTP 响应（含 401/403），即视为“可达”
module.exports = [
  // ---------- 国际软件 ----------
  { id: 'google',      name: 'Google',       group: 'software', host: 'www.google.com',        path: '/generate_204',            abbr: 'G',  color: '#4285F4', tag: '搜索 / 生态基础服务' },
  { id: 'youtube',     name: 'YouTube',      group: 'software', host: 'www.youtube.com',       path: '/generate_204',            abbr: 'YT', color: '#FF0033', tag: '视频流媒体' },
  { id: 'github',      name: 'GitHub',       group: 'software', host: 'github.com',            path: '/favicon.ico',             abbr: 'GH', color: '#8b949e', tag: '代码托管 / CI' },
  { id: 'cloudflare',  name: 'Cloudflare',   group: 'software', host: 'www.cloudflare.com',    path: '/cdn-cgi/trace',           abbr: 'CF', color: '#F38020', tag: 'CDN / 网络基建', capture: 'trace' },
  { id: 'apple',       name: 'Apple',        group: 'software', host: 'www.apple.com',         path: '/library/test/success.html', abbr: 'A', color: '#c9d1d9', tag: '苹果生态 / App Store' },
  { id: 'amazon',      name: 'Amazon',       group: 'software', host: 'www.amazon.com',        path: '/robots.txt',              abbr: 'AZ', color: '#FF9900', tag: '电商 / AWS' },
  { id: 'wikipedia',   name: 'Wikipedia',    group: 'software', host: 'en.wikipedia.org',      path: '/robots.txt',              abbr: 'W',  color: '#e8eaed', tag: '维基百科' },
  { id: 'microsoft',   name: 'Microsoft',    group: 'software', host: 'www.microsoft.com',     path: '/robots.txt',              abbr: 'MS', color: '#5bb8ff', tag: '微软生态 / 商店' },
  { id: 'x',           name: 'X / Twitter',  group: 'software', host: 'x.com',                 path: '/robots.txt',              abbr: 'X',  color: '#e8eaed', tag: '社交平台' },
  { id: 'netflix',     name: 'Netflix',      group: 'software', host: 'www.netflix.com',       path: '/robots.txt',              abbr: 'N',  color: '#E50914', tag: '流媒体视频' },
  { id: 'spotify',     name: 'Spotify',      group: 'software', host: 'open.spotify.com',      path: '/robots.txt',              abbr: 'S',  color: '#1DB954', tag: '音乐流媒体' },
  { id: 'steam',       name: 'Steam',        group: 'software', host: 'store.steampowered.com', path: '/robots.txt',             abbr: 'ST', color: '#66c0f4', tag: '游戏平台 / 商店' },
  { id: 'docker',      name: 'Docker Hub',   group: 'software', host: 'hub.docker.com',        path: '/',                        abbr: 'DH', color: '#2496ED', tag: '容器镜像仓库' },
  { id: 'npm',         name: 'npm Registry', group: 'software', host: 'registry.npmjs.org',    path: '/-/ping',                  abbr: 'NP', color: '#CB3837', tag: 'Node 包仓库' },
  { id: 'instagram',   name: 'Instagram',    group: 'software', host: 'www.instagram.com',     path: '/robots.txt',              abbr: 'IG', color: '#E1306C', tag: '社交 / Meta' },
  { id: 'telegram',    name: 'Telegram',     group: 'software', host: 'telegram.org',          path: '/',                        abbr: 'TG', color: '#2AABEE', tag: '即时通讯' },
  { id: 'discord',     name: 'Discord',      group: 'software', host: 'discord.com',           path: '/robots.txt',              abbr: 'DC', color: '#5865F2', tag: '语音社区' },

  // ---------- AI 服务（Web 端） ----------
  { id: 'chatgpt',     name: 'ChatGPT',      group: 'ai',       host: 'chatgpt.com',           path: '/',                        abbr: 'GPT', color: '#10a37f', tag: 'OpenAI 对话端' },
  { id: 'claude',      name: 'Claude',       group: 'ai',       host: 'claude.ai',             path: '/',                        abbr: 'CL', color: '#D97757', tag: 'Anthropic 对话端' },
  { id: 'gemini',      name: 'Gemini',       group: 'ai',       host: 'gemini.google.com',     path: '/',                        abbr: 'GM', color: '#4285F4', tag: 'Google Gemini' },
  { id: 'grok',        name: 'Grok',         group: 'ai',       host: 'grok.com',              path: '/',                        abbr: 'GK', color: '#e8eaed', tag: 'xAI 对话端' },
  { id: 'perplexity',  name: 'Perplexity',   group: 'ai',       host: 'www.perplexity.ai',     path: '/',                        abbr: 'PX', color: '#20808D', tag: 'AI 搜索' },
  { id: 'copilot',     name: 'Copilot',      group: 'ai',       host: 'copilot.microsoft.com', path: '/',                        abbr: 'CP', color: '#5bb8ff', tag: '微软 Copilot' },
  { id: 'huggingface', name: 'Hugging Face', group: 'ai',       host: 'huggingface.co',        path: '/',                        abbr: 'HF', color: '#FFD21E', tag: '开源模型社区' },
  { id: 'poe',         name: 'Poe',          group: 'ai',       host: 'poe.com',               path: '/',                        abbr: 'PO', color: '#5D5CDE', tag: 'Quora Poe' },

  // ---------- AI 平台 API ----------
  { id: 'openai-api',    name: 'OpenAI API',    group: 'api', host: 'api.openai.com',                   path: '/v1/models', abbr: 'OA', color: '#10a37f', tag: 'GPT / 兼容接口' },
  { id: 'anthropic-api', name: 'Anthropic API', group: 'api', host: 'api.anthropic.com',                path: '/v1/models', abbr: 'AN', color: '#D97757', tag: 'Claude API' },
  { id: 'google-api',    name: 'Google AI API', group: 'api', host: 'generativelanguage.googleapis.com', path: '/v1beta/models', abbr: 'GA', color: '#4285F4', tag: 'Gemini API' },
  { id: 'xai-api',       name: 'xAI API',       group: 'api', host: 'api.x.ai',                         path: '/v1/models', abbr: 'XA', color: '#e8eaed', tag: 'Grok API' },
  { id: 'mistral-api',   name: 'Mistral API',   group: 'api', host: 'api.mistral.ai',                   path: '/v1/models', abbr: 'MI', color: '#FA520F', tag: 'Mistral API' },
  { id: 'cohere-api',    name: 'Cohere API',    group: 'api', host: 'api.cohere.ai',                    path: '/v1/models', abbr: 'CO', color: '#39594D', tag: 'Cohere API' },
  { id: 'groq-api',      name: 'Groq API',      group: 'api', host: 'api.groq.com',                     path: '/openai/v1/models', abbr: 'GQ', color: '#F55036', tag: '低延迟推理云' },
  { id: 'openrouter',    name: 'OpenRouter',    group: 'api', host: 'openrouter.ai',                    path: '/api/v1/models', abbr: 'OR', color: '#6467f2', tag: '模型聚合路由' },
  { id: 'together',      name: 'Together AI',   group: 'api', host: 'api.together.xyz',                 path: '/v1/models', abbr: 'TG', color: '#0f6fff', tag: '托管推理 API' },
  { id: 'replicate',     name: 'Replicate',     group: 'api', host: 'api.replicate.com',                path: '/v1/models', abbr: 'RP', color: '#e8eaed', tag: '模型托管 / 生成' },
  { id: 'fireworks',     name: 'Fireworks AI',  group: 'api', host: 'api.fireworks.ai',                 path: '/inference/v1/models', abbr: 'FW', color: '#ff5f1f', tag: '推理云 API' },
  { id: 'cerebras',      name: 'Cerebras',      group: 'api', host: 'api.cerebras.ai',                  path: '/v1/models', abbr: 'CB', color: '#ff9d00', tag: '晶圆级推理云' },
];
