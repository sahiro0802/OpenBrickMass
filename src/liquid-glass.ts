/*!
 * Vendored from Jonty-Zhang/liquid-glass-skill (assets/), MIT License.
 * MIT License
 * 
 * Copyright (c) 2026 Jonty-Zhang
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
// @ts-nocheck -- vendored UMD runtime, kept byte-close to upstream.
/*!
 * liquid-glass.js — Liquid Glass 网页复现运行时（无依赖）
 *
 * 能力：
 *   1. 折射：按斯涅尔定律为每个玻璃元素生成位移贴图，挂到 SVG feDisplacementMap 上，
 *      再通过 backdrop-filter: url(#id) 作用于背景。仅 Chromium 内核支持；
 *      其他浏览器自动退回 liquid-glass.css 里的纯 CSS 磨砂 + 高光边。
 *   2. 交互：按下放大、触点发光、跟手的果冻形变、松手弹簧回弹。
 *   3. 弹簧：把 SwiftUI 的 (duration, bounce) 弹簧换算成 CSS linear() 缓动。
 *   4. 显隐：materialize —— 靠"折射强度从 0 拉满"出现，而不是单纯淡入。
 *   5. 自动明暗：玻璃下方内容是深色还是浅色，自动切换玻璃的明暗。
 *
 * 用法：
 *   <link rel="stylesheet" href="liquid-glass.css">
 *   <script src="liquid-glass.js"></script>
 *   <nav class="lg" data-glass data-glass-interactive>...</nav>
 *   <script>LiquidGlass.init()</script>
 *
 * data 属性（都可选）：
 *   data-glass="regular|clear"     材质变体，默认 regular
 *   data-glass-interactive          开启按压/发光/果冻
 *   data-glass-depth="1"            折射强度倍数（0 = 关闭折射）
 *   data-glass-bezel="px"           斜边宽度，默认按圆角和尺寸推算
 *   data-glass-aberration="0.08"    色散强度（0~0.3），默认 0；开启后滤镜开销约 3 倍
 *   data-glass-tone="auto|light|dark"  玻璃明暗；auto 时根据下方 [data-tone] 区块切换
 *   data-glass-source="CSS 选择器"  玻璃背后的区域。不支持 backdrop 折射的浏览器（Safari、Firefox）
 *                                  会复制这块区域放进玻璃里折射，效果接近；不写则退回磨砂
 *   data-glass-mode="auto|backdrop|source|off"  强制折射方式，默认 auto
 */
