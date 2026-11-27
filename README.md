# Shadowmoon Store

> 安装、更新、卸载，状态透明

应用清单的唯一来源是 `registry/apps.json`，Store 负责把它变成能用的东西。

属于 **Shadowmoon** 桌面应用家族。每个应用都能单独使用，接入协作总线后可与其它应用联动 ——
散是满天星，聚是一个整体。

## 功能

- 读取 registry，展示可安装应用与版本
- 安装 / 更新 / 卸载，每步状态可见
- 清单校验，避免装到半成品

## 技术栈

- **外壳**：Tauri 2（Windows 原生窗口 + WebView2）
- **前端**：React 19 + TypeScript + Vite
- **后端**：Rust

## 开发

```bash
npm install

npm run dev        # 前端开发服务器，默认 http://localhost:1421
npm run tauri dev  # 启动桌面外壳（会自己拉起上面的 dev server）
```

后端测试：

```bash
cd src-tauri
cargo test
```

## 打包

```bash
npm run tauri build
```

产物在 `src-tauri/target/release/bundle/` 下（NSIS 安装包）。

## 许可

[MIT](LICENSE)
