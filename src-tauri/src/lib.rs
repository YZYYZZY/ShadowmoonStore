use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use shadowmoon_pkgcore as pkg;
use tauri::Window;
use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
use winreg::RegKey;

#[derive(Serialize, Deserialize, Clone)]
struct Installed {
    id: String,
    version: String,
    entry: String,
}

fn install_root() -> PathBuf {
    let base = std::env::var("LOCALAPPDATA").unwrap_or_else(|_| ".".into());
    PathBuf::from(base).join("Shadowmoon").join("apps")
}

/// 安装包目录：Store 可执行文件同级的 packages/
fn packages_dir() -> PathBuf {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.join("packages")))
        .unwrap_or_else(|| PathBuf::from("packages"))
}

#[tauri::command]
fn packages_available() -> Vec<String> {
    let mut out = Vec::new();
    if let Ok(rd) = fs::read_dir(packages_dir()) {
        for entry in rd.flatten() {
            let path = entry.path();
            if path
                .extension()
                .map(|e| e.eq_ignore_ascii_case("exe"))
                .unwrap_or(false)
            {
                if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
                    out.push(stem.to_string());
                }
            }
        }
    }
    out.sort();
    out
}

#[tauri::command]
fn installed_apps() -> Vec<Installed> {
    let mut out = Vec::new();
    if let Ok(rd) = fs::read_dir(install_root()) {
        for entry in rd.flatten() {
            let state = entry.path().join("state.json");
            if let Ok(txt) = fs::read_to_string(state) {
                if let Ok(rec) = serde_json::from_str::<Installed>(&txt) {
                    out.push(rec);
                }
            }
        }
    }
    out
}

#[tauri::command]
fn install_app(id: String, version: String, entry: String) -> Result<Installed, String> {
    let src = packages_dir().join(format!("{}.exe", id));
    if !src.exists() {
        return Err(format!("未找到安装包 packages/{}.exe", id));
    }

    let dest_dir = install_root().join(&id);
    fs::create_dir_all(&dest_dir).map_err(|e| e.to_string())?;

    let dest = dest_dir.join(&entry);
    fs::copy(&src, &dest).map_err(|e| format!("复制失败：{}", e))?;

    let rec = Installed {
        id: id.clone(),
        version,
        entry,
    };
    let json = serde_json::to_string_pretty(&rec).map_err(|e| e.to_string())?;
    fs::write(dest_dir.join("state.json"), json).map_err(|e| e.to_string())?;

    Ok(rec)
}

