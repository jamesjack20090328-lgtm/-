# RF4 Community (俄罗斯钓鱼4 社区辅助平台)

RF4 Community 是一个专为《俄罗斯钓鱼4》(Russian Fishing 4) 玩家打造的轻量级、敏捷的跨平台桌面端社区辅助工具。
本作以“轻便技术栈 + 地图核心交互 + 即时数据”为核心策略，为玩家提供直观的钓点展示、用户指南以及高效的数据存取体验。

## ✨ 核心特性

- **🗺️ 交互式地图体系 (Interactive Map)**：基于 `Leaflet` 与本地地图文件构建，支持高精度缩放。内置游戏坐标与地图坐标互转引擎。
- **📌 指南与点位共享 (Spots & Guides)**：管理您的热门钓点或查看社区推荐的精品钓位，支持高亮和快速筛选。
- **☁️ 实时云端数据同步 (Cloud Sync)**：借助 `Supabase` 提供高性能的持久化数据库存储验证方案，取代本地化依赖，确保多端数据一致性。
- **⚡ 现代化桌面端架构 (Modern Desktop App)**：采用 **React + Vite + Tauri + Rust** 构建，运行流畅，极大降低了资源占用和安装包体积。
- **🔄 自动更新引擎 (Auto Updater)**：整合 `tauri-plugin-updater`，启动时即可自动接收来自 Release 的最新版本推送，无缝升级。

## 🛠️ 技术栈 

- **Frontend:** React 19, Vite, React-Leaflet, Lucide-React
- **Backend/Desktop:** Tauri v2, Rust
- **Database/Cloud:** Supabase
- **Styling:** CSS 动态变量 & 响应式适配

## 🚀 快速开始

### 1. 环境准备
确保您的开发环境已经安装以下依赖：
- [Node.js](https://nodejs.org/) (建议 18.x 或以上版本)
- [Rust](https://www.rust-lang.org/tools/install) (cargo, rustc)
- 对应操作系统的 [Tauri 开发环境要求](https://tauri.app/v1/guides/getting-started/prerequisites)

### 2. 克隆与安装依赖
```bash
git clone https://github.com/your-repo/rf4-community.git
cd rf4-community
npm install
```

### 3. 配置环境变量
在项目根目录下创建 `.env.local` 文件，并填写您的 Supabase 参数配置：
```env
VITE_SUPABASE_URL=你的Supabase_URL
VITE_SUPABASE_ANON_KEY=你的Supabase_Anon_Key
```

### 4. 运行开发环境
执行以下命令以同时启动前端和 Tauri 的桌面客户端：
```bash
npm run tauri dev
```

### 5. 项目构建 (打包)
生产环境打包可执行程序 (.exe / .dmg / .appimage)：
```bash
npm run tauri build
```

## 📜 许可证

本项目基于 [MIT License](LICENSE) 许可协议。