// ESM adaptation of the upstream UMD wrapper (bundlers rename the free
// `module` variable, which broke the UMD branch); library body unchanged.
const LiquidGlass = (function () {
  "use strict";

  const SVG_NS = "http://www.w3.org/2000/svg";
  const hasDOM = typeof document !== "undefined";
  const instances = new Map();
  let uid = 0;
  let defs = null;

  /* ---------------------------------------------------------------- 环境判断 */

  // backdrop-filter: url() 只有 Chromium 真正渲染。@supports 检测不出来（Safari 能解析但什么都不画），
  // 所以只能看内核。iOS 上的 Chrome（CriOS）用的是 WebKit，要排除。
  function detectRefraction() {
    if (!hasDOM) return false;
    const ua = navigator.userAgent || "";
    const brands = (navigator.userAgentData && navigator.userAgentData.brands) || [];
    const chromium = brands.some((b) => /Chromium/i.test(b.brand)) ||
      (/Chrome\/\d+/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua));
    return chromium && CSS.supports("backdrop-filter", "blur(1px)");
  }
  const supportsRefraction = detectRefraction();

  const media = (q) => (hasDOM && window.matchMedia ? window.matchMedia(q) : { matches: false, addEventListener() {} });
  const reduceMotion = media("(prefers-reduced-motion: reduce)");
  const reduceTransparency = media("(prefers-reduced-transparency: reduce)");
  const moreContrast = media("(prefers-contrast: more)");

  /* ---------------------------------------------------------------- 弹簧 */

  /**
   * SwiftUI 风格弹簧 → CSS linear()。
   * duration：感知时长（秒），bounce：0 = 无回弹，0.3 ≈ .bouncy，负数 = 过阻尼。
   * 返回 { easing, duration }，duration 是弹簧真正停稳所需的毫秒数，CSS 里要用这个时长。
   */
  function spring({ duration = 0.5, bounce = 0, samples = 48, epsilon = 0.001 } = {}) {
    const w0 = (2 * Math.PI) / duration;
    const zeta = bounce >= 0 ? 1 - bounce : 1 / (1 + bounce);
    const x = (t) => {
      if (zeta < 1) {
        const wd = w0 * Math.sqrt(1 - zeta * zeta);
        return 1 - Math.exp(-zeta * w0 * t) * (Math.cos(wd * t) + ((zeta * w0) / wd) * Math.sin(wd * t));
      }
      if (zeta === 1) return 1 - Math.exp(-w0 * t) * (1 + w0 * t);
      const wd = w0 * Math.sqrt(zeta * zeta - 1);
      return 1 - Math.exp(-zeta * w0 * t) * (Math.cosh(wd * t) + ((zeta * w0) / wd) * Math.sinh(wd * t));
    };
    // 找到之后再也不超出 epsilon 的时刻
    let settle = duration;
    for (let t = 0, last = 0; t < duration * 10; t += 0.001) {
      if (Math.abs(1 - x(t)) > epsilon) last = t;
      settle = last + 0.001;
    }
    const pts = [];
    for (let i = 0; i <= samples; i++) {
      const v = i === samples ? 1 : x((settle * i) / samples);
      pts.push(+v.toFixed(4));
    }
    return { easing: `linear(${pts.join(", ")})`, duration: Math.round(settle * 1000) };
  }

  /* ---------------------------------------------------------------- 折射贴图 */

  // 凸面"超椭圆"截面：x ∈ [0,1]，0 在外沿，1 在斜边结束处（进入平整区）。
  const surface = (t) => Math.pow(1 - Math.pow(1 - t, 4), 0.25);
  const surfaceSlope = (t) => {
    const u = Math.max(1 - t, 0);
    return Math.pow(u, 3) * Math.pow(Math.max(1 - Math.pow(u, 4), 1e-6), -0.75);
  };

  /**
   * 沿斜边方向的位移大小查找表。光线竖直射入，在曲面折射一次后到达背景平面。
   * thickness：玻璃厚度（px），bezel：斜边宽度（px），ior：折射率（玻璃 1.5）。
   */
  function displacementProfile(bezel, thickness, ior, n = 128) {
    const lut = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const slope = surfaceSlope(t) * (thickness / bezel);
      const theta1 = Math.atan(slope);
      const theta2 = Math.asin(Math.sin(theta1) / ior);
      const h = thickness * surface(t);
      lut[i] = h * Math.tan(theta1 - theta2);
    }
    return lut;
  }

  /**
   * 生成圆角矩形的位移贴图（R = X 位移，G = Y 位移，128 = 不动）。
   * 位移方向指向中心：边缘像素从更靠内的位置取样，形成玻璃边缘的"放大/弯折"感。
   * 返回 { url, scale }，scale 直接填 feDisplacementMap 的 scale。
   */
  function buildMap(w, h, radius, { bezel, thickness, ior = 1.5 }) {
    w = Math.max(1, Math.round(w));
    h = Math.max(1, Math.round(h));
    const r = Math.min(radius, w / 2, h / 2);
    const lut = displacementProfile(bezel, thickness, ior);
    let max = 0;
    for (const v of lut) max = Math.max(max, Math.abs(v));
    max = max || 1;

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    const img = ctx.createImageData(w, h);
    const d = img.data;
    const hx = w / 2 - r, hy = h / 2 - r;

    for (let y = 0; y < h; y++) {
      const py = y + 0.5 - h / 2;
      for (let x = 0; x < w; x++) {
        const px = x + 0.5 - w / 2;
        // 圆角矩形 SDF 和外法线
        const qx = Math.abs(px) - hx, qy = Math.abs(py) - hy;
        let dist, nx, ny;
        if (qx > 0 && qy > 0) {
          const len = Math.hypot(qx, qy);
          dist = len - r;
          nx = (qx / len) * Math.sign(px);
          ny = (qy / len) * Math.sign(py);
        } else if (qx > qy) {
          dist = qx - r; nx = Math.sign(px) || 1; ny = 0;
        } else {
          dist = qy - r; nx = 0; ny = Math.sign(py) || 1;
        }
        const inset = -dist; // 到边缘的距离（内部为正）
        let dx = 0, dy = 0;
        if (inset > 0 && inset < bezel) {
          const m = lut[Math.min(lut.length - 1, Math.floor((inset / bezel) * lut.length))] / max;
          dx = -nx * m;
          dy = -ny * m;
        }
        const i = (y * w + x) * 4;
        d[i] = 128 + dx * 127;
        d[i + 1] = 128 + dy * 127;
        d[i + 2] = 128;
        d[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    // feDisplacementMap 位移 = scale × (通道值/255 − 0.5)，满幅约 ±scale/2，所以 scale = 2 × 最大位移
    return { url: canvas.toDataURL(), scale: 2 * max };
  }

  /* ---------------------------------------------------------------- SVG 滤镜 */

  function ensureDefs() {
    if (defs) return defs;
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("width", "0");
    svg.setAttribute("height", "0");
    svg.style.cssText = "position:absolute;width:0;height:0;overflow:hidden;pointer-events:none";
    defs = document.createElementNS(SVG_NS, "defs");
    svg.appendChild(defs);
    document.body.appendChild(svg);
    return defs;
  }

  const el = (tag, attrs = {}, parent) => {
    const node = document.createElementNS(SVG_NS, tag);
    for (const k in attrs) node.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(node);
    return node;
  };

  // 单通道色散：R/G/B 各用略不同的位移强度，再用 screen 合回去
  const CHANNEL = {
    R: "1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0",
    G: "0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0",
    B: "0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0",
  };

  function createFilter(id, aberration) {
    const f = el("filter", {
      id,
      x: "0", y: "0", width: "100%", height: "100%",
      filterUnits: "userSpaceOnUse",
      "color-interpolation-filters": "sRGB",
    }, ensureDefs());
    const image = el("feImage", { x: "0", y: "0", preserveAspectRatio: "none", result: "map" }, f);
    const maps = [];
    if (aberration > 0) {
      const outs = [];
      for (const c of ["R", "G", "B"]) {
        maps.push(el("feDisplacementMap", {
          in: "SourceGraphic", in2: "map", xChannelSelector: "R", yChannelSelector: "G", result: `d${c}`,
        }, f));
        el("feColorMatrix", { in: `d${c}`, type: "matrix", values: CHANNEL[c], result: `c${c}` }, f);
        outs.push(`c${c}`);
      }
      el("feBlend", { in: outs[0], in2: outs[1], mode: "screen", result: "rg" }, f);
      el("feBlend", { in: "rg", in2: outs[2], mode: "screen" }, f);
    } else {
      maps.push(el("feDisplacementMap", {
        in: "SourceGraphic", in2: "map", xChannelSelector: "R", yChannelSelector: "G",
      }, f));
    }
    return { filter: f, image, maps };
  }

  /* ---------------------------------------------------------------- 实例 */

  function readNumber(node, name, fallback) {
    const v = node.getAttribute(name);
    return v === null || v === "" ? fallback : parseFloat(v);
  }

  function radiusOf(node, w, h) {
    const cs = getComputedStyle(node);
    const raw = cs.borderTopLeftRadius;
    let r = parseFloat(raw) || 0;
    if (raw.endsWith("%")) r = (r / 100) * Math.min(w, h);
    return Math.min(r, w / 2, h / 2);
  }

  function attach(node, opts = {}) {
    if (!hasDOM || instances.has(node)) return instances.get(node);
    const inst = {
      node,
      id: `lg-f-${++uid}`,
      variant: opts.variant || node.getAttribute("data-glass") || "regular",
      depth: opts.depth ?? readNumber(node, "data-glass-depth", 1),
      bezelAttr: opts.bezel ?? readNumber(node, "data-glass-bezel", null),
      aberration: opts.aberration ?? readNumber(node, "data-glass-aberration", 0),
      interactive: opts.interactive ?? node.hasAttribute("data-glass-interactive"),
      tone: opts.tone || node.getAttribute("data-glass-tone") || null,
      size: { w: 0, h: 0, r: -1 },
      svgs: [],
      cleanup: [],
    };
    node.classList.add("lg");
    if (inst.variant === "clear") node.classList.add("lg--clear");
    instances.set(node, inst);

    // 折射方式：backdrop = 弯折真实背景（仅 Chromium）；source = 弯折指定区域的副本（所有浏览器）
    inst.mode = opts.mode || node.getAttribute("data-glass-mode") || "auto";
    inst.source = opts.source || node.getAttribute("data-glass-source");
    if (inst.depth > 0 && inst.mode !== "off" && !reduceTransparency.matches) {
      const wantBackdrop = inst.mode === "backdrop" || (inst.mode === "auto" && supportsRefraction);
      if (wantBackdrop && supportsRefraction) setupRefraction(inst);
      else if (inst.source && inst.mode !== "backdrop") setupSourceRefraction(inst);
    }
    if (inst.interactive) setupInteraction(inst);
    if (inst.tone === "auto") setupAutoTone(inst);
    return inst;
  }

  // 尺寸或圆角变化时重建位移贴图，写进实例的所有滤镜
  function watchMap(inst, onRebuilt) {
    const { node } = inst;
    const update = () => {
      const w = node.offsetWidth, h = node.offsetHeight;
      if (!w || !h) return;
      const r = radiusOf(node, w, h);
      if (w === inst.size.w && h === inst.size.h && r === inst.size.r) return;
      inst.size = { w, h, r };
      const short = Math.min(w, h);
      const bezel = inst.bezelAttr || Math.max(6, Math.min(r * 0.9, short * 0.42, 44));
      const thickness = bezel * 1.5 * inst.depth;
      const { url, scale } = buildMap(w, h, r, { bezel, thickness });
      const pad = inst.pad || 0; // 源区域模式下滤镜层四周多出的边距
      for (const svg of inst.svgs) {
        svg.filter.setAttribute("width", w + 2 * pad);
        svg.filter.setAttribute("height", h + 2 * pad);
        svg.image.setAttribute("x", pad);
        svg.image.setAttribute("y", pad);
        svg.image.setAttribute("href", url);
        svg.image.setAttribute("width", w);
        svg.image.setAttribute("height", h);
      }
      inst.baseScale = scale;
      applyScale(inst, inst.scaleFactor ?? 1);
      onRebuilt && onRebuilt();
    };
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(update);
    });
    ro.observe(node);
    update();
    inst.cleanup.push(() => {
      ro.disconnect();
      cancelAnimationFrame(raf);
      inst.svgs.forEach((s) => s.filter.remove());
      inst.svgs = [];
    });
  }

  // 方式一：backdrop-filter: url(#id) 弯折元素背后的真实画面
  function setupRefraction(inst) {
    const { node } = inst;
    inst.svgs = [createFilter(inst.id, inst.aberration)];
    node.style.setProperty("--lg-filter-url", `url(#${inst.id})`);
    node.classList.add("lg--refract");
    watchMap(inst);
    inst.cleanup.push(() => {
      node.classList.remove("lg--refract");
      node.style.removeProperty("--lg-filter-url");
    });
  }

  // 方式二：把 data-glass-source 指定的区域复制一份放进玻璃里，对副本用普通 filter: url(#id)。
  // Safari / Firefox 支持对普通元素用 SVG 滤镜，所以这条路所有浏览器都能折射。
  // 代价：副本是静态快照，源区域内容变了要调 LiquidGlass.refreshSource(el)。
  function setupSourceRefraction(inst) {
    const { node } = inst;
    const src = document.querySelector(inst.source);
    if (!src) return;
    // 两个相同的滤镜交替引用：Safari 会按滤镜 id 缓存结果，换 id 才会重画
    inst.svgs = [createFilter(inst.id + "a", inst.aberration), createFilter(inst.id + "b", inst.aberration)];
    let flip = 0;

    // 滤镜层比玻璃四周各大 pad，先模糊再折射时边缘取得到真实像素，不会发黑；多出的部分由外层裁掉
    inst.pad = 24;
    const clip = document.createElement("div");
    clip.className = "lg-source-clip";
    clip.setAttribute("aria-hidden", "true");
    const layer = document.createElement("div");
    layer.className = "lg-source-layer";
    layer.style.inset = `-${inst.pad}px`;
    clip.appendChild(layer);
    const tint = document.createElement("div");
    tint.className = "lg-source-tint";
    node.prepend(clip, tint);
    node.classList.add("lg--source");

    const build = () => {
      const clone = src.cloneNode(true);
      clone.querySelectorAll("[data-glass], .lg, script").forEach((n) => n.remove());
      clone.querySelectorAll("[id]").forEach((n) => n.removeAttribute("id"));
      clone.removeAttribute("id");
      clone.setAttribute("inert", "");
      clone.style.cssText += ";position:absolute;margin:0;pointer-events:none;box-sizing:border-box";
      layer.replaceChildren(clone);
      inst.clone = clone;
      inst.last = null;
    };
    const place = () => {
      const s = src.getBoundingClientRect(), g = node.getBoundingClientRect();
      const key = `${s.left - g.left}|${s.top - g.top}|${s.width}|${s.height}|${g.width}|${g.height}`;
      if (key === inst.last) return;
      inst.last = key;
      Object.assign(inst.clone.style, {
        left: `${s.left - g.left + inst.pad}px`, top: `${s.top - g.top + inst.pad}px`,
        width: `${s.width}px`, height: `${s.height}px`,
      });
      flip ^= 1;
      layer.style.setProperty("--lg-filter-url", `url(#${inst.id}${flip ? "b" : "a"})`);
    };
    build();
    watchMap(inst, () => { inst.last = null; place(); });
    place();

    // 只在可见时逐帧对齐位置（滚动、拖动、动画都能跟上）
    let raf = 0, visible = true;
    const loop = () => { place(); raf = visible ? requestAnimationFrame(loop) : 0; };
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      if (visible && !raf) raf = requestAnimationFrame(loop);
    });
    io.observe(node);
    raf = requestAnimationFrame(loop);
    inst.rebuildSource = () => { build(); place(); };

    inst.cleanup.push(() => {
      io.disconnect();
      cancelAnimationFrame(raf);
      clip.remove();
      tint.remove();
      node.classList.remove("lg--source");
    });
  }

  function applyScale(inst, factor) {
    inst.scaleFactor = factor;
    if (!inst.svgs || !inst.svgs.length || !inst.baseScale) return;
    const s = inst.baseScale * factor;
    const a = inst.aberration;
    for (const svg of inst.svgs) {
      const k = svg.maps.length === 3 ? [1 - a, 1, 1 + a] : [1];
      svg.maps.forEach((m, i) => m.setAttribute("scale", (s * k[i]).toFixed(2)));
    }
  }

  /* ---------------------------------------------------------------- 交互 */

  function setupInteraction(inst) {
    const { node } = inst;
    node.classList.add("lg-interactive");
    let active = null;

    const setPoint = (e) => {
      const b = node.getBoundingClientRect();
      node.style.setProperty("--lg-px", `${((e.clientX - b.left) / b.width) * 100}%`);
      node.style.setProperty("--lg-py", `${((e.clientY - b.top) / b.height) * 100}%`);
      return b;
    };
    const down = (e) => {
      if (e.button > 0) return;
      setPoint(e);
      active = { x: e.clientX, y: e.clientY };
      node.classList.add("is-pressed");
      if (inst.svgs.length) applyScale(inst, 1.35); // 按下时玻璃"变厚"，折射更明显
    };
    const move = (e) => {
      if (!active) {
        if (e.pointerType === "mouse") setPoint(e);
        return;
      }
      setPoint(e);
      if (reduceMotion.matches) return;
      // 果冻：朝拖动方向轻微平移和拉伸，幅度封顶
      const dx = e.clientX - active.x, dy = e.clientY - active.y;
      const dist = Math.hypot(dx, dy) || 1;
      const pull = Math.min(dist, 60) / 60;
      node.style.setProperty("--lg-jx", `${(dx / dist) * pull * 4}px`);
      node.style.setProperty("--lg-jy", `${(dy / dist) * pull * 4}px`);
      node.style.setProperty("--lg-sx", 1 + Math.abs(dx / dist) * pull * 0.05 - Math.abs(dy / dist) * pull * 0.02);
      node.style.setProperty("--lg-sy", 1 + Math.abs(dy / dist) * pull * 0.05 - Math.abs(dx / dist) * pull * 0.02);
    };
    const up = () => {
      if (!active) return;
      active = null;
      node.classList.remove("is-pressed");
      for (const p of ["--lg-jx", "--lg-jy", "--lg-sx", "--lg-sy"]) node.style.removeProperty(p);
      if (inst.svgs.length) applyScale(inst, 1);
    };
    node.addEventListener("pointerdown", down);
    window.addEventListener("pointermove", move, { passive: true });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    inst.cleanup.push(() => {
      node.removeEventListener("pointerdown", down);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      node.classList.remove("lg-interactive", "is-pressed");
    });
  }

  /* ---------------------------------------------------------------- 自动明暗 */

  // 页面区块标 data-tone="dark|light"，玻璃取自己中心点下方的区块，切换 data-glass-tone-current。
  function setupAutoTone(inst) {
    const { node } = inst;
    let raf = 0;
    const check = () => {
      raf = 0;
      const b = node.getBoundingClientRect();
      const prev = node.style.pointerEvents;
      node.style.pointerEvents = "none";
      const stack = document.elementsFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      node.style.pointerEvents = prev;
      let tone = null;
      for (const n of stack) {
        if (n === node || node.contains(n)) continue;
        const host = n.closest("[data-tone]");
        if (host && !node.contains(host)) { tone = host.getAttribute("data-tone"); break; }
      }
      if (tone) node.setAttribute("data-glass-tone-current", tone);
      else node.removeAttribute("data-glass-tone-current");
    };
    const schedule = () => { if (!raf) raf = requestAnimationFrame(check); };
    window.addEventListener("scroll", schedule, { passive: true, capture: true });
    window.addEventListener("resize", schedule, { passive: true });
    check();
    inst.cleanup.push(() => {
      window.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("resize", schedule);
      node.removeAttribute("data-glass-tone-current");
    });
  }

  /* ---------------------------------------------------------------- 显隐 */

  /**
   * 出现/消失：先把折射强度和模糊从 0 拉起来，同时缩放到位。没有折射能力的浏览器只做缩放和透明度。
   * 返回 Promise，动画结束后 resolve。
   */
  function materialize(node, show = true, { duration = 0.42, bounce = 0.12 } = {}) {
    const inst = instances.get(node) || attach(node);
    const sp = spring({ duration, bounce });
    const ms = reduceMotion.matches ? 1 : sp.duration;
    const from = show ? 0 : 1, to = show ? 1 : 0;
    if (show) node.hidden = false;

    const anim = node.animate(
      [
        { opacity: from, transform: `scale(${show ? 0.86 : 1})`, filter: `blur(${show ? 6 : 0}px)` },
        { opacity: to, transform: `scale(${show ? 1 : 0.9})`, filter: "blur(0px)" },
      ],
      { duration: ms, easing: show ? sp.easing : "cubic-bezier(.4,0,1,1)", fill: "none" }
    );
    if (inst && inst.svgs.length) {
      const t0 = performance.now();
      const tick = (now) => {
        const p = Math.min(1, (now - t0) / ms);
        applyScale(inst, from + (to - from) * p);
        if (p < 1) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }
    return anim.finished.then(() => {
      if (!show) node.hidden = true;
      if (inst) applyScale(inst, 1);
    });
  }

  /* ---------------------------------------------------------------- 公共接口 */

  function detach(node) {
    const inst = instances.get(node);
    if (!inst) return;
    inst.cleanup.forEach((fn) => fn());
    instances.delete(node);
  }

  function init({ root = document, selector = "[data-glass]" } = {}) {
    if (!hasDOM) return [];
    const nodes = [...root.querySelectorAll(selector)];
    return nodes.map((n) => attach(n));
  }

  // 系统设置变化时重建（例如用户打开"降低透明度"）
  function refresh() {
    for (const [node, inst] of [...instances]) {
      const opts = {
        variant: inst.variant, depth: inst.depth, bezel: inst.bezelAttr,
        aberration: inst.aberration, interactive: inst.interactive, tone: inst.tone,
        mode: inst.mode, source: inst.source,
      };
      detach(node);
      attach(node, opts);
    }
  }
  if (hasDOM) {
    reduceTransparency.addEventListener?.("change", refresh);
  }

  // 源区域内容变化后（换图、改文字）重新复制一份
  function refreshSource(node) {
    const inst = instances.get(node);
    if (inst && inst.rebuildSource) inst.rebuildSource();
  }

  return {
    init, attach, detach, refresh, refreshSource, materialize, spring,
    buildMap, displacementProfile,
    supportsRefraction,
    get instances() { return instances; },
    prefers: { reduceMotion, reduceTransparency, moreContrast },
  };
})();
(globalThis as any).LiquidGlass = LiquidGlass;
export default LiquidGlass;
