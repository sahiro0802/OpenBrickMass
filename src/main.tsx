import React, { useEffect, useState, useRef } from "react";
import { createRoot } from "react-dom/client";
import "./liquid-glass.css";
import LiquidGlass from "./liquid-glass.ts";
import "./style.css";
type Row = Record<string, any>;
type Lang = "en" | "ja";
const api = async (path: string, opts: RequestInit = {}) => {
  const r = await fetch("/api" + path, opts);
  const j: any = await r.json();
  if (!r.ok) throw Error(j.error ?? "Request failed");
  return j;
};
const post = (p: string, d: any, headers: Record<string, string> = {}) =>
  api(p, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(d),
  });
const colors = [
  "unknown",
  "Black",
  "White",
  "Light Bluish Gray",
  "Dark Bluish Gray",
  "Light Gray",
  "Dark Gray",
  "Red",
  "Blue",
  "Yellow",
  "Green",
  "Tan",
  "Orange",
  "Brown",
  "Transparent",
  "Other",
];
const colorSwatches: Record<string, string> = {
  unknown: "repeating-linear-gradient(45deg,#c9cec0 0 4px,#f4f4ef 4px 8px)",
  Black: "#1b1b1b",
  White: "#ffffff",
  "Light Bluish Gray": "#a0a5a9",
  "Dark Bluish Gray": "#6c6e68",
  "Light Gray": "#9ba19d",
  "Dark Gray": "#635f61",
  Red: "#c91a09",
  Blue: "#0055bf",
  Yellow: "#f2cd37",
  Green: "#237841",
  Tan: "#e4cd9e",
  Orange: "#fe8a18",
  Brown: "#582a12",
  Transparent:
    "repeating-conic-gradient(#d8dcd2 0% 25%,#ffffff 0% 50%) 0 0/8px 8px",
  Other: "linear-gradient(90deg,#c91a09,#f2cd37,#237841,#0055bf)",
};
const colorLabelsJa: Record<string, string> = {
  unknown: "不明",
  Black: "黒",
  White: "白",
  "Light Bluish Gray": "明るい青みグレー",
  "Dark Bluish Gray": "暗い青みグレー",
  "Light Gray": "明るいグレー",
  "Dark Gray": "暗いグレー",
  Red: "赤",
  Blue: "青",
  Yellow: "黄",
  Green: "緑",
  Tan: "タン",
  Orange: "オレンジ",
  Brown: "茶",
  Transparent: "透明",
  Other: "その他",
};
const colorLabel = (l: Lang, c: string) =>
  l === "ja" ? (colorLabelsJa[c] ?? c) : c;
