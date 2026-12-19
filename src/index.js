// Sakura Blog for Cloudflare Workers + D1.
// Single-file Worker, zero runtime dependencies.

const DEFAULT_SETTINGS = {
  site_title: '蚂蚁小窝',
  site_subtitle: '把喜欢的故事，写进春天的风里',
  author_name: '站长',
  author_bio: '喜欢二次元、日常和一切闪闪发光的小事。',
  announcement: '',
  about_content: '## 关于我\n\n这里是我的小小博客。会记录番剧、游戏、日常，还有那些一闪而过的心情。\n\n愿你也能在这里找到一点温柔。',
  avatar_url: '/media/fYo5pOTKdd8ZvjUi2KaW7Q.png',
  hero_image: '',
  social_links: '',
  friend_links: '',
  wechat_name: '蚂蚁软件合集',
  wechat_qr: '/media/5M737gBiurX64lZud54gbQ.jpg',
  music_playlist: '',
  theme: 'sakura',
  template: 'classic',
};

const THEMES = ['sakura', 'ocean', 'mint', 'grape', 'sunset', 'starry'];
function normalizeTheme(value) {
  const theme = String(value ?? '').trim().toLowerCase();
  return THEMES.includes(theme) ? theme : 'sakura';
}

// Frontend templates (layout), independent from colour skins above.
const TEMPLATES = ['classic', 'magazine', 'minimal', 'immersive'];
function normalizeTemplate(value) {
  const template = String(value ?? '').trim().toLowerCase();
  return TEMPLATES.includes(template) ? template : 'classic';
}

const DEFAULT_PLAYLIST = [
  { title: 'SoundHelix Song 1', artist: 'SoundHelix', url: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-1.mp3', cover: '', hidden: false },
  { title: 'SoundHelix Song 2', artist: 'SoundHelix', url: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-2.mp3', cover: '', hidden: false },
  { title: 'SoundHelix Song 3', artist: 'SoundHelix', url: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-3.mp3', cover: '', hidden: false },
  { title: 'Carefree', artist: 'Kevin MacLeod', url: 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/Carefree.mp3', cover: '', hidden: false },
  { title: 'Wallpaper', artist: 'Kevin MacLeod', url: 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/Wallpaper.mp3', cover: '', hidden: false },
];

// Playlist storage: JSON array [{title,artist,url,cover,hidden}] edited in
// the admin visual editor. The legacy line format (歌名 · 歌手|直链URL per
// line) is still parsed so old settings keep working until re-saved.
function normalizeTrack(item) {
  if (!item || typeof item !== 'object') return null;
  let title = clampText(item.title, 80);
  let artist = clampText(item.artist, 60);
  if (!title && item.name) {
    const name = clampText(item.name, 120);
    const at = name.lastIndexOf(' · ');
    if (at > 0) { title = clampText(name.slice(0, at), 80); artist = artist || clampText(name.slice(at + 3), 60); }
    else title = name;
  }
  const url = sanitizeUrl(item.url);
  const coverRaw = clampText(item.cover, 1000);
  const cover = coverRaw ? sanitizeUrl(coverRaw) : '';
  if (!title || !url || url.startsWith('preset:')) return null;
  if (coverRaw && (!cover || cover.startsWith('preset:'))) return null;
  return { title, artist, url, cover, hidden: item.hidden === true || item.hidden === 1 || item.hidden === '1' };
}
function parsePlaylistAll(raw) {
  const text = String(raw || '').trim();
  if (!text) return DEFAULT_PLAYLIST.map(t => ({ ...t }));
  if (text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) {
        // A saved JSON array is authoritative, even when empty or every
        // track is hidden (the owner deleted/hid them on purpose).
        return parsed.slice(0, 50).map(normalizeTrack).filter(Boolean);
      }
    } catch (_) { /* fall through to legacy/default */ }
    return DEFAULT_PLAYLIST.map(t => ({ ...t }));
  }
  const tracks = [];
  for (const line of text.split(/\r?\n/)) {
    const row = line.trim();
    if (!row) continue;
    const sep = row.indexOf('|');
    if (sep < 0) continue;
    const track = normalizeTrack({ name: row.slice(0, sep), url: row.slice(sep + 1).trim() });
    if (track) tracks.push(track);
    if (tracks.length >= 50) break;
  }
  return tracks.length ? tracks : DEFAULT_PLAYLIST.map(t => ({ ...t }));
}
// Front-end playlist: hidden tracks are skipped entirely.
function parsePlaylist(raw) {
  return parsePlaylistAll(raw).filter(t => !t.hidden);
}
// Validate + normalize a playlist submitted from the admin. Returns the
// JSON string to store ('' keeps the default playlist). Throws HttpError
// with a friendly message on bad rows. Blank rows are dropped.
function normalizePlaylistSetting(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return '';
  let items;
  if (text.startsWith('[')) {
    try { items = JSON.parse(text); } catch (_) { throw new HttpError(400, '歌单数据不正确，请刷新后台后重试'); }
    if (!Array.isArray(items)) throw new HttpError(400, '歌单数据不正确，请刷新后台后重试');
  } else {
    items = text.split(/\r?\n/).map(line => {
      const row = line.trim();
      if (!row) return null;
      const sep = row.indexOf('|');
      if (sep < 0) return { name: row, url: '' };
      return { name: row.slice(0, sep), url: row.slice(sep + 1).trim() };
    }).filter(Boolean);
  }
  if (items.length > 50) throw new HttpError(400, '歌单最多 50 首');
  const tracks = [];
  for (const item of items) {
    const blank = !item || (!clampText(item.title, 80) && !clampText(item.name, 120) && !clampText(item.artist, 60) && !clampText(item.url, 1000) && !clampText(item.cover, 1000));
    if (blank) continue;
    const track = normalizeTrack(item);
    if (!track) {
      const label = clampText(item && (item.title || item.name), 40) || '未命名歌曲';
      throw new HttpError(400, '「' + label + '」填写不正确：歌名不能为空，音乐链接和封面图需为 http/https 或 /media/ 地址');
    }
    tracks.push(track);
  }
  return JSON.stringify(tracks);
}


// Friend links storage: JSON array [{name,url,desc,icon,hidden}] edited in
// the admin visual editor. Legacy lines (名称|链接|描述, optional 4th icon
// field) are still parsed so old settings keep working until re-saved.
function normalizeFriend(item) {
  if (!item || typeof item !== 'object') return null;
  const name = clampText(item.name, 60);
  const url = sanitizeUrl(item.url);
  const desc = clampText(item.desc, 300);
  const iconRaw = clampText(item.icon, 1000);
  const icon = iconRaw ? sanitizeUrl(iconRaw) : '';
  if (!name || !url || !/^https?:\/\//.test(url)) return null;
  if (iconRaw && (!icon || icon.startsWith('preset:'))) return null;
  return { name, url, desc, icon, hidden: item.hidden === true || item.hidden === 1 || item.hidden === '1' };
}
function parseFriendLinksAll(raw) {
  const text = String(raw || '').trim();
  if (!text) return [];
  if (text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) return parsed.slice(0, 60).map(normalizeFriend).filter(Boolean);
    } catch (_) { /* fall through */ }
    return [];
  }
  const friends = [];
  for (const line of text.split(/\r?\n/)) {
    const row = line.trim();
    if (!row) continue;
    const parts = row.split('|').map(part => part.trim());
    let item = null;
    if (parts.length >= 2) item = { name: parts[0], url: parts[1], desc: parts[2] || '', icon: parts[3] || '' };
    else {
      const match = row.match(/^(\S+)\s+(https?:\/\/\S+)$/);
      if (match) item = { name: match[1], url: match[2] };
      else if (/^https?:\/\//.test(row)) item = { name: row.replace(/^https?:\/\//, '').split('/')[0], url: row };
    }
    const friend = item && normalizeFriend(item);
    if (friend) friends.push(friend);
    if (friends.length >= 60) break;
  }
  return friends;
}
function parseFriendLinks(raw) {
  return parseFriendLinksAll(raw).filter(f => !f.hidden);
}
function normalizeFriendLinksSetting(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return '';
  let items;
  if (text.startsWith('[')) {
    try { items = JSON.parse(text); } catch (_) { throw new HttpError(400, '友链数据不正确，请刷新后台后重试'); }
    if (!Array.isArray(items)) throw new HttpError(400, '友链数据不正确，请刷新后台后重试');
  } else {
    items = text.split(/\r?\n/).map(line => {
      const row = line.trim();
      if (!row) return null;
      const parts = row.split('|').map(part => part.trim());
      if (parts.length >= 2) return { name: parts[0], url: parts[1], desc: parts[2] || '', icon: parts[3] || '' };
      return { name: row, url: '' };
    }).filter(Boolean);
  }
  if (items.length > 60) throw new HttpError(400, '友情链接最多 60 条');
  const friends = [];
  for (const item of items) {
    const blank = !item || (!clampText(item.name, 60) && !clampText(item.url, 1000) && !clampText(item.desc, 300) && !clampText(item.icon, 1000));
    if (blank) continue;
    const friend = normalizeFriend(item);
    if (!friend) {
      const label = clampText(item && item.name, 40) || '未命名友链';
      throw new HttpError(400, '「' + label + '」填写不正确：名称不能为空，链接需为 http/https 地址，图标需为 http/https 或 /media/ 地址');
    }
    friends.push(friend);
  }
  return JSON.stringify(friends);
}

const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' https: data: blob:; media-src 'self' https: blob:; frame-src https: http:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
};

function nowIso() { return new Date().toISOString(); }
function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}
function escapeAttr(value) { return escapeHtml(value); }
function clampText(value, max) { return String(value ?? '').trim().slice(0, max); }
function parseTags(value) {
  if (Array.isArray(value)) return [...new Set(value.map(v => clampText(v, 30)).filter(Boolean))].slice(0, 10);
  const raw = String(value ?? '').trim();
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parseTags(parsed);
  } catch (_) { /* comma-separated fallback */ }
  return [...new Set(raw.split(/[,，]/).map(v => clampText(v, 30)).filter(Boolean))].slice(0, 10);
}
function slugify(value, fallbackPrefix = 'post') {
  const slug = String(value ?? '').toLowerCase().trim()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return slug || `${fallbackPrefix}-${Date.now().toString(36)}`;
}
function formatDate(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value).slice(0, 10);
  return new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
function formatDateTime(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value).slice(0, 16).replace('T', ' ');
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(d);
}
function sanitizeUrl(value) {
  const raw = clampText(value, 1000);
  if (!raw) return '';
  if (raw.startsWith('preset:')) {
    const preset = raw.slice(7);
    return ['sakura', 'sky', 'night', 'matcha', 'peach'].includes(preset) ? raw : 'preset:sakura';
  }
  if (/^\/media\/[A-Za-z0-9_-]+(\.[a-z0-9]+)?$/.test(raw)) return raw;
  try {
    const url = new URL(raw);
    return ['http:', 'https:'].includes(url.protocol) ? url.toString() : '';
  } catch (_) { return ''; }
}
const DEFAULT_COVER_IMAGE = '/media/hero-default.jpg';
const DEFAULT_LOGO_IMAGE = '/media/fYo5pOTKdd8ZvjUi2KaW7Q.png';
function logoUrl(settings) {
  const avatar = sanitizeUrl(settings?.avatar_url);
  return avatar && !avatar.startsWith('preset:') ? avatar : DEFAULT_LOGO_IMAGE;
}
const DEFAULT_COVER_POSITIONS = ['72% 30%', '68% 26%', '76% 34%', '70% 38%'];
function coverHtml(post, className = 'cover') {
  const cover = sanitizeUrl(post.cover);
  const isDefault = !cover || cover.startsWith('preset:');
  const src = isDefault ? DEFAULT_COVER_IMAGE : cover;
  const position = DEFAULT_COVER_POSITIONS[Math.abs(Number(post.id) || 0) % DEFAULT_COVER_POSITIONS.length];
  const style = isDefault ? ` style="object-position:${position}"` : '';
  const defaultClass = isDefault ? ' cover-default' : '';
  return `<div class="${className}${defaultClass}"><img src="${escapeAttr(src)}" alt="${escapeAttr(post.title || '文章封面')}" loading="lazy" referrerpolicy="no-referrer"${style}></div>`;
}
function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY_HEADERS, ...extraHeaders },
  });
}
function html(body, status = 200, extraHeaders = {}) {
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY_HEADERS, ...extraHeaders },
  });
}
function text(body, contentType = 'text/plain; charset=utf-8', status = 200) {
  return new Response(body, { status, headers: { 'Content-Type': contentType, ...SECURITY_HEADERS } });
}
function redirect(location, status = 302) {
  return new Response(null, { status, headers: { Location: location, ...SECURITY_HEADERS } });
}
async function readJson(request, maxLength = 200_000) {
  const length = Number(request.headers.get('content-length') || 0);
  if (length > maxLength) throw new HttpError(413, '请求内容太大了');
  try { return await request.json(); } catch (_) { throw new HttpError(400, '请求格式不正确'); }
}
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
function requireSameOriginHeader(request) {
  // SameSite=Lax cookie + a custom header gives basic CSRF protection for fetch-based mutations.
  if (request.headers.get('x-requested-with') !== 'sakura-blog') {
    throw new HttpError(403, '请求来源校验失败，请刷新页面后重试');
  }
}
function bytesToBase64(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
function base64ToBytes(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
function bytesToBase64Url(bytes) {
  return bytesToBase64(bytes).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}
function randomToken(byteLength = 32) {
  return bytesToBase64Url(crypto.getRandomValues(new Uint8Array(byteLength)));
}
async function sha256Base64(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return bytesToBase64(new Uint8Array(digest));
}
async function hashPassword(password, saltBase64 = null, iterations = 100_000) {
  const salt = saltBase64 ? base64ToBytes(saltBase64) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256,
  );
  return { hash: bytesToBase64(new Uint8Array(bits)), salt: bytesToBase64(salt), iterations };
}
function timingSafeEqual(a, b) {
  const left = String(a); const right = String(b);
  let diff = left.length ^ right.length;
  const len = Math.max(left.length, right.length);
  for (let i = 0; i < len; i++) diff |= (left.charCodeAt(i % Math.max(left.length, 1)) || 0) ^ (right.charCodeAt(i % Math.max(right.length, 1)) || 0);
  return diff === 0;
}
function parseCookies(request) {
  const out = {};
  for (const part of String(request.headers.get('cookie') || '').split(';')) {
    const index = part.indexOf('=');
    if (index > 0) out[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return out;
}
function sessionCookie(request, token, maxAge) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `sakura_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}
function clientIp(request) {
  return request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
}
async function checkRateLimit(db, key, limit, windowSeconds) {
  const now = Math.floor(Date.now() / 1000);
  const row = await db.prepare('SELECT count, window_start FROM rate_limits WHERE key = ?').bind(key).first();
  if (!row || now - row.window_start >= windowSeconds) {
    await db.prepare(`INSERT INTO rate_limits(key, count, window_start) VALUES(?, 1, ?)
      ON CONFLICT(key) DO UPDATE SET count = 1, window_start = excluded.window_start`).bind(key, now).run();
    return true;
  }
  if (row.count >= limit) return false;
  await db.prepare('UPDATE rate_limits SET count = count + 1 WHERE key = ?').bind(key).run();
  return true;
}
async function rateLimitOrThrow(db, request, action, limit, windowSeconds) {
  const key = `${action}:${await sha256Base64(clientIp(request))}`;
  if (!(await checkRateLimit(db, key, limit, windowSeconds))) {
    throw new HttpError(429, '操作太频繁了，请稍后再试');
  }
}

// Minimal, XSS-safe Markdown renderer. Raw HTML is always escaped first.
// Only player.bilibili.com and youtube-nocookie.com embeds are generated.
function mediaExt(url) {
  const match = String(url || '').split(/[?#]/)[0].toLowerCase().match(/\.([a-z0-9]+)$/);
  return match ? match[1] : '';
}
function embedUrl(rawUrl) {
  let url;
  try { url = new URL(rawUrl); } catch (_) { return ''; }
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  if (host === 'player.bilibili.com') {
    const bvid = url.searchParams.get('bvid');
    const aid = url.searchParams.get('aid');
    if (bvid && /^BV[0-9A-Za-z]+$/.test(bvid)) return `https://player.bilibili.com/player.html?bvid=${bvid}&page=1&high_quality=1&danmaku=0`;
    if (aid && /^\d+$/.test(aid)) return `https://player.bilibili.com/player.html?aid=${aid}&page=1&high_quality=1&danmaku=0`;
    return '';
  }
  if (host === 'bilibili.com' || host === 'm.bilibili.com') {
    const bv = url.pathname.match(/\/video\/(BV[0-9A-Za-z]+)/);
    if (bv) return `https://player.bilibili.com/player.html?bvid=${bv[1]}&page=1&high_quality=1&danmaku=0`;
    const av = url.pathname.match(/\/video\/av(\d+)/i);
    if (av) return `https://player.bilibili.com/player.html?aid=${av[1]}&page=1&high_quality=1&danmaku=0`;
    return '';
  }
  if (host === 'youtube-nocookie.com') {
    const id = url.pathname.match(/^\/embed\/([0-9A-Za-z_-]{6,20})$/);
    return id ? `https://www.youtube-nocookie.com/embed/${id[1]}` : '';
  }
  if (host === 'youtube.com' || host === 'm.youtube.com') {
    const id = url.searchParams.get('v') || (url.pathname.match(/^\/(?:shorts|embed)\/([0-9A-Za-z_-]{6,20})$/) || [])[1];
    return id && /^[0-9A-Za-z_-]{6,20}$/.test(id) ? `https://www.youtube-nocookie.com/embed/${id}` : '';
  }
  if (host === 'youtu.be') {
    const id = url.pathname.slice(1);
    return /^[0-9A-Za-z_-]{6,20}$/.test(id) ? `https://www.youtube-nocookie.com/embed/${id}` : '';
  }
  return '';
}
function videoHtml(url, label = '视频') {
  return `<figure class="media-figure"><video controls preload="metadata" playsinline src="${escapeAttr(url)}" aria-label="${escapeAttr(label || '视频')}"></video>${label && label !== '视频' ? `<figcaption>${escapeHtml(label)}</figcaption>` : ''}</figure>`;
}
function audioHtml(url, label = '音频') {
  return `<figure class="media-figure audio-figure"><audio controls preload="metadata" src="${escapeAttr(url)}" aria-label="${escapeAttr(label || '音频')}"></audio>${label && label !== '音频' ? `<figcaption>${escapeHtml(label)}</figcaption>` : ''}</figure>`;
}
function embedHtml(url, label = '视频') {
  const src = embedUrl(url);
  if (!src) return '';
  return `<figure class="media-figure embed-figure"><div class="embed-box"><iframe src="${escapeAttr(src)}" title="${escapeAttr(label || '嵌入视频')}" loading="lazy" allowfullscreen referrerpolicy="strict-origin-when-cross-origin" sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"></iframe></div>${label && label !== '视频' ? `<figcaption>${escapeHtml(label)}</figcaption>` : ''}</figure>`;
}
function imageFigureHtml(url, alt = '', caption = '') {
  const cap = caption || alt;
  return `<figure class="media-figure"><img src="${escapeAttr(url)}" alt="${escapeAttr(alt || cap || '图片')}" loading="lazy" referrerpolicy="no-referrer">${cap ? `<figcaption>${escapeHtml(cap)}</figcaption>` : ''}</figure>`;
}
function webEmbedHtml(rawUrl, height) {
  const url = sanitizeUrl(String(rawUrl || '').trim());
  if (!url || !(/^(https?:\/\/|\/media\/)/.test(url))) return '';
  const h = Math.min(1200, Math.max(200, Number(height) || 520));
  let host = url;
  try { host = new URL(url).hostname; } catch (_) {}
  return `<figure class="media-figure web-embed"><div class="web-embed-box" style="height:${h}px"><iframe src="${escapeAttr(url)}" title="内嵌网页 ${escapeAttr(host)}" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-presentation"></iframe></div><figcaption>内嵌网页 · <a href="${escapeAttr(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(host)} ↗ 在新窗口打开</a></figcaption></figure>`;
}
function friendCardHtml(raw) {
  const parts = String(raw || '').split('|').map((x) => x.trim());
  const name = parts[0] || '';
  const url = sanitizeUrl(parts[1] || '');
  const desc = parts[2] || '';
  const icon = sanitizeUrl(parts[3] || '');
  if (!name || !url || !/^https?:\/\//.test(url)) return '';
  const iconHtml = icon && /^https?:\/\//.test(icon)
    ? `<img class="friend-icon" src="${escapeAttr(icon)}" alt="${escapeAttr(name)}图标" loading="lazy" referrerpolicy="no-referrer">`
    : `<span class="avatar">${escapeHtml(name.slice(0, 1))}</span>`;
  return `<a class="card friend-card friend-inline" href="${escapeAttr(url)}" target="_blank" rel="noopener noreferrer">${iconHtml}<span><h3>${escapeHtml(name)}</h3>${desc ? `<p>${renderInline(escapeHtml(desc))}</p>` : ''}</span><span class="friend-go">去看看 ↗</span></a>`;
}
function downloadCardHtml(raw) {
  const parts = String(raw || '').split('|').map((x) => x.trim());
  const name = parts[0] || '';
  const url = sanitizeUrl(parts[1] || '');
  const desc = parts[2] || '';
  if (!name || !url || !/^https?:\/\//.test(url)) return '';
  return `<a class="dl-card" href="${escapeAttr(url)}" target="_blank" rel="noopener noreferrer"><span class="dl-petal p1"></span><span class="dl-petal p2"></span><span class="dl-petal p3"></span><span class="dl-icon">⬇</span><span class="dl-text"><strong>${escapeHtml(name)}</strong>${desc ? `<small>${escapeHtml(desc)}</small>` : ''}</span><span class="dl-btn">点击下载 ♡</span></a>`;
}
function mediaHtmlForUrl(url, label = '') {
  const ext = mediaExt(url);
  if (['mp4', 'webm'].includes(ext)) return videoHtml(url, label || '视频');
  if (['mp3', 'ogg', 'wav'].includes(ext)) return audioHtml(url, label || '音频');
  if (embedUrl(url)) return embedHtml(url, label || '视频');
  return '';
}
function headingSlug(text, counts) {
  const base = slugify(String(text).replace(/[*_`~[\]()]/g, ''), 'section');
  const seen = counts.get(base) || 0;
  counts.set(base, seen + 1);
  return seen ? `${base}-${seen + 1}` : base;
}
function extractToc(markdown) {
  const counts = new Map();
  const toc = [];
  let inCode = false;
  for (const line of String(markdown ?? '').replace(/\[hide(?:=[^\]]*)?\][\s\S]*?\[\/hide\]/gi, '').replace(/\r\n/g, '\n').split('\n')) {
    if (line.trim().startsWith('```')) { inCode = !inCode; continue; }
    if (inCode) continue;
    const heading = line.match(/^(#{1,4})\s+(.+)$/);
    if (!heading) continue;
    const text = heading[2].replace(/[*_`~]/g, '').trim();
    const id = headingSlug(heading[2], counts);
    if (heading[1].length <= 3) toc.push({ level: heading[1].length, text, id });
  }
  return toc;
}
function renderInline(escaped) {
  const stash = [];
  const keep = htmlValue => {
    stash.push(htmlValue);
    return `\u0001${stash.length - 1}\u0002`;
  };
  let out = escaped;
  out = out.replace(/`([^`\n]+)`/g, (m, code) => keep(`<code>${code}</code>`));
  // Forum image syntax: [img]url[/img] / [img=50%]url[/img] (width 10-100%).
  out = out.replace(/\[img(?:=(\d{1,3})%)?\](https?:\/\/[^\s\[\]]+|\/media\/[^\s\[\]]+)\[\/img\]/gi, (m, pct, url) => {
    const width = Math.min(100, Math.max(10, Number(pct) || 100));
    return keep(`<img class="forum-img" src="${escapeAttr(url)}" alt="图片" loading="lazy" referrerpolicy="no-referrer" style="width:${width}%;height:auto">`);
  });
  // <br> / <br/> line breaks (arrives escaped as &lt;br&gt;).
  out = out.replace(/&lt;br\s*\/?&gt;/gi, () => keep('<br>'));
  // BBCode (forum syntax), whitelist-validated, input already escaped.
  const BB_COLORS = {red:'#e5484d',pink:'#ec6f9e',orange:'#f0732f',yellow:'#d9a400',green:'#1fae7d',blue:'#2f8fd6',purple:'#8b5cf6',gray:'#888',grey:'#888',black:'#333',white:'#fff',brown:'#a16207'};
  for (let pass = 0; pass < 5; pass++) {
    const before = out;
    out = out.replace(/\[url=(https?:\/\/[^\s\]]+|\/[^\s\]]*|#[^\s\]]*)\]([^\[]+)\[\/url\]/gi, (m, url, label) =>
      keep(`<a href="${escapeAttr(url)}"${/^https?:\/\//.test(url) ? ' target="_blank" rel="noopener noreferrer"' : ''}>${renderInline(label)}</a>`));
    out = out.replace(/\[color=([a-z]+|#[0-9a-f]{3}(?:[0-9a-f]{3})?)\]([^\[]+)\[\/color\]/gi, (m, color, text) => {
      const value = color.startsWith('#') ? color : BB_COLORS[color.toLowerCase()];
      return value ? `<span style="color:${value}">${text}</span>` : text;
    });
    out = out.replace(/\[bg=([a-z]+|#[0-9a-f]{3}(?:[0-9a-f]{3})?)\]([^\[]+)\[\/bg\]/gi, (m, color, text) => {
      const value = color.startsWith('#') ? color : BB_COLORS[color.toLowerCase()];
      return value ? `<span class="bb-bg" style="background:${value}">${text}</span>` : text;
    });
    out = out.replace(/\[size=(大|中|小|\d{1,2})\]([^\[]+)\[\/size\]/gi, (m, size, text) => {
      const px = size === '大' ? 22 : size === '中' ? 17 : size === '小' ? 13 : Math.min(32, Math.max(10, Number(size)));
      return `<span style="font-size:${px}px">${text}</span>`;
    });
    out = out.replace(/\[center\]([^\[]+)\[\/center\]/gi, '<span class="bb-center">$1</span>');
    out = out.replace(/\[b\]([^\[]+)\[\/b\]/gi, '<strong>$1</strong>');
    out = out.replace(/\[i\]([^\[]+)\[\/i\]/gi, '<em>$1</em>');
    out = out.replace(/\[u\]([^\[]+)\[\/u\]/gi, '<u>$1</u>');
    out = out.replace(/\[s\]([^\[]+)\[\/s\]/gi, '<del>$1</del>');
    out = out.replace(/\[quote\]([^\[]+)\[\/quote\]/gi, '<span class="bb-quote">$1</span>');
    out = out.replace(/\[code\]([^\[]+)\[\/code\]/gi, (m, code) => keep(`<code>${code}</code>`));
    if (out === before) break;
  }
  out = out.replace(/!\[([^\]]*)\]\((https?:\/\/[^\s)]+|\/media\/[^\s)]+)(?:\s+&quot;([^&]*)&quot;)?\)/g, (m, alt, url, caption) => {
    const media = mediaHtmlForUrl(url, alt);
    if (media) return keep(media);
    return keep(`<img src="${escapeAttr(url)}" alt="${escapeAttr(alt)}" title="${escapeAttr(caption || '')}" loading="lazy" referrerpolicy="no-referrer">`);
  });
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|mailto:[^\s)]+|\/[^\s)]*|#[^\s)]*)\)/g, (m, label, url) => {
    const media = mediaHtmlForUrl(url, label);
    if (media) return keep(media);
    const external = /^https?:\/\//.test(url);
    return keep(`<a href="${escapeAttr(url)}"${external ? ' target="_blank" rel="noopener noreferrer"' : ''}>${label}</a>`);
  });
  out = out.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  out = out.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
  out = out.replace(/\u0001(\d+)\u0002/g, (m, index) => stash[Number(index)] || '');
  return out;
}
function splitTableRow(line) {
  let row = line.trim();
  if (row.startsWith('|')) row = row.slice(1);
  if (row.endsWith('|')) row = row.slice(0, -1);
  return row.split('|').map(cell => cell.trim());
}
function isTableSeparator(line) {
  if (!line || !line.includes('-')) return false;
  const cells = splitTableRow(line);
  return cells.length > 0 && cells.every(cell => /^:?-{3,}:?$/.test(cell));
}
function renderMarkdown(markdown, options = {}) {
  let source = String(markdown ?? '').replace(/\r\n/g, '\n').slice(0, 100_000);
  // [hide]...[/hide] / [hide=tip]...[/hide]: locked content never reaches HTML.
  const hideBlocks = [];
  source = source.replace(/\[hide(?:=([^\]]{0,80}))?\]([\s\S]*?)\[\/hide\]/gi, (m, tip, inner) => {
    const index = hideBlocks.length;
    if (options.hideUnlocked || options.isAdmin) {
      const label = options.isAdmin ? '隐藏内容（管理员可见）' : '隐藏内容（已解锁）';
      hideBlocks.push(`<div class="hide-unlocked"><div class="hide-label">${label}</div>${renderMarkdown(inner.trim(), options)}</div>`);
    } else {
      hideBlocks.push(`<div class="hide-locked"><div class="hide-locked-title">隐藏内容，回复后可见</div>${tip ? `<div class="hide-locked-tip">${escapeHtml(tip.trim())}</div>` : ''}<a class="btn secondary small" href="#comments">去评论解锁</a></div>`);
    }
    return `\n\n\u0003HIDE${index}\u0004\n\n`;
  });
  const webBlocks = [];
  source = source.replace(/\[(web|iframe)(?:=(\d{2,4})(?:px)?)?\]\s*((?:https?:\/\/|\/media\/)[^\s\[\]]+)\s*\[\/\1\]/gi, (m, tag, height, url) => {
    const htmlValue = webEmbedHtml(url, height);
    if (!htmlValue) return m;
    const index = webBlocks.length;
    webBlocks.push(htmlValue);
    return `\n\n\u0003WEB${index}\u0004\n\n`;
  });
  source = source.replace(/\[download\]([^\[\]]+)\[\/download\]/gi, (m, inner) => { const htmlValue = downloadCardHtml(inner); if (!htmlValue) return m; const index = webBlocks.length; webBlocks.push(htmlValue); return `\n\n\u0003WEB${index}\u0004\n\n`; });
  source = source.replace(/\[friend\]([^\[\]]+)\[\/friend\]/gi, (m, inner) => {
    const htmlValue = friendCardHtml(inner);
    if (!htmlValue) return m;
    const index = webBlocks.length;
    webBlocks.push(htmlValue);
    return `\n\n\u0003WEB${index}\u0004\n\n`;
  });
  const lines = source.split('\n');
  const blocks = [];
  const headingCounts = new Map();
  let paragraph = [];
  let list = null;
  let quote = [];
  let code = null;
  let codeLang = '';
  const flushParagraph = () => {
    if (paragraph.length) blocks.push(`<p>${renderInline(escapeHtml(paragraph.join('\n')))}</p>`);
    paragraph = [];
  };
  const flushList = () => {
    if (list) blocks.push(`<${list.type}>${list.items.map(item => `<li>${renderInline(escapeHtml(item))}</li>`).join('')}</${list.type}>`);
    list = null;
  };
  const flushQuote = () => {
    if (quote.length) blocks.push(`<blockquote>${quote.map(line => `<p>${renderInline(escapeHtml(line))}</p>`).join('')}</blockquote>`);
    quote = [];
  };
  const flushCode = () => {
    blocks.push(`<div class="code-wrap"><button class="code-copy" type="button" aria-label="复制代码">复制</button><pre><code${codeLang ? ` class="language-${escapeAttr(codeLang)}"` : ''}>${escapeHtml(code.join('\n'))}</code></pre></div>`);
    code = null; codeLang = '';
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (code !== null) {
      if (line.trim().startsWith('```')) flushCode();
      else code.push(line);
      continue;
    }
    const hideToken = line.trim().match(/^\u0003HIDE(\d+)\u0004$/);
    if (hideToken) { flushParagraph(); flushList(); flushQuote(); blocks.push(hideBlocks[Number(hideToken[1])] || ''); continue; }
    const webToken = line.trim().match(/^\u0003WEB(\d+)\u0004$/);
    if (webToken) { flushParagraph(); flushList(); flushQuote(); blocks.push(webBlocks[Number(webToken[1])] || ''); continue; }
    const bbBlock = line.trim().match(/^\[(quote|code)\](.*)$/i);
    if (bbBlock) {
      flushParagraph(); flushList(); flushQuote();
      const tag = bbBlock[1].toLowerCase();
      const inner = [bbBlock[2]];
      const closeRe = new RegExp('\\[/' + tag + '\\]', 'i');
      while (!closeRe.test(inner[inner.length - 1]) && i + 1 < lines.length) { i++; inner.push(lines[i]); }
      let text = inner.join('\n').replace(closeRe, '');
      if (tag === 'code') blocks.push(`<div class="code-wrap"><button class="code-copy" type="button" aria-label="复制代码">复制</button><pre><code>${escapeHtml(text.replace(/^\n|\n$/g, ''))}</code></pre></div>`);
      else blocks.push(`<blockquote>${renderMarkdown(text.trim(), options)}</blockquote>`);
      continue;
    }
    const fence = line.trim().match(/^```([A-Za-z0-9_+-]*)\s*$/);
    if (fence) { flushParagraph(); flushList(); flushQuote(); code = []; codeLang = fence[1] || ''; continue; }
    if (!line.trim()) { flushParagraph(); flushList(); flushQuote(); continue; }
    // Table: header row followed by --- separator row.
    if (line.includes('|') && isTableSeparator(lines[i + 1] || '')) {
      flushParagraph(); flushList(); flushQuote();
      const headers = splitTableRow(line);
      const aligns = splitTableRow(lines[i + 1]).map(cell => cell.startsWith(':') && cell.endsWith(':') ? 'center' : cell.endsWith(':') ? 'right' : 'left');
      const rows = [];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) { rows.push(splitTableRow(lines[i])); i++; }
      i--;
      const cell = (value, index, tag) => `<${tag} style="text-align:${aligns[index] || 'left'}">${renderInline(escapeHtml(value || ''))}</${tag}>`;
      blocks.push(`<div class="table-wrap"><table><thead><tr>${headers.map((h, index) => cell(h, index, 'th')).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${headers.map((h, index) => cell(row[index], index, 'td')).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    const heading = line.match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      flushParagraph(); flushList(); flushQuote();
      const level = heading[1].length + 1;
      const id = headingSlug(heading[2], headingCounts);
      blocks.push(`<h${level} id="${escapeAttr(id)}">${renderInline(escapeHtml(heading[2]))}</h${level}>`);
      continue;
    }
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) { flushParagraph(); flushList(); flushQuote(); blocks.push('<hr>'); continue; }
    const trimmed = line.trim();
    const standaloneImage = trimmed.match(/^!\[([^\]]*)\]\((https?:\/\/[^\s)]+|\/media\/[^\s)]+)(?:\s+"([^"]*)")?\)$/);
    if (standaloneImage) {
      flushParagraph(); flushList(); flushQuote();
      const [, alt, url, caption] = standaloneImage;
      blocks.push(mediaHtmlForUrl(url, alt) || imageFigureHtml(url, alt, caption || ''));
      continue;
    }
    const standaloneLink = trimmed.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
    if (standaloneLink && mediaHtmlForUrl(standaloneLink[2], standaloneLink[1])) {
      flushParagraph(); flushList(); flushQuote();
      blocks.push(mediaHtmlForUrl(standaloneLink[2], standaloneLink[1]));
      continue;
    }
    if (/^https?:\/\/[^\s]+$/.test(trimmed) && mediaHtmlForUrl(trimmed, '视频')) {
      flushParagraph(); flushList(); flushQuote();
      blocks.push(mediaHtmlForUrl(trimmed, '视频'));
      continue;
    }
    const quoteLine = line.match(/^>\s?(.*)$/);
    if (quoteLine) { flushParagraph(); flushList(); quote.push(quoteLine[1]); continue; }
    const unordered = line.match(/^\s*[-*]\s+(.+)$/);
    const ordered = line.match(/^\s*\d+[.)]\s+(.+)$/);
    if (unordered || ordered) {
      flushParagraph(); flushQuote();
      const type = unordered ? 'ul' : 'ol';
      if (!list || list.type !== type) { flushList(); list = { type, items: [] }; }
      list.items.push((unordered || ordered)[1]);
      continue;
    }
    flushList(); flushQuote();
    paragraph.push(line);
  }
  if (code !== null) flushCode();
  flushParagraph(); flushList(); flushQuote();
  return blocks.join('\n');
}
function plainSummary(post) {
  if (post.summary) return post.summary;
  return String(post.content || '').replace(/\[hide(?:=[^\]]*)?\][\s\S]*?\[\/hide\]/gi, ' ').replace(/\[(web|iframe)(?:=[^\]]*)?\][\s\S]*?\[\/\1\]/gi, ' ').replace(/\[\/?(color|bg)(?:=[^\]]*)?\]/gi, '').replace(/[#>*`\-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
}

const CSS = `
:root{--pink-rgb:236,111,158;--purple-rgb:155,126,222;--bg:#fff7fa;--bg2:#ffeef5;--card:rgba(255,255,255,.88);--text:#43303a;--muted:#8a6b78;--line:#f3d5df;--pink:#ec6f9e;--pink2:#f7a8c4;--purple:#9b7ede;--blue:#6db9e8;--shadow:0 18px 45px rgba(190,90,130,.16);--radius:22px}
html[data-theme=dark]{--bg:#17131f;--bg2:#21182b;--card:rgba(38,30,52,.9);--text:#f5eaf2;--muted:#b9a5b6;--line:#463650;--pink:#f08ab4;--pink2:#c86b98;--purple:#b79af0;--blue:#82c7ef;--shadow:0 18px 45px rgba(0,0,0,.35)}
*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;font-family:"PingFang SC","Microsoft YaHei",system-ui,-apple-system,sans-serif;color:var(--text);background:radial-gradient(circle at 10% 0,#ffd9e8 0,transparent 34rem),radial-gradient(circle at 95% 12%,#dcecff 0,transparent 30rem),linear-gradient(180deg,var(--bg),var(--bg2));min-height:100vh}
html[data-theme=dark] body{background:radial-gradient(circle at 10% 0,#4a2540 0,transparent 34rem),radial-gradient(circle at 95% 12%,#213650 0,transparent 30rem),linear-gradient(180deg,var(--bg),var(--bg2))}
a{color:inherit;text-decoration:none}button,input,select,textarea{font:inherit;color:inherit}.wrap{width:min(1160px,calc(100% - 32px));margin:0 auto}
/* sakura fall (canvas): bezier notched petals + few whole blossoms.
   Approach informed by MIT-licensed sakura.js (jhammann) wind/gravity params
   and let-it-blossom (Austin M) canvas petal geometry / 3D flutter / DPR ideas;
   implementation below is original. */
.petals-canvas{position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:0}
header.site{position:sticky;top:0;z-index:20;backdrop-filter:blur(16px);background:color-mix(in srgb,var(--bg) 78%,transparent);border-bottom:1px solid var(--line)}
.nav{display:flex;align-items:center;gap:22px;padding:14px 0}.brand{display:flex;align-items:center;gap:11px;font-weight:900;font-size:21px;letter-spacing:.02em}.logo{width:40px;height:40px;border-radius:14px;background:linear-gradient(135deg,var(--pink),var(--purple));display:grid;place-items:center;box-shadow:var(--shadow)}.logo:before{content:"";width:18px;height:18px;background:#fff;border-radius:90% 4px 90% 4px;transform:rotate(25deg)}
main{position:relative;z-index:1;padding:34px 0 70px}.hero{position:relative;overflow:hidden;border:1px solid var(--line);border-radius:32px;padding:54px;background:linear-gradient(120deg,rgba(255,255,255,.72),rgba(255,220,235,.55)),linear-gradient(135deg,#ffd6e7,#d9eaff);box-shadow:var(--shadow)}
html[data-theme=dark] .hero{background:linear-gradient(120deg,rgba(45,32,62,.92),rgba(74,37,64,.72)),linear-gradient(135deg,#3a2440,#1d2c47)}
.hero:after{content:"";position:absolute;right:-70px;top:-80px;width:320px;height:320px;border-radius:50%;background:radial-gradient(circle,#fff 0 8%,#ffc2d9 28%,transparent 68%);opacity:.75}.hero h1{position:relative;z-index:1;font-size:clamp(38px,7vw,72px);line-height:1.05;margin:8px 0 14px}.hero p{position:relative;z-index:1;color:var(--muted);font-size:18px;max-width:650px;line-height:1.8}.eyebrow{color:var(--pink);font-weight:800;letter-spacing:.18em;text-transform:uppercase;font-size:12px}
.searchbar{position:relative;z-index:1;display:flex;gap:10px;margin-top:28px;max-width:680px}.searchbar input,.field input,.field select,.field textarea{width:100%;border:1px solid var(--line);background:var(--card);border-radius:15px;padding:12px 15px;outline:none}.searchbar input:focus,.field input:focus,.field select:focus,.field textarea:focus{border-color:var(--pink);box-shadow:0 0 0 4px rgba(var(--pink-rgb),.15)}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;border:0;border-radius:999px;padding:11px 19px;background:linear-gradient(135deg,var(--pink),var(--purple));color:#fff;font-weight:800;cursor:pointer;box-shadow:0 10px 24px rgba(190,90,150,.28)}.btn:hover{filter:brightness(1.05)}.btn.secondary{background:var(--card);color:var(--text);border:1px solid var(--line);box-shadow:none}.btn.danger{background:#d94f70}.btn.small{padding:7px 13px;font-size:14px}
.layout{display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:26px;margin-top:28px;align-items:start}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px}.card{background:var(--card);border:1px solid var(--line);border-radius:var(--radius);box-shadow:var(--shadow);overflow:hidden}.post-card{display:flex;flex-direction:column;transition:transform .2s}.post-card:hover{transform:translateY(-4px)}
.cover{height:180px;position:relative;overflow:hidden;background:linear-gradient(135deg,#ffc7dc,#cdbcf5)}.cover img{width:100%;height:100%;object-fit:cover;display:block}
.post-body{padding:20px}.meta{display:flex;gap:10px;flex-wrap:wrap;color:var(--muted);font-size:13px}.post-body h2{margin:10px 0 9px;font-size:22px;line-height:1.35}.post-body p{color:var(--muted);line-height:1.75;margin:0}.chips{display:flex;gap:8px;flex-wrap:wrap;margin-top:16px}.chip{font-size:13px;padding:5px 10px;border-radius:999px;background:rgba(var(--pink-rgb),.12);color:var(--pink);border:1px solid rgba(var(--pink-rgb),.22)}
.sidebar{display:grid;gap:18px;position:sticky;top:88px}.side-card{padding:20px}.side-card h3{margin:0 0 14px}.side-list{display:grid;gap:11px}.side-list a{color:var(--muted);line-height:1.5}.side-list a:hover{color:var(--pink)}.avatar{width:76px;height:76px;border-radius:26px;background:linear-gradient(135deg,var(--pink2),var(--purple));display:grid;place-items:center;color:#fff;font-size:30px;font-weight:900;margin-bottom:13px}
.filters{display:flex;gap:10px;flex-wrap:wrap;margin:22px 0}.filters a{padding:8px 14px;border:1px solid var(--line);border-radius:999px;background:var(--card)}.filters a.active{background:var(--pink);color:#fff;border-color:var(--pink)}
.empty{padding:54px 28px;text-align:center;color:var(--muted)}.empty h2{color:var(--text)}.pagination{display:flex;justify-content:center;gap:10px;margin-top:28px}
.article{max-width:860px;margin:0 auto}.article-head{text-align:center;padding:28px 10px 24px}.article-head h1{font-size:clamp(34px,6vw,58px);line-height:1.18;margin:14px 0}.prose{font-size:17px;line-height:1.95;padding:12px 6px 34px}.prose p,.prose li,.prose blockquote p{white-space:pre-wrap}.prose .forum-img{display:block;margin:1em auto;border-radius:18px;max-width:100%}.rich-text p{margin:.35em 0;white-space:pre-wrap}.rich-text .forum-img{display:block;margin:.6em auto;border-radius:14px;max-width:100%}.rich-text img{max-width:100%;border-radius:14px}.syntax-cheat{border:1px dashed var(--line);border-radius:14px;padding:10px 14px;margin-top:10px;font-size:14px;line-height:1.9}.syntax-cheat summary{cursor:pointer;font-weight:800}.hide-locked{border:2px dashed var(--pink);border-radius:18px;padding:22px;text-align:center;background:rgba(var(--pink-rgb),.07);margin:1.4em 0}.hide-locked-title{font-weight:900;font-size:18px;margin-bottom:6px}.hide-locked-tip{color:var(--muted);margin-bottom:12px}.hide-unlocked{border:1.5px dashed rgba(var(--pink-rgb),.55);border-radius:18px;padding:6px 18px;margin:1.4em 0;background:rgba(var(--pink-rgb),.04)}.hide-label{font-size:13px;font-weight:900;color:var(--pink);margin-top:10px}.bb-center{display:block;text-align:center}.bb-quote{display:block;border-left:4px solid var(--pink2);padding:.2em .8em;color:var(--muted);background:rgba(var(--pink-rgb),.07);border-radius:0 12px 12px 0;margin:.6em 0}.syntax-cheat code{background:rgba(var(--purple-rgb),.16);padding:1px 6px;border-radius:6px;white-space:pre-wrap;word-break:break-all}.prose h2,.prose h3,.prose h4{line-height:1.4;margin:1.5em 0 .6em}.prose img{max-width:100%;border-radius:18px}.prose a{color:var(--pink);text-decoration:underline}.prose blockquote{border-left:4px solid var(--pink2);margin:1.4em 0;padding:.4em 1em;color:var(--muted);background:rgba(var(--pink-rgb),.07);border-radius:0 14px 14px 0}.prose pre{overflow:auto;background:#2b2135;color:#ffeef6;padding:18px;border-radius:16px}.prose code{background:rgba(var(--purple-rgb),.16);padding:2px 6px;border-radius:7px}.prose pre code{background:transparent;padding:0}
.actions{display:flex;gap:12px;justify-content:center;margin:24px 0}.comments{padding:26px}.comment{border-top:1px solid var(--line);padding:16px 0}.comment:first-of-type{border-top:0}.comment p{line-height:1.75;color:var(--muted);white-space:pre-wrap}.field{display:grid;gap:7px;margin:14px 0}.field label{font-weight:800}.notice{padding:14px 17px;border-radius:16px;background:rgba(109,185,232,.14);border:1px solid rgba(109,185,232,.3);margin:18px 0}.error{background:rgba(217,79,112,.12);border-color:rgba(217,79,112,.35)}
.archive-year{margin:30px 0 14px;font-size:28px}.archive-item{display:flex;gap:18px;padding:15px 4px;border-bottom:1px solid var(--line)}.archive-item time{color:var(--muted);min-width:92px}
.auth-shell{max-width:480px;margin:55px auto;padding:34px}.auth-shell h1{margin:8px 0}.auth-shell p{color:var(--muted);line-height:1.75}
.admin-grid{display:grid;grid-template-columns:220px minmax(0,1fr);gap:22px;align-items:start}.admin-menu{padding:14px;position:sticky;top:88px;display:grid;gap:6px}.admin-menu button{text-align:left;border:0;background:transparent;padding:12px 14px;border-radius:14px;cursor:pointer}.admin-menu button.active{background:linear-gradient(135deg,rgba(var(--pink-rgb),.18),rgba(var(--purple-rgb),.18));font-weight:900}.admin-panel{padding:26px;min-height:560px}.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:14px}
.storage-box{margin:18px 0;padding:20px;border:1px solid var(--line);border-radius:18px;background:rgba(var(--pink-rgb),.05)}
.storage-box h2{margin:0 0 12px;font-size:20px}
.storage-head{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;font-size:15px}
.storage-bar{height:16px;border-radius:999px;background:rgba(0,0,0,.08);overflow:hidden;margin:10px 0}
.storage-bar i{display:block;height:100%;border-radius:999px;background:linear-gradient(90deg,#ff7eb3,#ff758c,#b18cff)}
.storage-tip{color:var(--muted);line-height:1.7;margin:8px 0}
.storage-rows{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:12px 0}
.storage-row{display:flex;justify-content:space-between;gap:8px;padding:10px 12px;border:1px solid var(--line);border-radius:12px;background:var(--card);font-size:14px;white-space:nowrap}
.stat{padding:18px;border:1px solid var(--line);border-radius:18px;background:rgba(var(--pink-rgb),.06)}.stat strong{font-size:30px;display:block}.table{width:100%;border-collapse:collapse}.table th,.table td{text-align:left;padding:12px 8px;border-bottom:1px solid var(--line);vertical-align:top}.table th{color:var(--muted);font-size:13px}.row-actions{display:flex;gap:7px;flex-wrap:wrap}.two-col{display:grid;grid-template-columns:1fr 1fr;gap:16px}.toolbar{display:flex;gap:7px;flex-wrap:wrap;margin-bottom:8px}.toolbar button{border:1px solid var(--line);background:var(--card);border-radius:10px;padding:6px 10px;cursor:pointer}.preview{border:1px dashed var(--line);border-radius:16px;padding:8px 18px;margin-top:12px}.toast{position:fixed;left:50%;bottom:26px;transform:translate(-50%,16px);opacity:0;visibility:hidden;pointer-events:none;background:#43303a;color:#fff;padding:12px 19px;border-radius:999px;z-index:90;transition:opacity .25s,transform .25s,visibility 0s linear .25s;box-shadow:var(--shadow);max-width:calc(100vw - 32px);text-align:center;line-height:1.5}.toast.show{transform:translate(-50%,0);opacity:1;visibility:visible;transition:opacity .25s,transform .25s}
footer{position:relative;z-index:1;border-top:1px solid var(--line);padding:28px 0;color:var(--muted);text-align:center}
@media(max-width:900px){.layout,.admin-grid{grid-template-columns:1fr}.sidebar,.admin-menu{position:static}.admin-menu{grid-template-columns:repeat(3,1fr)}.stats{grid-template-columns:repeat(2,1fr)}}
@media(max-width:640px){.grid,.two-col{grid-template-columns:1fr}.admin-panel{padding:19px}.table{display:block;overflow-x:auto;-webkit-overflow-scrolling:touch}.archive-item{gap:10px}}
/* --- v2: hero, article, gallery, media library, editor --- */
:focus-visible{outline:3px solid rgba(var(--pink-rgb),.55);outline-offset:2px;border-radius:8px}
#read-progress{position:fixed;top:0;left:0;height:3px;width:0;background:linear-gradient(90deg,var(--pink),var(--purple),var(--blue));z-index:60;transition:width .12s linear}
.hero.has-image{background-size:cover;background-position:center;color:#fff}
.hero.has-image:before{content:"";position:absolute;inset:0;background:linear-gradient(115deg,rgba(67,32,52,.72),rgba(90,55,110,.38) 55%,rgba(40,60,100,.35))}
.hero.has-image p{color:rgba(255,255,255,.9)}
.hero .wave{position:absolute;left:0;right:0;bottom:-1px;width:100%;height:56px;display:block;z-index:1}
.hero-inner{position:relative;z-index:2;padding-bottom:34px}
.typewriter:after{content:"";display:inline-block;width:2px;height:1em;background:var(--pink);margin-left:3px;vertical-align:-2px;animation:blink 1s steps(1) infinite}
@keyframes blink{50%{opacity:0}}
.hero-stats{display:flex;gap:10px;flex-wrap:wrap;margin-top:20px;position:relative;z-index:2}
.hero-stats span{background:rgba(255,255,255,.55);border:1px solid var(--line);backdrop-filter:blur(8px);padding:7px 14px;border-radius:999px;font-size:14px}
.hero.has-image .hero-stats span{background:rgba(255,255,255,.18);color:#fff;border-color:rgba(255,255,255,.35)}
.post-card .cover img{transition:transform .45s ease}
.post-card:hover .cover img{transform:scale(1.07)}
.avatar img{width:100%;height:100%;object-fit:cover;border-radius:inherit;display:block}
.avatar{overflow:hidden}
.author-stats{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;text-align:center;margin:16px 0}
.author-stats div{background:rgba(var(--pink-rgb),.07);border:1px solid var(--line);border-radius:14px;padding:10px 4px}
.author-stats strong{display:block;font-size:19px}
.author-stats span{color:var(--muted);font-size:12px}
.social-row{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}
.social-row a{padding:6px 12px;border-radius:999px;border:1px solid var(--line);background:var(--card);font-size:13px}
.social-row a:hover{color:var(--pink);border-color:var(--pink)}
.article-layout{display:grid;grid-template-columns:minmax(0,1fr) 240px;gap:34px;align-items:start;max-width:1120px;margin:0 auto}
.toc{position:sticky;top:96px;padding:18px;max-height:calc(100vh - 120px);overflow:auto}
.toc h3{margin:0 0 10px;font-size:15px}
.toc a{display:block;padding:5px 8px;border-radius:8px;color:var(--muted);font-size:14px;line-height:1.5}
.toc a:hover,.toc a.active{color:var(--pink);background:rgba(var(--pink-rgb),.09)}
.toc a.lv2{padding-left:20px}.toc a.lv3{padding-left:32px}
.prose figure{margin:1.4em 0}
.prose figcaption,.media-figure figcaption{text-align:center;color:var(--muted);font-size:14px;margin-top:9px}
.prose .media-figure img{width:100%;cursor:zoom-in}
.prose video,.media-figure video{width:100%;border-radius:18px;background:#000;display:block}
.prose audio,.media-figure audio{width:100%}
.embed-box{position:relative;padding-top:56.25%;border-radius:18px;overflow:hidden;background:#000}
.embed-box iframe{position:absolute;inset:0;width:100%;height:100%;border:0}
.web-embed{margin:1.2em 0}.web-embed-box{width:100%;max-width:100%;border:1px solid var(--line);border-radius:18px;overflow:hidden;background:var(--card);box-shadow:var(--shadow)}.web-embed-box iframe{width:100%;height:100%;border:0;display:block}.rich-text .web-embed{margin:.8em 0}.bb-bg{padding:1px 7px;border-radius:7px}
.friend-card .friend-icon{width:54px;height:54px;border-radius:18px;flex:none;object-fit:cover;display:block;background:linear-gradient(135deg,var(--pink2),var(--purple))}
.color-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(44px,1fr));gap:9px;margin:14px 0}.color-grid button{height:44px;border:2px solid var(--line);border-radius:13px;cursor:pointer;padding:0}.color-grid button:active{transform:scale(.93)}
.code-wrap{position:relative}
.code-copy{position:absolute;top:10px;right:10px;z-index:2;border:1px solid rgba(255,255,255,.35);background:rgba(255,255,255,.14);color:#ffeef6;border-radius:9px;padding:4px 11px;cursor:pointer;font-size:13px}
.code-copy:hover{background:rgba(255,255,255,.28)}
.table-wrap{overflow-x:auto;margin:1.4em 0;border:1px solid var(--line);border-radius:16px}
.prose table{width:100%;border-collapse:collapse;font-size:15px}
.prose th,.prose td{padding:10px 14px;border-bottom:1px solid var(--line)}
.prose thead th{background:rgba(var(--pink-rgb),.09)}
.prose tbody tr:last-child td{border-bottom:0}
.gallery{columns:3 240px;column-gap:16px}
.gallery figure{break-inside:avoid;margin:0 0 16px;border-radius:18px;overflow:hidden;border:1px solid var(--line);box-shadow:var(--shadow);background:var(--card)}
.gallery img{width:100%;display:block;cursor:zoom-in;transition:transform .4s}
.gallery figure:hover img{transform:scale(1.03)}
.gallery figcaption{padding:10px 14px;color:var(--muted);font-size:13px;word-break:break-all}
.dl-card{position:relative;display:flex;align-items:center;gap:16px;margin:16px 0;padding:20px 22px;border-radius:24px;text-decoration:none!important;color:#fff!important;background:linear-gradient(120deg,#ff8fb8,#ff6b9d 45%,#b388ff);box-shadow:0 12px 30px rgba(255,107,157,.35),inset 0 2px 0 rgba(255,255,255,.5);overflow:hidden;transition:transform .2s}.dl-card:hover{transform:translateY(-3px) scale(1.01)}.dl-icon{flex:none;width:58px;height:58px;border-radius:50%;background:rgba(255,255,255,.9);color:#ff5c8f;font-size:26px;display:flex;align-items:center;justify-content:center;box-shadow:0 4px 14px rgba(0,0,0,.12)}.dl-text{display:flex;flex-direction:column;gap:4px;min-width:0}.dl-text strong{font-size:19px;color:#fff}.dl-text small{color:rgba(255,255,255,.92);font-size:13px}.dl-btn{margin-left:auto;flex:none;background:#fff;color:#ff5c8f;font-weight:800;padding:10px 18px;border-radius:999px;box-shadow:0 4px 14px rgba(0,0,0,.15);white-space:nowrap}.dl-petal{position:absolute;border-radius:80% 0 80% 0;background:rgba(255,255,255,.35);pointer-events:none}.dl-petal.p1{width:46px;height:46px;right:110px;top:-18px;transform:rotate(30deg)}.dl-petal.p2{width:28px;height:28px;right:60px;bottom:-10px;transform:rotate(-20deg)}.dl-petal.p3{width:18px;height:18px;left:90px;top:8px;transform:rotate(50deg)}@media(max-width:560px){.dl-card{padding:16px;gap:12px}.dl-icon{width:46px;height:46px;font-size:21px}.dl-text strong{font-size:16px}.dl-btn{padding:8px 12px;font-size:13px}}.friend-inline{display:flex;margin:1em 0;text-decoration:none!important;color:inherit}.friend-inline h3{color:var(--text)}.friend-inline p{color:var(--muted);text-decoration:none}.friend-go{margin-left:auto;flex:none;align-self:center;font-weight:800;color:var(--pink);white-space:nowrap}.friend-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:18px;margin-top:24px}
.friend-card{padding:22px;display:flex;gap:15px;align-items:flex-start;transition:transform .2s}
.friend-card:hover{transform:translateY(-3px)}
.friend-card .avatar{width:54px;height:54px;border-radius:18px;font-size:21px;flex:none;margin:0}
.friend-card h3{margin:2px 0 6px}
.friend-card p{margin:0;color:var(--muted);line-height:1.65;font-size:14px}
.lightbox{position:fixed;inset:0;z-index:80;background:rgba(18,10,20,.92);display:none;align-items:center;justify-content:center;flex-direction:column;gap:14px;padding:28px}
.lightbox.open{display:flex}
.lightbox img{max-width:min(1100px,94vw);max-height:80vh;border-radius:14px;box-shadow:0 24px 70px rgba(0,0,0,.5)}
.lightbox .lb-caption{color:#f5eaf2;font-size:15px;text-align:center;max-width:80vw}
.lightbox button{position:absolute;background:rgba(255,255,255,.14);color:#fff;border:1px solid rgba(255,255,255,.35);border-radius:999px;width:46px;height:46px;font-size:21px;cursor:pointer}
.lightbox button:hover{background:rgba(255,255,255,.3)}
.lb-close{top:20px;right:20px}.lb-prev{left:18px;top:50%}.lb-next{right:18px;top:50%}
/* admin media + editor */
.dropzone{border:2px dashed var(--pink2);border-radius:20px;padding:30px 20px;text-align:center;color:var(--muted);background:rgba(var(--pink-rgb),.05);transition:background .2s,border-color .2s;cursor:pointer}
.dropzone.drag{background:rgba(var(--pink-rgb),.16);border-color:var(--pink);color:var(--text)}
.upload-list{display:grid;gap:8px;margin:14px 0}
.upload-item{display:grid;grid-template-columns:1fr auto;gap:6px 14px;align-items:center;font-size:14px}
.upload-bar{grid-column:1/-1;height:8px;border-radius:99px;background:var(--line);overflow:hidden}
.upload-bar i{display:block;height:100%;width:0;background:linear-gradient(90deg,var(--pink),var(--purple));border-radius:99px;transition:width .2s}
.media-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:16px;margin-top:18px}
.media-card{border:1px solid var(--line);border-radius:18px;overflow:hidden;background:var(--card)}
.media-thumb{height:140px;background:linear-gradient(135deg,#ffd6e7,#d9eaff);display:grid;place-items:center;overflow:hidden;color:var(--muted);font-size:34px}
.media-thumb img,.media-thumb video{width:100%;height:100%;object-fit:cover;display:block}
.media-meta{padding:11px 13px;font-size:13px;color:var(--muted);word-break:break-all;line-height:1.55}
.media-meta strong{color:var(--text);display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.media-actions{display:flex;gap:6px;flex-wrap:wrap;padding:0 13px 13px}
.media-actions button{border:1px solid var(--line);background:var(--card);border-radius:9px;padding:5px 10px;cursor:pointer;font-size:13px}
.media-actions button:hover{color:var(--pink);border-color:var(--pink)}
.media-card{position:relative}
.media-thumb{position:relative}
.media-card.is-hidden .media-thumb img,.media-card.is-hidden .media-thumb video{opacity:.42;filter:grayscale(.55)}
.media-hidden-badge{position:absolute;top:9px;left:9px;z-index:2;background:rgba(38,28,48,.78);color:#fff;border-radius:999px;padding:3px 10px;font-size:12px;font-weight:700;letter-spacing:.04em;backdrop-filter:blur(6px)}
.media-actions button[data-hide-toggle]{display:inline-flex;align-items:center;gap:5px}
.media-actions button[data-hide-toggle].is-hidden{color:var(--pink);border-color:var(--pink);background:rgba(var(--pink-rgb),.1)}
.media-tabs{display:flex;gap:7px;flex-wrap:wrap;margin:16px 0 4px}.media-tabs button{border:1px solid var(--line);background:var(--card);border-radius:999px;padding:7px 16px;cursor:pointer;font-size:14px}.media-tabs button.active{background:linear-gradient(135deg,var(--pink),var(--purple));color:#fff;border-color:transparent;font-weight:800}.media-upload-hidden{display:flex;align-items:center;gap:8px;margin:12px 2px 0;color:var(--muted);font-size:14px;cursor:pointer;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}
.media-upload-hidden input{width:17px;height:17px;accent-color:var(--pink);cursor:pointer}
.editor-wrap{display:grid;grid-template-columns:1fr;gap:16px}
.editor-wrap.split{grid-template-columns:1fr 1fr}
.editor-wrap.split .preview{margin-top:0;max-height:640px;overflow:auto}
.editor-wrap textarea[name=content]{min-height:420px;line-height:1.8;resize:vertical}
.editor-wrap textarea.drag-over{border-color:var(--pink);box-shadow:0 0 0 4px rgba(var(--pink-rgb),.2)}
.editor-status{display:flex;gap:14px;flex-wrap:wrap;color:var(--muted);font-size:13px;margin:8px 0}
.editor-full{position:fixed;inset:0;z-index:70;background:var(--bg);overflow:auto;padding:22px}
.modal-backdrop{position:fixed;inset:0;z-index:75;background:rgba(30,16,30,.55);display:flex;align-items:center;justify-content:center;padding:20px}
.modal{width:min(860px,96vw);max-height:88vh;overflow:auto;background:var(--card);border:1px solid var(--line);border-radius:24px;padding:24px;box-shadow:var(--shadow)}
.modal h2{margin-top:0}
.insert-tabs{display:flex;gap:8px;flex-wrap:wrap;margin:14px 0}.insert-tabs button{flex:1;min-width:92px;border:1px solid var(--line);background:var(--card);color:var(--text);border-radius:999px;padding:10px 12px;cursor:pointer;font-weight:800}.insert-tabs button.active{background:linear-gradient(135deg,rgba(var(--pink-rgb),.25),rgba(var(--purple-rgb),.25));border-color:var(--pink)}
.insert-pane[hidden]{display:none}.insert-drop{padding:26px 16px}.insert-preview{margin-top:12px;text-align:center}.insert-preview img,.insert-preview video{max-width:100%;max-height:260px;border-radius:14px;object-fit:contain}.insert-preview audio{width:100%}
.symbol-cats{display:flex;gap:8px;flex-wrap:wrap;margin:12px 0}.symbol-cats button{border:1px solid var(--line);background:var(--card);color:var(--text);border-radius:999px;padding:8px 14px;cursor:pointer;font-weight:800}.symbol-cats button.active{background:linear-gradient(135deg,rgba(var(--pink-rgb),.25),rgba(var(--purple-rgb),.25));border-color:var(--pink)}
.symbol-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(46px,1fr));gap:8px;max-height:46vh;overflow:auto;padding:2px}.symbol-grid button{border:1px solid var(--line);background:var(--card);color:var(--text);border-radius:12px;padding:10px 4px;font-size:21px;cursor:pointer;line-height:1.2;min-height:46px}.symbol-grid.kaomoji{grid-template-columns:repeat(auto-fill,minmax(118px,1fr))}.symbol-grid.kaomoji button{font-size:15px}
.symbol-grid button:active{transform:scale(.94)}

.chart-box{border:1px solid var(--line);border-radius:18px;padding:16px;background:rgba(var(--pink-rgb),.04);margin:16px 0}
.chart-box svg{width:100%;height:auto;display:block}
.cover-default img{object-fit:cover}.cover-preview{position:relative;height:190px;border-radius:16px;overflow:hidden;border:1px solid var(--line);background:linear-gradient(135deg,#ffc7dc,#cdbcf5);display:grid;place-items:center;color:var(--muted)}
.cover-preview img{width:100%;height:100%;object-fit:cover;object-position:72% 30%;display:block}.cover-preview-label{position:absolute;left:12px;bottom:12px;z-index:1;padding:5px 11px;border-radius:999px;background:rgba(67,32,52,.62);color:#fff;font-size:13px;font-weight:700;backdrop-filter:blur(8px)}
@media(max-width:980px){.article-layout{grid-template-columns:1fr}.toc{display:none}.editor-wrap.split{grid-template-columns:1fr}}
@media(prefers-reduced-motion:reduce){.petals-canvas{display:none}*{animation-duration:.001s!important;transition-duration:.001s!important}html{scroll-behavior:auto}.typewriter:after{display:none}}

/* --- v3: mobile-first visual polish --- */
html,body{overflow-x:clip}
@media(max-width:820px){
  .article,.article-layout,.prose{min-width:0;max-width:100%}
  .article-head h1{overflow-wrap:anywhere;word-break:break-word}
  .article-head .meta{justify-content:center}
  .prose p,.prose li,.prose h2,.prose h3{overflow-wrap:anywhere}
  .prose a,.prose code{word-break:break-all}
  .prose pre,.prose table{max-width:100%}
  .chips{justify-content:center}
}
@media(max-width:820px){.prose pre{white-space:pre-wrap;word-break:break-all;padding-top:44px}.prose pre code{white-space:pre-wrap;word-break:break-all}}


*{-webkit-tap-highlight-color:transparent}
::selection{background:#ffd3e4;color:#7c2d4e}
html[data-theme=dark] ::selection{background:#8a4a6d;color:#fff}
header.site,.tabbar,.btn,button,.chip,.filters a,.brand,.eyebrow,.meta,.post-body h2,.hero h1,.hero-stats,.side-card h3,.admin-menu,.toolbar,.media-actions,.pagination,.actions,.toc,.scroll-hint,.author-stats,.social-row a,.archive-item strong{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}
.prose,.comment p,.article-head h1,.preview{-webkit-user-select:text;user-select:text;-webkit-touch-callout:default}
img{-webkit-user-drag:none}
:root{--bg:#fffafc;--bg2:#fff3f7;--card:#ffffff;--line:#f6dde7;--shadow:0 10px 32px rgba(190,90,130,.10)}
html[data-theme=dark]{--bg:#16121e;--bg2:#1c1626;--card:#241c33;--line:#3d2f4e}
body{background:linear-gradient(180deg,var(--bg),var(--bg2))}
html[data-theme=dark] body{background:linear-gradient(180deg,var(--bg),var(--bg2))}
main{padding:26px 0 64px}
header.site{background:color-mix(in srgb,var(--bg) 72%,transparent);backdrop-filter:blur(18px) saturate(1.4);-webkit-backdrop-filter:blur(18px) saturate(1.4)}
.nav{height:58px;padding:0;gap:18px}
.brand{gap:9px;font-size:18px;white-space:nowrap;flex:none}
.logo{width:38px;height:38px;border-radius:13px;overflow:hidden;flex:none;background:#fdf6d8;border:1px solid var(--line);box-shadow:0 6px 16px rgba(120,180,170,.30)}
.logo:before{content:none}
.logo-img{display:block;width:100%;height:100%;object-fit:cover;border-radius:inherit}
.nav-links{display:flex;gap:2px;margin-left:auto;align-items:center;flex-wrap:nowrap}
.nav-links a{padding:7px 12px;border-radius:999px;font-size:15px;white-space:nowrap;color:var(--muted)}
.nav-links a:hover{color:var(--pink);background:rgba(var(--pink-rgb),.09)}
.nav-links a.active{color:var(--pink);font-weight:800;background:rgba(var(--pink-rgb),.12)}
.nav-actions{display:flex;gap:8px;align-items:center;flex:none}
.nav-links + .nav-actions{margin-left:6px}
.icon-btn{width:37px;height:37px;padding:0;border-radius:50%;border:1px solid var(--line);background:color-mix(in srgb,var(--card) 80%,transparent);display:grid;place-items:center;cursor:pointer;color:var(--muted)}
.icon-btn:hover{color:var(--pink);border-color:var(--pink2)}
/* home hero */
.hero.hero-home{width:100vw;margin-left:calc(50% - 50vw);margin-top:-26px;border:0;border-radius:0;min-height:min(82vh,700px);display:flex;align-items:flex-end;padding:0;background-size:cover;background-position:72% 30%;box-shadow:none;color:#fff}
.hero.hero-home:after{display:none}
.hero.hero-home:before{content:"";position:absolute;inset:0;background:linear-gradient(90deg,rgba(84,42,68,.40) 0%,rgba(84,42,68,.16) 42%,rgba(84,42,68,0) 66%),linear-gradient(0deg,rgba(72,36,60,.42) 0%,rgba(72,36,60,0) 44%)}
html[data-theme=dark] .hero.hero-home:before{background:linear-gradient(90deg,rgba(16,10,26,.78) 0%,rgba(16,10,26,.45) 45%,rgba(16,10,26,.12) 72%),linear-gradient(0deg,rgba(12,8,20,.8) 0%,rgba(12,8,20,0) 50%)}
.hero.hero-home .hero-inner{width:min(1160px,calc(100% - 40px));margin:0 auto;padding:120px 0 96px}
.hero.hero-home .eyebrow{display:inline-block;color:#fff;background:rgba(255,255,255,.2);border:1px solid rgba(255,255,255,.4);backdrop-filter:blur(8px);padding:5px 13px;border-radius:999px;letter-spacing:.22em}
.hero.hero-home h1{font-size:clamp(44px,7.5vw,78px);margin:16px 0 10px;text-shadow:0 4px 30px rgba(60,20,50,.45);letter-spacing:.01em}
.hero.hero-home p{color:rgba(255,255,255,.94);font-size:clamp(16px,2.4vw,20px);text-shadow:0 2px 16px rgba(60,20,50,.5);margin:0}
.hero.hero-home .typewriter:after{background:#ffd3e4}
.hero.hero-home .notice{background:rgba(255,255,255,.22);border-color:rgba(255,255,255,.45);color:#fff;backdrop-filter:blur(10px);max-width:560px}
.searchbar{display:flex;flex-direction:row;flex-wrap:nowrap;align-items:center;gap:4px;height:54px;margin-top:26px;max-width:520px;background:rgba(255,255,255,.94);backdrop-filter:blur(12px);border:1px solid rgba(255,255,255,.6);border-radius:999px;padding:5px 5px 5px 18px;box-shadow:0 14px 36px rgba(80,30,70,.28);color:#b06a88}
html[data-theme=dark] .searchbar{background:rgba(32,24,46,.88);border-color:rgba(255,255,255,.18);color:#c99bb4}
.searchbar svg{flex:none}.searchbar input{flex:1 1 auto;min-width:0;height:100%;border:0;background:transparent;padding:0 8px;border-radius:999px;color:#43303a;font-size:16px}
html[data-theme=dark] .searchbar input{color:var(--text)}
.searchbar input:focus{box-shadow:none;border:0}
.searchbar input::placeholder{color:#c08aa1}
.searchbar .btn{flex:none;height:44px;padding:0 24px;white-space:nowrap}
.hero-stats{gap:8px;margin-top:18px}
.hero.hero-home .hero-stats span{background:rgba(255,255,255,.2);border-color:rgba(255,255,255,.42);color:#fff}
.hero-stats span{font-size:13px;padding:5px 13px;background:rgba(255,255,255,.2);border-color:rgba(255,255,255,.42);color:#fff;backdrop-filter:blur(10px)}
.scroll-hint{position:absolute;left:50%;bottom:52px;transform:translateX(-50%);z-index:2;color:#fff;width:42px;height:42px;border-radius:50%;border:1px solid rgba(255,255,255,.55);background:rgba(255,255,255,.16);backdrop-filter:blur(8px);display:grid;place-items:center;animation:hint-bob 2.2s ease-in-out infinite}
@keyframes hint-bob{0%,100%{transform:translate(-50%,0)}50%{transform:translate(-50%,7px)}}
.hero.hero-home .wave{height:64px;z-index:1}
.hero.page-hero p,.auth-shell p,.empty p,.friend-card p{text-wrap:balance}
.hero.hero-home p,.article-head h1,.post-body p{text-wrap:pretty}
.post-body h2,.hero.page-hero h1,.auth-shell h1{text-wrap:balance}
/* subpage hero */
.hero.page-hero{padding:40px 44px;border-radius:28px;background:linear-gradient(120deg,rgba(255,255,255,.85),rgba(255,228,240,.65)),linear-gradient(135deg,#ffe0ec,#e3ecff)}
html[data-theme=dark] .hero.page-hero{background:linear-gradient(120deg,rgba(45,32,62,.92),rgba(74,37,64,.7)),linear-gradient(135deg,#3a2440,#1d2c47)}
.hero.page-hero h1{font-size:clamp(30px,5vw,44px)}
.hero.page-hero:after{opacity:.45}
/* filters + cards */
.filters{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch;margin:26px 0 6px;padding:2px 2px 8px;scroll-margin-top:76px}
.filters::-webkit-scrollbar{display:none}
.filters a{flex:none;font-size:14.5px;padding:8px 16px;box-shadow:0 4px 14px rgba(190,90,130,.07)}
.layout{margin-top:14px}
.layout>section>h2{font-size:24px;margin:10px 0 18px}
.card{border-radius:20px}
.post-card{box-shadow:0 8px 26px rgba(190,90,130,.09)}
.cover{height:172px;background:#f9e9f0}
.post-body{padding:18px 20px 20px}
.post-body h2{font-size:20px}
.avatar-default img{object-position:center}
.side-card{padding:22px}
footer{padding:30px 0 34px}
/* bottom tab bar (mobile only) */
.tabbar{display:none}
@media(max-width:820px){
  header.site{overflow:hidden}
  .wrap{width:calc(100% - 28px)}
  .nav{height:54px;gap:10px;flex-wrap:nowrap;overflow:hidden}
  header.site .nav-links{display:none}
  header.site .nav-actions{margin-left:auto}
  .brand{font-size:17px;min-width:0}
  .brand-name{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:46vw}
  .logo{width:36px;height:36px;border-radius:12px;flex:none}
  main{padding:18px 0 40px}
  .hero.hero-home{margin-top:-18px;min-height:min(80svh,660px);background-position:77% 26%}
  .hero.hero-home:before{background:linear-gradient(0deg,rgba(86,40,66,.58) 0%,rgba(120,62,92,.24) 40%,rgba(255,214,232,.05) 66%,rgba(255,214,232,0) 78%)}
  html[data-theme=dark] .hero.hero-home:before{background:linear-gradient(0deg,rgba(14,9,22,.82) 0%,rgba(14,9,22,.42) 44%,rgba(14,9,22,.06) 72%)}
  .hero.hero-home .hero-inner{width:calc(100% - 36px);padding:84px 0 84px}
  .hero.hero-home h1{font-size:clamp(40px,12vw,54px);text-shadow:0 3px 22px rgba(90,30,66,.55),0 1px 6px rgba(90,30,66,.4)}
  .hero.hero-home p{text-shadow:0 2px 14px rgba(90,30,66,.55)}
  .searchbar{max-width:none;margin-top:20px;height:52px;padding:4px 4px 4px 16px}
  .searchbar .btn{height:44px;padding:0 20px}
  .hero-stats{margin-top:14px}
  .scroll-hint{display:none}
  .hero.page-hero{padding:28px 22px;border-radius:24px}
  .hero.page-hero h1{font-size:30px}
  .grid{grid-template-columns:1fr}
  .cover{height:186px}
  .post-body{padding:16px 18px 18px}
  .side-card{padding:18px}
  .filters{margin-top:20px}
  .article-head{padding:18px 2px 16px}
  .article-head h1{font-size:32px}
  .prose{font-size:16px;line-height:1.9;padding:8px 2px 24px;overflow-wrap:break-word}
  .prose pre{padding:14px;font-size:13.5px}
  .actions{flex-wrap:wrap;gap:9px}
  .comments{padding:20px 16px}
  .field input,.field select,.field textarea{font-size:16px}
  .archive-item{gap:12px;padding:13px 2px}
  .archive-item time{min-width:80px;font-size:14px}
  .gallery{columns:2;column-gap:12px}
  .gallery figure{margin-bottom:12px;border-radius:15px}
  .friend-grid{grid-template-columns:1fr}
  .auth-shell{margin:26px auto;padding:26px 20px}
  .admin-panel{padding:18px 14px;min-height:0}
  .admin-menu{grid-template-columns:repeat(3,1fr);gap:6px;padding:10px}
  .admin-menu button{padding:10px 4px;font-size:14px;text-align:center;border-radius:11px}
  .stats{gap:10px}
  .stat{padding:14px}
  .stat strong{font-size:24px}
  .table{font-size:14px}
  .table th,.table td{padding:10px 6px}
  .toolbar{gap:6px}
  .toolbar button{padding:7px 9px;font-size:13.5px}
  .editor-wrap textarea[name=content]{min-height:340px;font-size:16px}
  .editor-full{padding:14px}
  .media-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
  .media-thumb{height:112px}
  .media-actions{gap:5px;padding:0 10px 11px}
  .media-actions button{padding:5px 8px;font-size:12.5px}
  .dropzone{padding:22px 14px}
  .modal{width:100%;padding:18px 16px;border-radius:20px}
  .modal-backdrop{padding:12px}
  .chart-box{padding:10px;overflow:hidden}
  .lightbox{padding:16px}
  .lightbox img{max-width:94vw;max-height:74vh}
  .lightbox button{width:40px;height:40px}
  .lb-prev{left:8px}.lb-next{right:8px}.lb-close{top:12px;right:12px}
  .pagination{flex-wrap:wrap}
  body{padding-bottom:calc(84px + env(safe-area-inset-bottom))}
  footer{padding-bottom:calc(26px + env(safe-area-inset-bottom))}
  .toast{bottom:calc(98px + env(safe-area-inset-bottom))}
  .tabbar{display:grid;grid-template-columns:repeat(5,1fr);position:fixed;left:12px;right:12px;bottom:calc(10px + env(safe-area-inset-bottom));z-index:40;padding:7px 6px;border-radius:24px;background:color-mix(in srgb,var(--card) 82%,transparent);backdrop-filter:blur(20px) saturate(1.5);-webkit-backdrop-filter:blur(20px) saturate(1.5);border:1px solid var(--line);box-shadow:0 16px 40px rgba(120,50,90,.22)}
  .tab{display:flex;flex-direction:column;align-items:center;gap:2px;padding:6px 0 4px;border-radius:17px;color:var(--muted);font-size:11px;line-height:1.2}
  .tab.active{color:var(--pink);font-weight:800;background:rgba(var(--pink-rgb),.13)}
}

/* --- wechat follow card (article end) --- */
.wechat-card{position:relative;overflow:hidden;max-width:540px;margin:36px auto 8px;padding:32px 26px 30px;text-align:center;border-radius:30px;border:1px solid #f6c9da;background:radial-gradient(circle at 12% 8%,rgba(255,255,255,.95) 0 52px,transparent 54px),radial-gradient(circle at 90% 16%,rgba(255,205,226,.75) 0 66px,transparent 68px),radial-gradient(circle at 84% 92%,rgba(214,231,255,.8) 0 74px,transparent 76px),linear-gradient(150deg,#fff5f9 0%,#ffe3ee 52%,#f3e4ff 100%);box-shadow:0 22px 48px rgba(214,105,155,.22)}
.wechat-card:before,.wechat-card:after{content:"";position:absolute;width:22px;height:16px;background:linear-gradient(135deg,#ffc2d9,#f58fb6);border-radius:90% 4px 90% 4px;opacity:.75;pointer-events:none}
.wechat-card:before{left:26px;top:24px;transform:rotate(-24deg)}
.wechat-card:after{right:30px;bottom:28px;transform:rotate(38deg);opacity:.55}
.wechat-deco{position:absolute;color:#f2a7c3;font-size:15px;pointer-events:none;user-select:none}
.wechat-deco.d1{right:34px;top:22px}.wechat-deco.d2{left:38px;bottom:24px;font-size:12px;color:#c9a8ef}
.wechat-avatar{width:68px;height:68px;margin:0 auto 12px;border-radius:50%;border:3px solid #fff;box-shadow:0 10px 24px rgba(214,105,155,.35);background-color:#fdf6d8;overflow:hidden}
.wechat-avatar img{display:block;width:100%;height:100%;object-fit:cover;border-radius:50%}
.wechat-name{font-size:27px;font-weight:900;letter-spacing:.04em;line-height:1.25;color:#43303a}
.wechat-sub{margin-top:6px;color:#e05c8f;font-weight:800;font-size:13.5px;letter-spacing:.22em}
.wechat-qr-frame{display:inline-block;margin:20px auto 4px;padding:13px;background:#fff;border:1px solid #f3d5df;border-radius:22px;box-shadow:0 14px 34px rgba(190,90,130,.18)}
.wechat-qr{display:block;width:min(212px,62vw);height:auto;aspect-ratio:1/1;object-fit:contain;border-radius:10px;-webkit-user-select:auto;user-select:auto;-webkit-touch-callout:default;-webkit-user-drag:auto}
.wechat-guide{margin:14px auto 0;max-width:360px;color:#8a6b78;font-size:14.5px;line-height:1.75}
.wechat-guide strong{color:#e05c8f}
html[data-theme=dark] .wechat-card{border-color:#5a3d55;background:radial-gradient(circle at 12% 8%,rgba(255,205,226,.16) 0 52px,transparent 54px),radial-gradient(circle at 90% 16%,rgba(var(--pink-rgb),.18) 0 66px,transparent 68px),radial-gradient(circle at 84% 92%,rgba(130,199,239,.14) 0 74px,transparent 76px),linear-gradient(150deg,#33203a 0%,#40263f 52%,#2b2344 100%);box-shadow:0 22px 48px rgba(0,0,0,.42)}
html[data-theme=dark] .wechat-name{color:#fbeef5}
html[data-theme=dark] .wechat-sub{color:#f7a8c4}
html[data-theme=dark] .wechat-guide{color:#cdb2c4}
html[data-theme=dark] .wechat-guide strong{color:#f7a8c4}
html[data-theme=dark] .wechat-avatar{border-color:#f3d5df}
@media(max-width:640px){.wechat-card{margin:28px auto 4px;padding:26px 18px 24px;border-radius:26px}.wechat-name{font-size:24px}.wechat-avatar{width:60px;height:60px}}
@media(prefers-reduced-motion:reduce){.scroll-hint{animation:none}}

/* --- floating music player --- */
.music-player{position:fixed;right:16px;bottom:16px;z-index:45;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent;font-family:inherit}
.music-disc{position:relative;width:54px;height:54px;padding:2px;border:0;border-radius:50%;cursor:pointer;background:linear-gradient(140deg,#ffd3e4,var(--pink) 45%,var(--purple));box-shadow:0 10px 26px rgba(190,90,140,.42),inset 0 0 0 2px rgba(255,255,255,.65);overflow:visible;transition:transform .2s}
.music-disc:hover{transform:translateY(-2px) scale(1.04)}
.music-disc:active{transform:scale(.96)}
.music-disc img{display:block;width:100%;height:100%;border-radius:50%;object-fit:cover;animation:music-spin 10s linear infinite;animation-play-state:paused}
.music-player.playing .music-disc{animation:music-breathe 2.6s ease-in-out infinite}
.music-player.playing .music-disc img{animation-play-state:running}
.music-disc .disc-badge{position:absolute;right:-3px;bottom:-3px;width:20px;height:20px;display:grid;place-items:center;border-radius:50%;background:linear-gradient(135deg,var(--pink),var(--purple));color:#fff;border:2px solid #fff;box-shadow:0 4px 10px rgba(190,90,140,.45)}
.music-disc .disc-badge svg{width:11px;height:11px;display:block}
@keyframes music-spin{to{transform:rotate(360deg)}}
@keyframes music-breathe{0%,100%{box-shadow:0 10px 26px rgba(190,90,140,.42),0 0 0 0 rgba(var(--pink-rgb),.45),inset 0 0 0 2px rgba(255,255,255,.65)}50%{box-shadow:0 10px 30px rgba(190,90,140,.5),0 0 0 9px rgba(var(--pink-rgb),0),inset 0 0 0 2px rgba(255,255,255,.65)}}
.music-panel{position:absolute;right:0;bottom:66px;width:min(312px,calc(100vw - 24px));padding:15px 16px 12px;border-radius:24px;border:1px solid rgba(255,255,255,.75);background:radial-gradient(circle at 88% -10%,rgba(247,168,196,.5),transparent 55%),radial-gradient(circle at -10% 110%,rgba(var(--purple-rgb),.28),transparent 55%),linear-gradient(160deg,rgba(255,255,255,.82),rgba(255,240,246,.68));backdrop-filter:blur(22px) saturate(1.6);-webkit-backdrop-filter:blur(22px) saturate(1.6);box-shadow:0 24px 55px rgba(160,70,115,.3),inset 0 1px 0 rgba(255,255,255,.9);opacity:0;visibility:hidden;transform:translateY(12px) scale(.96);transform-origin:bottom right;transition:opacity .24s cubic-bezier(.2,.9,.3,1.2),transform .24s cubic-bezier(.2,.9,.3,1.2),visibility 0s linear .24s}
.music-player.open .music-panel{opacity:1;visibility:visible;transform:none;transition:opacity .24s cubic-bezier(.2,.9,.3,1.2),transform .24s cubic-bezier(.2,.9,.3,1.2)}
.music-head{display:flex;align-items:center;gap:12px;min-width:0}
.music-cover{flex:none;width:52px;height:52px;padding:2px;border-radius:50%;background:linear-gradient(140deg,#ffd3e4,var(--pink) 50%,var(--purple));box-shadow:0 8px 20px rgba(190,90,140,.38)}
.music-cover img{display:block;width:100%;height:100%;border-radius:50%;object-fit:cover;animation:music-spin 10s linear infinite;animation-play-state:paused}
.music-player.playing .music-cover img{animation-play-state:running}
.music-meta{flex:1;min-width:0}
.music-title{font-weight:900;font-size:15.5px;line-height:1.35;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--text)}
.music-sub{color:var(--muted);font-size:12px;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.music-count{flex:none;align-self:flex-start;padding:3px 9px;border-radius:999px;background:rgba(var(--pink-rgb),.14);color:var(--pink);font-size:11px;font-weight:800;font-variant-numeric:tabular-nums}
.music-progress-row{display:flex;align-items:center;gap:9px;margin-top:13px;color:var(--muted);font-size:11px;font-variant-numeric:tabular-nums}
.music-progress-row span{flex:none;min-width:30px}
.music-progress-row span:last-child{text-align:right}
.music-range{flex:1;min-width:0;-webkit-appearance:none;appearance:none;height:18px;margin:0;background:transparent;cursor:pointer;--fill:0%}
.music-range:focus{outline:none}
.music-range::-webkit-slider-runnable-track{height:5px;border-radius:999px;background:linear-gradient(90deg,var(--pink),var(--purple)) 0/var(--fill) 100% no-repeat,rgba(190,140,165,.32)}
.music-range::-webkit-slider-thumb{-webkit-appearance:none;appearance:none;width:15px;height:15px;margin-top:-5px;border-radius:50%;background:#fff;border:2px solid var(--pink);box-shadow:0 2px 8px rgba(190,90,140,.5);transition:transform .15s}
.music-range:active::-webkit-slider-thumb{transform:scale(1.25)}
.music-range::-moz-range-track{height:5px;border-radius:999px;background:rgba(190,140,165,.32)}
.music-range::-moz-range-progress{height:5px;border-radius:999px;background:linear-gradient(90deg,var(--pink),var(--purple))}
.music-range::-moz-range-thumb{width:11px;height:11px;border-radius:50%;background:#fff;border:2px solid var(--pink);box-shadow:0 2px 8px rgba(190,90,140,.5)}
.music-controls{display:flex;align-items:center;justify-content:center;gap:12px;margin-top:4px}
.music-btn{width:38px;height:38px;padding:0;border:1px solid rgba(243,213,223,.9);border-radius:50%;background:rgba(255,255,255,.75);color:#a15a7c;cursor:pointer;display:grid;place-items:center;box-shadow:0 4px 12px rgba(190,90,130,.14);transition:transform .15s,color .15s,border-color .15s}
.music-btn svg{width:19px;height:19px;display:block}
.music-btn:hover{color:var(--pink);border-color:var(--pink2);transform:translateY(-1px)}
.music-btn:active{transform:scale(.92)}
.music-btn.main{width:52px;height:52px;border:0;background:linear-gradient(140deg,#f78fb8,var(--pink) 48%,var(--purple));color:#fff;box-shadow:0 12px 26px rgba(205,95,155,.48),inset 0 1px 0 rgba(255,255,255,.55)}
.music-btn.main svg{width:23px;height:23px}
.music-btn.main .icon-pause{display:none}
.music-player.playing .music-btn.main .icon-play{display:none}
.music-player.playing .music-btn.main .icon-pause{display:block}
.music-btn.mode{width:34px;height:34px;background:transparent;border-color:transparent;box-shadow:none;color:var(--muted)}
.music-btn.mode svg{width:18px;height:18px;display:none}
.music-btn.mode[data-mode=list] .icon-repeat,.music-btn.mode[data-mode=one] .icon-repeat-one,.music-btn.mode[data-mode=shuffle] .icon-shuffle{display:block}
.music-volume-row{display:flex;align-items:center;gap:8px;margin:2px auto 0;width:72%;color:var(--muted)}
.music-volume-row svg{flex:none;width:16px;height:16px;display:block}
.music-volume{--fill:80%}
.music-list{list-style:none;margin:11px -6px 0;padding:8px 0 2px;border-top:1px solid rgba(243,213,223,.85);max-height:146px;overflow-y:auto;scrollbar-width:thin;scrollbar-color:rgba(var(--pink-rgb),.45) transparent}
.music-list::-webkit-scrollbar{width:4px}
.music-list::-webkit-scrollbar-thumb{border-radius:999px;background:rgba(var(--pink-rgb),.45)}
.music-list li{display:flex;align-items:center;gap:9px;padding:7px 10px;border-radius:13px;cursor:pointer;line-height:1.35;color:var(--muted);transition:background .15s,color .15s}
.music-list li+li{margin-top:1px}
.music-list li:hover{background:rgba(var(--pink-rgb),.09);color:var(--text)}
.music-list li.active{background:linear-gradient(90deg,rgba(var(--pink-rgb),.18),rgba(var(--purple-rgb),.14));color:var(--pink)}
.music-list .track-cover{flex:none;width:30px;height:30px;border-radius:9px;object-fit:cover;background:rgba(var(--pink-rgb),.12)}
.music-list .track-no{flex:none;width:16px;text-align:center;font-size:11px;font-weight:700;font-variant-numeric:tabular-nums;opacity:.75}
.music-list .track-main{flex:1;min-width:0;display:flex;align-items:baseline;gap:7px}
.music-list .track-name{font-size:13.5px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.music-list li.active .track-name{font-weight:900}
.music-list .track-artist{flex:none;font-size:11px;opacity:.8;white-space:nowrap}
.music-eq{flex:none;display:none;align-items:flex-end;gap:2px;height:13px}
.music-list li.active .music-eq{display:flex}
.music-eq i{width:3px;border-radius:2px;background:linear-gradient(180deg,var(--pink2),var(--pink));height:5px}
.music-player.playing .music-eq i{animation:music-eq .9s ease-in-out infinite}
.music-player.playing .music-eq i:nth-child(2){animation-delay:.22s}
.music-player.playing .music-eq i:nth-child(3){animation-delay:.44s}
@keyframes music-eq{0%,100%{height:5px}50%{height:13px}}
html[data-theme=dark] .music-panel{border-color:rgba(255,205,226,.22);background:radial-gradient(circle at 88% -10%,rgba(var(--pink-rgb),.32),transparent 55%),radial-gradient(circle at -10% 110%,rgba(var(--purple-rgb),.3),transparent 55%),linear-gradient(160deg,rgba(52,38,70,.86),rgba(38,28,54,.78));box-shadow:0 24px 55px rgba(0,0,0,.5),inset 0 1px 0 rgba(255,255,255,.14)}
html[data-theme=dark] .music-btn{background:rgba(255,255,255,.08);border-color:rgba(255,205,226,.2);color:#e8b9cf}
html[data-theme=dark] .music-btn.main{color:#fff}
html[data-theme=dark] .music-btn.mode{background:transparent;border-color:transparent}
html[data-theme=dark] .music-list{border-top-color:rgba(255,205,226,.16)}
html[data-theme=dark] .music-disc .disc-badge{border-color:#3a2a4a}
html[data-theme=dark] .music-range::-webkit-slider-runnable-track{background:linear-gradient(90deg,var(--pink),var(--purple)) 0/var(--fill) 100% no-repeat,rgba(255,205,226,.22)}
html[data-theme=dark] .music-range::-moz-range-track{background:rgba(255,205,226,.22)}
.music-hint{position:absolute;right:66px;bottom:13px;z-index:1;padding:7px 13px;border-radius:999px;border:1px solid rgba(255,255,255,.8);background:linear-gradient(140deg,rgba(255,255,255,.85),rgba(255,228,240,.72));backdrop-filter:blur(16px) saturate(1.6);-webkit-backdrop-filter:blur(16px) saturate(1.6);box-shadow:0 10px 26px rgba(190,90,140,.3),inset 0 1px 0 rgba(255,255,255,.9);color:var(--pink);font-size:12.5px;font-weight:800;letter-spacing:.02em;white-space:nowrap;pointer-events:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent;opacity:0;visibility:hidden;transform:translateX(8px) scale(.94);transition:opacity .3s ease,transform .3s cubic-bezier(.2,.9,.3,1.2),visibility 0s linear .3s}
.music-hint::after{content:"";position:absolute;right:-5px;top:50%;width:9px;height:9px;margin-top:-5px;transform:rotate(45deg);border-top:1px solid rgba(255,255,255,.8);border-right:1px solid rgba(255,255,255,.8);background:rgba(255,236,244,.85);border-top-right-radius:3px}
.music-player.hint .music-hint{opacity:1;visibility:visible;transform:none;transition:opacity .3s ease,transform .3s cubic-bezier(.2,.9,.3,1.2);animation:music-hint-breathe 2.2s ease-in-out infinite}
.music-player.open .music-hint{opacity:0;visibility:hidden}
@keyframes music-hint-breathe{0%,100%{transform:translateX(0) scale(1);box-shadow:0 10px 26px rgba(190,90,140,.3),0 0 0 0 rgba(var(--pink-rgb),.35),inset 0 1px 0 rgba(255,255,255,.9)}50%{transform:translateX(-3px) scale(1.03);box-shadow:0 12px 30px rgba(190,90,140,.38),0 0 0 7px rgba(var(--pink-rgb),0),inset 0 1px 0 rgba(255,255,255,.9)}}
html[data-theme=dark] .music-hint{border-color:rgba(255,205,226,.28);background:linear-gradient(140deg,rgba(62,44,82,.88),rgba(46,32,64,.8));color:#f7a8c4;box-shadow:0 10px 26px rgba(0,0,0,.45),inset 0 1px 0 rgba(255,255,255,.14)}
html[data-theme=dark] .music-hint::after{border-color:rgba(255,205,226,.28);background:rgba(52,38,70,.9)}
@media(max-width:820px){.music-player{right:12px;bottom:calc(94px + env(safe-area-inset-bottom))}.music-disc{width:52px;height:52px}.music-panel{bottom:64px;width:min(312px,calc(100vw - 24px))}.music-hint{right:62px;bottom:11px}}
@media(prefers-reduced-motion:reduce){.music-disc img,.music-cover img,.music-eq i{animation-name:none!important}.music-player.playing .music-disc{animation:none}.music-panel,.music-hint{transition:none}.music-player.hint .music-hint{animation:none}}

/* --- skins (admin theme switcher): data-skin on <html>, stacks with data-theme=dark --- */
html[data-skin=ocean]{--bg:#f4faff;--bg2:#e8f4ff;--card:#ffffff;--text:#24384a;--muted:#64809a;--line:#d3e7f7;--pink:#2f8fd6;--pink2:#7cc3ee;--purple:#4f7fe0;--blue:#35b6c9;--pink-rgb:47,143,214;--purple-rgb:79,127,224;--shadow:0 10px 32px rgba(47,120,190,.12)}
html[data-skin=mint]{--bg:#f5fdf9;--bg2:#e9f9f0;--card:#ffffff;--text:#24403a;--muted:#5f8578;--line:#cdeedd;--pink:#1fae7d;--pink2:#6fd3ae;--purple:#2bb3a3;--blue:#57c7d4;--pink-rgb:31,174,125;--purple-rgb:43,179,163;--shadow:0 10px 32px rgba(31,150,110,.12)}
html[data-skin=grape]{--bg:#faf7ff;--bg2:#f1eaff;--card:#ffffff;--text:#3a2c50;--muted:#7d6b9c;--line:#e2d5f7;--pink:#8b5cf6;--pink2:#b79af0;--purple:#c05cd6;--blue:#7c8cf0;--pink-rgb:139,92,246;--purple-rgb:192,92,214;--shadow:0 10px 32px rgba(120,80,200,.13)}
html[data-skin=sunset]{--bg:#fffaf4;--bg2:#fff0e2;--card:#ffffff;--text:#4a3324;--muted:#9a7a5f;--line:#f7ddc4;--pink:#f0732f;--pink2:#ffb27a;--purple:#e84e7a;--blue:#f5b13d;--pink-rgb:240,115,47;--purple-rgb:232,78,122;--shadow:0 10px 32px rgba(220,110,50,.13)}
html[data-skin=starry]{--bg:#10142e;--bg2:#181d42;--card:#1d2349;--text:#eef0ff;--muted:#a7aedd;--line:#343c74;--pink:#8f9bff;--pink2:#b9c0ff;--purple:#c084fc;--blue:#67e8f9;--pink-rgb:143,155,255;--purple-rgb:192,132,252;--shadow:0 14px 38px rgba(0,0,20,.45)}
html[data-skin=ocean][data-theme=dark]{--bg:#0e1a28;--bg2:#122335;--card:#182c42;--text:#e8f4fd;--muted:#9dbdd6;--line:#27455f;--pink:#5db3ec;--pink2:#2f8fd6;--purple:#7d9bf0;--blue:#5fd0de;--pink-rgb:93,179,236;--purple-rgb:125,155,240}
html[data-skin=mint][data-theme=dark]{--bg:#0d201b;--bg2:#122a23;--card:#18352c;--text:#e9fbf3;--muted:#9fc9b8;--line:#26503f;--pink:#3ecf9b;--pink2:#1fae7d;--purple:#45c9b8;--blue:#6fd6e0;--pink-rgb:62,207,155;--purple-rgb:69,201,184}
html[data-skin=grape][data-theme=dark]{--bg:#1a1230;--bg2:#221741;--card:#2a1d4f;--text:#f3edff;--muted:#bda9de;--line:#43306e;--pink:#a87ff8;--pink2:#8b5cf6;--purple:#d07fe0;--blue:#93a2f5;--pink-rgb:168,127,248;--purple-rgb:208,127,224}
html[data-skin=sunset][data-theme=dark]{--bg:#26160e;--bg2:#331c11;--card:#402416;--text:#fff1e6;--muted:#d3ab8c;--line:#5c3820;--pink:#ff9450;--pink2:#f0732f;--purple:#f0709a;--blue:#ffc25e;--pink-rgb:255,148,80;--purple-rgb:240,112,154}
html[data-skin=starry][data-theme=dark]{--bg:#0a0d24;--bg2:#10142e;--card:#171c3d;--text:#eef0ff;--muted:#9aa3d6;--line:#2c3468;--pink:#8f9bff;--pink2:#6d7bf0;--purple:#c084fc;--blue:#67e8f9;--pink-rgb:143,155,255;--purple-rgb:192,132,252}
html[data-skin]:not([data-skin=sakura]) ::selection{background:rgba(var(--pink-rgb),.28);color:var(--text)}
html[data-skin]:not([data-skin=sakura]) .hero.page-hero{background:linear-gradient(120deg,color-mix(in srgb,var(--card) 88%,transparent),rgba(var(--pink-rgb),.16)),linear-gradient(135deg,rgba(var(--pink-rgb),.28),rgba(var(--purple-rgb),.24))}
html[data-skin]:not([data-skin=sakura])[data-theme=dark] .hero.page-hero{background:linear-gradient(120deg,rgba(var(--pink-rgb),.20),rgba(var(--purple-rgb),.14)),linear-gradient(135deg,var(--bg2),var(--bg))}
html[data-skin=starry] .hero.page-hero{background:linear-gradient(120deg,rgba(29,35,73,.92),rgba(76,55,140,.55)),linear-gradient(135deg,#232a5e,#3b2a6e)}
html[data-skin]:not([data-skin=sakura]) .cover{background:linear-gradient(135deg,rgba(var(--pink-rgb),.35),rgba(var(--purple-rgb),.35))}
html[data-skin]:not([data-skin=sakura]) .media-thumb{background:linear-gradient(135deg,rgba(var(--pink-rgb),.25),rgba(var(--purple-rgb),.25))}
html[data-skin]:not([data-skin=sakura]) .cover-preview{background:linear-gradient(135deg,rgba(var(--pink-rgb),.3),rgba(var(--purple-rgb),.3))}
html[data-skin]:not([data-skin=sakura]) .searchbar{color:var(--pink)}
html[data-skin]:not([data-skin=sakura]) .searchbar input{color:var(--text)}
html[data-skin]:not([data-skin=sakura]) .searchbar input::placeholder{color:var(--muted)}
html[data-skin=starry] .searchbar{background:rgba(29,35,73,.92);border-color:rgba(185,192,255,.35)}
html[data-skin]:not([data-skin=sakura]) .wechat-card{border-color:var(--line);background:radial-gradient(circle at 12% 8%,rgba(255,255,255,.85) 0 52px,transparent 54px),radial-gradient(circle at 90% 16%,rgba(var(--pink-rgb),.28) 0 66px,transparent 68px),radial-gradient(circle at 84% 92%,rgba(var(--purple-rgb),.24) 0 74px,transparent 76px),linear-gradient(150deg,var(--card) 0%,rgba(var(--pink-rgb),.14) 52%,rgba(var(--purple-rgb),.16) 100%);box-shadow:0 22px 48px rgba(var(--pink-rgb),.22)}
html[data-skin]:not([data-skin=sakura]) .wechat-name{color:var(--text)}
html[data-skin]:not([data-skin=sakura]) .wechat-sub,html[data-skin]:not([data-skin=sakura]) .wechat-guide strong{color:var(--pink)}
html[data-skin]:not([data-skin=sakura]) .wechat-guide{color:var(--muted)}
html[data-skin]:not([data-skin=sakura]) .wechat-qr-frame{border-color:var(--line);box-shadow:0 14px 34px rgba(var(--pink-rgb),.18)}
html[data-skin]:not([data-skin=sakura]) .wechat-deco{color:var(--pink2)}
html[data-skin]:not([data-skin=sakura]) .wechat-card:before,html[data-skin]:not([data-skin=sakura]) .wechat-card:after{background:linear-gradient(135deg,var(--pink2),var(--pink))}
html[data-skin=starry] .wechat-card{background:radial-gradient(circle at 90% 16%,rgba(143,155,255,.3) 0 66px,transparent 68px),radial-gradient(circle at 84% 92%,rgba(192,132,252,.26) 0 74px,transparent 76px),linear-gradient(150deg,#1d2349,#2a2a5e 55%,#33235e)}
html[data-skin]:not([data-skin=sakura]) .music-disc{background:linear-gradient(140deg,var(--pink2),var(--pink) 45%,var(--purple));box-shadow:0 10px 26px rgba(var(--pink-rgb),.45),inset 0 0 0 2px rgba(255,255,255,.65)}
html[data-skin]:not([data-skin=sakura]) .music-panel{border-color:var(--line);background:radial-gradient(circle at 88% -10%,rgba(var(--pink-rgb),.32),transparent 55%),radial-gradient(circle at -10% 110%,rgba(var(--purple-rgb),.26),transparent 55%),linear-gradient(160deg,color-mix(in srgb,var(--card) 86%,transparent),color-mix(in srgb,var(--bg2) 78%,transparent));box-shadow:0 24px 55px rgba(var(--pink-rgb),.28),inset 0 1px 0 rgba(255,255,255,.7)}
html[data-skin]:not([data-skin=sakura]) .music-cover{background:linear-gradient(140deg,var(--pink2),var(--pink) 50%,var(--purple));box-shadow:0 8px 20px rgba(var(--pink-rgb),.4)}
html[data-skin]:not([data-skin=sakura]) .music-btn{border-color:var(--line);background:color-mix(in srgb,var(--card) 82%,transparent);color:var(--muted)}
html[data-skin]:not([data-skin=sakura]) .music-btn.main{background:linear-gradient(140deg,var(--pink2),var(--pink) 48%,var(--purple));color:#fff;box-shadow:0 12px 26px rgba(var(--pink-rgb),.45)}
html[data-skin]:not([data-skin=sakura]) .music-list{border-top-color:var(--line);scrollbar-color:rgba(var(--pink-rgb),.45) transparent}
html[data-skin]:not([data-skin=sakura]) .music-list::-webkit-scrollbar-thumb{background:rgba(var(--pink-rgb),.45)}
html[data-skin]:not([data-skin=sakura]) .music-range::-webkit-slider-thumb{border-color:var(--pink);box-shadow:0 2px 8px rgba(var(--pink-rgb),.5)}
html[data-skin]:not([data-skin=sakura]) .music-range::-moz-range-thumb{border-color:var(--pink)}
html[data-skin]:not([data-skin=sakura]) .btn{box-shadow:0 10px 24px rgba(var(--pink-rgb),.3)}
html[data-skin]:not([data-skin=sakura]) .post-card,html[data-skin]:not([data-skin=sakura]) .filters a{box-shadow:0 8px 26px rgba(var(--pink-rgb),.1)}
html[data-skin]:not([data-skin=sakura]) .tabbar{box-shadow:0 16px 40px rgba(var(--pink-rgb),.25)}
html[data-skin]:not([data-skin=sakura]) .toast{background:var(--text);color:var(--bg)}
/* admin theme picker */
.theme-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-top:4px}
.theme-option{display:flex;align-items:center;gap:11px;padding:13px 14px;border:2px solid var(--line);border-radius:17px;background:var(--card);cursor:pointer;text-align:left;transition:border-color .15s,transform .15s,box-shadow .15s;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}
.theme-option:hover{transform:translateY(-2px)}
.theme-option.active{border-color:var(--pink);box-shadow:0 8px 22px rgba(var(--pink-rgb),.25)}
.theme-dot{flex:none;width:34px;height:34px;border-radius:50%;border:2px solid rgba(255,255,255,.85);box-shadow:0 4px 12px rgba(0,0,0,.18)}
.theme-option strong{display:block;font-size:15px;line-height:1.3}
.theme-option span{color:var(--muted);font-size:12.5px}
.theme-option .theme-check{margin-left:auto;color:var(--pink);font-weight:900;visibility:hidden}
.theme-option.active .theme-check{visibility:visible}
@media(max-width:640px){.theme-grid{grid-template-columns:repeat(2,1fr)}.theme-option{padding:11px 12px}}
.track-list{display:grid;gap:12px;margin-top:6px}
.track-card{border:1px solid var(--line);border-radius:18px;padding:14px;background:rgba(var(--pink-rgb),.04)}
.track-card.is-hidden{opacity:.62}
.track-card.is-hidden .track-cover-preview{filter:grayscale(.7)}
.track-head{display:flex;align-items:center;gap:11px;min-width:0}
.track-cover-preview{flex:none;width:48px;height:48px;border-radius:14px;object-fit:cover;background:rgba(var(--pink-rgb),.14);border:1px solid var(--line)}
.track-head-main{flex:1;min-width:0}
.track-head-main strong{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:15px}
.track-head-main span{color:var(--muted);font-size:12px}
.track-hidden-badge{display:inline-block;padding:2px 8px;border-radius:999px;background:rgba(120,120,140,.18);color:var(--muted);font-size:11px;font-weight:800;margin-left:6px;vertical-align:2px}
.track-actions{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}
.track-actions button{min-width:40px;min-height:38px;padding:7px 10px;border:1px solid var(--line);border-radius:11px;background:var(--card);cursor:pointer;font-size:13px;font-weight:700;color:var(--text)}
.track-actions button:disabled{opacity:.35;cursor:default}
.track-actions button.danger{color:#d94f70;border-color:rgba(217,79,112,.4)}
.track-actions button.on{background:linear-gradient(135deg,rgba(var(--pink-rgb),.2),rgba(var(--purple-rgb),.2));border-color:var(--pink2);color:var(--pink)}
.track-fields{display:grid;grid-template-columns:1fr 1fr;gap:10px 14px;margin-top:12px}
.track-fields .field{margin:0}
.track-fields .wide{grid-column:1/-1}
.track-url-row{display:flex;gap:7px;flex-wrap:wrap}
.track-url-row input{flex:1;min-width:150px}
.track-url-row button{flex:none;min-height:40px;padding:7px 12px}
@media(max-width:640px){.track-fields{grid-template-columns:1fr}.track-head{flex-wrap:wrap}.track-actions{justify-content:flex-start}}
/* admin card lists (posts/categories/comments/overview): no squeezed tables */
.admin-list{display:grid;gap:12px;margin-top:16px}
.admin-item{border:1px solid var(--line);border-radius:18px;padding:16px;background:rgba(var(--pink-rgb),.04);min-width:0}
.admin-item-title{font-size:17px;font-weight:900;line-height:1.45;overflow-wrap:anywhere}
.admin-item-sub{color:var(--muted);font-size:13px;margin-top:5px;line-height:1.6;overflow-wrap:anywhere}
.admin-item-body{color:var(--muted);line-height:1.7;margin-top:8px;overflow-wrap:anywhere;white-space:pre-wrap}
.admin-tags{display:flex;flex-wrap:wrap;gap:7px;margin-top:11px}
.admin-tag{white-space:nowrap;font-size:12.5px;font-weight:700;padding:5px 11px;border-radius:999px;background:rgba(var(--pink-rgb),.11);color:var(--pink);border:1px solid rgba(var(--pink-rgb),.22);line-height:1.35}
.admin-tag.plain{background:var(--card);color:var(--muted);border-color:var(--line)}
.admin-item-actions{display:grid;grid-template-columns:1fr 1fr;gap:9px;margin-top:14px}
.admin-item-actions .btn{width:100%;min-height:44px;white-space:nowrap}
.admin-head{display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap}
.admin-head h1{margin:0}
.admin-head .btn{white-space:nowrap;min-height:44px}
.admin-item,.admin-tags,.admin-item-actions{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}
.admin-item-body{-webkit-user-select:text;user-select:text;-webkit-touch-callout:default}
@media(max-width:640px){
.admin-grid{gap:14px}
.admin-menu{grid-template-columns:repeat(4,1fr);gap:6px;padding:10px}
.admin-menu button{padding:11px 2px;font-size:13.5px;text-align:center;white-space:nowrap;min-height:44px;border-radius:11px}
.admin-panel{padding:18px 14px;min-height:0;overflow:hidden}
.admin-panel h1{font-size:26px;line-height:1.3}
.admin-panel h2{font-size:20px}
.stats{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.stat{min-width:0;padding:14px 12px}
.stat strong{font-size:23px;overflow-wrap:anywhere}
.chip{white-space:nowrap}
.admin-panel .table{display:block;overflow-x:auto;-webkit-overflow-scrolling:touch}
.admin-panel .table th,.admin-panel .table td{white-space:nowrap}
.media-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:11px}
.media-card{min-width:0}
.media-thumb{height:104px}
.media-meta{padding:10px;font-size:12.5px}
.media-actions{display:grid;grid-template-columns:1fr 1fr;gap:6px;padding:0 10px 11px}
.media-actions button{min-height:40px;padding:8px 2px;font-size:12.5px;white-space:nowrap}
.toolbar{gap:7px}
.toolbar button{flex:1 1 auto;min-height:42px;padding:9px 10px;white-space:nowrap;font-size:13.5px}
.row-actions{gap:8px}
.row-actions .btn{flex:1 1 auto;min-height:44px;white-space:nowrap}
.field label{line-height:1.55}
.field input,.field select{min-height:46px}
.theme-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.theme-option{gap:8px;padding:11px 10px;min-width:0}
.theme-option strong{white-space:nowrap;font-size:14px}
.theme-option span{font-size:12px;line-height:1.4}
.theme-dot{width:28px;height:28px}
.template-option{padding:12px;gap:11px}
.tpl-sketch{width:54px;height:42px}
.track-card{padding:13px}
.track-head{align-items:flex-start}
.track-actions{display:grid;grid-template-columns:repeat(4,1fr);width:100%}
.track-actions button{min-width:0;min-height:42px;padding:8px 2px;white-space:nowrap;font-size:12.5px}
.track-url-row{display:grid;grid-template-columns:1fr 1fr}
.track-url-row input{grid-column:1/-1;min-width:0;width:100%}
.track-url-row button{min-height:42px;white-space:nowrap}
.insert-tabs button{min-width:0;flex:1;padding:10px 4px;white-space:nowrap;font-size:14px;min-height:44px}
.symbol-cats button{min-height:42px;white-space:nowrap}
.chart-box{padding:12px 10px}
.dropzone{padding:24px 14px}
.modal{padding:18px 15px}
}

/* --- frontend templates (admin template switcher): data-template on <html>,
   layout only; stacks with data-skin colours and data-theme=dark night mode.
   Admin page (body.admin-page) is excluded from layout-width changes. --- */

/* admin template picker */
.template-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:12px;margin-top:4px}
.template-option{display:flex;align-items:center;gap:13px;padding:13px 14px;border:2px solid var(--line);border-radius:17px;background:var(--card);cursor:pointer;text-align:left;transition:border-color .15s,transform .15s,box-shadow .15s;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}
.template-option:hover{transform:translateY(-2px)}
.template-option.active{border-color:var(--pink);box-shadow:0 8px 22px rgba(var(--pink-rgb),.25)}
.template-option strong{display:block;font-size:15px;line-height:1.3}
.template-option .tpl-text span{color:var(--muted);font-size:12.5px;line-height:1.45}
.template-option .theme-check{margin-left:auto;color:var(--pink);font-weight:900;visibility:hidden;flex:none}
.template-option.active .theme-check{visibility:visible}
.tpl-sketch{flex:none;position:relative;width:62px;height:48px;border-radius:9px;border:1px solid var(--line);background:linear-gradient(180deg,var(--bg),var(--bg2));overflow:hidden}
.tpl-sketch i{position:absolute;border-radius:3px;background:rgba(var(--pink-rgb),.45)}
.tpl-sketch .sk-hero{left:0;right:0;top:0;height:17px;border-radius:0;background:linear-gradient(120deg,var(--pink2),var(--purple));opacity:.85}
.tpl-classic .sk-a{left:5px;top:21px;width:34px;height:10px}.tpl-classic .sk-b{left:5px;top:34px;width:34px;height:10px}
.tpl-classic .sk-c{right:5px;top:21px;width:13px;height:23px;background:rgba(var(--purple-rgb),.45)}.tpl-classic .sk-d{display:none}
.tpl-magazine .sk-hero{height:10px}
.tpl-magazine .sk-a{left:5px;top:14px;width:16px;height:14px}.tpl-magazine .sk-b{left:23px;top:14px;width:16px;height:14px}
.tpl-magazine .sk-c{right:5px;top:14px;width:16px;height:14px;background:rgba(var(--purple-rgb),.45)}
.tpl-magazine .sk-d{left:5px;right:5px;top:31px;height:12px;background:rgba(var(--purple-rgb),.3)}
.tpl-minimal .sk-hero{left:16px;right:16px;top:5px;height:8px;border-radius:4px;background:rgba(var(--pink-rgb),.35)}
.tpl-minimal .sk-a{left:16px;right:16px;top:18px;height:4px;background:rgba(var(--purple-rgb),.4)}
.tpl-minimal .sk-b{left:16px;right:16px;top:26px;height:4px;background:rgba(var(--purple-rgb),.4)}
.tpl-minimal .sk-c{left:16px;right:16px;top:34px;height:4px;background:rgba(var(--purple-rgb),.4)}
.tpl-minimal .sk-d{display:none}
.tpl-immersive{background:linear-gradient(180deg,#1b2148,#0d1026)}
.tpl-immersive .sk-hero{height:48px;background:linear-gradient(160deg,rgba(143,155,255,.55),rgba(192,132,252,.35))}
.tpl-immersive .sk-a{left:14px;right:14px;top:12px;height:7px;background:rgba(255,255,255,.85)}
.tpl-immersive .sk-b{left:20px;right:20px;top:23px;height:4px;background:rgba(255,255,255,.55)}
.tpl-immersive .sk-c{left:8px;bottom:5px;width:20px;height:9px;background:rgba(255,255,255,.28)}
.tpl-immersive .sk-d{right:8px;bottom:5px;width:20px;height:9px;background:rgba(255,255,255,.28)}
@media(max-width:640px){.template-grid{grid-template-columns:1fr}}

/* shared: no blue long-press highlight in new blocks */
.author-strip,.post-row h2,.post-row .meta,.template-option{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}
.post-row p{-webkit-user-select:text;user-select:text;-webkit-touch-callout:default}

/* ===== magazine 卡片杂志 ===== */
html[data-template=magazine] body:not(.admin-page) .wrap{width:min(1240px,calc(100% - 32px))}
html[data-template=magazine] .hero.hero-home{min-height:300px}
html[data-template=magazine] .hero.hero-home .hero-inner{width:min(1240px,calc(100% - 40px));padding:56px 0 72px}
html[data-template=magazine] .hero.hero-home h1{font-size:clamp(34px,5vw,52px)}
html[data-template=magazine] .hero.hero-home .searchbar{margin-top:18px}
html[data-template=magazine] .hero.hero-home .scroll-hint{display:none}
.author-strip{display:flex;align-items:center;gap:18px;padding:18px 22px;margin-top:20px}
.author-strip .avatar{width:62px;height:62px;border-radius:50%;flex:none;margin:0}
.author-strip-main{flex:1;min-width:0}
.author-strip-main h3{margin:0 0 4px;font-size:18px}
.author-strip-main p{margin:0;color:var(--muted);line-height:1.6;font-size:14px}
.author-strip .author-stats{margin:0;flex:none;min-width:230px}
.author-strip .social-row{margin-top:8px}
html[data-template=magazine] .layout{grid-template-columns:1fr}
html[data-template=magazine] .grid{grid-template-columns:repeat(3,minmax(0,1fr));gap:22px}
html[data-template=magazine] .post-card{border-radius:24px}
html[data-template=magazine] .post-card .cover{height:auto;aspect-ratio:16/10}
html[data-template=magazine] .grid-tpl-magazine .post-card:first-child{grid-column:span 2}
html[data-template=magazine] .grid-tpl-magazine .post-card:first-child .cover{aspect-ratio:16/7}
html[data-template=magazine] .grid-tpl-magazine .post-card:first-child .post-body h2{font-size:26px}
html[data-template=magazine] .post-body p{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
html[data-template=magazine] .article{max-width:920px}
html[data-template=magazine] .gallery{columns:4 260px}
@media(max-width:980px){html[data-template=magazine] .grid{grid-template-columns:repeat(2,minmax(0,1fr))}html[data-template=magazine] .grid-tpl-magazine .post-card:first-child{grid-column:span 2}}
@media(max-width:820px){
  html[data-template=magazine] .hero.hero-home{min-height:240px}
  html[data-template=magazine] .hero.hero-home .hero-inner{padding:40px 0 60px}
  html[data-template=magazine] .grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
  html[data-template=magazine] .grid-tpl-magazine .post-card:first-child{grid-column:span 2}
  html[data-template=magazine] .grid-tpl-magazine .post-card:first-child .cover{aspect-ratio:16/8}
  html[data-template=magazine] .grid-tpl-magazine .post-card:first-child .post-body h2{font-size:20px}
  html[data-template=magazine] .post-card{border-radius:18px}
  html[data-template=magazine] .post-card .cover{aspect-ratio:4/3}
  html[data-template=magazine] .post-body{padding:12px 13px 14px}
  html[data-template=magazine] .post-body h2{font-size:15.5px;margin:6px 0}
  html[data-template=magazine] .post-body p{font-size:13px;line-height:1.6;-webkit-line-clamp:2}
  html[data-template=magazine] .post-body .meta{font-size:11.5px;gap:6px}
  html[data-template=magazine] .post-body .chips{display:none}
  .author-strip{flex-wrap:wrap;gap:12px;padding:16px}
  .author-strip .author-stats{min-width:0;width:100%}
}

/* ===== minimal 简约清新 ===== */
html[data-template=minimal] body:not(.admin-page) .wrap{width:min(780px,calc(100% - 36px))}
html[data-template=minimal] body:not(.admin-page){background:var(--bg)}
html[data-template=minimal] header.site{background:color-mix(in srgb,var(--bg) 88%,transparent);border-bottom-color:transparent}
html[data-template=minimal] .card{box-shadow:none;border-radius:16px}
html[data-template=minimal] .hero.hero-home{min-height:0;background-image:none!important;color:var(--text);align-items:flex-start}
html[data-template=minimal] .hero.hero-home:before{display:none}
html[data-template=minimal] .hero.hero-home .wave,html[data-template=minimal] .hero.hero-home .scroll-hint,html[data-template=minimal] .hero.hero-home .hero-stats{display:none}
html[data-template=minimal] .hero.hero-home .hero-inner{width:min(780px,calc(100% - 36px));padding:64px 0 8px}
html[data-template=minimal] .hero.hero-home .eyebrow{background:transparent;border:0;color:var(--pink);padding:0;backdrop-filter:none}
html[data-template=minimal] .hero.hero-home h1{font-size:clamp(34px,6vw,48px);text-shadow:none;margin:12px 0 8px}
html[data-template=minimal] .hero.hero-home p{color:var(--muted);text-shadow:none;font-size:17px}
html[data-template=minimal] .hero.hero-home .notice{background:rgba(var(--pink-rgb),.08);border-color:var(--line);color:var(--text);backdrop-filter:none}
html[data-template=minimal] .searchbar{background:var(--card);border:1px solid var(--line);box-shadow:none;color:var(--muted);max-width:440px}
html[data-template=minimal] .searchbar input{color:var(--text)}
html[data-template=minimal] .searchbar input::placeholder{color:var(--muted)}
html[data-template=minimal] .filters{margin-top:34px}
html[data-template=minimal] .filters a{border:0;background:transparent;box-shadow:none;border-radius:0;padding:8px 10px;color:var(--muted)}
html[data-template=minimal] .filters a.active{background:transparent;color:var(--pink);box-shadow:inset 0 -2px 0 var(--pink)}
html[data-template=minimal] .layout{grid-template-columns:1fr;margin-top:8px}
html[data-template=minimal] .layout>section>h2{font-size:15px;letter-spacing:.14em;color:var(--muted);margin:18px 0 4px}
.post-list{display:grid}
.post-row{display:flex;gap:20px;align-items:flex-start;padding:26px 2px;border-bottom:1px solid var(--line)}
.post-row-main{flex:1;min-width:0}
.post-row .meta{font-size:13px}
.post-row .pin-badge{color:var(--pink);font-weight:800}
.post-row h2{margin:8px 0;font-size:23px;line-height:1.4}
.post-row h2 a:hover{color:var(--pink)}
.post-row p{margin:0;color:var(--muted);line-height:1.8;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.post-row .chips{margin-top:12px}
.post-row .chip{background:transparent;border:0;padding:0;color:var(--muted)}
.post-row-thumb{flex:none;width:118px}
.post-row .cover-thumb{height:88px;border-radius:14px;overflow:hidden}
.post-row .cover-thumb img{width:100%;height:100%;object-fit:cover;display:block}
html[data-template=minimal] .hero.page-hero{background:transparent;border:0;box-shadow:none;padding:44px 0 6px;border-radius:0}
html[data-template=minimal] .hero.page-hero:after{display:none}
html[data-template=minimal] .article{max-width:720px}
html[data-template=minimal] .article-head{text-align:left;padding:36px 0 10px}
html[data-template=minimal] .prose{font-size:17.5px;line-height:2.05}
html[data-template=minimal] .comments{border:0;background:transparent;padding:26px 0}
html[data-template=minimal] .gallery{columns:2 240px}
html[data-template=minimal] .friend-card{box-shadow:none}
@media(max-width:820px){
  html[data-template=minimal] .hero.hero-home .hero-inner{padding:44px 0 4px}
  .post-row{gap:14px;padding:20px 0}
  .post-row h2{font-size:19px}
  .post-row-thumb{width:84px}
  .post-row .cover-thumb{height:64px;border-radius:11px}
  html[data-template=minimal] .article-head h1{font-size:30px}
}

/* ===== immersive 星空沉浸 (dark-first; accent still follows skin) ===== */
html[data-template=immersive]{--bg:#0d1026;--bg2:#151a3d;--card:rgba(33,40,84,.66);--text:#eef0ff;--muted:#aab3dd;--line:rgba(160,170,255,.28);--shadow:0 18px 45px rgba(0,0,10,.45)}
html[data-template=immersive] body:not(.admin-page){background:radial-gradient(circle at 85% 0,rgba(var(--purple-rgb),.28) 0,transparent 32rem),radial-gradient(circle at 8% 18%,rgba(var(--pink-rgb),.20) 0,transparent 28rem),linear-gradient(180deg,var(--bg),var(--bg2))}
html[data-template=immersive] header.site{background:rgba(13,16,38,.62);border-bottom-color:rgba(160,170,255,.22)}
html[data-template=immersive] .card{background:var(--card);backdrop-filter:blur(16px) saturate(1.3);-webkit-backdrop-filter:blur(16px) saturate(1.3);border-color:var(--line)}
html[data-template=immersive] .hero.hero-home{min-height:100svh;align-items:center;text-align:center}
html[data-template=immersive] .hero.hero-home:before{background:radial-gradient(circle at 18% 22%,rgba(255,255,255,.9) 0 1.2px,transparent 1.8px),radial-gradient(circle at 72% 14%,rgba(255,255,255,.8) 0 1px,transparent 1.6px),radial-gradient(circle at 88% 38%,rgba(255,255,255,.7) 0 1.4px,transparent 2px),radial-gradient(circle at 34% 64%,rgba(255,255,255,.6) 0 1px,transparent 1.6px),radial-gradient(circle at 58% 30%,rgba(255,255,255,.75) 0 1.1px,transparent 1.7px),radial-gradient(circle at 8% 52%,rgba(255,255,255,.6) 0 1px,transparent 1.6px),linear-gradient(0deg,rgba(13,16,38,.92) 0%,rgba(13,16,38,.35) 42%,rgba(13,16,38,.30) 70%,rgba(13,16,38,.55) 100%)}
html[data-template=immersive] .hero.hero-home .hero-inner{padding:110px 0 120px;display:flex;flex-direction:column;align-items:center}
html[data-template=immersive] .hero.hero-home h1{font-size:clamp(52px,10vw,96px);text-shadow:0 6px 44px rgba(80,90,255,.55)}
html[data-template=immersive] .hero.hero-home .searchbar{background:rgba(20,25,58,.72);border-color:rgba(185,192,255,.4);color:#c3cbff;box-shadow:0 16px 40px rgba(0,0,20,.45);width:min(520px,100%)}
html[data-template=immersive] .hero.hero-home .searchbar input{color:#fff}
html[data-template=immersive] .hero.hero-home .searchbar input::placeholder{color:#9aa3d6}
html[data-template=immersive] .hero.hero-home .scroll-hint{display:grid;bottom:34px}
html[data-template=immersive] .hero.page-hero{background:linear-gradient(120deg,rgba(33,40,84,.85),rgba(var(--purple-rgb),.30)),linear-gradient(135deg,#1b2148,#33235e);color:#fff}
html[data-template=immersive] .hero.page-hero p{color:rgba(238,240,255,.85)}
html[data-template=immersive] .filters a{background:rgba(33,40,84,.6);border-color:var(--line);backdrop-filter:blur(12px)}
html[data-template=immersive] .filters a.active{background:var(--pink);color:#fff}
html[data-template=immersive] .tabbar{background:rgba(20,25,58,.78);border-color:rgba(160,170,255,.3)}
html[data-template=immersive] .wechat-card{border-color:rgba(160,170,255,.35);background:radial-gradient(circle at 90% 16%,rgba(var(--pink-rgb),.30) 0 66px,transparent 68px),radial-gradient(circle at 84% 92%,rgba(var(--purple-rgb),.28) 0 74px,transparent 76px),linear-gradient(150deg,rgba(33,40,84,.92),rgba(42,42,94,.9) 55%,rgba(51,35,94,.92));box-shadow:0 22px 48px rgba(0,0,20,.5)}
html[data-template=immersive] .wechat-name{color:#f2f3ff}
html[data-template=immersive] .wechat-sub,html[data-template=immersive] .wechat-guide strong{color:var(--pink2)}
html[data-template=immersive] .wechat-guide{color:#b9c0e8}
html[data-template=immersive] .music-panel{border-color:rgba(185,192,255,.3);background:radial-gradient(circle at 88% -10%,rgba(var(--pink-rgb),.34),transparent 55%),radial-gradient(circle at -10% 110%,rgba(var(--purple-rgb),.32),transparent 55%),linear-gradient(160deg,rgba(36,43,92,.88),rgba(24,29,66,.82));box-shadow:0 24px 55px rgba(0,0,20,.55),inset 0 1px 0 rgba(255,255,255,.16)}
html[data-template=immersive] .music-title{color:#f2f3ff}
html[data-template=immersive] .music-btn{background:rgba(255,255,255,.09);border-color:rgba(185,192,255,.28);color:#cdd4ff}
html[data-template=immersive] .music-btn.main{color:#fff}
html[data-template=immersive] .music-list{border-top-color:rgba(185,192,255,.2)}
html[data-template=immersive] ::selection{background:rgba(var(--pink-rgb),.45);color:#fff}
html[data-template=immersive] .article{max-width:900px}
@media(max-width:820px){
  html[data-template=immersive] .hero.hero-home{min-height:100svh}
  html[data-template=immersive] .hero.hero-home .hero-inner{padding:80px 0 110px}
  html[data-template=immersive] .hero.hero-home h1{font-size:clamp(46px,14vw,60px)}
  html[data-template=immersive] .hero.hero-home .scroll-hint{bottom:calc(104px + env(safe-area-inset-bottom))}
}
`;

const PUBLIC_SCRIPT = `
(function(){
  var saved=localStorage.getItem('sakura-theme');
  if(saved)document.documentElement.dataset.theme=saved;
  else if(window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches)document.documentElement.dataset.theme='dark';
  /* Canvas sakura: original implementation; motion params informed by
     MIT sakura.js (wind + gravity) and let-it-blossom (bezier notched petal,
     yaw/pitch/roll flutter, DPR cap 2, reduced-motion). No code copied. */
  (function sakuraCanvas(){
    var canvas=document.querySelector('.petals-canvas');
    if(!canvas||!canvas.getContext)return;
    if(window.matchMedia('(prefers-reduced-motion: reduce)').matches){canvas.remove();return;}
    var ctx=canvas.getContext('2d');
    var W=0,H=0,dpr=1,petals=[],sprites=null,raf=0,last=0,running=false,windPhase=Math.random()*10;
    function isDark(){return document.documentElement.dataset.theme==='dark';}
    /* one notched petal path, unit box: base at (0,.52), tips at (+/-.26,-.50), notch (0,-.31) */
    function petalPath(c){
      c.beginPath();
      c.moveTo(0,.52);
      c.bezierCurveTo(-.30,.34,-.41,.02,-.37,-.26);
      c.bezierCurveTo(-.35,-.40,-.31,-.48,-.26,-.50);
      c.bezierCurveTo(-.18,-.42,-.08,-.35,0,-.31);
      c.bezierCurveTo(.08,-.35,.18,-.42,.26,-.50);
      c.bezierCurveTo(.31,-.48,.35,-.40,.37,-.26);
      c.bezierCurveTo(.41,.02,.30,.34,0,.52);
      c.closePath();
    }
    function makeSprite(blossom,dark,variant){
      var S=blossom?192:144, cv=document.createElement('canvas');
      cv.width=S;cv.height=S;
      var c=cv.getContext('2d');
      var skin=document.documentElement.dataset.skin||'sakura';
      var palettes={
        sakura:{base:['#e7548c','#f06a9c','#dd4f84'],darkBase:['#c94f82','#d95f92','#b84374'],mid:'#ff9ec0',darkMid:'#e88bb2',soft:'#ffc9dd',darkSoft:'#f4b3cd',tip:'#fff5f9',darkTip:'#ffe0ec',edge:'190,45,105',vein:'205,72,122',shade:'214,61,126'},
        ocean:{base:['#2f8fd6','#4aa8e8','#2278bc'],darkBase:['#3d9be0','#5db3ec','#2c84c4'],mid:'#8fd0f5',darkMid:'#7cc3ee',soft:'#c4e6fb',darkSoft:'#a8d8f7',tip:'#f2faff',darkTip:'#e2f2fd',edge:'20,100,170',vein:'40,130,200',shade:'47,143,214'},
        mint:{base:['#1fae7d','#35c493','#178f66'],darkBase:['#27b98a','#3ecf9b','#1d9c72'],mid:'#7fe0bb',darkMid:'#6fd3ae',soft:'#c2f2dd',darkSoft:'#a2e8cc',tip:'#f2fff8',darkTip:'#e2fdf0',edge:'14,130,92',vein:'24,160,112',shade:'31,174,125'},
        grape:{base:['#8b5cf6','#a87ff8','#7444e0'],darkBase:['#9a6ef5','#b79af0','#8352e8'],mid:'#c4a8fb',darkMid:'#b79af0',soft:'#e2d2fd',darkSoft:'#d3bdfa',tip:'#faf5ff',darkTip:'#f0e6ff',edge:'110,60,210',vein:'140,90,235',shade:'139,92,246'},
        sunset:{base:['#f0732f','#ff9450','#e05a1c'],darkBase:['#f5823d','#ffa266','#e86a28'],mid:'#ffb27a',darkMid:'#ffa87a',soft:'#ffd9b8',darkSoft:'#ffcba3',tip:'#fff7ee',darkTip:'#ffeedd',edge:'200,85,20',vein:'230,110,40',shade:'240,115,47'},
        starry:{base:['#6d7bf0','#8f9bff','#5a68e0'],darkBase:['#7d8bf5','#a5aefc','#6878e8'],mid:'#b9c0ff',darkMid:'#aab3fb',soft:'#d6daff',darkSoft:'#c6cbff',tip:'#f4f5ff',darkTip:'#e8eaff',edge:'90,100,220',vein:'120,130,245',shade:'109,123,240'}
      };
      var pal=palettes[skin]||palettes.sakura;
      var base=(dark?pal.darkBase:pal.base)[variant];
      var mid=dark?pal.darkMid:pal.mid, soft=dark?pal.darkSoft:pal.soft, tip=dark?pal.darkTip:pal.tip;
      function onePetal(scale,rot,ox,oy){
        c.save();c.translate(ox,oy);c.rotate(rot);c.scale(scale,scale);
        var g=c.createLinearGradient(0,.52,0,-.52);
        g.addColorStop(0,base);g.addColorStop(.38,mid);g.addColorStop(.72,soft);g.addColorStop(1,tip);
        petalPath(c);c.fillStyle=g;c.fill();
        c.strokeStyle=dark?'rgba('+pal.edge+',.65)':'rgba('+pal.edge+',.42)';
        c.lineWidth=.022;c.lineJoin='round';c.stroke();
        c.beginPath();c.moveTo(0,.44);c.bezierCurveTo(-.015,.16,-.015,-.08,0,-.26);
        c.strokeStyle=dark?'rgba('+pal.vein+',.6)':'rgba('+pal.vein+',.38)';
        c.lineWidth=.018;c.lineCap='round';c.stroke();
        /* soft side shading for volume */
        c.beginPath();c.moveTo(0,.48);c.bezierCurveTo(.20,.28,.30,.02,.27,-.30);
        c.bezierCurveTo(.18,-.05,.10,.24,0,.48);c.closePath();
        c.fillStyle='rgba('+pal.shade+',.10)';c.fill();
        c.restore();
      }
      if(!blossom){onePetal(S*.92,0,S/2,S/2);}
      else{
        for(var k=0;k<5;k++){
          var a=k*Math.PI*2/5-Math.PI/2;
          onePetal(S*.46,a+Math.PI/2,S/2+Math.cos(a)*S*.20,S/2+Math.sin(a)*S*.20);
        }
        c.beginPath();c.arc(S/2,S/2,S*.075,0,7);
        c.fillStyle=soft;c.fill();
        c.strokeStyle='rgba('+pal.edge+',.55)';c.lineWidth=2;c.stroke();
        for(var m=0;m<10;m++){
          var t=m*Math.PI/5+.3,x=S/2+Math.cos(t)*S*.13,y=S/2+Math.sin(t)*S*.13;
          c.beginPath();c.moveTo(S/2,S/2);c.lineTo(x,y);
          c.strokeStyle='rgba(217,138,31,.9)';c.lineWidth=2;c.stroke();
          c.beginPath();c.arc(x,y,S*.021,0,7);c.fillStyle='#f5b921';c.fill();
          c.strokeStyle='#c47f10';c.lineWidth=1;c.stroke();
        }
        c.beginPath();c.arc(S/2,S/2,S*.038,0,7);c.fillStyle='#ffcf4d';c.fill();
      }
      return cv;
    }
    function buildSprites(){
      var dark=isDark();sprites={petal:[],blossom:[]};
      for(var v=0;v<3;v++){sprites.petal.push(makeSprite(false,dark,v));sprites.blossom.push(makeSprite(true,dark,v));}
    }
    function targetCount(){return W<640?24:40;}
    function spawn(p,anywhere){
      var depth=Math.pow(Math.random(),.8); /* 0 far .. 1 near */
      p.blossom=Math.random()<.18;
      p.depth=depth;
      p.size=p.blossom?24+depth*16:11+depth*15; /* blossom 24-40, petal 11-26 */
      p.x=Math.random()*(W+80)-40;
      p.y=anywhere?Math.random()*H:-50-Math.random()*80;
      p.vy=(20+depth*34)*(0.85+Math.random()*.4); /* px/s, near falls faster */
      p.swayAmp=18+Math.random()*38;
      p.swayFreq=.35+Math.random()*.55; /* rad/s */
      p.phase=Math.random()*Math.PI*2;
      p.rot=Math.random()*Math.PI*2;
      p.rotVel=(Math.random()-.5)*(p.blossom?.35:.9);
      p.flipPhase=Math.random()*Math.PI*2;
      p.flipFreq=(p.blossom?.55:.9)+Math.random()*.9; /* rad/s tumble */
      p.pitchPhase=Math.random()*Math.PI*2;
      p.alpha=(p.blossom?.55:.42)+depth*.45;
      p.variant=(Math.random()*3)|0;
      p.windK=.5+depth*.9;
      return p;
    }
    function resize(){
      dpr=Math.min(window.devicePixelRatio||1,2);
      W=window.innerWidth;H=window.innerHeight;
      canvas.width=Math.round(W*dpr);canvas.height=Math.round(H*dpr);
      var n=targetCount();
      while(petals.length<n)petals.push(spawn({},true));
      if(petals.length>n)petals.length=n;
    }
    function frame(now){
      if(!running)return;
      raf=requestAnimationFrame(frame);
      var dt=Math.min((now-last)/1000,.05);last=now;
      if(dt<=0)return;
      windPhase+=dt;
      /* ambient wind: slow base drift + periodic gusts (sakura.js-style) */
      var wind=Math.sin(windPhase*.22)*14+Math.sin(windPhase*.071+1.7)*22;
      ctx.setTransform(dpr,0,0,dpr,0,0);
      ctx.clearRect(0,0,W,H);
      for(var i=0;i<petals.length;i++){
        var p=petals[i];
        p.phase+=p.swayFreq*dt;
        p.flipPhase+=p.flipFreq*dt;
        p.pitchPhase+=p.flipFreq*.73*dt;
        p.rot+=p.rotVel*dt;
        p.y+=p.vy*dt*(1+.18*Math.sin(p.flipPhase)); /* air resistance: slows edge-on */
        p.x+=(Math.cos(p.phase)*p.swayAmp*p.swayFreq*.55+wind*p.windK)*dt;
        if(p.y>H+60||p.x<-90||p.x>W+90){spawn(p,false);if(p.x<-80)p.x=W+40;if(p.x>W+80)p.x=-40;}
        var flip=Math.cos(p.flipPhase); /* yaw: scaleX simulates turning edge-on */
        var pitch=.82+.18*Math.cos(p.pitchPhase);
        var img=p.blossom?sprites.blossom[p.variant]:sprites.petal[p.variant];
        var w=p.size,h=p.size;
        ctx.save();
        ctx.translate(p.x+Math.sin(p.phase)*6,p.y);
        ctx.rotate(p.rot);
        ctx.scale(Math.max(Math.abs(flip),.14)*(flip<0?-1:1),pitch);
        ctx.globalAlpha=p.alpha*(0.72+0.28*Math.abs(flip));
        ctx.shadowColor='rgba(190,80,125,.28)';
        ctx.shadowBlur=p.depth*5;
        ctx.shadowOffsetY=2;
        ctx.drawImage(img,-w/2,-h/2,w,h);
        ctx.restore();
      }
    }
    function start(){
      if(running||document.hidden)return;
      running=true;last=performance.now();raf=requestAnimationFrame(frame);
    }
    function stop(){running=false;cancelAnimationFrame(raf);}
    buildSprites();resize();start();
    var resizeTimer=0;
    window.addEventListener('resize',function(){clearTimeout(resizeTimer);resizeTimer=setTimeout(resize,150);});
    document.addEventListener('visibilitychange',function(){if(document.hidden)stop();else start();});
    if(window.MutationObserver){
      new MutationObserver(function(){buildSprites();})
        .observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
    }
  })();
  var toggle=document.getElementById('theme-toggle');
  if(toggle)toggle.addEventListener('click',function(){var next=document.documentElement.dataset.theme==='dark'?'light':'dark';document.documentElement.dataset.theme=next;localStorage.setItem('sakura-theme',next);});
  function toast(message){var el=document.getElementById('toast');if(!el)return;el.textContent=message;el.classList.add('show');setTimeout(function(){el.classList.remove('show');},2600);}
  window.sakuraToast=toast;
  document.querySelectorAll('[data-like-post]').forEach(function(button){
    button.addEventListener('click',function(){
      button.disabled=true;
      fetch('/api/posts/'+button.dataset.likePost+'/like',{method:'POST',headers:{'x-requested-with':'sakura-blog'}})
      .then(function(r){return r.json();}).then(function(data){
        if(data.error)throw new Error(data.error);
        button.textContent=(data.liked?'已喜欢 ':'喜欢 ')+data.likes;
        toast(data.liked?'谢谢你的喜欢':'已取消喜欢');
      }).catch(function(e){toast(e.message||'操作失败');}).finally(function(){button.disabled=false;});
    });
  });
  var form=document.getElementById('comment-form');
  if(form)form.addEventListener('submit',function(event){
    event.preventDefault();
    var data={author_name:form.author_name.value,content:form.content.value,website:form.website.value};
    var button=form.querySelector('button');button.disabled=true;
    fetch('/api/posts/'+form.dataset.postId+'/comments',{method:'POST',headers:{'content-type':'application/json','x-requested-with':'sakura-blog'},body:JSON.stringify(data)})
    .then(function(r){return r.json();}).then(function(result){
      if(result.error)throw new Error(result.error);
      toast('评论发表成功');setTimeout(function(){location.reload();},700);
    }).catch(function(e){toast(e.message||'评论失败');button.disabled=false;});
  });
  // Typewriter subtitle (skipped for reduced motion).
  var tw=document.querySelector('[data-typewriter]');
  if(tw&&!(window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches)){
    var full=tw.dataset.typewriter||tw.textContent;var pos=0;tw.textContent='';tw.classList.add('typewriter');
    var timer=setInterval(function(){pos++;tw.textContent=full.slice(0,pos);if(pos>=full.length)clearInterval(timer);},65);
  }
  // Reading progress bar.
  var progress=document.getElementById('read-progress');
  if(progress){
    var onScroll=function(){
      var doc=document.documentElement;
      var max=doc.scrollHeight-window.innerHeight;
      progress.style.width=(max>0?Math.min(100,(window.scrollY/max)*100):0)+'%';
    };
    window.addEventListener('scroll',onScroll,{passive:true});onScroll();
  }
  // Code copy buttons.
  document.querySelectorAll('.code-copy').forEach(function(button){
    button.addEventListener('click',function(){
      var code=button.parentElement.querySelector('code');
      var text=code?code.textContent:'';
      function done(){button.textContent='已复制';setTimeout(function(){button.textContent='复制';},1600);}
      if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(text).then(done).catch(function(){toast('复制失败');});
      else toast('当前浏览器不支持自动复制');
    });
  });
  // Share / copy link.
  document.querySelectorAll('[data-share]').forEach(function(button){
    button.addEventListener('click',function(){
      var url=location.href;
      if(navigator.share){navigator.share({title:document.title,url:url}).catch(function(){});return;}
      if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(url).then(function(){toast('链接已复制');}).catch(function(){toast(url);});
      else toast(url);
    });
  });
  // TOC active highlight.
  var tocLinks=document.querySelectorAll('.toc a[href^="#"]');
  if(tocLinks.length&&'IntersectionObserver' in window){
    var byId={};
    tocLinks.forEach(function(link){byId[decodeURIComponent(link.hash.slice(1))]=link;});
    var observer=new IntersectionObserver(function(entries){
      entries.forEach(function(entry){
        if(entry.isIntersecting){
          tocLinks.forEach(function(link){link.classList.remove('active');});
          var link=byId[entry.target.id];if(link)link.classList.add('active');
        }
      });
    },{rootMargin:'-80px 0px -70% 0px'});
    Object.keys(byId).forEach(function(id){var el=document.getElementById(id);if(el)observer.observe(el);});
  }
  // Lightbox for article + gallery images.
  var lb=document.getElementById('lightbox');
  if(lb){
    var lbImg=lb.querySelector('img'),lbCap=lb.querySelector('.lb-caption');
    var images=Array.prototype.slice.call(document.querySelectorAll('.prose img,.gallery img'));
    var current=0;
    function show(index){
      if(!images.length)return;
      current=(index+images.length)%images.length;
      lbImg.src=images[current].src;
      lbImg.alt=images[current].alt||'';
      lbCap.textContent=images[current].alt||'';
      lb.classList.add('open');lb.setAttribute('aria-hidden','false');
    }
    function hide(){lb.classList.remove('open');lb.setAttribute('aria-hidden','true');lbImg.removeAttribute('src');}
    images.forEach(function(img,index){img.addEventListener('click',function(){show(index);});});
    lb.querySelector('.lb-close').addEventListener('click',hide);
    lb.querySelector('.lb-prev').addEventListener('click',function(){show(current-1);});
    lb.querySelector('.lb-next').addEventListener('click',function(){show(current+1);});
    lb.addEventListener('click',function(event){if(event.target===lb)hide();});
    document.addEventListener('keydown',function(event){
      if(!lb.classList.contains('open'))return;
      if(event.key==='Escape')hide();
      if(event.key==='ArrowLeft')show(current-1);
      if(event.key==='ArrowRight')show(current+1);
    });
  }
  // Floating music player (autoplays on load; first interaction if blocked).
  var mp=document.getElementById('music-player');
  var playlist=window.__PLAYLIST__||[];
  if(mp&&playlist.length){
    var audio=document.getElementById('music-audio');
    var disc=document.getElementById('music-disc');
    var playBtn=document.getElementById('music-play');
    var titleEl=document.getElementById('music-title');
    var subEl=document.getElementById('music-sub');
    var prog=document.getElementById('music-progress');
    var curEl=document.getElementById('music-cur');
    var durEl=document.getElementById('music-dur');
    var vol=document.getElementById('music-volume');
    var modeBtn=document.getElementById('music-mode');
    var listEl=document.getElementById('music-list');
    var countEl=document.getElementById('music-count');
    var modes=[['list','顺序播放'],['one','单曲循环'],['shuffle','随机播放']];
    var mode=localStorage.getItem('sakura-music-mode')||'list';
    if(!modes.some(function(m){return m[0]===mode;}))mode='list';
    var index=0; /* always start from the first visible track */
    var coverImg=document.getElementById('music-cover-img');
    var discImg=document.getElementById('music-disc-img');
    var defaultCover=coverImg?coverImg.getAttribute('src'):'';
    var savedVol=parseFloat(localStorage.getItem('sakura-music-volume'));
    audio.volume=(savedVol>=0&&savedVol<=1)?savedVol:0.8;
    vol.value=Math.round(audio.volume*100);
    var seeking=false;
    function fmt(sec){if(!isFinite(sec)||sec<0)return '0:00';sec=Math.floor(sec);return Math.floor(sec/60)+':'+('0'+(sec%60)).slice(-2);}
    function trackTitle(track){return track.title||track.name||'未命名歌曲';}
    function trackArtist(track){return track.artist||'';}
    function trackCover(track){return track.cover||defaultCover;}
    function setFill(el){
      var max=parseFloat(el.max)||100;
      var pct=max>0?(parseFloat(el.value)||0)/max*100:0;
      el.style.setProperty('--fill',pct+'%');
    }
    function renderList(){
      listEl.innerHTML='';
      playlist.forEach(function(track,i){
        var li=document.createElement('li');
        if(i===index)li.className='active';
        var no=document.createElement('span');no.className='track-no';no.textContent=String(i+1);
        var thumb=document.createElement('img');thumb.className='track-cover';thumb.src=trackCover(track);thumb.alt='';thumb.loading='lazy';thumb.width=30;thumb.height=30;
        thumb.onerror=function(){if(defaultCover&&thumb.src.indexOf(defaultCover)===-1)thumb.src=defaultCover;};
        var main=document.createElement('span');main.className='track-main';
        var nm=document.createElement('span');nm.className='track-name';nm.textContent=trackTitle(track);
        main.appendChild(nm);
        if(trackArtist(track)){var ar=document.createElement('span');ar.className='track-artist';ar.textContent=trackArtist(track);main.appendChild(ar);}
        var eq=document.createElement('span');eq.className='music-eq';eq.setAttribute('aria-hidden','true');
        eq.innerHTML='<i></i><i></i><i></i>';
        li.appendChild(no);li.appendChild(thumb);li.appendChild(main);li.appendChild(eq);
        li.title=trackTitle(track)+(trackArtist(track)?' · '+trackArtist(track):'');
        li.addEventListener('click',function(){localStorage.removeItem('sakura-music-paused');load(i,true);});
        listEl.appendChild(li);
      });
      var active=listEl.querySelector('li.active');
      if(active&&active.scrollIntoView)active.scrollIntoView({block:'nearest'});
    }
    function syncTitle(hint){
      var track=playlist[index];
      titleEl.textContent=trackTitle(track);
      titleEl.title=trackTitle(track)+(trackArtist(track)?' · '+trackArtist(track):'');
      subEl.textContent=(trackArtist(track)?trackArtist(track)+' · ':'')+(hint||'');
      countEl.textContent=(index+1)+' / '+playlist.length;
      var cover=trackCover(track);
      if(coverImg&&cover)coverImg.src=cover;
      if(discImg&&cover)discImg.src=cover;
    }
    if(coverImg)coverImg.onerror=function(){if(defaultCover&&coverImg.src.indexOf(defaultCover)===-1)coverImg.src=defaultCover;};
    if(discImg)discImg.onerror=function(){if(defaultCover&&discImg.src.indexOf(defaultCover)===-1)discImg.src=defaultCover;};
    function load(i,autoplay){
      index=(i+playlist.length)%playlist.length;
      localStorage.setItem('sakura-music-index',String(index));
      syncTitle('');
      prog.value=0;setFill(prog);curEl.textContent='0:00';durEl.textContent='0:00';
      audio.src=playlist[index].url;
      renderList();
      if(autoplay)audio.play().catch(function(){toast('播放失败，换一首试试');});
    }
    function syncMode(){var label=modes.filter(function(m){return m[0]===mode;})[0][1];modeBtn.dataset.mode=mode;modeBtn.title=label;modeBtn.setAttribute('aria-label','播放模式：'+label);}
    disc.addEventListener('click',function(){mp.classList.toggle('open');});
    // Clicking anywhere outside the player (panel + disc) or pressing Esc
    // closes the panel; playback keeps going.
    document.addEventListener('click',function(event){
      if(!mp.classList.contains('open'))return;
      /* Playlist clicks re-render the list before this bubbles up, so
         event.target may already be detached; composedPath() still
         reports the original path through #music-player. */
      var path=typeof event.composedPath==='function'?event.composedPath():null;
      var inside=path?path.indexOf(mp)!==-1:(!event.target||event.target.isConnected===false||mp.contains(event.target));
      if(!inside)mp.classList.remove('open');
    });
    document.addEventListener('keydown',function(event){
      if(event.key==='Escape')mp.classList.remove('open');
    });
    playBtn.addEventListener('click',function(){
      if(audio.paused){localStorage.removeItem('sakura-music-paused');if(!audio.src)load(index,false);audio.play().catch(function(){toast('播放失败，换一首试试');});}
      else{localStorage.setItem('sakura-music-paused','1');audio.pause();}
    });
    document.getElementById('music-prev').addEventListener('click',function(){load(index-1,!audio.paused);});
    document.getElementById('music-next').addEventListener('click',function(){load(index+1,!audio.paused);});
    modeBtn.addEventListener('click',function(){
      var at=modes.findIndex(function(m){return m[0]===mode;});
      mode=modes[(at+1)%modes.length][0];
      localStorage.setItem('sakura-music-mode',mode);syncMode();
    });
    vol.addEventListener('input',function(){audio.volume=vol.value/100;setFill(vol);localStorage.setItem('sakura-music-volume',String(audio.volume));});
    prog.addEventListener('input',function(){seeking=true;setFill(prog);if(audio.duration)curEl.textContent=fmt(prog.value/1000*audio.duration);});
    prog.addEventListener('change',function(){if(audio.duration)audio.currentTime=prog.value/1000*audio.duration;seeking=false;});
    audio.addEventListener('play',function(){mp.classList.add('playing');playBtn.setAttribute('aria-label','暂停');syncTitle('正在播放');disarmAutoplay();});
    audio.addEventListener('pause',function(){mp.classList.remove('playing');playBtn.setAttribute('aria-label','播放');syncTitle('已暂停');});
    audio.addEventListener('loadedmetadata',function(){durEl.textContent=fmt(audio.duration);});
    audio.addEventListener('timeupdate',function(){
      if(seeking||!audio.duration)return;
      prog.value=Math.round(audio.currentTime/audio.duration*1000);
      setFill(prog);
      curEl.textContent=fmt(audio.currentTime);
    });
    audio.addEventListener('ended',function(){
      if(mode==='one'){audio.currentTime=0;audio.play().catch(function(){});}
      else if(mode==='shuffle'&&playlist.length>1){var n=index;while(n===index)n=Math.floor(Math.random()*playlist.length);load(n,true);}
      else load(index+1,true);
    });
    audio.addEventListener('error',function(){
      if(!audio.src)return;
      mp.classList.remove('playing');playBtn.setAttribute('aria-label','播放');
      toast('这首加载失败，换一首试试');
    });
    setFill(prog);setFill(vol);
    syncMode();renderList();
    /* Autoplay on page load. Browsers block audible autoplay without a
       prior interaction, so if play() is rejected we arm one-shot
       listeners and start on the visitor's first click/touch/keypress
       anywhere outside the player controls. If the visitor previously
       paused manually (localStorage flag), respect that and stay quiet. */
    var autoplayArmed=false;
    function disarmAutoplay(){
      mp.classList.remove('hint');
      if(!autoplayArmed)return;autoplayArmed=false;
      document.removeEventListener('click',autoplayOnInteract,true);
      document.removeEventListener('touchstart',autoplayOnInteract,true);
      document.removeEventListener('keydown',autoplayOnInteract,true);
    }
    function autoplayOnInteract(event){
      var path=typeof event.composedPath==='function'?event.composedPath():null;
      var inPlayer=path?path.indexOf(mp)!==-1:(event.target&&mp.contains(event.target));
      if(inPlayer)return; /* let the player's own controls handle it */
      disarmAutoplay();
      if(localStorage.getItem('sakura-music-paused')==='1'||!audio.paused)return;
      if(!audio.src)load(index,false);
      audio.play().catch(function(){});
    }
    function armAutoplay(){
      if(autoplayArmed)return;autoplayArmed=true;
      /* Hint bubble next to the disc while waiting for first interaction;
         hidden on play (disarmAutoplay) and never shown when the visitor
         previously paused manually (armAutoplay is not called then). */
      mp.classList.add('hint');
      document.addEventListener('click',autoplayOnInteract,true);
      document.addEventListener('touchstart',autoplayOnInteract,{capture:true,passive:true});
      document.addEventListener('keydown',autoplayOnInteract,true);
    }
    if(localStorage.getItem('sakura-music-paused')==='1'){
      syncTitle('已暂停，点播放继续听');
    }else{
      syncTitle('正在播放');
      load(index,false);
      var attempt=audio.play();
      if(attempt&&attempt.catch)attempt.catch(function(){syncTitle('点任意处开始播放');armAutoplay();});
    }
  }
})();
`;

function layout({ title, settings, body, description = '', path = '' }) {
  const siteTitle = settings.site_title || DEFAULT_SETTINGS.site_title;
  const logo = logoUrl(settings);
  const playlist = parsePlaylist(settings.music_playlist);
  const firstCover = (playlist[0] && playlist[0].cover) || logo;
  return `<!doctype html>
<html lang="zh-CN" data-skin="${normalizeTheme(settings.theme)}" data-template="${normalizeTemplate(settings.template)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · ${escapeHtml(siteTitle)}</title>
<meta name="description" content="${escapeAttr(description || settings.site_subtitle || '')}">
<link rel="icon" href="${escapeAttr(logo)}">
<link rel="apple-touch-icon" href="${escapeAttr(logo)}">
<link rel="alternate" type="application/rss+xml" title="${escapeAttr(siteTitle)}" href="/feed.xml">
<style>${CSS}</style>
</head>
<body${path === '/admin' ? ' class="admin-page"' : ''}>
<div id="read-progress" aria-hidden="true"></div>
<canvas class="petals-canvas" aria-hidden="true"></canvas>
<header class="site"><div class="wrap nav">
  <a class="brand" href="/" aria-label="${escapeAttr(siteTitle)} 首页"><span class="logo"><img class="logo-img" src="${escapeAttr(logo)}" alt="${escapeAttr(siteTitle)} LOGO" width="38" height="38"></span><span class="brand-name">${escapeHtml(siteTitle)}</span></a>
  <nav class="nav-links" aria-label="主导航">
    <a href="/"${path === '/' ? ' class="active"' : ''}>首页</a><a href="/archive"${path === '/archive' ? ' class="active"' : ''}>归档</a><a href="/gallery"${path === '/gallery' ? ' class="active"' : ''}>相册</a><a href="/friends"${path === '/friends' ? ' class="active"' : ''}>友链</a><a href="/about"${path === '/about' ? ' class="active"' : ''}>关于</a>
  </nav>
  <div class="nav-actions">
    <a class="icon-btn" href="/admin" aria-label="后台管理" title="后台"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="3.6"/><path d="M4.5 20c1.4-3.4 4.2-5 7.5-5s6.1 1.6 7.5 5"/></svg></a>
    <button class="icon-btn" id="theme-toggle" type="button" aria-label="切换夜晚模式" title="夜晚模式"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5Z"/></svg></button>
  </div>
</div></header>
<main><div class="wrap">${body}</div></main>
<footer><div class="wrap">© ${new Date().getFullYear()} ${escapeHtml(settings.author_name || '站长')} · ${escapeHtml(siteTitle)}</div></footer>
<nav class="tabbar" aria-label="底部导航"><a href="/" class="tab${path === '/' ? ' active' : ''}"><svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 11.5 12 4l8 7.5"/><path d="M6.5 10v9.5h11V10"/></svg><span>首页</span></a><a href="/archive" class="tab${path === '/archive' ? ' active' : ''}"><svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="5" width="16" height="4" rx="1.2"/><path d="M5.5 9v10h13V9"/><path d="M10 13h4"/></svg><span>归档</span></a><a href="/gallery" class="tab${path === '/gallery' ? ' active' : ''}"><svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="5" width="16" height="15" rx="2.5"/><circle cx="9" cy="10" r="1.7"/><path d="m5 18 5-5 3.5 3.5L17 13l2 2.5"/></svg><span>相册</span></a><a href="/friends" class="tab${path === '/friends' ? ' active' : ''}"><svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 1 0-6.4-6.4l-1.5 1.5"/><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 1 0 6.4 6.4l1.5-1.5"/></svg><span>友链</span></a><a href="/admin" class="tab${path === '/admin' ? ' active' : ''}"><svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="3.6"/><path d="M4.5 20c1.4-3.4 4.2-5 7.5-5s6.1 1.6 7.5 5"/></svg><span>后台</span></a></nav>
${playlist.length ? `<div class="music-player" id="music-player">
  <div class="music-panel" id="music-panel" aria-label="音乐播放器">
    <div class="music-head">
      <div class="music-cover"><img id="music-cover-img" src="${escapeAttr(firstCover)}" alt="" width="52" height="52"></div>
      <div class="music-meta">
        <div class="music-title" id="music-title">音乐</div>
        <div class="music-sub" id="music-sub">点播放开始听</div>
      </div>
      <span class="music-count" id="music-count"></span>
    </div>
    <div class="music-progress-row"><span id="music-cur">0:00</span><input class="music-range music-progress" id="music-progress" type="range" min="0" max="1000" value="0" aria-label="播放进度"><span id="music-dur">0:00</span></div>
    <div class="music-controls">
      <button class="music-btn mode" id="music-mode" type="button" data-mode="list" title="顺序播放" aria-label="播放模式：顺序播放"><svg class="icon-repeat" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/></svg><svg class="icon-repeat-one" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/><path d="M11 10h1v4"/></svg><svg class="icon-shuffle" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 18h4l10-12h4"/><path d="m18 4 2 2-2 2"/><path d="M2 6h4l2.5 3"/><path d="m13.5 15 2.5 3h4"/><path d="m18 16 2 2-2 2"/></svg></button>
      <button class="music-btn" id="music-prev" type="button" aria-label="上一首"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 5h2v14H6z"/><path d="M20 5.8v12.4c0 .8-.9 1.3-1.6.9L9.6 13a1.15 1.15 0 0 1 0-2L18.4 4.9c.7-.4 1.6.1 1.6.9Z"/></svg></button>
      <button class="music-btn main" id="music-play" type="button" aria-label="播放"><svg class="icon-play" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13c0 .8.9 1.3 1.6.9l10-6.5c.6-.4.6-1.4 0-1.8l-10-6.5c-.7-.4-1.6.1-1.6.9Z"/></svg><svg class="icon-pause" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4.2" height="14" rx="1.4"/><rect x="13.8" y="5" width="4.2" height="14" rx="1.4"/></svg></button>
      <button class="music-btn" id="music-next" type="button" aria-label="下一首"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16 5h2v14h-2z"/><path d="M4 5.8v12.4c0 .8.9 1.3 1.6.9l8.8-6.1a1.15 1.15 0 0 0 0-2L5.6 4.9C4.9 4.5 4 5 4 5.8Z"/></svg></button>
      <span style="width:34px" aria-hidden="true"></span>
    </div>
    <div class="music-volume-row"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4z" fill="currentColor" stroke="none"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.4 5.6a9 9 0 0 1 0 12.8"/></svg><input class="music-range music-volume" id="music-volume" type="range" min="0" max="100" value="80" aria-label="音量"></div>
    <ul class="music-list" id="music-list"></ul>
  </div>
  <div class="music-hint" id="music-hint" aria-hidden="true">点任意处播放音乐</div>
  <button class="music-disc" id="music-disc" type="button" aria-label="打开音乐播放器" title="音乐"><img id="music-disc-img" src="${escapeAttr(firstCover)}" alt="" width="54" height="54"><span class="disc-badge" aria-hidden="true"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M9 18.5A2.5 2.5 0 1 1 6.5 16c.54 0 1.04.17 1.5.47V5c0-.55.45-1 1-1h9c.55 0 1 .45 1 1v11.5a2.5 2.5 0 1 1-1-2.24V7H10v11.5Z"/></svg></span></button>
  <audio id="music-audio" preload="none"></audio>
</div>` : ''}
<div class="toast" id="toast" role="status"></div>
<div class="lightbox" id="lightbox" aria-hidden="true" role="dialog" aria-label="图片预览">
  <button class="lb-close" type="button" aria-label="关闭预览">×</button>
  <button class="lb-prev" type="button" aria-label="上一张">‹</button>
  <img alt="">
  <div class="lb-caption"></div>
  <button class="lb-next" type="button" aria-label="下一张">›</button>
</div>
<script>window.__PLAYLIST__=${JSON.stringify(playlist).replace(/</g, '\\u003c')};</script>
<script>${PUBLIC_SCRIPT}</script>
</body></html>`;
}

async function getSettings(db) {
  const { results } = await db.prepare('SELECT key, value FROM settings').all();
  const settings = { ...DEFAULT_SETTINGS };
  for (const row of results || []) if (row.key in settings) settings[row.key] = row.value;
  settings.theme = normalizeTheme(settings.theme);
  settings.template = normalizeTemplate(settings.template);
  return settings;
}

const MEDIA_TYPES = {
  jpg: { mime: 'image/jpeg', kind: 'image', limit: 10 * 1024 * 1024 },
  jpeg: { mime: 'image/jpeg', kind: 'image', limit: 10 * 1024 * 1024 },
  png: { mime: 'image/png', kind: 'image', limit: 10 * 1024 * 1024 },
  webp: { mime: 'image/webp', kind: 'image', limit: 10 * 1024 * 1024 },
  gif: { mime: 'image/gif', kind: 'image', limit: 10 * 1024 * 1024 },
  avif: { mime: 'image/avif', kind: 'image', limit: 10 * 1024 * 1024 },
  mp4: { mime: 'video/mp4', kind: 'video', limit: 24 * 1024 * 1024 },
  webm: { mime: 'video/webm', kind: 'video', limit: 24 * 1024 * 1024 },
  mp3: { mime: 'audio/mpeg', kind: 'audio', limit: 20 * 1024 * 1024 },
  ogg: { mime: 'audio/ogg', kind: 'audio', limit: 20 * 1024 * 1024 },
  wav: { mime: 'audio/wav', kind: 'audio', limit: 20 * 1024 * 1024 },
  html: { mime: 'text/html', kind: 'html', limit: 24 * 1024 * 1024 },
  htm: { mime: 'text/html', kind: 'html', limit: 24 * 1024 * 1024 },
  json: { mime: 'application/json', kind: 'json', limit: 10 * 1024 * 1024 },
};
const MEDIA_TABLE_SQL = `CREATE TABLE IF NOT EXISTS media (
  id TEXT PRIMARY KEY,
  filename TEXT NOT NULL,
  mime TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('image','video','audio','html','json')),
  size INTEGER NOT NULL,
  width INTEGER,
  height INTEGER,
  hidden INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
)`;
let mediaTableReady = null;
function ensureMediaTable(db) {
  if (!mediaTableReady) { mediaTableReady = ensureMediaTableOnce(db).catch(err => { mediaTableReady = null; throw err; }); }
  return mediaTableReady;
}
async function ensureMediaTableOnce(db) {
  await db.prepare(MEDIA_TABLE_SQL).run();
  const tableSql = await db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='media'").first();
  if (tableSql && tableSql.sql && !tableSql.sql.includes("'html'")) {
    await db.batch([
      db.prepare(`CREATE TABLE media_new (id TEXT PRIMARY KEY, filename TEXT NOT NULL, mime TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('image','video','audio','html','json')), size INTEGER NOT NULL, width INTEGER, height INTEGER, hidden INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL)`),
      db.prepare('INSERT INTO media_new(id,filename,mime,kind,size,width,height,hidden,created_at) SELECT id,filename,mime,kind,size,width,height,COALESCE(hidden,0),created_at FROM media'),
      db.prepare('DROP TABLE media'),
      db.prepare('ALTER TABLE media_new RENAME TO media'),
    ]);
  }
  const { results: mediaColumns } = await db.prepare('PRAGMA table_info(media)').all();
  if (!(mediaColumns || []).some(column => column.name === 'hidden')) {
    await db.prepare('ALTER TABLE media ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0').run();
  }
  await db.prepare('CREATE INDEX IF NOT EXISTS idx_media_created ON media(created_at DESC)').run();
  await db.prepare('CREATE INDEX IF NOT EXISTS idx_media_kind ON media(kind, created_at DESC)').run();
}
function mediaUrl(row) {
  const ext = mediaExt(row.filename) || Object.keys(MEDIA_TYPES).find(key => MEDIA_TYPES[key].mime === row.mime) || '';
  return `/media/${row.id}${ext ? `.${ext}` : ''}`;
}
function publicMedia(row) {
  return { ...row, hidden: row.hidden ? 1 : 0, url: mediaUrl(row) };
}
function parseLinkLines(value, max = 60) {
  const links = [];
  for (const line of String(value || '').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split('|').map(part => part.trim());
    let name = ''; let url = ''; let desc = '';
    if (parts.length >= 2) { [name, url, desc = ''] = parts; }
    else {
      const match = trimmed.match(/^(\S+)\s+(https?:\/\/\S+)$/);
      if (match) { name = match[1]; url = match[2]; }
      else if (/^https?:\/\//.test(trimmed)) { url = trimmed; name = trimmed.replace(/^https?:\/\//, '').split('/')[0]; }
    }
    const safe = sanitizeUrl(url);
    if (name && safe && /^https?:\/\//.test(safe)) links.push({ name: clampText(name, 60), url: safe, desc: clampText(desc, 160) });
    if (links.length >= max) break;
  }
  return links;
}
async function serveMedia(db, env, request, rawId) {
  await ensureMediaTable(db);
  const id = String(rawId || '').replace(/\.[a-z0-9]+$/i, '');
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new HttpError(404, '媒体不存在');
  let row = await db.prepare('SELECT * FROM media WHERE id = ?').bind(id).first();
  if (!row && id === 'hero-default') {
    // Built-in default hero illustration lives in KV without a media row.
    row = { id, filename: 'hero-default.jpg', mime: 'image/jpeg', kind: 'image' };
  }
  if (!row) throw new HttpError(404, '媒体不存在');
  if (!env.MEDIA) throw new HttpError(503, '媒体存储还没有绑定 KV');
  const buffer = await env.MEDIA.get(`media/${id}`, 'arrayBuffer');
  if (!buffer) throw new HttpError(404, '媒体文件不存在');
  const total = buffer.byteLength;
  const headers = {
    'Content-Type': row.kind === 'html' ? 'text/html; charset=utf-8' : row.kind === 'json' ? 'application/json; charset=utf-8' : row.mime,
    'Cache-Control': (row.kind === 'html' || row.kind === 'json') ? 'public, max-age=60' : 'public, max-age=31536000, immutable',
    'Accept-Ranges': 'bytes',
    'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(row.filename)}`,
    ...SECURITY_HEADERS,
    ...(row.kind === 'html' ? { 'Content-Security-Policy': "sandbox allow-scripts allow-same-origin allow-modals allow-popups allow-downloads; default-src 'self' https: data: blob:; img-src 'self' https: data: blob:; media-src 'self' https: data: blob:; style-src 'unsafe-inline' https:; script-src 'unsafe-inline' https:; connect-src https: data: blob:; font-src https: data:; frame-ancestors 'self'", 'X-Frame-Options': 'SAMEORIGIN' } : {}),
  };
  const range = request.headers.get('range');
  const match = range && range.match(/^bytes=(\d*)-(\d*)$/);
  if (match && (match[1] || match[2])) {
    let start; let end;
    if (!match[1]) {
      const suffix = Number(match[2]);
      start = Math.max(0, total - suffix);
      end = total - 1;
    } else {
      start = Number(match[1]);
      end = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
    }
    if (start > end || start >= total) {
      return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${total}` } });
    }
    const slice = buffer.slice(start, end + 1);
    return new Response(request.method === 'HEAD' ? null : slice, {
      status: 206,
      headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${total}`, 'Content-Length': String(end - start + 1) },
    });
  }
  return new Response(request.method === 'HEAD' ? null : buffer, {
    status: 200,
    headers: { ...headers, 'Content-Length': String(total) },
  });
}

async function adminCount(db) {
  const row = await db.prepare('SELECT COUNT(*) AS count FROM users').first();
  return Number(row?.count || 0);
}
async function createSession(db, env, request, userId) {
  const token = randomToken(32);
  const days = Math.min(30, Math.max(1, Number(env.SESSION_DAYS || 7)));
  const maxAge = days * 24 * 60 * 60;
  const expires = new Date(Date.now() + maxAge * 1000).toISOString();
  await db.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(nowIso()).run();
  await db.prepare(`INSERT INTO sessions(token_hash, user_id, expires_at, created_at, last_seen_at)
    VALUES(?, ?, ?, ?, ?)`).bind(await sha256Base64(token), userId, expires, nowIso(), nowIso()).run();
  return sessionCookie(request, token, maxAge);
}
async function currentUser(db, request) {
  const token = parseCookies(request).sakura_session;
  if (!token) return null;
  const row = await db.prepare(`SELECT u.id, u.username, s.id AS session_id, s.expires_at
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ?`).bind(await sha256Base64(token), nowIso()).first();
  return row || null;
}
async function requireUser(db, request) {
  const user = await currentUser(db, request);
  if (!user) throw new HttpError(401, '请先登录后台');
  return user;
}
async function uniqueSlug(db, table, desired, excludeId = null) {
  const base = slugify(desired, table === 'posts' ? 'post' : 'category');
  let slug = base;
  let suffix = 2;
  while (true) {
    const row = excludeId
      ? await db.prepare(`SELECT id FROM ${table} WHERE slug = ? AND id != ?`).bind(slug, excludeId).first()
      : await db.prepare(`SELECT id FROM ${table} WHERE slug = ?`).bind(slug).first();
    if (!row) return slug;
    slug = `${base}-${suffix++}`;
  }
}
function postSelect(where = '') {
  return `SELECT p.*, c.name AS category_name, c.slug AS category_slug,
    (SELECT COUNT(*) FROM comments cm WHERE cm.post_id = p.id AND cm.status = 'approved') AS comments_count
    FROM posts p LEFT JOIN categories c ON c.id = p.category_id ${where}`;
}
async function sidebarData(db) {
  const [categories, hot, recentComments, tagRows, totals] = await Promise.all([
    db.prepare(`SELECT c.*, COUNT(p.id) AS posts_count FROM categories c
      LEFT JOIN posts p ON p.category_id = c.id AND p.status = 'published'
      GROUP BY c.id ORDER BY c.name`).all(),
    db.prepare(`${postSelect("WHERE p.status = 'published'")} ORDER BY p.views DESC, p.likes_count DESC LIMIT 5`).all(),
    db.prepare(`SELECT cm.author_name, cm.content, cm.created_at, p.title, p.slug
      FROM comments cm JOIN posts p ON p.id = cm.post_id
      WHERE cm.status = 'approved' AND p.status = 'published'
      ORDER BY cm.created_at DESC LIMIT 5`).all(),
    db.prepare("SELECT tags FROM posts WHERE status = 'published'").all(),
    db.prepare(`SELECT (SELECT COUNT(*) FROM posts WHERE status='published') AS posts,
      (SELECT COUNT(*) FROM comments WHERE status='approved') AS comments,
      (SELECT COALESCE(SUM(views),0) FROM posts WHERE status='published') AS views`).first(),
  ]);
  const tagCounts = new Map();
  for (const row of tagRows.results || []) for (const tag of parseTags(row.tags)) tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
  return {
    categories: categories.results || [],
    hot: hot.results || [],
    recentComments: recentComments.results || [],
    tags: [...tagCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30),
    totals: {
      posts: Number(totals?.posts || 0),
      comments: Number(totals?.comments || 0),
      views: Number(totals?.views || 0),
    },
  };
}
function avatarHtml(settings, style = '') {
  const avatar = logoUrl(settings);
  const isDefault = avatar === DEFAULT_LOGO_IMAGE;
  return `<div class="avatar${isDefault ? ' avatar-default' : ''}" ${style ? `style="${style}"` : ''}><img src="${escapeAttr(avatar)}" alt="${escapeAttr(settings.author_name || '作者')}的头像" loading="lazy" referrerpolicy="no-referrer"></div>`;
}
function wechatCardHtml(settings) {
  const qr = sanitizeUrl(settings.wechat_qr) || DEFAULT_SETTINGS.wechat_qr;
  if (qr.startsWith('preset:')) return '';
  const name = clampText(settings.wechat_name, 60) || DEFAULT_SETTINGS.wechat_name;
  return `<section class="wechat-card" aria-label="关注微信公众号">
    <span class="wechat-deco d1" aria-hidden="true">✦</span><span class="wechat-deco d2" aria-hidden="true">✦</span>
    <div class="wechat-avatar"><img src="${escapeAttr(logoUrl(settings))}" alt="${escapeAttr(name)}头像" loading="lazy" referrerpolicy="no-referrer"></div>
    <div class="wechat-name">${escapeHtml(name)}</div>
    <div class="wechat-sub">微信公众号 · 扫码关注</div>
    <div class="wechat-qr-frame"><img class="wechat-qr" src="${escapeAttr(qr)}" alt="${escapeAttr(name)}微信公众号二维码" loading="lazy" referrerpolicy="no-referrer"></div>
    <p class="wechat-guide">扫码关注微信公众号，<strong>第一时间看更新</strong><br>长按二维码也可以识别关注哦</p>
  </section>`;
}
function sidebarHtml(settings, data) {
  const socials = parseLinkLines(settings.social_links, 12);
  const totals = data.totals || { posts: 0, comments: 0, views: 0 };
  return `<aside class="sidebar">
    <section class="card side-card">${avatarHtml(settings)}
      <h3>${escapeHtml(settings.author_name)}</h3><div class="rich-text" style="color:var(--muted);line-height:1.75">${renderMarkdown(settings.author_bio)}</div>
      <div class="author-stats"><div><strong>${totals.posts}</strong><span>文章</span></div><div><strong>${totals.comments}</strong><span>评论</span></div><div><strong>${totals.views}</strong><span>阅读</span></div></div>
      ${socials.length ? `<div class="social-row">${socials.map(link => `<a href="${escapeAttr(link.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(link.name)}</a>`).join('')}</div>` : ''}
      <p style="margin:16px 0 0"><a class="btn small secondary" href="/about">认识一下</a></p></section>
    <section class="card side-card"><h3>分类</h3><div class="side-list">
      ${data.categories.length ? data.categories.map(c => `<a href="/?category=${encodeURIComponent(c.slug)}">${escapeHtml(c.name)} <span>(${c.posts_count})</span></a>`).join('') : '<span style="color:var(--muted)">还没有分类</span>'}
    </div></section>
    <section class="card side-card"><h3>热门文章</h3><div class="side-list">
      ${data.hot.length ? data.hot.map(p => `<a href="/post/${encodeURIComponent(p.slug)}">${escapeHtml(p.title)}</a>`).join('') : '<span style="color:var(--muted)">暂无文章</span>'}
    </div></section>
    <section class="card side-card"><h3>标签云</h3><div class="chips" style="margin:0">
      ${data.tags.length ? data.tags.map(([tag, count]) => `<a class="chip" href="/?tag=${encodeURIComponent(tag)}">#${escapeHtml(tag)} ${count}</a>`).join('') : '<span style="color:var(--muted)">暂无标签</span>'}
    </div></section>
    <section class="card side-card"><h3>最新评论</h3><div class="side-list">
      ${data.recentComments.length ? data.recentComments.map(c => `<a href="/post/${encodeURIComponent(c.slug)}#comments"><strong>${escapeHtml(c.author_name)}</strong>：${escapeHtml(c.content.slice(0, 42))}</a>`).join('') : '<span style="color:var(--muted)">还没有评论</span>'}
    </div></section>
  </aside>`;
}
function postCard(post) {
  const tags = parseTags(post.tags);
  return `<article class="card post-card">
    <a href="/post/${encodeURIComponent(post.slug)}">${coverHtml(post)}</a>
    <div class="post-body">
      <div class="meta"><span>${escapeHtml(formatDate(post.published_at || post.created_at))}</span>
      ${post.category_name ? `<a href="/?category=${encodeURIComponent(post.category_slug)}">${escapeHtml(post.category_name)}</a>` : ''}
      <span>阅读 ${post.views || 0}</span><span>评论 ${post.comments_count || 0}</span>${post.pinned ? '<span>置顶</span>' : ''}</div>
      <h2><a href="/post/${encodeURIComponent(post.slug)}">${escapeHtml(post.title)}</a></h2>
      <p>${escapeHtml(plainSummary(post))}</p>
      ${tags.length ? `<div class="chips">${tags.map(tag => `<a class="chip" href="/?tag=${encodeURIComponent(tag)}">#${escapeHtml(tag)}</a>`).join('')}</div>` : ''}
    </div></article>`;
}
function postRowMinimal(post) {
  const tags = parseTags(post.tags);
  return `<article class="post-row">
    <div class="post-row-main">
      <div class="meta"><time>${escapeHtml(formatDate(post.published_at || post.created_at))}</time>
      ${post.category_name ? `<a href="/?category=${encodeURIComponent(post.category_slug)}">${escapeHtml(post.category_name)}</a>` : ''}
      ${post.pinned ? '<span class="pin-badge">置顶</span>' : ''}</div>
      <h2><a href="/post/${encodeURIComponent(post.slug)}">${escapeHtml(post.title)}</a></h2>
      <p>${escapeHtml(plainSummary(post))}</p>
      ${tags.length ? `<div class="chips">${tags.map(tag => `<a class="chip" href="/?tag=${encodeURIComponent(tag)}">#${escapeHtml(tag)}</a>`).join('')}</div>` : ''}
    </div>
    <a class="post-row-thumb" href="/post/${encodeURIComponent(post.slug)}" aria-hidden="true" tabindex="-1">${coverHtml(post, 'cover cover-thumb')}</a>
  </article>`;
}
function authorStripHtml(settings, data) {
  const totals = data.totals || { posts: 0, comments: 0, views: 0 };
  const socials = parseLinkLines(settings.social_links, 12);
  return `<section class="card author-strip">${avatarHtml(settings)}
    <div class="author-strip-main"><h3>${escapeHtml(settings.author_name)}</h3>
    <div class="rich-text">${renderMarkdown(settings.author_bio)}</div>
    ${socials.length ? `<div class="social-row">${socials.map(link => `<a href="${escapeAttr(link.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(link.name)}</a>`).join('')}</div>` : ''}</div>
    <div class="author-stats"><div><strong>${totals.posts}</strong><span>文章</span></div><div><strong>${totals.comments}</strong><span>评论</span></div><div><strong>${totals.views}</strong><span>阅读</span></div></div>
  </section>`;
}
async function homePage(db, url) {
  const q = clampText(url.searchParams.get('q'), 80);
  const category = clampText(url.searchParams.get('category'), 80);
  const tag = clampText(url.searchParams.get('tag'), 30);
  const sort = ['newest', 'oldest', 'hot'].includes(url.searchParams.get('sort')) ? url.searchParams.get('sort') : 'newest';
  const page = Math.max(1, Number(url.searchParams.get('page') || 1) || 1);
  const pageSize = 8;
  const conditions = ["p.status = 'published'"];
  const binds = [];
  if (q) { conditions.push('(p.title LIKE ? OR p.summary LIKE ? OR p.content LIKE ? OR p.tags LIKE ?)'); const like = `%${q}%`; binds.push(like, like, like, like); }
  if (category) { conditions.push('c.slug = ?'); binds.push(category); }
  if (tag) { conditions.push('p.tags LIKE ?'); binds.push(`%"${tag.replaceAll('"', '')}"%`); }
  const where = `WHERE ${conditions.join(' AND ')}`;
  const order = sort === 'oldest' ? 'p.pinned DESC, p.published_at ASC'
    : sort === 'hot' ? 'p.pinned DESC, p.views DESC, p.likes_count DESC'
    : 'p.pinned DESC, p.published_at DESC';
  const [settings, countRow, postsResult, side] = await Promise.all([
    getSettings(db),
    db.prepare(`SELECT COUNT(*) AS count FROM posts p LEFT JOIN categories c ON c.id = p.category_id ${where}`).bind(...binds).first(),
    db.prepare(`${postSelect(where)} ORDER BY ${order} LIMIT ? OFFSET ?`).bind(...binds, pageSize, (page - 1) * pageSize).all(),
    sidebarData(db),
  ]);
  const total = Number(countRow?.count || 0);
  const { results: posts } = postsResult;
  const query = new URLSearchParams();
  if (q) query.set('q', q); if (category) query.set('category', category); if (tag) query.set('tag', tag); if (sort !== 'newest') query.set('sort', sort);
  const pageLink = p => { const copy = new URLSearchParams(query); copy.set('page', String(p)); return `/?${copy}`; };
  const filterTitle = q ? `搜索“${q}”` : category ? '分类文章' : tag ? `标签 #${tag}` : '最新文章';
  const heroSetting = sanitizeUrl(settings.hero_image);
  const heroImage = heroSetting && !heroSetting.startsWith('preset:') ? heroSetting : '/media/hero-default.jpg';
  const heroStyle = ` style="background-image:url('${escapeAttr(heroImage)}')"`;
  const template = normalizeTemplate(settings.template);
  const body = `
    <section class="hero hero-home has-image hero-tpl-${template}" data-home-template="${template}"${heroStyle}><div class="hero-inner"><div class="eyebrow">Sakura Blog</div>
      <h1>${escapeHtml(settings.site_title)}</h1><p data-typewriter="${escapeAttr(settings.site_subtitle)}">${escapeHtml(settings.site_subtitle)}</p>
      ${settings.announcement ? `<div class="notice rich-text">${renderMarkdown(settings.announcement)}</div>` : ''}
      <form class="searchbar" method="get" action="/"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.8-3.8"/></svg><input name="q" value="${escapeAttr(q)}" placeholder="搜索文章、标签或关键词" aria-label="搜索文章"><button class="btn" type="submit">搜索</button></form>
      <div class="hero-stats"><span>${side.totals.posts} 篇文章</span><span>${side.totals.comments} 条评论</span><span>${side.totals.views} 次阅读</span></div>
      </div><a class="scroll-hint" href="#posts" aria-label="下滑查看文章"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 9 7 7 7-7"/></svg></a><svg class="wave" viewBox="0 0 1440 90" preserveAspectRatio="none" aria-hidden="true"><path d="M0,55 C240,105 480,5 720,45 C960,85 1200,15 1440,55 L1440,90 L0,90 Z" style="fill:var(--bg)"></path></svg>
    </section>
    <div class="filters" id="posts"><a class="${!category && !tag && !q ? 'active' : ''}" href="/">全部</a>
      ${side.categories.map(c => `<a class="${category === c.slug ? 'active' : ''}" href="/?category=${encodeURIComponent(c.slug)}">${escapeHtml(c.name)}</a>`).join('')}
      <a class="${sort === 'hot' ? 'active' : ''}" href="/?sort=hot">热门</a><a class="${sort === 'oldest' ? 'active' : ''}" href="/?sort=oldest">最早</a>
    </div>
    ${template === 'magazine' ? authorStripHtml(settings, side) : ''}
    <div class="layout layout-tpl-${template}"><section>
      <h2>${escapeHtml(filterTitle)}</h2>
      ${posts.length
        ? (template === 'minimal'
          ? `<div class="post-list">${posts.map(postRowMinimal).join('')}</div>`
          : `<div class="grid grid-tpl-${template}">${posts.map(postCard).join('')}</div>`)
        : '<div class="card empty"><h2>这里还空空的</h2><p>没有找到文章，换个关键词试试，或者去后台写下第一篇。</p><a class="btn" href="/admin">去后台写文章</a></div>'}
      <div class="pagination">${page > 1 ? `<a class="btn secondary small" href="${pageLink(page - 1)}">上一页</a>` : ''}${page * pageSize < total ? `<a class="btn secondary small" href="${pageLink(page + 1)}">下一页</a>` : ''}</div>
    </section>${template === 'magazine' || template === 'minimal' ? '' : sidebarHtml(settings, side)}</div>`;
  return html(layout({ title: '首页', settings, body, path: '/' }));
}
async function postPage(db, slug, request) {
  const settings = await getSettings(db);
  const post = await db.prepare(postSelect("WHERE p.slug = ? AND p.status = 'published'")).bind(slug).first();
  if (!post) return notFoundPage(settings);
  await db.prepare('UPDATE posts SET views = views + 1 WHERE id = ?').bind(post.id).run();
  post.views = Number(post.views || 0) + 1;
  const [{ results: comments }, previous, next, related] = await Promise.all([
    db.prepare("SELECT * FROM comments WHERE post_id = ? AND status = 'approved' ORDER BY created_at ASC").bind(post.id).all(),
    db.prepare("SELECT title, slug FROM posts WHERE status = 'published' AND published_at < ? ORDER BY published_at DESC LIMIT 1").bind(post.published_at).first(),
    db.prepare("SELECT title, slug FROM posts WHERE status = 'published' AND published_at > ? ORDER BY published_at ASC LIMIT 1").bind(post.published_at).first(),
    db.prepare(`${postSelect("WHERE p.status = 'published' AND p.id != ? AND (p.category_id = ? OR p.tags LIKE ?)") } ORDER BY p.published_at DESC LIMIT 2`)
      .bind(post.id, post.category_id || -1, parseTags(post.tags)[0] ? `%"${parseTags(post.tags)[0]}"%` : '%__none__%').all(),
  ]);
  const unlockedIds = String(parseCookies(request || new Request('https://x/')).sakura_unlocked || '').split(',').map(Number);
  const adminUser = request ? await currentUser(db, request).catch(() => null) : null;
  const tags = parseTags(post.tags);
  const toc = extractToc(post.content);
  const wordCount = String(post.content || '').replace(/\s/g, '').length;
  const body = `<div class="article-layout"><article class="article" style="max-width:none;margin:0">
    <div class="article-head"><div class="eyebrow">${escapeHtml(post.category_name || '随笔')}</div><h1>${escapeHtml(post.title)}</h1>
      <div class="meta" style="justify-content:center"><span>${escapeHtml(formatDate(post.published_at))}</span><span>阅读 ${post.views}</span><span>喜欢 ${post.likes_count || 0}</span><span>评论 ${comments.length}</span><span>约 ${wordCount} 字</span></div>
      ${tags.length ? `<div class="chips" style="justify-content:center">${tags.map(tag => `<a class="chip" href="/?tag=${encodeURIComponent(tag)}">#${escapeHtml(tag)}</a>`).join('')}</div>` : ''}
    </div>
    <div class="prose">${renderMarkdown(post.content, { hideUnlocked: unlockedIds.includes(post.id), isAdmin: !!adminUser })}</div>
    ${wechatCardHtml(settings)}
    <div class="actions"><button class="btn" type="button" data-like-post="${post.id}">喜欢 ${post.likes_count || 0}</button><button class="btn secondary" type="button" data-share>分享 / 复制链接</button><a class="btn secondary" href="#comments">写评论</a></div>
    <div class="layout" style="grid-template-columns:1fr 1fr;margin:20px 0">
      <div class="card side-card">${previous ? `<span class="meta">上一篇</span><h3><a href="/post/${encodeURIComponent(previous.slug)}">${escapeHtml(previous.title)}</a></h3>` : '<span class="meta">已经是第一篇啦</span>'}</div>
      <div class="card side-card">${next ? `<span class="meta">下一篇</span><h3><a href="/post/${encodeURIComponent(next.slug)}">${escapeHtml(next.title)}</a></h3>` : '<span class="meta">已经是最新一篇啦</span>'}</div>
    </div>
    ${related.results.length ? `<h2>相关推荐</h2><div class="grid">${related.results.map(postCard).join('')}</div>` : ''}
    <section class="card comments" id="comments" style="margin-top:26px"><h2>评论 (${comments.length})</h2>
      ${comments.length ? comments.map(c => `<div class="comment"><strong>${escapeHtml(c.author_name)}</strong> <span class="meta">${escapeHtml(formatDateTime(c.created_at))}</span><p>${escapeHtml(c.content)}</p></div>`).join('') : '<p style="color:var(--muted)">还没有评论，来留下第一句话吧。</p>'}
      <form id="comment-form" data-post-id="${post.id}">
        <div class="field"><label for="comment-name">昵称</label><input id="comment-name" name="author_name" maxlength="30" required placeholder="怎么称呼你？"></div>
        <div class="field"><label for="comment-content">评论</label><textarea id="comment-content" name="content" rows="4" maxlength="1000" required placeholder="说点什么吧"></textarea></div>
        <input name="website" tabindex="-1" autocomplete="off" style="display:none" aria-hidden="true">
        <button class="btn" type="submit">发表评论</button>
      </form>
    </section></article>
    ${toc.length ? `<aside class="card toc" aria-label="文章目录"><h3>目录</h3>${toc.map(item => `<a class="lv${item.level - 1}" href="#${encodeURIComponent(item.id)}">${escapeHtml(item.text)}</a>`).join('')}</aside>` : '<aside></aside>'}
    </div>`;
  return html(layout({ title: post.title, settings, body, description: plainSummary(post), path: '/post' }));
}
async function archivePage(db) {
  const settings = await getSettings(db);
  const { results: posts } = await db.prepare(`${postSelect("WHERE p.status = 'published'")} ORDER BY p.published_at DESC`).all();
  const groups = new Map();
  for (const post of posts) {
    const year = String(post.published_at || post.created_at).slice(0, 4) || '未知';
    if (!groups.has(year)) groups.set(year, []);
    groups.get(year).push(post);
  }
  const body = `<section class="hero page-hero"><div class="eyebrow">Archive</div><h1>文章归档</h1><p>共 ${posts.length} 篇，像翻一本慢慢变厚的手账</p></section>
    ${posts.length ? [...groups.entries()].map(([year, items]) => `<h2 class="archive-year">${escapeHtml(year)}</h2>${items.map(p => `<div class="archive-item"><time>${escapeHtml(formatDate(p.published_at))}</time><a href="/post/${encodeURIComponent(p.slug)}"><strong>${escapeHtml(p.title)}</strong></a><span class="meta">${escapeHtml(p.category_name || '')}</span></div>`).join('')}`).join('') : '<div class="card empty" style="margin-top:24px"><h2>暂无文章</h2></div>'}`;
  return html(layout({ title: '归档', settings, body, path: '/archive' }));
}
async function aboutPage(db) {
  const settings = await getSettings(db);
  const body = `<article class="article"><div class="article-head">${avatarHtml(settings, 'margin:0 auto')}
    <h1>${escapeHtml(settings.author_name)}</h1><div class="rich-text" style="color:var(--muted)">${renderMarkdown(settings.author_bio)}</div></div>
    <section class="card" style="padding:10px 30px"><div class="prose">${renderMarkdown(settings.about_content)}</div></section></article>`;
  return html(layout({ title: '关于', settings, body, path: '/about' }));
}
async function galleryPage(db) {
  const settings = await getSettings(db);
  await ensureMediaTable(db);
  const { results } = await db.prepare("SELECT * FROM media WHERE kind = 'image' AND COALESCE(hidden, 0) = 0 AND id != 'hero-default' ORDER BY created_at DESC LIMIT 300").all();
  const images = (results || []).map(publicMedia);
  const body = `<section class="hero page-hero"><div class="eyebrow">Gallery</div><h1>相册</h1><p>把喜欢的画面，一张张收进蚂蚁小窝（共 ${images.length} 张）</p></section>
    ${images.length ? `<div class="gallery" style="margin-top:26px">${images.map(image => `<figure><img src="${escapeAttr(image.url)}" alt="${escapeAttr(image.filename)}" loading="lazy"><figcaption>${escapeHtml(image.filename)}</figcaption></figure>`).join('')}</div>`
      : '<div class="card empty" style="margin-top:24px"><h2>相册还空着</h2><p>去后台素材库上传图片，这里就会变成照片墙。</p><a class="btn" href="/admin">去后台上传</a></div>'}`;
  return html(layout({ title: '相册', settings, body, path: '/gallery' }));
}
async function friendsPage(db) {
  const settings = await getSettings(db);
  const friends = parseFriendLinks(settings.friend_links);
  const body = `<section class="hero page-hero"><div class="eyebrow">Friends</div><h1>友情链接</h1><p>在互联网的樱花树下，认识有趣的人</p></section>
    ${friends.length ? `<div class="friend-grid">${friends.map(friend => `<a class="card friend-card" href="${escapeAttr(friend.url)}" target="_blank" rel="noopener noreferrer">${friend.icon ? `<img class="friend-icon" src="${escapeAttr(friend.icon)}" alt="${escapeAttr(friend.name)}图标" loading="lazy" referrerpolicy="no-referrer">` : `<span class="avatar">${escapeHtml(friend.name.slice(0, 1))}</span>`}<span><h3>${escapeHtml(friend.name)}</h3><p>${friend.desc ? renderInline(escapeHtml(friend.desc)) : escapeHtml(friend.url.replace(/^https?:\/\//, ''))}</p></span></a>`).join('')}</div>`
      : '<div class="card empty" style="margin-top:24px"><h2>还没有友链</h2><p>站长可以在后台「站点设置」里添加友情链接。</p></div>'}`;
  return html(layout({ title: '友链', settings, body, path: '/friends' }));
}

function notFoundHtml(siteName) {
  const name = escapeHtml(siteName || '蚂蚁小窝');
  const petals = Array.from({ length: 18 }, (_, i) => {
    const left = (i * 53 + 7) % 100;
    const delay = (i % 9) * 1.7;
    const dur = 11 + (i % 5) * 2.4;
    const size = 7 + (i % 4) * 3;
    return `<i class="petal" style="left:${left}%;width:${size}px;height:${size}px;animation-delay:-${delay}s;animation-duration:${dur}s"></i>`;
  }).join('');
  const stars = Array.from({ length: 40 }, (_, i) => {
    const left = (i * 37 + 11) % 100;
    const top = (i * 29 + 5) % 100;
    const delay = (i % 7) * 0.6;
    return `<i class="star" style="left:${left}%;top:${top}%;animation-delay:-${delay}s"></i>`;
  }).join('');
  return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="robots" content="noindex,nofollow">
<title>404 · 页面未找到 - ${name}</title>
<style>
*{margin:0;padding:0;box-sizing:border-box;-webkit-tap-highlight-color:transparent}
body{background:radial-gradient(1000px 600px at 50% -10%,#2b2b52 0%,#1a1a2e 55%,#141424 100%);min-height:100dvh;font-family:"PingFang SC","Microsoft YaHei",sans-serif;-webkit-font-smoothing:antialiased;overflow:hidden}
.sky{position:fixed;inset:0;pointer-events:none}
.star{position:absolute;width:2px;height:2px;border-radius:50%;background:#fff;opacity:.25;animation:twinkle 3.2s ease-in-out infinite}
@keyframes twinkle{0%,100%{opacity:.12}50%{opacity:.75}}
.petal{position:absolute;top:-24px;border-radius:80% 0 80% 0;background:linear-gradient(135deg,#ffd3e4,#ff7eb3);opacity:.75;animation:fall linear infinite}
@keyframes fall{0%{transform:translate3d(0,-24px,0) rotate(0)}50%{transform:translate3d(26px,52dvh,0) rotate(200deg)}100%{transform:translate3d(-14px,104dvh,0) rotate(390deg)}}
@media(prefers-reduced-motion:reduce){.petal,.star{animation:none}}
.container{position:relative;z-index:1;width:100%;min-height:100dvh;display:flex;flex-direction:column;justify-content:center;align-items:center;padding:28px 20px;text-align:center;color:#fff}
.site{font-size:13px;letter-spacing:4px;color:#9d9dc4;margin-bottom:14px}
.code{font-size:clamp(84px,22vw,150px);font-weight:900;line-height:1;letter-spacing:6px;background:linear-gradient(120deg,#ff7eb3,#ff758c 45%,#b18cff);-webkit-background-clip:text;background-clip:text;color:transparent;filter:drop-shadow(0 8px 32px rgba(255,126,179,.35))}
.quote{font-size:clamp(19px,5.4vw,26px);margin:26px 0 34px;background:linear-gradient(90deg,#ff7eb3,#ff758c);-webkit-background-clip:text;background-clip:text;color:transparent;font-weight:700;letter-spacing:1px}
.content{max-width:600px;margin-bottom:36px;font-size:clamp(15px,4.2vw,19px);color:#c5c6c7;line-height:1.9}
.divider{width:80%;max-width:400px;height:1px;background:linear-gradient(90deg,transparent,#ff7eb3,transparent);margin-bottom:38px}
.btns{display:flex;gap:14px;flex-wrap:wrap;justify-content:center}
.btn{display:inline-block;padding:14px 42px;font-size:19px;color:#ff7eb3;text-decoration:none;border:1px solid rgba(255,126,179,.45);border-radius:50px;transition:all .3s;box-shadow:0 0 15px rgba(255,126,179,.2);cursor:pointer;background:transparent;font-family:inherit}
.btn:hover,.btn:active{background:rgba(255,126,179,.12);box-shadow:0 0 25px rgba(255,126,179,.4);transform:translateY(-2px)}
.btn.ghost{color:#c5c6c7;border-color:rgba(197,198,199,.35);box-shadow:none}
</style></head><body>
<div class="sky" aria-hidden="true">${stars}${petals}</div>
<main class="container">
<div class="site">${name}</div>
<div class="code">404</div>
<div class="quote">后来，错过也成了人间常态。</div>
<p class="content">互联网是一片海洋，<br>网站犹如一座座孤岛漂浮在其上，<br>唯有超链接将它们联系起来。<br>这一页，好像漂到别处去了。</p>
<div class="divider"></div>
<div class="btns"><a href="/" class="btn">回首页</a><button type="button" class="btn ghost" onclick="history.length>1?history.back():location.href='/'">返回上一页</button></div>
</main></body></html>`;
}

function notFoundPage(settings = DEFAULT_SETTINGS) {
  return html(notFoundHtml(settings.site_title || '蚂蚁小窝'), 404);
}

function authPage(settings, mode) {
  const isSetup = mode === 'setup';
  const body = `<section class="card auth-shell">
    <div class="eyebrow">${isSetup ? 'First Setup' : 'Admin Login'}</div>
    <h1>${isSetup ? '初始化你的博客' : '后台登录'}</h1>
    <p>${isSetup ? '这是第一次访问。请设置你自己的后台账号和密码，设置完成后这个初始化入口会自动关闭。密码只会以哈希形式存入数据库。' : '登录后写文章、管理评论与站点设置'}</p>
    <form id="auth-form">
      ${isSetup ? '<div class="field"><label>博客名称</label><input name="site_title" maxlength="60" value="蚂蚁小窝"></div>' : ''}
      <div class="field"><label>后台账号</label><input name="username" autocomplete="username" minlength="3" maxlength="32" required placeholder="例如 admin"></div>
      <div class="field"><label>后台密码</label><input name="password" type="password" autocomplete="${isSetup ? 'new-password' : 'current-password'}" minlength="8" maxlength="128" required placeholder="至少 8 位"></div>
      ${isSetup ? '<div class="field"><label>再次输入密码</label><input name="password_confirm" type="password" autocomplete="new-password" minlength="8" maxlength="128" required></div>' : ''}
      <div class="notice error" id="auth-error" hidden></div>
      <button class="btn" type="submit" style="width:100%">${isSetup ? '完成初始化并进入后台' : '登录'}</button>
    </form>
    <p style="text-align:center"><a href="/">先去看看前台</a></p>
  </section>
  <script>
  document.getElementById('auth-form').addEventListener('submit', async function(event){
    event.preventDefault();
    var form=event.target, button=form.querySelector('button'), error=document.getElementById('auth-error');
    var data={username:form.username.value,password:form.password.value};
    ${isSetup ? "data.site_title=form.site_title.value; if(form.password.value!==form.password_confirm.value){error.hidden=false;error.textContent='两次输入的密码不一致';return;}" : ''}
    button.disabled=true; error.hidden=true;
    try{
      var response=await fetch('${isSetup ? '/api/setup' : '/api/login'}',{method:'POST',headers:{'content-type':'application/json','x-requested-with':'sakura-blog'},body:JSON.stringify(data)});
      var result=await response.json();
      if(!response.ok)throw new Error(result.error||'操作失败');
      location.href='/admin';
    }catch(e){error.hidden=false;error.textContent=e.message;button.disabled=false;}
  });
  </script>`;
  return html(layout({ title: isSetup ? '初始化博客' : '后台登录', settings, body }));
}

const ADMIN_SCRIPT = String.raw`
(function(){
  var app=document.getElementById('admin-app');
  var state={view:'overview',posts:[],categories:[],comments:[],media:[],settings:{},editingPost:null,editingCategory:null,user:null,pendingInsert:'',pendingCover:''};
  function esc(value){return String(value==null?'':value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'","&#39;");}
  function tagsText(value){try{var parsed=JSON.parse(value||'[]');return Array.isArray(parsed)?parsed.join(', '):'';}catch(e){return value||'';}}
  function fmt(value){return value?String(value).slice(0,16).replace('T',' '):'';}
  function fmtSize(bytes){bytes=Number(bytes||0);if(bytes<1024)return bytes+' B';if(bytes<1024*1024)return (bytes/1024).toFixed(1)+' KB';return (bytes/1024/1024).toFixed(2)+' MB';}
  async function api(path,options){
    options=options||{};options.headers=Object.assign({'x-requested-with':'sakura-blog'},options.headers||{});
    if(options.body&&typeof options.body!=='string'){options.headers['content-type']='application/json';options.body=JSON.stringify(options.body);}
    var response=await fetch(path,options);var data=await response.json().catch(function(){return {};});
    if(!response.ok)throw new Error(data.error||'请求失败');return data;
  }
  function toast(message){if(window.sakuraToast)window.sakuraToast(message);}
  function copyText(textValue){
    if(navigator.clipboard&&navigator.clipboard.writeText)return navigator.clipboard.writeText(textValue).then(function(){toast('链接已复制');});
    toast(textValue);return Promise.resolve();
  }
  function shell(content){
    var items=[['overview','数据概览'],['posts','文章管理'],['editor','写文章'],['media','素材库'],['categories','分类管理'],['comments','评论管理'],['settings','站点设置']];
    app.innerHTML='<div class="admin-grid"><aside class="card admin-menu">'+items.map(function(item){
      return '<button type="button" data-view="'+item[0]+'" class="'+(state.view===item[0]?'active':'')+'">'+item[1]+'</button>';
    }).join('')+'<button type="button" id="logout">退出登录</button></aside><section class="card admin-panel" id="admin-panel">'+content+'</section></div>';
    app.querySelectorAll('[data-view]').forEach(function(button){button.addEventListener('click',function(){
      state.view=button.dataset.view;
      if(state.view==='editor'&&!state.editingPost)renderEditor();else loadView();
    });});
    document.getElementById('logout').addEventListener('click',async function(){await api('/api/logout',{method:'POST'});location.href='/admin/login';});
  }
  async function loadView(){
    try{
      if(state.view==='overview')return renderOverview(await api('/api/admin/overview'));
      if(state.view==='posts'){var data=await api('/api/admin/posts');state.posts=data.posts;return renderPosts();}
      if(state.view==='media'){var md=await api('/api/admin/media');state.media=md.media;return renderMedia();}
      if(state.view==='categories'){var c=await api('/api/admin/categories');state.categories=c.categories;return renderCategories();}
      if(state.view==='comments'){var m=await api('/api/admin/comments');state.comments=m.comments;return renderComments();}
      if(state.view==='settings'){var s=await api('/api/admin/settings');state.settings=s.settings;return renderSettings();}
      if(state.view==='editor')return renderEditor();
    }catch(e){shell('<div class="notice error">'+esc(e.message)+'</div>');}
  }
  /* ---------- upload helpers ---------- */
  function compressImage(file){
    return new Promise(function(resolve){
      if(!file.type||file.type.indexOf('image/')!==0||file.type==='image/gif'||file.type==='image/avif'){resolve({file:file,width:null,height:null});return;}
      var url=URL.createObjectURL(file);var img=new Image();
      img.onload=function(){
        var width=img.naturalWidth,height=img.naturalHeight;
        var maxSide=Math.max(width,height);
        if(maxSide<=1920&&file.size<900*1024){URL.revokeObjectURL(url);resolve({file:file,width:width,height:height});return;}
        var scale=Math.min(1,1920/maxSide);
        var canvas=document.createElement('canvas');
        canvas.width=Math.round(width*scale);canvas.height=Math.round(height*scale);
        canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);
        URL.revokeObjectURL(url);
        canvas.toBlob(function(blob){
          if(!blob||blob.size>=file.size){resolve({file:file,width:width,height:height});return;}
          var name=file.name.replace(/\.[^.]+$/,'')+(blob.type==='image/webp'?'.webp':'.jpg');
          resolve({file:new File([blob],name,{type:blob.type}),width:canvas.width,height:canvas.height});
        },'image/webp',0.86);
      };
      img.onerror=function(){URL.revokeObjectURL(url);resolve({file:file,width:null,height:null});};
      img.src=url;
    });
  }
  function uploadOne(file,onProgress,hidden){
    return compressImage(file).then(function(prepared){
      return new Promise(function(resolve,reject){
        var form=new FormData();
        form.append('file',prepared.file);
        if(hidden)form.append('hidden','1');
        if(prepared.width)form.append('width',String(prepared.width));
        if(prepared.height)form.append('height',String(prepared.height));
        var xhr=new XMLHttpRequest();
        xhr.open('POST','/api/admin/media');
        xhr.setRequestHeader('x-requested-with','sakura-blog');
        xhr.upload.onprogress=function(event){
          if(event.lengthComputable&&onProgress)onProgress(Math.round(event.loaded/event.total*100));
        };
        xhr.onload=function(){
          var data={};try{data=JSON.parse(xhr.responseText||'{}');}catch(e){}
          if(xhr.status>=200&&xhr.status<300&&data.media)resolve(data.media);
          else reject(new Error(data.error||'上传失败'));
        };
        xhr.onerror=function(){reject(new Error('网络错误，上传失败'));};
        xhr.send(form);
      });
    });
  }
  async function uploadFiles(files,listEl,hidden){
    var uploaded=[];
    for(var i=0;i<files.length;i++){
      var file=files[i];
      var item=null,bar=null,label=null;
      if(listEl){
        item=document.createElement('div');item.className='upload-item';
        item.innerHTML='<span>'+esc(file.name)+'（'+fmtSize(file.size)+'）</span><span class="up-state">准备中…</span><div class="upload-bar"><i></i></div>';
        listEl.appendChild(item);bar=item.querySelector('i');label=item.querySelector('.up-state');
      }
      try{
        var media=await uploadOne(file,function(pct){if(bar)bar.style.width=pct+'%';if(label)label.textContent=pct+'%';},hidden);
        if(bar)bar.style.width='100%';if(label)label.textContent='完成';
        uploaded.push(media);
      }catch(e){
        if(label)label.textContent='失败：'+e.message;
        toast(file.name+' 上传失败：'+e.message);
      }
    }
    if(uploaded.length)toast('已上传 '+uploaded.length+' 个文件');
    return uploaded;
  }
  function markdownForMedia(media){
    var label=String(media.filename||'媒体').replace(/[\[\]]/g,'');
    if(media.kind==='image')return '\n!['+label+']('+media.url+')\n';
    if(media.kind==='html')return '\n[web=600]'+media.url+'[/web]\n';
    return '\n['+label+']('+media.url+')\n';
  }
  function insertAtCursor(textarea,textValue){
    var start=textarea.selectionStart||textarea.value.length;
    textarea.setRangeText(textValue,start,textarea.selectionEnd||start,'end');
    textarea.focus();
    textarea.dispatchEvent(new Event('input',{bubbles:true}));
  }
  function closeModal(){var old=document.querySelector('.modal-backdrop');if(old)old.remove();}
  function openModal(htmlValue){
    closeModal();
    var backdrop=document.createElement('div');backdrop.className='modal-backdrop';
    backdrop.innerHTML='<div class="modal" role="dialog" aria-modal="true">'+htmlValue+'</div>';
    backdrop.addEventListener('click',function(event){if(event.target===backdrop)closeModal();});
    document.body.appendChild(backdrop);
    return backdrop;
  }
  function mediaThumb(media){
    if(media.kind==='image')return '<img src="'+esc(media.url)+'" alt="'+esc(media.filename)+'" loading="lazy">';
    if(media.kind==='video')return '<video src="'+esc(media.url)+'" preload="metadata" muted></video>';
    if(media.kind==='html')return '<span aria-hidden="true" style="font-size:26px;font-weight:900;color:var(--pink)">&lt;/&gt;</span>';
    if(media.kind==='json')return '<span aria-hidden="true" style="font-size:30px;font-weight:900;color:var(--purple)">{ }</span>';
    return '<span aria-hidden="true">♪</span>';
  }
  async function openMediaPicker(onSelect,kind){
    var backdrop=openModal('<h2>素材库（点一张自动填入，不用重复上传）</h2><div class="field"><label>搜索</label><input id="picker-q" placeholder="输入文件名"></div><div id="picker-grid" class="media-grid"><p style="color:var(--muted)">加载中…</p></div><p style="margin-top:18px"><button class="btn secondary" id="picker-close" type="button">关闭</button></p>');
    backdrop.querySelector('#picker-close').addEventListener('click',closeModal);
    async function load(q){
      var params=new URLSearchParams();if(q)params.set('q',q);if(kind)params.set('kind',kind);
      var data=await api('/api/admin/media?'+params.toString());
      var grid=backdrop.querySelector('#picker-grid');
      if(!data.media.length){grid.innerHTML='<p style="color:var(--muted)">素材库是空的，先去「素材库」上传吧。</p>';return;}
      grid.innerHTML=data.media.map(function(media){
        var isHidden=!!Number(media.hidden);
        return '<div class="media-card'+(isHidden?' is-hidden':'')+'"><div class="media-thumb">'+mediaThumb(media)+(isHidden?'<span class="media-hidden-badge">已隐藏</span>':'')+'</div><div class="media-meta"><strong>'+esc(media.filename)+'</strong>'+fmtSize(media.size)+'<br>'+esc(fmt(media.created_at))+'</div><div class="media-actions"><button type="button" data-pick="'+media.id+'">选择</button><button type="button" data-picker-del="'+media.id+'">删除</button></div></div>';
      }).join('');
      grid.querySelectorAll('[data-picker-del]').forEach(function(button){
        button.addEventListener('click',async function(){
          var media=data.media.find(function(item){return item.id===button.dataset.pickerDel;});
          if(!confirm('确定删除「'+media.filename+'」吗？正在被文章/设置使用的图会被拦截。'))return;
          try{await api('/api/admin/media/'+media.id,{method:'DELETE'});toast('已删除');load(backdrop.querySelector('#picker-q').value.trim());}
          catch(e){toast(e.message);}
        });
      });
      grid.querySelectorAll('[data-pick]').forEach(function(button){
        button.addEventListener('click',function(){
          var media=data.media.find(function(item){return item.id===button.dataset.pick;});
          closeModal();onSelect(media);
        });
      });
    }
    var timer=null;
    backdrop.querySelector('#picker-q').addEventListener('input',function(event){
      clearTimeout(timer);timer=setTimeout(function(){load(event.target.value.trim());},300);
    });
    try{await load('');}catch(e){toast(e.message);}
  }
  var SYMBOL_SETS={
    emoji:'😀 😁 😂 🤣 😊 😍 🥰 😘 😎 🤔 😅 😆 😉 😋 😜 🤪 😴 🥺 😭 😤 😡 🥳 🤗 🤫 🤭 🙄 😏 😌 😇 🤩 😺 🙀 👍 👎 👏 🙏 💪 👌 ✌️ 🤟 👊 ✊ 🖐️ 👀 💋 ❤️ 🧡 💛 💚 💙 💜 🖤 🤍 💔 💖 💕 ✨ ⭐ 🌟 🔥 🎉 🎊 🎁 🌸 🌺 🌻 🍀 🌈 ☀️ 🌙 ⚡ ❄️ 🐜 🐱 🐶 🐰 🦊 🐼 🍓 🍰 ☕ 🍺 🎵 🎶 📷 💻 📱'.split(' '),
    symbol:'★ ☆ ♥ ♡ ♪ ♫ ♬ → ← ↑ ↓ ↔ ⇒ ✓ ✗ ✔ ✘ ⚠ 💡 📌 🔗 ⬇ ⬆ 📢 🧧 ✿ ❀ ❁ ✦ ✧ ● ○ ◆ ◇ ■ □ ▲ △ ▼ ▽ ※ § ¶ † ‡ ° ℃ ℉ № ™ © ® ± × ÷ ∞ ≈ ≠ ≤ ≥ « » 「 」 『 』 【 】 〖 〗 《 》 〈 〉'.split(' '),
    kaomoji:['(๑•̀ㅂ•́)و✧','(≧▽≦)','(๑˃̵ᴗ˂̵)و','QAQ','Orz','(╥﹏╥)','(〃▽〃)','(｡･ω･｡)','(^▽^)','ヾ(≧▽≦*)o','(ง •_•)ง','( •̀ ω •́ )✧','φ(゜▽゜*)♪','(o゜▽゜)o☆','╰(*°▽°*)╯','(～￣▽￣)～','(￣▽￣)ノ','(≧∇≦)ﾉ','(●ˇ∀ˇ●)','(・ω・)','(╯°□°)╯︵ ┻━┻','┬─┬ ノ( ゜-゜ノ)','(¬_¬)','(；一_一)','m(_ _)m','(づ￣ 3￣)づ']
  };
  function openSymbolPicker(textarea){
    var backdrop=openModal('<h2>😊 符号 / 表情（点一下就加入正文）</h2>'
      +'<div class="symbol-cats"><button type="button" data-cat="emoji" class="active">常用表情</button><button type="button" data-cat="symbol">符号</button><button type="button" data-cat="kaomoji">颜文字</button></div>'
      +'<div class="symbol-grid" id="symbol-grid"></div>'
      +'<p style="margin-top:16px"><button class="btn secondary" id="symbol-close" type="button">关闭</button></p>');
    var grid=backdrop.querySelector('#symbol-grid');
    function draw(cat){
      grid.className='symbol-grid'+(cat==='kaomoji'?' kaomoji':'');
      grid.innerHTML=SYMBOL_SETS[cat].map(function(sym){return '<button type="button" data-sym="'+esc(sym)+'" title="插入">'+esc(sym)+'</button>';}).join('');
      grid.querySelectorAll('[data-sym]').forEach(function(button){
        button.addEventListener('click',function(){insertAtCursor(textarea,button.dataset.sym);});
      });
    }
    backdrop.querySelectorAll('[data-cat]').forEach(function(button){
      button.addEventListener('click',function(){
        backdrop.querySelectorAll('[data-cat]').forEach(function(b){b.classList.toggle('active',b===button);});
        draw(button.dataset.cat);
      });
    });
    backdrop.querySelector('#symbol-close').addEventListener('click',closeModal);
    draw('emoji');
  }
  function wrapSelection(textarea,before,after,fallback){
    var start=textarea.selectionStart||0,end=textarea.selectionEnd||start;
    var selected=textarea.value.slice(start,end)||fallback||'文字';
    textarea.setRangeText(before+selected+after,start,end,'select');
    textarea.focus();
    textarea.dispatchEvent(new Event('input',{bubbles:true}));
  }
  function openWebDialog(textarea){
    var backdrop=openModal('<h2>插入网页（内嵌显示网页内容）</h2>'
      +'<div class="field"><label>网页链接</label><input id="web-url" placeholder="https://example.com"></div>'
      +'<div class="field"><label>内嵌高度（像素，可留空默认 520，200-1200）</label><input id="web-height" type="number" min="200" max="1200" placeholder="520"></div>'
      +'<p style="color:var(--muted);font-size:14px;line-height:1.7">插入后文章里会直接显示这个网页的内容。有些网站禁止被内嵌，会显示空白，读者可点下方链接在新窗口打开。</p>'
      +'<div class="row-actions"><button class="btn" id="web-confirm" type="button">插入网页</button><button class="btn secondary" id="web-cancel" type="button">关闭</button></div>');
    backdrop.querySelector('#web-cancel').addEventListener('click',closeModal);
    backdrop.querySelector('#web-confirm').addEventListener('click',function(){
      var url=backdrop.querySelector('#web-url').value.trim();
      if(!/^https?:\/\/[^\s\[\]]+$/.test(url)){toast('网页链接不正确，要以 http:// 或 https:// 开头');return;}
      var height=backdrop.querySelector('#web-height').value.trim();
      if(height&&(!/^\d+$/.test(height)||Number(height)<200||Number(height)>1200)){toast('高度填 200-1200 之间的数字，或留空');return;}
      insertAtCursor(textarea,'\n[web'+(height?'='+height:'')+']'+url+'[/web]\n');
      closeModal();toast('已插入网页');
    });
    backdrop.querySelector('#web-url').focus();
  }
  function openFriendDialog(textarea){
    var backdrop=openModal('<h2>插入友情链接（卡片样式）</h2>'
      +'<div class="field"><label>名称</label><input id="friend-name" placeholder="蚂蚁软件库"></div>'
      +'<div class="field"><label>链接</label><input id="friend-url" placeholder="https://example.com"></div>'
      +'<div class="field"><label>描述（可留空）</label><input id="friend-desc" placeholder="原创软件下载"></div>'
      +'<div class="field"><label>图标链接（可留空）</label><input id="friend-icon" placeholder="https://example.com/logo.png"></div>'
      +'<div class="row-actions"><button class="btn" id="friend-confirm" type="button">插入友情链接</button><button class="btn secondary" id="friend-cancel" type="button">关闭</button></div>');
    backdrop.querySelector('#friend-cancel').addEventListener('click',closeModal);
    backdrop.querySelector('#friend-confirm').addEventListener('click',function(){
      var name=backdrop.querySelector('#friend-name').value.trim().replace(/[|\[\]]/g,'');
      var url=backdrop.querySelector('#friend-url').value.trim();
      var desc=backdrop.querySelector('#friend-desc').value.trim().replace(/[|\[\]]/g,'');
      var icon=backdrop.querySelector('#friend-icon').value.trim();
      if(!name){toast('填一下名称');return;}
      if(!/^https?:\/\/[^\s\[\]|]+$/.test(url)){toast('链接不正确，要以 http:// 或 https:// 开头');return;}
      if(icon&&!/^https?:\/\/[^\s\[\]|]+$/.test(icon)){toast('图标链接不正确');return;}
      insertAtCursor(textarea,'\n[friend]'+name+'|'+url+'|'+desc+'|'+icon+'[/friend]\n');
      closeModal();toast('已插入友情链接');
    });
    backdrop.querySelector('#friend-name').focus();
  }
  var COLOR_SETS=['red','pink','orange','yellow','green','blue','purple','brown','gray','black','#e5484d','#ff6b9d','#f0732f','#ffb020','#ffd60a','#1fae7d','#2f8fd6','#4361ee','#8b5cf6','#c05cd6','#ffffff','#ffe3ec','#fff3bf','#d3f9d8','#d0ebff','#e5dbff'];
  function openColorPicker(textarea){
    var backdrop=openModal('<h2>🎨 文字颜色（先选中文字再点颜色）</h2>'
      +'<div class="symbol-cats"><button type="button" data-mode="color" class="active">文字颜色</button><button type="button" data-mode="bg">背景色</button></div>'
      +'<div class="color-grid" id="color-grid"></div>'
      +'<div class="field"><label>自定义色值</label><div class="track-url-row"><input id="color-custom" placeholder="#ff6b9d"><input id="color-native" type="color" value="#ff6b9d" style="flex:none;width:58px;height:46px;padding:4px"><button class="btn secondary small" id="color-custom-btn" type="button">应用</button></div></div>'
      +'<p style="margin-top:14px"><button class="btn secondary" id="color-close" type="button">关闭</button></p>');
    var mode='color';
    var grid=backdrop.querySelector('#color-grid');
    var CSS_COLORS={red:'#e5484d',pink:'#ec6f9e',orange:'#f0732f',yellow:'#ffd60a',green:'#1fae7d',blue:'#2f8fd6',purple:'#8b5cf6',brown:'#a16207',gray:'#888888',black:'#333333'};
    function apply(value){
      if(mode==='bg')wrapSelection(textarea,'[bg='+value+']','[/bg]','背景色文字');
      else wrapSelection(textarea,'[color='+value+']','[/color]','彩色文字');
      closeModal();toast('已加上'+(mode==='bg'?'背景色':'颜色'));
    }
    grid.innerHTML=COLOR_SETS.map(function(c){
      return '<button type="button" data-color="'+c+'" title="'+c+'" aria-label="颜色 '+c+'" style="background:'+(CSS_COLORS[c]||c)+'"></button>';
    }).join('');
    grid.querySelectorAll('[data-color]').forEach(function(button){
      button.addEventListener('click',function(){apply(button.dataset.color);});
    });
    backdrop.querySelectorAll('[data-mode]').forEach(function(button){
      button.addEventListener('click',function(){
        mode=button.dataset.mode;
        backdrop.querySelectorAll('[data-mode]').forEach(function(b){b.classList.toggle('active',b===button);});
      });
    });
    var native=backdrop.querySelector('#color-native'),custom=backdrop.querySelector('#color-custom');
    native.addEventListener('input',function(){custom.value=native.value;});
    custom.addEventListener('input',function(){if(/^#[0-9a-f]{6}$/i.test(custom.value.trim()))native.value=custom.value.trim();});
    backdrop.querySelector('#color-custom-btn').addEventListener('click',function(){
      var value=custom.value.trim().toLowerCase();
      if(!/^#[0-9a-f]{3}([0-9a-f]{3})?$/.test(value)){toast('色值不正确，例如 #ff6b9d');return;}
      apply(value);
    });
    backdrop.querySelector('#color-close').addEventListener('click',closeModal);
  }
  function openInsertDialog(kind,textarea){
    var CFG={
      image:{title:'插入图片',noun:'图片',accept:'image/jpeg,image/png,image/webp,image/gif,image/avif',urlPh:'https://example.com/image.jpg',empty:'素材库里还没有图片，先去「上传图片」页签传一张吧。'},
      video:{title:'插入视频',noun:'视频',accept:'video/mp4,video/webm,.mp4,.webm',urlPh:'mp4/webm 直链，或 Bilibili / YouTube 链接',empty:'素材库里还没有视频，先去「上传视频」页签传一个吧。',labelPh:'视频标题（可留空）',defLabel:'视频'},
      file:{title:'插入文件（HTML / JSON）',noun:'文件',accept:'.html,.htm,.json,text/html,application/json',urlPh:'https://example.com/page.html 或 data.json',empty:'素材库里还没有 HTML / JSON 文件，先去「上传文件」页签传一个吧。',labelPh:'文件说明（可留空）',defLabel:'文件'},
      audio:{title:'插入音乐',noun:'音乐',accept:'audio/mpeg,audio/ogg,audio/wav,.mp3,.ogg,.wav',urlPh:'https://example.com/song.mp3',empty:'素材库里还没有音乐，先去「上传音乐」页签传一首吧。',labelPh:'歌名（可留空）',defLabel:'音频'}
    };
    var cfg=CFG[kind]||CFG.image;
    var backdrop=openModal('<h2>'+cfg.title+'</h2>'
      +'<div class="insert-tabs"><button type="button" data-tab="upload" class="active">上传'+cfg.noun+'</button><button type="button" data-tab="library">素材库</button><button type="button" data-tab="url">外链'+cfg.noun+'</button></div>'
      +'<div class="insert-pane" data-pane="upload"><div class="dropzone insert-drop" id="insert-drop" tabindex="0" role="button" aria-label="上传'+cfg.noun+'"><strong>拖拽'+cfg.noun+'到这里上传</strong><br>或点击选择'+cfg.noun+'（可多选，上传成功自动插入）'
      +'<input id="insert-file" type="file" multiple hidden accept="'+cfg.accept+'"></div>'
      +'<div class="upload-list" id="insert-progress"></div></div>'
      +'<div class="insert-pane" data-pane="library" hidden><div class="field"><label>搜索素材</label><input id="insert-q" placeholder="输入文件名"></div>'
      +'<div id="insert-grid" class="media-grid"><p style="color:var(--muted)">加载中…</p></div></div>'
      +'<div class="insert-pane" data-pane="url" hidden><div class="field"><label>'+cfg.noun+'链接</label><input id="insert-url" placeholder="'+cfg.urlPh+'"></div>'
      +(kind==='image'
        ?'<div class="field"><label>宽度百分比（可留空，10-100）</label><input id="insert-width" type="number" min="10" max="100" placeholder="例如 50"></div>'
        :'<div class="field"><label>说明文字</label><input id="insert-label" placeholder="'+cfg.labelPh+'"></div>')
      +'<div class="insert-preview" id="insert-preview"></div>'
      +'<div class="row-actions"><button class="btn" id="insert-url-confirm" type="button">插入'+(kind==='image'?'这张图':'')+'</button></div></div>'
      +'<p style="margin-top:18px"><button class="btn secondary" id="insert-cancel" type="button">关闭</button></p>');
    backdrop.querySelector('#insert-cancel').addEventListener('click',closeModal);
    backdrop.querySelectorAll('[data-tab]').forEach(function(button){
      button.addEventListener('click',function(){
        backdrop.querySelectorAll('[data-tab]').forEach(function(b){b.classList.toggle('active',b===button);});
        backdrop.querySelectorAll('[data-pane]').forEach(function(pane){pane.hidden=pane.dataset.pane!==button.dataset.tab;});
        if(button.dataset.tab==='library')loadLibrary(backdrop.querySelector('#insert-q').value.trim());
      });
    });
    var drop=backdrop.querySelector('#insert-drop'),fileInput=backdrop.querySelector('#insert-file');
    async function doUpload(files){
      if(!files.length)return;
      var uploaded=await uploadFiles(files,backdrop.querySelector('#insert-progress'));
      if(uploaded.length){
        uploaded.forEach(function(media){insertAtCursor(textarea,markdownForMedia(media));});
        closeModal();
      }
    }
    drop.addEventListener('click',function(){fileInput.click();});
    drop.addEventListener('keydown',function(event){if(event.key==='Enter'||event.key===' '){event.preventDefault();fileInput.click();}});
    ['dragenter','dragover'].forEach(function(name){drop.addEventListener(name,function(event){event.preventDefault();drop.classList.add('drag');});});
    ['dragleave','drop'].forEach(function(name){drop.addEventListener(name,function(event){event.preventDefault();drop.classList.remove('drag');});});
    drop.addEventListener('drop',function(event){doUpload(Array.prototype.slice.call(event.dataTransfer.files||[]));});
    fileInput.addEventListener('change',function(){
      var files=Array.prototype.slice.call(fileInput.files||[]);fileInput.value='';
      doUpload(files);
    });
    async function loadLibrary(q){
      var grid=backdrop.querySelector('#insert-grid');
      try{
        var params=new URLSearchParams();if(kind!=='file')params.set('kind',kind);if(q)params.set('q',q);
        var data=await api('/api/admin/media?'+params.toString());
        if(kind==='file')data.media=data.media.filter(function(m){return m.kind==='html'||m.kind==='json';});
        if(!data.media.length){grid.innerHTML='<p style="color:var(--muted)">'+cfg.empty+'</p>';return;}
        grid.innerHTML=data.media.map(function(media){
          var isHidden=!!Number(media.hidden);
          return '<div class="media-card'+(isHidden?' is-hidden':'')+'"><div class="media-thumb">'+mediaThumb(media)+(isHidden?'<span class="media-hidden-badge">已隐藏</span>':'')+'</div><div class="media-meta"><strong>'+esc(media.filename)+'</strong>'+fmtSize(media.size)+'<br>'+esc(fmt(media.created_at))+'</div><div class="media-actions"><button type="button" data-insert-pick="'+media.id+'">插入'+(kind==='image'?'这张':'')+'</button></div></div>';
        }).join('');
        grid.querySelectorAll('[data-insert-pick]').forEach(function(button){
          button.addEventListener('click',function(){
            var media=data.media.find(function(item){return item.id===button.dataset.insertPick;});
            insertAtCursor(textarea,markdownForMedia(media));
            closeModal();
          });
        });
      }catch(e){grid.innerHTML='<p style="color:var(--muted)">素材库加载失败：'+esc(e.message)+'</p>';}
    }
    var timer=null;
    backdrop.querySelector('#insert-q').addEventListener('input',function(event){
      clearTimeout(timer);timer=setTimeout(function(){loadLibrary(event.target.value.trim());},300);
    });
    var urlInput=backdrop.querySelector('#insert-url'),preview=backdrop.querySelector('#insert-preview');
    function extOf(u){var m=String(u).split(/[?#]/)[0].match(/\.([a-z0-9]+)$/i);return m?m[1].toLowerCase():'';}
    function isEmbedUrl(u){return /(^|\.)bilibili\.com\//.test(u)||/(^|\.)youtube\.com\//.test(u)||/youtu\.be\//.test(u)||/youtube-nocookie\.com\//.test(u);}
    function validUrl(u){
      if(!/^https?:\/\//.test(u)&&u.indexOf('/media/')!==0)return false;
      if(kind==='image')return /^https?:\/\//.test(u);
      if(kind==='video')return ['mp4','webm'].indexOf(extOf(u))>=0||isEmbedUrl(u);
      if(kind==='file')return ['html','htm','json'].indexOf(extOf(u))>=0;
      return ['mp3','ogg','wav'].indexOf(extOf(u))>=0;
    }
    function refreshPreview(){
      var urlValue=urlInput.value.trim();
      if(!validUrl(urlValue)){preview.innerHTML='';return;}
      if(kind==='image')preview.innerHTML='<img src="'+esc(urlValue)+'" alt="外链图片预览">';
      else if(kind==='video'&&!isEmbedUrl(urlValue))preview.innerHTML='<video controls preload="metadata" playsinline style="max-width:100%;max-height:260px;border-radius:14px" src="'+esc(urlValue)+'"></video>';
      else if(kind==='video')preview.innerHTML='<p style="color:var(--muted)">Bilibili / YouTube 链接，插入后文章里自动变成播放器。</p>';
      else if(kind==='file')preview.innerHTML='<p style="color:var(--muted)">'+(extOf(urlValue)==='json'?'JSON 文件，插入后文章里显示为可点开的链接。':'HTML 文件，插入后文章里内嵌显示这个页面。')+'</p>';
      else preview.innerHTML='<audio controls preload="metadata" style="width:100%" src="'+esc(urlValue)+'"></audio>';
    }
    urlInput.addEventListener('input',refreshPreview);
    backdrop.querySelector('#insert-url-confirm').addEventListener('click',function(){
      var urlValue=urlInput.value.trim();
      if(kind==='image'){
        if(!/^https?:\/\//.test(urlValue)){toast('请填写 http/https 开头的图片链接');return;}
        var widthInput=backdrop.querySelector('#insert-width');
        var width=parseInt(widthInput.value,10);
        if(widthInput.value.trim()&&(!width||width<10||width>100)){toast('宽度填 10-100 之间的数字，或留空');return;}
        insertAtCursor(textarea,width?'\n[img='+width+'%]'+urlValue+'[/img]\n':'\n[img]'+urlValue+'[/img]\n');
        closeModal();return;
      }
      if(!validUrl(urlValue)){toast(kind==='video'?'请填写 mp4/webm 直链，或 Bilibili / YouTube 链接':kind==='file'?'请填写 html 或 json 文件链接':'请填写 mp3/ogg/wav 音乐直链');return;}
      var label=backdrop.querySelector('#insert-label').value.trim();
      if(kind==='file'&&extOf(urlValue)!=='json'){insertAtCursor(textarea,'\n[web=600]'+urlValue+'[/web]\n');closeModal();return;}
      insertAtCursor(textarea,'\n['+(label||cfg.defLabel).replace(/[\[\]]/g,'')+']('+urlValue+')\n');
      closeModal();
    });
  }
  function trendChart(trend){
    if(!trend||!trend.length)return '';
    var max=1;
    trend.forEach(function(day){max=Math.max(max,day.posts,day.comments);});
    var width=720,height=180,pad=28,chartH=height-pad-24;
    var step=(width-pad*2)/trend.length,barW=Math.min(16,step/2.6);
    var bars='';
    trend.forEach(function(day,index){
      var x=pad+index*step;
      var postH=Math.round(day.posts/max*chartH),commentH=Math.round(day.comments/max*chartH);
      bars+='<rect x="'+(x+step/2-barW-1)+'" y="'+(height-pad-postH)+'" width="'+barW+'" height="'+Math.max(postH,day.posts?3:0)+'" rx="3" fill="#ec6f9e"><title>'+day.date+' 发文 '+day.posts+'</title></rect>';
      bars+='<rect x="'+(x+step/2+1)+'" y="'+(height-pad-commentH)+'" width="'+barW+'" height="'+Math.max(commentH,day.comments?3:0)+'" rx="3" fill="#9b7ede"><title>'+day.date+' 评论 '+day.comments+'</title></rect>';
      if(index%2===0)bars+='<text x="'+(x+step/2)+'" y="'+(height-6)+'" text-anchor="middle" font-size="11" fill="currentColor" opacity=".55">'+day.date+'</text>';
    });
    return '<div class="chart-box"><strong>近 14 天动态</strong> <span class="meta"><span style="color:#ec6f9e">■</span> 发文 <span style="color:#9b7ede">■</span> 评论</span>'
      +'<svg viewBox="0 0 '+width+' '+height+'" role="img" aria-label="近14天发文与评论趋势图"><line x1="'+pad+'" y1="'+(height-pad)+'" x2="'+(width-pad)+'" y2="'+(height-pad)+'" stroke="currentColor" opacity=".2"/>'+bars+'</svg></div>';
  }
  function storagePanel(st){
    if(!st)return '';
    var names={image:'图片',video:'视频',audio:'音频',html:'HTML',json:'JSON'};
    var rows=Object.keys(names).map(function(k){
      var v=st.kinds[k]||{count:0,bytes:0};
      return '<div class="storage-row"><span>'+names[k]+'</span><b>'+v.count+' 个</b><span>'+fmtSize(v.bytes)+'</span></div>';
    }).join('');
    var pct=Math.min(100,st.percent||0);
    return '<section class="storage-box"><h2>💾 存储空间</h2>'
      +'<div class="storage-head"><strong>已用 '+fmtSize(st.used)+' / 1 GB</strong><span>剩余 '+fmtSize(st.free)+'（'+(100-pct).toFixed(1)+'%）</span></div>'
      +'<div class="storage-bar"><i style="width:'+Math.max(pct,0.6)+'%"></i></div>'
      +'<p class="storage-tip">按现在的平均大小估算，还能存约 <b>'+Number(st.morePhotos).toLocaleString()+' 张照片</b>（约 '+fmtSize(st.avgPhoto)+'/张）或 <b>'+Number(st.moreDocs).toLocaleString()+' 个文档</b>（HTML/JSON，约 '+fmtSize(st.avgDoc)+'/个）。单文件上限 25MB。</p>'
      +'<div class="storage-rows">'+rows+'</div>'
      +'<p class="storage-tip">数据库：文章 '+(st.counts.posts||0)+' 篇 · 评论 '+(st.counts.comments||0)+' 条（D1 免费额度 5GB，文字占用很小）</p></section>';
  }
  function renderOverview(data){
    var s=data.stats;
    shell('<h1>数据概览</h1><p style="color:var(--muted)">欢迎回来，'+esc(state.user.username)+'。</p><div class="stats">'
      +'<div class="stat"><strong>'+s.published+'</strong>已发布文章</div><div class="stat"><strong>'+s.drafts+'</strong>草稿</div>'
      +'<div class="stat"><strong>'+s.comments+'</strong>评论</div><div class="stat"><strong>'+s.views+'</strong>总阅读</div>'
      +'<div class="stat"><strong>'+s.likes+'</strong>总喜欢</div><div class="stat"><strong>'+(s.media||0)+'</strong>媒体文件</div>'
      +'<div class="stat"><strong>'+fmtSize(s.mediaBytes||0)+'</strong>媒体占用</div><div class="stat"><strong>'+(s.published+s.drafts)+'</strong>文章总数</div></div>'
      +storagePanel(data.storage)
      +trendChart(data.trend)
      +'<div class="two-col"><section><h2>最近文章</h2>'+(data.recentPosts.length?'<div class="admin-list">'+data.recentPosts.map(function(p){return '<div class="admin-item"><div class="admin-item-title">'+esc(p.title)+'</div><div class="admin-tags"><span class="admin-tag">'+(p.status==='published'?'已发布':'草稿')+'</span><span class="admin-tag plain">阅读 '+(p.views||0)+'</span><span class="admin-tag plain">'+esc(fmt(p.updated_at))+'</span></div></div>';}).join('')+'</div>':'<p style="color:var(--muted)">还没有文章，去写第一篇吧。</p>')+'</section>'
      +'<section><h2>最近评论</h2>'+(data.recentComments&&data.recentComments.length?'<div class="admin-list">'+data.recentComments.map(function(c){return '<div class="admin-item"><div class="admin-item-title">'+esc(c.author_name)+'</div><div class="admin-item-body">'+esc(String(c.content).slice(0,60))+'</div><div class="admin-tags"><span class="admin-tag plain">'+esc(c.post_title)+'</span><span class="admin-tag plain">'+esc(fmt(c.created_at))+'</span>'+(c.status==='hidden'?'<span class="admin-tag">已隐藏</span>':'')+'</div></div>';}).join('')+'</div>':'<p style="color:var(--muted)">还没有评论。</p>')+'</section></div>'
      +'<p class="row-actions"><button class="btn" id="new-post" type="button">写新文章</button><button class="btn secondary" id="go-media" type="button">上传媒体</button></p>');
    document.getElementById('new-post').addEventListener('click',function(){state.editingPost=null;state.view='editor';renderEditor();});
    document.getElementById('go-media').addEventListener('click',function(){state.view='media';loadView();});
  }
  function renderPosts(){
    shell('<div class="admin-head"><h1>文章管理</h1><button class="btn" id="new-post" type="button">写文章</button></div>'
      +(state.posts.length?'<div class="admin-list">'+state.posts.map(function(p){
        return '<div class="admin-item"><div class="admin-item-title">'+esc(p.title)+'</div>'
          +'<div class="admin-tags"><span class="admin-tag">'+esc(p.category_name||'未分类')+'</span><span class="admin-tag">'+(p.status==='published'?'已发布':'草稿')+'</span>'+(p.pinned?'<span class="admin-tag">置顶</span>':'')+'<span class="admin-tag plain">阅读 '+p.views+'</span><span class="admin-tag plain">喜欢 '+p.likes_count+'</span><span class="admin-tag plain">'+esc(fmt(p.updated_at))+'</span></div>'
          +'<div class="admin-item-actions"><button class="btn secondary" data-edit="'+p.id+'" type="button">编辑</button><button class="btn danger" data-delete="'+p.id+'" type="button">删除</button></div></div>';
      }).join('')+'</div>':'<div class="empty"><h2>还没有文章</h2></div>'));
    document.getElementById('new-post').addEventListener('click',function(){state.editingPost=null;state.view='editor';renderEditor();});
    app.querySelectorAll('[data-edit]').forEach(function(button){button.addEventListener('click',async function(){
      var data=await api('/api/admin/posts/'+button.dataset.edit);state.editingPost=data.post;state.view='editor';renderEditor();
    });});
    app.querySelectorAll('[data-delete]').forEach(function(button){button.addEventListener('click',async function(){
      if(!confirm('确定删除这篇文章吗？评论也会一起删除。'))return;
      await api('/api/admin/posts/'+button.dataset.delete,{method:'DELETE'});toast('文章已删除');loadView();
    });});
  }
  function renderMedia(){
    shell('<h1>素材库</h1><p style="color:var(--muted)">图片、视频、音频、HTML、JSON 都存在这里，按类型分类，搜索框找文件。图片上限 10MB（大图会自动压缩），视频/HTML 24MB，音频 20MB，JSON 10MB。HTML 插入文章会内嵌显示，HTML/JSON 都能复制链接、在线修改。点图片卡片上的「隐藏」可以让它不在前台相册显示。</p>'
      +'<div class="dropzone" id="media-drop" tabindex="0" role="button" aria-label="上传媒体文件"><strong>拖拽文件到这里上传</strong><br>或点击选择文件（可多选）'
      +'<input id="media-file" type="file" multiple hidden accept="image/jpeg,image/png,image/webp,image/gif,image/avif,video/mp4,video/webm,audio/mpeg,audio/ogg,audio/wav,.jpg,.jpeg,.png,.webp,.gif,.avif,.mp4,.webm,.mp3,.ogg,.wav,.html,.htm,.json,text/html,application/json"></div>'
      +'<label class="media-upload-hidden"><input type="checkbox" id="media-upload-hidden">上传时不在相册显示（隐藏）</label>'
      +'<div class="upload-list" id="media-progress"></div>'
      +'<div class="media-tabs" id="media-tabs"></div>'
      +'<div class="two-col"><div class="field"><label>搜索文件名</label><input id="media-q" placeholder="输入关键词找文件，例如 html、封面、歌名"></div>'
      +'<div class="field"><label>类型</label><select id="media-kind"><option value="">全部</option><option value="image">图片</option><option value="video">视频</option><option value="audio">音频</option><option value="html">HTML</option><option value="json">JSON</option></select></div></div>'
      +'<div id="media-grid-wrap"></div>');
    var drop=document.getElementById('media-drop'),input=document.getElementById('media-file');
    drop.addEventListener('click',function(){input.click();});
    drop.addEventListener('keydown',function(event){if(event.key==='Enter'||event.key===' '){event.preventDefault();input.click();}});
    ['dragenter','dragover'].forEach(function(name){drop.addEventListener(name,function(event){event.preventDefault();drop.classList.add('drag');});});
    ['dragleave','drop'].forEach(function(name){drop.addEventListener(name,function(event){event.preventDefault();drop.classList.remove('drag');});});
    drop.addEventListener('drop',async function(event){
      var files=Array.prototype.slice.call(event.dataTransfer.files||[]);
      if(!files.length)return;
      await uploadFiles(files,document.getElementById('media-progress'),document.getElementById('media-upload-hidden').checked);
      state.media=(await api('/api/admin/media')).media;drawMediaGrid();
    });
    input.addEventListener('change',async function(){
      var files=Array.prototype.slice.call(input.files||[]);input.value='';
      if(!files.length)return;
      await uploadFiles(files,document.getElementById('media-progress'),document.getElementById('media-upload-hidden').checked);
      state.media=(await api('/api/admin/media')).media;drawMediaGrid();
    });
    var timer=null;
    document.getElementById('media-q').addEventListener('input',function(){clearTimeout(timer);timer=setTimeout(refreshMedia,300);});
    document.getElementById('media-kind').addEventListener('change',refreshMedia);
    async function refreshMedia(){
      var params=new URLSearchParams();
      var q=document.getElementById('media-q').value.trim(),kind=document.getElementById('media-kind').value;
      if(q)params.set('q',q);if(kind)params.set('kind',kind);
      try{state.media=(await api('/api/admin/media?'+params.toString())).media;drawMediaGrid();}catch(e){toast(e.message);}
    }
    var KIND_LABEL={image:'图片',video:'视频',audio:'音频',html:'HTML',json:'JSON'};
    function drawTabs(){
      var tabsEl=document.getElementById('media-tabs');if(!tabsEl)return;
      var cur=document.getElementById('media-kind').value;
      var defs=[['','全部'],['image','图片'],['video','视频'],['audio','音频'],['html','HTML'],['json','JSON']];
      tabsEl.innerHTML=defs.map(function(d){return '<button type="button" data-kind-tab="'+d[0]+'" class="'+(cur===d[0]?'active':'')+'">'+d[1]+'</button>';}).join('');
      tabsEl.querySelectorAll('[data-kind-tab]').forEach(function(b){b.addEventListener('click',function(){document.getElementById('media-kind').value=b.dataset.kindTab;refreshMedia();});});
    }
    function drawMediaGrid(){
      drawTabs();
      var wrap=document.getElementById('media-grid-wrap');
      if(!state.media.length){wrap.innerHTML='<div class="empty"><h2>还没有媒体文件</h2><p>上传第一张图片吧。</p></div>';return;}
      wrap.innerHTML='<div class="media-grid">'+state.media.map(function(media){
        var dims=media.width&&media.height?(' · '+media.width+'×'+media.height):'';
        var isHidden=!!Number(media.hidden);
        return '<div class="media-card'+(isHidden?' is-hidden':'')+'"><div class="media-thumb">'+mediaThumb(media)+(isHidden?'<span class="media-hidden-badge">已隐藏</span>':'')+'</div>'
          +'<div class="media-meta"><strong title="'+esc(media.filename)+'">'+esc(media.filename)+'</strong>'+esc(KIND_LABEL[media.kind]||media.kind)+' · '+fmtSize(media.size)+dims+'<br>'+esc(fmt(media.created_at))+'<br>'+esc(media.url)+'</div>'
          +'<div class="media-actions"><button type="button" data-copy="'+media.id+'">复制链接</button>'
          +'<button type="button" data-insert="'+media.id+'">插入文章</button>'
          +'<button type="button" data-rename="'+media.id+'">改名</button>'
          +((media.kind==='html'||media.kind==='json')?'<button type="button" data-edit-file="'+media.id+'">修改文件</button><button type="button" data-open-file="'+media.id+'">打开</button>':'')
          +(media.kind==='image'?'<button type="button" data-cover="'+media.id+'">设为封面</button>':'')
          +(media.kind==='image'?'<button type="button" data-hide-toggle="'+media.id+'" class="'+(isHidden?'is-hidden':'')+'" aria-pressed="'+(isHidden?'true':'false')+'">'+(isHidden
            ?'<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3l18 18"/><path d="M10.6 5.2A9.8 9.8 0 0 1 12 5c5 0 8.5 4.5 9.5 7a12.6 12.6 0 0 1-2.8 3.7M6.6 6.9A12.3 12.3 0 0 0 2.5 12c1 2.5 4.5 7 9.5 7 1.5 0 2.9-.4 4.1-1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>显示'
            :'<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 12C3.5 9.5 7 5 12 5s8.5 4.5 9.5 7c-1 2.5-4.5 7-9.5 7s-8.5-4.5-9.5-7Z"/><circle cx="12" cy="12" r="3"/></svg>隐藏')+'</button>':'')
          +'<button type="button" data-del="'+media.id+'">删除</button></div></div>';
      }).join('')+'</div>';
      function find(id){return state.media.find(function(item){return item.id===id;});}
      wrap.querySelectorAll('[data-copy]').forEach(function(button){button.addEventListener('click',function(){copyText(location.origin+find(button.dataset.copy).url);});});
      wrap.querySelectorAll('[data-insert]').forEach(function(button){button.addEventListener('click',function(){
        state.pendingInsert=markdownForMedia(find(button.dataset.insert));
        if(!state.editingPost)state.editingPost=null;
        state.view='editor';renderEditor();toast('已插入到编辑器');
      });});
      wrap.querySelectorAll('[data-rename]').forEach(function(button){button.addEventListener('click',async function(){
        var media=find(button.dataset.rename);
        var backdrop=openModal('<h2>自定义文件名</h2><div class="field"><label>文件名（后缀自动保留，链接不变）</label><input id="rename-input" maxlength="180" value="'+esc(media.filename)+'"></div>'
          +'<div class="row-actions"><button class="btn" id="rename-save" type="button">保存名字</button><button class="btn secondary" id="rename-cancel" type="button">关闭</button></div>');
        var input=backdrop.querySelector('#rename-input');input.focus();input.select();
        backdrop.querySelector('#rename-cancel').addEventListener('click',closeModal);
        async function saveRename(){
          var name=input.value.trim();if(!name){toast('文件名不能为空');return;}
          try{
            var data=await api('/api/admin/media/'+media.id,{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({filename:name})});
            media.filename=data.media.filename;closeModal();toast('已改名为 '+media.filename);drawMediaGrid();
          }catch(e){toast(e.message);}
        }
        backdrop.querySelector('#rename-save').addEventListener('click',saveRename);
        input.addEventListener('keydown',function(event){if(event.key==='Enter')saveRename();});
      });});
      wrap.querySelectorAll('[data-open-file]').forEach(function(button){button.addEventListener('click',function(){window.open(find(button.dataset.openFile).url,'_blank');});});
      wrap.querySelectorAll('[data-edit-file]').forEach(function(button){button.addEventListener('click',async function(){
        var media=find(button.dataset.editFile);
        try{
          var data=await api('/api/admin/media/'+media.id+'/content');
          var backdrop=openModal('<h2>修改文件：'+esc(media.filename)+'</h2>'
            +'<div class="field"><label>文件内容（保存后链接不变，文章里引用自动更新）</label><textarea id="file-content" rows="18" spellcheck="false" style="font-family:ui-monospace,Menlo,Consolas,monospace;font-size:13px;line-height:1.6;white-space:pre;overflow:auto"></textarea></div>'
            +'<div class="row-actions"><button class="btn" id="file-save" type="button">保存修改</button><button class="btn secondary" id="file-copy" type="button">复制链接</button><button class="btn secondary" id="file-cancel" type="button">关闭</button></div>');
          var ta=backdrop.querySelector('#file-content');ta.value=data.content||'';
          backdrop.querySelector('#file-cancel').addEventListener('click',closeModal);
          backdrop.querySelector('#file-copy').addEventListener('click',function(){copyText(location.origin+media.url);});
          backdrop.querySelector('#file-save').addEventListener('click',async function(){
            var btn=this;btn.disabled=true;
            try{
              var saved=await api('/api/admin/media/'+media.id+'/content',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({content:ta.value})});
              media.size=saved.media.size;closeModal();toast('文件已保存');drawMediaGrid();
            }catch(e){btn.disabled=false;toast(e.message);}
          });
        }catch(e){toast(e.message);}
      });});
      wrap.querySelectorAll('[data-cover]').forEach(function(button){button.addEventListener('click',function(){
        state.pendingCover=find(button.dataset.cover).url;
        state.view='editor';renderEditor();toast('已设为封面');
      });});
      wrap.querySelectorAll('[data-hide-toggle]').forEach(function(button){button.addEventListener('click',async function(){
        var media=find(button.dataset.hideToggle);
        var nextHidden=!Number(media.hidden);
        button.disabled=true;
        try{
          var data=await api('/api/admin/media/'+media.id,{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({hidden:nextHidden})});
          media.hidden=data.media.hidden;
          toast(nextHidden?'已隐藏，不会在相册显示':'已取消隐藏，相册会显示');
          drawMediaGrid();
        }catch(e){button.disabled=false;toast(e.message);}
      });});
      wrap.querySelectorAll('[data-del]').forEach(function(button){button.addEventListener('click',async function(){
        var media=find(button.dataset.del);
        if(!confirm('确定删除「'+media.filename+'」吗？文章里引用它的地方会失效。'))return;
        try{await api('/api/admin/media/'+media.id,{method:'DELETE'});toast('媒体已删除');refreshMedia();}
        catch(e){toast(e.message);}
      });});
    }
    drawMediaGrid();
  }
  async function renderEditor(){
    if(!state.categories.length){try{state.categories=(await api('/api/admin/categories')).categories;}catch(e){}}
    var p=state.editingPost||{title:'',slug:'',summary:'',content:'',cover:'',category_id:'',tags:'[]',status:'draft',pinned:0};
    var hasCover=!!p.cover&&String(p.cover).indexOf('preset:')!==0;
    var draftKey='sakura-draft-'+(p.id||'new');
    shell('<div id="editor-shell"><h1>'+(p.id?'编辑文章':'写文章')+'</h1>'
      +'<div class="notice" id="draft-banner" hidden>发现本地自动保存的草稿。<button class="btn secondary small" id="draft-restore" type="button">恢复草稿</button> <button class="btn secondary small" id="draft-discard" type="button">丢弃</button></div>'
      +'<form id="post-form">'
      +'<div class="field"><label>标题</label><input name="title" maxlength="160" required value="'+esc(p.title)+'"></div>'
      +'<div class="two-col"><div class="field"><label>链接别名 slug（可留空）</label><input name="slug" maxlength="100" value="'+esc(p.slug)+'" placeholder="my-first-post"></div>'
      +'<div class="field"><label>分类</label><select name="category_id"><option value="">未分类</option>'+state.categories.map(function(c){return '<option value="'+c.id+'" '+(Number(p.category_id)===Number(c.id)?'selected':'')+'>'+esc(c.name)+'</option>';}).join('')+'</select></div></div>'
      +'<div class="field"><label>摘要</label><textarea name="summary" rows="2" maxlength="500">'+esc(p.summary)+'</textarea></div>'
      +'<div class="field"><label>封面图片（显示在首页卡片上，文章页内不显示；上传 / 素材库 / URL，不填则使用默认二次元封面）</label><input name="cover_url" maxlength="1000" value="'+esc(hasCover?p.cover:'')+'" placeholder="不填则使用默认二次元封面，或填 /media/... / https://example.com/cover.jpg">'
      +'<div class="row-actions" style="margin-top:8px"><button class="btn secondary small" id="cover-upload-btn" type="button">上传封面</button>'
      +'<button class="btn secondary small" id="cover-pick-btn" type="button">素材库</button>'
      +'<input id="cover-file" type="file" hidden accept="image/jpeg,image/png,image/webp,image/gif,image/avif"></div></div>'
      +'<div class="cover-preview" id="cover-preview">'+(hasCover?'<img src="'+esc(p.cover)+'" alt="封面预览">':'<img src="/media/hero-default.jpg" alt="默认封面预览"><span class="cover-preview-label">默认封面</span>')+'</div>'
      +'<div class="upload-list" id="cover-progress"></div>'
      +'<div class="field"><label>标签（逗号分隔）</label><input name="tags" maxlength="300" value="'+esc(tagsText(p.tags))+'" placeholder="日常, 番剧, 游戏"></div>'
      +'<div class="field"><label>正文（Markdown，可拖拽/粘贴图片和视频）</label><div class="toolbar">'
      +'<button type="button" data-md="heading">标题</button><button type="button" data-md="bold">加粗</button><button type="button" data-md="italic">斜体</button>'
      +'<button type="button" data-md="strike">删除线</button><button type="button" data-md="br">换行&lt;br/&gt;</button>'
      +'<button type="button" data-md="quote">引用</button><button type="button" data-md="list">列表</button><button type="button" data-md="olist">有序列表</button>'
      +'<button type="button" data-md="forumimg">论坛图片[img]</button><button type="button" data-md="hide">隐藏内容</button><button type="button" data-md="code">代码块</button><button type="button" data-md="table">表格</button>'
      +'<button type="button" data-md="hr">分割线</button><button type="button" data-md="link">链接</button>'
      +'<button type="button" id="insert-image">插入图片</button><button type="button" id="insert-video">插入视频</button><button type="button" id="insert-audio">插入音乐</button><button type="button" id="insert-file">插入文件</button><button type="button" id="insert-web">插入网页</button><button type="button" id="insert-friend">插入友情链接</button>'
      +'<button type="button" id="color-picker">🎨 颜色</button><button type="button" id="symbol-picker">😊 符号</button>'
      +'<button type="button" id="toggle-split">分屏预览</button><button type="button" id="toggle-full">全屏编辑</button></div>'
      +'<div class="editor-wrap" id="editor-wrap"><textarea name="content" rows="18" maxlength="100000" placeholder="## 从这里开始写（把图片或视频拖进来就能上传插入，粘贴截图也可以）">'+esc(p.content)+'</textarea>'
      +'<div class="preview prose" id="preview-box" hidden></div></div>'
      +'<div class="editor-status"><span id="word-count"></span><span id="autosave-state">本地自动保存已开启</span></div>'
      +'<details class="syntax-cheat"><summary>语法说明（点开看例子）</summary>'
      +'<div>换行：<code>第一行&lt;br/&gt;第二行</code>（直接回车也换行，空一行分段，连续空格会保留）<br>'
      +'加粗：<code>**文字**</code>　斜体：<code>*文字*</code>　删除线：<code>~~文字~~</code><br>'
      +'标题：<code>## 小标题</code>　引用：<code>&gt; 引用文字</code><br>'
      +'列表：<code>- 列表项</code>　有序列表：<code>1. 第一项</code><br>'
      +'行内代码：<code>\u0060code\u0060</code>　代码块：三行反引号包住代码<br>'
      +'链接：<code>[文字](https://example.com)</code><br>'
      +'图片：<code>![说明](图片链接)</code>　论坛图片：<code>[img]图片链接[/img]</code>，限宽一半：<code>[img=50%]图片链接[/img]</code>（10-100，可多张、插在文字中间）<br>'
      +'表格：<code>| 列一 | 列二 |</code> 下一行 <code>| --- | --- |</code> 再写内容行<br>'
      +'隐藏内容（回复解锁）：<code>[hide]秘密内容[/hide]</code>，带提示：<code>[hide=下载链接在里面]链接…[/hide]</code><br>'
      +'文字颜色：<code>[color=red]红字[/color]</code> <code>[color=#ff6b9d]粉字[/color]</code>　背景色：<code>[bg=yellow]黄底文字[/bg]</code>（也可点工具栏 🎨 颜色选色）<br>'
      +'内嵌网页：<code>[web]https://example.com[/web]</code>，定高度：<code>[web=600]https://example.com[/web]</code>（也可写 <code>[iframe]链接[/iframe]</code>，点工具栏「插入网页」更方便）<br>'
      +'友情链接卡片：<code>[friend]名称|https://example.com|描述|图标链接[/friend]</code>（描述和图标可留空，点工具栏「插入友情链接」更方便）<br>'
      +'论坛 BBCode：<code>[b]加粗[/b] [i]斜体[/i] [u]下划线[/u] [s]删除线[/s] [size=大]大字[/size] [center]居中[/center] [quote]引用[/quote] [code]代码[/code] [url=https://example.com]链接文字[/url]</code><br>'
      +'公告、作者简介、关于页同样支持以上语法。</div></details>'
      +'<div class="upload-list" id="editor-progress"></div></div>'
      +'<div class="two-col"><div class="field"><label>状态</label><select name="status"><option value="draft" '+(p.status==='draft'?'selected':'')+'>草稿</option><option value="published" '+(p.status==='published'?'selected':'')+'>发布</option></select></div>'
      +'<div class="field"><label>置顶</label><select name="pinned"><option value="0" '+(!p.pinned?'selected':'')+'>否</option><option value="1" '+(p.pinned?'selected':'')+'>是</option></select></div></div>'
      +'<div class="field"><label style="display:flex;gap:8px;align-items:center;cursor:pointer"><input type="checkbox" name="refresh_published_at" checked style="width:20px;height:20px;flex:none"> 保存时把发布时间更新为现在</label></div>'
      +'<div class="row-actions"><button class="btn" type="submit">保存文章</button><button class="btn secondary" id="preview" type="button">预览 Markdown</button></div></form></div>');
    var form=document.getElementById('post-form');
    var area=form.content;
    function refreshCoverPreview(){
      var box=document.getElementById('cover-preview');
      var value=form.cover_url.value.trim();
      box.innerHTML=value?'<img src="'+esc(value)+'" alt="封面预览">':'<img src="/media/hero-default.jpg" alt="默认封面预览"><span class="cover-preview-label">默认封面</span>';
    }
    form.cover_url.addEventListener('input',refreshCoverPreview);
    if(state.pendingCover){form.cover_url.value=state.pendingCover;state.pendingCover='';refreshCoverPreview();}
    document.getElementById('cover-upload-btn').addEventListener('click',function(){document.getElementById('cover-file').click();});
    document.getElementById('cover-file').addEventListener('change',async function(event){
      var files=Array.prototype.slice.call(event.target.files||[]);event.target.value='';
      if(!files.length)return;
      var uploaded=await uploadFiles(files.slice(0,1),document.getElementById('cover-progress'));
      if(uploaded.length){form.cover_url.value=uploaded[0].url;refreshCoverPreview();markDirty();}
    });
    document.getElementById('cover-pick-btn').addEventListener('click',function(){
      openMediaPicker(function(media){form.cover_url.value=media.url;refreshCoverPreview();markDirty();},'image');
    });
    form.querySelectorAll('[data-md]').forEach(function(button){button.addEventListener('click',function(){
      var snippets={heading:'\n## 小标题\n',bold:'**加粗文字**',italic:'*斜体文字*',strike:'~~删除线文字~~',br:'<br/>',quote:'\n> 引用文字\n',list:'\n- 列表项一\n- 列表项二\n',olist:'\n1. 第一项\n2. 第二项\n',forumimg:'[img]https://example.com/image.jpg[/img]',hide:'\n[hide]回复后才能看到的内容[/hide]\n',
        code:'\n\u0060\u0060\u0060js\n// 代码\n\u0060\u0060\u0060\n',link:'[链接文字](https://example.com)',hr:'\n---\n',
        table:'\n| 列一 | 列二 | 列三 |\n| --- | --- | --- |\n| 内容 | 内容 | 内容 |\n',emoji:'🌸 ✨ '};
      insertAtCursor(area,snippets[button.dataset.md]||'');
    });});
    document.getElementById('insert-image').addEventListener('click',function(){openInsertDialog('image',area);});
    document.getElementById('insert-video').addEventListener('click',function(){openInsertDialog('video',area);});
    document.getElementById('insert-audio').addEventListener('click',function(){openInsertDialog('audio',area);});
    document.getElementById('insert-file').addEventListener('click',function(){openInsertDialog('file',area);});
    document.getElementById('insert-web').addEventListener('click',function(){openWebDialog(area);});
    document.getElementById('insert-friend').addEventListener('click',function(){openFriendDialog(area);});
    document.getElementById('color-picker').addEventListener('click',function(){openColorPicker(area);});
    document.getElementById('symbol-picker').addEventListener('click',function(){openSymbolPicker(area);});
    var split=false,previewTimer=null;
    async function refreshPreview(){
      try{
        var data=await api('/api/admin/markdown-preview',{method:'POST',body:{content:area.value}});
        var box=document.getElementById('preview-box');box.innerHTML=data.html||'<p>暂无内容</p>';
      }catch(e){toast(e.message);}
    }
    document.getElementById('toggle-split').addEventListener('click',function(){
      split=!split;
      document.getElementById('editor-wrap').classList.toggle('split',split);
      document.getElementById('preview-box').hidden=!split;
      this.textContent=split?'关闭分屏':'分屏预览';
      if(split)refreshPreview();
    });
    document.getElementById('preview').addEventListener('click',async function(){
      var box=document.getElementById('preview-box');box.hidden=false;await refreshPreview();
      box.scrollIntoView({behavior:'smooth',block:'nearest'});
    });
    document.getElementById('toggle-full').addEventListener('click',function(){
      var shellEl=document.getElementById('editor-shell');
      var panel=document.getElementById('admin-panel');
      var target=panel||shellEl;
      if(document.fullscreenElement)document.exitFullscreen();
      else if(target.requestFullscreen)target.requestFullscreen().catch(function(){target.classList.toggle('editor-full');});
      else target.classList.toggle('editor-full');
    });
    function updateCount(){
      var count=area.value.replace(/\s/g,'').length;
      document.getElementById('word-count').textContent='正文约 '+count+' 字';
    }
    var saveTimer=null;
    function collectDraft(){
      return {title:form.title.value,slug:form.slug.value,summary:form.summary.value,content:area.value,
        cover_url:form.cover_url.value,category_id:form.category_id.value,
        tags:form.tags.value,status:form.status.value,pinned:form.pinned.value,saved_at:Date.now()};
    }
    function markDirty(){
      updateCount();
      if(split){clearTimeout(previewTimer);previewTimer=setTimeout(refreshPreview,500);}
      clearTimeout(saveTimer);
      saveTimer=setTimeout(function(){
        try{localStorage.setItem(draftKey,JSON.stringify(collectDraft()));
          document.getElementById('autosave-state').textContent='草稿已自动保存到本地 '+new Date().toLocaleTimeString();
        }catch(e){}
      },600);
    }
    form.addEventListener('input',markDirty);
    updateCount();
    try{
      var saved=JSON.parse(localStorage.getItem(draftKey)||'null');
      if(saved&&saved.content&&saved.content!==p.content){
        var banner=document.getElementById('draft-banner');banner.hidden=false;
        document.getElementById('draft-restore').addEventListener('click',function(){
          form.title.value=saved.title||form.title.value;form.slug.value=saved.slug||'';
          form.summary.value=saved.summary||'';area.value=saved.content||'';
          form.cover_url.value=saved.cover_url||'';
          form.category_id.value=saved.category_id||'';form.tags.value=saved.tags||'';
          form.status.value=saved.status||'draft';form.pinned.value=saved.pinned||'0';
          banner.hidden=true;refreshCoverPreview();updateCount();toast('草稿已恢复');
        });
        document.getElementById('draft-discard').addEventListener('click',function(){
          localStorage.removeItem(draftKey);banner.hidden=true;
        });
      }
    }catch(e){}
    ['dragenter','dragover'].forEach(function(name){area.addEventListener(name,function(event){event.preventDefault();area.classList.add('drag-over');});});
    ['dragleave','drop'].forEach(function(name){area.addEventListener(name,function(event){event.preventDefault();area.classList.remove('drag-over');});});
    area.addEventListener('drop',async function(event){
      var files=Array.prototype.slice.call(event.dataTransfer.files||[]);
      if(!files.length)return;
      var uploaded=await uploadFiles(files,document.getElementById('editor-progress'));
      uploaded.forEach(function(media){insertAtCursor(area,markdownForMedia(media));});
    });
    area.addEventListener('paste',async function(event){
      var items=Array.prototype.slice.call((event.clipboardData&&event.clipboardData.items)||[]);
      var files=items.filter(function(item){return item.kind==='file';}).map(function(item){return item.getAsFile();}).filter(Boolean);
      if(!files.length)return;
      event.preventDefault();
      var uploaded=await uploadFiles(files,document.getElementById('editor-progress'));
      uploaded.forEach(function(media){insertAtCursor(area,markdownForMedia(media));});
    });
    if(state.pendingInsert){insertAtCursor(area,state.pendingInsert);state.pendingInsert='';}
    form.addEventListener('submit',async function(event){
      event.preventDefault();
      var payload={title:form.title.value,slug:form.slug.value,summary:form.summary.value,content:area.value,
        cover:form.cover_url.value.trim(),category_id:form.category_id.value||null,
        tags:form.tags.value,status:form.status.value,pinned:Number(form.pinned.value),refresh_published_at:!!(form.refresh_published_at&&form.refresh_published_at.checked)};
      try{
        if(p.id)await api('/api/admin/posts/'+p.id,{method:'PUT',body:payload});
        else await api('/api/admin/posts',{method:'POST',body:payload});
        try{localStorage.removeItem(draftKey);}catch(e){}
        toast('文章已保存');state.editingPost=null;state.view='posts';loadView();
      }catch(e){toast(e.message);}
    });
  }
  function renderCategories(){
    var c=state.editingCategory||{name:'',slug:'',description:''};
    shell('<h1>分类管理</h1><form id="category-form"><div class="two-col">'
      +'<div class="field"><label>分类名</label><input name="name" maxlength="60" required value="'+esc(c.name)+'"></div>'
      +'<div class="field"><label>slug（可留空）</label><input name="slug" maxlength="80" value="'+esc(c.slug)+'"></div></div>'
      +'<div class="field"><label>描述</label><input name="description" maxlength="300" value="'+esc(c.description)+'"></div>'
      +'<button class="btn" type="submit">'+(c.id?'保存分类':'新建分类')+'</button></form>'
      +(state.categories.length?'<div class="admin-list">'+state.categories.map(function(item){
        return '<div class="admin-item"><div class="admin-item-title">'+esc(item.name)+'</div>'+(item.description?'<div class="admin-item-sub">'+esc(item.description)+'</div>':'')
          +'<div class="admin-tags"><span class="admin-tag plain">'+esc(item.slug)+'</span><span class="admin-tag">'+item.posts_count+' 篇文章</span></div>'
          +'<div class="admin-item-actions"><button class="btn secondary" data-cat-edit="'+item.id+'" type="button">编辑</button><button class="btn danger" data-cat-delete="'+item.id+'" type="button">删除</button></div></div>';
      }).join('')+'</div>':'<p style="color:var(--muted)">还没有分类。</p>'));
    document.getElementById('category-form').addEventListener('submit',async function(event){
      event.preventDefault();var form=event.target;
      var payload={name:form.name.value,slug:form.slug.value,description:form.description.value};
      try{
        if(c.id)await api('/api/admin/categories/'+c.id,{method:'PUT',body:payload});
        else await api('/api/admin/categories',{method:'POST',body:payload});
        state.editingCategory=null;toast('分类已保存');loadView();
      }catch(e){toast(e.message);}
    });
    app.querySelectorAll('[data-cat-edit]').forEach(function(button){button.addEventListener('click',function(){
      state.editingCategory=state.categories.find(function(item){return String(item.id)===button.dataset.catEdit;});renderCategories();
    });});
    app.querySelectorAll('[data-cat-delete]').forEach(function(button){button.addEventListener('click',async function(){
      if(!confirm('删除分类后，文章会变成未分类。确定吗？'))return;
      await api('/api/admin/categories/'+button.dataset.catDelete,{method:'DELETE'});toast('分类已删除');loadView();
    });});
  }
  function renderComments(){
    shell('<h1>评论管理</h1>'+(state.comments.length?'<div class="admin-list">'+state.comments.map(function(c){
      return '<div class="admin-item"><div class="admin-item-title">'+esc(c.author_name)+'</div><div class="admin-item-body">'+esc(c.content)+'</div>'
        +'<div class="admin-tags"><span class="admin-tag plain">'+esc(c.post_title)+'</span><span class="admin-tag">'+(c.status==='approved'?'显示中':'已隐藏')+'</span><span class="admin-tag plain">'+esc(fmt(c.created_at))+'</span></div>'
        +'<div class="admin-item-actions"><button class="btn secondary" data-comment-toggle="'+c.id+'" data-status="'+c.status+'" type="button">'+(c.status==='approved'?'隐藏':'恢复')+'</button><button class="btn danger" data-comment-delete="'+c.id+'" type="button">删除</button></div></div>';
    }).join('')+'</div>':'<div class="empty"><h2>还没有评论</h2></div>'));
    app.querySelectorAll('[data-comment-toggle]').forEach(function(button){button.addEventListener('click',async function(){
      await api('/api/admin/comments/'+button.dataset.commentToggle,{method:'PATCH',body:{status:button.dataset.status==='approved'?'hidden':'approved'}});loadView();
    });});
    app.querySelectorAll('[data-comment-delete]').forEach(function(button){button.addEventListener('click',async function(){
      if(!confirm('确定删除这条评论吗？'))return;
      await api('/api/admin/comments/'+button.dataset.commentDelete,{method:'DELETE'});toast('评论已删除');loadView();
    });});
  }
  function imageFieldHtml(name,label,value){
    return '<div class="field"><label>'+label+'</label><input name="'+name+'" maxlength="1000" value="'+esc(value||'')+'" placeholder="/media/... 或 https://...">'
      +'<div class="row-actions" style="margin-top:8px"><button class="btn secondary small" type="button" data-upload-for="'+name+'">上传图片</button>'
      +'<button class="btn secondary small" type="button" data-pick-for="'+name+'">素材库</button>'
      +'<input type="file" hidden accept="image/jpeg,image/png,image/webp,image/gif,image/avif" data-file-for="'+name+'"></div>'
      +(value?'<div class="cover-preview" style="margin-top:10px"><img src="'+esc(value)+'" alt="'+label+'预览"></div>':'')
      +'</div>';
  }

  var DEFAULT_TRACKS=[
    {title:'SoundHelix Song 1',artist:'SoundHelix',url:'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-1.mp3',cover:'',hidden:false},
    {title:'SoundHelix Song 2',artist:'SoundHelix',url:'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-2.mp3',cover:'',hidden:false},
    {title:'SoundHelix Song 3',artist:'SoundHelix',url:'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-3.mp3',cover:'',hidden:false},
    {title:'Carefree',artist:'Kevin MacLeod',url:'https://incompetech.com/music/royalty-free/mp3-royaltyfree/Carefree.mp3',cover:'',hidden:false},
    {title:'Wallpaper',artist:'Kevin MacLeod',url:'https://incompetech.com/music/royalty-free/mp3-royaltyfree/Wallpaper.mp3',cover:'',hidden:false}
  ];
  function parseTracksAdmin(raw){
    var text=String(raw||'').trim();
    if(!text)return DEFAULT_TRACKS.map(function(t){return Object.assign({},t);});
    if(text.charAt(0)==='['){
      try{
        var parsed=JSON.parse(text);
        if(Array.isArray(parsed))return parsed.map(function(item){
          item=item||{};
          var title=String(item.title||''),artist=String(item.artist||'');
          if(!title&&item.name){var at=String(item.name).lastIndexOf(' · ');if(at>0){title=String(item.name).slice(0,at);artist=artist||String(item.name).slice(at+3);}else title=String(item.name);}
          return {title:title,artist:artist,url:String(item.url||''),cover:String(item.cover||''),hidden:!!item.hidden};
        });
      }catch(e){}
      return DEFAULT_TRACKS.map(function(t){return Object.assign({},t);});
    }
    var tracks=[];
    text.split(/\r?\n/).forEach(function(line){
      var row=line.trim();if(!row)return;
      var sep=row.indexOf('|');if(sep<0)return;
      var name=row.slice(0,sep).trim(),at=name.lastIndexOf(' · ');
      tracks.push({title:at>0?name.slice(0,at):name,artist:at>0?name.slice(at+3):'',url:row.slice(sep+1).trim(),cover:'',hidden:false});
    });
    return tracks.length?tracks:DEFAULT_TRACKS.map(function(t){return Object.assign({},t);});
  }
  function initPlaylistEditor(form,raw){
    var tracks=parseTracksAdmin(raw);
    var listEl=form.querySelector('#track-list');
    var progressEl=form.querySelector('#playlist-progress');
    function coverSrc(track){return track.cover||(state.settings&&state.settings.avatar_url)||'/media/fYo5pOTKdd8ZvjUi2KaW7Q.png';}
    function draw(){
      if(!tracks.length){listEl.innerHTML='<p style="color:var(--muted);margin:4px 0">歌单是空的，前台不会显示播放器。点下面「添加歌曲」加一首。</p>';return;}
      listEl.innerHTML=tracks.map(function(track,i){
        return '<div class="track-card'+(track.hidden?' is-hidden':'')+'" data-track="'+i+'">'
          +'<div class="track-head"><img class="track-cover-preview" src="'+esc(coverSrc(track))+'" alt="">'
          +'<div class="track-head-main"><strong>'+esc(track.title||'未命名歌曲')+(track.hidden?'<span class="track-hidden-badge">已隐藏</span>':'')+'</strong><span>'+esc(track.artist||'未填歌手')+' · 第 '+(i+1)+' 首</span></div>'
          +'<div class="track-actions">'
          +'<button type="button" data-act="up" '+(i===0?'disabled':'')+' title="上移">↑ 上移</button>'
          +'<button type="button" data-act="down" '+(i===tracks.length-1?'disabled':'')+' title="下移">↓ 下移</button>'
          +'<button type="button" data-act="hide" class="'+(track.hidden?'on':'')+'">'+(track.hidden?'显示':'隐藏')+'</button>'
          +'<button type="button" data-act="delete" class="danger">删除</button></div></div>'
          +'<div class="track-fields">'
          +'<div class="field"><label>歌名</label><input data-f="title" maxlength="80" value="'+esc(track.title)+'" placeholder="歌名"></div>'
          +'<div class="field"><label>歌手</label><input data-f="artist" maxlength="60" value="'+esc(track.artist)+'" placeholder="歌手（可留空）"></div>'
          +'<div class="field wide"><label>封面图（不填用网站 LOGO）</label><div class="track-url-row"><input data-f="cover" maxlength="1000" value="'+esc(track.cover)+'" placeholder="/media/... 或 https://..."><button class="btn secondary small" type="button" data-act="cover-upload">上传图片</button><button class="btn secondary small" type="button" data-act="cover-pick">素材库</button><input type="file" hidden accept="image/jpeg,image/png,image/webp,image/gif,image/avif" data-file="cover"></div></div>'
          +'<div class="field wide"><label>音乐链接</label><div class="track-url-row"><input data-f="url" maxlength="1000" value="'+esc(track.url)+'" placeholder="/media/... 或 https://.../song.mp3"><button class="btn secondary small" type="button" data-act="audio-upload">上传音乐</button><button class="btn secondary small" type="button" data-act="audio-pick">素材库</button><input type="file" hidden accept="audio/mpeg,audio/ogg,audio/wav,.mp3,.ogg,.wav" data-file="audio"></div></div>'
          +'</div></div>';
      }).join('');
    }
    function cardIndex(el){var card=el.closest('[data-track]');return card?Number(card.dataset.track):-1;}
    listEl.addEventListener('input',function(event){
      var input=event.target;if(!input.dataset||!input.dataset.f)return;
      var i=cardIndex(input);if(i<0)return;
      tracks[i][input.dataset.f]=input.value;
      var card=input.closest('[data-track]');
      if(input.dataset.f==='cover'){var img=card.querySelector('.track-cover-preview');if(img)img.src=coverSrc(tracks[i]);}
      if(input.dataset.f==='title'||input.dataset.f==='artist'){
        var strong=card.querySelector('.track-head-main strong');
        if(strong)strong.childNodes[0].textContent=tracks[i].title||'未命名歌曲';
        var sub=card.querySelector('.track-head-main span:not(.track-hidden-badge)');
        if(sub)sub.textContent=(tracks[i].artist||'未填歌手')+' · 第 '+(i+1)+' 首';
      }
    });
    listEl.addEventListener('click',function(event){
      var button=event.target.closest('[data-act]');if(!button||button.disabled)return;
      var i=cardIndex(button);if(i<0)return;
      var act=button.dataset.act;
      if(act==='up'&&i>0){var t=tracks[i-1];tracks[i-1]=tracks[i];tracks[i]=t;draw();}
      else if(act==='down'&&i<tracks.length-1){var t2=tracks[i+1];tracks[i+1]=tracks[i];tracks[i]=t2;draw();}
      else if(act==='hide'){tracks[i].hidden=!tracks[i].hidden;draw();toast(tracks[i].hidden?'已隐藏，保存后前台不显示这首':'已显示，记得保存设置');}
      else if(act==='delete'){if(confirm('删除「'+(tracks[i].title||'未命名歌曲')+'」吗？保存设置后生效。')){tracks.splice(i,1);draw();}}
      else if(act==='cover-upload'||act==='audio-upload'){
        var kind=act==='cover-upload'?'cover':'audio';
        button.closest('[data-track]').querySelector('[data-file="'+kind+'"]').click();
      }
      else if(act==='cover-pick'){openMediaPicker(function(media){tracks[i].cover=media.url;draw();toast('已选封面，记得保存设置');},'image');}
      else if(act==='audio-pick'){openMediaPicker(function(media){tracks[i].url=media.url;if(!tracks[i].title)tracks[i].title=String(media.filename||'').replace(/\.[^.]+$/,'');draw();toast('已选音乐，记得保存设置');},'audio');}
    });
    listEl.addEventListener('change',async function(event){
      var input=event.target;if(!input.dataset||!input.dataset.file)return;
      var i=cardIndex(input);var files=Array.prototype.slice.call(input.files||[]);input.value='';
      if(i<0||!files.length)return;
      var uploaded=await uploadFiles(files.slice(0,1),progressEl);
      if(!uploaded.length)return;
      if(input.dataset.file==='cover')tracks[i].cover=uploaded[0].url;
      else{tracks[i].url=uploaded[0].url;if(!tracks[i].title)tracks[i].title=String(uploaded[0].filename||files[0].name).replace(/\.[^.]+$/,'');}
      draw();toast('上传成功，记得保存设置');
    });
    form.querySelector('#track-add').addEventListener('click',function(){
      if(tracks.length>=50){toast('歌单最多 50 首');return;}
      tracks.push({title:'',artist:'',url:'',cover:'',hidden:false});draw();
      var cards=listEl.querySelectorAll('[data-track]');
      var last=cards[cards.length-1];
      if(last){last.scrollIntoView({behavior:'smooth',block:'center'});var titleInput=last.querySelector('[data-f="title"]');if(titleInput)titleInput.focus();}
    });
    draw();
    return {
      collect:function(){
        var out=[];
        for(var i=0;i<tracks.length;i++){
          var t={title:tracks[i].title.trim(),artist:tracks[i].artist.trim(),url:tracks[i].url.trim(),cover:tracks[i].cover.trim(),hidden:!!tracks[i].hidden};
          if(!t.title&&!t.artist&&!t.url&&!t.cover)continue;
          if(!t.title)throw new Error('第 '+(i+1)+' 首没填歌名');
          if(!/^(\/media\/|https?:\/\/)/.test(t.url))throw new Error('「'+t.title+'」音乐链接不正确：上传音乐、从素材库选，或填 http/https 直链');
          if(t.cover&&!/^(\/media\/|https?:\/\/)/.test(t.cover))throw new Error('「'+t.title+'」封面图链接不正确');
          out.push(t);
        }
        return JSON.stringify(out);
      }
    };
  }
  function parseFriendsAdmin(raw){
    var text=String(raw||'').trim();
    if(!text)return [];
    if(text.charAt(0)==='['){
      try{
        var parsed=JSON.parse(text);
        if(Array.isArray(parsed))return parsed.map(function(f){
          return {name:String(f.name||''),url:String(f.url||''),desc:String(f.desc||''),icon:String(f.icon||''),hidden:!!f.hidden};
        });
      }catch(e){}
      return [];
    }
    var friends=[];
    text.split(/\r?\n/).forEach(function(line){
      var row=line.trim();if(!row)return;
      var parts=row.split('|').map(function(part){return part.trim();});
      if(parts.length>=2)friends.push({name:parts[0],url:parts[1],desc:parts[2]||'',icon:parts[3]||'',hidden:false});
      else if(/^https?:\/\//.test(row))friends.push({name:row.replace(/^https?:\/\//,'').split('/')[0],url:row,desc:'',icon:'',hidden:false});
    });
    return friends;
  }
  function initFriendEditor(form,raw){
    var friends=parseFriendsAdmin(raw);
    var listEl=form.querySelector('#friend-list');
    var progressEl=form.querySelector('#friend-progress');
    function draw(){
      if(!friends.length){listEl.innerHTML='<p style="color:var(--muted);margin:4px 0">还没有友链。点下面「添加友链」加一条，保存后显示在友链页。</p>';return;}
      listEl.innerHTML=friends.map(function(friend,i){
        var icon=friend.icon?'<img class="track-cover-preview" src="'+esc(friend.icon)+'" alt="">':'<span class="track-cover-preview" style="display:grid;place-items:center;font-weight:900;font-size:20px;background:linear-gradient(135deg,var(--pink2),var(--purple));color:#fff">'+esc((friend.name||'友').slice(0,1))+'</span>';
        return '<div class="track-card'+(friend.hidden?' is-hidden':'')+'" data-friend="'+i+'">'
          +'<div class="track-head">'+icon
          +'<div class="track-head-main"><strong>'+esc(friend.name||'未命名友链')+(friend.hidden?'<span class="track-hidden-badge">已隐藏</span>':'')+'</strong><span>'+esc(friend.url||'未填链接')+' · 第 '+(i+1)+' 条</span></div>'
          +'<div class="track-actions">'
          +'<button type="button" data-act="up" '+(i===0?'disabled':'')+' title="上移">↑ 上移</button>'
          +'<button type="button" data-act="down" '+(i===friends.length-1?'disabled':'')+' title="下移">↓ 下移</button>'
          +'<button type="button" data-act="hide" class="'+(friend.hidden?'on':'')+'">'+(friend.hidden?'显示':'隐藏')+'</button>'
          +'<button type="button" data-act="delete" class="danger">删除</button></div></div>'
          +'<div class="track-fields">'
          +'<div class="field"><label>名称</label><input data-f="name" maxlength="60" value="'+esc(friend.name)+'" placeholder="朋友的博客"></div>'
          +'<div class="field"><label>链接</label><input data-f="url" maxlength="1000" value="'+esc(friend.url)+'" placeholder="https://example.com"></div>'
          +'<div class="field wide"><label>描述（支持 [color=red]彩色字[/color] 等语法）</label><input data-f="desc" maxlength="300" value="'+esc(friend.desc)+'" placeholder="一个很有趣的站点"></div>'
          +'<div class="field wide"><label>图标 / 头像（不填显示名称首字）</label><div class="track-url-row"><input data-f="icon" maxlength="1000" value="'+esc(friend.icon)+'" placeholder="/media/... 或 https://..."><button class="btn secondary small" type="button" data-act="icon-upload">上传图片</button><button class="btn secondary small" type="button" data-act="icon-pick">素材库</button><input type="file" hidden accept="image/jpeg,image/png,image/webp,image/gif,image/avif" data-file="icon"></div></div>'
          +'</div></div>';
      }).join('');
    }
    function cardIndex(el){var card=el.closest('[data-friend]');return card?Number(card.dataset.friend):-1;}
    listEl.addEventListener('input',function(event){
      var input=event.target;if(!input.dataset||!input.dataset.f)return;
      var i=cardIndex(input);if(i<0)return;
      friends[i][input.dataset.f]=input.value;
      var card=input.closest('[data-friend]');
      if(input.dataset.f==='name'){
        var strong=card.querySelector('.track-head-main strong');
        if(strong)strong.childNodes[0].textContent=friends[i].name||'未命名友链';
      }
      if(input.dataset.f==='url'){
        var sub=card.querySelector('.track-head-main span:not(.track-hidden-badge)');
        if(sub)sub.textContent=(friends[i].url||'未填链接')+' · 第 '+(i+1)+' 条';
      }
      if(input.dataset.f==='icon'){
        var img=card.querySelector('img.track-cover-preview');
        if(img&&friends[i].icon)img.src=friends[i].icon;
      }
    });
    listEl.addEventListener('click',function(event){
      var button=event.target.closest('[data-act]');if(!button||button.disabled)return;
      var i=cardIndex(button);if(i<0)return;
      var act=button.dataset.act;
      if(act==='up'&&i>0){var t=friends[i-1];friends[i-1]=friends[i];friends[i]=t;draw();}
      else if(act==='down'&&i<friends.length-1){var t2=friends[i+1];friends[i+1]=friends[i];friends[i]=t2;draw();}
      else if(act==='hide'){friends[i].hidden=!friends[i].hidden;draw();toast(friends[i].hidden?'已隐藏，保存后友链页不显示这条':'已显示，记得保存设置');}
      else if(act==='delete'){if(confirm('删除友链「'+(friends[i].name||'未命名友链')+'」吗？保存设置后生效。')){friends.splice(i,1);draw();}}
      else if(act==='icon-upload'){button.closest('[data-friend]').querySelector('[data-file="icon"]').click();}
      else if(act==='icon-pick'){openMediaPicker(function(media){friends[i].icon=media.url;draw();toast('已选图标，记得保存设置');},'image');}
    });
    listEl.addEventListener('change',async function(event){
      var input=event.target;if(!input.dataset||!input.dataset.file)return;
      var i=cardIndex(input);var files=Array.prototype.slice.call(input.files||[]);input.value='';
      if(i<0||!files.length)return;
      var uploaded=await uploadFiles(files.slice(0,1),progressEl);
      if(!uploaded.length)return;
      friends[i].icon=uploaded[0].url;draw();toast('上传成功，记得保存设置');
    });
    form.querySelector('#friend-add').addEventListener('click',function(){
      if(friends.length>=60){toast('友情链接最多 60 条');return;}
      friends.push({name:'',url:'',desc:'',icon:'',hidden:false});draw();
      var cards=listEl.querySelectorAll('[data-friend]');
      var last=cards[cards.length-1];
      if(last){last.scrollIntoView({behavior:'smooth',block:'center'});var nameInput=last.querySelector('[data-f="name"]');if(nameInput)nameInput.focus();}
    });
    draw();
    return {
      collect:function(){
        var out=[];
        for(var i=0;i<friends.length;i++){
          var f={name:friends[i].name.trim(),url:friends[i].url.trim(),desc:friends[i].desc.trim(),icon:friends[i].icon.trim(),hidden:!!friends[i].hidden};
          if(!f.name&&!f.url&&!f.desc&&!f.icon)continue;
          if(!f.name)throw new Error('第 '+(i+1)+' 条友链没填名称');
          if(!/^https?:\/\//.test(f.url))throw new Error('「'+f.name+'」链接不正确，要以 http:// 或 https:// 开头');
          if(f.icon&&!/^(\/media\/|https?:\/\/)/.test(f.icon))throw new Error('「'+f.name+'」图标链接不正确');
          out.push(f);
        }
        return JSON.stringify(out);
      }
    };
  }
  function renderSettings(){
    var s=state.settings;
    shell('<h1>站点设置</h1><form id="settings-form">'
      +'<div class="two-col"><div class="field"><label>博客名称</label><input name="site_title" maxlength="60" value="'+esc(s.site_title)+'"></div>'
      +'<div class="field"><label>作者名</label><input name="author_name" maxlength="60" value="'+esc(s.author_name)+'"></div></div>'
      +'<div class="field"><label>前端模板（换整站布局：首页排版、卡片样式，保存后生效，点选可先预览）</label><input type="hidden" name="template" value="'+esc(s.template||'classic')+'"><div class="template-grid" id="template-grid">'
      +[['classic','樱花经典','大图 Hero + 作者侧栏 + 文章卡片','tpl-classic'],['magazine','卡片杂志','矮横幅 + 作者横条 + 大图网格卡片','tpl-magazine'],['minimal','简约清新','窄版单栏 + 纯文字列表，大量留白','tpl-minimal'],['immersive','星空沉浸','全屏 Hero + 毛玻璃卡片，深色沉浸','tpl-immersive']].map(function(t){
        return '<button type="button" class="template-option'+((s.template||'classic')===t[0]?' active':'')+'" data-template-option="'+t[0]+'"><span class="tpl-sketch '+t[3]+'" aria-hidden="true"><i class="sk-hero"></i><i class="sk-a"></i><i class="sk-b"></i><i class="sk-c"></i><i class="sk-d"></i></span><span class="tpl-text"><strong>'+t[1]+'</strong><span>'+t[2]+'</span></span><span class="theme-check">✓</span></button>';
      }).join('')
      +'</div></div>'
      +'<div class="field"><label>网站配色（只换颜色不换布局，保存后前台整站换色，点选可先预览）</label><input type="hidden" name="theme" value="'+esc(s.theme||'sakura')+'"><div class="theme-grid" id="theme-grid">'
      +[['sakura','樱花粉','linear-gradient(135deg,#f7a8c4,#ec6f9e 55%,#9b7ede)','默认粉色'],['ocean','天空蓝','linear-gradient(135deg,#7cc3ee,#2f8fd6 55%,#4f7fe0)','清爽蓝色'],['mint','薄荷绿','linear-gradient(135deg,#6fd3ae,#1fae7d 55%,#2bb3a3)','清新绿色'],['grape','葡萄紫','linear-gradient(135deg,#b79af0,#8b5cf6 55%,#c05cd6)','梦幻紫色'],['sunset','暖橙','linear-gradient(135deg,#ffb27a,#f0732f 55%,#e84e7a)','温暖橙色'],['starry','星空','linear-gradient(135deg,#67e8f9,#8f9bff 45%,#c084fc)','深蓝紫星空']].map(function(t){
        return '<button type="button" class="theme-option'+((s.theme||'sakura')===t[0]?' active':'')+'" data-theme-option="'+t[0]+'"><span class="theme-dot" style="background:'+t[2]+'"></span><span><strong>'+t[1]+'</strong><span>'+t[3]+'</span></span><span class="theme-check">✓</span></button>';
      }).join('')
      +'</div></div>'
      +'<div class="field"><label>副标题（首页打字机效果）</label><input name="site_subtitle" maxlength="160" value="'+esc(s.site_subtitle)+'"></div>'
      +'<div class="two-col">'+imageFieldHtml('avatar_url','作者头像 / 网站 LOGO（顶栏、favicon、公众号卡片头像）',s.avatar_url)+imageFieldHtml('hero_image','首页背景图',s.hero_image)+'</div>'
      +'<div class="two-col"><div class="field"><label>公众号名称（文章末尾卡片）</label><input name="wechat_name" maxlength="60" value="'+esc(s.wechat_name||'')+'" placeholder="蚂蚁软件合集"></div>'
      +imageFieldHtml('wechat_qr','公众号二维码（文章末尾卡片）',s.wechat_qr)+'</div>'
      +'<div class="upload-list" id="settings-progress"></div>'
      +'<div class="field"><label>作者简介（支持换行/加粗/[img]图片等语法）</label><textarea name="author_bio" rows="3" maxlength="500">'+esc(s.author_bio)+'</textarea></div>'
      +'<div class="field"><label>公告（可留空，支持换行/加粗/[img]图片等语法）</label><textarea name="announcement" rows="3" maxlength="1000">'+esc(s.announcement)+'</textarea></div>'
      +'<div class="field"><label>社交链接（每行一条：名称|链接）</label><textarea name="social_links" rows="4" maxlength="3000" placeholder="GitHub|https://github.com/yourname">'+esc(s.social_links||'')+'</textarea></div>'
      +'<div class="field"><label>友情链接（名称/链接/描述/图标，隐藏、上下移排序，保存后友链页生效）</label><div class="track-list" id="friend-list"></div><div class="upload-list" id="friend-progress"></div><div class="row-actions" style="margin-top:12px"><button class="btn secondary" type="button" id="friend-add">＋ 添加友链</button></div></div>'
      +'<div class="field"><label>音乐播放器歌单（改歌名/歌手/封面、隐藏、上下移排序，保存后前台生效；第一首未隐藏的歌自动播放）</label><div class="track-list" id="track-list"></div><div class="upload-list" id="playlist-progress"></div><div class="row-actions" style="margin-top:12px"><button class="btn secondary" type="button" id="track-add">＋ 添加歌曲</button></div></div>'
      +'<div class="field"><label>关于页内容（Markdown）</label><textarea name="about_content" rows="10" maxlength="20000">'+esc(s.about_content)+'</textarea></div>'
      +'<button class="btn" type="submit">保存设置</button></form>'
      +'<hr style="border:0;border-top:1px solid var(--line);margin:34px 0"><h2>后台账号</h2><form id="account-form">'
      +'<div class="two-col"><div class="field"><label>账号</label><input name="username" maxlength="32" value="'+esc(state.user.username)+'"></div>'
      +'<div class="field"><label>当前密码</label><input name="current_password" type="password" required></div></div>'
      +'<div class="field"><label>新密码（不改可留空）</label><input name="new_password" type="password" minlength="8" maxlength="128"></div>'
      +'<button class="btn secondary" type="submit">更新账号</button></form>');
    var form=document.getElementById('settings-form');
    var playlistEditor=initPlaylistEditor(form,s.music_playlist||'');
    var friendEditor=initFriendEditor(form,s.friend_links||'');
    form.querySelectorAll('[data-theme-option]').forEach(function(button){button.addEventListener('click',function(){
      form.theme.value=button.dataset.themeOption;
      form.querySelectorAll('[data-theme-option]').forEach(function(b){b.classList.toggle('active',b===button);});
      document.documentElement.dataset.skin=button.dataset.themeOption;
      toast('已预览配色，记得点保存设置');
    });});
    form.querySelectorAll('[data-template-option]').forEach(function(button){button.addEventListener('click',function(){
      form.template.value=button.dataset.templateOption;
      form.querySelectorAll('[data-template-option]').forEach(function(b){b.classList.toggle('active',b===button);});
      document.documentElement.dataset.template=button.dataset.templateOption;
      toast('已预览模板，记得点保存设置');
    });});
    form.querySelectorAll('[data-upload-for]').forEach(function(button){button.addEventListener('click',function(){
      form.querySelector('[data-file-for="'+button.dataset.uploadFor+'"]').click();
    });});
    form.querySelectorAll('[data-pick-for]').forEach(function(button){button.addEventListener('click',function(){
      var target=button.dataset.pickFor;
      openMediaPicker(function(media){form[target].value=media.url;toast('已选择，记得保存设置');},'image');
    });});
    form.querySelectorAll('[data-file-for]').forEach(function(input){input.addEventListener('change',async function(){
      var files=Array.prototype.slice.call(input.files||[]);input.value='';
      if(!files.length)return;
      var uploaded=await uploadFiles(files.slice(0,1),document.getElementById('settings-progress'));
      if(uploaded.length){form[input.dataset.fileFor].value=uploaded[0].url;toast('上传成功，记得保存设置');}
    });});
    form.addEventListener('submit',async function(event){
      event.preventDefault();
      try{
        var data=await api('/api/admin/settings',{method:'PUT',body:{
          site_title:form.site_title.value,site_subtitle:form.site_subtitle.value,author_name:form.author_name.value,
          author_bio:form.author_bio.value,announcement:form.announcement.value,about_content:form.about_content.value,
          avatar_url:form.avatar_url.value,hero_image:form.hero_image.value,
          social_links:form.social_links.value,friend_links:friendEditor.collect(),
          wechat_name:form.wechat_name.value,wechat_qr:form.wechat_qr.value,
          music_playlist:playlistEditor.collect(),theme:form.theme.value,template:form.template.value}});
        state.settings=data.settings;toast('设置已保存');
      }catch(e){toast(e.message);}
    });
    document.getElementById('account-form').addEventListener('submit',async function(event){
      event.preventDefault();var accountForm=event.target;
      try{var data=await api('/api/admin/account',{method:'PUT',body:{username:accountForm.username.value,current_password:accountForm.current_password.value,new_password:accountForm.new_password.value}});state.user.username=data.username;toast('账号已更新');}catch(e){toast(e.message);}
    });
  }
  async function init(){
    try{
      var me=await api('/api/me');
      if(!me.initialized){location.href='/setup';return;}
      if(!me.user){location.href='/admin/login';return;}
      state.user=me.user;loadView();
    }catch(e){app.innerHTML='<div class="card empty"><h2>后台暂时打不开</h2><p>'+esc(e.message)+'</p></div>';}
  }
  init();
})();
`;
async function adminPage(db) {
  const settings = await getSettings(db);
  return html(layout({
    title: '后台管理', settings, path: '/admin',
    body: '<div id="admin-app"><div class="card empty"><h2>正在打开后台…</h2></div></div><script>' + ADMIN_SCRIPT + '</script>',
  }));
}

function validateCredentials(username, password) {
  const name = clampText(username, 32);
  if (!/^[A-Za-z0-9_-]{3,32}$/.test(name)) throw new HttpError(400, '账号需为 3-32 位字母、数字、下划线或短横线');
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    throw new HttpError(400, '密码长度需为 8-128 位');
  }
  return name;
}
async function setupApi(db, env, request) {
  requireSameOriginHeader(request);
  if (await adminCount(db) > 0) throw new HttpError(409, '博客已经初始化过了');
  const body = await readJson(request);
  const username = validateCredentials(body.username, body.password);
  const hashed = await hashPassword(body.password);
  const now = nowIso();
  let userId;
  try {
    const result = await db.prepare(`INSERT INTO users(username, password_hash, password_salt, password_iterations, created_at, updated_at)
      VALUES(?, ?, ?, ?, ?, ?)`).bind(username, hashed.hash, hashed.salt, hashed.iterations, now, now).run();
    userId = result.meta.last_row_id;
  } catch (_) {
    throw new HttpError(409, '博客已经初始化过了，或账号已被使用');
  }
  const siteTitle = clampText(body.site_title, 60);
  if (siteTitle) {
    await db.prepare(`INSERT INTO settings(key, value, updated_at) VALUES('site_title', ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).bind(siteTitle, now).run();
  }
  const category = await db.prepare(`INSERT INTO categories(name, slug, description, created_at, updated_at)
    VALUES('日常随笔', 'daily', '记录生活里的小事', ?, ?)`).bind(now, now).run();
  await db.prepare(`INSERT INTO posts(title, slug, summary, content, cover, category_id, tags, status, pinned, created_at, updated_at, published_at)
    VALUES(?, 'welcome', ?, ?, '', ?, ?, 'published', 1, ?, ?, ?)`)
    .bind(
      '欢迎来到我的蚂蚁小窝',
      '博客已经上线啦，这里会记录番剧、游戏和日常。',
      '## 你好呀\n\n这是博客的第一篇文章。\n\n以后我会在这里记录喜欢的番剧、游戏、日常，还有那些值得留下的小心情。\n\n> 愿每一次相遇，都像樱花落在肩头一样温柔。\n\n你可以在后台编辑或删除这篇文章，然后写下属于自己的故事。',
      category.meta.last_row_id,
      JSON.stringify(['日常', '开站']),
      now, now, now,
    ).run();
  const cookie = await createSession(db, env, request, userId);
  return json({ ok: true, username }, 201, { 'Set-Cookie': cookie });
}
async function loginApi(db, env, request) {
  requireSameOriginHeader(request);
  const body = await readJson(request);
  const username = clampText(body.username, 32);
  await rateLimitOrThrow(db, request, `login:${username.toLowerCase()}`, 10, 15 * 60);
  const user = await db.prepare('SELECT * FROM users WHERE username = ?').bind(username).first();
  if (!user || typeof body.password !== 'string') throw new HttpError(401, '账号或密码不正确');
  const hashed = await hashPassword(body.password, user.password_salt, user.password_iterations);
  if (!timingSafeEqual(hashed.hash, user.password_hash)) throw new HttpError(401, '账号或密码不正确');
  const cookie = await createSession(db, env, request, user.id);
  return json({ ok: true, username: user.username }, 200, { 'Set-Cookie': cookie });
}
async function validatePostPayload(db, body, existing = null) {
  const title = clampText(body.title, 160);
  const content = String(body.content ?? '').slice(0, 100_000);
  if (!title) throw new HttpError(400, '文章标题不能为空');
  if (!content.trim()) throw new HttpError(400, '文章正文不能为空');
  const status = body.status === 'published' ? 'published' : 'draft';
  const categoryId = body.category_id ? Number(body.category_id) : null;
  if (categoryId) {
    const category = await db.prepare('SELECT id FROM categories WHERE id = ?').bind(categoryId).first();
    if (!category) throw new HttpError(400, '所选分类不存在');
  }
  const rawCover = clampText(body.cover, 1000);
  const cover = !rawCover || rawCover.startsWith('preset:') ? '' : sanitizeUrl(rawCover);
  if (rawCover && !rawCover.startsWith('preset:') && !cover) throw new HttpError(400, '封面图片地址不正确，只支持上传后的 /media/ 地址或 http/https 链接');
  const desiredSlug = clampText(body.slug, 100) || title;
  const slug = await uniqueSlug(db, 'posts', desiredSlug, existing?.id || null);
  return {
    title, slug, summary: clampText(body.summary, 500), content, cover,
    category_id: categoryId, tags: JSON.stringify(parseTags(body.tags)),
    status, pinned: body.pinned ? 1 : 0,
  };
}
function buildStorage(byKind, counts) {
  const total = 1024 * 1024 * 1024; // KV 免费额度 1GB
  const kinds = {};
  let used = 0;
  for (const row of byKind || []) {
    kinds[row.kind] = { count: Number(row.count || 0), bytes: Number(row.bytes || 0) };
    used += Number(row.bytes || 0);
  }
  const free = Math.max(0, total - used);
  const img = kinds.image || { count: 0, bytes: 0 };
  const avgPhoto = img.count ? Math.max(1024, Math.round(img.bytes / img.count)) : 2 * 1024 * 1024;
  const docKinds = ['html', 'json'].map(k => kinds[k]).filter(Boolean);
  const docCount = docKinds.reduce((a, k) => a + k.count, 0);
  const docBytes = docKinds.reduce((a, k) => a + k.bytes, 0);
  const avgDoc = docCount ? Math.max(1024, Math.round(docBytes / docCount)) : 200 * 1024;
  return {
    total, used, free, percent: total ? Math.round(used / total * 1000) / 10 : 0,
    kinds, counts: counts || {},
    avgPhoto, morePhotos: Math.floor(free / avgPhoto),
    avgDoc, moreDocs: Math.floor(free / avgDoc),
  };
}
async function adminApi(db, env, request, url, parts) {
  const user = await requireUser(db, request);
  const method = request.method;
  if (method !== 'GET') requireSameOriginHeader(request);

  if (parts[2] === 'storage' && method === 'GET') {
    await ensureMediaTable(db);
    const { results: byKind } = await db.prepare(
      'SELECT kind, COUNT(*) AS count, COALESCE(SUM(size),0) AS bytes FROM media GROUP BY kind').all();
    const counts = {};
    for (const t of ['posts', 'comments', 'categories']) {
      const row = await db.prepare(`SELECT COUNT(*) AS count FROM ${t}`).first().catch(() => null);
      counts[t] = Number(row?.count || 0);
    }
    return json({ storage: buildStorage(byKind, counts) });
  }

  if (parts[2] === 'overview' && method === 'GET') {
    await ensureMediaTable(db);
    const stats = await db.prepare(`SELECT
      SUM(CASE WHEN status='published' THEN 1 ELSE 0 END) AS published,
      SUM(CASE WHEN status='draft' THEN 1 ELSE 0 END) AS drafts,
      COALESCE(SUM(views),0) AS views, COALESCE(SUM(likes_count),0) AS likes FROM posts`).first();
    const comments = await db.prepare('SELECT COUNT(*) AS count FROM comments').first();
    const media = await db.prepare('SELECT COUNT(*) AS count, COALESCE(SUM(size),0) AS bytes FROM media').first();
    const { results: recentPosts } = await db.prepare('SELECT id,title,status,views,updated_at FROM posts ORDER BY updated_at DESC LIMIT 6').all();
    const { results: recentComments } = await db.prepare(`SELECT cm.id, cm.author_name, cm.content, cm.status, cm.created_at, p.title AS post_title
      FROM comments cm JOIN posts p ON p.id = cm.post_id ORDER BY cm.created_at DESC LIMIT 6`).all();
    const trend = [];
    const dayMs = 24 * 60 * 60 * 1000;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const since = new Date(today.getTime() - 13 * dayMs).toISOString();
    const { results: trendPosts } = await db.prepare('SELECT created_at FROM posts WHERE created_at >= ?').bind(since).all();
    const { results: trendComments } = await db.prepare('SELECT created_at FROM comments WHERE created_at >= ?').bind(since).all();
    for (let i = 13; i >= 0; i--) {
      const day = new Date(today.getTime() - i * dayMs);
      const key = day.toISOString().slice(0, 10);
      const localKey = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
      trend.push({
        date: localKey.slice(5),
        posts: (trendPosts || []).filter(row => String(row.created_at).slice(0, 10) === key || String(row.created_at).slice(0, 10) === localKey).length,
        comments: (trendComments || []).filter(row => String(row.created_at).slice(0, 10) === key || String(row.created_at).slice(0, 10) === localKey).length,
      });
    }
    const { results: byKind } = await db.prepare(
      'SELECT kind, COUNT(*) AS count, COALESCE(SUM(size),0) AS bytes FROM media GROUP BY kind').all();
    return json({ storage: buildStorage(byKind, {
      posts: Number(stats?.published || 0) + Number(stats?.drafts || 0),
      comments: Number(comments?.count || 0),
    }), stats: {
      published: Number(stats?.published || 0), drafts: Number(stats?.drafts || 0),
      views: Number(stats?.views || 0), likes: Number(stats?.likes || 0), comments: Number(comments?.count || 0),
      media: Number(media?.count || 0), mediaBytes: Number(media?.bytes || 0),
    }, recentPosts, recentComments, trend });
  }

  if (parts[2] === 'media') {
    await ensureMediaTable(db);
    if (!parts[3] && method === 'GET') {
      const q = clampText(url.searchParams.get('q'), 80);
      const kind = url.searchParams.get('kind');
      const conditions = []; const binds = [];
      if (q) { conditions.push('filename LIKE ?'); binds.push(`%${q}%`); }
      if (['image', 'video', 'audio', 'html', 'json'].includes(kind)) { conditions.push('kind = ?'); binds.push(kind); }
      const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const { results } = await db.prepare(`SELECT * FROM media ${where} ORDER BY created_at DESC LIMIT 500`).bind(...binds).all();
      return json({ media: (results || []).map(publicMedia) });
    }
    if (!parts[3] && method === 'POST') {
      if (!env.MEDIA) throw new HttpError(503, '媒体存储还没有绑定 KV，请先在 wrangler.toml 配置 MEDIA');
      let form;
      try { form = await request.formData(); } catch (_) { throw new HttpError(400, '上传格式不正确'); }
      const file = form.get('file');
      if (!file || typeof file.arrayBuffer !== 'function') throw new HttpError(400, '没有收到文件');
      const filename = clampText(file.name || 'upload', 180) || 'upload';
      const ext = mediaExt(filename);
      const spec = MEDIA_TYPES[ext];
      if (!spec) throw new HttpError(400, '不支持这个文件类型。支持图片 jpg/png/webp/gif/avif、视频 mp4/webm、音频 mp3/ogg/wav、网页 html、数据 json');
      const declared = String(file.type || '').toLowerCase();
      const mimeAliases = { 'image/jpg': 'image/jpeg', 'audio/x-wav': 'audio/wav', 'audio/wave': 'audio/wav', 'text/json': 'application/json', 'application/x-json': 'application/json' };
      const normalizedMime = mimeAliases[declared] || declared;
      if (normalizedMime && normalizedMime !== 'application/octet-stream' && normalizedMime !== spec.mime) {
        throw new HttpError(400, '文件类型与扩展名不一致，已拒绝上传');
      }
      if (!file.size) throw new HttpError(400, '文件是空的');
      if (file.size > spec.limit) {
        throw new HttpError(413, `文件太大了：${{image:'图片',video:'视频',audio:'音频',html:'HTML 文件',json:'JSON 文件'}[spec.kind] || '文件'}上限 ${Math.round(spec.limit / 1024 / 1024)}MB`);
      }
      const hidden = ['1', 'true', 'on'].includes(String(form.get('hidden') || '').toLowerCase()) ? 1 : 0;
      const width = Number(form.get('width')) || null;
      const height = Number(form.get('height')) || null;
      const id = randomToken(16);
      const buffer = await file.arrayBuffer();
      await env.MEDIA.put(`media/${id}`, buffer, { metadata: { mime: spec.mime, filename, kind: spec.kind } });
      const row = {
        id, filename, mime: spec.mime, kind: spec.kind, size: file.size,
        hidden,
        width: width && width > 0 && width < 100000 ? Math.round(width) : null,
        height: height && height > 0 && height < 100000 ? Math.round(height) : null,
        created_at: nowIso(),
      };
      try {
        await db.prepare('INSERT INTO media(id,filename,mime,kind,size,width,height,hidden,created_at) VALUES(?,?,?,?,?,?,?,?,?)')
          .bind(row.id, row.filename, row.mime, row.kind, row.size, row.width, row.height, row.hidden, row.created_at).run();
      } catch (error) {
        try { await env.MEDIA.delete(`media/${id}`); } catch (_) { /* best effort rollback */ }
        throw error;
      }
      return json({ ok: true, media: publicMedia(row) }, 201);
    }
    const mediaId = String(parts[3] || '');
    if (!/^[A-Za-z0-9_-]+$/.test(mediaId)) throw new HttpError(404, '媒体不存在');
    if (parts[4] === 'content' && (method === 'GET' || method === 'PUT')) {
      const row = await db.prepare('SELECT * FROM media WHERE id = ?').bind(mediaId).first();
      if (!row) throw new HttpError(404, '媒体不存在');
      if (!['html', 'json'].includes(row.kind)) throw new HttpError(400, '只有 HTML / JSON 文件可以在线修改');
      if (!env.MEDIA) throw new HttpError(503, '媒体存储还没有绑定 KV');
      if (method === 'GET') {
        const text = await env.MEDIA.get(`media/${mediaId}`, 'text');
        if (text === null) throw new HttpError(404, '媒体文件不存在');
        return json({ ok: true, media: publicMedia(row), content: text });
      }
      const body = await readJson(request, 30_000_000);
      const content = String(body.content ?? '');
      const bytes = new TextEncoder().encode(content);
      const limit = MEDIA_TYPES[row.kind === 'html' ? 'html' : 'json'].limit;
      if (!bytes.length) throw new HttpError(400, '内容不能为空');
      if (bytes.length > limit) throw new HttpError(413, `文件太大了，上限 ${Math.round(limit / 1024 / 1024)}MB`);
      if (row.kind === 'json') { try { JSON.parse(content); } catch (_) { throw new HttpError(400, 'JSON 格式不正确，检查一下逗号和括号'); } }
      await env.MEDIA.put(`media/${mediaId}`, bytes, { metadata: { mime: row.mime, filename: row.filename, kind: row.kind } });
      await db.prepare('UPDATE media SET size = ? WHERE id = ?').bind(bytes.length, mediaId).run();
      return json({ ok: true, media: publicMedia({ ...row, size: bytes.length }) });
    }
    if (method === 'PATCH' || method === 'PUT') {
      const body = await readJson(request);
      const row = await db.prepare('SELECT * FROM media WHERE id = ?').bind(mediaId).first();
      if (!row) throw new HttpError(404, '媒体不存在');
      let { hidden, filename } = row;
      if ('hidden' in body) {
        if (typeof body.hidden !== 'boolean' && body.hidden !== 0 && body.hidden !== 1) {
          throw new HttpError(400, 'hidden 必须是 true 或 false');
        }
        hidden = body.hidden ? 1 : 0;
      }
      if ('filename' in body) {
        let name = clampText(String(body.filename || '').trim().replace(/[\\/:*?"<>|]/g, ''), 180);
        if (!name) throw new HttpError(400, '文件名不能为空');
        const ext = mediaExt(row.filename);
        if (ext && mediaExt(name) !== ext) name = `${name.replace(/\.[a-z0-9]+$/i, '')}.${ext}`;
        filename = name;
      }
      if (!('hidden' in body) && !('filename' in body)) throw new HttpError(400, '没有要修改的内容');
      await db.prepare('UPDATE media SET hidden = ?, filename = ? WHERE id = ?').bind(hidden, filename, mediaId).run();
      return json({ ok: true, media: publicMedia({ ...row, hidden, filename }) });
    }
    if (method === 'DELETE') {
      const row = await db.prepare('SELECT * FROM media WHERE id = ?').bind(mediaId).first();
      if (!row) throw new HttpError(404, '媒体不存在');
      const mediaPath = publicMedia(row).url;
      const usedBy = [];
      const coverUse = await db.prepare('SELECT title FROM posts WHERE cover = ? LIMIT 1').bind(mediaPath).first();
      if (coverUse) usedBy.push(`文章《${coverUse.title}》的封面`);
      const contentUse = await db.prepare('SELECT title FROM posts WHERE content LIKE ? OR summary LIKE ? LIMIT 1').bind(`%${mediaPath}%`, `%${mediaPath}%`).first();
      if (contentUse) usedBy.push(`文章《${contentUse.title}》正文`);
      const settings = await getSettings(db);
      const settingLabels = { avatar_url: '作者头像/LOGO', hero_image: '首页背景图', wechat_qr: '公众号二维码', about_content: '关于页', announcement: '公告', author_bio: '作者简介', music_playlist: '音乐歌单', friend_links: '友情链接' };
      for (const [key, label] of Object.entries(settingLabels)) {
        if (String(settings[key] || '').includes(mediaPath)) usedBy.push(`站点设置「${label}」`);
      }
      if (usedBy.length) throw new HttpError(409, `这张图正在被使用，不能删除：${usedBy.join('、')}。先换掉引用再删。`);
      if (env.MEDIA) await env.MEDIA.delete(`media/${mediaId}`);
      await db.prepare('DELETE FROM media WHERE id = ?').bind(mediaId).run();
      return json({ ok: true });
    }
  }

  if (parts[2] === 'markdown-preview' && method === 'POST') {
    const body = await readJson(request);
    return json({ html: renderMarkdown(String(body.content ?? '').slice(0, 100_000), { hideUnlocked: true, isAdmin: true }) });
  }

  if (parts[2] === 'posts') {
    if (!parts[3] && method === 'GET') {
      const q = clampText(url.searchParams.get('q'), 80);
      const status = url.searchParams.get('status');
      const conditions = []; const binds = [];
      if (q) { conditions.push('(p.title LIKE ? OR p.content LIKE ?)'); binds.push(`%${q}%`, `%${q}%`); }
      if (['draft', 'published'].includes(status)) { conditions.push('p.status = ?'); binds.push(status); }
      const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const { results } = await db.prepare(`${postSelect(where)} ORDER BY p.updated_at DESC LIMIT 200`).bind(...binds).all();
      return json({ posts: results });
    }
    if (!parts[3] && method === 'POST') {
      const data = await validatePostPayload(db, await readJson(request));
      const now = nowIso();
      const result = await db.prepare(`INSERT INTO posts(title,slug,summary,content,cover,category_id,tags,status,pinned,created_at,updated_at,published_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).bind(data.title, data.slug, data.summary, data.content, data.cover, data.category_id,
        data.tags, data.status, data.pinned, now, now, data.status === 'published' ? now : null).run();
      return json({ ok: true, id: result.meta.last_row_id, slug: data.slug }, 201);
    }
    const id = Number(parts[3]);
    if (!id) throw new HttpError(404, '文章不存在');
    const existing = await db.prepare('SELECT * FROM posts WHERE id = ?').bind(id).first();
    if (!existing) throw new HttpError(404, '文章不存在');
    if (method === 'GET') return json({ post: existing });
    if (method === 'PUT') {
      const body = await readJson(request);
      const data = await validatePostPayload(db, body, existing);
      const publishedAt = data.status === 'published' ? (body.refresh_published_at ? nowIso() : (existing.published_at || nowIso())) : existing.published_at;
      await db.prepare(`UPDATE posts SET title=?,slug=?,summary=?,content=?,cover=?,category_id=?,tags=?,status=?,pinned=?,updated_at=?,published_at=? WHERE id=?`)
        .bind(data.title, data.slug, data.summary, data.content, data.cover, data.category_id, data.tags, data.status, data.pinned, nowIso(), publishedAt, id).run();
      return json({ ok: true, slug: data.slug });
    }
    if (method === 'DELETE') {
      await db.prepare('DELETE FROM posts WHERE id = ?').bind(id).run();
      return json({ ok: true });
    }
  }

  if (parts[2] === 'categories') {
    if (!parts[3] && method === 'GET') {
      const { results } = await db.prepare(`SELECT c.*, COUNT(p.id) AS posts_count FROM categories c
        LEFT JOIN posts p ON p.category_id = c.id GROUP BY c.id ORDER BY c.name`).all();
      return json({ categories: results });
    }
    if (!parts[3] && method === 'POST') {
      const body = await readJson(request);
      const name = clampText(body.name, 60);
      if (!name) throw new HttpError(400, '分类名不能为空');
      const slug = await uniqueSlug(db, 'categories', clampText(body.slug, 80) || name);
      try {
        const result = await db.prepare('INSERT INTO categories(name,slug,description,created_at,updated_at) VALUES(?,?,?,?,?)')
          .bind(name, slug, clampText(body.description, 300), nowIso(), nowIso()).run();
        return json({ ok: true, id: result.meta.last_row_id }, 201);
      } catch (_) { throw new HttpError(409, '分类名已经存在'); }
    }
    const id = Number(parts[3]);
    if (!id) throw new HttpError(404, '分类不存在');
    if (method === 'PUT') {
      const body = await readJson(request);
      const name = clampText(body.name, 60);
      if (!name) throw new HttpError(400, '分类名不能为空');
      const slug = await uniqueSlug(db, 'categories', clampText(body.slug, 80) || name, id);
      try {
        await db.prepare('UPDATE categories SET name=?,slug=?,description=?,updated_at=? WHERE id=?')
          .bind(name, slug, clampText(body.description, 300), nowIso(), id).run();
      } catch (_) { throw new HttpError(409, '分类名已经存在'); }
      return json({ ok: true });
    }
    if (method === 'DELETE') {
      await db.prepare('DELETE FROM categories WHERE id = ?').bind(id).run();
      return json({ ok: true });
    }
  }

  if (parts[2] === 'comments') {
    if (!parts[3] && method === 'GET') {
      const { results } = await db.prepare(`SELECT cm.*, p.title AS post_title, p.slug AS post_slug
        FROM comments cm JOIN posts p ON p.id = cm.post_id ORDER BY cm.created_at DESC LIMIT 300`).all();
      return json({ comments: results });
    }
    const id = Number(parts[3]);
    if (!id) throw new HttpError(404, '评论不存在');
    if (method === 'PATCH') {
      const body = await readJson(request);
      if (!['approved', 'hidden'].includes(body.status)) throw new HttpError(400, '评论状态不正确');
      await db.prepare('UPDATE comments SET status = ? WHERE id = ?').bind(body.status, id).run();
      return json({ ok: true });
    }
    if (method === 'DELETE') {
      await db.prepare('DELETE FROM comments WHERE id = ?').bind(id).run();
      return json({ ok: true });
    }
  }

  if (parts[2] === 'settings') {
    if (method === 'GET') return json({ settings: await getSettings(db) });
    if (method === 'PUT') {
      const body = await readJson(request);
      const limits = { site_title: 60, site_subtitle: 160, author_name: 60, author_bio: 500, announcement: 1000, about_content: 20_000, avatar_url: 1000, hero_image: 1000, social_links: 3000, friend_links: 30000, wechat_name: 60, wechat_qr: 1000, music_playlist: 30000, theme: 20, template: 20 };
      for (const [key, limit] of Object.entries(limits)) {
        if (!(key in body)) continue;
        if ((key === 'avatar_url' || key === 'hero_image' || key === 'wechat_qr') && clampText(body[key], limit) && !sanitizeUrl(body[key])) {
          throw new HttpError(400, '图片地址不正确，只支持上传后的 /media/ 地址或 http/https 链接');
        }
        const value = key === 'theme' ? normalizeTheme(body[key])
          : key === 'template' ? normalizeTemplate(body[key])
          : key === 'music_playlist' ? normalizePlaylistSetting(clampText(body[key], limit))
          : key === 'friend_links' ? normalizeFriendLinksSetting(clampText(body[key], limit))
          : clampText(body[key], limit);
        await db.prepare(`INSERT INTO settings(key,value,updated_at) VALUES(?,?,?)
          ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`)
          .bind(key, value, nowIso()).run();
      }
      return json({ ok: true, settings: await getSettings(db) });
    }
  }

  if (parts[2] === 'account' && method === 'PUT') {
    const body = await readJson(request);
    const record = await db.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first();
    if (!record || typeof body.current_password !== 'string') throw new HttpError(401, '当前密码不正确');
    const current = await hashPassword(body.current_password, record.password_salt, record.password_iterations);
    if (!timingSafeEqual(current.hash, record.password_hash)) throw new HttpError(401, '当前密码不正确');
    const username = validateCredentials(body.username || record.username, body.new_password || body.current_password);
    if (body.new_password) {
      const hashed = await hashPassword(body.new_password);
      await db.prepare('UPDATE users SET username=?,password_hash=?,password_salt=?,password_iterations=?,updated_at=? WHERE id=?')
        .bind(username, hashed.hash, hashed.salt, hashed.iterations, nowIso(), user.id).run();
      await db.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').bind(user.id, user.session_id).run();
    } else {
      await db.prepare('UPDATE users SET username=?,updated_at=? WHERE id=?').bind(username, nowIso(), user.id).run();
    }
    return json({ ok: true, username });
  }

  throw new HttpError(404, '接口不存在');
}
async function publicApi(db, request, url, parts) {
  if (parts[1] === 'health' && request.method === 'GET') {
    return json({ ok: true, initialized: await adminCount(db) > 0 });
  }
  if (parts[1] === 'posts' && !parts[2] && request.method === 'GET') {
    const { results } = await db.prepare(`${postSelect("WHERE p.status='published'")} ORDER BY p.pinned DESC, p.published_at DESC LIMIT 50`).all();
    return json({ posts: results.map(p => ({ ...p, tags: parseTags(p.tags), summary: plainSummary(p), content: undefined })) });
  }
  const postId = Number(parts[2]);
  if (parts[1] === 'posts' && postId && parts[3] === 'like' && request.method === 'POST') {
    requireSameOriginHeader(request);
    await rateLimitOrThrow(db, request, 'like', 60, 60 * 60);
    const post = await db.prepare("SELECT id, likes_count FROM posts WHERE id=? AND status='published'").bind(postId).first();
    if (!post) throw new HttpError(404, '文章不存在');
    const cookies = parseCookies(request);
    let visitor = cookies.sakura_visitor;
    const headers = {};
    if (!visitor || visitor.length > 100) {
      visitor = randomToken(24);
      const secure = url.protocol === 'https:' ? '; Secure' : '';
      headers['Set-Cookie'] = `sakura_visitor=${encodeURIComponent(visitor)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${365 * 24 * 60 * 60}${secure}`;
    }
    const visitorHash = await sha256Base64(visitor);
    const existing = await db.prepare('SELECT id FROM likes WHERE post_id=? AND visitor_hash=?').bind(postId, visitorHash).first();
    let liked;
    if (existing) {
      await db.prepare('DELETE FROM likes WHERE id=?').bind(existing.id).run();
      await db.prepare('UPDATE posts SET likes_count=MAX(0,likes_count-1) WHERE id=?').bind(postId).run();
      liked = false;
    } else {
      await db.prepare('INSERT INTO likes(post_id,visitor_hash,created_at) VALUES(?,?,?)').bind(postId, visitorHash, nowIso()).run();
      await db.prepare('UPDATE posts SET likes_count=likes_count+1 WHERE id=?').bind(postId).run();
      liked = true;
    }
    const updated = await db.prepare('SELECT likes_count FROM posts WHERE id=?').bind(postId).first();
    return json({ ok: true, liked, likes: Number(updated.likes_count || 0) }, 200, headers);
  }
  if (parts[1] === 'posts' && postId && parts[3] === 'comments' && request.method === 'POST') {
    requireSameOriginHeader(request);
    const body = await readJson(request);
    if (body.website) throw new HttpError(400, '评论提交失败');
    const author = clampText(body.author_name, 30);
    const content = clampText(body.content, 1000);
    if (!author || !content) throw new HttpError(400, '昵称和评论内容不能为空');
    if ((content.match(/https?:\/\//g) || []).length > 3) throw new HttpError(400, '评论里的链接太多了');
    await rateLimitOrThrow(db, request, 'comment', 5, 10 * 60);
    const post = await db.prepare("SELECT id FROM posts WHERE id=? AND status='published'").bind(postId).first();
    if (!post) throw new HttpError(404, '文章不存在');
    const result = await db.prepare('INSERT INTO comments(post_id,author_name,content,status,ip_hash,created_at) VALUES(?,?,?,?,?,?)')
      .bind(postId, author, content, 'approved', await sha256Base64(clientIp(request)), nowIso()).run();
    const unlocked = new Set(String(parseCookies(request).sakura_unlocked || '').split(',').map(Number).filter(Boolean));
    unlocked.add(postId);
    const secure = url.protocol === 'https:' ? '; Secure' : '';
    const unlockCookie = `sakura_unlocked=${[...unlocked].slice(-200).join(',')}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${365 * 24 * 60 * 60}${secure}`;
    return json({ ok: true, id: result.meta.last_row_id, unlocked: true }, 201, { 'Set-Cookie': unlockCookie });
  }
  throw new HttpError(404, '接口不存在');
}
async function feedXml(db, url) {
  const settings = await getSettings(db);
  const { results } = await db.prepare("SELECT * FROM posts WHERE status='published' ORDER BY published_at DESC LIMIT 30").all();
  const items = results.map(p => `<item><title>${escapeHtml(p.title)}</title><link>${url.origin}/post/${encodeURIComponent(p.slug)}</link><guid>${url.origin}/post/${encodeURIComponent(p.slug)}</guid><pubDate>${new Date(p.published_at).toUTCString()}</pubDate><description>${escapeHtml(plainSummary(p))}</description></item>`).join('');
  return text(`<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>${escapeHtml(settings.site_title)}</title><link>${url.origin}/</link><description>${escapeHtml(settings.site_subtitle)}</description>${items}</channel></rss>`, 'application/rss+xml; charset=utf-8');
}
async function sitemapXml(db, url) {
  const { results } = await db.prepare("SELECT slug, updated_at FROM posts WHERE status='published' ORDER BY published_at DESC").all();
  const urls = ['/', '/archive', '/gallery', '/friends', '/about', ...results.map(p => `/post/${encodeURIComponent(p.slug)}`)];
  return text(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map(path => `<url><loc>${url.origin}${path}</loc></url>`).join('')}</urlset>`, 'application/xml; charset=utf-8');
}
function databaseErrorPage() {
  return html(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>博客还没初始化数据库</title><style>body{font-family:system-ui,sans-serif;background:#fff7fa;color:#43303a;padding:40px;line-height:1.8}main{max-width:720px;margin:auto;background:#fff;border:1px solid #f3d5df;border-radius:24px;padding:32px}code{background:#fff0f5;padding:3px 7px;border-radius:7px}</style></head><body><main><h1>还差一步：初始化数据库</h1><p>Worker 已经部署成功，但 D1 数据库表还没有创建。请在项目目录执行：</p><p><code>npx wrangler d1 execute sakura-blog-db --remote --file=./schema.sql</code></p><p>执行成功后刷新这个页面，就会进入博客初始化设置。</p></main></body></html>`, 503);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    try {
      if (!env.DB) throw new Error('Missing D1 binding DB');
      const db = env.DB;
      const initialized = await adminCount(db) > 0;

      if (path === '/favicon.svg') {
        return text('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#ec6f9e"/><stop offset="1" stop-color="#9b7ede"/></linearGradient></defs><rect width="64" height="64" rx="16" fill="url(#g)"/><path d="M42 12c8 10 7 24-3 32-10-8-11-22-3-32 2 3 4 3 6 0Z" fill="#fff" transform="rotate(28 32 32)"/></svg>', 'image/svg+xml');
      }
      if (path === '/robots.txt') return text(`User-agent: *\nAllow: /\nDisallow: /admin\nSitemap: ${url.origin}/sitemap.xml\n`);
      if (path === '/feed.xml') return await feedXml(db, url);
      if (path === '/sitemap.xml') return await sitemapXml(db, url);
      if (path.startsWith('/media/') && (request.method === 'GET' || request.method === 'HEAD')) {
        return await serveMedia(db, env, request, decodeURIComponent(path.slice(7)));
      }

      if (path.startsWith('/api/')) {
        const parts = path.split('/').filter(Boolean);
        if (path === '/api/setup' && request.method === 'POST') return await setupApi(db, env, request);
        if (path === '/api/login' && request.method === 'POST') return await loginApi(db, env, request);
        if (path === '/api/logout' && request.method === 'POST') {
          requireSameOriginHeader(request);
          const token = parseCookies(request).sakura_session;
          if (token) await db.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await sha256Base64(token)).run();
          return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(request, '', 0) });
        }
        if (path === '/api/me' && request.method === 'GET') {
          const user = initialized ? await currentUser(db, request) : null;
          return json({ initialized, user: user ? { id: user.id, username: user.username } : null });
        }
        if (parts[1] === 'admin') return await adminApi(db, env, request, url, parts);
        return await publicApi(db, request, url, parts);
      }

      if (!initialized && (path === '/' || path === '/setup' || path === '/admin' || path === '/admin/login')) {
        return authPage(await getSettings(db), 'setup');
      }
      if (initialized && path === '/setup') return redirect('/admin/login');
      if (path === '/') return await homePage(db, url);
      if (path.startsWith('/post/')) return await postPage(db, decodeURIComponent(path.slice(6)), request);
      if (path === '/archive') return await archivePage(db);
      if (path === '/gallery') return await galleryPage(db);
      if (path === '/friends') return await friendsPage(db);
      if (path === '/about') return await aboutPage(db);
      if (path === '/admin/login') {
        if (await currentUser(db, request)) return redirect('/admin');
        return authPage(await getSettings(db), 'login');
      }
      if (path === '/admin') return await adminPage(db);
      return notFoundPage(await getSettings(db));
    } catch (error) {
      const message = String(error?.message || error);
      if (message.includes('no such table') || message.includes('Missing D1 binding')) {
        if (path.startsWith('/api/')) return json({ error: '数据库还没有初始化，请先执行 schema.sql' }, 503);
        return databaseErrorPage();
      }
      if (error instanceof HttpError) {
        if (path.startsWith('/api/')) return json({ error: error.message }, error.status);
        if (error.status === 404) return notFoundPage(await getSettings(db).catch(() => DEFAULT_SETTINGS));
        return html(layout({ title: '出错了', settings: DEFAULT_SETTINGS, body: `<div class="card empty"><h1>${error.status}</h1><p>${escapeHtml(error.message)}</p><a class="btn" href="/">回首页</a></div>` }), error.status);
      }
      console.error(error);
      if (path.startsWith('/api/')) return json({ error: '服务器开小差了，请稍后再试' }, 500);
      return html(layout({ title: '出错了', settings: DEFAULT_SETTINGS, body: '<div class="card empty"><h1>500</h1><p>服务器开小差了，请稍后再试。</p><a class="btn" href="/">回首页</a></div>' }), 500);
    }
  },
};
