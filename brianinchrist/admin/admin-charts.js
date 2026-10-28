/* admin-charts.js — 自写 SVG 图表，无外部依赖。
 * 暴露 window.AdminCharts = { line, bars, sparkline }。
 * 所有函数空数据安全：空数组返回占位 <svg>，不抛异常。
 * 颜色通过 CSS 变量读取（--adm-*），跟随深浅色主题。
 */
(function () {
  'use strict';

  var NS = 'http://www.w3.org/2000/svg';

  function cssVar(name, fallback) {
    try {
      var v = getComputedStyle(document.documentElement).getPropertyValue(name);
      v = (v || '').trim();
      return v || fallback;
    } catch (e) {
      return fallback;
    }
  }

  function el(tag, attrs, text) {
    var n = document.createElementNS(NS, tag);
    if (attrs) {
      for (var k in attrs) {
        if (Object.prototype.hasOwnProperty.call(attrs, k)) n.setAttribute(k, attrs[k]);
      }
    }
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }

  function num(v) {
    var n = Number(v);
    return isFinite(n) ? n : 0;
  }

  function emptySvg(w, h, label) {
    var s = el('svg', { viewBox: '0 0 ' + w + ' ' + h, role: 'img', 'aria-label': label || '暂无数据' });
    var t = el('text', { x: w / 2, y: h / 2, 'text-anchor': 'middle', fill: cssVar('--adm-faint', '#7A6C55'), 'font-size': 13 }, '暂无数据');
    s.appendChild(t);
    return s;
  }

  function fmtTick(v) {
    v = num(v);
    if (v >= 10000) return (v / 10000).toFixed(v % 10000 === 0 ? 0 : 1) + '万';
    if (v >= 1000) return (v / 1000).toFixed(v % 1000 === 0 ? 0 : 1) + 'k';
    return String(Math.round(v));
  }

  /* 折线图：line(svg容器, {days:[], series:{name:[...]}, previous:{name:[]} })
   * 本期实线，上期虚线。返回 SVGElement。
   */
  function line(opts) {
    opts = opts || {};
    var W = 640, H = 220, PL = 44, PR = 8, PT = 10, PB = 26;
    var days = Array.isArray(opts.days) ? opts.days : [];
    var series = opts.series && typeof opts.series === 'object' ? opts.series : {};
    var prev = opts.previous && typeof opts.previous === 'object' ? opts.previous : null;
    var names = Object.keys(series).filter(function (k) { return Array.isArray(series[k]) && series[k].length; });
    if (!days.length || !names.length) return emptySvg(W, H, '趋势暂无数据');

    var all = [];
    names.forEach(function (k) { series[k].forEach(function (v) { all.push(num(v)); }); });
    if (prev) Object.keys(prev).forEach(function (k) { if (Array.isArray(prev[k])) prev[k].forEach(function (v) { all.push(num(v)); }); });
    var max = Math.max.apply(null, all.concat([0]));
    if (max <= 0) max = 1;

    var iw = W - PL - PR, ih = H - PT - PB;
    function x(i, n) { return PL + (n <= 1 ? iw / 2 : (i / (n - 1)) * iw); }
    function y(v) { return PT + ih - (num(v) / max) * ih; }

    var s = el('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': '趋势图' });
    var grid = cssVar('--adm-grid', '#D9CDB4');
    var faint = cssVar('--adm-faint', '#7A6C55');
    var lineA = cssVar('--adm-line-a', '#8A3517');
    var lineB = cssVar('--adm-line-b', '#A89880');

    // 4 条横向网格线 + y 刻度
    for (var g = 0; g <= 3; g++) {
      var gy = PT + (ih * g) / 3;
      s.appendChild(el('line', { x1: PL, y1: gy, x2: W - PR, y2: gy, stroke: grid, 'stroke-width': 1 }));
      s.appendChild(el('text', { x: PL - 5, y: gy + 4, 'text-anchor': 'end', 'font-size': 11, fill: faint }, fmtTick(max * (3 - g) / 3)));
    }
    // x 标签：首 / 中 / 末
    var picks = days.length === 1 ? [0] : [0, Math.floor((days.length - 1) / 2), days.length - 1];
    picks.forEach(function (i) {
      s.appendChild(el('text', { x: x(i, days.length), y: H - 8, 'text-anchor': 'middle', 'font-size': 11, fill: faint }, days[i]));
    });

    var palette = [lineA, cssVar('--adm-bar-2', '#4A6741'), '#39637A', '#8A4F00'];
    // 上期虚线先画
    if (prev) {
      Object.keys(prev).forEach(function (k, ki) {
        var arr = prev[k];
        if (!Array.isArray(arr) || !arr.length) return;
        var d = arr.map(function (v, i) { return (i === 0 ? 'M' : 'L') + x(i, arr.length).toFixed(1) + ',' + y(v).toFixed(1); }).join(' ');
        s.appendChild(el('path', { d: d, fill: 'none', stroke: palette[ki % palette.length] || lineB, 'stroke-width': 1.5, 'stroke-dasharray': '5 4', opacity: 0.75 }));
      });
    }
    names.forEach(function (k, ki) {
      var arr = series[k];
      var pts = arr.map(function (v, i) { return [x(i, arr.length), y(v), v]; });
      // 面积淡影（仅第一条）
      if (ki === 0) {
        var area = pts.map(function (p, i) { return (i === 0 ? 'M' : 'L') + p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join(' ') +
          ' L' + pts[pts.length - 1][0].toFixed(1) + ',' + (PT + ih) + ' L' + pts[0][0].toFixed(1) + ',' + (PT + ih) + ' Z';
        s.appendChild(el('path', { d: area, fill: palette[0], opacity: 0.08 }));
      }
      var d = pts.map(function (p, i) { return (i === 0 ? 'M' : 'L') + p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join(' ');
      var path = el('path', { d: d, fill: 'none', stroke: palette[ki % palette.length], 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });
      var title = el('title', null, k + ': ' + arr.map(function (v) { return fmtTick(v); }).join(', '));
      path.appendChild(title);
      s.appendChild(path);
      pts.forEach(function (p) {
        var c = el('circle', { cx: p[0].toFixed(1), cy: p[1].toFixed(1), r: 2.5, fill: palette[ki % palette.length] });
        c.appendChild(el('title', null, k + ' ' + fmtTick(p[2])));
        s.appendChild(c);
      });
    });
    return s;
  }

  /* 柱状图：bars({labels:[], values:[], highlight:-1}) → SVGElement */
  function bars(opts) {
    opts = opts || {};
    var W = 640, H = 220, PL = 44, PR = 8, PT = 10, PB = 26;
    var labels = Array.isArray(opts.labels) ? opts.labels : [];
    var values = Array.isArray(opts.values) ? opts.values : [];
    var n = Math.min(labels.length, values.length);
    if (n <= 0) return emptySvg(W, H, '分布暂无数据');

    var max = 0;
    for (var i = 0; i < n; i++) max = Math.max(max, num(values[i]));
    if (max <= 0) max = 1;

    var s = el('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': '柱状图' });
    var grid = cssVar('--adm-grid', '#D9CDB4');
    var faint = cssVar('--adm-faint', '#7A6C55');
    var barC = cssVar('--adm-bar', '#8A3517');
    var bar2 = cssVar('--adm-bar-2', '#4A6741');
    var hl = typeof opts.highlight === 'number' ? opts.highlight : -1;

    for (var g = 0; g <= 3; g++) {
      var gy = PT + ((H - PT - PB) * g) / 3;
      s.appendChild(el('line', { x1: PL, y1: gy, x2: W - PR, y2: gy, stroke: grid, 'stroke-width': 1 }));
      s.appendChild(el('text', { x: PL - 5, y: gy + 4, 'text-anchor': 'end', 'font-size': 11, fill: faint }, fmtTick(max * (3 - g) / 3)));
    }
    var iw = W - PL - PR, ih = H - PT - PB;
    var slot = iw / n;
    var bw = Math.min(slot * 0.62, 44);
    for (var j = 0; j < n; j++) {
      var v = num(values[j]);
      var bh = (v / max) * ih;
      var bx = PL + slot * j + (slot - bw) / 2;
      var by = PT + ih - bh;
      var r = el('rect', { x: bx.toFixed(1), y: by.toFixed(1), width: bw.toFixed(1), height: Math.max(bh, 1).toFixed(1), rx: 3, fill: j === hl ? bar2 : barC });
      r.appendChild(el('title', null, labels[j] + ': ' + fmtTick(v)));
      s.appendChild(r);
      if (n <= 12) {
        var lb = String(labels[j]);
        if (lb.length > 8) lb = lb.slice(0, 7) + '…';
        s.appendChild(el('text', { x: (bx + bw / 2).toFixed(1), y: H - 8, 'text-anchor': 'middle', 'font-size': 11, fill: faint }, lb));
      }
    }
    return s;
  }

  /* 迷你趋势线：sparkline(values[]) → SVGElement（KPI 卡片用，无坐标轴） */
  function sparkline(values) {
    var W = 120, H = 28;
    if (!Array.isArray(values) || values.length < 2) return emptySvg(W, H, '无趋势');
    var nums = values.map(num);
    var max = Math.max.apply(null, nums), min = Math.min.apply(null, nums);
    if (max === min) { max += 1; min -= 1; }
    function X(i) { return 2 + (i / (nums.length - 1)) * (W - 4); }
    function Y(v) { return 2 + (1 - (v - min) / (max - min)) * (H - 4); }
    var s = el('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': '迷你趋势', preserveAspectRatio: 'none' });
    var d = nums.map(function (v, i) { return (i === 0 ? 'M' : 'L') + X(i).toFixed(1) + ',' + Y(v).toFixed(1); }).join(' ');
    s.appendChild(el('path', { d: d, fill: 'none', stroke: cssVar('--adm-line-a', '#8A3517'), 'stroke-width': 1.5, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
    return s;
  }

  window.AdminCharts = { line: line, bars: bars, sparkline: sparkline };
})();
