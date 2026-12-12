// ==UserScript==
// @name         Steam Reviews Enhancer
// @namespace    https://steamcommunity.com/
// @author       beerlee
// @license      MIT
// @version      1.2.0
// @description  steam 评测书写增强工具，输入框内即时预览：按Steam官方样式渲染，所见即所得。 / A live preview editor for Steam review textareas, rendering as you type with Steam's own styles.
// @icon         https://raw.githubusercontent.com/beerleexc/Steam-Reviews-Enhancer/refs/heads/main/assets/icon.svg
// @supportURL   https://github.com/beerleexc/Steam-Reviews-Enhancer/issues/
// @match        https://store.steampowered.com/app/*
// @match        https://steamcommunity.com/id/*/recommended/*
// @match        https://steamcommunity.com/profiles/*/recommended/*
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_addStyle
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  var ALIAS = { s: 'strike', sp: 'spoiler', q: 'quote', ul: 'list', ol: 'olist' };
  var KNOWN = {
    h1: 1, h2: 1, h3: 1, b: 1, i: 1, u: 1, strike: 1, spoiler: 1,
    url: 1, quote: 1, code: 1, noparse: 1, list: 1, olist: 1, '*': 1,
    table: 1, tr: 1, th: 1, td: 1, hr: 1
  };
  var VOID = { hr: 1 };
  var RAW = { code: 1, noparse: 1 };
  var AUTO_CLOSE = { '*': { '*': 1 }, tr: { td: 1, th: 1, tr: 1 }, td: { td: 1, th: 1 }, th: { td: 1, th: 1 } };
  var ZW = '\u200B';
  var PAGE_LANG = (document.cookie.match(/Steam_Language=([^;]+)/) || [])[1] || '';
  var ZH = (!PAGE_LANG || isZhLang(PAGE_LANG)) && isZhLang(navigator.language || document.documentElement.lang || '');

  function isZhLang(v) {
    return /^(zh|schinese|tchinese)/i.test(v);
  }

  function L(zh, en) {
    return ZH ? zh : en;
  }

  function noZw(s) {
    return s.replace(/\u200B/g, '');
  }

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // ========== BBCode → Markdown 转换器 ==========

  function bbSerialize(n) {
    if (n.t === 'text') return n.v;
    var kids = '';
    for (var i = 0; i < n.children.length; i++) kids += bbSerialize(n.children[i]);
    if (VOID[n.name]) return '[' + n.name + '][/' + n.name + ']';
    var open = '[' + n.name;
    if (n.arg != null) open += '=' + n.arg;
    if (n.attrs) open += ' ' + n.attrs;
    open += ']';
    return open + kids + '[/' + n.name + ']';
  }

  function mdNode(n) {
    if (n.t === 'text') return n.v.replace(/([\\`*_{}\[\]()#+\-.!|])/g, '\\$1');
    var kids = mdChildren(n.children);
    switch (n.name) {
      case 'b': return '**' + kids + '**';
      case 'i': return '_' + kids + '_';
      case 'strike': return '~~' + kids + '~~';
      case 'url': {
        var href = safeUrl(n.arg != null ? n.arg : rawInner(n));
        if (!href) return kids || '';
        var label = kids || href;
        return label === href ? ('<' + href + '>') : ('[' + label + '](' + href + ')');
      }
      case 'code': return '`' + rawInner(n).replace(/`/g, '\\`') + '`';
      case '*':
      case 'td':
      case 'th':
      case 'tr': return kids;
      case 'u':
      case 'spoiler':
      case 'noparse':
      default: return bbSerialize(n);
    }
  }

  function mdChildren(children) {
    var s = '';
    for (var i = 0; i < children.length; i++) s += mdNode(children[i]);
    return s;
  }

  function mdBlocks(root) {
    var out = '', pending = '';
    function flush() { if (pending) { out += pending.trim() + '\n\n'; pending = ''; } }
    for (var i = 0; i < root.children.length; i++) {
      var ch = root.children[i];
      if (ch.t === 'text') {
        var lines = ch.v.split('\n');
        for (var li = 0; li < lines.length; li++) {
          if (li === 0) pending += lines[li];
          else if (lines[li] === '') flush();
          else { flush(); pending = lines[li]; }
        }
      } else if (BLOCK_TAGS[ch.name]) { flush(); out += mdBlock(ch); }
      else pending += mdNode(ch);
    }
    flush();
    return out.replace(/\n{3,}/g, '\n\n').trim();
  }

  function mdBlock(n) {
    switch (n.name) {
      case 'h1':
      case 'h2':
      case 'h3': {
        var lvl = parseInt(n.name.charAt(1), 10);
        return '#'.repeat(lvl) + ' ' + mdChildren(n.children).replace(/^#{1,6}\s*/, '').trim() + '\n\n';
      }
      case 'hr': return '---\n\n';
      case 'code': return '```\n' + rawInner(n).replace(/^\n/, '').replace(/\n$/, '') + '\n```\n\n';
      case 'quote': {
        var qlines = mdBlocks(n).split('\n'), out = '';
        for (var i = 0; i < qlines.length; i++) out += '> ' + qlines[i] + '\n';
        return out + '\n';
      }
      case 'list':
      case 'olist': return mdList(n, 0);
      case 'table': return mdTable(n) + '\n\n';
      default: return bbSerialize(n) + '\n\n';
    }
  }

  function mdList(n, depth) {
    var ordered = n.name === 'olist', indent = '  '.repeat(depth);
    var items = [], cur = null;
    for (var i = 0; i < n.children.length; i++) {
      var ch = n.children[i];
      if (ch.t === 'text') { if (!ch.v.trim()) continue; if (cur) cur.push(ch); else items.push([ch]); }
      else if (ch.name === '*') { cur = [ch]; items.push(cur); }
      else if (ch.name === 'list' || ch.name === 'olist') { if (cur) cur.push(ch); else items.push([ch]); }
      else if (cur) cur.push(ch);
    }
    var out = '';
    for (var j = 0; j < items.length; j++) {
      var first = '', sub = '';
      for (var k = 0; k < items[j].length; k++) {
        var ik = items[j][k];
        if (ik.t === 'el' && (ik.name === 'list' || ik.name === 'olist')) sub += mdList(ik, depth + 1);
        else first += mdNode(ik);
      }
      var label = ordered ? ((j + 1) + '.') : '-';
      var contentLines = first.split('\n');
      for (var l = 0; l < contentLines.length; l++) {
        out += indent + label + ' ' + contentLines[l] + '\n';
        label = '  ';
      }
      if (sub) out += sub;
    }
    return out;
  }

  function mdTable(n) {
    var rows = [], cur = [];
    for (var i = 0; i < n.children.length; i++) {
      var ch = n.children[i];
      if (ch.t === 'el' && ch.name === 'tr') {
        if (cur.length) rows.push(cur); cur = [];
        for (var j = 0; j < ch.children.length; j++) {
          var cc = ch.children[j];
          if (cc.t === 'el' && (cc.name === 'td' || cc.name === 'th')) cur.push({ isTh: cc.name === 'th', text: mdChildren(cc.children) });
        }
        if (cur.length) rows.push(cur); cur = [];
      }
    }
    if (cur.length) rows.push(cur);
    if (!rows.length) return '';
    var hasTh = rows.some(function (r) { return r.some(function (c) { return c.isTh; }); });
    if (!hasTh) { for (var k = 0; k < rows[0].length; k++) rows[0][k].isTh = true; }
    var colCount = Math.max.apply(null, rows.map(function (r) { return r.length; }));
    rows.forEach(function (r) { while (r.length < colCount) r.push({ isTh: false, text: '' }); });
    var hRow = rows[0].map(function (c) { return c.text || ' '; });
    var sep = rows[0].map(function () { return '---'; });
    var bodyRows = rows.slice(1).map(function (r) { return r.map(function (c) { return c.text; }); });
    var ep = function (s) { return String(s).replace(/\|/g, '\\|').replace(/\n/g, '<br>'); };
    var out = '| ' + hRow.map(ep).join(' | ') + ' |\n| ' + sep.join(' | ') + ' |\n';
    for (var bi = 0; bi < bodyRows.length; bi++) out += '| ' + bodyRows[bi].map(ep).join(' | ') + ' |\n';
    return out;
  }

  // ========== 游戏名 / 商店链接 提取 ==========

  function withGameHeader(text, isMd) {
    var m = location.pathname.match(/\/app\/(\d+)/);
    var url = m ? 'https://store.steampowered.com/app/' + m[1] + '/' : '';
    var el = document.querySelector('.apphub_AppName');
    var name = el ? el.textContent.trim() : document.title.replace(/ on Steam$/, '');

    var prefix = '';
    if (name) prefix += (isMd ? '# ' : '') + name + '\n';
    if (url) prefix += url + '\n\n';
    return prefix + text;
  }

  function bbToMarkdown(src) {
    if (!src || !src.trim()) return '';
    return withGameHeader(mdBlocks(parseBB(src)), true);
  }

  function bbToPlainText(src) {
    if (!src) return '';
    var body = String(src).replace(/\[\/?[a-zA-Z0-9*]+[^\]]*\]/g, '').replace(/\n{3,}/g, '\n\n').trim();
    return withGameHeader(body, false);
  }

  // ---------- Steam 商店页评测按钮 ----------

  function copyToClipboard(text) {
    return new Promise(function (resolve) {
      var done = function (ok) { resolve(ok); };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { done(true); }, function () { tryFallback(text, done); });
      } else tryFallback(text, done);
    });
  }

  function tryFallback(text, cb) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.left = '-9999px'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, text.length);
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      cb(ok);
    } catch (e) { cb(false); }
  }

  function injectReviewButtons() {
    if (location.hostname !== 'store.steampowered.com') return;

    var ta = document.querySelector('#game_recommendation');
    var editing = ta && ta.offsetParent !== null;
    var oldBtns = document.querySelectorAll('[data-sre-review-btn]');
    for (var i = 0; i < oldBtns.length; i++) {
      oldBtns[i].parentNode.removeChild(oldBtns[i]);
    }
    if (editing) return;

    var ctn = document.querySelector('.review_posted_ctn');
    if (!ctn) return;
    var src = ta ? ta.value : '';
    if (!src || !src.trim()) return;

    var rightCtn = ctn.querySelector('.review_controls_right');
    var refBtn = rightCtn ? rightCtn.querySelector('a.btnv6_lightblue_blue') : null;
    if (!refBtn || !rightCtn) return;

    function makeBtn(label, onClick) {
      var a = document.createElement('a');
      a.className = refBtn.className;
      a.href = 'javascript:void(0)';
      a.setAttribute('data-sre-review-btn', '1');
      var sp = document.createElement('span'); sp.textContent = label; a.appendChild(sp);
      a.addEventListener('click', function (e) { e.preventDefault(); onClick(); });
      return a;
    }

    var b1 = makeBtn(L('复制为 Markdown', 'Copy as Markdown'), function () {
      var md = bbToMarkdown(ta.value);
      copyToClipboard(md).then(function (ok) {
        if (ok) alert(L('已复制为 Markdown', 'Copied as Markdown'));
        else alert(L('复制失败', 'Copy failed'));
      });
    });

    var b2 = makeBtn(L('复制为纯文本', 'Copy as Plain Text'), function () {
      var plain = bbToPlainText(ta.value);
      copyToClipboard(plain).then(function (ok) {
        if (ok) alert(L('已复制为纯文本', 'Copied as plain text'));
        else alert(L('复制失败', 'Copy failed'));
      });
    });

    rightCtn.insertBefore(b2, rightCtn.firstElementChild);
    rightCtn.insertBefore(b1, b2.nextSibling);
  }

  function safeUrl(u) {
    u = String(u || '').trim();
    if (/^(https?:\/\/|steam:\/\/)/i.test(u)) return u.replace(/]/g, '%5D');
    if (/^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(u)) return ('https://' + u).replace(/]/g, '%5D');
    return '';
  }

  function tableBB(rows, cols) {
    var s = '[table]\n';
    for (var r = 0; r < rows; r++) {
      var tag = r === 0 ? 'th' : 'td';
      s += '[tr]';
      for (var c = 0; c < cols; c++) s += '[' + tag + ']' + (r === 0 ? L('标题', 'Header') : L('内容', 'Cell')) + (c + 1) + '[/' + tag + ']';
      s += '[/tr]\n';
    }
    return s + '[/table]';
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
      if (ALIAS[tk.name]) tk.name = ALIAS[tk.name];
      if (tk.t === 'text') { top().children.push({ t: 'text', v: tk.v }); continue; }
      if (RAW[top().name]) {
        if (tk.close && tk.name === top().name) stack.pop();
        else top().children.push({ t: 'text', v: rawToken(tk) });
        continue;
      }
      if (!tk.close && KNOWN[tk.name]) {
        if (AUTO_CLOSE[tk.name]) autoClose(AUTO_CLOSE[tk.name]);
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
  var INLINE_TAGS = { SPAN: 1, B: 1, I: 1, A: 1, U: 1, S: 1, STRONG: 1, EM: 1, DEL: 1 };

  // ---------- 代码块 HTML 复用 ----------

  function codeLinesHtml(txt) {
    var lines = txt.split('\n'), html = '';
    for (var i = 0; i < lines.length; i++) {
      html += '<div class="sre-line">' + (esc(lines[i]) || '<br>') + '</div>';
    }
    return html;
  }

  function makeCodeBox(txt) {
    var box = document.createElement('div');
    box.className = 'bb_code';
    box.innerHTML = codeLinesHtml(txt);
    return box;
  }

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
    function adjList(n, i) {
      var p = n.children[i - 1], nx = n.children[i + 1];
      return (p && p.t === 'el' && (p.name === 'list' || p.name === 'olist')) ||
             (nx && nx.t === 'el' && (nx.name === 'list' || nx.name === 'olist'));
    }
    function renderListNode(n) {
      var ordered = n.name === 'olist' || n.arg === '1';
      return (ordered ? '<ol class="bb_ul">' : '<ul class="bb_ul">') + inlineKids(n) + (ordered ? '</ol>' : '</ul>');
    }
    function inlineKids(n) {
      var s = '';
      var skipNl = n.name === 'list' || n.name === 'olist' || n.name === 'tr' || n.name === 'table';
      for (var c = 0; c < n.children.length; c++) {
        var ch = n.children[c];
        if (ch.t === 'text') {
          if (skipNl && /^\n+$/.test(ch.v)) continue;
          var v = ch.v;
          if (adjList(n, c)) v = v.replace(/^\n+/, '').replace(/\n+$/, '');
          if (v === '') continue;
          s += esc(v).replace(/\n/g, '<br>');
          continue;
        }
        s += inline(ch);
      }
      return s;
    }
    function inline(n) {
      if (n.name === 'list' || n.name === 'olist') return renderListNode(n);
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
    function renderChildren(kids) {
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
    function blockKids(n) {
      var kids = n.children.slice();
      if (kids.length && kids[0].t === 'text' && kids[0].v.charAt(0) === '\n') {
        kids[0] = { t: 'text', v: kids[0].v.slice(1) };
      }
      var lastK = kids[kids.length - 1];
      if (kids.length && lastK.t === 'text' && lastK.v.charAt(lastK.v.length - 1) === '\n') {
        kids[kids.length - 1] = { t: 'text', v: lastK.v.slice(0, -1) };
      }
      return renderChildren(kids);
    }
    function block(n) {
      switch (n.name) {
        case 'h1': return '<div class="bb_h1">' + blockKids(n) + '</div>';
        case 'h2': return '<div class="bb_h2">' + blockKids(n) + '</div>';
        case 'h3': return '<div class="bb_h3">' + blockKids(n) + '</div>';
        case 'quote':
          return '<blockquote class="bb_blockquote"' + (n.arg ? ' data-author="' + esc(n.arg) + '"' : '') + '>' +
            (n.arg ? '<div class="bb_quote_author">' + esc(L('引用自 ' + n.arg + '：', 'Originally posted by ' + n.arg + ':')) + '</div>' : '') +
            blockKids(n) + '</blockquote>';
        case 'code': {
          var codeTxt = rawInner(n).replace(/^\n/, '').replace(/\n$/, '');
          return '<div class="bb_code">' + codeLinesHtml(codeTxt) + '</div>';
        }
        case 'list':
        case 'olist':
          return renderListNode(n);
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
    return renderChildren(root.children) || '<div class="sre-line"><br></div>';
  }

  function isBlockEl(e) {
    if (!e || e.nodeType !== 1) return false;
    var c = e.className || '';
    return e.tagName === 'DIV' || e.tagName === 'P' || e.tagName === 'BLOCKQUOTE' ||
      e.tagName === 'UL' || e.tagName === 'OL' || e.tagName === 'TABLE' || e.tagName === 'HR' ||
      e.tagName === 'TD' || e.tagName === 'TH' ||
      /bb_h1|bb_h2|bb_h3|bb_code|sre-line/.test(c);
  }

  function emptyLine(gap) {
    var d = document.createElement('div');
    d.className = gap ? 'sre-line sre-gap' : 'sre-line';
    d.innerHTML = '<br>';
    return d;
  }

  function isLine(n) {
    return !!n && n.nodeType === 1 && /sre-line/.test(n.className || '');
  }

  function styledKind(b) {
    if (!b || b.nodeType !== 1) return '';
    var c = b.className || '';
    if (b.tagName === 'BLOCKQUOTE' || /bb_blockquote/.test(c)) return 'quote';
    if (/bb_code/.test(c)) return 'code';
    if (/bb_h[123]/.test(c)) return 'heading';
    if (b.tagName === 'UL' || b.tagName === 'OL') return 'list';
    return '';
  }

  function isBlankLine(n) {
    if (!n || n.nodeType !== 1) return false;
    if (n.tagName === 'BR') return true;
    if (n.tagName === 'DIV' || n.tagName === 'P' || n.tagName === 'LI') return true;
    return /sre-line/.test(n.className || '');
  }

  function serInline(node) {
    if (node.nodeType === 3) return noZw(node.nodeValue);
    if (node.nodeType !== 1) return '';
    var e = node, tag = e.tagName, c = e.className || '';
    if (tag === 'BR') {
      var p = e.parentNode;
      if (p && p.childNodes.length === 1) return '';
      if (p && isBlockEl(p) && (!e.previousSibling || !e.nextSibling)) return '';
      return '\n';
    }
    var kids = '';
    for (var i = 0; i < e.childNodes.length; i++) kids += serInline(e.childNodes[i]);
    if (tag === 'B' || tag === 'STRONG') return kids ? '[b]' + kids + '[/b]' : '';
    if (tag === 'I' || tag === 'EM') return kids ? '[i]' + kids + '[/i]' : '';
    if (tag === 'U' || /bb_underline/.test(c)) return kids ? '[u]' + kids + '[/u]' : '';
    if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL' || /bb_strike/.test(c)) return kids ? '[strike]' + kids + '[/strike]' : '';
    if (/bb_spoiler/.test(c)) return kids ? '[spoiler]' + kids + '[/spoiler]' : '';
    if (/bb_noparse/.test(c)) return '[noparse]' + e.innerText + '[/noparse]';
    if (tag === 'A' && /bb_link/.test(c)) return '[url=' + e.getAttribute('href') + ']' + kids + '[/url]';
    if (tag === 'DIV' || tag === 'P') return kids + '\n';
    if (/bb_quote_author/.test(c)) return '';
    return kids;
  }

  function serBlocks(container, skipTrailingEmpty) {
    var out = '';
    var count = container.childNodes.length;
    if (skipTrailingEmpty && count) {
      var tail = container.childNodes[count - 1];
      if (tail.nodeType === 1 && /sre-line/.test(tail.className || '') && noZw(tail.textContent) === '') count--;
    }
    for (var i = 0; i < count; i++) {
      var n = container.childNodes[i];
      if (n.nodeType === 3) { out += n.nodeValue + '\n'; continue; }
      if (n.nodeType !== 1) continue;
      if (/bb_quote_author/.test(n.className || '')) continue;
      if (/sre-gap/.test(n.className || '') && noZw(n.textContent) === '') continue;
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
      return '[h' + t + ']' + serBlocks(e).replace(/\n$/, '') + '[/h' + t + ']\n';
    }
    if (tag === 'BLOCKQUOTE' || /bb_blockquote/.test(c)) {
      var au = e.getAttribute('data-author');
      return '[quote' + (au ? '=' + au : '') + ']' + serBlocks(e).replace(/\n$/, '') + '[/quote]\n';
    }
    if (/bb_code/.test(c)) {
      var ls = e.children.length ? e.children : [e];
      var lines = [];
      for (var ci = 0; ci < ls.length; ci++) {
        var cln = ls[ci];
        if (cln.tagName === 'BR' || /bb_quote_author/.test(cln.className || '')) continue;
        lines.push(noZw(cln.textContent));
      }
      while (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
      return '[code]' + lines.join('\n') + '[/code]\n';
    }
    function serLiContent(li) {
      var out = '';
      for (var j = 0; j < li.childNodes.length; j++) {
        var cn = li.childNodes[j];
        if (cn.nodeType === 1 && (cn.tagName === 'UL' || cn.tagName === 'OL')) out += serBlock(cn);
        else out += serInline(cn);
      }
      out = out.replace(/\n+$/, '');
      return out.replace(/([^\n])(\[\/?list\]|\[\/?olist\])/g, '$1\n$2')
                .replace(/(\[\/?list\]|\[\/?olist\])([^\n])/g, '$1\n$2');
    }
    if (tag === 'UL' || tag === 'OL') {
      var lt = tag === 'OL' ? 'olist' : 'list';
      var s = '[' + lt + ']\n';
      for (var i = 0; i < e.children.length; i++) {
        var li = e.children[i];
        if (li.tagName !== 'LI') continue;
        s += '[*]' + serLiContent(li) + '\n';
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
    if (INLINE_TAGS[tag]) return serInline(e) + '\n';
    var inner2 = '';
    for (var m = 0; m < e.childNodes.length; m++) inner2 += serInline(e.childNodes[m]);
    return inner2 + '\n';
  }

  var CHROME_CSS = [
    '.sre-col{box-sizing:border-box;}',
    '.sre-wrap{margin-top:6px;}',
    '.sre-bar{display:flex;align-items:center;flex-wrap:nowrap;gap:2px;overflow-x:auto;}',
    '.sre-bar a{cursor:pointer;}',
    '.sre-bar a.btnv6_blue_hoverfade:not(.sre-tab){flex:1 1 0;min-width:34px;height:24px;padding:0;display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;}',
    '.sre-bar a.btnv6_blue_hoverfade:not(.sre-tab) span{display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:16px;padding:0;font-size:13px;line-height:1;}',
    '.sre-bar a[data-sre-block].sre-off{opacity:.35;cursor:default;}',
    '.sre-tabs{display:inline-flex;align-items:stretch;height:24px;margin-right:0;border-radius:2px;overflow:hidden;background:#243a4f;box-sizing:border-box;flex:0 0 auto;}',
    '.sre-bar a.sre-tab{flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;height:100%;padding:0 13px;border:0;box-sizing:border-box;position:relative;font-size:13px;line-height:1;cursor:pointer;text-decoration:none;white-space:nowrap;}',
    '.sre-bar a.sre-tab span{display:inline-flex;align-items:center;justify-content:center;}',
    '.sre-bar a.sre-tab:not(.sre-active){color:#67c1f5;background:#243a4f;}',
    '.sre-bar a.sre-tab:not(.sre-active):hover{color:#fff;background:#417a9b;background:linear-gradient(-60deg,#417a9b 5%,#67c1f5 95%);}',
    '.sre-bar a.sre-tab.sre-active::after{content:\'\';position:absolute;left:0;right:0;bottom:0;height:2px;background:#1a9fff;pointer-events:none;}',
    '.sre-bar svg{display:block;width:16px;height:16px;flex:0 0 auto;}',
    'textarea#game_recommendation,textarea#ReviewEditTextArea{border:1px solid rgba(76,92,104,0.6)!important;border-radius:3px!important;}',
    '.sre-live{outline:none;overflow:auto;word-wrap:break-word;white-space:pre-wrap;cursor:text;}',
    '.sre-live .sre-line{min-height:1em;}',
    '.sre-live .sre-gap{min-height:.55em;line-height:.55em;}',
    '.sre-live .bb_h1,.sre-live .bb_h2,.sre-live .bb_h3{display:block;margin:6px 0;}',
    '.sre-live .bb_quote_author{font-size:92%;font-style:italic;}',
    '.sre-live ol.bb_ul,.sre-live ol.bb_ul li{list-style:decimal;}',
    '.sre-live ul.bb_ul,.sre-live ul.bb_ul li{list-style:disc;}',
    '.sre-live .bb_ul{margin:6px 0;padding-left:22px;}',
    '.sre-live .bb_code{white-space:pre-wrap;}',
    '#sre-live-box .bb_table{border-collapse:collapse;margin:6px 0;}',
    '#sre-live-box .bb_table_th,#sre-live-box .bb_table_td{border:1px solid #4c5c68;padding:4px 8px;}',
    '.sre-live .bb_underline{text-decoration:underline;}',
    '.sre-live .bb_strike{text-decoration:line-through;}',
    '.sre-live .bb_link{cursor:text;}',
    '.sre-live .bb_blockquote{display:block;width:-webkit-fit-content;width:fit-content;min-width:6em;max-width:100%;box-sizing:border-box;cursor:text;-webkit-user-select:text;user-select:text;border:1px solid #56707f;border-radius:3px;padding:12px;margin:8px;font-size:92%;word-break:break-word;}',
    '.sre-dlg-mask{position:fixed;top:0;left:0;right:0;bottom:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.75);}',
    '.sre-dlg{width:400px;max-width:calc(100% - 32px);box-sizing:border-box;padding:24px 24px 20px;background:#25282d;border-radius:2px;border:none;box-shadow:0 16px 48px rgba(0,0,0,.7);}',
    '.sre-dlg-field{margin-top:18px;}',
    '.sre-dlg-field:first-child{margin-top:0;}',
    '.sre-dlg-label{display:block;margin-bottom:8px;color:#8b929a;font-size:12px;font-weight:600;letter-spacing:.5px;text-transform:uppercase;}',
    '.sre-dlg-input{display:block;width:100%;height:32px;box-sizing:border-box;padding:0 10px;background:rgba(0,0,0,.2);border:1px solid #000;border-radius:3px;outline:none;color:#c6d4df;font-size:13px;font-family:inherit;box-shadow:1px 1px 0 0 rgba(91,133,170,.35);}',
    '.sre-dlg-input:focus{border-color:#67c1f5;box-shadow:1px 1px 0 0 rgba(103,193,245,.6);}',
    '.sre-dlg-err{display:none;margin-top:8px;color:#ff7b51;font-size:12px;}',
    '.sre-dlg-err-on{display:block;}',
    '.sre-dlg-btns{display:flex;align-items:center;justify-content:flex-end;gap:12px;margin-top:28px;}',
    '.sre-dlg-btn{display:inline-flex;align-items:center;justify-content:center;min-width:110px;height:32px;padding:0 18px;box-sizing:border-box;border:none;border-radius:2px;color:#fff;font-size:14px;font-weight:500;font-family:inherit;cursor:pointer;text-decoration:none;line-height:1;}',
    '.sre-dlg-btn span{padding:0;}',
    '.sre-dlg-cancel{background:#3d4450;}',
    '.sre-dlg-cancel:hover{background:#4a525f;}',
    '.sre-dlg-cancel:active{background:#333a44;}',
    '.sre-dlg-ok{background:#1a9fff;}',
    '.sre-dlg-ok:hover{background:#4db2ff;}',
    '.sre-dlg-ok:active{background:#0f8ae8;}',
    '.sre-grid-pop{position:fixed;z-index:2147483001;box-sizing:border-box;padding:10px;background:linear-gradient(to bottom,#4a525f 0%,#3d4450 100%);border:1px solid #000;border-radius:2px;box-shadow:0 16px 48px rgba(0,0,0,.7);}',
    '.sre-grid{display:grid;gap:2px;}',
    '.sre-grid-cell{width:14px;height:14px;box-sizing:border-box;background:rgba(0,0,0,.2);border:1px solid #000;box-shadow:1px 1px 0 0 rgba(91,133,170,.35);cursor:pointer;}',
    '.sre-grid-cell.sre-grid-on{background:#1a9fff;border-color:#1a9fff;box-shadow:none;}',
    '.sre-grid-size{margin-top:8px;text-align:center;color:#8b929a;font-size:12px;}',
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
    '.bb_blockquote{border:1px solid #56707f;border-radius:3px;padding:12px;margin:8px;font-size:92%;word-break:break-word;width:-webkit-fit-content;width:fit-content;min-width:6em;max-width:100%;box-sizing:border-box;}',
    '.bb_code{font-family:Consolas,Menlo,monospace;background:rgba(0,0,0,0.3);border:1px solid #3a4a58;padding:6px 8px;margin:6px 0;white-space:pre-wrap;color:#c7d5e0;font-size:12px;}',
    '.bb_ul{margin:6px 0;padding-left:22px;}',
    '.bb_hr{border:0;border-top:1px solid #4c5c68;margin:8px 0;}',
    '.bb_quote_author{font-size:92%;font-style:italic;}'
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
    this.composing = false;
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
      if (fn && fn.block) a.setAttribute('data-sre-block', '1');
      var s = document.createElement('span');
      s.innerHTML = label;
      a.appendChild(s);
      if (title) { a.title = title; a.setAttribute('aria-label', title); }
      a.addEventListener('mousedown', function (e) { e.preventDefault(); });
      a.addEventListener('click', function (e) { e.preventDefault(); fn(); });
      return a;
    }
    function cmd(src, live, arg) {
      var f = function () { self[self.mode === 'source' ? src : live](arg); };
      f.block = live !== 'liveInline' && live !== 'liveLink';
      return f;
    }

    var tabs = document.createElement('div');
    tabs.className = 'sre-tabs';
    function tab(label, title, mode) {
      var a = document.createElement('a');
      a.className = 'sre-tab btnv6_blue_hoverfade';
      a.href = 'javascript:void(0)';
      var s = document.createElement('span');
      s.textContent = label;
      a.appendChild(s);
      if (title) { a.title = title; a.setAttribute('aria-label', title); }
      a.addEventListener('mousedown', function (e) { e.preventDefault(); });
      a.addEventListener('click', function (e) { e.preventDefault(); self.setMode(mode); });
      return a;
    }
    this.tabWrite = tab(L('撰写', 'Write'), L('撰写模式（编辑源码）', 'Write mode (edit source)'), 'source');
    this.tabPreview = tab(L('预览', 'Preview'), L('预览模式（即时渲染）', 'Preview mode (live rendering)'), 'live');
    tabs.appendChild(this.tabWrite);
    tabs.appendChild(this.tabPreview);
    bar.appendChild(tabs);
    this.updateTabs();

    [
      ['H1', L('一级标题 [h1]（Ctrl+Alt+1）', 'Heading 1 [h1] (Ctrl+Alt+1)'), cmd('blockCmd', 'liveHeading', 'h1')],
      ['H2', L('二级标题 [h2]（Ctrl+Alt+2）', 'Heading 2 [h2] (Ctrl+Alt+2)'), cmd('blockCmd', 'liveHeading', 'h2')],
      ['H3', L('三级标题 [h3]（Ctrl+Alt+3）', 'Heading 3 [h3] (Ctrl+Alt+3)'), cmd('blockCmd', 'liveHeading', 'h3')],
      ['<b>B</b>', L('粗体 [b]（Ctrl+B）', 'Bold [b] (Ctrl+B)'), cmd('inlineCmd', 'liveInline', 'b')],
      ['<u>U</u>', L('下划线 [u]（Ctrl+U）', 'Underline [u] (Ctrl+U)'), cmd('inlineCmd', 'liveInline', 'u')],
      ['<i>I</i>', L('斜体 [i]（Ctrl+I）', 'Italic [i] (Ctrl+I)'), cmd('inlineCmd', 'liveInline', 'i')],
      ['<s>S</s>', L('删除线 [strike]', 'Strikethrough [strike]'), cmd('inlineCmd', 'liveInline', 'strike')],
      [ICON_SPOILER, L('剧透 [spoiler]（Ctrl+Shift+S）', 'Spoiler [spoiler] (Ctrl+Shift+S)'), cmd('inlineCmd', 'liveInline', 'spoiler')],
      [ICON_LINK, L('超链接 [url=...]（Ctrl+K）', 'Hyperlink [url=...] (Ctrl+K)'), cmd('linkCmd', 'liveLink')],
      [ICON_HR, L('分割线 [hr][/hr]', 'Horizontal rule [hr][/hr]'), cmd('hrCmd', 'liveHr')],
      [ICON_UL, L('无序列表 [list]', 'Bulleted list [list]'), cmd('listCmd', 'liveList', false)],
      [ICON_OL, L('有序列表 [olist]', 'Numbered list [olist]'), cmd('listCmd', 'liveList', true)],
      [ICON_QUOTE, L('引用 [quote]', 'Quote [quote]'), cmd('blockCmd', 'liveQuote', 'quote')],
      ['&lt;/&gt;', L('代码块 [code]', 'Code block [code]'), cmd('blockCmd', 'liveCode', 'code')]
    ].forEach(function (c) { bar.appendChild(btn(c[0], c[1], c[2])); });
    var tableFn = function () { self.tablePicker(tableBtn); };
    tableFn.block = true;
    var tableBtn = btn(ICON_TABLE, L('表格 [table]', 'Table [table]'), tableFn);
    bar.appendChild(tableBtn);
    this.bar = bar;

    var live = document.createElement('div');
    live.className = 'sre-live';
    live.id = 'sre-live-box';
    live.contentEditable = 'true';
    live.spellcheck = false;
    var cs = getComputedStyle(ta);
    var taH = ta.offsetHeight || 160;

    live.style.cssText = 'width:100%;' +
      'box-sizing:border-box;' +
      'background-color:' + cs.backgroundColor + ';' +
      'border:' + cs.borderTopWidth + ' ' + cs.borderTopStyle + ' ' + cs.borderTopColor + ';' +
      'border-radius:' + cs.borderRadius + ';' +
      'color:' + cs.color + ';' +
      'font-family:' + cs.fontFamily + ';' +
      'font-size:' + cs.fontSize + ';' +
      'line-height:' + cs.lineHeight + ';' +
      'padding:' + cs.padding + ';' +
      'margin:0;' +
      'box-shadow:' + cs.boxShadow + ';' +
      'min-height:' + taH + 'px;' +
      'height:' + taH + 'px;';
    this.live = live;
    this.reloadLive();

    wrap.appendChild(bar);

    // 保留 Steam 原生输入框的实际宽度
    var originalWidth = ta.offsetWidth || 600;

    var col = document.createElement('div');
    col.className = 'sre-col';
    col.style.width = originalWidth + 'px';
    col.style.maxWidth = '100%';
    col.style.boxSizing = 'border-box';

    ta.parentElement.insertBefore(col, ta);
    col.appendChild(live);
    col.appendChild(ta);

    ta.style.width = '100%';
    ta.style.boxSizing = 'border-box';
    ta.style.display = 'none';

    col.appendChild(wrap);

    live.addEventListener('compositionstart', function () { self.composing = true; });
    live.addEventListener('compositionend', function () {
      self.composing = false;
      self.syncFromLive();
      self.liveMarkdown();
    });
    live.addEventListener('input', function () {
      if (self.composing) return;
      self.syncFromLive();
      self.liveMarkdown();
    });
    live.addEventListener('keydown', function (e) { self.onKey(e, 'live'); });
    document.addEventListener('selectionchange', function () { self.refreshBlockState(); });
    live.addEventListener('click', function (e) {
      if (e.target.closest('a.bb_link')) { e.preventDefault(); return; }
      var sPre = window.getSelection();
      if (sPre && !sPre.isCollapsed) return;
      if (self.caretOutOfSpoilerTail()) return;
      var hit = null;
      if (document.caretRangeFromPoint) {
        var cr = document.caretRangeFromPoint(e.clientX, e.clientY);
        if (cr) hit = cr.startContainer;
      }
      if (!hit || hit === live || !live.contains(hit)) {
        var ef = document.elementFromPoint(e.clientX, e.clientY);
        if (ef && ef !== live && live.contains(ef)) hit = ef;
      }
      var bq = null;
      for (var hn = hit; hn && hn !== live; hn = hn.parentNode) {
        if (hn.nodeType === 1 && (hn.tagName === 'BLOCKQUOTE' || /bb_code/.test(hn.className || ''))) {
          var hr = hn.getBoundingClientRect();
          if (e.clientY >= hr.top && e.clientY <= hr.bottom && e.clientX >= hr.left && e.clientX <= hr.right) {
            bq = hn; break;
          }
        }
      }
      if (bq) {
        var sBox = window.getSelection();
        var anc = sBox && sBox.rangeCount ? sBox.anchorNode : null;
        var landed = false;
        for (var cn = anc; cn && cn !== live; cn = cn.parentNode) {
          if (cn.nodeType === 1 && (/sre-line/.test(cn.className || '') || cn.tagName === 'TD' || cn.tagName === 'TH')) {
            if (bq.contains(cn)) {
              var nested = false;
              for (var k2 = cn.parentNode; k2 && k2 !== bq; k2 = k2.parentNode) {
                if (k2.nodeType === 1 && styledKind(k2)) { nested = true; break; }
              }
              landed = !nested;
            }
            break;
          }
        }
        if (!landed) self.caretIntoBlock(bq, e.clientY);
        return;
      }
      if (e.target !== live) return;
      var cb2 = self.caretBlock();
      if (cb2 && !/sre-line/.test(cb2.className || '')) {
        self.ensureTrailingLine();
        self.setCaret(self.live.lastElementChild, false);
        self.syncFromLive();
      }
    });
    live.addEventListener('paste', function (e) {
      e.preventDefault();
      var t = (e.clipboardData || window.clipboardData).getData('text/plain');
      var r = self.liveRange();
      var url = t ? safeUrl(t) : '';
      if (url && r && !r.collapsed) {
        var a = document.createElement('a');
        a.className = 'bb_link';
        a.href = url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        try { r.surroundContents(a); }
        catch (err) { a.appendChild(r.extractContents()); r.insertNode(a); }
        self.setCaret(a, true);
        self.afterCommand();
      } else {
        document.execCommand('insertText', false, t);
      }
    });
    ta.addEventListener('input', function () {
      self.markdownRules();
    });
    ta.addEventListener('keydown', function (e) { self.onKey(e, 'source'); });
  };

  Enhancer.prototype.ensureTrailingLine = function () {
    var last = this.live.lastElementChild;
    if (last && /sre-line/.test(last.className || '')) return;
    this.live.appendChild(emptyLine());
  };

  Enhancer.prototype.repairEmptyBlocks = function () {
    var lines = this.live.querySelectorAll('.sre-line');
    for (var i = 0; i < lines.length; i++) {
      var ln = lines[i];
      if (noZw(ln.textContent) === '' && !ln.querySelector('br')) {
        ln.innerHTML = '<br>';
      }
    }
    var bqs = this.live.querySelectorAll('.bb_blockquote');
    for (var j = 0; j < bqs.length; j++) {
      if (!bqs[j].querySelector('.sre-line, td, th, li')) bqs[j].appendChild(emptyLine());
    }
    var tables = this.live.querySelectorAll('table.bb_table');
    for (var t = 0; t < tables.length; t++) {
      var tb = tables[t], host = tb.parentNode;
      if (!host || (host.tagName !== 'BLOCKQUOTE' && host !== this.live)) continue;
      if (!isLine(tb.previousSibling)) host.insertBefore(emptyLine(true), tb);
      if (!isLine(tb.nextSibling)) host.insertBefore(emptyLine(true), tb.nextSibling);
    }
    var gaps = this.live.querySelectorAll('.sre-gap');
    for (var gi = gaps.length - 1; gi >= 0; gi--) {
      if (noZw(gaps[gi].textContent) !== '') gaps[gi].className = 'sre-line';
    }
    var lists = this.live.querySelectorAll('.bb_ul');
    for (var k = 0; k < lists.length; k++) {
      var lis = lists[k].querySelectorAll('li');
      if (!lis.length) {
        var li0 = document.createElement('li');
        li0.innerHTML = '<br>';
        lists[k].appendChild(li0);
      } else {
        for (var ki = 0; ki < lis.length; ki++) {
          if (noZw(lis[ki].textContent) === '' && !lis[ki].querySelector('br')) {
            lis[ki].innerHTML = '<br>';
          }
        }
      }
    }
    var codes = this.live.querySelectorAll('.bb_code');
    for (var c = 0; c < codes.length; c++) {
      if (!codes[c].querySelector('.sre-line') && !codes[c].children.length) codes[c].appendChild(emptyLine());
    }
  };

  Enhancer.prototype.insertBlock = function (node) {
    var host = null;
    for (var hn = this.caretEl(); hn && hn !== this.live; hn = hn.parentNode) {
      if (hn.tagName === 'BLOCKQUOTE') { host = hn; break; }
    }
    if (host) {
      var hl = this.caretLine(host);
      if (hl && hl.parentNode === host && noZw(hl.textContent) === '') host.replaceChild(node, hl);
      else if (hl && hl.parentNode === host) host.insertBefore(node, hl.nextSibling);
      else host.appendChild(node);
      return;
    }
    var cb = this.caretBlock();
    if (cb && cb.parentNode === this.live && /sre-line/.test(cb.className || '') && cb.textContent === '') {
      cb.parentNode.replaceChild(node, cb);
    } else if (cb && cb.parentNode === this.live) {
      cb.parentNode.insertBefore(node, cb.nextSibling);
    } else {
      this.live.appendChild(node);
    }
  };

  Enhancer.prototype.reloadLive = function () {
    this.live.innerHTML = renderLive(this.ta.value);
    this.repairEmptyBlocks();
    this.ensureTrailingLine();
    this.ensureSpoilerEscapes();
  };

  Enhancer.prototype.syncFromLive = function () {
    this.sanitizeLive();
    this.ensureSpoilerEscapes();
    this.repairEmptyBlocks();
    this.ensureTrailingLine();
    this.ta.value = serBlocks(this.live, true).replace(/\n$/, '');
  };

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
      var cls = (w.className || '').trim().split(/\s+/)[0];
      var inner = cls ? w.querySelector('.' + cls) : null;
      if (inner) {
        while (inner.firstChild) w.insertBefore(inner.firstChild, inner);
        w.removeChild(inner);
      }
      if (noZw(w.textContent) === '' && !(anchor && (w === anchor || w.contains(anchor)))) {
        w.parentNode.removeChild(w);
      }
    }
    var marks = this.live.querySelectorAll('b, strong, i, em, u, s');
    for (var m = 0; m < marks.length; m++) {
      var mk = marks[m];
      if (!mk.parentNode) continue;
      if (noZw(mk.textContent) !== '') continue;
      if (anchor && (mk === anchor || mk.contains(anchor))) continue;
      mk.parentNode.removeChild(mk);
    }
  };

  Enhancer.prototype.ensureSpoilerEscapes = function () {
    function tailEsc(n) { return n && n.nodeType === 3 && n.nodeValue.charAt(0) === ZW; }
    function headEsc(n) { return n && n.nodeType === 3 && n.nodeValue.charAt(n.nodeValue.length - 1) === ZW; }
    var sps = this.live.querySelectorAll('.bb_spoiler');
    for (var i = 0; i < sps.length; i++) {
      var sp = sps[i];
      if (!tailEsc(sp.nextSibling)) sp.parentNode.insertBefore(document.createTextNode(ZW), sp.nextSibling);
      if (!headEsc(sp.previousSibling)) sp.parentNode.insertBefore(document.createTextNode(ZW), sp);
    }
  };

  Enhancer.prototype.caretOutOfSpoilerTail = function () {
    var r = this.liveRange();
    if (!r || !r.collapsed) return false;
    var n = r.startContainer;
    if (n.nodeType === 3) n = n.parentNode;
    var sp = null;
    while (n && n !== this.live) {
      if (n.nodeType === 1 && /(^|\s)bb_spoiler(\s|$)/.test(n.className || '')) { sp = n; break; }
      n = n.parentNode;
    }
    if (!sp || noZw(sp.textContent) === '') return false;
    var tail = document.createRange();
    tail.setStart(r.startContainer, r.startOffset);
    tail.setEnd(sp, sp.childNodes.length);
    if (noZw(tail.toString()) !== '') return false;
    this.ensureSpoilerEscapes();
    var next = sp.nextSibling;
    if (!next || next.nodeType !== 3) return false;
    var off = next.nodeValue.charAt(0) === ZW ? 1 : 0;
    var sel = window.getSelection();
    var rr = document.createRange();
    rr.setStart(next, Math.min(off, next.nodeValue.length));
    rr.collapse(true);
    sel.removeAllRanges();
    sel.addRange(rr);
    return true;
  };

  Enhancer.prototype.setMode = function (mode) {
    if (this.mode === mode) return;
    if (mode === 'source') {
      this.syncFromLive();
      this.mode = 'source';
      this.live.style.display = 'none';
      this.ta.style.display = '';
      this.ta.focus();
    } else {
      if (this.ta.offsetHeight > 0) {
        this.live.style.minHeight = this.ta.offsetHeight + 'px';
        this.live.style.height = this.ta.offsetHeight + 'px';
      }
      this.mode = 'live';
      this.reloadLive();
      this.ta.style.display = 'none';
      this.live.style.display = '';
      this.live.focus();
    }
    this.updateTabs();
  };

  Enhancer.prototype.updateTabs = function () {
    if (this.tabWrite) this.tabWrite.classList.toggle('sre-active', this.mode === 'source');
    if (this.tabPreview) this.tabPreview.classList.toggle('sre-active', this.mode === 'live');
    this.refreshBlockState();
  };

  Enhancer.prototype.liveRange = function () {
    var sel = window.getSelection();
    if (!sel.rangeCount) return null;
    var r = sel.getRangeAt(0);
    if (!this.live.contains(r.commonAncestorContainer)) return null;
    return r;
  };

  Enhancer.prototype.caretEl = function () {
    var r = this.liveRange();
    if (!r) return null;
    var n = r.startContainer;
    return n.nodeType === 3 ? n.parentNode : n;
  };

  Enhancer.prototype.caretBlock = function () {
    var n = this.caretEl();
    while (n && n.parentNode !== this.live) n = n.parentNode;
    return n && n.parentNode === this.live ? n : null;
  };

  Enhancer.prototype.caretCell = function () {
    var n = this.caretEl();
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

  Enhancer.prototype.restoreCaret = function (node, off) {
    if (!node || !this.live.contains(node)) return false;
    var lim = node.nodeType === 3 ? node.nodeValue.length : node.childNodes.length;
    var r = document.createRange();
    try { r.setStart(node, Math.min(off, lim)); }
    catch (err) { return false; }
    r.collapse(true);
    var sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
    return true;
  };

  Enhancer.prototype.caretIntoBlock = function (bq, y) {
    var line = null;
    var kids = [];
    for (var c = bq.firstElementChild; c; c = c.nextElementSibling) kids.push(c);

    if (typeof y === 'number') {
      for (var i = 0; i < kids.length; i++) {
        var k = kids[i];
        if (!/sre-line/.test(k.className || '') && k.tagName !== 'TD' && k.tagName !== 'TH') continue;
        var r = k.getBoundingClientRect();
        if (y >= r.top && y <= r.bottom) { line = k; break; }
      }
      if (!line) {
        var bestGap = null, bestD = 12;
        for (var g = 0; g < kids.length; g++) {
          var gk = kids[g];
          if (!/sre-line/.test(gk.className || '') || noZw(gk.textContent) !== '') continue;
          var gkr = gk.getBoundingClientRect();
          var gd = Math.abs((gkr.top + gkr.bottom) / 2 - y);
          if (gd < bestD) { bestD = gd; bestGap = gk; }
        }
        if (bestGap) {
          line = bestGap;
        } else {
          var nl = emptyLine();
          var inserted = false;
          for (var j = 0; j < kids.length; j++) {
            var cr = kids[j].getBoundingClientRect();
            if (y < cr.top + cr.height / 2) { bq.insertBefore(nl, kids[j]); inserted = true; break; }
          }
          if (!inserted) bq.appendChild(nl);
          line = nl;
        }
      }
    } else {
      var first = bq.querySelector('.sre-line, li, td, th');
      line = first || null;
    }

    if (!line) return false;
    if (noZw(line.textContent) === '') line.innerHTML = '<br>';
    this.setCaret(line, false);
    return true;
  };

  Enhancer.prototype.afterCommand = function () {
    this.syncFromLive();
    this.live.focus();
    this.refreshBlockState();
  };

  Enhancer.prototype.refreshBlockState = function () {
    if (!this.bar) return;
    var off = this.mode === 'live' && !!this.caretCell();
    var els = this.bar.querySelectorAll('[data-sre-block]');
    for (var i = 0; i < els.length; i++) els[i].classList.toggle('sre-off', off);
  };

  Enhancer.prototype.blockEdge = function (top, r) {
    var node, stop;
    if (r.startContainer.nodeType === 3) {
      if (noZw(r.startContainer.nodeValue.slice(0, r.startOffset)) !== '') return null;
      node = r.startContainer.parentNode;
      stop = [].indexOf.call(node.childNodes, r.startContainer);
    } else {
      node = r.startContainer;
      stop = r.startOffset;
    }
    var blank = null;
    while (node) {
      var kids = node.childNodes;
      var levelBlank = null;
      for (var i = 0; i < stop && i < kids.length; i++) {
        var s = kids[i];
        if (noZw(s.textContent || '') !== '') return null;
        if (isBlankLine(s)) levelBlank = s;
      }
      if (!blank) blank = levelBlank;
      if (node === top) break;
      var par = node.parentNode;
      if (!par) return null;
      stop = [].indexOf.call(par.childNodes, node);
      node = par;
    }
    return blank ? { kind: 'blank', node: blank } : { kind: 'start' };
  };

  Enhancer.prototype.caretLine = function (top) {
    var r = this.liveRange();
    var n = r ? r.startContainer : top;
    if (n && n.nodeType === 3) n = n.parentNode;
    while (n && n !== top) {
      if (n.nodeType === 1 && (/sre-line/.test(n.className || '') || n.tagName === 'LI' || n.tagName === 'TD' || n.tagName === 'TH')) return n;
      n = n.parentNode;
    }
    if (top) {
      var first = top.querySelector('.sre-line, li, td, th');
      return first || top;
    }
    return top;
  };

  Enhancer.prototype.unwrapBlock = function (b) {
    var kind = styledKind(b);
    if (!kind) return [];
    if (kind === 'list') return this.unwrapList(b);
    var par = b.parentNode;
    if (!par) return [];
    var moved = [];
    var run = null;
    function putInline(n) {
      if (!run) {
        run = document.createElement('div');
        run.className = 'sre-line';
        par.insertBefore(run, b);
        moved.push(run);
      }
      run.appendChild(n);
    }
    var kids = [].slice.call(b.childNodes);
    for (var i = 0; i < kids.length; i++) {
      var ch = kids[i];
      if (ch.nodeType === 3) {
        if (noZw(ch.nodeValue) === '') b.removeChild(ch);
        else putInline(ch);
        continue;
      }
      if (ch.nodeType !== 1) { b.removeChild(ch); continue; }
      if (/bb_quote_author/.test(ch.className || '')) { b.removeChild(ch); continue; }
      if (isBlockEl(ch)) {
        run = null;
        b.removeChild(ch);
        par.insertBefore(ch, b);
        moved.push(ch);
      } else putInline(ch);
    }
    if (!moved.length) {
      var e2 = emptyLine();
      par.insertBefore(e2, b);
      moved.push(e2);
    }
    b.parentNode.removeChild(b);
    return moved;
  };

  Enhancer.prototype.unwrapList = function (b) {
    var par = b.parentNode;
    if (!par) return [];
    var moved = [];
    var kids = [].slice.call(b.children);
    for (var i = 0; i < kids.length; i++) {
      var li = kids[i];
      if (li.tagName !== 'LI') { b.removeChild(li); par.insertBefore(li, b); moved.push(li); continue; }
      b.removeChild(li);
      var d = document.createElement('div');
      d.className = 'sre-line';
      while (li.firstChild) d.appendChild(li.firstChild);
      if (!d.childNodes.length || noZw(d.textContent) === '') d.innerHTML = '<br>';
      par.insertBefore(d, b);
      moved.push(d);
    }
    if (!moved.length) {
      var e2 = emptyLine();
      par.insertBefore(e2, b);
      moved.push(e2);
    }
    b.parentNode.removeChild(b);
    return moved;
  };

  Enhancer.prototype.exitListItem = function (li) {
    var ul = li.parentNode;
    var par = ul.parentNode;
    if (!par) return false;
    var tail = document.createElement(ul.tagName.toLowerCase());
    tail.className = ul.className;
    for (var n = li.nextSibling; n;) {
      var nx = n.nextSibling;
      if (n.nodeType === 3) { if (noZw(n.nodeValue) === '') ul.removeChild(n); }
      else tail.appendChild(n);
      n = nx;
    }
    ul.removeChild(li);
    var line = emptyLine();
    line.innerHTML = '';
    while (li.firstChild) line.appendChild(li.firstChild);
    if (!line.childNodes.length) line.innerHTML = '<br>';
    par.insertBefore(line, ul.nextSibling);
    if (tail.children.length) par.insertBefore(tail, line.nextSibling);
    if (!ul.children.length) par.removeChild(ul);
    this.setCaret(line, false);
    this.afterCommand();
    return true;
  };

  Enhancer.prototype.caretInnerBox = function (r) {
    var n = r.startContainer;
    if (n.nodeType === 3) n = n.parentNode;
    var line = null;
    for (var k = n; k && k !== this.live; k = k.parentNode) {
      if (k.nodeType === 1 && (/sre-line/.test(k.className || '') || k.tagName === 'LI')) { line = k; break; }
    }
    if (!line) return null;
    var top = this.caretBlock();
    if (!top) return null;
    var box = null;
    for (var m = line.parentNode; m && m !== top; m = m.parentNode) {
      if (styledKind(m)) { box = m; break; }
    }
    if (!box) return null;
    var edge = this.blockEdge(box, r);
    return edge ? { box: box, line: line, edge: edge } : null;
  };

  Enhancer.prototype.caretStyledBox = function () {
    var top = this.caretBlock();
    if (!top) return null;
    for (var k = this.caretEl(); k && k !== top; k = k.parentNode) {
      if (k.nodeType === 1 && styledKind(k)) return { box: k, nested: true };
    }
    return styledKind(top) ? { box: top, nested: false } : null;
  };

  Enhancer.prototype.backspaceBoundary = function (r) {
    var li = this.caretLi();
    if (li && noZw(li.textContent) === '' && this.exitListItem(li)) return true;

    var sbx = this.caretStyledBox();
    if (sbx && styledKind(sbx.box) === 'code') {
      var codeLines = sbx.box.querySelectorAll('.sre-line');
      if (codeLines.length <= 1 && noZw(sbx.box.textContent) === '') {
        var codeEl = sbx.box;
        var codePar = codeEl.parentNode;
        var prevEl = codeEl.previousElementSibling;
        var nextEl = codeEl.nextElementSibling;
        while (prevEl && /bb_quote_author/.test(prevEl.className || '')) prevEl = prevEl.previousElementSibling;
        codePar.removeChild(codeEl);
        this.repairEmptyBlocks();
        var cTarget = null, cAtEnd = true;
        if (prevEl && prevEl.parentNode === codePar) {
          var cPl = prevEl.querySelectorAll('.sre-line');
          if (cPl.length) {
            cTarget = cPl[cPl.length - 1];
          } else if (prevEl.tagName === 'UL' || prevEl.tagName === 'OL') {
            var cPli = prevEl.querySelectorAll('li');
            if (cPli.length) cTarget = cPli[cPli.length - 1];
          } else if (isLine(prevEl)) {
            cTarget = prevEl;
          }
        }
        if (!cTarget && nextEl && nextEl.parentNode === codePar) {
          var cNl = nextEl.querySelectorAll('.sre-line');
          if (cNl.length) { cTarget = cNl[0]; cAtEnd = false; }
          else if (isLine(nextEl)) { cTarget = nextEl; cAtEnd = false; }
        }
        if (!cTarget) {
          var cAny = codePar.querySelectorAll('.sre-line');
          if (cAny.length) cTarget = cAny[0];
          else { cTarget = emptyLine(); codePar.appendChild(cTarget); }
          cAtEnd = false;
        }
        if (cTarget.nodeType === 1 && noZw(cTarget.textContent) === '' && !cTarget.querySelector('br')) {
          cTarget.innerHTML = '<br>';
        }
        this.setCaret(cTarget, cAtEnd);
        this.afterCommand();
        return true;
      }
    }

    var inner = this.caretInnerBox(r);
    if (inner) {
      if (inner.edge.kind === 'blank') {
        inner.edge.node.parentNode.removeChild(inner.edge.node);
        this.setCaret(inner.line, false);
        this.afterCommand();
        return true;
      }
      var ik = styledKind(inner.box);
      if (ik === 'list') {
        var cur = this.caretLi();
        return !!cur && this.exitListItem(cur);
      }
      var moved = this.unwrapBlock(inner.box);
      if (!moved.length) return false;
      this.setCaret(moved[0], false);
      this.afterCommand();
      return true;
    }

    var top = this.caretBlock();
    if (!top || top.parentNode !== this.live) return false;
    var edge = this.blockEdge(top, r);
    if (!edge) return false;
    if (edge.kind === 'blank') {
      if (!styledKind(top) && !styledKind(edge.node)) return false;
      var fromEl = r.startContainer.nodeType === 1;
      edge.node.parentNode.removeChild(edge.node);
      if (fromEl) {
        var ln = this.caretLine(top);
        if (ln) this.setCaret(ln, false);
      }
      this.afterCommand();
      return true;
    }
    var kind = styledKind(top);
    var prev = top.previousElementSibling;
    var prevBlank = prev && prev.parentNode === this.live && isBlankLine(prev) &&
      !styledKind(prev) && noZw(prev.textContent) === '';
    if (prevBlank && kind) {
      prev.parentNode.removeChild(prev);
      this.afterCommand();
      return true;
    }
    if (kind === 'list' && noZw(top.textContent) !== '') kind = '';
    if (kind) {
      var moved2 = this.unwrapBlock(top);
      if (moved2.length) this.setCaret(moved2[0], false);
      this.afterCommand();
      return true;
    }
    return false;
  };

  var INLINE_SEL = { b: 'b,strong', i: 'i,em', u: 'u,.bb_underline', strike: 's,strike,del,.bb_strike', spoiler: '.bb_spoiler' };
  var SVG_OPEN = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">';
  var ICON_SPOILER = SVG_OPEN + '<path d="M1.5 8S3.8 4.2 8 4.2s6.5 3.8 6.5 3.8-2.3 3.8-6.5 3.8S1.5 8 1.5 8z"/><circle cx="8" cy="8" r="1.6"/><line x1="3" y1="13" x2="13" y2="3"/></svg>';
  var ICON_HR = SVG_OPEN + '<line x1="2.5" y1="8" x2="13.5" y2="8"/></svg>';
  var ICON_UL = SVG_OPEN + '<circle cx="3.5" cy="4" r="1.1" fill="currentColor" stroke="none"/><circle cx="3.5" cy="8" r="1.1" fill="currentColor" stroke="none"/><circle cx="3.5" cy="12" r="1.1" fill="currentColor" stroke="none"/><line x1="6.5" y1="4" x2="13.5" y2="4"/><line x1="6.5" y1="8" x2="13.5" y2="8"/><line x1="6.5" y1="12" x2="13.5" y2="12"/></svg>';
  var ICON_OL = SVG_OPEN + '<text x="1.2" y="5.4" font-size="5.6" font-weight="600" fill="currentColor" stroke="none" font-family="Helvetica,Arial,sans-serif">1</text><text x="1.2" y="9.4" font-size="5.6" font-weight="600" fill="currentColor" stroke="none" font-family="Helvetica,Arial,sans-serif">2</text><text x="1.2" y="13.4" font-size="5.6" font-weight="600" fill="currentColor" stroke="none" font-family="Helvetica,Arial,sans-serif">3</text><line x1="6.5" y1="4" x2="13.5" y2="4"/><line x1="6.5" y1="8" x2="13.5" y2="8"/><line x1="6.5" y1="12" x2="13.5" y2="12"/></svg>';
  var ICON_QUOTE = SVG_OPEN + '<rect x="2.5" y="2.5" width="11" height="11" rx="1.5"/><line x1="5.6" y1="5.6" x2="5.6" y2="10.4"/><line x1="8" y1="6.2" x2="11.4" y2="6.2"/><line x1="8" y1="9.8" x2="11.4" y2="9.8"/></svg>';
  var ICON_TABLE = SVG_OPEN + '<rect x="2.5" y="3.5" width="11" height="9" rx="1"/><line x1="2.5" y1="7" x2="13.5" y2="7"/><line x1="7" y1="7" x2="7" y2="12.5"/><line x1="10.5" y1="7" x2="10.5" y2="12.5"/></svg>';
  var ICON_LINK = SVG_OPEN + '<path d="M6.7 8.7 a3.3 3.3 0 0 0 5 .4 l2-2 a3.3 3.3 0 0 0-4.7-4.7 L7.8 4"/><path d="M9.3 7.3 a3.3 3.3 0 0 0-5-.4 l-2 2 a3.3 3.3 0 0 0 4.7 4.7 L8.2 12"/></svg>';

  var MD_INLINE = [
    ['b', /\*\*([^*\n]+)\*\* $/],
    ['strike', /~~([^~\n]+)~~ $/],
    ['i', /(^|[^*])\*([^*\n]+)\* $/]
  ];

  function mdInline(text) {
    for (var i = 0; i < MD_INLINE.length; i++) {
      var tag = MD_INLINE[i][0], m = MD_INLINE[i][1].exec(text);
      if (!m) continue;
      var pre = tag === 'i' ? m[1] : '';
      var inner = tag === 'i' ? m[2] : m[1];
      return { index: m.index + pre.length, text: '[' + tag + ']' + inner + '[/' + tag + '] ' };
    }
    return null;
  }

  Enhancer.prototype.styleActive = function (tag, r) {
    var sel = INLINE_SEL[tag];
    var live = this.live;
    function has(n) {
      while (n && n !== live) {
        if (n.nodeType === 1 && n.matches(sel)) return true;
        n = n.parentNode;
      }
      return false;
    }
    if (r.collapsed) {
      var n0 = r.startContainer;
      if (n0.nodeType === 3) n0 = n0.parentNode;
      return has(n0);
    }
    var walker = document.createTreeWalker(live, NodeFilter.SHOW_TEXT, null);
    var any = false;
    while (walker.nextNode()) {
      var tn = walker.currentNode;
      if (!tn.nodeValue || !r.intersectsNode(tn)) continue;
      if (!has(tn.parentNode)) return false;
      any = true;
    }
    return any;
  };

  Enhancer.prototype.unwrapStyle = function (tag, r) {
    var sel = INLINE_SEL[tag];
    var live = this.live;
    var s = window.getSelection();
    if (r.collapsed) {
      var n = r.startContainer;
      if (n.nodeType === 3) n = n.parentNode;
      var el = null;
      while (n && n !== live) { if (n.nodeType === 1 && n.matches(sel)) { el = n; break; } n = n.parentNode; }
      if (!el) return;
      var marker = document.createTextNode(ZW);
      r.insertNode(marker);
      while (el.firstChild) el.parentNode.insertBefore(el.firstChild, el);
      el.parentNode.removeChild(el);
      var par = marker.parentNode, idx = [].indexOf.call(par.childNodes, marker);
      par.removeChild(marker);
      var rr = document.createRange();
      rr.setStart(par, idx);
      rr.collapse(true);
      s.removeAllRanges();
      s.addRange(rr);
      return;
    }
    var sc = r.startContainer, so = r.startOffset, ec = r.endContainer, eo = r.endOffset;
    var els = [].slice.call(live.querySelectorAll(sel)).filter(function (e) { return r.intersectsNode(e); });
    var headCutSc = els.some(function (e) { return e.contains(sc) && !(sc === e && so === 0); });
    var tailCutEc = els.some(function (e) { return e.contains(ec) && !(ec === e && eo === e.childNodes.length); });
    els.forEach(function (e) {
      if (sc === ec && sc.nodeType === 3 && e.childNodes.length === 1 && e.firstChild === sc) {
        var d = sc.nodeValue;
        if (so > 0) { var b = e.cloneNode(false); b.textContent = d.slice(0, so); e.parentNode.insertBefore(b, e); }
        if (eo < d.length) { var a = e.cloneNode(false); a.textContent = d.slice(eo); e.parentNode.insertBefore(a, e.nextSibling); }
        sc.nodeValue = d.slice(so, eo);
        return;
      }
      if (e.contains(sc) && !(sc === e && so === 0)) {
        var hr = document.createRange();
        hr.selectNodeContents(e);
        hr.setEnd(sc, so);
        var hf = hr.extractContents();
        if (hf.childNodes.length) {
          var before = e.cloneNode(false);
          before.appendChild(hf);
          e.parentNode.insertBefore(before, e);
          if (sc === ec) eo -= so;
        }
      }
      if (e.contains(ec) && !(ec === e && eo === e.childNodes.length)) {
        var tr = document.createRange();
        tr.selectNodeContents(e);
        tr.setStart(ec, eo);
        var tf = tr.extractContents();
        if (tf.childNodes.length) {
          var after = e.cloneNode(false);
          after.appendChild(tf);
          e.parentNode.insertBefore(after, e.nextSibling);
        }
      }
    });
    els.forEach(function (e) {
      if (e.parentNode && (e.textContent !== '' || r.containsNode(e, false))) {
        while (e.firstChild) e.parentNode.insertBefore(e.firstChild, e);
        e.parentNode.removeChild(e);
      }
    });
    var so2 = headCutSc ? 0 : so;
    var eo2 = tailCutEc ? (ec.nodeType === 3 ? ec.nodeValue.length : ec.childNodes.length) : eo;
    if (sc.nodeType === 3) so2 = Math.min(so2, sc.nodeValue.length);
    if (ec.nodeType === 3) eo2 = Math.min(eo2, ec.nodeValue.length);
    if (sc.nodeType === 1) so2 = Math.min(so2, sc.childNodes.length);
    if (ec.nodeType === 1) eo2 = Math.min(eo2, ec.childNodes.length);
    var rr2 = document.createRange();
    if (live.contains(sc) && live.contains(ec)) { rr2.setStart(sc, so2); rr2.setEnd(ec, eo2); }
    else { rr2.selectNodeContents(live); rr2.collapse(false); }
    s.removeAllRanges();
    s.addRange(rr2);
  };

  Enhancer.prototype.runLeftOfCaret = function (tag) {
    var sel = INLINE_SEL[tag];
    var r = this.liveRange();
    if (!r || !r.collapsed) return null;
    var node = r.startContainer, off = r.startOffset, cur = null;
    if (node.nodeType === 3) {
      if (noZw(node.nodeValue.slice(0, off)) !== '') return null;
      cur = node.previousSibling || (node.parentNode === this.live ? null : node.parentNode);
    } else if (node.nodeType === 1) {
      var pre = '';
      for (var i = 0; i < off; i++) pre += node.childNodes[i].textContent || '';
      if (noZw(pre) !== '') return null;
      cur = off > 0 ? node.childNodes[off - 1] : (node.previousSibling || (node.parentNode === this.live ? null : node.parentNode));
    } else return null;
    while (cur && cur !== this.live) {
      if (cur.nodeType === 1) return cur.matches(sel) ? cur : null;
      if (cur.nodeType === 3 && noZw(cur.nodeValue) !== '') return null;
      cur = cur.previousSibling || (cur.parentNode === this.live ? null : cur.parentNode);
    }
    return null;
  };

  Enhancer.prototype.liveInline = function (tag) {
    var sbx = this.caretStyledBox();
    if (sbx && styledKind(sbx.box) === 'code') return;
    var r = this.liveRange();
    if (!r) { this.live.focus(); r = this.liveRange(); }
    if (!r) return;
    if (this.styleActive(tag, r)) {
      this.unwrapStyle(tag, r);
      this.afterCommand();
      return;
    }
    var left = r.collapsed ? this.runLeftOfCaret(tag) : null;
    if (left) {
      var lr = document.createRange();
      lr.selectNodeContents(left);
      lr.collapse(false);
      this.unwrapStyle(tag, lr);
      this.afterCommand();
      return;
    }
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
        e.textContent = ZW;
        return e;
      }
      try { rr.surroundContents(e); }
      catch (err) { e.appendChild(rr.extractContents()); rr.insertNode(e); }
      return e;
    }
    var blocks = this.selectedBlocks();
    var multi = r.commonAncestorContainer === this.live || blocks.length > 1;
    var wasCollapsed = r.collapsed;
    var first = null, last = null;
    if (multi && blocks.length) {
      var targets = [];
      for (var b = 0; b < blocks.length; b++) {
        if (/bb_code/.test(blocks[b].className || '')) continue;
        var innerBlocks = blocks[b].querySelectorAll('div.sre-line, div.bb_h1, div.bb_h2, div.bb_h3');
        if (innerBlocks.length) {
          for (var t = 0; t < innerBlocks.length; t++) targets.push(innerBlocks[t]);
        } else targets.push(blocks[b]);
      }
      for (var i = 0; i < targets.length; i++) {
        var br = document.createRange();
        br.selectNodeContents(targets[i]);
        var w = wrapRange(br);
        if (!first) first = w;
        last = w;
      }
    } else {
      last = first = wrapRange(r);
    }
    if (last) {
      if (wasCollapsed) this.setCaret(last, true);
      else {
        var sel2 = window.getSelection();
        var rr2 = document.createRange();
        rr2.setStart(first, 0);
        rr2.setEnd(last, last.childNodes.length);
        sel2.removeAllRanges();
        sel2.addRange(rr2);
      }
    }
    this.afterCommand();
  };

  Enhancer.prototype.liveHeading = function (tag) {
    if (this.caretCell()) return;
    var sb = this.caretStyledBox();
    if (sb && styledKind(sb.box) === 'code') return;
    var cr = this.liveRange();
    var sc = cr && cr.startContainer, so = cr ? cr.startOffset : 0;
    var blocks = this.selectedBlocks();
    for (var i = 0; i < blocks.length; i++) {
      var b = blocks[i];
      var c = b.className || '';
      if (/bb_h[123]/.test(c)) {
        if (c.indexOf('bb_' + tag) >= 0) this.unwrapBlock(b);
        else b.className = 'bb_' + tag;
      } else if (b.tagName === 'DIV' || b.tagName === 'P') {
        b.className = 'bb_' + tag;
      }
    }
    if (sc) this.restoreCaret(sc, so);
    this.afterCommand();
  };

  Enhancer.prototype.liveQuote = function () {
    if (this.caretCell()) return;
    var cb = this.caretBlock();
    if (cb && cb.tagName === 'BLOCKQUOTE') {
      var cr = this.liveRange();
      var sc = cr && cr.startContainer, so = cr ? cr.startOffset : 0;
      var moved = this.unwrapBlock(cb);
      if (sc) this.restoreCaret(sc, so);
      else if (moved.length) this.setCaret(moved[0], false);
      else { this.ensureTrailingLine(); this.setCaret(this.live.lastElementChild, false); }
      this.afterCommand();
      return;
    }
    var blocks = this.selectedBlocks();
    if (!blocks.length) {
      var lastEl = this.live.lastElementChild;
      if (!lastEl) { this.ensureTrailingLine(); lastEl = this.live.lastElementChild; }
      if (!lastEl) return;
      this.setCaret(lastEl, true);
      blocks = this.selectedBlocks();
      if (!blocks.length) return;
    }
    var bq = document.createElement('blockquote');
    bq.className = 'bb_blockquote';
    blocks[0].parentNode.insertBefore(bq, blocks[0]);
    for (var i = 0; i < blocks.length; i++) bq.appendChild(blocks[i]);
    if (!this.caretIntoLastLine(bq)) this.setCaret(bq, true);
    this.afterCommand();
  };

  Enhancer.prototype.caretIntoLastLine = function (box) {
    var ls = box.querySelectorAll('.sre-line');
    var line = ls.length ? ls[ls.length - 1] : box.lastElementChild;
    if (!line) return false;
    if (noZw(line.textContent) === '') {
      if (!line.querySelector('br')) line.innerHTML = '<br>';
      this.setCaret(line, false);
    } else {
      this.setCaret(line, true);
    }
    return true;
  };

  Enhancer.prototype.quoteTarget = function () {
    var bq = null;
    for (var n = this.caretEl(); n && n !== this.live; n = n.parentNode) {
      if (n.tagName === 'BLOCKQUOTE') { bq = n; break; }
    }
    if (!bq) return null;
    var r = this.liveRange();
    var lines = [];
    for (var i = 0; i < bq.children.length; i++) {
      var k = bq.children[i];
      if (/sre-line/.test(k.className || '') && (!r || r.intersectsNode(k))) lines.push(k);
    }
    return lines.length ? { bq: bq, lines: lines } : null;
  };

  Enhancer.prototype.liveCode = function () {
    if (this.caretCell()) return;
    var cb = this.caretStyledBox();
    if (cb && styledKind(cb.box) === 'code') {
      var cr = this.liveRange();
      var sc = cr && cr.startContainer, so = cr ? cr.startOffset : 0;
      var moved = this.unwrapBlock(cb.box);
      if (sc) this.restoreCaret(sc, so);
      else if (moved.length) this.setCaret(moved[0], false);
      this.afterCommand();
      return;
    }
    var q = this.quoteTarget();
    if (q) {
      var qt = q.lines.map(function (b) { return noZw(b.innerText || '').replace(/\n$/, ''); }).join('\n');
      var qc = makeCodeBox(qt);
      q.bq.insertBefore(qc, q.lines[0]);
      for (var qj = 0; qj < q.lines.length; qj++) q.lines[qj].parentNode.removeChild(q.lines[qj]);
      if (!this.caretIntoLastLine(qc)) this.setCaret(qc, true);
      this.afterCommand();
      return;
    }
    var cblk = this.caretBlock();
    if (cblk && cblk.tagName === 'BLOCKQUOTE') return;
    var blocks = this.selectedBlocks();
    if (!blocks.length) return;
    var txt = blocks.map(function (b) { return b.innerText.replace(/\n$/, ''); }).join('\n');
    var code = makeCodeBox(txt);
    blocks[0].parentNode.insertBefore(code, blocks[0]);
    for (var i = 0; i < blocks.length; i++) blocks[i].parentNode.removeChild(blocks[i]);
    if (!this.caretIntoLastLine(code)) this.setCaret(code, true);
    this.afterCommand();
  };

  Enhancer.prototype.liveList = function (ordered) {
    if (this.caretCell()) return;
    var cbx = this.caretStyledBox();
    if (cbx && styledKind(cbx.box) === 'code') return;
    var cb = cbx && styledKind(cbx.box) === 'list' ? cbx.box : null;
    if (cb) {
      var want = ordered ? 'OL' : 'UL';
      if (cb.tagName === want) {
        var crL = this.liveRange();
        var scL = crL && crL.startContainer, soL = crL ? crL.startOffset : 0;
        var movedL = this.unwrapList(cb);
        if (!(scL && this.restoreCaret(scL, soL)) && movedL.length) {
          this.setCaret(movedL[0], false);
        }
        this.afterCommand();
        return;
      }
      var swapped = document.createElement(want);
      swapped.className = cb.className;
      while (cb.firstChild) swapped.appendChild(cb.firstChild);
      cb.parentNode.replaceChild(swapped, cb);
      var flSwap = swapped.firstElementChild;
      this.setCaret((flSwap && flSwap.tagName === 'LI') ? flSwap : swapped, true);
      this.afterCommand();
      return;
    }
    var ql = this.quoteTarget();
    if (ql) {
      var qul = document.createElement(ordered ? 'ol' : 'ul');
      qul.className = 'bb_ul';
      ql.bq.insertBefore(qul, ql.lines[0]);
      for (var qi = 0; qi < ql.lines.length; qi++) {
        var qli = document.createElement('li');
        while (ql.lines[qi].firstChild) qli.appendChild(ql.lines[qi].firstChild);
        if (!qli.childNodes.length || noZw(qli.textContent) === '') qli.innerHTML = '<br>';
        qul.appendChild(qli);
        ql.lines[qi].parentNode.removeChild(ql.lines[qi]);
      }
      var qfl = qul.firstElementChild;
      this.setCaret((qfl && qfl.tagName === 'LI') ? qfl : qul, true);
      this.afterCommand();
      return;
    }
    var cblkL = this.caretBlock();
    if (cblkL && (cblkL.tagName === 'BLOCKQUOTE' || /bb_code/.test(cblkL.className || ''))) return;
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
    var flCreate = ul.firstElementChild;
    this.setCaret((flCreate && flCreate.tagName === 'LI') ? flCreate : ul, true);
    this.afterCommand();
  };

  Enhancer.prototype.liveHr = function () {
    if (this.caretCell()) return;
    var hr = document.createElement('hr');
    hr.className = 'bb_hr';
    this.insertBlock(hr);
    var line = emptyLine();
    hr.parentNode.insertBefore(line, hr.nextSibling);
    this.setCaret(line, false);
    this.afterCommand();
  };

  Enhancer.prototype.linkDialog = function (initText, onOk, onCancel) {
    var old = document.getElementById('sre-link-dlg');
    if (old) old.parentNode.removeChild(old);

    var mask = document.createElement('div');
    mask.id = 'sre-link-dlg';
    mask.className = 'sre-dlg-mask';
    var panel = document.createElement('div');
    panel.className = 'sre-dlg';

    function field(labelText, value) {
      var f = document.createElement('div');
      f.className = 'sre-dlg-field';
      var l = document.createElement('div');
      l.className = 'sre-dlg-label';
      l.textContent = labelText;
      var inp = document.createElement('input');
      inp.type = 'text';
      inp.className = 'sre-dlg-input';
      inp.spellcheck = false;
      inp.value = value || '';
      f.appendChild(l);
      f.appendChild(inp);
      panel.appendChild(f);
      return inp;
    }

    var urlIn = field(L('链接地址', 'URL'), '');
    var err = document.createElement('div');
    err.className = 'sre-dlg-err';
    err.textContent = L('仅支持 http/https/steam 链接', 'Only http/https/steam links are supported');
    panel.appendChild(err);
    var textIn = field(L('链接文字', 'Link text'), initText);

    var btns = document.createElement('div');
    btns.className = 'sre-dlg-btns';
    function makeBtn(cls, label) {
      var a = document.createElement('a');
      a.href = 'javascript:void(0)';
      a.className = cls;
      var s = document.createElement('span');
      s.textContent = label;
      a.appendChild(s);
      return a;
    }
    var cancel = makeBtn('sre-dlg-btn sre-dlg-cancel', L('取消', 'Cancel'));
    var ok = makeBtn('sre-dlg-btn sre-dlg-ok', L('确定', 'OK'));
    btns.appendChild(cancel);
    btns.appendChild(ok);
    panel.appendChild(btns);
    mask.appendChild(panel);
    document.body.appendChild(mask);

    function close(cancelled) {
      mask.removeEventListener('keydown', onKey, true);
      if (mask.parentNode) mask.parentNode.removeChild(mask);
      if (cancelled && onCancel) onCancel();
    }
    function submit() {
      var url = safeUrl(urlIn.value);
      if (!url) {
        err.className = 'sre-dlg-err sre-dlg-err-on';
        urlIn.focus();
        return;
      }
      var text = textIn.value.replace(/^\s+|\s+$/g, '');
      close(false);
      onOk(url, text);
    }
    function onKey(e) {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
      else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); submit(); }
    }
    mask.addEventListener('keydown', onKey, true);
    cancel.addEventListener('mousedown', function (e) { e.preventDefault(); });
    cancel.addEventListener('click', function (e) { e.preventDefault(); close(true); });
    ok.addEventListener('mousedown', function (e) { e.preventDefault(); });
    ok.addEventListener('click', function (e) { e.preventDefault(); submit(); });
    mask.addEventListener('mousedown', function (e) { if (e.target === mask) close(true); });
    urlIn.focus();
  };

  Enhancer.prototype.liveLink = function () {
    var self = this;
    var r = this.liveRange();
    if (!r) { this.live.focus(); r = this.liveRange(); }
    if (!r) return;
    var saved = r.cloneRange();
    var selText = saved.collapsed ? '' : noZw(saved.toString());
    this.linkDialog(selText, function (url, text) {
      if (!self.live.contains(saved.commonAncestorContainer)) return;
      var a = document.createElement('a');
      a.className = 'bb_link';
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = text || url;
      saved.deleteContents();
      saved.insertNode(a);
      self.setCaret(a, true);
      self.afterCommand();
    }, function () {
      if (!self.live.contains(saved.commonAncestorContainer)) return;
      var sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(saved);
    });
  };

  Enhancer.prototype.liveTable = function (rows, cols) {
    if (this.caretCell()) return;
    var holder = document.createElement('div');
    holder.innerHTML = renderLive(tableBB(rows || 2, cols || 2));
    var t = holder.firstChild;
    this.insertBlock(t);
    this.setCaret(t.querySelector('th'), false);
    this.afterCommand();
  };

  Enhancer.prototype.caretLi = function () {
    var lr = this.liveRange();
    if (!lr) return null;
    var ln = lr.startContainer;
    if (ln && ln.nodeType === 3) ln = ln.parentNode;
    var orig = ln;
    while (ln && ln !== this.live) {
      if (ln.nodeType === 1 && ln.tagName === 'LI') return ln;
      ln = ln.parentNode;
    }
    var cb = null;
    for (var q = orig; q && q !== this.live; q = q.parentNode) {
      if (q.nodeType === 1 && (q.tagName === 'UL' || q.tagName === 'OL')) { cb = q; break; }
    }
    if (cb) {
      var kids = cb.children;
      if (!kids.length) return null;
      var idx = (orig === cb) ? lr.startOffset : -1;
      if (idx < 0 || idx >= kids.length) idx = kids.length - 1;
      while (idx > 0 && kids[idx] && kids[idx].tagName !== 'LI') idx--;
      if (kids[idx] && kids[idx].tagName === 'LI') return kids[idx];
    }
    return null;
  };

  Enhancer.prototype.listIndent = function (forward) {
    var curLi = this.caretLi();
    if (!curLi) return false;
    var parentUl = curLi.parentNode;
    if (forward) {
      var prevLi = curLi.previousElementSibling;
      if (!prevLi || prevLi.tagName !== 'LI') return false;
      var nested = null;
      for (var k = 0; k < prevLi.children.length; k++) {
        if (prevLi.children[k].tagName === 'UL' || prevLi.children[k].tagName === 'OL') { nested = prevLi.children[k]; break; }
      }
      if (!nested) {
        nested = document.createElement(parentUl.tagName.toLowerCase());
        nested.className = 'bb_ul';
        prevLi.appendChild(nested);
      }
      nested.appendChild(curLi);
    } else {
      var ancestorLi = parentUl.parentNode;
      if (!ancestorLi || ancestorLi.tagName !== 'LI') return false;
      ancestorLi.parentNode.insertBefore(curLi, ancestorLi.nextSibling);
      if (!parentUl.children.length) parentUl.parentNode.removeChild(parentUl);
    }
    this.setCaret(curLi, false);
    this.syncFromLive();
    return true;
  };

  Enhancer.prototype.onKey = function (e, mode) {
    if (e.isComposing || e.keyCode === 229) return;
    var mod = e.ctrlKey || e.metaKey;
    if (mode === 'live' && e.key === 'Tab' && !mod) {
      if (this.listIndent(!e.shiftKey)) { e.preventDefault(); return; }
    }
    if (mode === 'live' && e.key === 'Backspace' && !mod) {
      var lr0 = this.liveRange();
      if (lr0 && lr0.collapsed && this.backspaceBoundary(lr0)) { e.preventDefault(); return; }
    }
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
      var sbList = this.caretStyledBox();
      var listEl = sbList && styledKind(sbList.box) === 'list' ? sbList.box : null;
      if (listEl) {
        var curLi = this.caretLi();
        if (curLi) {
          var lr = this.liveRange();
          if (lr && !curLi.contains(lr.startContainer)) {
            this.setCaret(curLi, true);
            lr = this.liveRange();
          }
          e.preventDefault();
          var lt = document.createRange();
          lt.selectNodeContents(curLi);
          lt.setStart(lr.startContainer, lr.startOffset);
          var newLi = document.createElement('li');
          newLi.appendChild(lt.extractContents());
          if (!newLi.childNodes.length || noZw(newLi.textContent) === '') newLi.innerHTML = '<br>';
          if (!curLi.childNodes.length || noZw(curLi.textContent) === '') curLi.innerHTML = '<br>';
          curLi.parentNode.insertBefore(newLi, curLi.nextSibling);
          this.setCaret(newLi, false);
          this.syncFromLive();
          return;
        }
      }
      var cell = this.caretCell();
      if (cell) {
        e.preventDefault();
        var row = cell.parentNode;
        var body = row.parentNode;
        var idx = [].indexOf.call(row.children, cell);
        var nextRow = row.nextElementSibling;
        if (nextRow) {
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
      var sbCode = this.caretStyledBox();
      var codeBox = sbCode && styledKind(sbCode.box) === 'code' ? sbCode.box : null;
      if (codeBox) {
        var rcode = this.liveRange();
        if (rcode) {
          var post = document.createRange();
          post.selectNodeContents(codeBox);
          post.setStart(rcode.startContainer, rcode.startOffset);
          var ln0 = rcode.startContainer;
          if (ln0.nodeType === 3) ln0 = ln0.parentNode;
          while (ln0 && ln0.parentNode !== codeBox) ln0 = ln0.parentNode;
          var lineEmpty = ln0 && ln0 !== codeBox && noZw(ln0.textContent) === '';
          if (post.toString() === '' && lineEmpty) {
            e.preventDefault();
            if (ln0.parentNode === codeBox && ln0.textContent === '') codeBox.removeChild(ln0);
            var cd = emptyLine();
            codeBox.parentNode.insertBefore(cd, codeBox.nextSibling);
            this.setCaret(cd, false);
            this.syncFromLive();
            return;
          }
          if (ln0 && ln0 !== codeBox) {
            e.preventDefault();
            var tail2 = document.createRange();
            tail2.selectNodeContents(ln0);
            tail2.setStart(rcode.startContainer, rcode.startOffset);
            var nline = document.createElement('div');
            nline.className = 'sre-line';
            nline.appendChild(tail2.extractContents());
            if (!nline.childNodes.length || noZw(nline.textContent) === '') nline.innerHTML = '<br>';
            if (!ln0.childNodes.length) ln0.innerHTML = '<br>';
            ln0.parentNode.insertBefore(nline, ln0.nextSibling);
            this.setCaret(nline, false);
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
    this.repairEmptyBlocks();
    var cb = this.caretBlock();
    if (!cb || cb.tagName !== 'DIV') return;
    var c = cb.className || '';
    if (!/sre-line/.test(c) && c !== '') return;
    if (cb.querySelector('b,i,u,s,span,a,div,blockquote,ul,ol,table')) return;
    if (cb.querySelector('br')) return;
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
      var dl = emptyLine();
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
      var nl = emptyLine();
      cb.parentNode.replaceChild(hr, cb);
      hr.parentNode.insertBefore(nl, hr.nextSibling);
      this.setCaret(nl, false);
      this.syncFromLive();
      return;
    }
    var md = mdInline(text);
    if (md) {
      cb.innerHTML = renderLive(text.slice(0, md.index) + md.text).replace(/^<div class="sre-line">/, '').replace(/<\/div>$/, '');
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
    var ta = this.ta, a = ta.selectionStart, b = ta.selectionEnd, v = ta.value;
    var open = '[' + tag + ']', close = '[/' + tag + ']';
    if (b - a >= open.length + close.length && v.slice(a, a + open.length) === open && v.slice(b - close.length, b) === close) {
      this.replaceRange(a, b, v.slice(a + open.length, b - close.length), a);
      ta.selectionEnd = b - open.length - close.length;
      return;
    }
    if (a >= open.length && v.slice(a - open.length, a) === open && v.slice(b, b + close.length) === close) {
      this.replaceRange(a - open.length, b + close.length, v.slice(a, b), a - open.length);
      ta.selectionEnd = b - open.length;
      return;
    }
    this.wrapSel(open, close);
  };

  Enhancer.prototype.blockCmd = function (tag) {
    var r = this.lineRange();
    var body = this.ta.value.slice(r[0], r[1]);
    var open = '[' + tag + ']', close = '[/' + tag + ']';
    if (body.indexOf('\n') === -1) {
      var lead = body.match(/^\s*/)[0];
      var core = body.slice(lead.length);
      if (core.indexOf(open) === 0 && core.length >= open.length + close.length && core.slice(-close.length) === close) {
        var inner = core.slice(open.length, core.length - close.length);
        var at = r[0] + lead.length;
        this.replaceRange(r[0], r[1], lead + inner, at + inner.length);
        this.ta.selectionStart = this.ta.selectionEnd = at + inner.length;
        return;
      }
    }
    this.replaceRange(r[0], r[1], open + body + close, r[0] + open.length + body.length);
    this.ta.selectionStart = r[0] + open.length;
    this.ta.selectionEnd = r[0] + open.length + body.length;
  };

  Enhancer.prototype.hrCmd = function () {
    var ta = this.ta;
    var a = ta.selectionStart;
    this.replaceRange(a, ta.selectionEnd, '\n[hr][/hr]\n', a + 11);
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
    var self = this;
    var ta = this.ta;
    var a = ta.selectionStart, b = ta.selectionEnd;
    var sel = ta.value.slice(a, b);
    this.linkDialog(sel, function (url, text) {
      var body = '[url=' + url + ']' + (text || url) + '[/url]';
      self.replaceRange(a, b, body, a + body.length);
    }, function () { ta.focus(); });
  };

  Enhancer.prototype.tableCmd = function (rows, cols) {
    var ta = this.ta;
    var a = ta.selectionStart;
    var tpl = tableBB(rows || 2, cols || 2);
    this.replaceRange(a, ta.selectionEnd, tpl, a + tpl.length);
  };

  Enhancer.prototype.tablePicker = function (anchor) {
    var self = this;
    var old = document.getElementById('sre-grid-pop');
    if (old) { if (old.__sreClose) old.__sreClose(); else if (old.parentNode) old.parentNode.removeChild(old); return; }
    var MAX_C = 6, MAX_R = 5;
    var pop = document.createElement('div');
    pop.id = 'sre-grid-pop';
    pop.className = 'sre-grid-pop';
    var grid = document.createElement('div');
    grid.className = 'sre-grid';
    grid.style.gridTemplateColumns = 'repeat(' + MAX_C + ', 14px)';
    var label = document.createElement('div');
    label.className = 'sre-grid-size';
    var cells = [], curC = 2, curR = 2;
    function paint() {
      for (var i = 0; i < cells.length; i++) {
        var el = cells[i];
        var on = +el.dataset.c <= curC && +el.dataset.r <= curR;
        el.className = 'sre-grid-cell' + (on ? ' sre-grid-on' : '');
      }
      label.textContent = curC + ' x ' + curR;
    }
    for (var r = 1; r <= MAX_R; r++) {
      for (var c = 1; c <= MAX_C; c++) {
        var cell = document.createElement('div');
        cell.className = 'sre-grid-cell';
        cell.dataset.r = r;
        cell.dataset.c = c;
        cell.addEventListener('mousedown', function (e) { e.preventDefault(); });
        cell.addEventListener('mouseenter', function () { curC = +this.dataset.c; curR = +this.dataset.r; paint(); });
        cell.addEventListener('click', function () {
          var nR = +this.dataset.r, nC = +this.dataset.c;
          close();
          if (self.mode === 'source') self.tableCmd(nR, nC);
          else self.liveTable(nR, nC);
        });
        grid.appendChild(cell);
        cells.push(cell);
      }
    }
    paint();
    pop.appendChild(grid);
    pop.appendChild(label);
    document.body.appendChild(pop);
    var rect = anchor.getBoundingClientRect();
    var left = Math.max(8, Math.round(rect.right - pop.offsetWidth));
    pop.style.left = left + 'px';
    pop.style.top = Math.round(rect.bottom + 4) + 'px';
    function close() {
      document.removeEventListener('mousedown', onDoc, true);
      document.removeEventListener('keydown', onEsc, true);
      if (pop.parentNode) pop.parentNode.removeChild(pop);
    }
    pop.__sreClose = close;
    function onDoc(e) { if (!pop.contains(e.target) && !anchor.contains(e.target)) close(); }
    function onEsc(e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } }
    setTimeout(function () {
      if (!pop.parentNode) return;
      document.addEventListener('mousedown', onDoc, true);
      document.addEventListener('keydown', onEsc, true);
    }, 0);
  };

  Enhancer.prototype.markdownRules = function () {
    var ta = this.ta;
    if (ta.selectionStart !== ta.selectionEnd) return;
    var v = ta.value, p = ta.selectionStart;
    var ls = v.lastIndexOf('\n', p - 1) + 1;
    var le = v.indexOf('\n', p);
    if (le < 0) le = v.length;
    var before = v.slice(ls, p);
    var md = mdInline(before);
    if (md) {
      this.replaceRange(ls + md.index, p, md.text, ls + md.index + md.text.length);
      return;
    }
    var hm = /^(#{1,3})\s*(.*)$/.exec(before);
    if (hm) {
      var ht = 'h' + hm[1].length;
      this.replaceRange(ls, le, '[' + ht + ']' + (hm[2] || '') + '[/' + ht + ']',
        ls + ht.length + 2 + (hm[2] || '').length);
      return;
    }
    if (/^---+$/.test(before) && p === le) {
      this.replaceRange(ls, le, '[hr][/hr]\n', ls + 10);
      return;
    }
    var qm = /^>\s*(.*)$/.exec(before);
    if (qm) {
      this.replaceRange(ls, le, '[quote]' + (qm[1] || '') + '[/quote]', ls + 7 + (qm[1] || '').length);
      return;
    }
    var lm = /^(\s*)([-*+]|\d+\.)\s*(.*)$/.exec(before);
    if (lm) {
      var lt = lm[2].indexOf('.') >= 0 ? 'olist' : 'list';
      var lo = '[' + lt + ']\n[*]';
      this.replaceRange(ls, le, lo + (lm[3] || '') + '\n[/' + lt + ']', ls + lo.length + (lm[3] || '').length);
      return;
    }
  };

  var SELECTORS = ['#game_recommendation', '#ReviewEditTextArea'];
  var SELECTOR_STR = SELECTORS.join(',');

  function attach(ta) {
    if (ta.__sre || !ta.parentElement) return;
    ta.__sre = new Enhancer(ta);
  }

  function scan() {
    var list = document.querySelectorAll(SELECTOR_STR);
    for (var i = 0; i < list.length; i++) attach(list[i]);
  }

  function init() {
    injectCss(CHROME_CSS, 'sre-chrome-css');
    if (!pageHasBBCss()) injectCss(BB_FALLBACK_CSS, 'sre-bb-css');
    scan();
    injectReviewButtons();
    var retry = 0, retryTimer = setInterval(function () {
      retry++;
      injectReviewButtons();
      if (retry >= 6) clearInterval(retryTimer);
    }, 350);

    if (typeof window !== 'undefined') window.__sre = { bbToMarkdown: bbToMarkdown, bbToPlainText: bbToPlainText };

    var mo = new MutationObserver(function (records) {
      var changed = false;
      for (var i = 0; i < records.length; i++) {
        var added = records[i].addedNodes;
        for (var j = 0; j < added.length; j++) {
          var nd = added[j];
          if (nd.nodeType !== 1) continue;
          if (nd.matches(SELECTOR_STR) || nd.querySelector(SELECTOR_STR)) { scan(); changed = true; }
          if (nd.matches('.review_posted_ctn, .review_controls_right, #game_recommendation') || nd.querySelector('.review_posted_ctn, #game_recommendation')) {
            changed = true;
          }
        }
      }
      if (changed) injectReviewButtons();
    });
    mo.observe(document.body, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})()
