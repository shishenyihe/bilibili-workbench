/*!
 * Adapted from BiliReveal 2.4.0 by MaxChang3.
 * https://github.com/maxchang3/BiliReveal/tree/v2.4.0
 *
 * MIT License
 * Copyright (c) 2023-present MaxChang3
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
import { escapeHTML } from '../core/utils.js';

const IP_LOCATION_ATTRIBUTE = 'data-bsm-ip-location';
const IP_LOCATION_LABEL = `[${IP_LOCATION_ATTRIBUTE}]`;
const LIT_COMMENT_ACTIONS = 'bili-comment-action-buttons-renderer';
const VUE_REPLY_ITEM = '.reply-item, .sub-reply-item';

const patchedLegacyComments = new WeakMap();

function getReplyLocation(reply) {
  const value = reply?.reply_control?.location;
  return typeof value === 'string' ? value.trim() : '';
}

export function syncLocationLabel(root, anchorSelector, text, { prepend = false, article = false, inlineGap = false } = {}) {
  const attribute = article ? 'data-bsm-article-location' : IP_LOCATION_ATTRIBUTE;
  const ownLabel = root?.querySelector(`[${attribute}]`);
  if (!text) {
    ownLabel?.remove();
    return;
  }

  const anchor = root?.querySelector(anchorSelector);
  if (!anchor) return;
  const label = ownLabel ?? root.ownerDocument.createElement('span');
  if (!ownLabel) {
    label.setAttribute(attribute, '');
    label.style.setProperty('user-select', 'text', 'important');
    if (inlineGap) label.style.marginInlineStart = '8px';
  }
  if (prepend ? anchor.firstChild !== label : anchor.nextSibling !== label) {
    if (prepend) anchor.prepend(label);
    else anchor.after(label);
  }
  if (label.textContent !== text) label.textContent = text;
}

export function installLitCommentLocations(doc, isEnabled = () => true) {
  const page = doc.defaultView;
  const hiddenStyles = new WeakMap();
  const update = (renderer, enabled) => {
    const root = renderer.shadowRoot;
    if (!root) return;
    const hiddenStyle = hiddenStyles.get(root);
    if (enabled) {
      hiddenStyle?.remove();
      hiddenStyles.delete(root);
    } else {
      if (!hiddenStyle?.isConnected) {
        const style = doc.createElement('style');
        style.textContent = '#location { display: none !important; }';
        root.append(style);
        hiddenStyles.set(root, style);
      }
      syncLocationLabel(root, '#pubdate', '');
      return;
    }
    const nativeLabel = root.querySelector('#location');
    if (nativeLabel && nativeLabel.style.getPropertyValue('user-select') !== 'text') {
      nativeLabel.style.setProperty('user-select', 'text', 'important');
    }
    const text = nativeLabel ? '' : getReplyLocation(renderer.data);
    syncLocationLabel(root, '#pubdate', text, { inlineGap: true });
  };

  const visit = (root, enabled) => {
    for (const child of root.querySelectorAll('*')) {
      if (child.localName === LIT_COMMENT_ACTIONS) update(child, enabled);
      else if (child.localName.startsWith('bili-comment') && child.shadowRoot) visit(child.shadowRoot, enabled);
    }
  };

  const scan = () => {
    if (doc.readyState !== 'complete' || doc.hidden) return;
    const enabled = isEnabled();
    for (const comments of doc.querySelectorAll('bili-comments')) {
      visit(comments, enabled);
      if (comments.shadowRoot) visit(comments.shadowRoot, enabled);
    }
  };
  const start = () => {
    // Bilibili initializes these components itself. Scan their rendered trees only after load.
    scan();
    page.setInterval(scan, 1000);
  };
  if (doc.readyState === 'complete') start();
  else page.addEventListener('load', start, { once: true });
  return scan;
}

export function patchLegacyCommentLocations(Comment, variant) {
  const prototype = Comment?.prototype;
  if (!prototype) return;
  const previous = patchedLegacyComments.get(prototype);
  if (previous) {
    previous.variant = variant;
    return;
  }

  const options = { variant };
  patchedLegacyComments.set(prototype, options);
  for (const method of ['_createListCon', '_createSubReplyItem']) {
    const original = prototype[method];
    if (typeof original !== 'function') continue;
    prototype[method] = function (reply, ...args) {
      const html = Reflect.apply(original, this, [reply, ...args]);
      const text = getReplyLocation(reply);
      if (!options.variant || typeof html !== 'string' || !text || html.includes(IP_LOCATION_ATTRIBUTE)) return html;
      const locationLabel = `<span class="reply-location" ${IP_LOCATION_ATTRIBUTE} style="user-select:text!important">${escapeHTML(text)}</span>`;
      if (options.variant === 'compact') {
        return html.replace(/<span class="time">([^]*?)<\/span>/, (_match, time) =>
          `<span class="time">${time}&nbsp;&nbsp;${locationLabel}</span>`
        );
      }
      return html.replace(/<span class="reply-time">[^]*?<\/span>/, time => time + locationLabel);
    };
  }
}

export function installLegacyCommentLocations(page, getVariant) {
  const descriptor = Object.getOwnPropertyDescriptor(page, 'bbComment');
  let current = page.bbComment;
  patchLegacyCommentLocations(current, getVariant());
  if (descriptor && (!descriptor.configurable || !descriptor.writable)) return;

  Object.defineProperty(page, 'bbComment', {
    configurable: true,
    enumerable: descriptor?.enumerable ?? true,
    get: () => current,
    set(value) {
      current = value;
      patchLegacyCommentLocations(value, getVariant());
    },
  });
}

function renderVueReplyLocation(element, vnode) {
  const isSubReply = element.matches('.sub-reply-item');
  const reply = vnode?.props?.[isSubReply ? 'subReply' : 'reply'];
  const info = isSubReply ? '.sub-reply-info' : '.reply-info';
  const time = element.querySelector(`${info} > :first-child`);
  if (!time) return;
  const text = getReplyLocation(reply);
  const current = time.querySelector(IP_LOCATION_LABEL);
  if (!text) {
    current?.remove();
    return;
  }
  if (!current && time.textContent.includes(text)) return;
  const label = current ?? element.ownerDocument.createElement('span');
  if (!current) {
    label.setAttribute(IP_LOCATION_ATTRIBUTE, '');
    label.style.setProperty('user-select', 'text', 'important');
    time.append(label);
  }
  const formatted = `\u00a0\u00a0${text}`;
  if (label.textContent !== formatted) label.textContent = formatted;
}

export function installVueCommentLocations(page, doc) {
  const observedVnodes = new WeakSet();
  const rowVnodes = new WeakMap();
  const attach = (element, vnode) => {
    if (element?.matches?.(VUE_REPLY_ITEM)) {
      rowVnodes.set(element, vnode);
      renderVueReplyLocation(element, vnode);
    }
  };

  // The legacy event-page Vue build can omit its component reference from the DOM.
  const PageProxy = page.Proxy;
  if (typeof PageProxy === 'function') {
    page.Proxy = new Proxy(PageProxy, {
      construct(target, args, newTarget) {
        const result = Reflect.construct(target, args, newTarget);
        const vnode = args[0]?._?.vnode;
        if (!vnode?.props || !('reply' in vnode.props || 'subReply' in vnode.props)) return result;
        if (vnode.el) attach(vnode.el, vnode);
        else if (!observedVnodes.has(vnode)) {
          const descriptor = Object.getOwnPropertyDescriptor(vnode, 'el');
          if (descriptor && (!descriptor.configurable || !descriptor.writable)) return result;
          observedVnodes.add(vnode);
          Object.defineProperty(vnode, 'el', {
            configurable: true,
            enumerable: descriptor?.enumerable ?? true,
            set(element) {
              Object.defineProperty(vnode, 'el', { ...descriptor, value: element, writable: true, configurable: true });
              attach(element, vnode);
            },
          });
        }
        return result;
      },
    });
  }

  const render = (element) => {
    const vnode = rowVnodes.get(element) ?? element.__vue__?.vnode ?? element.__vueParentComponent?.vnode;
    renderVueReplyLocation(element, vnode);
  };
  const visit = (node) => {
    if (!node.querySelectorAll) return;
    const row = node.closest?.(VUE_REPLY_ITEM);
    if (row) render(row);
    for (const child of node.querySelectorAll(VUE_REPLY_ITEM)) render(child);
  };
  const observer = new MutationObserver(mutations => {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) visit(node);
    }
  });
  observer.observe(doc, { childList: true, subtree: true });
  visit(doc);
}
