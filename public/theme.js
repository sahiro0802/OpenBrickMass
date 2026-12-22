// Resolve the theme before first paint (no flash of the wrong mode).
// Choice is light / dark / system (default); system follows the OS.
// External file because the site CSP (script-src 'self') blocks inline.
(function () {
  var mode = "system";
  try {
    var saved = localStorage.getItem("obm-theme");
    if (saved === "light" || saved === "dark" || saved === "system")
      mode = saved;
  } catch (e) {}
  var dark =
    mode === "dark" ||
    (mode === "system" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches);
  var theme = dark ? "dark" : "light";
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.themeMode = mode;
  document.documentElement.style.colorScheme = theme;
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", dark ? "#0f110f" : "#f6f6f2");
})();
