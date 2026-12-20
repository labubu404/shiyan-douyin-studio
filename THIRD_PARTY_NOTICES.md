# 第三方组件声明

本文件列出源码仓库中直接声明的运行时和开发依赖。完整许可证文本以各依赖包随附的 LICENSE 文件为准。依赖版本以 `package.json` 和 `package-lock.json` 为准。

| 组件 | 用途 | 许可证 | 项目地址 |
| --- | --- | --- | --- |
| `@ffmpeg-installer/ffmpeg` | FFmpeg 可执行文件定位 | LGPL-2.1 | https://github.com/kribblo/node-ffmpeg-installer |
| `better-sqlite3` | SQLite 持久化 | MIT | https://github.com/WiseLibs/better-sqlite3 |
| `lucide-static` | 工作台图标资源 | ISC | https://github.com/lucide-icons/lucide |
| `ws` | WebSocket 通信 | MIT | https://github.com/websockets/ws |
| `vitest` | 测试工具，仅开发依赖 | MIT | https://github.com/vitest-dev/vitest |

## 发布包中的可选组件

本次源码发布不含安装包、可执行程序和模型权重。可选的 Windows 打包脚本会另外携带 Node.js、FFmpeg、llama.cpp 和 Qwen3-VL 模型文件。它们不是源码仓库的必要依赖，发行包会在 `licenses/` 目录提供对应许可证和来源说明。模型权重及其配置应遵循模型仓库的 Apache-2.0 条款，llama.cpp 使用 MIT 条款，表中 FFmpeg 一行仅指 npm 包。实际使用的 FFmpeg 二进制许可取决于具体构建，打包前请核对构建选项、对应源码和许可文件。

## 许可证处理

再发布本项目时，请同时保留 `LICENSE`、本文件和 `NOTICE.md`。如果重新打包或替换二进制组件，请重新核对对应版本的许可证、来源和通知文件，避免把构建包中的许可证说明误用于不同版本的组件。