#[tauri::command]
fn uninstall_app(id: String) -> Result<(), String> {
    let dir = install_root().join(&id);
    if dir.exists() {
        fs::remove_dir_all(&dir).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn launch_installed(id: String) -> Result<(), String> {
    let dir = install_root().join(&id);
    let txt = fs::read_to_string(dir.join("state.json")).map_err(|_| format!("{} 未安装", id))?;
    let rec: Installed = serde_json::from_str(&txt).map_err(|e| e.to_string())?;

    let exe = dir.join(&rec.entry);
    if !exe.exists() {
        return Err(format!("找不到 {}", exe.display()));
    }

    Command::new(&exe)
        .current_dir(&dir)
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/* ---------------- 窗口控制 ---------------- */
#[tauri::command]
fn win_minimize(window: Window) -> Result<(), String> {
    window.minimize().map_err(|e| e.to_string())
}

#[tauri::command]
fn win_toggle_maximize(window: Window) -> Result<bool, String> {
    let maximized = window.is_maximized().map_err(|e| e.to_string())?;
    if maximized {
        window.unmaximize().map_err(|e| e.to_string())?;
        Ok(false)
    } else {
        window.maximize().map_err(|e| e.to_string())?;
        Ok(true)
    }
}

#[tauri::command]
fn win_close(window: Window) -> Result<(), String> {
    window.close().map_err(|e| e.to_string())
}

/// 主动开始拖动。
///
/// 为什么不让前端靠 `data-tauri-drag-region`：Tauri v2 只认「点中的那个元素本身」，
/// 顶栏的 brand 里盖着 <i> 和 <small>，点上去 target 是子元素，属性就不生效了。
/// 直接调 startDragging 才是可靠的。
#[tauri::command]
fn win_start_drag(window: Window) -> Result<(), String> {
    window.start_dragging().map_err(|e| e.to_string())
}

/* ================= 已安装程序（注册表） ================= */

const UNINSTALL_ROOTS: [(&str, &str); 3] = [
    ("HKLM", r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall"),
    ("HKLM", r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall"),
    ("HKCU", r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall"),
];

#[derive(Serialize, Clone)]
struct Program {
    id: String,
    name: String,
    version: String,
    publisher: String,
    install_location: String,
    uninstall_string: String,
    size_kb: u64,
    hive: String,
    reg_path: String,
}

fn reg_string(key: &RegKey, name: &str) -> String {
    key.get_value::<String, _>(name).unwrap_or_default()
}

#[tauri::command]
fn list_programs() -> Vec<Program> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();

    for (hive, base) in UNINSTALL_ROOTS {
        let root = if hive == "HKLM" { HKEY_LOCAL_MACHINE } else { HKEY_CURRENT_USER };
        let Ok(key) = RegKey::predef(root).open_subkey(base) else { continue };

        for sub_name in key.enum_keys().flatten() {
            let Ok(sub) = key.open_subkey(&sub_name) else { continue };

            let name = reg_string(&sub, "DisplayName");
            if name.trim().is_empty() {
                continue;
            }
            if sub.get_value::<u32, _>("SystemComponent").unwrap_or(0) == 1 {
                continue;
            }
            if !reg_string(&sub, "ParentKeyName").is_empty() {
                continue;
            }

            let id = format!("{}::{}", hive, sub_name);
            if !seen.insert(id.clone()) {
                continue;
            }

            out.push(Program {
                id,
                name: name.trim().to_string(),
                version: reg_string(&sub, "DisplayVersion"),
                publisher: reg_string(&sub, "Publisher"),
                install_location: reg_string(&sub, "InstallLocation"),
                uninstall_string: reg_string(&sub, "UninstallString"),
                size_kb: sub.get_value::<u32, _>("EstimatedSize").unwrap_or(0) as u64,
                hive: hive.to_string(),
                reg_path: format!("{}\\{}", base, sub_name),
            });
        }
    }

    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    out
}

#[tauri::command]
fn run_uninstall(hive: String, reg_path: String) -> Result<(), String> {
    let root = if hive == "HKLM" { HKEY_LOCAL_MACHINE } else { HKEY_CURRENT_USER };
    let key = RegKey::predef(root)
        .open_subkey(&reg_path)
        .map_err(|e| e.to_string())?;

    let cmd: String = key
        .get_value("UninstallString")
        .map_err(|_| "该程序没有提供卸载命令".to_string())?;

    if cmd.trim().is_empty() {
        return Err("该程序没有提供卸载命令".into());
    }

    Command::new("cmd")
        .args(["/C", cmd.trim()])
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/* ================= 强力卸载：扫描残留 ================= */

#[derive(Serialize)]
struct Leftover {
    id: String,
    kind: String,
    path: String,
    size: u64,
    note: String,
    hive: String,
}

fn dir_size(path: &Path) -> u64 {
    let mut total = 0u64;
    if let Ok(rd) = fs::read_dir(path) {
        for entry in rd.flatten() {
            let p = entry.path();
            if p.is_dir() {
                total += dir_size(&p);
            } else if let Ok(meta) = entry.metadata() {
                total += meta.len();
            }
        }
    }
    total
}

fn collect_shortcuts(root: &Path, needle: &str, out: &mut Vec<PathBuf>, depth: usize) {
    if depth > 3 || out.len() >= 10 {
        return;
    }
    let Ok(rd) = fs::read_dir(root) else { return };
    for entry in rd.flatten() {
        let p = entry.path();
        if p.is_dir() {
            collect_shortcuts(&p, needle, out, depth + 1);
        } else if p.extension().map(|e| e.eq_ignore_ascii_case("lnk")).unwrap_or(false) {
            if let Some(stem) = p.file_stem().and_then(|s| s.to_str()) {
                if stem.to_lowercase().contains(needle) {
                    out.push(p);
                    if out.len() >= 10 {
                        return;
                    }
                }
            }
        }
    }
}

fn reg_exists(hive: &str, path: &str) -> bool {
    let root = if hive == "HKLM" { HKEY_LOCAL_MACHINE } else { HKEY_CURRENT_USER };
    RegKey::predef(root).open_subkey(path).is_ok()
}

#[tauri::command]
fn scan_leftovers(
    name: String,
    install_location: String,
    hive: String,
    reg_path: String,
) -> Vec<Leftover> {
    let mut out: Vec<Leftover> = Vec::new();
    let mut seq = 0usize;
    let mut seen: HashSet<String> = HashSet::new();
    let mut push = |kind: &str, path: String, size: u64, note: &str, hive: &str| {
        if !seen.insert(path.to_lowercase()) {
            return;
        }
        seq += 1;
        out.push(Leftover {
            id: format!("{}-{}", kind, seq),
            kind: kind.to_string(),
            path,
            size,
            note: note.to_string(),
            hive: hive.to_string(),
        });
    };

    // 1. 安装目录
    let loc = install_location.trim().trim_matches('"').trim_end_matches('\\');
    if !loc.is_empty() {
        let p = PathBuf::from(loc);
        if p.is_dir() {
            let size = dir_size(&p);
            push("dir", p.display().to_string(), size, "安装目录", "");
        }
    }

    // 2. 同名 AppData 目录（只做精确同名，避免误伤）
    let needle = name.to_lowercase();
    for env_key in ["LOCALAPPDATA", "APPDATA"] {
        if let Ok(base) = std::env::var(env_key) {
            let mut candidates = vec![name.clone()];
            let compact = name.replace(' ', "");
            if compact != name {
                candidates.push(compact);
            }
            for cand in candidates {
                let p = Path::new(&base).join(&cand);
                if p.is_dir() {
                    let size = dir_size(&p);
                    push("dir", p.display().to_string(), size, "用户数据", "");
                }
            }
        }
    }

    // 3. 注册表：卸载项本身 + 同名 Software 项
    if reg_exists(&hive, &reg_path) {
        push("regkey", reg_path.clone(), 0, "卸载注册表项", &hive);
    }
    if !name.contains('\\') {
        let checks = [
            ("HKCU", format!(r"Software\{}", name)),
            ("HKLM", format!(r"SOFTWARE\{}", name)),
            ("HKLM", format!(r"SOFTWARE\WOW6432Node\{}", name)),
        ];
        for (h, path) in checks {
            if reg_exists(h, &path) {
                push("regkey", path, 0, "软件注册表项", h);
            }
        }
    }

    // 4. 快捷方式
    let mut links: Vec<PathBuf> = Vec::new();
    if let Ok(user) = std::env::var("USERPROFILE") {
        collect_shortcuts(&Path::new(&user).join("Desktop"), &needle, &mut links, 0);
    }
    if let Ok(public) = std::env::var("PUBLIC") {
        collect_shortcuts(&Path::new(&public).join("Desktop"), &needle, &mut links, 0);
    }
    if let Ok(appdata) = std::env::var("APPDATA") {
        collect_shortcuts(
            &Path::new(&appdata).join(r"Microsoft\Windows\Start Menu\Programs"),
            &needle,
            &mut links,
            0,
        );
    }
    if let Ok(programdata) = std::env::var("ProgramData") {
        collect_shortcuts(
            &Path::new(&programdata).join(r"Microsoft\Windows\Start Menu\Programs"),
            &needle,
            &mut links,
            0,
        );
    }
    for link in links {
        let size = fs::metadata(&link).map(|m| m.len()).unwrap_or(0);
        push("file", link.display().to_string(), size, "快捷方式", "");
    }

    out
}

/* ================= 强力卸载：移入隔离区 ================= */

#[derive(Deserialize)]
struct PurgeItem {
    kind: String,
    path: String,
    hive: String,
}

#[derive(Serialize)]
struct PurgeResult {
    moved: u32,
    failed: Vec<String>,
    trash: String,
}

fn is_safe_path(path: &Path) -> bool {
    if !path.exists() {
        return false;
    }
    let s = path.to_string_lossy().replace('/', "\\").to_lowercase();
    let trimmed = s.trim_end_matches('\\');
    let forbidden = [
        "c:", "c:\\windows", "c:\\program files", "c:\\program files (x86)",
        "c:\\users", "c:\\programdata", "c:\\windows\\system32",
    ];
    if forbidden.contains(&trimmed) || trimmed.starts_with("c:\\windows\\") {
        return false;
    }
    path.components().count() >= 3
}

#[tauri::command]
fn purge_leftovers(items: Vec<PurgeItem>) -> Result<PurgeResult, String> {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);

    let base = std::env::var("LOCALAPPDATA").unwrap_or_else(|_| ".".into());
    let trash = PathBuf::from(base)
        .join("Shadowmoon")
        .join("trash")
        .join(stamp.to_string());
    fs::create_dir_all(trash.join("files")).map_err(|e| e.to_string())?;
    fs::create_dir_all(trash.join("registry")).map_err(|e| e.to_string())?;

    let mut moved = 0u32;
    let mut failed: Vec<String> = Vec::new();
    let mut seq = 0usize;

    for item in items {
        seq += 1;
        if item.kind == "regkey" {
            let root = if item.hive == "HKLM" { HKEY_LOCAL_MACHINE } else { HKEY_CURRENT_USER };
            let full = format!("{}\\{}", item.hive, item.path);
            let file = trash.join("registry").join(format!("{}.reg", seq));
            let file_str = file.to_string_lossy().to_string();

            let export = Command::new("reg")
                .args(["export", &full, &file_str, "/y"])
                .output();

            if !matches!(export, Ok(o) if o.status.success()) {
                failed.push(format!("{}（导出失败）", full));
                continue;
            }

            if RegKey::predef(root).delete_subkey_all(&item.path).is_err() {
                failed.push(format!("{}（删除失败，可能需要管理员权限）", full));
            } else {
                moved += 1;
            }
            continue;
        }

        let src = PathBuf::from(&item.path);
        if !is_safe_path(&src) {
            failed.push(format!("{}（路径不安全或不存在）", item.path));
            continue;
        }

        let file_name = src
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("item");
        let dest = trash.join("files").join(format!("{}-{}", seq, file_name));

        if fs::rename(&src, &dest).is_ok() {
            moved += 1;
        } else {
            failed.push(format!("{}（移动失败）", item.path));
        }
    }

    Ok(PurgeResult {
        moved,
        failed,
        trash: trash.display().to_string(),
    })
}

#[tauri::command]
fn open_path(path: String) {
    let _ = Command::new("explorer").arg(path).spawn();
}

/* ================= 多源包管理 ================= */

#[derive(Serialize, Clone)]
struct Pkg {
    source: String,
    id: String,
    name: String,
    version: String,
    latest: String,
    installed: bool,
}

#[derive(Serialize)]
struct SourceInfo {
    id: String,
    name: String,
    available: bool,
    note: String,
}

fn cmd_exists(name: &str) -> bool {
    Command::new("cmd")
        .args(["/C", &format!("where {} >nul 2>nul", name)])
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

fn decode(bytes: &[u8]) -> String {
    match std::str::from_utf8(bytes) {
        Ok(s) => s.to_string(),
        Err(_) => {
            let (cow, _, _) = encoding_rs::GBK.decode(bytes);
            cow.to_string()
        }
    }
}

fn run_cmd(program: &str, args: &[&str]) -> Result<String, String> {
    let out = Command::new(program)
        .args(args)
        .output()
        .map_err(|e| format!("{}: {}", program, e))?;

    let stdout = decode(&out.stdout);
    if !out.status.success() {
        let stderr = decode(&out.stderr);
        let msg = if stderr.trim().is_empty() { stdout } else { stderr };
        return Err(msg.trim().to_string());
    }
    Ok(stdout)
}

/// 按“2 个以上连续空格”切列，保留名称里的单个空格。
fn split_cols(line: &str) -> Vec<String> {
    let mut cols: Vec<String> = Vec::new();
    let mut cur = String::new();
    let mut spaces = 0usize;

    for ch in line.chars() {
        if ch == ' ' {
            spaces += 1;
        } else {
            if spaces >= 2 {
                if !cur.trim().is_empty() {
                    cols.push(cur.trim().to_string());
                }
                cur.clear();
            } else if spaces == 1 {
                cur.push(' ');
            }
            spaces = 0;
            cur.push(ch);
        }
    }

    if !cur.trim().is_empty() {
        cols.push(cur.trim().to_string());
    }
    cols
}

fn parse_table(out: &str) -> Vec<Vec<String>> {
    let mut rows = Vec::new();
    let mut started = false;
    for line in out.lines() {
        let t = line.trim_end();
        if !started {
            if t.starts_with('-') && t.len() >= 3 {
                started = true;
            }
            continue;
        }
        if t.trim().is_empty() {
            continue;
        }
        let cols = split_cols(t);
        if cols.len() >= 3 {
            rows.push(cols);
        }
    }
    rows
}

fn winget_list() -> Result<Vec<Pkg>, String> {
    let out = run_cmd(
        "winget",
        &["list", "--accept-source-agreements", "--disable-interactivity"],
    )?;

    let mut rows: Vec<Pkg> = parse_table(&out)
        .into_iter()
        .filter_map(|cols| {
            if cols.len() < 4 || cols.last()?.as_str() != "winget" {
                return None;
            }
            Some(Pkg {
                source: "winget".into(),
                name: cols.first()?.clone(),
                id: cols.get(1)?.clone(),
                version: cols.get(2).cloned().unwrap_or_default(),
                latest: if cols.len() >= 5 {
                    cols.get(3).cloned().unwrap_or_default()
                } else {
                    String::new()
                },
                installed: true,
            })
        })
        .collect();

    let mut seen = HashSet::new();
    rows.retain(|p| seen.insert(format!("{}|{}", p.id, p.version)));
    Ok(rows)
}

fn winget_search(query: &str) -> Result<Vec<Pkg>, String> {
    let out = run_cmd(
        "winget",
        &[
            "search",
            "--query",
            query,
            "--accept-source-agreements",
            "--disable-interactivity",
        ],
    )?;

    let mut rows: Vec<Pkg> = parse_table(&out)
        .into_iter()
        .filter_map(|cols| {
            if cols.len() < 4 || cols.last()?.as_str() != "winget" {
                return None;
            }
            Some(Pkg {
                source: "winget".into(),
                name: cols.first()?.clone(),
                id: cols.get(1)?.clone(),
                version: cols.get(2).cloned().unwrap_or_default(),
                latest: cols.get(2).cloned().unwrap_or_default(),
                installed: false,
            })
        })
        .collect();

    let mut seen = HashSet::new();
    rows.retain(|p| seen.insert(p.id.clone()));
    Ok(rows)
}

fn scoop_list() -> Result<Vec<Pkg>, String> {
    let out = run_cmd("scoop", &["export"])?;
    let value: serde_json::Value = serde_json::from_str(&out).map_err(|e| e.to_string())?;

    let mut res = Vec::new();
    if let Some(apps) = value.get("apps").and_then(|a| a.as_array()) {
        for app in apps {
            let name = app
                .get("Name")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .to_string();
            res.push(Pkg {
                source: "scoop".into(),
                id: name.clone(),
                name,
                version: app
                    .get("Version")
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .to_string(),
                latest: String::new(),
                installed: true,
            });
        }
    }
    Ok(res)
}

fn scoop_search(query: &str) -> Result<Vec<Pkg>, String> {
    let out = run_cmd("scoop", &["search", query])?;

    Ok(parse_table(&out)
        .into_iter()
        .filter_map(|cols| {
            if cols.len() < 3 {
                return None;
            }
            Some(Pkg {
                source: "scoop".into(),
                name: cols.first()?.clone(),
                id: cols.first()?.clone(),
                version: cols.get(1).cloned().unwrap_or_default(),
                latest: cols.get(1).cloned().unwrap_or_default(),
                installed: false,
            })
        })
        .collect())
}

fn choco_list() -> Result<Vec<Pkg>, String> {
    let out = run_cmd("choco", &["list", "--local-only", "--limit-output"])?;
    Ok(parse_piped(&out))
}

fn choco_search(query: &str) -> Result<Vec<Pkg>, String> {
    let out = run_cmd("choco", &["search", query, "--limit-output"])?;
    let mut list = parse_piped(&out);
    for p in &mut list {
        p.installed = false;
    }
    Ok(list)
}

fn parse_piped(out: &str) -> Vec<Pkg> {
    out.lines()
        .filter_map(|line| {
            let mut parts = line.split('|');
            let name = parts.next()?.trim();
            let version = parts.next().unwrap_or("").trim();
            if name.is_empty() {
                return None;
            }
            Some(Pkg {
                source: "choco".into(),
                id: name.to_string(),
                name: name.to_string(),
                version: version.to_string(),
                latest: String::new(),
                installed: true,
            })
        })
        .collect()
}

#[tauri::command]
fn pkg_sources() -> Vec<SourceInfo> {
    vec![
        SourceInfo {
            id: "winget".into(),
            name: "winget".into(),
            available: cmd_exists("winget"),
            note: "Windows 官方包管理器".into(),
        },
        SourceInfo {
            id: "scoop".into(),
            name: "Scoop".into(),
            available: cmd_exists("scoop"),
            note: "用户级包管理器".into(),
        },
        SourceInfo {
            id: "choco".into(),
            name: "Chocolatey".into(),
            available: cmd_exists("choco"),
            note: "系统级包管理器".into(),
        },
    ]
}

#[tauri::command]
fn pkg_list(source: String) -> Result<Vec<Pkg>, String> {
    match source.as_str() {
        "winget" => winget_list(),
        "scoop" => scoop_list(),
        "choco" => choco_list(),
        _ => Err(format!("未知源：{}", source)),
    }
}

#[tauri::command]
fn pkg_search(source: String, query: String) -> Result<Vec<Pkg>, String> {
    match source.as_str() {
        "winget" => winget_search(&query),
        "scoop" => scoop_search(&query),
        "choco" => choco_search(&query),
        _ => Err(format!("未知源：{}", source)),
    }
}

#[tauri::command]
fn pkg_action(source: String, action: String, id: String) -> Result<String, String> {
    match source.as_str() {
        "winget" => {
            let mut args: Vec<&str> = vec![action.as_str()];
            args.extend(["--id", id.as_str(), "--exact", "--silent", "--disable-interactivity"]);
            if action == "install" || action == "upgrade" {
                args.push("--accept-package-agreements");
                args.push("--accept-source-agreements");
            }
            run_cmd("winget", &args)
        }
        "scoop" => {
            let verb = match action.as_str() {
                "uninstall" => "uninstall",
                "upgrade" => "update",
                _ => "install",
            };
            run_cmd("scoop", &[verb, id.as_str()])
        }
        "choco" => {
            let verb = match action.as_str() {
                "uninstall" => "uninstall",
                "upgrade" => "upgrade",
                _ => "install",
            };
            run_cmd("choco", &[verb, id.as_str(), "-y", "--limit-output"])
        }
        _ => Err(format!("未知源：{}", source)),
    }
}

/* ================= feed 包管理 ================= */

#[derive(Serialize)]
struct FeedPackage {
    id: String,
    name: String,
    summary: String,
    latest: String,
    versions: Vec<String>,
    installed: Option<String>,
    size: u64,
    entry: String,
    sha256: String,
}

fn feed_dir() -> Option<PathBuf> {
    if let Ok(p) = std::env::var("SHADOWMOON_FEED") {
        let path = PathBuf::from(p);
        if path.join("index.json").exists() {
            return Some(path);
        }
    }

    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?.to_path_buf();

    let candidates = [
        dir.join("feed"),
        dir.join("..")
            .join("..")
            .join("..")
            .join("..")
            .join("..")
            .join("feed"),
        PathBuf::from("feed"),
    ];

    candidates.into_iter().find(|p| p.join("index.json").exists())
}

fn load_feed_from_disk() -> Result<(PathBuf, pkg::Feed), String> {
    let dir = feed_dir().ok_or("未找到 feed/index.json")?;
    let feed = pkg::load_feed(&dir)?;
    Ok((dir, feed))
}

#[tauri::command]
fn feed_packages() -> Result<Vec<FeedPackage>, String> {
    let (_, feed) = load_feed_from_disk()?;
    let installed: HashMap<String, String> = pkg::list_installed()
        .into_iter()
        .map(|i| (i.id, i.version))
        .collect();

    let mut out = Vec::new();
    for (id, p) in &feed.packages {
        let mut versions: Vec<String> = p.versions.keys().cloned().collect();
        versions.sort_by(|a, b| pkg::cmp_version(b, a));
        let entry = p.versions.get(&p.latest);
        out.push(FeedPackage {
            id: id.clone(),
            name: p.name.clone(),
            summary: p.summary.clone(),
            latest: p.latest.clone(),
            versions,
            installed: installed.get(id).cloned(),
            size: entry.map(|e| e.size).unwrap_or(0),
            entry: entry.map(|e| e.entry.clone()).unwrap_or_default(),
            sha256: entry.map(|e| e.sha256.clone()).unwrap_or_default(),
        });
    }
    out.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(out)
}

#[tauri::command]
fn feed_install(id: String, version: Option<String>) -> Result<pkg::Installed, String> {
    let (dir, feed) = load_feed_from_disk()?;
    pkg::install(&dir, &feed, &id, version.as_deref())
}

#[tauri::command]
fn feed_updates() -> Result<Vec<(String, String, String)>, String> {
    let (_, feed) = load_feed_from_disk()?;
    Ok(pkg::check_updates(&feed))
}

#[tauri::command]
fn feed_upgrade_all() -> Result<Vec<pkg::Installed>, String> {
    let (dir, feed) = load_feed_from_disk()?;
    let mut out = Vec::new();
    for (id, _, _) in pkg::check_updates(&feed) {
        out.push(pkg::install(&dir, &feed, &id, None)?);
    }
    Ok(out)
}

/* ================= 共享偏好：主题 / 语言 ================= */

/// 与 Hub 共用同一份偏好文件：%LOCALAPPDATA%/Shadowmoon/prefs.json
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(default)]
struct Prefs {
    theme: String,
    locale: String,
}

impl Default for Prefs {
    fn default() -> Self {
        Self {
            theme: "dark".into(),
            locale: "zh".into(),
        }
    }
}

fn prefs_path() -> PathBuf {
    let base = std::env::var("LOCALAPPDATA").unwrap_or_else(|_| ".".into());
    PathBuf::from(base).join("Shadowmoon").join("prefs.json")
}

#[tauri::command]
fn prefs_get() -> Option<Prefs> {
    let text = fs::read_to_string(prefs_path()).ok()?;
    serde_json::from_str::<Prefs>(text.trim_start_matches('\u{feff}')).ok()
}

#[tauri::command]
fn prefs_set(prefs: Prefs) -> Result<(), String> {
    let normalized = Prefs {
        theme: match prefs.theme.as_str() {
            "light" | "system" => prefs.theme.clone(),
            _ => "dark".into(),
        },
        locale: if prefs.locale == "en" { "en".into() } else { "zh".into() },
    };
    let path = prefs_path();
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let text = serde_json::to_string_pretty(&normalized).map_err(|e| e.to_string())?;
    fs::write(path, text).map_err(|e| e.to_string())
}

/* ---------------- 年度整活契约 ---------------- */
// 状态存在 %LOCALAPPDATA%\Shadowmoon\covenant.json，15 个应用共用一份。
// crate 零依赖，这里用一个 view 结构补上 serde 序列化。

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CovenantView {
    launches: u32,
    answered: bool,
    accepted: bool,
    never_ask: bool,
    should_ask: bool,
    first_seen: String,
}

impl From<shadowmoon_covenant::Covenant> for CovenantView {
    fn from(c: shadowmoon_covenant::Covenant) -> Self {
        Self {
            launches: c.launches,
            answered: c.answered,
            accepted: c.accepted,
            never_ask: c.never_ask,
            should_ask: c.should_ask(),
            first_seen: c.first_seen,
        }
    }
}

#[tauri::command]
fn covenant_launch() -> CovenantView {
    shadowmoon_covenant::bump_launch().into()
}

#[tauri::command]
fn covenant_answer(accepted: bool, never: bool) -> CovenantView {
    shadowmoon_covenant::answer(accepted, never).into()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .invoke_handler(tauri::generate_handler![
            packages_available,
            installed_apps,
            install_app,
            uninstall_app,
            launch_installed,
            list_programs,
            run_uninstall,
            scan_leftovers,
            purge_leftovers,
            open_path,
            pkg_sources,
            pkg_list,
            pkg_search,
            pkg_action,
            feed_packages,
            feed_install,
            feed_updates,
            feed_upgrade_all,
            win_minimize,
            win_toggle_maximize,
            win_close,
            win_start_drag,
            prefs_get,
            prefs_set,
            covenant_launch,
            covenant_answer
        
        ])
        .run(tauri::generate_context!())
        .expect("error while running Shadowmoon Store");
}
