/**
 * dsh-plugin-sysmon — Client half
 *
 * Renders a compact system chip in the `conversation.composer.dock` slot:
 * CPU% + memory%, with disk / load / uptime in the tooltip. Polls
 * `/dsh-sysmon` every 5s; click to refresh.
 */
window.__ModuleLoader__.load({
  id: "dsh-plugin-sysmon",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
    let react = require("react");

    const NS = "sysmon";
    const ROUTE_PATH = "/dsh-sysmon";
    const POLL_MS = 5000;
    const inject = ["slots", "timer", "locale"];

    // composer.dock 的多个状态 chip 横向排列（与 balance/usage 插件共享）：
    // InputBar 根容器改 row+wrap，card 独占一行，footer 的 chip 横排成一条。
    if (typeof document !== "undefined" && document.querySelector("style[data-dsh-composer-row]") === null) {
      const tag = document.createElement("style");
      tag.dataset.plugin = "dsh-plugin-sysmon";
      tag.dataset.dshComposerRow = "";
      tag.textContent =
        "div:has(> [data-composer-card]){flex-direction:row!important;flex-wrap:wrap!important;justify-content:center;align-items:center}" +
        "[data-composer-card]{flex:1 1 100%!important}";
      document.head.appendChild(tag);
    }

    const zh = {
      label: "系统",
      loading: "系统信息加载中…",
      error: "加载失败",
      cpu: "CPU",
      memory: "内存",
      disk: "磁盘",
      load: "负载",
      uptime: "运行时间",
      cores: "核",
    };
    const en = {
      label: "Sys",
      loading: "Loading system info…",
      error: "Failed to load",
      cpu: "CPU",
      memory: "Mem",
      disk: "Disk",
      load: "Load",
      uptime: "Uptime",
      cores: "cores",
    };

    const wrapStyle = {
      display: "inline-flex",
      alignItems: "center",
      gap: 4,
      fontSize: 12,
      lineHeight: 1,
      color: "var(--dsw-alias-label-secondary)",
      whiteSpace: "nowrap",
      userSelect: "none",
    };
    const chipStyle = {
      background: "transparent",
      border: 0,
      padding: 0,
      margin: 0,
      font: "inherit",
      color: "inherit",
      cursor: "pointer",
      display: "inline-flex",
      alignItems: "center",
      gap: 4,
    };
    const warnStyle = { color: "var(--dsw-alias-state-warn-primary)", fontWeight: 600 };
    const errStyle = { color: "var(--dsw-alias-state-error-primary)" };

    function pct(v) { return Math.round((typeof v === "number" && Number.isFinite(v) ? v : 0)) + "%"; }
    function bytes(v) {
      const n = typeof v === "number" && Number.isFinite(v) ? v : 0;
      if (n >= 1073741824) return (n / 1073741824).toFixed(1) + " GB";
      if (n >= 1048576) return (n / 1048576).toFixed(0) + " MB";
      return (n / 1024).toFixed(0) + " KB";
    }
    function uptime(sec) {
      const s = typeof sec === "number" && Number.isFinite(sec) ? sec : 0;
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      return h > 0 ? h + "h " + m + "m" : m + "m";
    }
    function routeUrl() {
      const origin = typeof location !== "undefined" && location.origin && location.origin !== "null" ? location.origin : "";
      return origin + ROUTE_PATH;
    }
    async function fetchMetrics() {
      const response = await fetch(routeUrl(), { cache: "no-store" });
      return response.json();
    }

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), "sysmon: dictionaries");
      const t = typeof ctx.locale.bind === "function" ? ctx.locale.bind(NS) : ((key) => (zh[key] ?? key));

      function SysView(props) {
        const tt = props && typeof props.t === "function" ? props.t : t;
        const [state, setState] = react.useState({ phase: "loading", data: null, error: null });

        react.useEffect(() => {
          let alive = true;
          const refresh = async () => {
            try {
              const res = await fetchMetrics();
              if (!alive) return;
              if (res && res.ok === true) setState({ phase: "ready", data: res, error: null });
              else setState({ phase: "error", data: null, error: (res && res.error) || tt("error") });
            } catch (err) {
              if (!alive) return;
              setState({ phase: "error", data: null, error: String(err && err.message || err) });
            }
          };
          refresh();
          const stop = ctx.interval(refresh, POLL_MS);
          return () => { alive = false; stop(); };
        }, []);

        const onClick = () => {
          setState({ phase: "loading", data: state.data, error: null });
          fetchMetrics().then((res) => {
            if (res && res.ok === true) setState({ phase: "ready", data: res, error: null });
            else setState({ phase: "error", data: null, error: (res && res.error) || tt("error") });
          }).catch((err) => {
            setState({ phase: "error", data: null, error: String(err && err.message || err) });
          });
        };

        let inner;
        let title = "";
        if (state.phase === "loading" && state.data === null) {
          title = tt("loading");
          inner = react.createElement("span", null, "DS " + tt("loading"));
        } else if (state.phase === "ready" && state.data !== null) {
          const d = state.data;
          const lines = [
            tt("cpu") + " " + pct(d.cpu.percent) + " (" + d.cpu.cores + " " + tt("cores") + ")",
            tt("memory") + " " + pct(d.memory.percent) + " (" + bytes(d.memory.freeBytes) + " / " + bytes(d.memory.totalBytes) + ")",
          ];
          if (d.disk) lines.push(tt("disk") + " " + bytes(d.disk.usedBytes) + " / " + bytes(d.disk.totalBytes));
          if (d.cpu.loadavg && d.cpu.loadavg.length > 0) lines.push(tt("load") + " " + d.cpu.loadavg.join(" / "));
          lines.push(tt("uptime") + " " + uptime(d.uptimeSeconds));
          title = lines.join("\n");
          const cpuHigh = d.cpu.percent >= 80;
          inner = react.createElement("span", { style: cpuHigh ? warnStyle : undefined },
            react.createElement("span", null, tt("cpu") + " "),
            react.createElement("span", { style: { color: "var(--dsw-alias-label-primary)", fontWeight: 500 } }, pct(d.cpu.percent)),
            react.createElement("span", null, " · " + tt("memory") + " " + pct(d.memory.percent))
          );
        } else {
          title = state.error || tt("error");
          inner = react.createElement("span", { style: errStyle }, "DS --");
        }

        return react.createElement("div", { style: wrapStyle },
          react.createElement("button", { type: "button", style: chipStyle, title: title, onClick: onClick },
            react.createElement("span", { style: { opacity: 0.85 } }, "DS"),
            inner
          )
        );
      }

      ctx.slots.inject("conversation.composer.dock", () => ctx.slots.register({
        name: "conversation.composer.dock",
        id: "ds-sysmon",
        order: 3,
        locale: NS,
        label: () => "DS " + t("label"),
      }, SysView));
    }

    exports.apply = apply;
    exports.inject = inject;
    return module.exports;
  }
});
