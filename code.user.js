// ==UserScript==
// @name         Steam Reviews Enhancer
// @namespace    https://steamcommunity.com/
// @author       beerlee
// @license      MIT
// @version      1.0.0
// @description  原生评测输入框内即时预览：边写边按 Steam 官方样式渲染；输入框正下方原生样式工具栏（标签集遵循官方格式帮助）
// @supportURL  https://github.com/beerleexc/Steam-Reviews-Enhancer/issues// @match        https://store.steampowered.com/app/*
// @match        https://steamcommunity.com/id/*/recommended/*
// @match        https://steamcommunity.com/profiles/*/recommended/*
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_addStyle
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  var KNOWN = {
    h1: 1, h2: 1, h3: 1, b: 1, i: 1, u: 1, strike: 1, spoiler: 1,
    url: 1, quote: 1, code: 1, noparse: 1, list: 1, olist: 1, '*': 1,
    table: 1, tr: 1, th: 1, td: 1, hr: 1
  };
  var VOID = { hr: 1 };
  var RAW = { code: 1, noparse: 1 };
  var ZH = /schinese|zh/i.test((document.cookie.match(/Steam_Language=([^;]+)/) || [])[1] || document.documentElement.lang || '');

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function safeUrl(u) {
    u = String(u || '').trim();
    if (/^(https?:\/\/|steam:\/\/)/i.test(u)) return u;
    if (/^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(u)) return 'https://' + u;
    return '';
  }

  function rawToken(tk) {
    return '[' + (tk.close ? '/' : '') + tk.name +
      (tk.arg != null ? '=' + tk.arg : (tk.attrs ? ' ' + tk.attrs : '')) + ']';
  }

  function parseBB(src) {
    var tokens = [];
    var re = /\[(\/?)([a-zA-Z0-9*]+)([^\]\n]*)\]/g;
    var last = 0, m;
    while ((m = re.exec(src))) {
      if (m.index > last) tokens.push({ t: 'text', v: src.slice(last, m.index) });
      var rest = m[3];
      tokens.push({
        t: 'tag', close: m[1] === '/', name: m[2].toLowerCase(),
        arg: rest.charAt(0) === '=' ? rest.slice(1) : undefined,
        attrs: rest.charAt(0) === '=' ? '' : rest.trim()
      });
      last = re.lastIndex;
    }
    if (last < src.length) tokens.push({ t: 'text', v: src.slice(last) });

    var root = { name: 'root', children: [] };
    var stack = [root];
    function top() { return stack[stack.length - 1]; }
    function autoClose(names) {
      while (stack.length > 1 && names[top().name]) stack.pop();
    }
    for (var i = 0; i < tokens.length; i++) {
      var tk = tokens[i];
      if (tk.t === 'text') { top().children.push({ t: 'text', v: tk.v }); continue; }
      if (RAW[top().name]) {
        if (tk.close && tk.name === top().name) stack.pop();
        else top().children.push({ t: 'text', v: rawToken(tk) });
        continue;
      }
      if (!tk.close && KNOWN[tk.name]) {
        if (tk.name === '*') autoClose({ '*': 1 });
        if (tk.name === 'tr') autoClose({ td: 1, th: 1, tr: 1 });
        if (tk.name === 'td' || tk.name === 'th') autoClose({ td: 1, th: 1 });
        var node = { t: 'el', name: tk.name, arg: tk.arg, attrs: tk.attrs, children: [] };
        top().children.push(node);
        if (!VOID[tk.name]) stack.push(node);
      } else if (tk.close) {
        var idx = -1;
        for (var s = stack.length - 1; s > 0; s--) if (stack[s].name === tk.name) { idx = s; break; }
        if (idx > 0) stack.length = idx;
        else if (tk.name !== 'hr') top().children.push({ t: 'text', v: rawToken(tk) });
      } else {
        top().children.push({ t: 'text', v: rawToken(tk) });
      }
    }
    return root;
  }

  function rawInner(n) {
    var out = '';
    for (var c = 0; c < n.children.length; c++) {
      var ch = n.children[c];
      out += ch.t === 'text' ? ch.v : rawToken(ch);
    }
    return out;
  }

  var BLOCK_TAGS = { h1: 1, h2: 1, h3: 1, quote: 1, code: 1, list: 1, olist: 1, table: 1, hr: 1 };

  function renderLive(src) {
    var root = parseBB(src);
    var stack = [{ p: [], open: false }];
    function cur() { return stack[stack.length - 1]; }
    function openLine() { var t = cur(); if (!t.open) { t.p.push('<div class="sre-line">'); t.open = true; } }
    function closeLine() { var t = cur(); if (t.open) { t.p.push('</div>'); t.open = false; } }
    function plainText(v) {
      var parts = v.split('\n');
      for (var i = 0; i < parts.length; i++) {
        if (i > 0) closeLine();
        if (i === parts.length - 1 && parts[i] === '') break;
        openLine();
        cur().p.push(esc(parts[i]));
      }
    }
    function inlineKids(n) {
      var s = '';
      var skipNl = n.name === 'list' || n.name === 'olist' || n.name === 'tr' || n.name === 'table';
      for (var c = 0; c < n.children.length; c++) {
        var ch = n.children[c];
        if (skipNl && ch.t === 'text' && /^\n+$/.test(ch.v)) continue;
        s += inline(ch);
      }
      return s;
    }
    function inline(n) {
      if (n.t === 'text') return esc(n.v).replace(/\n/g, '<br>');
      var kids = inlineKids(n);
      switch (n.name) {
        case 'b': return '<b>' + kids + '</b>';
        case 'i': return '<i>' + kids + '</i>';
        case 'u': return '<span class="bb_underline">' + kids + '</span>';
        case 'strike': return '<span class="bb_strike">' + kids + '</span>';
        case 'spoiler': return '<span class="bb_spoiler">' + kids + '</span>';
        case 'noparse': return '<span class="bb_noparse">' + esc(rawInner(n)).replace(/\n/g, '<br>') + '</span>';
        case 'url': {
          var href = safeUrl(n.arg != null ? n.arg : rawInner(n));
          if (!href) return kids || esc(n.arg || '');
          return '<a class="bb_link" href="' + esc(href) + '" target="_blank" rel="noopener noreferrer">' + (kids || esc(href)) + '</a>';
        }
        case '*': return '<li>' + kids + '</li>';
        case 'tr': return '<tr>' + kids + '</tr>';
        case 'th': return '<th class="bb_table_th">' + (kids || '<br>') + '</th>';
        case 'td': return '<td class="bb_table_td">' + (kids || '<br>') + '</td>';
        default: return kids;
      }
    }
    function blockKids(n) {
      // 标签边界换行（[h1]\n 与 \n[/h1]）不属于内容，渲染时剥离，写回时由包装补回
      var kids = n.children.slice();
      if (kids.length && kids[0].t === 'text' && kids[0].v.charAt(0) === '\n') {
        kids[0] = { t: 'text', v: kids[0].v.slice(1) };
      }
      var lastK = kids[kids.length - 1];
      if (kids.length && lastK.t === 'text' && lastK.v.charAt(lastK.v.length - 1) === '\n') {
        kids[kids.length - 1] = { t: 'text', v: lastK.v.slice(0, -1) };
      }
      stack.push({ p: [], open: false });
      var prevBlock = false;
      for (var c = 0; c < kids.length; c++) {
        var ch = kids[c];
        if (ch.t === 'text') {
          var v = ch.v;
          if (prevBlock && v.charAt(0) === '\n') v = v.slice(1);
          prevBlock = false;
          if (v) plainText(v);
        } else if (BLOCK_TAGS[ch.name]) { closeLine(); cur().p.push(block(ch)); prevBlock = true; }
        else { openLine(); cur().p.push(inline(ch)); prevBlock = false; }
      }
      closeLine();
      return stack.pop().p.join('');
    }
    function block(n) {
      switch (n.name) {
        case 'h1': return '<div class="bb_h1">' + blockKids(n) + '</div>';
        case 'h2': return '<div class="bb_h2">' + blockKids(n) + '</div>';
        case 'h3': return '<div class="bb_h3">' + blockKids(n) + '</div>';
        case 'quote':
          return '<blockquote class="bb_blockquote"' + (n.arg ? ' data-author="' + esc(n.arg) + '"' : '') + '>' +
            (n.arg ? '<div class="bb_quote_author">' + esc(ZH ? '引用自 ' + n.arg + '：' : 'Originally posted by ' + n.arg + ':') + '</div>' : '') +
            blockKids(n) + '</blockquote>';
        case 'code': {
          var cl = esc(rawInner(n).replace(/^\n/, '').replace(/\n$/, '')).split('\n');
          var cs = '';
          for (var cli = 0; cli < cl.length; cli++) cs += '<div>' + (cl[cli] || '<br>') + '</div>';
          return '<div class="bb_code">' + cs + '</div>';
        }
        case 'list':
          return (n.arg === '1' ? '<ol class="bb_ul">' : '<ul class="bb_ul">') + inlineKids(n) + (n.arg === '1' ? '</ol>' : '</ul>');
        case 'olist': return '<ol class="bb_ul">' + inlineKids(n) + '</ol>';
        case 'table': {
          var at = n.attrs || '';
          var nb = /noborder=1/.test(at);
          var eq = /equalcells=1/.test(at);
          var cells = inlineKids(n);
          if (nb) cells = cells.replace(/class="bb_table_(th|td)"/g, 'class="bb_table_$1" style="border:none;"');
          return '<table class="bb_table"' + (at ? ' data-sre-attrs="' + esc(at) + '"' : '') +
            (eq ? ' style="width:100%;table-layout:fixed;"' : '') + '><tbody>' + cells + '</tbody></table>';
        }
        case 'hr': return '<hr class="bb_hr">';
        default: return inlineKids(n);
      }
    }
    var prevBlockRoot = false;
    for (var i = 0; i < root.children.length; i++) {
      var ch = root.children[i];
      if (ch.t === 'text') {
        var v = ch.v;
        if (prevBlockRoot && v.charAt(0) === '\n') v = v.slice(1);
        prevBlockRoot = false;
        if (v) plainText(v);
      } else if (BLOCK_TAGS[ch.name]) { closeLine(); cur().p.push(block(ch)); prevBlockRoot = true; }
      else { openLine(); cur().p.push(inline(ch)); prevBlockRoot = false; }
    }
    closeLine();
    return stack[0].p.join('') || '<div class="sre-line"><br></div>';
  }

  function isBlockEl(e) {
    if (!e || e.nodeType !== 1) return false;
    var c = e.className || '';
    return e.tagName === 'DIV' || e.tagName === 'P' || e.tagName === 'BLOCKQUOTE' ||
      e.tagName === 'UL' || e.tagName === 'OL' || e.tagName === 'TABLE' || e.tagName === 'HR' ||
      e.tagName === 'TD' || e.tagName === 'TH' ||
      /bb_h1|bb_h2|bb_h3|bb_code|sre-line/.test(c);
  }

  function serInline(node) {
    if (node.nodeType === 3) return node.nodeValue.replace(/\u200B/g, '');
    if (node.nodeType !== 1) return '';
    var e = node, tag = e.tagName, c = e.className || '';
    if (tag === 'BR') {
      var p = e.parentNode;
      // 独占子节点的 br 是 Chrome 的空占位符；块首/块尾的 br 是行占位残留，均非内容换行
      if (p && p.childNodes.length === 1) return '';
      if (p && isBlockEl(p) && (!e.previousSibling || !e.nextSibling)) return '';
      return '\n';
    }
    var kids = '';
    for (var i = 0; i < e.childNodes.length; i++) kids += serInline(e.childNodes[i]);
    if (tag === 'B' || tag === 'STRONG') return '[b]' + kids + '[/b]';
    if (tag === 'I' || tag === 'EM') return '[i]' + kids + '[/i]';
    if (tag === 'U' || /bb_underline/.test(c)) return '[u]' + kids + '[/u]';
    if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL' || /bb_strike/.test(c)) return '[strike]' + kids + '[/strike]';
    if (/bb_spoiler/.test(c)) return '[spoiler]' + kids + '[/spoiler]';
    if (/bb_noparse/.test(c)) return '[noparse]' + e.innerText + '[/noparse]';
    if (tag === 'A' && /bb_link/.test(c)) return '[url=' + e.getAttribute('href') + ']' + kids + '[/url]';
    if (tag === 'DIV' || tag === 'P') return kids + '\n';
    if (/bb_quote_author/.test(c)) return '';
    return kids;
  }

  function serBlocks(container) {
    var out = '';
    for (var i = 0; i < container.childNodes.length; i++) {
      var n = container.childNodes[i];
      if (n.nodeType === 3) { out += n.nodeValue + '\n'; continue; }
      if (n.nodeType !== 1) continue;
      if (/bb_quote_author/.test(n.className || '')) continue;
      if (n.tagName === 'BR') {
        if (n.previousSibling && n.nextSibling) out += '\n';
        continue;
      }
      out += serBlock(n);
    }
    return out;
  }

  function serBlock(e) {
    var tag = e.tagName, c = e.className || '';
    if (tag === 'HR' || /bb_hr/.test(c)) return '[hr][/hr]\n';
    if (/bb_h1|bb_h2|bb_h3/.test(c)) {
      var t = c.match(/bb_h([123])/)[1];
      return '[h' + t + ']\n' + serBlocks(e) + '[/h' + t + ']\n';
    }
    if (tag === 'BLOCKQUOTE' || /bb_blockquote/.test(c)) {
      var au = e.getAttribute('data-author');
      return '[quote' + (au ? '=' + au : '') + ']\n' + serBlocks(e) + '[/quote]\n';
    }
    if (/bb_code/.test(c)) {
      var txt = e.innerText.replace(/\n$/, '');
      return '[code]\n' + txt + '\n[/code]\n';
    }
    if (tag === 'UL' || tag === 'OL') {
      var lt = tag === 'OL' ? 'olist' : 'list';
      var s = '[' + lt + ']\n';
      for (var i = 0; i < e.children.length; i++) {
        var li = e.children[i];
        if (li.tagName !== 'LI') continue;
        var inner = '';
        for (var j = 0; j < li.childNodes.length; j++) inner += serInline(li.childNodes[j]);
        s += '[*]' + inner.replace(/\n$/, '') + '\n';
      }
      return s + '[/' + lt + ']\n';
    }
    if (tag === 'TABLE') {
      var at = e.getAttribute('data-sre-attrs') || '';
      var s2 = '[table' + (at ? ' ' + at : '') + ']\n';
      var rows = e.querySelectorAll('tr');
      for (var r = 0; r < rows.length; r++) {
        s2 += '[tr]';
        var cells = rows[r].children;
        for (var k = 0; k < cells.length; k++) {
          var cell = cells[k];
          var ct = cell.tagName === 'TH' ? 'th' : 'td';
          var ci = '';
          for (var q = 0; q < cell.childNodes.length; q++) ci += serInline(cell.childNodes[q]);
          s2 += '[' + ct + ']' + ci + '[/' + ct + ']';
        }
        s2 += '[/tr]\n';
      }
      return s2 + '[/table]\n';
    }
    if (tag === 'DIV' && e.querySelector('div')) return serBlocks(e);
    var inner2 = '';
    for (var m = 0; m < e.childNodes.length; m++) inner2 += serInline(e.childNodes[m]);
    if (tag === 'SPAN' || tag === 'B' || tag === 'I' || tag === 'A' || tag === 'U' || tag === 'S' || tag === 'STRONG' || tag === 'EM' || tag === 'DEL') {
      return serInline(e) + '\n';
    }
    return inner2 + '\n';
  }

  function serializeLive(box) {
    return serBlocks(box).replace(/\n$/, '');
  }

  var CHROME_CSS = [
    '.sre-col{width:100%;flex:0 1 auto;min-width:0;}',
    '.sre-wrap{margin-top:6px;}',
    '.sre-bar{display:flex;align-items:center;flex-wrap:nowrap;gap:2px;overflow-x:auto;}',
    '.sre-bar a{cursor:pointer;}',
    '.sre-bar a.btnv6_blue_hoverfade{flex:1 1 0;min-width:34px;height:24px;padding:0;display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;}',
    '.sre-bar a.btnv6_blue_hoverfade span{padding:0;}',
    '.sre-bar svg{display:block;}',
    'textarea#game_recommendation,textarea#ReviewEditTextArea{border:1px solid rgba(76,92,104,0.6)!important;border-radius:3px!important;}',
    '.sre-live{outline:none;overflow:auto;word-wrap:break-word;white-space:pre-wrap;cursor:text;}',
    '.sre-live .sre-line{min-height:1em;}',
    '.sre-live .bb_h1,.sre-live .bb_h2,.sre-live .bb_h3{display:block;margin:6px 0;}',
    '.sre-live .bb_quote_author{font-size:11px;color:#8f98a0;margin-bottom:4px;}',
    '.sre-live ol.bb_ul,.sre-live ol.bb_ul li{list-style:decimal;}',
    '.sre-live ul.bb_ul,.sre-live ul.bb_ul li{list-style:disc;}',
    '.sre-live .bb_ul{margin:6px 0;padding-left:22px;}',
    '.sre-live .bb_code{white-space:pre-wrap;}',
    '.sre-live .bb_code div{min-height:1em;}',
    '#sre-live-box .bb_table{border-collapse:collapse;margin:6px 0;}',
    '#sre-live-box .bb_table_th,#sre-live-box .bb_table_td{border:1px solid #4c5c68;padding:4px 8px;}',
    '.sre-live .bb_link{cursor:text;}'
  ].join('\n');

  var BB_FALLBACK_CSS = [
    '.bb_h1{display:block;font-size:20px;font-weight:600;color:#fff;margin:6px 0;}',
    '.bb_h2{display:block;font-size:17px;font-weight:600;color:#fff;margin:6px 0;}',
    '.bb_h3{display:block;font-size:15px;font-weight:600;color:#fff;margin:6px 0;}',
    '.bb_underline{text-decoration:underline;}',
    '.bb_strike{text-decoration:line-through;}',
    '.bb_spoiler{background:#000;color:#000;border-radius:2px;padding:0 2px;cursor:pointer;}',
    '.bb_spoiler:hover{color:#fff;}',
    '.bb_link{color:#67c1f5;text-decoration:none;}',
    '.bb_link:hover{text-decoration:underline;}',
    '.bb_blockquote{border-left:3px solid #4c5c68;margin:6px 0;padding:4px 10px;color:#9fb0bc;background:rgba(0,0,0,0.15);}',
    '.bb_code{font-family:Consolas,Menlo,monospace;background:rgba(0,0,0,0.3);border:1px solid #3a4a58;padding:6px 8px;margin:6px 0;white-space:pre-wrap;color:#c7d5e0;font-size:12px;}',
    '.bb_ul{margin:6px 0;padding-left:22px;}',
    '.bb_hr{border:0;border-top:1px solid #4c5c68;margin:8px 0;}',
    '.bb_quote_author{font-size:11px;color:#8f98a0;margin-bottom:4px;}'
  ].join('\n');

  function injectCss(text, id) {
    if (document.getElementById(id)) return;
    var s = document.createElement('style');
    s.id = id;
    s.textContent = text;
    document.head.appendChild(s);
  }

  function pageHasBBCss() {
    var p = document.createElement('span');
    p.className = 'bb_spoiler';
    p.style.cssText = 'position:absolute;visibility:hidden;';
    document.body.appendChild(p);
    var bg = getComputedStyle(p).backgroundColor;
    p.remove();
    return bg === 'rgb(0, 0, 0)';
  }

  function Enhancer(textarea) {
    this.ta = textarea;
    this.mode = 'live';
    this.build();
  }

  Enhancer.prototype.build = function () {
    var self = this;
    var ta = this.ta;

    var wrap = document.createElement('div');
    wrap.className = 'sre-wrap';

    var bar = document.createElement('div');
    bar.className = 'sre-bar';

    function btn(label, title, fn) {
      var a = document.createElement('a');
      a.className = 'btnv6_blue_hoverfade btn_small_thin';
      a.href = 'javascript:void(0)';
      var s = document.createElement('span');
      s.innerHTML = label;
      a.appendChild(s);
      if (title) a.title = title;
      a.addEventListener('mousedown', function (e) { e.preventDefault(); });
      a.addEventListener('click', function (e) { e.preventDefault(); fn(); });
      return a;
    }
    function cmd(textFn, liveFn) {
      return function () { if (self.mode === 'source') textFn(); else liveFn(); };
    }

    var SVG_OPEN = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">';
    var ICON_SPOILER = SVG_OPEN + '<path d="M2 8s2.2-3.8 6-3.8c.9 0 1.7.2 2.4.5"/><path d="M14 8s-2.2 3.8-6 3.8c-.9 0-1.7-.2-2.4-.5"/><circle cx="8" cy="8" r="1.6"/><line x1="3" y1="13" x2="13" y2="3"/></svg>';
    var ICON_HR = SVG_OPEN + '<line x1="2" y1="8" x2="14" y2="8"/></svg>';
    var ICON_UL = SVG_OPEN + '<circle cx="2.6" cy="4" r="1.1" fill="currentColor" stroke="none"/><circle cx="2.6" cy="8" r="1.1" fill="currentColor" stroke="none"/><circle cx="2.6" cy="12" r="1.1" fill="currentColor" stroke="none"/><line x1="6.5" y1="4" x2="14" y2="4"/><line x1="6.5" y1="8" x2="14" y2="8"/><line x1="6.5" y1="12" x2="14" y2="12"/></svg>';
    var ICON_OL = SVG_OPEN + '<text x="1" y="5.6" font-size="5.2" fill="currentColor" stroke="none" font-family="Helvetica,Arial,sans-serif">1</text><text x="1" y="9.6" font-size="5.2" fill="currentColor" stroke="none" font-family="Helvetica,Arial,sans-serif">2</text><text x="1" y="13.6" font-size="5.2" fill="currentColor" stroke="none" font-family="Helvetica,Arial,sans-serif">3</text><line x1="6.5" y1="4" x2="14" y2="4"/><line x1="6.5" y1="8" x2="14" y2="8"/><line x1="6.5" y1="12" x2="14" y2="12"/></svg>';
    var ICON_QUOTE = '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><path d="M6.8 4.2C4.6 5.2 3.2 7 3.2 9.3c0 1.6 1.1 2.7 2.6 2.7 1.4 0 2.4-1 2.4-2.3 0-1.3-.9-2.2-2.2-2.2-.2 0-.5 0-.7.1.3-1.2 1.2-2.2 2.4-2.8l-.9-.6z"/><path d="M12.8 4.2c-2.2 1-3.6 2.8-3.6 5.1 0 1.6 1.1 2.7 2.6 2.7 1.4 0 2.4-1 2.4-2.3 0-1.3-.9-2.2-2.2-2.2-.2 0-.5 0-.7.1.3-1.2 1.2-2.2 2.4-2.8l-.9-.6z"/></svg>';
    var ICON_TABLE = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="2" y="3" width="12" height="10" rx="1"/><line x1="2" y1="6.5" x2="14" y2="6.5"/><line x1="6.5" y1="6.5" x2="6.5" y2="13"/><line x1="10.5" y1="6.5" x2="10.5" y2="13"/></svg>';

    this.tabMode = btn('源码', '切换源码 / 预览（Typora 式即时预览）', function () { self.toggleMode(); });
    bar.appendChild(this.tabMode);

    [
      ['H1', '一级标题 [h1]（Ctrl+Alt+1）', cmd(function () { self.blockCmd('h1'); }, function () { self.liveHeading('h1'); })],
      ['H2', '二级标题 [h2]（Ctrl+Alt+2）', cmd(function () { self.blockCmd('h2'); }, function () { self.liveHeading('h2'); })],
      ['H3', '三级标题 [h3]（Ctrl+Alt+3）', cmd(function () { self.blockCmd('h3'); }, function () { self.liveHeading('h3'); })]
    ].forEach(function (c) { bar.appendChild(btn(c[0], c[1], c[2])); });
    [
      ['<b>B</b>', '粗体 [b]（Ctrl+B）', cmd(function () { self.inlineCmd('b'); }, function () { self.liveInline('b'); })],
      ['<u>U</u>', '下划线 [u]（Ctrl+U）', cmd(function () { self.inlineCmd('u'); }, function () { self.liveInline('u'); })],
      ['<i>I</i>', '斜体 [i]（Ctrl+I）', cmd(function () { self.inlineCmd('i'); }, function () { self.liveInline('i'); })],
      ['<s>S</s>', '删除线 [strike]', cmd(function () { self.inlineCmd('strike'); }, function () { self.liveInline('strike'); })],
      [ICON_SPOILER, '剧透 [spoiler]（Ctrl+Shift+S）', cmd(function () { self.inlineCmd('spoiler'); }, function () { self.liveInline('spoiler'); })]
    ].forEach(function (c) { bar.appendChild(btn(c[0], c[1], c[2])); });
    [
      [ICON_HR, '分割线 [hr][/hr]', cmd(function () { self.hrCmd(); }, function () { self.liveHr(); })]
    ].forEach(function (c) { bar.appendChild(btn(c[0], c[1], c[2])); });
    [
      [ICON_UL, '无序列表 [list]', cmd(function () { self.listCmd(false); }, function () { self.liveList(false); })],
      [ICON_OL, '有序列表 [olist]', cmd(function () { self.listCmd(true); }, function () { self.liveList(true); })],
      [ICON_QUOTE, '引用 [quote]', cmd(function () { self.blockCmd('quote'); }, function () { self.liveQuote(); })],
      ['&lt;/&gt;', '代码块 [code]', cmd(function () { self.blockCmd('code'); }, function () { self.liveCode(); })],
      [ICON_TABLE, '表格 [table]', cmd(function () { self.tableCmd(); }, function () { self.liveTable(); })]
    ].forEach(function (c) { bar.appendChild(btn(c[0], c[1], c[2])); });

    var live = document.createElement('div');
    live.className = 'sre-live';
    live.id = 'sre-live-box';
    live.contentEditable = 'true';
    live.spellcheck = false;
    var cs = getComputedStyle(ta);
    live.style.cssText = 'width:100%;box-sizing:border-box;' +
      'background-color:' + cs.backgroundColor + ';border:1px solid rgba(76,92,104,0.6);' +
      'border-radius:3px;color:' + cs.color + ';font-family:' + cs.fontFamily + ';font-size:' + cs.fontSize + ';' +
      'line-height:' + cs.lineHeight + ';padding:' + cs.paddingTop + ' ' + cs.paddingLeft + ';' +
      'box-shadow:' + cs.boxShadow + ';min-height:' + Math.max(ta.offsetHeight || 0, 160) + 'px;';
    live.innerHTML = renderLive(ta.value);
    this.live = live;
    this.ensureTrailingLine();

    wrap.appendChild(bar);
    // 商店页 .content 是 flex 行布局，需同宽列容器包住输入框与工具栏
    var col = document.createElement('div');
    col.className = 'sre-col';
    ta.parentElement.insertBefore(col, ta);
    col.appendChild(live);
    col.appendChild(ta);
    ta.style.width = '100%';
    ta.style.boxSizing = 'border-box';
    ta.style.display = 'none';
    col.appendChild(wrap);

    live.addEventListener('input', function () { self.syncFromLive(); self.liveMarkdown(); });
    live.addEventListener('keydown', function (e) { self.onKey(e, 'live'); });
    live.addEventListener('click', function (e) {
      var a = e.target.closest ? e.target.closest('a.bb_link') : null;
      if (a) { e.preventDefault(); return; }
      if (e.target === live) {
        var cb2 = self.caretBlock();
        if (cb2 && !/sre-line/.test(cb2.className || '')) {
          self.ensureTrailingLine();
          self.setCaret(self.live.lastElementChild, false);
          self.syncFromLive();
        }
      }
    });
    live.addEventListener('paste', function (e) {
      e.preventDefault();
      var t = (e.clipboardData || window.clipboardData).getData('text/plain');
      document.execCommand('insertText', false, t);
    });
    ta.addEventListener('input', function () {
      self.markdownRules();
    });
    ta.addEventListener('keydown', function (e) { self.onKey(e, 'source'); });
  };

  // 末尾是块级元素时补一个可点击可输入的空行，保证光标能落到块外
  Enhancer.prototype.ensureTrailingLine = function () {
    var last = this.live.lastElementChild;
    if (last && /sre-line/.test(last.className || '')) return;
    var d = document.createElement('div');
    d.className = 'sre-line';
    d.innerHTML = '<br>';
    this.live.appendChild(d);
  };

  Enhancer.prototype.syncFromLive = function () {
    this.sanitizeLive();
    this.ta.value = serializeLive(this.live);
  };

  // Chrome 会把删除格式化内容后的"输入样式"以 font/纯 style span 形式带进后续输入，需清掉
  Enhancer.prototype.sanitizeLive = function () {
    var junk = this.live.querySelectorAll('font, span:not([class])');
    for (var i = 0; i < junk.length; i++) {
      var j = junk[i];
      if (!j.parentNode) continue;
      while (j.firstChild) j.parentNode.insertBefore(j.firstChild, j);
      j.parentNode.removeChild(j);
    }
    var sel = window.getSelection();
    var anchor = sel.rangeCount ? sel.getRangeAt(0).startContainer : null;
    var ws = this.live.querySelectorAll('.bb_spoiler, .bb_noparse, .bb_underline, .bb_strike');
    for (var k = 0; k < ws.length; k++) {
      var w = ws[k];
      if (!w.parentNode) continue;
      var cls = w.className;
      var inner = w.querySelector('.' + cls.split(' ').join('.'));
      if (inner) {
        while (inner.firstChild) w.insertBefore(inner.firstChild, inner);
        w.removeChild(inner);
      }
      if (w.textContent.replace(/\u200B/g, '') === '' && !(anchor && (w === anchor || w.contains(anchor)))) {
        w.parentNode.removeChild(w);
      }
    }
  };

  Enhancer.prototype.toggleMode = function () {
    if (this.mode === 'live') {
      this.syncFromLive();
      this.mode = 'source';
      this.live.style.display = 'none';
      this.ta.style.display = '';
      this.tabMode.firstElementChild.textContent = '预览';
      this.tabMode.classList.add('btn_active');
      this.ta.focus();
    } else {
      this.mode = 'live';
      this.live.innerHTML = renderLive(this.ta.value);
      this.ensureTrailingLine();
      this.ta.style.display = 'none';
      this.live.style.display = '';
      this.tabMode.firstElementChild.textContent = '源码';
      this.tabMode.classList.remove('btn_active');
      this.live.focus();
    }
  };

  Enhancer.prototype.liveRange = function () {
    var sel = window.getSelection();
    if (!sel.rangeCount) return null;
    var r = sel.getRangeAt(0);
    if (!this.live.contains(r.commonAncestorContainer)) return null;
    return r;
  };

  Enhancer.prototype.caretBlock = function () {
    var r = this.liveRange();
    if (!r) return null;
    var n = r.startContainer;
    if (n.nodeType === 3) n = n.parentNode;
    while (n && n.parentNode !== this.live) n = n.parentNode;
    return n && n.parentNode === this.live ? n : null;
  };

  Enhancer.prototype.caretCell = function () {
    var r = this.liveRange();
    if (!r) return null;
    var n = r.startContainer;
    if (n.nodeType === 3) n = n.parentNode;
    while (n && n !== this.live && n.tagName !== 'TD' && n.tagName !== 'TH') n = n.parentNode;
    return n && n !== this.live ? n : null;
  };

  Enhancer.prototype.selectedBlocks = function () {
    var r = this.liveRange();
    if (!r) return [];
    var blocks = [];
    for (var i = 0; i < this.live.children.length; i++) {
      var b = this.live.children[i];
      if (r.intersectsNode(b)) blocks.push(b);
    }
    if (!blocks.length) {
      var cb = this.caretBlock();
      if (cb) blocks.push(cb);
    }
    return blocks;
  };

  Enhancer.prototype.setCaret = function (node, atEnd) {
    var sel = window.getSelection();
    var r = document.createRange();
    r.selectNodeContents(node);
    r.collapse(!atEnd);
    sel.removeAllRanges();
    sel.addRange(r);
  };

  Enhancer.prototype.afterCommand = function () {
    this.syncFromLive();
    this.live.focus();
  };

  Enhancer.prototype.liveInline = function (tag) {
    var r = this.liveRange();
    if (!r) { this.live.focus(); r = this.liveRange(); }
    if (!r) return;
    function makeEl() {
      var e;
      if (tag === 'b') e = document.createElement('b');
      else if (tag === 'i') e = document.createElement('i');
      else if (tag === 'u') { e = document.createElement('span'); e.className = 'bb_underline'; }
      else if (tag === 'strike') { e = document.createElement('span'); e.className = 'bb_strike'; }
      else { e = document.createElement('span'); e.className = 'bb_spoiler'; }
      return e;
    }
    function wrapRange(rr) {
      var e = makeEl();
      if (rr.collapsed) {
        rr.insertNode(e);
        e.textContent = '\u200B';
        return e;
      }
      try { rr.surroundContents(e); }
      catch (err) { e.appendChild(rr.extractContents()); rr.insertNode(e); }
      return e;
    }
    var blocks = this.selectedBlocks();
    var multi = r.commonAncestorContainer === this.live || blocks.length > 1;
    var wasCollapsed = r.collapsed;
    var last = null;
    if (multi && blocks.length) {
      var targets = [];
      for (var b = 0; b < blocks.length; b++) {
        var innerBlocks = blocks[b].querySelectorAll('div.sre-line, div.bb_h1, div.bb_h2, div.bb_h3');
        if (innerBlocks.length) {
          for (var t = 0; t < innerBlocks.length; t++) targets.push(innerBlocks[t]);
        } else targets.push(blocks[b]);
      }
      for (var i = 0; i < targets.length; i++) {
        var br = document.createRange();
        br.selectNodeContents(targets[i]);
        last = wrapRange(br);
      }
    } else {
      last = wrapRange(r);
    }
    if (last) {
      if (wasCollapsed) this.setCaret(last, true);
      else {
        // 选区套用样式后光标落到样式外侧，后续输入为普通文本
        var tn = document.createTextNode('\u200B');
        last.parentNode.insertBefore(tn, last.nextSibling);
        var sel2 = window.getSelection();
        var rr2 = document.createRange();
        rr2.setStart(tn, 1);
        rr2.collapse(true);
        sel2.removeAllRanges();
        sel2.addRange(rr2);
      }
    }
    this.afterCommand();
  };

  Enhancer.prototype.liveHeading = function (tag) {
    if (this.caretCell()) return;
    var blocks = this.selectedBlocks();
    for (var i = 0; i < blocks.length; i++) {
      var b = blocks[i];
      var c = b.className || '';
      if (/bb_h[123]/.test(c)) {
        if (c.match(new RegExp('bb_' + tag))) {
          var par = b.parentNode;
          var run = null;
          while (b.firstChild) {
            var ch = b.firstChild;
            if (ch.nodeType === 1 && isBlockEl(ch)) {
              run = null;
              par.insertBefore(ch, b);
            } else {
              if (!run) {
                run = document.createElement('div');
                run.className = 'sre-line';
                par.insertBefore(run, b);
              }
              run.appendChild(ch);
            }
          }
          par.removeChild(b);
        } else b.className = 'bb_' + tag;
      } else if (b.tagName === 'DIV' || b.tagName === 'P') {
        b.className = 'bb_' + tag;
      }
    }
    this.afterCommand();
  };

  Enhancer.prototype.liveQuote = function () {
    if (this.caretCell()) return;
    var cb = this.caretBlock();
    if (cb && cb.tagName === 'BLOCKQUOTE') {
      var parent = cb.parentNode;
      while (cb.firstChild) {
        var ch = cb.firstChild;
        if (/bb_quote_author/.test(ch.className || '')) { cb.removeChild(ch); continue; }
        if (ch.nodeType === 1 && !isBlockEl(ch)) {
          var d = document.createElement('div');
          d.className = 'sre-line';
          d.appendChild(ch);
          parent.insertBefore(d, cb);
        } else parent.insertBefore(ch, cb);
      }
      parent.removeChild(cb);
      this.afterCommand();
      return;
    }
    var blocks = this.selectedBlocks();
    if (!blocks.length) return;
    var bq = document.createElement('blockquote');
    bq.className = 'bb_blockquote';
    blocks[0].parentNode.insertBefore(bq, blocks[0]);
    for (var i = 0; i < blocks.length; i++) bq.appendChild(blocks[i]);
    this.afterCommand();
  };

  Enhancer.prototype.liveCode = function () {
    if (this.caretCell()) return;
    var cb = this.caretBlock();
    if (cb && /bb_code/.test(cb.className || '')) {
      var lines = cb.innerText.replace(/\n$/, '').split('\n');
      var parent2 = cb.parentNode;
      for (var j = 0; j < lines.length; j++) {
        var d2 = document.createElement('div');
        d2.className = 'sre-line';
        if (lines[j]) d2.textContent = lines[j]; else d2.innerHTML = '<br>';
        parent2.insertBefore(d2, cb);
      }
      parent2.removeChild(cb);
      this.afterCommand();
      return;
    }
    var blocks = this.selectedBlocks();
    if (!blocks.length) return;
    var txt = blocks.map(function (b) { return b.innerText.replace(/\n$/, ''); }).join('\n');
    var code = document.createElement('div');
    code.className = 'bb_code';
    var cls = txt.split('\n');
    var chs = '';
    for (var cli = 0; cli < cls.length; cli++) chs += '<div>' + (esc(cls[cli]) || '<br>') + '</div>';
    code.innerHTML = chs;
    blocks[0].parentNode.insertBefore(code, blocks[0]);
    for (var i = 0; i < blocks.length; i++) blocks[i].parentNode.removeChild(blocks[i]);
    this.setCaret(code, true);
    this.afterCommand();
  };

  Enhancer.prototype.liveList = function (ordered) {
    if (this.caretCell()) return;
    var cb = this.caretBlock();
    var inList = cb && (cb.tagName === 'UL' || cb.tagName === 'OL');
    if (inList) {
      var parent3 = cb.parentNode;
      var items = cb.children;
      while (items.length) {
        var li = items[0];
        var d3 = document.createElement('div');
        d3.className = 'sre-line';
        while (li.firstChild) d3.appendChild(li.firstChild);
        parent3.insertBefore(d3, cb);
        cb.removeChild(li);
      }
      parent3.removeChild(cb);
      this.afterCommand();
      return;
    }
    var blocks = this.selectedBlocks();
    if (!blocks.length) return;
    var ul = document.createElement(ordered ? 'ol' : 'ul');
    ul.className = 'bb_ul';
    blocks[0].parentNode.insertBefore(ul, blocks[0]);
    for (var i = 0; i < blocks.length; i++) {
      var li2 = document.createElement('li');
      while (blocks[i].firstChild) li2.appendChild(blocks[i].firstChild);
      ul.appendChild(li2);
      blocks[i].parentNode.removeChild(blocks[i]);
    }
    this.afterCommand();
  };

  Enhancer.prototype.liveHr = function () {
    if (this.caretCell()) return;
    var cb = this.caretBlock();
    var hr = document.createElement('hr');
    hr.className = 'bb_hr';
    var line = document.createElement('div');
    line.className = 'sre-line';
    line.innerHTML = '<br>';
    if (cb && cb.parentNode === this.live && /sre-line/.test(cb.className || '') && cb.textContent === '') {
      cb.parentNode.replaceChild(hr, cb);
      cb.parentNode.insertBefore(line, hr.nextSibling);
    } else if (cb && cb.parentNode === this.live) {
      cb.parentNode.insertBefore(hr, cb.nextSibling);
      cb.parentNode.insertBefore(line, hr.nextSibling);
    } else {
      this.live.appendChild(hr);
      this.live.appendChild(line);
    }
    this.setCaret(line, false);
    this.afterCommand();
  };

  Enhancer.prototype.liveLink = function () {
    var url = window.prompt('链接地址（http/https/steam）：', 'https://');
    if (!url) return;
    url = safeUrl(url);
    if (!url) { window.alert('仅支持 http/https/steam 链接'); return; }
    var r = this.liveRange();
    if (!r) return;
    var a = document.createElement('a');
    a.className = 'bb_link';
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    if (r.collapsed) {
      a.textContent = url;
      r.insertNode(a);
    } else {
      try { r.surroundContents(a); }
      catch (err) { a.appendChild(r.extractContents()); r.insertNode(a); }
    }
    this.setCaret(a, true);
    this.afterCommand();
  };

  Enhancer.prototype.liveTable = function () {
    if (this.caretCell()) return;
    var t = document.createElement('table');
    t.className = 'bb_table';
    t.innerHTML = '<tbody><tr><th class="bb_table_th">标题1</th><th class="bb_table_th">标题2</th></tr>' +
      '<tr><td class="bb_table_td">内容1</td><td class="bb_table_td">内容2</td></tr></tbody>';
    var cb = this.caretBlock();
    if (cb && cb.parentNode === this.live && /sre-line/.test(cb.className || '') && cb.textContent === '') cb.parentNode.replaceChild(t, cb);
    else if (cb && cb.parentNode === this.live) cb.parentNode.insertBefore(t, cb.nextSibling);
    else this.live.appendChild(t);
    var line = document.createElement('div');
    line.className = 'sre-line';
    line.innerHTML = '<br>';
    t.parentNode.insertBefore(line, t.nextSibling);
    this.setCaret(t.querySelector('th'), false);
    this.afterCommand();
  };

  Enhancer.prototype.onKey = function (e, mode) {
    var mod = e.ctrlKey || e.metaKey;
    if (mode === 'live' && e.key === 'Enter' && !e.shiftKey && !mod) {
      var cb = this.caretBlock();
      if (cb && cb.parentNode === this.live && (cb.tagName === 'DIV' || cb.tagName === 'P') && !/bb_code/.test(cb.className || '')) {
        e.preventDefault();
        var r = this.liveRange();
        var nd = document.createElement('div');
        nd.className = 'sre-line';
        if (r) {
          var tail = document.createRange();
          tail.selectNodeContents(cb);
          tail.setStart(r.startContainer, r.startOffset);
          nd.appendChild(tail.extractContents());
        }
        if (!nd.childNodes.length || nd.textContent === '') nd.innerHTML = '<br>';
        if (!cb.childNodes.length) cb.innerHTML = '<br>';
        cb.parentNode.insertBefore(nd, cb.nextSibling);
        this.setCaret(nd, false);
        this.syncFromLive();
        return;
      }
      if (cb && cb.tagName === 'LI' && cb.textContent === '') {
        e.preventDefault();
        var list = cb.parentNode;
        var d = document.createElement('div');
        d.className = 'sre-line';
        d.innerHTML = '<br>';
        list.parentNode.insertBefore(d, list.nextSibling);
        list.removeChild(cb);
        if (!list.children.length) list.parentNode.removeChild(list);
        this.setCaret(d, false);
        this.syncFromLive();
        return;
      }
      var cell = this.caretCell();
      if (cell) {
        e.preventDefault();
        var row = cell.parentNode;
        var body = row.parentNode;
        var table = body.parentNode && body.parentNode.tagName === 'TABLE' ? body.parentNode : body;
        var idx = [].indexOf.call(row.children, cell);
        var rowEmpty = true;
        for (var ci = 0; ci < row.children.length; ci++) {
          if (row.children[ci].textContent.replace(/\s/g, '') !== '') { rowEmpty = false; break; }
        }
        var nextRow = row.nextElementSibling;
        if (rowEmpty && !nextRow) {
          var anchor = table.nextSibling;
          body.removeChild(row);
          if (!body.children.length) table.parentNode.removeChild(table);
          var line = anchor && anchor.nodeType === 1 && /sre-line/.test(anchor.className || '') ? anchor : null;
          if (!line) {
            line = document.createElement('div');
            line.className = 'sre-line';
            line.innerHTML = '<br>';
            if (anchor && anchor.parentNode === this.live) this.live.insertBefore(line, anchor);
            else this.live.appendChild(line);
          }
          this.setCaret(line, false);
        } else if (nextRow) {
          this.setCaret(nextRow.children[Math.min(idx, nextRow.children.length - 1)], false);
        } else {
          var nr = document.createElement('tr');
          for (var ni = 0; ni < row.children.length; ni++) {
            var nc = document.createElement('td');
            nc.className = 'bb_table_td';
            nc.innerHTML = '<br>';
            nr.appendChild(nc);
          }
          body.insertBefore(nr, row.nextSibling);
          this.setCaret(nr.children[Math.min(idx, nr.children.length - 1)], false);
        }
        this.syncFromLive();
        return;
      }
      if (cb && /bb_code/.test(cb.className || '')) {
        var rcode = this.liveRange();
        if (rcode) {
          var post = document.createRange();
          post.selectNodeContents(cb);
          post.setStart(rcode.startContainer, rcode.startOffset);
          var ln0 = rcode.startContainer;
          if (ln0.nodeType === 3) ln0 = ln0.parentNode;
          while (ln0 && ln0.parentNode !== cb) ln0 = ln0.parentNode;
          var lineEmpty = ln0 && ln0 !== cb && ln0.textContent.replace(/\u200B/g, '') === '';
          if (post.toString() === '' && lineEmpty) {
            e.preventDefault();
            if (ln0.parentNode === cb && ln0.textContent === '') cb.removeChild(ln0);
            var cd = document.createElement('div');
            cd.className = 'sre-line';
            cd.innerHTML = '<br>';
            if (!cb.childNodes.length) {
              cb.parentNode.insertBefore(cd, cb);
              cb.parentNode.removeChild(cb);
            } else cb.parentNode.insertBefore(cd, cb.nextSibling);
            this.setCaret(cd, false);
            this.syncFromLive();
            return;
          }
        }
      }
    }
    if (!mod) return;
    var k = e.key.toLowerCase();
    var live = mode === 'live';
    if (e.shiftKey && k === 's') { e.preventDefault(); live ? this.liveInline('spoiler') : this.inlineCmd('spoiler'); }
    else if (e.altKey && (k === '1' || k === '2' || k === '3')) { e.preventDefault(); live ? this.liveHeading('h' + k) : this.blockCmd('h' + k); }
    else if (k === 'b') { e.preventDefault(); live ? this.liveInline('b') : this.inlineCmd('b'); }
    else if (k === 'i') { e.preventDefault(); live ? this.liveInline('i') : this.inlineCmd('i'); }
    else if (k === 'u') { e.preventDefault(); live ? this.liveInline('u') : this.inlineCmd('u'); }
    else if (k === 'k') { e.preventDefault(); live ? this.liveLink() : this.linkCmd(); }
  };

  Enhancer.prototype.liveMarkdown = function () {
    var stray = [].slice.call(this.live.childNodes);
    for (var s = 0; s < stray.length; s++) {
      var sn = stray[s];
      if ((sn.nodeType === 3 && sn.nodeValue !== '') || (sn.nodeType === 1 && sn.tagName === 'BR')) {
        var wd = document.createElement('div');
        wd.className = 'sre-line';
        this.live.insertBefore(wd, sn);
        wd.appendChild(sn);
      }
    }
    var r = this.liveRange();
    if (!r || !r.collapsed) return;
    var tops = [].slice.call(this.live.children);
    if (tops.length === 1) {
      var t0 = tops[0], c0 = t0.className || '';
      var isWrap = /bb_h[123]|bb_blockquote|bb_code|bb_ul/.test(c0) ||
        t0.tagName === 'UL' || t0.tagName === 'OL' || t0.tagName === 'TABLE' || t0.tagName === 'BLOCKQUOTE';
      if (isWrap && t0.innerText.trim() === '') {
        var pd = document.createElement('div');
        pd.className = 'sre-line';
        pd.innerHTML = '<br>';
        this.live.replaceChild(pd, t0);
        this.setCaret(pd, false);
        this.syncFromLive();
        return;
      }
    }
    var cb = this.caretBlock();
    if (!cb || cb.tagName !== 'DIV') return;
    var c = cb.className || '';
    if (!/sre-line/.test(c) && c !== '') return;
    if (cb.querySelector('b,i,u,s,span,a,div,blockquote,ul,ol,table')) return;
    var text = cb.textContent;
    var n = r.startContainer;
    var off = r.startOffset;
    if (n.nodeType === 3) {
      var prev = n.previousSibling;
      while (prev) { off += (prev.textContent || '').length; prev = prev.previousSibling; }
    }
    if (off !== text.length) return;
    var m;
    if ((m = /^(#{1,3}) $/.exec(text))) {
      cb.className = 'bb_h' + m[1].length;
      cb.innerHTML = '<br>';
      this.setCaret(cb, false);
      this.syncFromLive();
      return;
    }
    if (/^> $/.test(text)) {
      var bq = document.createElement('blockquote');
      bq.className = 'bb_blockquote';
      var dl = document.createElement('div');
      dl.className = 'sre-line';
      dl.innerHTML = '<br>';
      bq.appendChild(dl);
      cb.parentNode.replaceChild(bq, cb);
      this.setCaret(dl, false);
      this.syncFromLive();
      return;
    }
    if ((m = /^(-|1\.) $/.exec(text))) {
      var ul = document.createElement(m[1] === '-' ? 'ul' : 'ol');
      ul.className = 'bb_ul';
      var li = document.createElement('li');
      li.innerHTML = '<br>';
      ul.appendChild(li);
      cb.parentNode.replaceChild(ul, cb);
      this.setCaret(li, false);
      this.syncFromLive();
      return;
    }
    if (text === '---') {
      var hr = document.createElement('hr');
      hr.className = 'bb_hr';
      var nl = document.createElement('div');
      nl.className = 'sre-line';
      nl.innerHTML = '<br>';
      cb.parentNode.replaceChild(hr, cb);
      hr.parentNode.insertBefore(nl, hr.nextSibling);
      this.setCaret(nl, false);
      this.syncFromLive();
      return;
    }
    var nt = null;
    if ((m = /\*\*([^*\n]+)\*\* $/.exec(text))) nt = text.slice(0, m.index) + '[b]' + m[1] + '[/b] ';
    else if ((m = /~~([^~\n]+)~~ $/.exec(text))) nt = text.slice(0, m.index) + '[strike]' + m[1] + '[/strike] ';
    else if ((m = /(^|[^*])\*([^*\n]+)\* $/.exec(text))) nt = text.slice(0, m.index + m[1].length) + '[i]' + m[2] + '[/i] ';
    if (nt != null) {
      cb.innerHTML = renderLive(nt).replace(/^<div class="sre-line">/, '').replace(/<\/div>$/, '');
      this.setCaret(cb, true);
      this.syncFromLive();
    }
  };

  Enhancer.prototype.replaceRange = function (a, b, text, caret) {
    var ta = this.ta;
    ta.value = ta.value.slice(0, a) + text + ta.value.slice(b);
    ta.selectionStart = ta.selectionEnd = caret;
    ta.focus();
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  };

  Enhancer.prototype.wrapSel = function (open, close) {
    var ta = this.ta;
    var a = ta.selectionStart, b = ta.selectionEnd;
    var sel = ta.value.slice(a, b);
    this.replaceRange(a, b, open + sel + close, a + open.length + sel.length);
    ta.selectionStart = a + open.length;
    ta.selectionEnd = a + open.length + sel.length;
  };

  Enhancer.prototype.lineRange = function () {
    var ta = this.ta;
    var v = ta.value;
    var ls = v.lastIndexOf('\n', ta.selectionStart - 1) + 1;
    var le = v.indexOf('\n', ta.selectionEnd);
    if (le < 0) le = v.length;
    return [ls, le];
  };

  Enhancer.prototype.inlineCmd = function (tag) {
    this.wrapSel('[' + tag + ']', '[/' + tag + ']');
  };

  Enhancer.prototype.blockCmd = function (tag) {
    var r = this.lineRange();
    var body = this.ta.value.slice(r[0], r[1]);
    var open = '[' + tag + ']\n';
    this.replaceRange(r[0], r[1], open + body + '\n[/' + tag + ']', r[0] + open.length + body.length);
    this.ta.selectionStart = r[0] + open.length;
    this.ta.selectionEnd = r[0] + open.length + body.length;
  };

  Enhancer.prototype.hrCmd = function () {
    var ta = this.ta;
    var a = ta.selectionStart;
    this.replaceRange(a, ta.selectionEnd, '\n[hr][/hr]\n', a + 12);
  };

  Enhancer.prototype.listCmd = function (ordered) {
    var r = this.lineRange();
    var body = this.ta.value.slice(r[0], r[1]);
    var tag = ordered ? 'olist' : 'list';
    var items = body.split('\n').map(function (l) { return '[*]' + l; }).join('\n');
    var open = '[' + tag + ']\n';
    this.replaceRange(r[0], r[1], open + items + '\n[/' + tag + ']', r[0] + open.length + items.length);
    this.ta.selectionStart = r[0] + open.length;
    this.ta.selectionEnd = r[0] + open.length + items.length;
  };

  Enhancer.prototype.linkCmd = function () {
    var url = window.prompt('链接地址（http/https/steam）：', 'https://');
    if (!url) return;
    url = safeUrl(url);
    if (!url) { window.alert('仅支持 http/https/steam 链接'); return; }
    this.wrapSel('[url=' + url + ']', '[/url]');
  };

  Enhancer.prototype.tableCmd = function () {
    var ta = this.ta;
    var a = ta.selectionStart;
    var tpl = '[table]\n[tr][th]标题1[/th][th]标题2[/th][/tr]\n[tr][td]内容1[/td][td]内容2[/td][/tr]\n[/table]';
    this.replaceRange(a, ta.selectionEnd, tpl, a + tpl.length);
  };

  Enhancer.prototype.markdownRules = function () {
    var ta = this.ta;
    if (ta.selectionStart !== ta.selectionEnd) return;
    var v = ta.value, p = ta.selectionStart;
    var ls = v.lastIndexOf('\n', p - 1) + 1;
    var le = v.indexOf('\n', p);
    if (le < 0) le = v.length;
    var before = v.slice(ls, p);
    var rest = v.slice(p, le);
    var m;
    if ((m = /\*\*([^*\n]+)\*\* $/.exec(before))) {
      var rb = '[b]' + m[1] + '[/b] ';
      this.replaceRange(ls + m.index, p, rb, ls + m.index + rb.length);
      return;
    }
    if ((m = /~~([^~\n]+)~~ $/.exec(before))) {
      var rs = '[strike]' + m[1] + '[/strike] ';
      this.replaceRange(ls + m.index, p, rs, ls + m.index + rs.length);
      return;
    }
    if ((m = /(^|[^*])\*([^*\n]+)\* $/.exec(before))) {
      var st = ls + m.index + m[1].length;
      var ri = '[i]' + m[2] + '[/i] ';
      this.replaceRange(st, p, ri, st + ri.length);
      return;
    }
    var hm = /^(#{1,3}) $/.exec(before);
    if (hm) {
      var ht = 'h' + hm[1].length;
      var ho = '[' + ht + ']';
      this.replaceRange(ls, le, ho + rest + '[/' + ht + ']', ls + ho.length + rest.length);
      return;
    }
    if (before === '> ') {
      this.replaceRange(ls, le, '[quote]' + rest + '[/quote]', ls + 7 + rest.length);
      return;
    }
    if (before === '- ' || before === '1. ') {
      var lt = before === '- ' ? 'list' : 'olist';
      var lo = '[' + lt + ']\n[*]';
      this.replaceRange(ls, le, lo + rest + '\n[/' + lt + ']', ls + lo.length + rest.length);
      return;
    }
    if (before === '---' && p === le) {
      this.replaceRange(ls, le, '[hr][/hr]\n', ls + 11);
    }
  };

  var SELECTORS = ['#game_recommendation', '#ReviewEditTextArea'];

  function attach(ta) {
    if (ta.__sre || !ta.parentElement) return;
    ta.__sre = new Enhancer(ta);
  }

  function scan() {
    for (var i = 0; i < SELECTORS.length; i++) {
      var list = document.querySelectorAll(SELECTORS[i]);
      for (var j = 0; j < list.length; j++) attach(list[j]);
    }
  }

  function init() {
    injectCss(CHROME_CSS, 'sre-chrome-css');
    if (!pageHasBBCss()) injectCss(BB_FALLBACK_CSS, 'sre-bb-css');
    scan();
    var pending = false;
    var mo = new MutationObserver(function () {
      if (pending) return;
      pending = true;
      requestAnimationFrame(function () { pending = false; scan(); });
    });
    mo.observe(document.body, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
