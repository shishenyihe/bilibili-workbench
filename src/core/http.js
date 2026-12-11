import { sleep, randomSleep } from './utils.js';

let customRequestImpl = null;

export function setRequestImplementation(fn) {
  customRequestImpl = fn;
}

export function createPauseController() {
  return {
    paused: false,
    cancelled: false,
    waiters: [],
    pause() {
      this.paused = true;
    },
    resume() {
      if (!this.paused) return;
      this.paused = false;
      const pending = this.waiters.splice(0, this.waiters.length);
      pending.forEach((resolve) => resolve());
    },
    cancel() {
      this.cancelled = true;
      this.resume();
    },
    reset() {
      this.paused = false;
      this.cancelled = false;
      const pending = this.waiters.splice(0, this.waiters.length);
      pending.forEach((resolve) => resolve());
    },
    async waitIfPaused() {
      if (this.cancelled) throw new Error('TASK_CANCELLED');
      if (!this.paused) return;
      await new Promise((resolve) => this.waiters.push(resolve));
      if (this.cancelled) throw new Error('TASK_CANCELLED');
    },
  };
}

export async function runWithConcurrency(items, limit, iterator, controller = null) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const results = new Array(items.length);
  const concurrency = Math.max(1, Math.min(Number(limit) || 1, items.length));
  let index = 0;
  let abortedError = null;

  async function worker() {
    while (true) {
      if (abortedError) return;
      if (controller) {
        try {
          await controller.waitIfPaused();
        } catch (err) {
          abortedError = err;
          return;
        }
      }
      const current = index++;
      if (current >= items.length) return;
      try {
        results[current] = await iterator(items[current], current);
      } catch (err) {
        if (err && err.message === 'TASK_CANCELLED') {
          abortedError = err;
          return;
        }
        throw err;
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  if (abortedError) throw abortedError;
  return results;
}

export function isRateLimitError(err) {
  if (!err) return false;
  if (err.rateLimited || err.status === 412 || err.status === 429) return true;
  const msg = String(err.message || '');
  return /HTTP\s*(412|429)\b|code=(-412|-352|-509|-799)|风控|限流|过于频繁/i.test(msg);
}

export async function retryOperation(fn, { retries = 3, minDelay = 300, maxDelay = 1200, shouldRetry = null } = {}) {
  let attempt = 0;
  while (true) {
    try {
      return await fn(attempt);
    } catch (err) {
      if (err && err.message === 'TASK_CANCELLED') throw err;
      if (!shouldRetry && isRateLimitError(err)) throw err;
      attempt++;
      if (attempt > retries || (shouldRetry && !shouldRetry(err, attempt))) {
        throw err;
      }
      await randomSleep(minDelay, maxDelay);
    }
  }
}

export function gmRequest({ signal, ...options }) {
  const xhrFn = customRequestImpl || (
    typeof GM_xmlhttpRequest === 'function'
      ? GM_xmlhttpRequest
      : typeof GM !== 'undefined' && typeof GM.xmlHttpRequest === 'function'
        ? details => GM.xmlHttpRequest(details)
        : null
  );

  if (xhrFn) {
    return new Promise((resolve, reject) => {
      signal?.throwIfAborted();
      let request;
      const finish = (callback, value) => {
        signal?.removeEventListener('abort', abort);
        callback(value);
      };
      const abort = () => {
        finish(reject, signal.reason);
        request?.abort?.();
      };
      signal?.addEventListener('abort', abort, { once: true });
      try {
        request = xhrFn({
          timeout: 15000,
          ...options,
          onload: res => finish(resolve, res),
          onerror: err => finish(reject, err instanceof Error ? err : new Error('网络请求失败')),
          ontimeout: () => finish(reject, new Error('请求超时')),
          onabort: () => finish(reject, signal?.reason ?? new DOMException('已取消', 'AbortError')),
        });
        if (signal?.aborted) request?.abort?.();
        if (typeof request?.catch === 'function') request.catch(error => finish(reject, error));
      } catch (error) {
        finish(reject, error);
      }
    });
  }

  // Fallback to standard fetch for same-origin requests and tests.
  return (async () => {
    const resp = await fetch(options.url, {
      method: options.method || 'GET',
      headers: options.headers || {},
      body: options.data || undefined,
      credentials: options.anonymous ? 'omit' : 'include',
      redirect: options.redirect,
      signal,
    });
    if (options.responseType === 'arraybuffer') {
      return { status: resp.status, response: await resp.arrayBuffer() };
    }
    const text = await resp.text();
    let parsed = text;
    if (options.responseType === 'json') {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }
    return { status: resp.status, responseText: text, response: parsed };
  })();
}

export function safeParseJsonResponse(res) {
  if (res?.response && typeof res.response === 'object') {
    return res.response;
  }
  const text = String(res?.responseText ?? '').trim();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    const looksHtml = /^<!doctype html|^<html/i.test(text);
    const err = new Error(
      looksHtml
        ? '接口返回了非 JSON 页面（可能触发风控或登录已过期，请刷新页面重试）'
        : '接口返回了无法解析的响应内容',
    );
    err.status = res?.status || 0;
    throw err;
  }
}

export async function biliGet(url, { timeout = 15000, headers = {}, signal } = {}) {
  const res = await gmRequest({
    method: 'GET',
    url,
    timeout,
    signal,
    responseType: 'json',
    headers: {
      Referer: 'https://space.bilibili.com/',
      ...headers,
    },
  });
  if (res.status < 200 || res.status >= 300) {
    const err = new Error(`HTTP ${res.status}`);
    err.status = res.status;
    if (res.status === 412 || res.status === 429) err.rateLimited = true;
    throw err;
  }
  return safeParseJsonResponse(res);
}

export async function biliPostForm(url, params, { timeout = 15000, headers = {} } = {}) {
  const body = params instanceof URLSearchParams ? params.toString() : new URLSearchParams(params).toString();
  const res = await gmRequest({
    method: 'POST',
    url,
    data: body,
    timeout,
    responseType: 'json',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      Origin: 'https://space.bilibili.com',
      Referer: 'https://space.bilibili.com/',
      ...headers,
    },
  });
  if (res.status < 200 || res.status >= 300) {
    const err = new Error(`HTTP ${res.status}`);
    err.status = res.status;
    if (res.status === 412 || res.status === 429) err.rateLimited = true;
    throw err;
  }
  return safeParseJsonResponse(res);
}

export async function externalGetJSON(url, { timeout = 15000, headers = {} } = {}) {
  const res = await gmRequest({
    method: 'GET',
    url,
    timeout,
    responseType: 'json',
    headers,
  });
  if (res.status < 200 || res.status >= 300) {
    const err = new Error(`HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return safeParseJsonResponse(res);
}

export async function waitDelaySeconds(seconds) {
  const ms = Math.max(0, Number(seconds) || 0) * 1000;
  if (ms > 0) await sleep(ms);
}
