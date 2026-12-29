# Apple Podcasts Plugin for YesPlayMusic

适用于 [YesPlayMusic 3.0+](https://github.com/qier222/YesPlayMusic) 的 **Apple 播客（Apple Podcasts）** 音源插件。支持免登录浏览与收听公开播客，也支持使用 YesPlayMusic 原生内置网页登录窗口（`host.webSignIn`）登录 Apple 账号，同步你的个人播客资料库。

## 功能特性

- **原生态登录体验（`host.webSignIn`）**：点击登录后自动弹出隔离的 Apple 播客网页登录窗口，登录完成后自动捕获 `media-user-token` 并关闭窗口；同时也支持在插件设置中手动填写 `media-user-token` 作为备用方案（适合通行密钥或未安装 WebKitGTK 的 Linux 环境）。
- **个人资料库同步**（需登录 Apple 账号）：
  - **已关注节目**（对应「专辑」收藏，支持关注 / 取消关注同步）
  - **已保存单集**（对应「喜欢」列表，支持收藏 / 取消收藏同步）
  - **智能歌单**：继续收听（Up Next）、最新单集、未播新单集、已保存单集
  - **最近播放**与可选的**播完状态同步**
  - 支持已订阅的 **Apple 播客付费订阅频道**单集流解析
- **发现与浏览**（免登录即可使用）：
  - 热门节目榜、热门单集榜、热门订阅节目榜
  - 全部分类浏览（科技、商业、新闻、喜剧、社会与文化等）
  - 支持自由切换内容地区（默认跟随已登录的 Apple 账号地区）
- **搜索与链接直达**：
  - 搜索节目、单集与播客频道，带实时搜索建议与热门搜索
  - 支持直接在搜索框粘贴 `https://podcasts.apple.com/...` 节目或单集链接直达
- **节目简介（Show Notes）**：在歌词面板中直接阅读当前单集的节目简介与发布时间。
- **右键菜单**：支持在单集右键菜单中「查看所属节目」或「在 Apple 播客中打开」。

## 安装方式

### 方式一：通过 GitHub 链接一键安装（推荐）

1. 打开 **YesPlayMusic（3.0 及以上版本）**。
2. 进入 **设置 → 插件 → 安装插件**。
3. 粘贴本仓库链接（`https://github.com/3333uA/ypm-plugin-apple-podcasts`）并确认安装。
4. 在 **音乐源** 中切换到 **Apple 播客** 即可使用。

> 提示：如果使用本仓库的链接安装，后续发布新版本 Release Tag（如 `v1.0.1`）后，YesPlayMusic 将自动支持检测与一键更新，且保留登录状态与设置。

### 方式二：从本地文件夹安装

1. 下载或克隆本仓库到本地文件夹。
2. 在 YesPlayMusic 中进入 **设置 → 插件 → 从本地文件夹安装**，选择包含 `plugin.json` 的目录即可。

## 登录 Apple 账号说明

1. 切换到 **Apple 播客** 音乐源后，点击侧边栏底部的登录入口。
2. 插件会调用 YesPlayMusic 的内置安全浏览器窗口打开 `podcasts.apple.com`。
3. 点击页面右上角「登录」，完成 Apple ID 登录（含双重认证）后，窗口会自动关闭并同步账号。

### 备用方案：手动填写 `media-user-token`

如果所在系统无法弹出 WebView 窗口（例如 Linux 缺少 `libwebkit2gtk-4.1-0`）或使用通行密钥登录受限：
1. 在桌面浏览器中访问 [https://podcasts.apple.com](https://podcasts.apple.com) 并登录 Apple 账号。
2. 打开浏览器开发者工具（F12）→ **Application / 存储 → Cookies → `https://podcasts.apple.com`**，复制 `media-user-token` 的值。
3. 在 YesPlayMusic 的 **设置 → 插件 → Apple 播客 → 设置** 中粘贴到 **手动填写 media-user-token**，保存后重新登录或点击「测试连接」即可。

## 权限说明

本插件仅申请最小必要网络权限：
- `podcasts.apple.com`：用于内置网页登录与动态获取网页端公开访问令牌（JWT）。
- `amp-api.podcasts.apple.com`：用于访问 Apple 播客目录、榜单、搜索及个人资料库接口。

不申请本地进程（`process`）、IPC 或播放器控制权限。

## 许可证

[MIT License](LICENSE)