// Same shape the server accepts (worker/core.ts partPattern), plus at least
// one digit so name searches like "タイヤ" or "tire" are not carried over
// as if they were part numbers.
const partPattern = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/;
const looksLikePartId = (value: string) => {
  const v = value.trim();
  return partPattern.test(v) && /[0-9]/.test(v);
};
// Search -> contribute handoff: carry the part number only when the search
// term actually looks like one, and carry the selected color filter.
const contributeHref = (q: string, color: string) => {
  const params = new URLSearchParams();
  if (looksLikePartId(q)) params.set("part", q.trim());
  if (color && colors.includes(color)) params.set("color", color);
  const qs = params.toString();
  return "/contribute" + (qs ? "?" + qs : "");
};
const ColorSwatch = ({ color }: { color: string }) => (
  <span
    className="swatch"
    aria-hidden="true"
    style={{ background: colorSwatches[color] ?? "#c9cec0" }}
  />
);
function CopyButton({
  value,
  label,
  copiedLabel,
  failedLabel,
  failedHint,
}: {
  value: string;
  label: string;
  copiedLabel: string;
  failedLabel: string;
  failedHint: string;
}) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<number | undefined>(undefined);
  async function copy(e: React.MouseEvent<HTMLButtonElement>) {
    const button = e.currentTarget;
    let ok = false;
    try {
      await navigator.clipboard.writeText(value);
      ok = true;
    } catch {
      // Fallback for browsers without async clipboard permission. Its
      // result must be checked too: execCommand returns false on failure.
      const area = document.createElement("textarea");
      try {
        area.value = value;
        area.setAttribute("readonly", "");
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        ok = document.execCommand("copy");
      } catch {
        ok = false;
      } finally {
        area.remove();
        button.focus({ preventScroll: true });
      }
    }
    window.clearTimeout(timer.current);
    if (ok) {
      setStatus("copied");
      timer.current = window.setTimeout(() => setStatus("idle"), 2000);
    } else {
      // Never claim success: tell the user and select the code text so
      // they can copy it manually.
      setStatus("failed");
      const code = button
        .closest(".receipt-row")
        ?.querySelector("code");
      if (code) {
        const range = document.createRange();
        range.selectNodeContents(code);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
    }
  }
  return (
    <span className="copy-wrap">
      <button type="button" className="secondary copy-btn lg" data-glass data-glass-interactive onClick={copy} aria-live="polite">
        {status === "copied" ? copiedLabel : status === "failed" ? failedLabel : label}
      </button>
      {status === "failed" && (
        <span className="copy-failed" role="status">
          {failedHint}
        </span>
      )}
    </span>
  );
}
const nav = [
  ["/", "Home", "ホーム"],
  ["/database", "Database", "データベース"],
  ["/contribute", "Contribute", "投稿"],
  ["/identify", "Identify", "部品特定"],
  ["/guide", "Guide", "測定ガイド"],
  ["/about", "About", "概要"],
  ["/developers", "API", "API"],
];
const text = (l: Lang, en: string, ja: string) => (l === "en" ? en : ja);
const Logo = () => (
  <span className="logo">
    <svg className="logo-mark" viewBox="0 0 36 24" aria-hidden="true">
      <rect x="1" y="1" width="34" height="22" rx="3" />
      <circle cx="9" cy="8" r="3.4" />
      <circle cx="18" cy="8" r="3.4" className="stud-measured" />
      <circle cx="27" cy="8" r="3.4" />
      <circle cx="9" cy="16.5" r="3.4" />
      <circle cx="18" cy="16.5" r="3.4" />
      <circle cx="27" cy="16.5" r="3.4" />
    </svg>
    <span className="wordmark">
      OpenBrick<span>Mass</span>
    </span>
  </span>
);
function useData(path: string) {
  const [data, setData] = useState<any>(null),
    [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const refresh = () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setError("");
    setData(null);
    api(path, { signal: controller.signal })
      .then((value) => {
        if (!controller.signal.aborted) setData(value);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
  };
  useEffect(() => {
    setData(null);
    refresh();
    return () => request.current?.abort();
  }, [path]);
  return { data, error, refresh };
}
function Layout() {
  const [lang, L] = useState<Lang>(() => {
    try {
      const saved = localStorage.getItem("obm-lang");
      if (saved === "ja" || saved === "en") return saved;
    } catch {}
    return navigator.language.toLowerCase().startsWith("ja") ? "ja" : "en";
  });
  const t = (a: string, b: string) => text(lang, a, b);
  const [url, P] = useState(location.pathname + location.search);
  const path = url.split("?")[0];
  useEffect(() => {
    const names: Record<string, [string, string]> = {
      "/": ["Home", "ホーム"], "/database": ["Part database", "部品データベース"],
      "/contribute": ["Contribute", "投稿"], "/identify": ["Identify", "部品特定"],
      "/guide": ["Guide", "測定ガイド"], "/about": ["About", "概要"],
      "/privacy": ["Privacy", "プライバシー"], "/status": ["Submission status", "投稿状況"],
      "/contributors": ["Contributors", "貢献者"], "/admin": ["Administration", "管理画面"],
      "/developers": ["API & keys", "API・キー発行"]
    };
    const title = names[path] ?? ["Page not found", "ページが見つかりません"];
    const titleText = (lang === "ja" ? title[1] : title[0]) + " | OpenBrickMass";
    const description = lang === "ja"
      ? (title[1] + "。実測したブロック部品の重量を共有するオープンデータ。")
      : (title[0] + " — independently measured brick weights, openly shared.");
    document.title = titleText;
    document.querySelector('meta[name="description"]')?.setAttribute("content", description);
    document.querySelector('meta[property="og:title"]')?.setAttribute("content", titleText);
    document.querySelector('meta[property="og:description"]')?.setAttribute("content", description);
  }, [path, lang]);
  useEffect(() => {
    const listener = () => P(location.pathname + location.search);
    addEventListener("popstate", listener);
    return () => removeEventListener("popstate", listener);
  }, []);
  useEffect(() => {
    document.documentElement.lang = lang;
    try { localStorage.setItem("obm-lang", lang); } catch {}
  }, [lang]);
  // Theme: light / dark / system (default). The inline script in
  // index.html resolves it before first paint; here we keep it live —
  // system follows OS changes, fixed light/dark ignore them.
  type ThemeMode = "light" | "dark" | "system";
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => {
    const m = document.documentElement.dataset.themeMode;
    return m === "light" || m === "dark" ? m : "system";
  });
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const theme =
        themeMode === "system" ? (media.matches ? "dark" : "light") : themeMode;
      document.documentElement.dataset.theme = theme;
      document.documentElement.dataset.themeMode = themeMode;
      document.documentElement.style.colorScheme = theme;
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute("content", theme === "dark" ? "#0f110f" : "#f6f6f2");
    };
    apply();
    try {
      localStorage.setItem("obm-theme", themeMode);
    } catch {}
    if (themeMode !== "system") return;
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [themeMode]);
  const link = (p: string) => {
    if (p !== location.pathname + location.search) history.pushState({}, "", p);
    P(p);
    scrollTo(0, 0);
    requestAnimationFrame(() => document.getElementById("main")?.focus());
  };
  useEffect(() => {
    const handle = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const anchor = (event.target as Element)?.closest?.(
        "a[href]",
      ) as HTMLAnchorElement | null;
      if (!anchor || anchor.target || anchor.hasAttribute("download")) return;
      const dest = new URL(anchor.href);
      if (
        dest.origin !== location.origin ||
        dest.hash ||
        dest.pathname.startsWith("/api/") ||
        ![
          "/",
          "/database",
          "/contribute",
          "/identify",
          "/guide",
          "/about",
          "/privacy",
          "/status",
          "/contributors",
          "/admin",
          "/developers",
        ].includes(dest.pathname)
      )
        return;
      event.preventDefault();
      link(dest.pathname + dest.search);
    };
    document.addEventListener("click", handle);
    return () => document.removeEventListener("click", handle);
  }, []);
  const stats = useData("/stats");
  const config = useData("/config");
  // Liquid Glass controls only (nav pill, primary/search/export controls).
  // Attach on mount, pick up controls added by async data or
  // route changes via MutationObserver, detach anything unmounted so
  // filters/listeners never leak or double-initialise.
  useEffect(() => {
    const attached = new Set<Element>();
    let queued = false;
    const scan = () => {
      queued = false;
      document.querySelectorAll("[data-glass]").forEach((el) => {
        if (!attached.has(el)) {
          LiquidGlass.attach(el);
          attached.add(el);
        }
      });
      attached.forEach((el) => {
        if (!el.isConnected) {
          LiquidGlass.detach(el);
          attached.delete(el);
        }
      });
    };
    const schedule = () => {
      if (!queued) {
        queued = true;
        requestAnimationFrame(scan);
      }
    };
    scan();
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      attached.forEach((el) => LiquidGlass.detach(el));
      attached.clear();
    };
  }, []);
  return (
    <>
      <a className="skip-link" href="#main">
        {t("Skip to content", "本文へ移動")}
      </a>
      <header>
        <div className="navwrap">
          <div className="nav-pill lg" data-glass data-glass-tone="auto">
          <a href="/">
            <Logo />
          </a>
          <nav aria-label={t("Primary", "メインナビゲーション")}>
            {nav.map(([p, en, ja]) => (
              <a
                key={p}
                href={p}
                className={path === p ? "active" : ""}
                aria-current={path === p ? "page" : undefined}
              >
                {t(en, ja)}
              </a>
            ))}
          </nav>
          <div
            className="theme-seg"
            role="group"
            aria-label={t("Theme", "テーマ")}
          >
            {(
              [
                ["light", "Light", "ライト"],
                ["dark", "Dark", "ダーク"],
                ["system", "Match device", "デバイスに合わせる"],
              ] as const
            ).map(([mode, en, ja]) => (
              <button
                key={mode}
                type="button"
                className={themeMode === mode ? "active" : ""}
                aria-pressed={themeMode === mode}
                aria-label={t(en, ja)}
                title={t(en, ja)}
                onClick={() => setThemeMode(mode)}
              >
                <svg
                  viewBox="0 0 24 24"
                  width="19"
                  height="19"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  {mode === "light" ? (
                    <>
                      <circle cx="12" cy="12" r="4" />
                      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
                    </>
                  ) : mode === "dark" ? (
                    <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />
                  ) : (
                    <>
                      <rect x="3" y="4" width="18" height="12" rx="2" />
                      <path d="M8 20h8M12 16v4" />
                    </>
                  )}
                </svg>
              </button>
            ))}
          </div>
          <button
            type="button"
            className="language"
            aria-label={t("日本語に切り替え", "Switch to English")}
            onClick={() => L(lang === "en" ? "ja" : "en")}
          >
            {lang === "en" ? "日本語" : "EN"} <span aria-hidden="true">⇄</span>
          </button>
          </div>
        </div>
      </header>
      <main key={path} id="main" tabIndex={-1}>
        {path === "/" ? (
          <Home lang={lang} link={link} stats={stats.data} />
        ) : path === "/database" ? (
          <Database lang={lang} />
        ) : path === "/contribute" ? (
          <Contribute lang={lang} config={config.data} configError={config.error} retryConfig={config.refresh} />
        ) : path === "/identify" ? (
          <Identify lang={lang} config={config.data} />
        ) : path === "/developers" ? (
          <Developers lang={lang} config={config.data} />
        ) : path === "/admin" ? (
          <Admin lang={lang} />
        ) : path === "/status" ? (
          <Status lang={lang} />
        ) : path === "/contributors" ? (
          <Contributors lang={lang} />
        ) : ["/guide", "/privacy", "/about"].includes(path) ? (
          <Info lang={lang} path={path} />
        ) : (
          <><PageHead title={t("Page not found", "ページが見つかりません")} desc={t("Check the address or return to the home page.", "URLを確認するか、ホームに戻ってください。")} /><a href="/">{t("Home", "ホーム")}</a></>
        )}
      </main>
      <footer data-tone="dark">
        <div>
          <Logo />
          <p>
            {t(
              "Open data. Real measurements.",
              "オープンなデータ。実際の測定値。",
            )}
          </p>
        </div>
        <div>
          <a href="/developers">{t("API & keys", "API・キー発行")}</a>
          <a href="/guide">{t("Measurement guide", "測定ガイド")}</a>
          <a href="/privacy">{t("Privacy", "プライバシー")}</a>
          <a href="/about">{t("About & licenses", "概要・ライセンス")}</a>
          <a href="/status">{t("Check submission", "投稿状況")}</a>
          {stats.data?.visible && (
            <a href="/contributors">{t("Contributors", "貢献者")}</a>
          )}
        </div>
        <div className="footlicense">
          MIT · CC0 1.0
          <br />
          {t(
            "Independent community project. Not affiliated with the LEGO Group.",
            "独立したコミュニティプロジェクト。LEGO Groupとは無関係です。",
          )}
        </div>
      </footer>
    </>
  );
}
function Home({
  lang,
  link,
  stats,
}: {
  lang: Lang;
  link: (p: string) => void;
  stats: Row | null;
}) {
  const t = (a: string, b: string) => text(lang, a, b);
  const [q, Q] = useState("");
  return (
    <>
      <section className="hero">
        <div className="hero-copy">
          <div className="eyebrow">
            <span /> {t("OPEN MEASUREMENT PROJECT", "オープン計測プロジェクト")}
          </div>
          <h1>
            {t("Every brick.", "すべての部品を。")}
            <br />
            <em>{t("Measured together.", "みんなで測る。")}</em>
          </h1>
          <p>
            {t(
              "A community-built database of independently measured brick weights. Open to everyone, for any project.",
              "みんなで実測するブロック部品の重量データベース。誰もが、どんなプロジェクトにも自由に使えます。",
            )}
          </p>
          <div className="hero-actions">
            <a className="btn hero-cta lg lg--tinted" data-glass data-glass-interactive href="/contribute">
              {t("Contribute a measurement", "測定データを投稿")} ↗
            </a>
            <a href="/api/export.json">
              {t("Download dataset", "データをダウンロード")} ↓
            </a>
          </div>
          <p className="subtle">
            {t(
              "One or a few parts and a scale (ideally 0.01 g resolution) are enough. No account needed.",
              "部品1個〜数個と、はかり（0.01g表示が理想）があれば参加できます。登録不要。",
            )}{" "}
            <a href="/guide">{t("Measurement guide →", "測定ガイド →")}</a>
          </p>
          <div className="hero-search">
            <label className="hero-search-label" htmlFor="hero-search">
              {t("Look up a measured part", "測定済みの部品を探す")}
            </label>
            <form
              className="searchhero"
              onSubmit={(e) => {
                e.preventDefault();
                link(
                  "/database" +
                    (q.trim() ? "?q=" + encodeURIComponent(q.trim()) : ""),
                );
              }}
            >
              <input
                id="hero-search"
                name="q"
                autoComplete="off"
                spellCheck={false}
                aria-label={t("Search by part number or name", "部品番号・名称で検索")}
                value={q}
                onChange={(e) => Q(e.target.value)}
                placeholder={t(
                  "Search by part number or name…",
                  "部品番号・名称で検索…",
                )}
              />
              <button type="submit" className="secondary lg" data-glass data-glass-interactive>
                {t("Search", "検索")} →
              </button>
            </form>
          </div>
        </div>
        <div className="hero-art" aria-hidden="true" data-tone="dark">
          <div className="tray-label">
            <span>{t("SORTING TRAY — TOP VIEW", "仕分けトレイ（上から）")}</span>
            <span>OBM-01</span>
          </div>
          <div className="plate">
            {Array.from({ length: 24 }, (_, i) => (
              <span key={i} className={i === 7 ? "stud measured" : "stud"} />
            ))}
          </div>
          <div className="readout">
            <span className="readout-caption">
              {t("ONE MEASURED", "測れたのは、まず1個")}
            </span>
            <span className="readout-value">
              — . — — <small>g</small>
            </span>
          </div>
          <div className="art-bottom">
            <span>
              <b>PART</b> ______
            </span>
            <span>
              <b>COLOR</b> ______
            </span>
            <span>
              <b>QTY</b> __
            </span>
            <span>
              <b>MASS</b> ______ g
            </span>
          </div>
        </div>
      </section>
      {stats?.visible && (
        <section className="milestone">
          <h2>
            {stats.measurements.toLocaleString()}{" "}
            {t("approved measurements", "件の承認済み測定")}
          </h2>
          {stats.measurements >= 500 && (
            <p>
              {stats.parts} {t("part types", "種類の部品")}
            </p>
          )}
          <a href="/contributors">
            {t(
              "Thank you to our contributors",
              "貢献者の皆さま、ありがとうございます",
            )}{" "}
            →
          </a>
        </section>
      )}
      <section className="section">
        <div className="section-head">
          <h2>{t("Built for the community", "コミュニティのために")}</h2>
          <p>{t("One measurement at a time.", "一つの測定から始めよう。")}</p>
        </div>
        <div className="cards">
          {[
            [
              t("Contribute a weight", "重量を投稿する"),
              t(
                "No account required. Even one measurement helps.",
                "登録不要。たった一つの測定でも役立ちます。",
              ),
              "/contribute",
              t("Weigh", "測る"),
            ],
            [
              t("Explore the data", "データを見る"),
              t(
                "Search measured part weights by ID and color.",
                "部品番号や色で検索できます。",
              ),
              "/database",
              t("Search", "検索"),
            ],
            [
              t("Identify a part", "部品を特定する"),
              t(
                "Help match unknown parts to their correct IDs.",
                "不明な部品を特定して協力できます。",
              ),
              "/identify",
              t("Identify", "特定する"),
            ],
          ].map(([h, d, p, i]) => (
            <a key={p} className="feature" href={p}>
              <span className="feature-icon" aria-hidden="true">{i}</span>
              <h3>{h}</h3>
              <p>{d}</p>
              <span className="arrow" aria-hidden="true">↗</span>
            </a>
          ))}
        </div>
      </section>
      <section className="principles" data-tone="dark">
        <div>
          <strong>CC0 1.0</strong>
          <p>
            {t(
              "Open measurement data, including commercial use.",
              "商用利用も可能なオープン測定データ。",
            )}
          </p>
        </div>
        <div>
          <strong>{t("No account", "登録不要")}</strong>
          <p>
            {t(
              "Share a real measurement in minutes.",
              "簡単に実測値を提供できます。",
            )}
          </p>
        </div>
        <div>
          <strong>{t("Independent", "独立")}</strong>
          <p>
            {t(
              "No extracted proprietary weights.",
              "独自の実測データのみを収集します。",
            )}
          </p>
        </div>
      </section>
    </>
  );
}
function PageHead({ title, desc }: { title: string; desc: string }) {
  return (
    <div className="page-head">
      <h1>{title}</h1>
      <p>{desc}</p>
    </div>
  );
}
function Empty({ message }: { message: string }) {
  return (
    <div className="empty">
      <div aria-hidden="true">⊡</div>
      <p>{message}</p>
    </div>
  );
}
function Database({ lang }: { lang: Lang }) {
  const t = (a: string, b: string) => text(lang, a, b);
  const [q, Q] = useState(
      () => new URLSearchParams(location.search).get("q") ?? "",
    ),
    [color, C] = useState(() => {
      const c = new URLSearchParams(location.search).get("color") ?? "";
      return colors.includes(c) ? c : "";
    }),
    [debouncedQ, setDebouncedQ] = useState(q);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQ(q), 300);
    return () => window.clearTimeout(timer);
  }, [q]);
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (q) params.set("q", q); else params.delete("q");
    if (color) params.set("color", color); else params.delete("color");
    const query = params.toString();
    history.replaceState(history.state, "", location.pathname + (query ? "?" + query : "") + location.hash);
  }, [q, color]);
  useEffect(() => {
    const restore = () => {
      const params = new URLSearchParams(location.search);
      Q(params.get("q") ?? "");
      const nextColor = params.get("color") ?? "";
      C(colors.includes(nextColor) ? nextColor : "");
    };
    addEventListener("popstate", restore);
    return () => removeEventListener("popstate", restore);
  }, []);
  const { data, error } = useData(
    "/measurements?q=" + encodeURIComponent(debouncedQ) + "&color=" + encodeURIComponent(color),
  );
  const rows: Row[] = data ?? [];
  const groups = Object.values(
    rows.reduce((a: Record<string, Row[]>, r) => {
      const k = [r.part_id, r.color, r.variant, r.material].join("|");
      (a[k] ??= []).push(r);
      return a;
    }, {}),
  );
  return (
    <>
      <PageHead
        title={t("Part database", "部品データベース")}
        desc={t(
          "Only approved, independently submitted measurements are shown.",
          "承認済みの独自実測データだけを掲載します。",
        )}
      />
      <div className="toolbar database-toolbar">
        <input
          ref={searchRef}
          name="q"
          autoComplete="off"
          spellCheck={false}
          value={q}
          onChange={(e) => Q(e.target.value)}
          aria-label={t("Search part number or name", "部品番号・名称で検索")}
          placeholder={t("Search part number or name…", "部品番号・名称で検索…")}
        />
        {color && <ColorSwatch color={color} />}
        <select
          value={color}
          onChange={(e) => C(e.target.value)}
          aria-label={t("Filter by color", "色で絞り込み")}
        >
          <option value="">{t("All colors", "すべての色")}</option>
          {colors.map((c) => (
            <option key={c} value={c}>
              {colorLabel(lang, c)}
            </option>
          ))}
        </select>
        <a className="btn secondary lg" data-glass data-glass-interactive href="/api/export.json">
          JSON ↓
        </a>
        <a className="btn secondary lg" data-glass data-glass-interactive href="/api/export.csv">
          CSV ↓
        </a>
      </div>
      {error ? (
        <p className="error" role="alert">{t("Could not load data. Please try again.", "データを読み込めませんでした。再度お試しください。")}</p>
      ) : !data || q !== debouncedQ ? (
        <p role="status">{t("Loading…", "読み込み中…")}</p>
      ) : !groups.length ? (
        q.trim() ? (
          <div className="recruit">
            <p className="recruit-eyebrow">
              {t(
                "Measurements wanted for this part",
                "この部品の測定データを募集中です",
              )}
            </p>
            <p className="recruit-part">
              {looksLikePartId(q)
                ? t("Part", "部品番号")
                : t("Search term", "検索語")}{" "}
              <strong>{q.trim()}</strong>
              {color && (
                <>
                  {" "}
                  <ColorSwatch color={color} /> {colorLabel(lang, color)}
                </>
              )}
            </p>
            <p>
              {t(
                "No approved measurement for this search yet. Do you have this part? Help with the first measurement.",
                "この検索に合う承認済み測定はまだありません。この部品をお持ちですか？ 最初の測定にご協力ください。",
              )}
            </p>
            <div className="recruit-actions">
              <a
                className="btn hero-cta lg lg--tinted"
                data-glass
                data-glass-interactive
                href={contributeHref(q, color)}
              >
                {t(
                  "Contribute this part's weight",
                  "この部品の重量を投稿する",
                )}{" "}
                →
              </a>
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  Q("");
                  C("");
                  requestAnimationFrame(() => searchRef.current?.focus());
                }}
              >
                {t("Clear search", "検索をクリア")}
              </button>
            </div>
          </div>
        ) : color ? (
          <div className="recruit">
            <p>
              <ColorSwatch color={color} />{" "}
              {t(
                `No approved measurements in ${color} yet.`,
                `${colorLabel(lang, color)}の承認済み測定はまだありません。`,
              )}
            </p>
            <div className="recruit-actions">
              <a className="btn hero-cta lg lg--tinted" data-glass data-glass-interactive href={contributeHref("", color)}>
                {t("Contribute a measurement", "測定データを投稿")} →
              </a>
              <button
                type="button"
                className="secondary"
                onClick={() => C("")}
              >
                {t("Show all colors", "すべての色を表示")}
              </button>
            </div>
          </div>
        ) : (
          <div className="recruit">
            <p>
              {t(
                "No approved measurements yet. Be the first to contribute.",
                "承認済み測定はまだありません。ぜひ最初の投稿をお願いします。",
              )}
            </p>
            <div className="recruit-actions">
              <a className="btn hero-cta lg lg--tinted" data-glass data-glass-interactive href="/contribute">
                {t("Contribute the first measurement", "最初の測定を投稿する")}{" "}
                →
              </a>
            </div>
          </div>
        )
      ) : (
        <div className="tablewrap">
          <table>
            <thead>
              <tr>
                <th scope="col">{t("Part ID", "品番")}</th>
                <th scope="col">{t("Color / variant", "色・形状")}</th>
                <th scope="col" className="num">{t("Median (g)", "中央値 (g)")}</th>
                <th scope="col" className="num">{t("Records", "測定件数")}</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g, i) => {
                const w = g
                  .map((r) => Number(r.weight_g))
                  .sort((a, b) => a - b);
                const med = (w[(w.length - 1) >> 1] + w[w.length >> 1]) / 2;
                return (
                  <tr key={i}>
                    <td>
                      <strong>{g[0].part_id}</strong>
                    </td>
                    <td>
                      <ColorSwatch color={g[0].color} />{" "}
                      {colorLabel(lang, g[0].color)} {g[0].variant}
                    </td>
                    <td className="num">{Number(med.toPrecision(7))}</td>
                    <td className="num">
                      <details>
                        <summary>
                          {g.length} {t("records", "件")}
                        </summary>
                        {g.map((r) => (
                          <div className="record-row" key={r.id}>
                            {r.weight_g} g · L{r.confidence}{" "}
                            <a href={"/identify?report=" + r.id}>
                              {t("Report", "通報")}
                            </a>
                          </div>
                        ))}
                      </details>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {groups.length > 0 && q.trim() && (
        <p className="recruit-strip">
          {t(
            "Not the part or color you meant?",
            "探している部品・色がありませんか？",
          )}{" "}
          <a href={contributeHref(q, color)}>
            {t(
              "Contribute a measurement for it →",
              "その部品の測定を投稿する →",
            )}
          </a>
        </p>
      )}
      <p className="subtle">
        {t(
          "Raw measurements are preserved; color variants are not merged. Display limited to 500 records; full dataset available as downloads.",
          "個別測定を保持し、色別に分けて表示します。画面は最大500件、全件はダウンロードから取得できます。",
        )}
      </p>
    </>
  );
}
declare global {
  interface Window {
    turnstile: any;
    obmReady?: () => void;
  }
}
function Captcha({
  config,
  onToken,
  lang,
  action,
}: {
  config: Row | null;
  onToken: (v: string) => void;
  lang: Lang;
  action?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!config || config.local) return;
    let id: any;
    const start = () => {
      if (ref.current && window.turnstile && id === undefined)
        id = window.turnstile.render(ref.current, {
          sitekey: config.siteKey,
          ...(action ? { action } : {}),
          language: lang === "ja" ? "ja" : "en",
          callback: onToken,
          "expired-callback": () => onToken(""),
          "error-callback": () => onToken(""),
        });
    };
    if (window.turnstile) start();
    else {
      let s = document.querySelector<HTMLScriptElement>(
        "script[data-obm-turnstile]",
      );
      if (!s) {
        s = document.createElement("script");
        s.src =
          "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        s.dataset.obmTurnstile = "1";
        document.head.appendChild(s);
      }
      s.addEventListener("load", start);
      return () => {
        s?.removeEventListener("load", start);
        if (id !== undefined) window.turnstile?.remove(id);
      };
    }
    return () => {
      if (id !== undefined) window.turnstile?.remove(id);
    };
  }, [config, lang, action]);
  return <div ref={ref} />;
}
async function convert(f: File) {
  if (f.size > 12 * 1024 * 1024) throw Error("Image too large");
  const img = await createImageBitmap(f),
    c = document.createElement("canvas"),
    ratio = Math.min(1, 1400 / Math.max(img.width, img.height));
  c.width = Math.max(1, Math.round(img.width * ratio));
  c.height = Math.max(1, Math.round(img.height * ratio));
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  img.close();
  return await new Promise<Blob>((resolve, reject) =>
    c.toBlob(
      (b) => (b ? resolve(b) : reject(Error("Image conversion failed"))),
      "image/jpeg",
      0.82,
    ),
  );
}
function Contribute({ lang, config, configError, retryConfig }: { lang: Lang; config: Row | null; configError: string; retryConfig: () => void }) {
  const t = (a: string, b: string) => text(lang, a, b);
  const params = new URLSearchParams(location.search);
  const initialPart = params.get("part") ?? "";
  const initialColor = params.get("color") ?? "";
  const [part, P] = useState(() =>
      looksLikePartId(initialPart) ? initialPart.trim() : "",
    ),
    [color, C] = useState(() =>
      colors.includes(initialColor) ? initialColor : "unknown",
    ),
    [quantity, Q] = useState(""),
    [mass, M] = useState(""),
    [res, R] = useState(""),
    [variant, V] = useState(""),
    [material, Mat] = useState(""),
    [notes, N] = useState(""),
    [nickname, Nick] = useState(""),
    [credit, Cr] = useState(false),
    [original, O] = useState(false),
    [cc0, L] = useState(false),
    [photo, Ph] = useState<File | null>(null),
    [proof, Pr] = useState<File | null>(null),
    [photoPublic, PP] = useState(false),
    [token, T] = useState(""),
    [busy, B] = useState(false),
    [error, E] = useState(""),
    [receipt, S] = useState<Row | null>(null),
    [catalog, Cat] = useState(false),
    [submitted, setSubmitted] = useState(0),
    [formKey, setFormKey] = useState(0);
  const found = useData("/catalog?q=" + encodeURIComponent(part));
  const weight =
    Number.isSafeInteger(Number(quantity)) && Number(quantity) >= 1 && Number(quantity) <= 100000 && Number(mass) > 0 && Number(mass) <= 1000000
      ? Number((Number(mass) / Number(quantity)).toPrecision(6))
      : null;
  const missing: string[] = [];
  if (!Number.isSafeInteger(Number(quantity)) || Number(quantity) < 1 || Number(quantity) > 100000)
    missing.push(t("Enter a whole quantity from 1 to 100,000.", "測定個数は1〜100,000の整数で入力してください。"));
  if (!Number.isFinite(Number(mass)) || !(Number(mass) > 0) || Number(mass) > 1000000)
    missing.push(t("Enter a total mass greater than 0 and up to 1,000,000 g.", "合計重量は0より大きく1,000,000 g以下で入力してください。"));
  if (part.trim() && !partPattern.test(part.trim()))
    missing.push(t("Enter a valid part number using letters, numbers, dots, underscores or hyphens.", "部品番号は半角英数字・ピリオド・アンダースコア・ハイフンで入力してください。"));
  if (variant.trim().length > 80 || material.trim().length > 80)
    missing.push(t("Variant and material must each be at most 80 characters.", "金型・材質はそれぞれ80文字以内で入力してください。"));
  if (notes.trim().length > 500)
    missing.push(t("Notes must be at most 500 characters.", "備考は500文字以内で入力してください。"));
  if (credit && !nickname.trim())
    missing.push(t("Enter a nickname to receive credit.", "名前を掲載するにはニックネームを入力してください。"));
  if (credit && (nickname.normalize("NFKC").trim().replace(/\s+/g, " ").length > 48 || /[\x00-\x1f\x7f]/.test(nickname)))
    missing.push(t("Enter a nickname of at most 48 characters without control characters.", "ニックネームは48文字以内で、制御文字を含めず入力してください。"));
  if (!res)
    missing.push(
      t(
        "Select your scale resolution.",
        "はかりの最小表示を選択してください。",
      ),
    );
  else if (Number(mass) > 0 && Number(mass) < Number(res))
    missing.push(
      t(
        "Total mass is smaller than the scale resolution. Weigh more parts together.",
        "合計重量が最小表示より小さいです。複数個まとめて測ってください。",
      ),
    );
  if (!part.trim() && !photo)
    missing.push(
      t(
        "Enter a part number, or add a part photo.",
        "部品番号を入力するか、部品写真を添付してください。",
      ),
    );
  if (!part.trim() && !photoPublic)
    missing.push(
      t(
        "Consent to displaying the part photo for identification.",
        "部品特定のための写真公開に同意してください。",
      ),
    );
  if (!original)
    missing.push(
      t(
        "Confirm this is your own real measurement.",
        "自分で実測したデータであることを確認してください。",
      ),
    );
  if (!cc0)
    missing.push(
      t("Consent to CC0 publication.", "CC0での公開に同意してください。"),
    );
  if (!config)
    missing.push(configError ? t("Could not load spam-check settings. Retry.", "迷惑投稿対策の設定を取得できません。再読み込みしてください。") : t("Loading spam-check settings…", "迷惑投稿対策の設定を読み込み中…"));
  else if (!config.local && !token)
    missing.push(
      t("Complete the spam check.", "迷惑投稿対策の確認を完了してください。"),
    );
  function continueContributing() {
    // Keep nickname, credit choice and scale resolution for the next part.
    P("");
    C("unknown");
    Q("");
    M("");
    V("");
    Mat("");
    N("");
    O(false);
    L(false);
    Ph(null);
    Pr(null);
    PP(false);
    T("");
    E("");
    Cat(false);
    S(null);
    setFormKey((k) => k + 1);
    scrollTo(0, 0);
  }
  async function send(e: React.FormEvent) {
    e.preventDefault();
    B(true);
    E("");
    try {
      const f = new FormData();
      f.set(
        "data",
        JSON.stringify({
          part_id: part,
          color,
          quantity: Number(quantity),
          total_g: Number(mass),
          resolution_g: Number(res),
          variant,
          material,
          notes,
          nickname,
          credit,
          original,
          cc0,
          token,
          photo_public: photoPublic,
        }),
      );
      if (photo) f.set("part_photo", await convert(photo), "part.jpg");
      if (proof) f.set("evidence", await convert(proof), "evidence.jpg");
      S(await api("/submit", { method: "POST", body: f }));
      setSubmitted((n) => n + 1);
    } catch (e: any) {
      const photoError = e.message === "Image too large" || e.message === "Image conversion failed" || e.name === "InvalidStateError";
      E(lang === "ja"
        ? e.message === "Image too large"
          ? "画像が大きすぎます。12MB以下の画像を選択してください。"
          : photoError
            ? "画像を変換できませんでした。別の画像をお試しください。"
            : "送信できませんでした。入力内容と通信状態を確認し、もう一度お試しください。"
        : e.message);
      window.turnstile?.reset();
    } finally {
      B(false);
    }
  }
  if (receipt)
    return (
      <>
        <PageHead
          title={t(
            "Thank you for contributing!",
            "ご投稿ありがとうございます！",
          )}
          desc={t(
            "Your measurement is awaiting review. Save the private code below.",
            "測定値は審査待ちです。以下の秘密コードを保存してください。",
          )}
        />
        <div className="panel">
          <div className="receipt-row">
            <span>
              ID: <code>{receipt.id}</code>
            </span>
            <CopyButton
              value={String(receipt.id)}
              label={t("Copy ID", "IDをコピー")}
              copiedLabel={t("Copied", "コピーしました")}
              failedLabel={t("Copy failed", "コピー失敗")}
              failedHint={t(
                "Couldn't copy. The ID is selected — copy it manually.",
                "コピーできませんでした。IDを選択したので、手動でコピーしてください。",
              )}
            />
          </div>
          <div className="receipt-row">
            <span>
              {t("Private code", "秘密コード")}:{" "}
              <code className="break">{receipt.secret}</code>
            </span>
            <CopyButton
              value={String(receipt.secret)}
              label={t("Copy code", "コードをコピー")}
              copiedLabel={t("Copied", "コピーしました")}
              failedLabel={t("Copy failed", "コピー失敗")}
              failedHint={t(
                "Couldn't copy. The code is selected — copy it manually.",
                "コピーできませんでした。コードを選択したので、手動でコピーしてください。",
              )}
            />
          </div>
          <div className="receipt-actions">
            <button className="hero-cta lg lg--tinted" data-glass data-glass-interactive onClick={continueContributing}>
              {t("Measure another part", "続けて別の部品を投稿")} →
            </button>
            <a href="/status">{t("Check status", "投稿状況を確認")} →</a>
          </div>
          <p className="subtle">
            {t(
              `Submitted ${submitted} this session. Your nickname and scale resolution carry over.`,
              `今回 ${submitted} 件投稿しました。ニックネームとはかりの最小表示は引き継がれます。`,
            )}
          </p>
        </div>
      </>
    );
  return (
    <>
      <PageHead
        title={t("Contribute a measurement", "測定データを投稿")}
        desc={t(
          "No account required. Use real parts and record the scale resolution.",
          "アカウント登録は不要です。実物を測定し、はかりの最小表示を記録してください。",
        )}
      />
      {submitted > 0 && (
        <p className="notice session-note">
          {t(
            `${submitted} submitted this session. Nickname and scale resolution are kept — just measure the next part.`,
            `今回 ${submitted} 件投稿済みです。ニックネームと最小表示は保持されているので、次の部品を測るだけです。`,
          )}
        </p>
      )}
      <form className="formgrid" key={formKey} onSubmit={send}>
        <div className="panel">
          <h2>{t("Part details", "部品情報")}</h2>
          <label>
            {t("Part number (optional)", "部品番号（任意）")}
            <input
              name="part_id"
              autoComplete="off"
              spellCheck={false}
              value={part}
              onChange={(e) => P(e.target.value)}
              placeholder={t("e.g. 2780", "例：2780")}
            />
          </label>
          <button
            type="button"
            className="secondary"
            onClick={() => Cat(!catalog)}
          >
            {t("Search catalog", "部品カタログを検索")}
          </button>
          {catalog && (
            <div className="catalog">
              {found.error ? <p role="alert">{t("Could not load the catalog.", "カタログを読み込めませんでした。")} <button type="button" onClick={found.refresh}>{t("Retry", "再試行")}</button></p> : found.data === null ? <p role="status">{t("Loading…", "読み込み中…")}</p> : found.data.length ? (
                found.data.map((r: Row) => (
                  <button
                    key={r.part_id}
                    type="button"
                    className="secondary"
                    onClick={() => {
                      P(r.part_id);
                      Cat(false);
                    }}
                  >
                    {typeof r.image_url === "string" && r.image_url.startsWith("/") && !r.image_url.startsWith("//") && (
                      <img src={r.image_url} alt="" width="60" height="60" loading="lazy" />
                    )}
                    {r.part_id} ·{" "}
                    {lang === "ja" ? (r.name_ja ?? r.name_en) : r.name_en}
                  </button>
                ))
              ) : (
                <p>
                  {t(
                    "No catalog matches. Enter a known ID or add a part photo.",
                    "候補がありません。品番を入力するか写真を添付してください。",
                  )}
                </p>
              )}
            </div>
          )}
          <label>
            {t("Color", "色")}
            <span className="color-select">
              <ColorSwatch color={color} />
              <select name="color" value={color} onChange={(e) => C(e.target.value)}>
                {colors.map((c) => (
                  <option key={c} value={c}>
                    {colorLabel(lang, c)}
                  </option>
                ))}
              </select>
            </span>
          </label>
          <label>
            {t("Variant (optional)", "金型・形状の違い（任意）")}
            <input name="variant" autoComplete="off" value={variant} onChange={(e) => V(e.target.value)} />
          </label>
          <label>
            {t("Material (optional)", "材質（任意）")}
            <input name="material" autoComplete="off" value={material} onChange={(e) => Mat(e.target.value)} />
          </label>
          <label className="upload">
            {t("Part photo", "部品写真")}{" "}
            {part.trim()
              ? t("(optional)", "（任意）")
              : t("(required if ID unknown)", "（品番不明時は必須）")}
            <input
              type="file"
              accept="image/*"
              onChange={(e) => Ph(e.target.files?.[0] ?? null)}
            />
          </label>
        </div>
        <div className="panel">
          <h2>{t("Measurement", "測定情報")}</h2>
          <div className="twocol">
            <label>
              {t("Quantity", "測定個数")}
              <span className="req">{t("Required", "必須")}</span>
              <input
                required
                name="quantity"
                inputMode="numeric"
                type="number"
                min="1"
                step="1"
                value={quantity}
                onChange={(e) => Q(e.target.value)}
              />
            </label>
            <label>
              {t("Total mass (g)", "合計重量 (g)")}
              <span className="req">{t("Required", "必須")}</span>
              <input
                required
                name="total_g"
                inputMode="decimal"
                type="number"
                min="0.001"
                step="any"
                value={mass}
                onChange={(e) => M(e.target.value)}
              />
            </label>
          </div>
          <label>
            {t("Scale resolution (g)", "はかりの最小表示 (g)")}
            <span className="req">{t("Required", "必須")}</span>
            <select required name="resolution_g" value={res} onChange={(e) => R(e.target.value)}>
              <option value="" disabled>
                {t("Select scale resolution", "最小表示を選択")}
              </option>
              {["0.001", "0.01", "0.1", "1"].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <div className="calculated" aria-live="polite">
            <span>{t("Mass per part", "1個あたりの重量")}</span>
            <strong>
              {weight ?? "—"} <small>g</small>
            </strong>
          </div>
          <label className="upload">
            {t("Measurement photo (optional)", "測定写真（任意）")}
            <input
              type="file"
              accept="image/*"
              onChange={(e) => Pr(e.target.files?.[0] ?? null)}
            />
          </label>
          <p className="subtle">
            {t(
              "Photos are optional, but help reviewers assess the reliability of measurements. Images are not included in CC0 dataset exports.",
              "写真の添付は任意ですが、測定結果の信頼性の確認に役立ちます。画像はCC0配布データに含めません。",
            )}
          </p>
          <label>
            {t("Notes (optional)", "補足説明（任意）")}
            <textarea
              name="notes"
              maxLength={500}
              value={notes}
              onChange={(e) => N(e.target.value)}
            />
          </label>
        </div>
        <div className="panel full">
          <h2>{t("Credit & consent", "謝辞・同意")}</h2>
          <label>
            {t("Nickname (optional)", "ニックネーム（任意）")}
            <input
              name="nickname"
              autoComplete="off"
              maxLength={48}
              value={nickname}
              onChange={(e) => Nick(e.target.value)}
              placeholder={t("Anonymous", "匿名")}
            />
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={credit}
              onChange={(e) => Cr(e.target.checked)}
            />
            {t(
              "Include my nickname on the contributors page.",
              "貢献者一覧に名前を掲載することを希望します。",
            )}
          </label>
          <label className="check">
            <input
              required
              type="checkbox"
              checked={original}
              onChange={(e) => O(e.target.checked)}
            />
            {t(
              "This is my own real measurement, not copied from another database.",
              "自分で実測したデータであり、他のデータベースから転載していません。",
            )}
          </label>
          <label className="check">
            <input
              required
              type="checkbox"
              checked={cc0}
              onChange={(e) => L(e.target.checked)}
            />
            {t(
              "I consent to publishing the measurement under CC0 1.0.",
              "測定データのCC0 1.0での公開に同意します。",
            )}
          </label>
          {!part.trim() && (
            <label className="check">
              <input
                required
                type="checkbox"
                checked={photoPublic}
                onChange={(e) => PP(e.target.checked)}
              />
              {t(
                "I allow the part photo to be displayed for identification after staff review. No personal details.",
                "運営の確認後、部品特定のため写真を公開することに同意します。個人情報は写さないでください。",
              )}
            </label>
          )}
          {configError && <p className="error" role="alert">{t("Could not load spam-check settings.", "迷惑投稿対策の設定を取得できませんでした。")} <button type="button" className="secondary" onClick={retryConfig}>{t("Retry", "再試行")}</button></p>}
          <Captcha config={config} onToken={T} lang={lang} />
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          {!busy && missing.length > 0 && (
            <div className="missing" id="missing-reasons" aria-live="polite">
              <strong>{t("Before you can submit:", "投稿するには：")}</strong>
              <ul>
                {missing.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            </div>
          )}
          <button className="hero-cta lg lg--tinted submit-cta" data-glass data-glass-interactive disabled={busy || missing.length > 0} aria-describedby={missing.length ? "missing-reasons" : undefined}>
            {busy
              ? t("Submitting…", "送信中…")
              : t("Submit measurement", "測定データを投稿")}{" "}
            →
          </button>
        </div>
      </form>
    </>
  );
}
function Identify({ lang, config }: { lang: Lang; config: Row | null }) {
  const t = (a: string, b: string) => text(lang, a, b);
  const { data, error, refresh } = useData("/unidentified");
  const [token, T] = useState(""),
    [id, I] = useState(
      new URLSearchParams(location.search).get("report") ?? "",
    ),
    [value, V] = useState(""),
    [msg, M] = useState("");
  const report = !!new URLSearchParams(location.search).get("report");
  async function send(e: React.FormEvent) {
    e.preventDefault();
    try {
      await post(
        report ? "/report" : "/propose",
        report ? { id, reason: value, token } : { id, part_id: value, token },
      );
      M(t("Submitted for review.", "審査待ちとして送信しました。"));
      V("");
      refresh();
    } catch (e: any) {
      M(lang === "ja" ? "送信できませんでした。入力内容と通信状態を確認してください。" : e.message);
    }
    window.turnstile?.reset();
  }
  return (
    <>
      <PageHead
        title={
          report
            ? t("Report a measurement", "測定値の通報")
            : t("Identify a part", "部品を特定する")
        }
        desc={t(
          "Suggest a part number. Suggestions are reviewed before publication.",
          "部品番号を提案してください。公開前に内容を確認します。",
        )}
      />
      {!report &&
        (error ? (
          <p className="error" role="alert">{t("Could not load data. Please try again.", "データを読み込めませんでした。再度お試しください。")}</p>
        ) : data === null ? (
          <p role="status">{t("Loading…", "読み込み中…")}</p>
        ) : !data.length ? (
          <Empty
            message={t(
              "No parts awaiting identification.",
              "特定待ちの部品はありません。",
            )}
          />
        ) : (
          <div className="cards">
            {data.map((r: Row) => (
              <button
                className={"feature " + (id === r.id ? "selected" : "")}
                key={r.id}
                aria-pressed={id === r.id}
                onClick={() => I(r.id)}
              >
                {r.has_photo && (
                  <img
                    className="partphoto"
                    src={"/api/part-photo/" + r.id}
                    alt={t("Submitted part", "投稿された部品")}
                    loading="lazy"
                  />
                )}
                <h3>{colorLabel(lang, r.color)}</h3>
                <p>
                  {r.quantity} × · {r.total_g} g
                </p>
              </button>
            ))}
          </div>
        ))}
      {(report || id) && (
        <form className="panel narrow" onSubmit={send}>
          <label>
            {report
              ? t("Reason", "理由")
              : t("Suggested part number", "提案する品番")}
            <input required value={value} onChange={(e) => V(e.target.value)} />
          </label>
          <Captcha config={config} onToken={T} lang={lang} />
          <button disabled={!config?.local && !token}>
            {t("Send", "送信")}
          </button>
          {msg && <p>{msg}</p>}
        </form>
      )}
    </>
  );
}
function Status({ lang }: { lang: Lang }) {
  const t = (a: string, b: string) => text(lang, a, b);
  const [id, I] = useState(""),
    [secret, S] = useState(""),
    [result, R] = useState<any>(null),
    [msg, M] = useState("");
  async function check(p: string) {
    try {
      R(await post(p, { id, secret }));
      M("");
    } catch (e: any) {
      M(lang === "ja" ? "確認できませんでした。受付IDと秘密コードをご確認ください。" : e.message);
    }
  }
  return (
    <>
      <PageHead
        title={t("Submission status", "投稿状況")}
        desc={t(
          "Use the receipt ID and your private code.",
          "受付IDと秘密コードを入力してください。",
        )}
      />
      <form
        className="panel narrow"
        onSubmit={(e) => {
          e.preventDefault();
          check("/status");
        }}
      >
        <label>
          ID
          <input required name="id" autoComplete="off" spellCheck={false} value={id} onChange={(e) => I(e.target.value)} />
        </label>
        <label>
          {t("Private code", "秘密コード")}
          <input
            required
            name="secret"
            autoComplete="off"
            spellCheck={false}
            type="password"
            value={secret}
            onChange={(e) => S(e.target.value)}
          />
        </label>
        <button>{t("Check", "確認")}</button>
        <button
          type="button"
          className="secondary"
          disabled={!id.trim() || !secret.trim()}
          onClick={() => {
            if (!id.trim() || !secret.trim()) return;
            if (
              window.confirm(
                t(
                  "Remove nickname credit? This cannot be undone from this page.",
                  "名前の掲載を取り消しますか？この画面からは元に戻せません。",
                ),
              )
            )
              check("/withdraw-credit");
          }}
        >
          {t("Remove my nickname", "名前の掲載を取り消す")}
        </button>
        {msg && <p className="error" role="alert">{msg}</p>}
        {result && (
          <p>
            {result.status ?? (result.ok ? t("Done", "完了") : "")}{" "}
            {result.review_note}
          </p>
        )}
      </form>
    </>
  );
}
function Contributors({ lang }: { lang: Lang }) {
  const { data, error, refresh } = useData("/contributors");
  return (
    <>
      <PageHead
        title={text(lang, "Our contributors", "貢献者の皆さま")}
        desc={text(
          lang,
          "Thank you for helping build open data.",
          "オープンデータへの貢献に感謝します。",
        )}
      />
      {error ? <p role="alert">{text(lang, "Could not load contributors.", "貢献者を読み込めませんでした。")} <button type="button" onClick={refresh}>{text(lang, "Retry", "再試行")}</button></p> : data === null ? <p role="status">{text(lang, "Loading…", "読み込み中…")}</p> : data.length ? (
        <div className="credits">
          {data.map((r: Row) => (
            <span key={r.name}>{r.name}</span>
          ))}
        </div>
      ) : (
        <Empty
          message={text(
            lang,
            "The thank-you page opens after the first milestone.",
            "最初のマイルストーン達成後に公開します。",
          )}
        />
      )}
    </>
  );
}
function Info({ lang, path }: { lang: Lang; path: string }) {
  const t = (a: string, b: string) => text(lang, a, b);
  const guide = path === "/guide",
    privacy = path === "/privacy";
  return (
    <>
      <PageHead
        title={
          guide
            ? t("Measurement guide", "測定ガイド")
            : privacy
              ? t("Privacy", "プライバシー")
              : t("About OpenBrickMass", "OpenBrickMassについて")
        }
        desc={
          guide
            ? t(
                "Measure consistently. Share the original readings.",
                "条件を揃え、実際の測定値を共有しましょう。",
              )
            : t(
                "Open data. Real measurements.",
                "オープンなデータ。実際の測定値。",
              )
        }
      />
      <div className="panel prose">
        {guide ? (
          <>
            <h2>{t("How to measure", "測定方法")}</h2>
            <div className="guide-figures">
              <figure>
                <svg viewBox="0 0 160 90" aria-hidden="true">
                  <g fill="#c91a09">
                    <rect x="18" y="34" width="56" height="26" rx="4" />
                    <rect x="86" y="34" width="56" height="26" rx="4" />
                  </g>
                  <g fill="#ffffff55">
                    <circle cx="32" cy="47" r="6" />
                    <circle cx="60" cy="47" r="6" />
                    <circle cx="100" cy="47" r="6" />
                    <circle cx="128" cy="47" r="6" />
                  </g>
                  <path
                    d="M74 47h12M80 41v12"
                    stroke="currentColor"
                    strokeWidth="3"
                    strokeLinecap="round"
                  />
                </svg>
                <figcaption>
                  {t("Same part, same color", "同じ品番・同じ色")}
                </figcaption>
              </figure>
              <figure>
                <svg viewBox="0 0 160 90" aria-hidden="true">
                  <rect x="28" y="52" width="104" height="26" rx="6" fill="#2c3531" />
                  <rect x="38" y="42" width="84" height="14" rx="3" fill="#e8eae2" stroke="#a9b2a2" />
                  <path d="M52 42l8-18h40l8 18" fill="none" stroke="currentColor" strokeWidth="3" />
                  <rect x="92" y="62" width="32" height="11" rx="2" fill="#d9e7c3" />
                  <text x="108" y="71" textAnchor="middle" fontSize="9" fontFamily="monospace" fill="#2c4426">
                    0.00
                  </text>
                </svg>
                <figcaption>
                  {t("Level surface, tare to zero", "水平な場所でゼロに")}
                </figcaption>
              </figure>
              <figure>
                <svg viewBox="0 0 160 90" aria-hidden="true">
                  <g fill="#0055bf">
                    <rect x="14" y="30" width="34" height="20" rx="3" />
                    <rect x="14" y="56" width="34" height="20" rx="3" />
                    <rect x="54" y="43" width="34" height="20" rx="3" />
                  </g>
                  <text x="104" y="42" fontSize="15" fontFamily="monospace" fill="currentColor">
                    ×10
                  </text>
                  <path
                    d="M100 56h46M100 66h46M100 76h30"
                    stroke="currentColor"
                    strokeWidth="3"
                    strokeLinecap="round"
                  />
                </svg>
                <figcaption>
                  {t(
                    "Count, weigh together, record",
                    "個数を数えて、まとめて測って記録",
                  )}
                </figcaption>
              </figure>
            </div>
            <ol>
              <li>
                {t(
                  "Use clean, dry parts of the same design and color.",
                  "同じ品番・色の清潔で乾いた部品を用意します。",
                )}
              </li>
              <li>
                {t(
                  "Place your scale on a level surface and tare the container.",
                  "はかりを水平な場所に置き、容器の重さをゼロにします。",
                )}
              </li>
              <li>
                {t(
                  "Count the parts and record their combined mass and scale resolution.",
                  "個数、合計重量、はかりの最小表示を記録します。",
                )}
              </li>
              <li>
                {t(
                  "Repeat if possible. Add photographs to support verification.",
                  "可能なら再測定し、検証に役立つ写真を添付してください。",
                )}
              </li>
            </ol>
          </>
        ) : privacy ? (
          <>
            <h2>{t("What we collect", "収集する情報")}</h2>
            <p>
              {t(
                "Measurements, optional photos and nicknames, private receipt hashes and a daily pseudonymous rate-limit key. Images are converted to JPEG before submission. Part photos for unidentified submissions may be displayed for identification; measurement evidence is staff-only. Do not upload personal information or faces.",
                "測定値、任意の写真・ニックネーム、秘密コードのハッシュ、日単位の投稿制限用仮名キーを収集します。写真は投稿前にJPEGに変換されます。未特定部品の写真は特定のために表示される場合があります。測定証拠は運営のみ閲覧します。顔や個人情報を投稿しないでください。",
              )}
            </p>
            <h2>
              {t("Analytics and spam prevention", "アクセス解析・迷惑投稿対策")}
            </h2>
            <p>
              {t(
                "Cloudflare Web Analytics collects aggregate traffic and performance metrics without advertising cookies or individual tracking. Cloudflare Turnstile also processes browser and network signals to prevent automated abuse, including API key issuance. For self-issued API keys, the service keeps daily keyed network hashes and challenge digests for abuse prevention, deletes them after two UTC calendar days, and stores only API key hashes, not the keys themselves. Cloudflare provides hosting and API processing; private evidence photos are stored in Supabase. We do not sell contributor information.",
                "Cloudflare Web Analyticsで広告用Cookieや個人追跡を行わず、集約されたアクセス・表示速度を計測します。自動投稿・APIキーの不正発行対策としてCloudflare Turnstileがブラウザ・通信情報を処理します。セルフ発行では日ごとに変わる鍵付きネットワークハッシュと認証トークンのハッシュを不正対策に使い、UTCで2日分を保持して削除します。APIキー本体は保存せず、ハッシュのみ保存します。サイトとAPIはCloudflare、非公開の測定写真はSupabaseで管理します。投稿者情報の販売は行いません。",
              )}
            </p>
            <p>
              <a
                href="https://www.cloudflare.com/privacypolicy/"
                rel="noreferrer"
              >
                {t(
                  "Cloudflare privacy policy",
                  "Cloudflareプライバシーポリシー",
                )}
              </a>{" "}
              ·{" "}
              <a href="https://supabase.com/privacy" rel="noreferrer">
                {t("Supabase privacy policy", "Supabaseプライバシーポリシー")}
              </a>
            </p>
            <p>
              {t(
                "You can withdraw nickname credit using your receipt code. Published CC0 measurement data can be reused by anyone.",
                "秘密コードで名前の掲載を取り消せます。公開済みのCC0測定データは誰でも再利用できます。",
              )}
            </p>
          </>
        ) : (
          <>
            <h2>{t("Our purpose", "目的")}</h2>
            <p>
              {t(
                "OpenBrickMass is an independent community project collecting real brick measurements, not extracted proprietary databases.",
                "OpenBrickMassは独立したコミュニティプロジェクトです。既存の独自データベースを抽出せず、実物の測定値を収集します。",
              )}
            </p>
            <h2>{t("Licenses", "ライセンス")}</h2>
            <p>
              {t(
                "Source code: MIT. Approved measurement data: CC0 1.0. Third-party part models and images retain their respective licenses.",
                "コード：MIT。承認済み測定データ：CC0 1.0。外部モデルや画像は個別ライセンスに従います。",
              )}
            </p>
            <p>
              <a href="https://creativecommons.org/publicdomain/zero/1.0/">
                CC0 1.0 ↗
              </a>
            </p>
            <p>
              {t(
                "No payment, no ads and no contributor leaderboard.",
                "報酬・広告・ランキングはありません。",
              )}
            </p>
          </>
        )}
      </div>
    </>
  );
}
function SelfServiceKeys({ lang, config }: { lang: Lang; config: Row | null }) {
  const t = (en: string, ja: string) => text(lang, en, ja);
  const [challenge, setChallenge] = useState("");
  const [captchaVersion, setCaptchaVersion] = useState(0);
  const [issued, setIssued] = useState<{api_key:string;expires_at:string}|null>(null);
  const [revokeKey, setRevokeKey] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  useEffect(() => { setChallenge(""); }, [lang, config]);
  async function issue(){
    if(lock.current || issued || !config?.selfServiceKeys || (!config.local && !challenge))return;
    lock.current=true;setBusy(true);setMessage("");
    try {
      const r=await post("/keys/issue",{token:challenge || "local-preview"});
      if(!/^obm_[a-f0-9]{64}$/.test(r.api_key) || typeof r.expires_at!=="string" || !Number.isFinite(Date.parse(r.expires_at)))throw Error("service_unavailable");
      setIssued(r);
    } catch(e:any){
      const messages:Record<string,[string,string]>={
        issuance_limit_or_replay:["Issuance limit reached or challenge already used. Try later; anonymous API remains available.","発行上限に達したか認証が再利用されました。時間をおいて再試行してください。匿名APIは引き続き利用できます。"],
        rate_limited:["Too many requests. Wait at least one minute.","アクセスが多すぎます。1分以上待ってください。"],
        bot_verification_failed:["Verification failed. Complete the check again.","認証に失敗しました。もう一度認証してください。"]
      };
      const m=messages[e.message];
      setMessage(m?t(...m):t("Key issuance unavailable. Try again later.","キーを発行できませんでした。時間をおいて再試行してください。"));
    } finally {setChallenge("");setCaptchaVersion(v=>v+1);lock.current=false;setBusy(false);}
  }
  async function revoke(){
    if(lock.current || !/^obm_[a-f0-9]{64}$/.test(revokeKey))return;
    if(!window.confirm(t("Revoke this self-service key? This cannot be undone.","このセルフ発行キーを失効させますか？元に戻すことはできません。")))return;
    lock.current=true;setBusy(true);setMessage("");
    try{
      await post("/keys/revoke",{},{"X-OBM-API-Key":revokeKey});
      if(issued?.api_key===revokeKey)setIssued(null);
      setRevokeKey("");
      setMessage(t("Revocation processed if the key was self-issued and active.","有効なセルフ発行キーであれば失効しました。"));
    }catch{setMessage(t("Revocation failed. Try again later.","失効できませんでした。時間をおいて再試行してください。"));}
    finally{lock.current=false;setBusy(false);}
  }
  return (
    <section className="panel">
      <h2>{t("Get a free API key", "無料APIキーを発行")}</h2>
      <p>{t("No signup, email or personal details needed. Complete the bot check to get a key valid for 90 days. Issuance limits apply: up to two keys per network source per UTC day and 100 across the service per day, subject to capacity.", "ログイン・メールアドレス・個人情報は不要です。ボット確認を完了すると90日間有効なキーが発行されます。発行上限はネットワーク単位でUTC1日2件、サービス全体で1日100件（空き容量に応じます）。")}</p>
      {!config ? <p role="status">{t("Checking issuance availability…","発行状況を確認中…")}</p> : !config.selfServiceKeys ? <p role="status">{t("Self-service issuance is temporarily unavailable. Anonymous API and static downloads still work.","セルフ発行は一時的に利用できません。匿名APIと静的データは引き続き利用できます。")}</p> : !issued ? (
        <form onSubmit={e=>{e.preventDefault();void issue();}}>
          <Captcha key={captchaVersion} config={config} onToken={setChallenge} lang={lang} action="api_key_issue" />
          <button type="submit" disabled={busy || (!config.local&&!challenge)}>{busy?t("Issuing…","発行中…"):t("Generate free API key","無料APIキーを発行")}</button>
        </form>
      ) : (
        <div className="panel" aria-live="polite">
          <p>{t("Save this key now. It is displayed once and cannot be recovered. Never put it in publicly distributed software.","今すぐキーを保存してください。一度しか表示されず、再取得はできません。公開配布するソフトウェアに埋め込まないでください。")}</p>
          <div className="receipt-row"><code className="break">{issued.api_key}</code>
            <CopyButton value={issued.api_key} label={t("Copy key","キーをコピー")} copiedLabel={t("Copied","コピーしました")} failedLabel={t("Copy failed","コピー失敗")} failedHint={t("Copy the selected key manually.","選択されたキーを手動でコピーしてください。")} />
          </div>
          <p>{t("Expires","有効期限")}: {new Date(issued.expires_at).toISOString().slice(0,19).replace("T"," ")} UTC</p>
          <button className="secondary" disabled={busy} onClick={()=>setIssued(null)}>{t("Hide key","キーを非表示")}</button>
        </div>
      )}
      <details>
        <summary>{t("Revoke your self-issued key","自分で発行したキーを失効")}</summary>
        <form onSubmit={e=>{e.preventDefault();void revoke();}}>
          <label>{t("API key to revoke","失効するAPIキー")}<input type="password" autoComplete="off" spellCheck={false} maxLength={68} value={revokeKey} onChange={e=>setRevokeKey(e.target.value)} disabled={busy} /></label>
          <button type="submit" className="secondary" disabled={busy||!/^obm_[a-f0-9]{64}$/.test(revokeKey)}>{t("Revoke my key","自分のキーを失効")}</button>
        </form>
      </details>
      {message && <p role="alert">{message}</p>}
    </section>
  );
}

function Developers({ lang, config }: { lang: Lang; config: Row | null }) {
  const t = (en: string, ja: string) => text(lang, en, ja);
  const [staffKey, setStaffKey] = useState("");
  const [keys, setKeys] = useState<Row[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [label, setLabel] = useState("");
  const [issued, setIssued] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const lock = useRef(false);
  const headers = { "X-OBM-Staff-Token": staffKey };
  const failure = () => t("Request failed. Check your connection and owner/admin permissions.", "操作に失敗しました。通信状態と管理者権限を確認してください。");
  const load = async (after = "") => {
    const result = await api("/admin/api-keys" + (after ? "?" + new URLSearchParams({ after }) : ""), { headers });
    if (!Array.isArray(result.keys)) throw Error("Unexpected response");
    setKeys(result.keys);
    setNext(result.next_cursor ?? null);
  };
  async function perform(task: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    try { await task(); }
    catch { setMessage(failure()); }
    finally { lock.current = false; setBusy(false); }
  }
  async function issue() {
    if (!label.trim()) return;
    await perform(async () => {
      const result = await post("/admin/api-keys", { action: "issue", label: label.trim() }, headers);
      if (typeof result.api_key !== "string" || !/^obm_[a-f0-9]{64}$/.test(result.api_key)) throw Error("Unexpected response");
      setIssued(result.api_key);
      setLabel("");
      await load();
    });
  }
  async function revoke(id: string) {
    if (!window.confirm(t("Revoke this public API key? Requests using it will be rejected.", "このAPIキーを失効させますか？以後、このキーによるアクセスは拒否されます。"))) return;
    await perform(async () => {
      await post("/admin/api-keys", { action: "revoke", id }, headers);
      await load();
    });
  }
  return (
    <>
      <PageHead title={t("API & keys", "API・キー発行")} desc={t("Use independently measured, CC0 brick weights in your own application.", "独立して実測されたCC0の部品重量を、アプリケーションで利用できます。")} />
      <section className="panel">
        <h2>{t("Public API", "公開API")}</h2>
        <p>{t("No account or API key is required. Anonymous requests are limited to approximately 30 per minute per IP and location. Optional free keys allow approximately 120 requests per minute per key and location.", "アカウント・APIキーなしで利用できます。匿名は拠点ごとにIPあたり概算30回/分、任意の無料キーは拠点ごとにキーあたり概算120回/分です。")}</p>
        <p>{t("Use the X-OBM-API-Key request header if you have a key. Never share keys in URLs or public code.", "キーを使用する場合は X-OBM-API-Key リクエストヘッダーに指定してください。URLや公開コードにキーを含めないでください。")}</p>
        <div className="toolbar">
          <a href="https://github.com/sahiro0802/OpenBrickMass/blob/main/docs/PUBLIC_API.md">{t("API documentation", "API仕様")}</a>
          <a href="/api/v1/health">{t("API health", "API稼働状況")}</a>
          <a href="https://openbrickmass-data.pages.dev/manifest.json">{t("Static dataset", "静的データ")}</a>
        </div>
      </section>
      <SelfServiceKeys lang={lang} config={config} />
      <section className="panel">
        <h2>{t("Issue and manage API keys", "APIキーの発行・管理")}</h2>
        <p>{t("Owner and admin only. Staff credentials and newly issued keys are not saved in browser storage.", "オーナー・管理者専用です。スタッフキーと発行したキーはブラウザのストレージに保存しません。")}</p>
        {keys === null ? (
          <form onSubmit={e => { e.preventDefault(); void perform(() => load()); }}>
            <label>{t("Staff access key", "スタッフ専用キー")}<input autoComplete="off" type="password" value={staffKey} onChange={e => setStaffKey(e.target.value)} disabled={busy} /></label>
            <button type="submit" disabled={busy || !staffKey}>{t("Connect", "接続")}</button>
          </form>
        ) : (
          <>
            <div className="toolbar">
              <button className="secondary" disabled={busy} onClick={() => { setStaffKey(""); setKeys(null); setNext(null); setIssued(""); setLabel(""); setMessage(""); }}>{t("Sign out", "ログアウト")}</button>
              <button className="secondary" disabled={busy} onClick={() => void perform(() => load())}>{t("Refresh", "更新")}</button>
            </div>
            <form onSubmit={e => { e.preventDefault(); void issue(); }}>
              <label>{t("Application label (no personal information)", "アプリケーション名（個人情報は入力しないでください）")}<input maxLength={80} value={label} onChange={e => setLabel(e.target.value)} disabled={busy || !!issued} /></label>
              <button type="submit" disabled={busy || !label.trim() || !!issued}>{t("Issue API key", "APIキーを発行")}</button>
            </form>
            {issued && (
              <div className="panel" aria-live="polite">
                <p>{t("This key is shown only now. Copy it and share it privately with its intended recipient.", "キーは今回のみ表示します。コピーして対象者に安全な方法で共有してください。")}</p>
                <div className="receipt-row">
                  <code className="break">{issued}</code>
                  <CopyButton value={issued} label={t("Copy key", "キーをコピー")} copiedLabel={t("Copied", "コピーしました")} failedLabel={t("Copy failed", "コピー失敗")} failedHint={t("Select and copy the key manually.", "手動でキーをコピーしてください。")} />
                </div>
                <button className="secondary" disabled={busy} onClick={() => setIssued("")}>{t("Hide key", "キーを非表示")}</button>
              </div>
            )}
            <h3>{t("Issued keys", "発行済みキー")}</h3>
            {!keys.length && <p>{t("No keys on this page.", "このページにキーはありません。")}</p>}
            {keys.map(row => (
              <div className="panel" key={row.id}>
                <strong>{row.label}</strong>
                <p>{row.created_at} · {row.revoked_at ? t("Revoked", "失効済み") : row.expires_at && Date.parse(row.expires_at.replace(" ", "T")+"Z") <= Date.now() ? t("Expired", "期限切れ") : t("Active", "有効")} {row.expires_at && <span>· {t("Expires", "有効期限")}: {row.expires_at} UTC</span>}</p>
                {!row.revoked_at && <button className="secondary" disabled={busy} onClick={() => void revoke(row.id)}>{t("Revoke", "失効")}</button>}
              </div>
            ))}
            {next && <button className="secondary" disabled={busy} onClick={() => void perform(() => load(next))}>{t("Next keys", "次のキー")}</button>}
          </>
        )}
        {message && <p role="alert">{message}</p>}
      </section>
    </>
  );
}

function Admin({ lang }: { lang: Lang }) {
  const t = (a: string, b: string) => text(lang, a, b);
  const [key, K] = useState(""),
    [data, D] = useState<any>(null),
    [msg, M] = useState(""),
    [part, P] = useState<Record<string, string>>({}),
    [email, E] = useState(""),
    [role, R] = useState("verifier"),
    [cap, C] = useState("50"),
    [logs, Logs] = useState<any[]>([]),
    [logsLoaded, SetLogsLoaded] = useState(false),
    [busy, Busy] = useState(false),
    [filter, Filter] = useState("pending"),
    [page, Page] = useState(1),
    [reportPage, ReportPage] = useState(1);
  const locked = useRef(false);
  const headers: Record<string, string> = key
    ? { "X-OBM-Staff-Token": key }
    : {};
  const load = async (
    clear = true,
    nextFilter = filter,
    nextPage = page,
    nextReportPage = reportPage,
  ) => {
    if (locked.current) return;
    if (!key) {
      M(t("Enter your staff key.", "スタッフ専用キーを入力してください。"));
      return;
    }
    if (clear) M("");
    locked.current = true;
    Busy(true);
    try {
      const result = await api(
        "/admin/queue?" +
          new URLSearchParams({
            status: nextFilter,
            page: String(nextPage),
            report_page: String(nextReportPage),
          }),
        { headers },
      );
      D(result);
      Filter(nextFilter);
      Page(nextPage);
      ReportPage(nextReportPage);
      if (result.settings?.unknown_limit !== undefined)
        C(result.settings.unknown_limit);
    } catch (e: any) {
      M(
        e.message === "Forbidden"
          ? t("Incorrect access key.", "アクセスキーが正しくありません。")
          : (lang === "ja" ? "管理画面を読み込めませんでした。通信状態を確認してください。" : e.message),
      );
    } finally {
      locked.current = false;
      Busy(false);
    }
  };
  async function viewPhoto(id: string, type: string) {
    try {
      const r = await fetch(
        "/api/admin/photo?id=" + encodeURIComponent(id) + "&type=" + type,
        { headers },
      );
      if (!r.ok) throw Error("Photo unavailable");
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement("a");
      a.href = url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e: any) {
      M(lang === "ja" ? "操作できませんでした。通信状態と権限を確認してください。" : e.message);
    }
  }
  async function action(o: any) {
    if (locked.current) return;
    const confirmations: Record<string, [string, string]> = {
      approve: [
        "Publish this measurement under CC0?",
        "この測定値をCC0で公開しますか？",
      ],
      reject: ["Reject this submission?", "この投稿を却下しますか？"],
      withdraw: [
        "Withdraw this measurement from the public database? Previously downloaded CC0 copies remain reusable.",
        "この測定値の公開を取り消しますか？すでに取得されたCC0データは引き続き再利用できます。",
      ],
      hide_credit: [
        "Hide this contributor name?",
        "この投稿者名を非表示にしますか？",
      ],
      publish_photo: [
        "Make this part photo public for identification?",
        "部品写真を特定のため一般公開しますか？",
      ],
      staff: [
        "Apply this staff change? Existing key may be revoked.",
        "スタッフの変更を適用しますか？既存キーが無効になる場合があります。",
      ],
    };
    const message = confirmations[o.action];
    if (message && !window.confirm(t(...message))) return;
    locked.current = true;
    Busy(true);
    try {
      const result = await post("/admin/action", o, headers);
      M(
        result.token
          ? t(
              "Copy this one-time staff token and share privately: ",
              "スタッフ専用キー（今回のみ表示。安全な方法で共有）：",
            ) + result.token
          : t("Saved", "保存しました"),
      );
      locked.current = false;
      await load(false, filter, 1, 1);
    } catch (e: any) {
      M(lang === "ja" ? "操作できませんでした。通信状態と権限を確認してください。" : e.message);
    } finally {
      locked.current = false;
      Busy(false);
    }
  }
  return (
    <>
      <PageHead
        title={t("Administration", "管理画面")}
        desc={t("Authorized staff only.", "認証された運営メンバー専用。")}
      />
      {!data ? (
        <form className="panel narrow" onSubmit={(e) => { e.preventDefault(); void load(); }}>
          <p>
            {t(
              "Enter your private staff access key. It is never stored in this browser.",
              "スタッフ専用のアクセスキーを入力してください。ブラウザには保存しません。",
            )}
          </p>
          <input
            autoComplete="off"
            aria-label={t("Staff access key", "スタッフ専用キー")}
            type="password"
            value={key}
            onChange={(e) => K(e.target.value)}
          />
          <button type="submit" disabled={busy || !key}>
            {busy ? t("Connecting…", "接続中…") : t("Connect", "接続")}
          </button>
        </form>
      ) : (
        <>
          <div className="toolbar">
            <strong>{data.role}</strong>
            <button
              className="secondary"
              disabled={busy}
              onClick={() => {
                K("");
                D(null);
                M("");
                Logs([]);
                SetLogsLoaded(false);
              }}
            >
              {t("Sign out", "ログアウト")}
            </button>
            <button
              className="secondary"
              disabled={busy}
              onClick={() => load()}
            >
              {t("Refresh", "更新")}
            </button>
          </div>
          <div
            className="toolbar"
            aria-label={t("Measurement filters", "測定データの絞り込み")}
          >
            <label>
              {t("Status", "状態")}{" "}
              <select
                aria-label={t("Status","状態")}
                value={filter}
                disabled={busy}
                onChange={(e) => load(true, e.target.value, 1, reportPage)}
              >
                {[
                  ["pending", "Pending", "審査待ち"],
                  ["unidentified", "Unidentified", "未特定"],
                  ["approved", "Approved", "承認済み"],
                  ["rejected", "Rejected", "却下"],
                  ["withdrawn", "Withdrawn", "公開取り消し"],
                  ["all", "All", "すべて"],
                ].map(([v, en, ja]) => (
                  <option value={v} key={v}>
                    {t(en, ja)}
                  </option>
                ))}
              </select>
            </label>
            <button
              className="secondary"
              disabled={busy || page <= 1}
              onClick={() => load(true, filter, page - 1, reportPage)}
            >
              {t("Previous", "前へ")}
            </button>
            <span>
              {t("Page", "ページ")} {page} · {data.measurements.length}{" "}
              {t("records", "件")}
            </span>
            <button
              className="secondary"
              disabled={busy || !data.hasNext}
              onClick={() => load(true, filter, page + 1, reportPage)}
            >
              {t("Next", "次へ")}
            </button>
          </div>
          {!data.measurements.length && (
            <Empty
              message={t(
                "No measurements in this view.",
                "この条件の測定データはありません。",
              )}
            />
          )}
          {data.measurements.map((r: Row) => (
            <div className="panel review" key={r.id}>
              <h3>
                {r.part_id ?? "Unknown"} · {r.color} · {r.weight_g} g{" "}
                <small>{r.status}</small>
              </h3>
              <p>
                {r.quantity} pcs / {r.total_g} g · {r.notes}
              </p>
              {r.has_part_photo && (
                <button
                  className="secondary"
                  onClick={() => viewPhoto(r.id, "part")}
                >
                  {t("Part photo", "部品写真")}
                </button>
              )}{" "}
              {r.has_evidence && (
                <button
                  className="secondary"
                  onClick={() => viewPhoto(r.id, "evidence")}
                >
                  {t("Evidence", "測定写真")}
                </button>
              )}
              {r.status === "unidentified" &&
                r.has_part_photo &&
                !r.photo_cleared &&
                data.role !== "verifier" && (
                  <button
                    onClick={() =>
                      action({ action: "publish_photo", id: r.id })
                    }
                  >
                    {t(
                      "Clear photo for public identification",
                      "写真を確認して特定待ちに公開",
                    )}
                  </button>
                )}
              {r.status === "unidentified" && (
                <div className="toolbar">
                  <input
                    value={part[r.id] ?? ""}
                    placeholder="Part ID"
                    onChange={(e) => P({ ...part, [r.id]: e.target.value })}
                  />
                  <button
                    onClick={() =>
                      action({
                        action: "identify",
                        id: r.id,
                        part_id: part[r.id],
                      })
                    }
                  >
                    {t("Identify", "部品を特定")}
                  </button>
                  {data.proposals
                    .filter((p: Row) => p.measurement_id === r.id)
                    .map((p: Row) => (
                      <span key={p.part_id}>
                        {p.part_id}: {p.n}
                      </span>
                    ))}
                </div>
              )}
              {data.role !== "verifier" && (
                <div className="toolbar">
                  {r.status === "pending" && (
                    <button
                      onClick={() => action({ action: "approve", id: r.id })}
                    >
                      {t("Approve", "承認")}
                    </button>
                  )}
                  {["pending", "unidentified"].includes(r.status) && (
                    <button
                      className="secondary"
                      onClick={() => action({ action: "reject", id: r.id })}
                    >
                      {t("Reject", "却下")}
                    </button>
                  )}
                  {r.status === "approved" && (
                    <button
                      className="secondary"
                      onClick={() => action({ action: "withdraw", id: r.id })}
                    >
                      {t("Withdraw", "公開取り消し")}
                    </button>
                  )}
                  {r.nickname && (
                    <button
                      className="secondary"
                      onClick={() =>
                        action({ action: "hide_credit", id: r.id })
                      }
                    >
                      {t("Hide credit", "名前を非表示")}
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}
          <h2>{t("Reports", "通報")}</h2>
          <div className="toolbar">
            <button
              className="secondary"
              disabled={busy || reportPage <= 1}
              onClick={() => load(true, filter, page, reportPage - 1)}
            >
              {t("Previous reports", "前の通報")}
            </button>
            <span>
              {t("Page", "ページ")} {reportPage}
            </span>
            <button
              className="secondary"
              disabled={busy || !data.reportsHasNext}
              onClick={() => load(true, filter, page, reportPage + 1)}
            >
              {t("Next reports", "次の通報")}
            </button>
          </div>
          {!data.reports.length && (
            <p>{t("No open reports.", "未処理の通報はありません。")}</p>
          )}
          {data.reports.map((r: Row) => (
            <div className="panel" key={r.id}>
              {r.reason}{" "}
              {data.role !== "verifier" && (
                <button
                  disabled={busy}
                  onClick={() => action({ action: "close_report", id: r.id })}
                >
                  {t("Close", "完了")}
                </button>
              )}
            </div>
          ))}
          {["owner", "admin"].includes(data.role) && (
            <div className="panel">
              <h2>{t("Settings", "設定")}</h2>
              <label>
                {t("Unknown queue limit", "未特定部品の上限")}
                <input
                  type="number"
                  min="0"
                  max="500"
                  value={cap}
                  onChange={(e) => C(e.target.value)}
                />
              </label>
              <button
                onClick={() =>
                  action({
                    action: "settings",
                    key: "unknown_limit",
                    value: cap,
                  })
                }
              >
                {t("Save", "保存")}
              </button>{" "}
              <button
                className="secondary"
                onClick={() =>
                  action({
                    action: "settings",
                    key: "submissions_open",
                    value: "0",
                  })
                }
              >
                {t("Pause posts", "投稿受付を停止")}
              </button>{" "}
              <button
                className="secondary"
                onClick={() =>
                  action({
                    action: "settings",
                    key: "submissions_open",
                    value: "1",
                  })
                }
              >
                {t("Resume posts", "投稿受付を再開")}
              </button>
              <button
                className="secondary"
                onClick={() => {
                  M("");
                  api("/admin/logs", { headers })
                    .then((r) => {
                      Logs(r);
                      SetLogsLoaded(true);
                    })
                    .catch((e) => M(lang === "ja" ? "操作できませんでした。通信状態と権限を確認してください。" : e.message));
                }}
              >
                {t("Audit logs", "監査ログ")}
              </button>
              {logsLoaded && !logs.length && (
                <p>
                  {t("No audit records yet.", "監査記録はまだありません。")}
                </p>
              )}
              {logs.map((r) => (
                <p key={r.id}>
                  {r.created_at}: {r.actor} · {r.action}
                </p>
              ))}
            </div>
          )}
          {data.role === "owner" && (
            <div className="panel">
              <h2>{t("Photo storage", "写真保存")}</h2>
              <button
                onClick={() => {
                  M(t("Testing…", "接続テスト中…"));
                  post("/admin/storage-test", {}, headers)
                    .then(() =>
                      M(
                        t(
                          "Photo storage: upload, download, privacy and cleanup passed.",
                          "写真保存：アップロード・読み取り・非公開・削除を確認しました。",
                        ),
                      ),
                    )
                    .catch((e) => M(lang === "ja" ? "操作できませんでした。通信状態と権限を確認してください。" : e.message));
                }}
              >
                {t("Test photo storage", "写真保存をテスト")}
              </button>
            </div>
          )}
          {data.role === "owner" && (
            <div className="panel">
              <h2>{t("Staff", "スタッフ")}</h2>
              <label>
                {t("Email", "メールアドレス")}
                <input
                  type="email"
                  value={email}
                  onChange={(e) => E(e.target.value)}
                />
              </label>
              <select value={role} onChange={(e) => R(e.target.value)}>
                {["verifier", "moderator", "admin", "remove"].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
              <button onClick={() => action({ action: "staff", email, role })}>
                {t("Save staff", "スタッフ設定を保存")}
              </button>
            </div>
          )}
        </>
      )}
      {msg && <p className="notice">{msg}</p>}
    </>
  );
}
createRoot(document.getElementById("root")!).render(<Layout />);
