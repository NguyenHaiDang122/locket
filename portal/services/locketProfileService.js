'use strict';

const LOCKET_USERNAME_RE = /^[a-z0-9._]{2,30}$/;

function normalizeLocketUsername(raw) {
  return String(raw || '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase();
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function sanitizeImageUrl(rawUrl) {
  const clean = decodeHtmlEntities(rawUrl);
  if (!clean) return '';
  try {
    const parsed = new URL(clean);
    if (parsed.protocol !== 'https:') return '';
    return parsed.toString();
  } catch (_) {
    return '';
  }
}

function parseLocketProfileHtml(html, username) {
  const source = String(html || '');

  const initialsMatch = /<h2[^>]*class=["'][^"']*profile-pic-initials[^"']*["'][^>]*>([^<]+)<\/h2>/i.exec(source);
  const initials = initialsMatch ? decodeHtmlEntities(initialsMatch[1]).slice(0, 4) : '';

  let avatarUrl = '';
  const imgTagMatch = /<img\b[^>]*class=["'][^"']*profile-pic-img[^"']*["'][^>]*>/i.exec(source);
  if (imgTagMatch) {
    const srcMatch = /\bsrc=["']([^"']+)["']/i.exec(imgTagMatch[0]);
    if (srcMatch) avatarUrl = sanitizeImageUrl(srcMatch[1]);
  }

  let displayName = '';
  const celebMatch = /<h3[^>]*class=["'][^"']*subtitle-celebrity[^"']*["'][^>]*>([^<]+)<\/h3>/i.exec(source);
  const titleMatch = /<h2[^>]*class=["'][^"']*title[^"']*["'][^>]*>([^<]+)<\/h2>/i.exec(source);
  const candidateTitle = titleMatch ? decodeHtmlEntities(titleMatch[1]) : '';
  if (celebMatch) {
    displayName = decodeHtmlEntities(celebMatch[1]);
  } else if (candidateTitle && !/^add me on locket$/i.test(candidateTitle)) {
    displayName = candidateTitle;
  }

  return {
    username,
    displayName,
    initials: initials || username.slice(0, 2).toUpperCase(),
    avatarUrl,
  };
}

function createLocketProfileLookup({ fetchImpl = globalThis.fetch, timeoutMs = 4500, cacheTtlMs = 2 * 60 * 1000 } = {}) {
  const cache = new Map();

  function setCache(key, value) {
    if (cache.size >= 500) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) cache.delete(oldestKey);
    }
    cache.set(key, { expiresAt: Date.now() + cacheTtlMs, value });
  }

  return async function lookupLocketProfile(rawUsername) {
    const username = normalizeLocketUsername(rawUsername);
    if (!LOCKET_USERNAME_RE.test(username)) {
      return {
        ok: false,
        exists: false,
        verified: true,
        status: 400,
        username,
        error: 'Username Locket không hợp lệ (2–30 ký tự: chữ thường, số, dấu chấm hoặc gạch dưới).',
      };
    }

    const cached = cache.get(username);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }

    if (typeof fetchImpl !== 'function') {
      return {
        ok: true,
        exists: true,
        verified: false,
        username,
        profile: {
          username,
          displayName: '',
          initials: username.slice(0, 2).toUpperCase(),
          avatarUrl: '',
        },
        warning: 'Chưa thể kiểm tra trực tuyến với Locket lúc này.',
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetchImpl(`https://locket.cam/${encodeURIComponent(username)}`, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)',
          Accept: 'text/html,application/xhtml+xml',
        },
      });

      if (res.status === 404) {
        const notFound = {
          ok: true,
          exists: false,
          verified: true,
          username,
          error: `Không tìm thấy tài khoản @${username} trên Locket. Vui lòng kiểm tra lại đúng username.`,
        };
        setCache(username, notFound);
        return notFound;
      }

      if (res.status === 200) {
        const html = await res.text();
        const profile = parseLocketProfileHtml(html, username);
        const found = {
          ok: true,
          exists: true,
          verified: true,
          username,
          profile,
        };
        setCache(username, found);
        return found;
      }

      return {
        ok: true,
        exists: true,
        verified: false,
        username,
        profile: {
          username,
          displayName: '',
          initials: username.slice(0, 2).toUpperCase(),
          avatarUrl: '',
        },
        warning: `Locket phản hồi mã ${res.status}, tạm bỏ qua kiểm tra tự động.`,
      };
    } catch (_) {
      return {
        ok: true,
        exists: true,
        verified: false,
        username,
        profile: {
          username,
          displayName: '',
          initials: username.slice(0, 2).toUpperCase(),
          avatarUrl: '',
        },
        warning: 'Không kết nối được tới locket.cam lúc này, bạn vẫn có thể gửi để Admin duyệt.',
      };
    } finally {
      clearTimeout(timer);
    }
  };
}

module.exports = {
  LOCKET_USERNAME_RE,
  normalizeLocketUsername,
  parseLocketProfileHtml,
  createLocketProfileLookup,
};
