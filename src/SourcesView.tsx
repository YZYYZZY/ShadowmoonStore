import { useCallback, useEffect, useMemo, useState } from "react";
import { useI18n } from "./lib/i18n";

const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

interface Pkg {
  source: string;
  id: string;
  name: string;
  version: string;
  latest: string;
  installed: boolean;
}

interface SourceInfo {
  id: string;
  name: string;
  available: boolean;
  note: string;
}

const SRC_ICON: Record<string, string> = {
  winget: "W",
  scoop: "S",
  choco: "C",
};

export default function SourcesView({
  onToast,
}: {
  onToast: (msg: string, bad?: boolean) => void;
}) {
  const [sources, setSources] = useState<SourceInfo[]>([]);
  const [sourceId, setSourceId] = useState("");
  const [pkgs, setPkgs] = useState<Pkg[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [searched, setSearched] = useState(false);
  const { t } = useI18n();

  const load = useCallback(
    async (source: string, q: string) => {
      if (!source) return;
      if (!isTauri) {
        onToast(t("预览模式：请用桌面外壳访问包管理器"));
        return;
      }
      setLoading(true);
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const res = q.trim()
          ? await invoke<Pkg[]>("pkg_search", { source, query: q.trim() })
          : await invoke<Pkg[]>("pkg_list", { source });
        setPkgs(res);
        setSelectedId(res[0]?.id ?? "");
        setSearched(Boolean(q.trim()));
      } catch (err) {
        onToast(t("读取 {source} 失败：{msg}", { source, msg: String(err) }), true);
        setPkgs([]);
        setSelectedId("");
      } finally {
        setLoading(false);
      }
    },
    [onToast, t]
  );

  useEffect(() => {
    if (!isTauri) return;
    (async () => {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const list = await invoke<SourceInfo[]>("pkg_sources");
        setSources(list);
        const first = list.find((s) => s.available);
        if (first) {
          setSourceId(first.id);
          void load(first.id, "");
        }
      } catch (err) {
        onToast(t("读取包管理器失败：{msg}", { msg: String(err) }), true);
      }
    })();
  }, [load, onToast, t]);

  const selected = useMemo(
    () => pkgs.find((p) => p.id === selectedId) ?? pkgs[0] ?? null,
    [pkgs, selectedId]
  );

  const switchSource = (id: string) => {
    setSourceId(id);
    setQuery("");
    setPkgs([]);
    setSelectedId("");
    void load(id, "");
  };

  const act = async (p: Pkg, action: "install" | "uninstall" | "upgrade") => {
    if (busy) return;
    const label = action === "install" ? t("安装") : action === "uninstall" ? t("卸载") : t("升级");
    setBusy(p.id);
    onToast(t("正在{label} {name}…", { label, name: p.name }));
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke<string>("pkg_action", { source: p.source, action, id: p.id });
      onToast(t("{name} {label}完成", { name: p.name, label }));
      await load(sourceId, searched ? query : "");
    } catch (err) {
      onToast(t("{label}失败：{msg}", { label, msg: String(err) }), true);
    } finally {
      setBusy(null);
    }
  };

  const hasUpdate = (p: Pkg) => Boolean(p.latest && p.version && p.latest !== p.version);

  return (
    <>
      <div className="list">
        <div className="src-toolbar">
          <div className="src-tabs">
            {sources.map((s) => (
              <button
                key={s.id}
                className={`src-tab${sourceId === s.id ? " on" : ""}`}
                disabled={!s.available}
                title={s.note}
                onClick={() => switchSource(s.id)}
              >
                <i>{SRC_ICON[s.id] ?? "?"}</i>
                {s.name}
                {!s.available && <em>{t("未安装")}</em>}
              </button>
            ))}
          </div>

          <div className="src-search">
            <input
              value={query}
              placeholder={t("在 {source} 中搜索，回车", { source: sourceId || t("源") })}
              spellCheck={false}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void load(sourceId, query);
              }}
            />
            <button className="btn outline" onClick={() => void load(sourceId, query)}>{t("搜索")}</button>
            {searched && (
              <button
                className="btn ghost"
                onClick={() => { setQuery(""); void load(sourceId, ""); }}
              >
                {t("已安装")}
              </button>
            )}
          </div>
        </div>

        {loading && <div className="empty">{t("读取中…")}</div>}

        {!loading &&
          pkgs.map((p) => (
            <button
              key={`${p.source}-${p.id}`}
              className={`row-item${selected?.id === p.id ? " on" : ""}`}
              onClick={() => setSelectedId(p.id)}
            >
              <span className="ico"><span className="src-letter">{SRC_ICON[p.source] ?? "?"}</span></span>
              <span style={{ minWidth: 0 }}>
                <span className="nm" style={{ display: "block" }}>{p.name}</span>
                <span className="ds" style={{ display: "block" }}>{p.id}</span>
              </span>
              <span className="ver">{p.version || "—"}</span>
              <span className="act">
                {p.installed ? (
                  hasUpdate(p) ? <span className="tag gold">{t("可升级")}</span> : <span className="tag">{t("已安装")}</span>
                ) : (
                  <span className="tag">{t("未安装")}</span>
                )}
              </span>
            </button>
          ))}

        {!loading && pkgs.length === 0 && (
          <div className="empty">{searched ? t("没有搜索结果") : t("这个源暂时没有包")}</div>
        )}
      </div>

      <aside className="detail">
        {selected ? (
          <>
            <div className="bigico"><span className="src-letter big">{SRC_ICON[selected.source] ?? "?"}</span></div>
            <h2>{selected.name}</h2>
            <div className="meta">{selected.id} · {selected.source}</div>

            {selected.installed ? (
              <>
                {hasUpdate(selected) && (
                  <button
                    className="btn primary block"
                    disabled={busy === selected.id}
                    onClick={() => void act(selected, "upgrade")}
                  >
                    {busy === selected.id ? t("处理中…") : t("升级到 {v}", { v: selected.latest })}
                  </button>
                )}
                <button
                  className={`btn danger block${hasUpdate(selected) ? "" : " top"}`}
                  disabled={busy === selected.id}
                  onClick={() => void act(selected, "uninstall")}
                >
                  {busy === selected.id ? t("处理中…") : t("卸载")}
                </button>
              </>
            ) : (
              <button
                className="btn primary block"
                disabled={busy === selected.id}
                onClick={() => void act(selected, "install")}
              >
                {busy === selected.id ? t("安装中…") : t("安装")}
              </button>
            )}

            <div className="kv"><span>{t("版本")}</span><b>{selected.version || "—"}</b></div>
            <div className="kv"><span>{t("最新")}</span><b>{selected.latest || "—"}</b></div>
            <div className="kv"><span>{t("来源")}</span><b>{selected.source}</b></div>

            <p className="hint">
              {selected.source === "winget"
                ? t("winget 安装可能弹出用户协议或 UAC，请按提示完成。")
                : selected.source === "scoop"
                ? t("Scoop 为用户级安装，不需要管理员权限。")
                : t("Chocolatey 安装通常需要管理员权限。")}
            </p>
          </>
        ) : (
          <div className="empty">{t("选择一个包")}</div>
        )}
      </aside>
    </>
  );
}
