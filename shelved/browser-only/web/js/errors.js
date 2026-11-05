// Shows unexpected script errors in a red bar at the bottom of the page, so
// problems are visible instead of failing silently. Loaded first.

(function () {
  let bar = null;

  function report(text) {
    if (!document.body) {
      document.addEventListener("DOMContentLoaded", () => report(text));
      return;
    }
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "error-bar";
      bar.setAttribute("role", "alert");
      bar.title = "Click to dismiss";
      bar.addEventListener("click", () => { bar.remove(); bar = null; });
      document.body.append(bar);
    }
    const line = document.createElement("div");
    line.textContent = "Problem: " + text;
    bar.append(line);
  }

  window.addEventListener("error", (ev) => {
    const where = ev.filename ? ` (${ev.filename.split("/").pop()}:${ev.lineno})` : "";
    report((ev.message || "script error") + where);
  });
  window.addEventListener("unhandledrejection", (ev) => {
    const r = ev.reason;
    report((r && r.message) || String(r));
  });

  window.SS = window.SS || {};
  window.SS.reportProblem = report;
})();
