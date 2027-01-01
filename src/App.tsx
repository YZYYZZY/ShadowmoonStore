import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import raw from "../../../registry/apps.json";
import SourcesView from "./SourcesView";
import { PreferenceControls, useI18n } from "./lib/i18n";

const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

interface AppEntry {
  id: string;
  name: string;
  shortName: string;
  tagline: string;
  category: string;
  version: string;
  entry: string;
  size: number;
}

interface Installed {
  id: string;
  version: string;
  entry: string;
}

interface FeedPackage {
  id: string;
  name: string;
  summary: string;
  latest: string;
  versions: string[];
  installed: string | null;
  size: number;
  entry: string;
  sha256: string;
}

function cmpVer(a: string, b: string): number {
  const pa = a.split(/\D+/).filter(Boolean).map(Number);
  const pb = b.split(/\D+/).filter(Boolean).map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

interface Program {
  id: string;
  name: string;
  version: string;
  publisher: string;
  install_location: string;
  uninstall_string: string;
  size_kb: number;
  hive: string;
  reg_path: string;
}

interface Leftover {
  id: string;
  kind: string;
  path: string;
  size: number;
  note: string;
  hive: string;
}

interface PurgeState {
  program: Program;
  items: Leftover[];
  checked: Set<string>;
  busy: boolean;
}

const APPS = (raw as { apps: AppEntry[] }).apps;

const CATEGORY_KEYS = [
  { id: "all", key: "全部" },
  { id: "core", key: "核心" },
  { id: "file", key: "文件" },
  { id: "media", key: "媒体" },
];

function Icon({ id, size = 12 }: { id: string; size?: number }) {
  const p = {
    width: size, height: size, viewBox: "0 0 24 24", fill: "none",
    stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const,
  };
  switch (id) {
    case "zip":
      return <svg {...p}><rect x="3" y="8" width="18" height="13" rx="1" /><path d="M12 3v5M12 11v2M12 16v2" /></svg>;
    case "drop":
      return <svg {...p}><path d="M12 3v10" /><path d="m8 9.5 4 4 4-4" /><path d="M4 15v3.5A2.5 2.5 0 0 0 6.5 21h11a2.5 2.5 0 0 0 2.5-2.5V15" /></svg>;
    case "player":
      return <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5Z" /></svg>;
    case "photo":
      return <svg {...p}><rect x="3" y="4" width="18" height="16" rx="1" /><circle cx="8.5" cy="9" r="1.6" /><path d="m3.5 17.5 5-4.8 3.6 3.1 3.4-3.4 5 5.1" /></svg>;
    case "hub":
      return <svg {...p}><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /></svg>;
    default:
      return <svg {...p}><path d="M4.5 8h15l-1 11.5a1.5 1.5 0 0 1-1.5 1.4H7a1.5 1.5 0 0 1-1.5-1.4Z" /><path d="M8.5 8V6a3.5 3.5 0 0 1 7 0v2" /></svg>;
  }
}

const SearchIcon = () => (
  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
    <circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" />
  </svg>
);

const MinIcon = () => <svg width="10" height="10" viewBox="0 0 10 10" stroke="currentColor" strokeWidth={1.2}><path d="M2 5h6" /></svg>;
const MaxIcon = () => <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth={1.2}><rect x="2" y="2" width="6" height="6" /></svg>;
const CloseIcon = () => <svg width="10" height="10" viewBox="0 0 10 10" stroke="currentColor" strokeWidth={1.2}><path d="m2 2 6 6M8 2l-6 6" /></svg>;

function fmtSize(bytes: number): string {
  if (!bytes) return "—";
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

export default function App() {
  const { t, td } = useI18n();
  const [mode, setMode] = useState<"catalog" | "installed" | "sources">("catalog");
  const [query, setQuery] = useState("");
  const [focus, setFocus] = useState(false);
  const [cat, setCat] = useState("all");
  const [selectedId, setSelectedId] = useState(APPS[0]?.id ?? "");
  const [installed, setInstalled] = useState<Record<string, Installed>>({});
  const [available, setAvailable] = useState<string[]>([]);
  const [feed, setFeed] = useState<Record<string, FeedPackage>>({});
  const [chosenVersion, setChosenVersion] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; bad?: boolean } | null>(null);

  const [programs, setPrograms] = useState<Program[]>([]);
  const [selectedProgId, setSelectedProgId] = useState("");
  const [progBusy, setProgBusy] = useState<string | null>(null);
  const [confirmProgId, setConfirmProgId] = useState<string | null>(null);
  const [purge, setPurge] = useState<PurgeState | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const toastTimer = useRef<number | null>(null);

  const showToast = useCallback((msg: string, bad = false) => {
    setToast({ msg: td(msg), bad });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3800);
  }, [td]);

  const refresh = useCallback(async () => {
    if (!isTauri) return;
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const [inst, avail, feedList] = await Promise.all([
        invoke<Installed[]>("installed_apps"),
        invoke<string[]>("packages_available"),
        invoke<FeedPackage[]>("feed_packages").catch(() => [] as FeedPackage[]),
      ]);
      setInstalled(Object.fromEntries(inst.map((i) => [i.id, i])));
      setAvailable(avail);
      setFeed(Object.fromEntries(feedList.map((f) => [f.id, f])));
    } catch (err) {
      showToast(t("读取安装状态失败：{msg}", { msg: String(err) }), true);
    }
  }, [showToast]);

  const loadPrograms = useCallback(async () => {
    if (!isTauri) return;
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const list = await invoke<Program[]>("list_programs");
      setPrograms(list);
      setSelectedProgId((cur) => cur || list[0]?.id || "");
    } catch (err) {
      showToast(t("读取已安装程序失败：{msg}", { msg: String(err) }), true);
    }
  }, [showToast]);

  useEffect(() => {
    void refresh();
    void loadPrograms();
    inputRef.current?.focus();
  }, [refresh, loadPrograms]);

  useEffect(() => () => { if (toastTimer.current) window.clearTimeout(toastTimer.current); }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return APPS.filter((a) => {
      if (cat !== "all" && a.category !== cat) return false;
      if (!q) return true;
      return [a.name, a.shortName, a.tagline, t(a.tagline)].some((v) => v.toLowerCase().includes(q));
    });
  }, [query, cat, t]);

  const filteredPrograms = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return programs;
    return programs.filter((p) =>
      [p.name, p.publisher, p.version].some((v) => v.toLowerCase().includes(q))
    );
  }, [programs, query]);

  const selected = useMemo(
    () => filtered.find((a) => a.id === selectedId) ?? filtered[0] ?? null,
    [filtered, selectedId]
  );

  const selectedProg = useMemo(
    () => programs.find((p) => p.id === selectedProgId) ?? filteredPrograms[0] ?? null,
    [programs, selectedProgId, filteredPrograms]
  );

  const statusOf = (id: string) => {
    if (installed[id] || feed[id]?.installed) return "installed";
    if (feed[id] || available.includes(id)) return "available";
    return "missing";
  };

  const updateOf = (id: string): string | null => {
    const f = feed[id];
    const current = installed[id]?.version ?? f?.installed;
    if (!f || !current) return null;
    return cmpVer(f.latest, current) > 0 ? f.latest : null;
  };

  /* ---------------- 目录：安装 / 更新 / 卸载 ---------------- */
  const doInstall = async (app: AppEntry, version?: string) => {
    if (!isTauri) { showToast(t("预览模式：请用桌面外壳安装")); return; }
    setBusy(app.id);
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const pkg = feed[app.id];
      const rec = pkg
        ? await invoke<Installed>("feed_install", { id: app.id, version: version ?? pkg.latest })
        : await invoke<Installed>("install_app", { id: app.id, version: app.version, entry: app.entry });
      setInstalled((m) => ({ ...m, [app.id]: rec }));
      showToast(t("{name} {version} 安装完成", { name: app.name, version: rec.version }));
      await refresh();
    } catch (err) {
      showToast(t("安装失败：{msg}", { msg: String(err) }), true);
    } finally {
      setBusy(null);
    }
  };

  const doUpgrade = async (app: AppEntry) => {
    if (!isTauri) { showToast(t("预览模式：请用桌面外壳更新")); return; }
    setBusy(app.id);
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const rec = await invoke<Installed>("feed_install", { id: app.id, version: null });
      setInstalled((m) => ({ ...m, [app.id]: rec }));
      showToast(t("{name} 已更新到 {version}", { name: app.name, version: rec.version }));
      await refresh();
    } catch (err) {
      showToast(t("更新失败：{msg}", { msg: String(err) }), true);
    } finally {
      setBusy(null);
    }
  };

  const doUpgradeAll = async () => {
    if (!isTauri) { showToast(t("预览模式：请用桌面外壳更新")); return; }
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const list = await invoke<Installed[]>("feed_upgrade_all");
      showToast(list.length ? t("已更新 {n} 个应用", { n: list.length }) : t("已是最新版本"));
      await refresh();
    } catch (err) {
      showToast(t("批量更新失败：{msg}", { msg: String(err) }), true);
    }
  };

  const doUninstall = async (app: AppEntry) => {
    if (confirmId !== app.id) {
      setConfirmId(app.id);
      window.setTimeout(() => setConfirmId((c) => (c === app.id ? null : c)), 2600);
      return;
    }
    if (!isTauri) { showToast(t("预览模式：请用桌面外壳卸载")); return; }
    setConfirmId(null);
    setBusy(app.id);
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("uninstall_app", { id: app.id });
      setInstalled((m) => { const n = { ...m }; delete n[app.id]; return n; });
      showToast(t("{name} 已卸载", { name: app.name }));
    } catch (err) {
      showToast(t("卸载失败：{msg}", { msg: String(err) }), true);
    } finally {
      setBusy(null);
    }
  };

  const doOpen = async (app: AppEntry) => {
    if (!isTauri) { showToast(t("预览模式：请用桌面外壳打开")); return; }
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("launch_installed", { id: app.id });
    } catch (err) {
      showToast(t("启动失败：{msg}", { msg: String(err) }), true);
    }
  };

  /* ---------------- 已安装程序：卸载 ---------------- */
  const uninstallProgram = async (prog: Program) => {
    if (confirmProgId !== prog.id) {
      setConfirmProgId(prog.id);
      window.setTimeout(() => setConfirmProgId((c) => (c === prog.id ? null : c)), 2600);
      return;
    }
    setConfirmProgId(null);
    if (!isTauri) { showToast(t("预览模式：请用桌面外壳卸载")); return; }
    setProgBusy(prog.id);
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("run_uninstall", { hive: prog.hive, regPath: prog.reg_path });
      showToast(t("已启动 {name} 的卸载程序，请按提示完成", { name: prog.name }));
    } catch (err) {
      showToast(t("无法启动卸载：{msg}", { msg: String(err) }), true);
    } finally {
      setProgBusy(null);
    }
  };

  const scanProgram = async (prog: Program) => {
    if (!isTauri) { showToast(t("预览模式：请用桌面外壳扫描")); return; }
    setProgBusy(prog.id);
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const items = await invoke<Leftover[]>("scan_leftovers", {
        name: prog.name,
        installLocation: prog.install_location,
        hive: prog.hive,
        regPath: prog.reg_path,
      });
      const checked = new Set(items.filter((i) => i.kind !== "regkey").map((i) => i.id));
      setPurge({ program: prog, items, checked, busy: false });
    } catch (err) {
      showToast(t("扫描失败：{msg}", { msg: String(err) }), true);
    } finally {
      setProgBusy(null);
    }
  };

  const toggleLoot = (id: string) => {
    setPurge((prev) => {
      if (!prev) return prev;
      const next = new Set(prev.checked);
      if (next.has(id)) next.delete(id); else next.add(id);
      return { ...prev, checked: next };
    });
  };

  const doPurge = async () => {
    if (!purge) return;
    setPurge({ ...purge, busy: true });
    const items = purge.items
      .filter((i) => purge.checked.has(i.id))
      .map((i) => ({ kind: i.kind, path: i.path, hive: i.hive }));
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const res = await invoke<{ moved: number; failed: string[]; trash: string }>("purge_leftovers", { items });
      showToast(t("已移入隔离区 {n} 项{suffix}", {
        n: res.moved,
        suffix: res.failed.length ? t("，{n} 项失败", { n: res.failed.length }) : "",
      }));
      setPurge(null);
      void loadPrograms();
    } catch (err) {
      showToast(t("清理失败：{msg}", { msg: String(err) }), true);
      setPurge({ ...purge, busy: false });
    }
  };

  const openPath = async (path: string) => {
    if (!isTauri) return;
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("open_path", { path });
    } catch { /* 忽略 */ }
  };

  const winAction = async (action: "minimize" | "maximize" | "close") => {
    if (!isTauri) { showToast(t("预览模式：窗口控制仅在桌面外壳可用")); return; }
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      if (action === "minimize") await invoke("win_minimize");
      else if (action === "close") await invoke("win_close");
      else await invoke("win_toggle_maximize");
    } catch (err) {
      showToast(t("窗口操作失败：{msg}", { msg: String(err) }), true);
    }
  };

  /* ---------------- 键盘 ---------------- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault(); inputRef.current?.focus(); inputRef.current?.select(); return;
      }
      if (e.key === "Escape") {
        if (purge) { setPurge(null); return; }
        if (typing) { setQuery(""); (e.target as HTMLInputElement).blur(); }
        return;
      }
      if (typing || purge) return;
      if (mode === "sources") return;

      const list: { id: string }[] = mode === "catalog" ? filtered : filteredPrograms;
      if (list.length === 0) return;
      const curId = mode === "catalog" ? selected?.id : selectedProg?.id;
      const idx = Math.max(0, list.findIndex((x) => x.id === curId));

      if (e.key === "ArrowDown" || e.key === "ArrowRight") {
        e.preventDefault();
        const next = list[(idx + 1) % list.length].id;
        if (mode === "catalog") setSelectedId(next); else setSelectedProgId(next);
      } else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
        e.preventDefault();
        const next = list[(idx - 1 + list.length) % list.length].id;
        if (mode === "catalog") setSelectedId(next); else setSelectedProgId(next);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [filtered, filteredPrograms, selected, selectedProg, mode, purge]);

  useEffect(() => {
    const f = feed[selectedId];
    setChosenVersion(f?.latest ?? "");
  }, [selectedId, feed]);

  const installedCount = Object.keys(installed).length;
  const availableCount = APPS.filter((a) => statusOf(a.id) === "available").length;
  const updateCount = APPS.filter((a) => updateOf(a.id)).length;
  const status = selected ? statusOf(selected.id) : "missing";

  return (
    <div className="app">
      <header className="topbar"
        onMouseDown={(e) => {
          if (e.button !== 0) return;
          const el = e.target as HTMLElement;
          if (el.closest("button, input, a, select, .pref-group")) return;
          void import("@tauri-apps/api/core")
            .then(({ invoke }) => invoke("win_start_drag"))
            .catch(() => {});
        }}
        >
        <div className="brand"><i />SHADOWMOON <small>STORE</small></div>

        <label className={`search${focus ? " focus" : ""}`}>
          <SearchIcon />
          <input
            ref={inputRef}
            value={query}
            placeholder={
              mode === "catalog"
                ? t("搜索应用")
                : mode === "installed"
                ? t("搜索已安装程序")
                : t("软件源模式请用下方搜索框")
            }
            spellCheck={false}
            onChange={(e) => setQuery(e.target.value)}
            onFocus={() => setFocus(true)}
            onBlur={() => setFocus(false)}
          />
          <span style={{ fontFamily: "var(--sm-font-mono)", fontSize: 9, color: "var(--sm-fg-3)" }}>Ctrl K</span>
        </label>

        <div className="spacer" />

        <span className={`tag${availableCount > 0 ? " gold" : ""}`}>
          {mode === "catalog"
            ? updateCount > 0
              ? t("{n} 个可更新", { n: updateCount })
              : availableCount > 0 ? t("{n} 个可安装", { n: availableCount }) : t("暂无新安装包")
            : mode === "installed"
            ? t("{n} 个程序", { n: programs.length })
            : t("多源包管理")}
        </span>

        <PreferenceControls />

        <div className="win-controls">
          <button className="wc" aria-label={t("最小化")} onClick={() => void winAction("minimize")}><MinIcon /></button>
          <button className="wc" aria-label={t("最大化")} onClick={() => void winAction("maximize")}><MaxIcon /></button>
          <button className="wc close" aria-label={t("关闭")} onClick={() => void winAction("close")}><CloseIcon /></button>
        </div>
      </header>

      <div className="main">
        <nav className="cats">
          <button className={`cat${mode === "catalog" ? " on" : ""}`} onClick={() => { setMode("catalog"); setQuery(""); }}>
            {t("应用")}
          </button>
          <button className={`cat${mode === "sources" ? " on" : ""}`} onClick={() => { setMode("sources"); setQuery(""); }}>
            {t("软件源")}
          </button>
          <button className={`cat${mode === "installed" ? " on" : ""}`} onClick={() => { setMode("installed"); setQuery(""); }}>
            {t("已安装程序")} <span className="n">{programs.length}</span>
          </button>

          <div className="cats-divider" />

          {mode === "catalog" &&
            CATEGORY_KEYS.map((c) => {
              const n = c.id === "all" ? APPS.length : APPS.filter((a) => a.category === c.id).length;
              return (
                <button key={c.id} className={`cat${cat === c.id ? " on" : ""}`} onClick={() => setCat(c.id)}>
                  {t(c.key)} <span className="n">{n}</span>
                </button>
              );
            })}
          {mode === "installed" && (
            <div className="cats-note">{t("来自注册表的已安装程序，按名称排序。")}</div>
          )}
          {mode === "sources" && (
            <div className="cats-note">{t("winget / Scoop / Chocolatey。装了哪个，哪个就可选。")}</div>
          )}
        </nav>

        {mode === "sources" ? (
          <SourcesView onToast={showToast} />
        ) : (
          <>
        <div className="list">
          {mode === "catalog" ? (
            <>
              {filtered.map((app) => {
                const st = statusOf(app.id);
                return (
                  <button
                    key={app.id}
                    className={`row-item${selected?.id === app.id ? " on" : ""}`}
                    onClick={() => setSelectedId(app.id)}
                  >
                    <span className={`ico${st === "installed" ? " gold" : ""}`}><Icon id={app.id} /></span>
                    <span style={{ minWidth: 0 }}>
                      <span className="nm" style={{ display: "block" }}>{app.name}</span>
                      <span className="ds" style={{ display: "block" }}>{t(app.tagline)}</span>
                    </span>
                    <span className="ver">{installed[app.id]?.version ?? app.version}</span>
                    <span className="act">
                      <span className={`tag${st === "installed" ? " gold" : ""}`}>
                        {st === "installed" ? t("已安装") : st === "available" ? t("可安装") : t("未就绪")}
                      </span>
                    </span>
                  </button>
                );
              })}
              {filtered.length === 0 && <div className="empty">{t("没有匹配的应用")}</div>}
            </>
          ) : (
            <>
              {filteredPrograms.map((prog) => (
                <button
                  key={prog.id}
                  className={`row-item${selectedProg?.id === prog.id ? " on" : ""}`}
                  onClick={() => setSelectedProgId(prog.id)}
                >
                  <span className="ico"><Icon id="hub" /></span>
                  <span style={{ minWidth: 0 }}>
                    <span className="nm" style={{ display: "block" }}>{prog.name}</span>
                    <span className="ds" style={{ display: "block" }}>{prog.publisher || t("未知发布者")}</span>
                  </span>
                  <span className="ver">{prog.version || "—"}</span>
                  <span className="act">
                    <span className="tag">{fmtSize(prog.size_kb * 1024)}</span>
                  </span>
                </button>
              ))}
              {filteredPrograms.length === 0 && <div className="empty">{t("没有匹配的程序")}</div>}
            </>
          )}
        </div>

        <aside className="detail">
          {mode === "catalog" ? (
            selected ? (
              <>
                <div className="bigico"><Icon id={selected.id} size={18} /></div>
                <h2>{selected.name}</h2>
                <div className="meta">{installed[selected.id]?.version ?? feed[selected.id]?.installed ?? selected.version} · {selected.category}</div>

                {status === "installed" ? (
                  <>
                    {updateOf(selected.id) && (
                      <button className="btn primary block" disabled={busy === selected.id} onClick={() => void doUpgrade(selected)}>
                        {busy === selected.id ? t("更新中…") : t("升级到 {v}", { v: feed[selected.id]?.latest ?? "" })}
                      </button>
                    )}
                    <button
                      className={`btn ${updateOf(selected.id) ? "outline" : "primary"} block`}
                      style={{ marginTop: updateOf(selected.id) ? 0 : undefined }}
                      onClick={() => void doOpen(selected)}
                    >
                      {t("打开")}
                    </button>
                    <button
                      className="btn danger block"
                      style={{ marginTop: 0 }}
                      disabled={busy === selected.id}
                      onClick={() => void doUninstall(selected)}
                    >
                      {confirmId === selected.id ? t("确认卸载") : t("卸载")}
                    </button>
                  </>
                ) : status === "available" ? (
                  <>
                    {feed[selected.id] && feed[selected.id].versions.length > 1 && (
                      <select
                        className="ver-select"
                        value={chosenVersion}
                        onChange={(e) => setChosenVersion(e.target.value)}
                      >
                        {feed[selected.id].versions.map((v) => (
                          <option key={v} value={v}>{v}</option>
                        ))}
                      </select>
                    )}
                    <button
                      className="btn primary block"
                      disabled={busy === selected.id}
                      onClick={() => void doInstall(selected, chosenVersion || undefined)}
                    >
                      {busy === selected.id ? t("安装中…") : t("安装 {v}", { v: chosenVersion || feed[selected.id]?.latest || "" })}
                    </button>
                  </>
                ) : (
                  <button className="btn block" disabled>{t("暂无安装包")}</button>
                )}

                <div className="kv"><span>{t("状态")}</span><b>{status === "installed" ? t("已安装") : status === "available" ? t("可安装") : t("未就绪")}</b></div>
                <div className="kv"><span>{t("入口")}</span><b>{selected.entry}</b></div>
                {feed[selected.id] && (
                  <>
                    <div className="kv"><span>{t("最新")}</span><b>{feed[selected.id].latest}</b></div>
                    <div className="kv"><span>{t("大小")}</span><b>{fmtSize(feed[selected.id].size)}</b></div>
                    <div className="kv"><span>sha256</span><b>{feed[selected.id].sha256.slice(0, 12)}…</b></div>
                  </>
                )}
                <div className="kv"><span>{t("来源")}</span><b>{feed[selected.id] ? "feed" : `packages/${selected.id}.exe`}</b></div>
                <p className="hint">
                  {feed[selected.id]
                    ? t("来自 feed：安装前校验 sha256，版本与更新由 feed 决定。")
                    : t("安装包放在 Store 同级的 packages/ 目录，文件名与 id 一致。")}
                </p>
              </>
            ) : (
              <div className="empty">{t("选择一个应用")}</div>
            )
          ) : selectedProg ? (
            <>
              <div className="bigico"><Icon id="hub" size={18} /></div>
              <h2>{selectedProg.name}</h2>
              <div className="meta">{selectedProg.version || "—"} · {selectedProg.publisher || t("未知发布者")}</div>

              <button
                className="btn danger block"
                disabled={progBusy === selectedProg.id}
                onClick={() => void uninstallProgram(selectedProg)}
              >
                {confirmProgId === selectedProg.id ? t("确认运行卸载程序") : t("官方卸载")}
              </button>
              <button
                className="btn primary block"
                style={{ marginTop: 0 }}
                disabled={progBusy === selectedProg.id}
                onClick={() => void scanProgram(selectedProg)}
              >
                {progBusy === selectedProg.id ? t("扫描中…") : t("强力卸载")}
              </button>

              <div className="kv"><span>{t("安装位置")}</span><b title={selectedProg.install_location}>{selectedProg.install_location || "—"}</b></div>
              <div className="kv"><span>{t("占用")}</span><b>{fmtSize(selectedProg.size_kb * 1024)}</b></div>
              <div className="kv"><span>{t("注册表")}</span><b>{selectedProg.hive}</b></div>

              {selectedProg.install_location && (
                <button className="btn ghost" style={{ marginTop: 10, height: 26 }} onClick={() => void openPath(selectedProg.install_location)}>
                  {t("打开安装目录")}
                </button>
              )}

              <p className="hint">
                {t("强力卸载会先扫描安装目录、同名 AppData、注册表项与快捷方式；")}
                {t("删除前需要你逐项确认，所有内容先移入隔离区，可恢复。")}
              </p>
            </>
          ) : (
            <div className="empty">{t("选择一个程序")}</div>
          )}
        </aside>
          </>
        )}
      </div>

      <footer className="storebar">
        {mode === "catalog" ? (
          <>
            <span>{t("已安装")} <b>{installedCount}</b></span>
            <span>·</span>
            <span>{t("可安装")} <b>{availableCount}</b></span>
          </>
        ) : mode === "installed" ? (
          <>
            <span>{t("已安装程序")} <b>{programs.length}</b></span>
            <span>·</span>
            <span>{t("来自注册表")}</span>
          </>
        ) : (
          <>
            <span>{t("包管理器")}</span>
            <span>·</span>
            <span>winget / Scoop / Chocolatey</span>
          </>
        )}
        <span className="right">
          <button className="btn ghost" onClick={() => { void refresh(); void loadPrograms(); }}>{t("刷新")}</button>
          {mode === "catalog" && (
            <button
              className="btn primary"
              disabled={updateCount === 0}
              onClick={() => void doUpgradeAll()}
            >
              {updateCount > 0 ? t("全部更新 ({n})", { n: updateCount }) : t("全部更新")}
            </button>
          )}
        </span>
      </footer>

      {purge && (
        <div className="modal-mask" onClick={() => !purge.busy && setPurge(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <header className="modal-head">
              <span>{t("强力卸载 · {name}", { name: purge.program.name })}</span>
              <button className="modal-close" onClick={() => setPurge(null)} disabled={purge.busy}>×</button>
            </header>

            <div className="modal-body">
              <p className="hint" style={{ marginTop: 0 }}>
                {t("扫描到 {n} 项残留。注册表项默认不勾选；全部内容会移入隔离区，不会直接删除。", { n: purge.items.length })}
              </p>
              {purge.items.map((it) => (
                <button
                  key={it.id}
                  className={`loot${purge.checked.has(it.id) ? " on" : ""}`}
                  onClick={() => toggleLoot(it.id)}
                >
                  <span className="check" />
                  <span className="loot-main">
                    <span className="loot-path">{it.path}</span>
                    <span className="loot-note">{it.note}{it.hive ? ` · ${it.hive}` : ""}</span>
                  </span>
                  <span className="loot-size">{fmtSize(it.size)}</span>
                </button>
              ))}
              {purge.items.length === 0 && <div className="empty">{t("没有扫描到残留")}</div>}
            </div>

            <footer className="modal-foot">
              <span className="hint" style={{ margin: 0 }}>{t("已选 {n} 项", { n: purge.checked.size })}</span>
              <span style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
                <button className="btn ghost" onClick={() => setPurge(null)} disabled={purge.busy}>{t("取消")}</button>
                <button className="btn primary" disabled={purge.busy || purge.checked.size === 0} onClick={() => void doPurge()}>
                  {purge.busy ? t("处理中…") : t("移入隔离区")}
                </button>
              </span>
            </footer>
          </div>
        </div>
      )}

      {toast && (
        <div className="toast-wrap">
          <div className={`toast${toast.bad ? " bad" : ""}`}>
            <b>{toast.bad ? t("失败") : t("提示")}</b>
            <span>{toast.msg}</span>
            <button aria-label={t("关闭提示")} onClick={() => setToast(null)}>×</button>
          </div>
        </div>
      )}
    </div>
  );
}
