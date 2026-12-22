// Applies the saved theme before the first paint (an external file, so the strict CSP needs no inline script).
try {
  var t = localStorage.getItem("pipeline-ai-theme");
  if (t !== "light" && t !== "dark") t = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  document.documentElement.dataset.theme = t;
} catch { /* storage blocked */ }
