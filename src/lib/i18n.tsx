import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  BACKEND_EN,
  COMMON_EN,
  getPrefs,
  localeTag,
  setLocale,
  setTheme,
  subscribe,
  translate,
  translateDynamic,
  type Dict,
  type ThemeMode,
  type Vars,
} from "../../../../packages/i18n/prefs";

/** Store 专属文案：key 为中文原文，value 为英文。 */
const STORE_EN: Dict = {
  // 顶栏与侧栏
  "搜索应用": "Search apps",
  "搜索已安装程序": "Search installed programs",
  "软件源模式请用下方搜索框": "Use the search box below in Sources mode",
  "{n} 个可更新": "{n} updates available",
  "{n} 个可安装": "{n} available to install",
  "暂无新安装包": "No new packages",
  "{n} 个程序": "{n} programs",
  "多源包管理": "Multi-source packages",
  "软件源": "Sources",
  "已安装程序": "Installed programs",
  "来自注册表的已安装程序，按名称排序。": "Installed programs from the registry, sorted by name.",
  "winget / Scoop / Chocolatey。装了哪个，哪个就可选。":
    "winget / Scoop / Chocolatey. Only the ones you have are selectable.",

  // 目录与详情
  "升级到 {v}": "Upgrade to {v}",
  "安装 {v}": "Install {v}",
  "暂无安装包": "No installer available",
  "来自 feed：安装前校验 sha256，版本与更新由 feed 决定。":
    "From feed: sha256 is verified before install; versions and updates come from the feed.",
  "安装包放在 Store 同级的 packages/ 目录，文件名与 id 一致。":
    "Installers live in packages/ next to Store, named after the app id.",
  "打开安装目录": "Open install folder",
  "强力卸载会先扫描安装目录、同名 AppData、注册表项与快捷方式；":
    "Force uninstall scans the install folder, matching AppData entries, registry keys and shortcuts.",
  "删除前需要你逐项确认，所有内容先移入隔离区，可恢复。":
    "You confirm each item before removal; everything is moved to quarantine and can be restored.",

  // 状态栏与弹窗
  "来自注册表": "From registry",
  "包管理器": "Package managers",
  "全部更新 ({n})": "Update all ({n})",
  "强力卸载 · {name}": "Force uninstall · {name}",
  "扫描到 {n} 项残留。注册表项默认不勾选；全部内容会移入隔离区，不会直接删除。":
    "Found {n} leftovers. Registry keys are unchecked by default; everything is moved to quarantine, never deleted outright.",
  "已选 {n} 项": "{n} selected",

  // 操作反馈
  "{name} {version} 安装完成": "{name} {version} installed",
  "{name} 已更新到 {version}": "{name} updated to {version}",
  "已更新 {n} 个应用": "Updated {n} apps",
  "已是最新版本": "Everything is up to date",
  "{name} 已卸载": "{name} uninstalled",
  "已启动 {name} 的卸载程序，请按提示完成": "Started the uninstaller for {name} · follow its prompts",
  "已移入隔离区 {n} 项{suffix}": "Moved {n} items to quarantine{suffix}",
  "，{n} 项失败": ", {n} failed",

  // 软件源视图
  "在 {source} 中搜索，回车": "Search in {source}, press Enter",
  "源": "source",
  "这个源暂时没有包": "No packages in this source",
  "正在{label} {name}…": "{label} {name}…",
  "{name} {label}完成": "{name} {label} finished",
  "{label}失败：{msg}": "{label} failed: {msg}",
  "winget 安装可能弹出用户协议或 UAC，请按提示完成。":
    "winget may show a license prompt or UAC dialog — follow the prompts.",
  "Scoop 为用户级安装，不需要管理员权限。": "Scoop installs per-user and needs no administrator rights.",
  "Chocolatey 安装通常需要管理员权限。": "Chocolatey usually needs administrator rights.",
};

const EN: Dict = { ...COMMON_EN, ...STORE_EN };

export function useI18n() {
  const prefs = useSyncExternalStore(subscribe, getPrefs, getPrefs);
  const t = useCallback((zh: string, vars?: Vars) => translate(zh, vars, prefs.locale, EN), [prefs.locale]);
  const td = useCallback((text: string) => translateDynamic(text, prefs.locale, BACKEND_EN), [prefs.locale]);
  return { ...prefs, t, td, tag: localeTag(prefs.locale) };
}

/* ---------------- 偏好控件 ---------------- */

const NEXT_THEME: Record<ThemeMode, ThemeMode> = {
  dark: "light",
  light: "system",
  system: "dark",
};

function MoonIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />
    </svg>
  );
}

function SunIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </svg>
  );
}

function SystemIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <rect x="3" y="4" width="18" height="13" rx="1" />
      <path d="M8 21h8M12 17v4" />
    </svg>
  );
}

function SlidersIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
      <circle cx="15" cy="7" r="2" />
      <circle cx="9" cy="17" r="2" />
    </svg>
  );
}

/** 外观 / 语言分段选择器，可内联或作为浮层。 */
export function PreferencePanel({ variant = "inline" }: { variant?: "inline" | "popover" }) {
  const { theme, locale, t } = useI18n();
  const themes: ThemeMode[] = ["dark", "light", "system"];
  return (
    <div className={variant === "popover" ? "pref-pop" : "pref-inline"}>
      <div className="pref-section">
        <span className="grow">{t("外观")}</span>
        <div className="pref-seg">
          {themes.map((m) => (
            <button key={m} className={theme === m ? "on" : ""} onClick={() => setTheme(m)}>
              {m === "dark" ? t("黑夜") : m === "light" ? t("白昼") : t("跟随系统")}
            </button>
          ))}
        </div>
      </div>
      <div className="pref-section">
        <span className="grow">{t("语言")}</span>
        <div className="pref-seg">
          <button className={locale === "zh" ? "on" : ""} onClick={() => setLocale("zh")}>中文</button>
          <button className={locale === "en" ? "on" : ""} onClick={() => setLocale("en")}>English</button>
        </div>
      </div>
    </div>
  );
}

/** 顶栏紧凑入口：主题循环切换、语言切换、展开完整选择器。 */
export function PreferenceControls() {
  const { theme, locale, t } = useI18n();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const label =
    theme === "dark" ? t("外观：黑夜") : theme === "light" ? t("外观：白昼") : t("外观：跟随系统");

  return (
    <div className="pref-group" ref={ref}>
      <button className="pref-btn" title={label} aria-label={label} onClick={() => setTheme(NEXT_THEME[theme])}>
        {theme === "dark" ? <MoonIcon /> : theme === "light" ? <SunIcon /> : <SystemIcon />}
      </button>
      <button
        className="pref-btn mono"
        title={t("切换语言")}
        aria-label={t("切换语言")}
        onClick={() => setLocale(locale === "zh" ? "en" : "zh")}
      >
        {locale === "zh" ? "中" : "EN"}
      </button>
      <button
        className="pref-btn"
        title={t("外观")}
        aria-label={t("外观")}
        onClick={() => setOpen((v) => !v)}
      >
        <SlidersIcon />
      </button>
      {open && <PreferencePanel variant="popover" />}
    </div>
  );
}
