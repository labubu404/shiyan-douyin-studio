# 拾言 · Douyin Studio

## [⬇ 直接下载 Windows 一键安装包 · v1.1.1](https://github.com/labubu404/shiyan-douyin-studio/releases/download/v1.1.1/Shiyan-1.1.1-Windows-x64-Setup.exe)

**Windows 10 / 11 x64 · 1.61 GiB**　[安装说明与版本详情](https://github.com/labubu404/shiyan-douyin-studio/releases/tag/v1.1.1) · [SHA-256 校验文件](https://github.com/labubu404/shiyan-douyin-studio/releases/download/v1.1.1/SHA256SUMS.txt)

**用关键词找到视频，把想回复的评论整理成一份可审核的草稿清单。** 拾言在本机运行，你可以对照视频标题和原评论修改文案，再决定是否发送。

安装包已包含 Node.js、FFmpeg、本机 AI 模型和中文使用说明。请预留至少 3 GB 磁盘空间。使用本机模型无需 API 密钥。

> 安装包未做代码签名。请按[发布页](https://github.com/labubu404/shiyan-douyin-studio/releases/tag/v1.1.1)的说明核对 SHA-256，校验不一致时请勿运行。

**v1.1.1 更新**　AI 写作或 AI 看视频遇到本任务内重复的文案会重试一次，仍然重复就跳过当前条目，继续下一条。任务详情会分别显示各类跳过原因和数量。[查看更新记录](CHANGELOG.md)

## 第一次使用

1. **安装**　双击下载的 `.exe`，点击「立即安装」。以后双击桌面「拾言」即可启动。
2. **试用**　点击「运行演示」，在任务详情里编辑、导出草稿。演示无需登录，也不会发布评论。
3. **连接账号**　按[中文使用说明](docs/使用说明.md)在同一浏览器安装篡改猴和连接脚本，由本人扫码登录抖音，再切换到「真实模式」。

**桌面入口默认仅生成草稿。** 如需发布，先在工作台左下角关闭服务，再从 Windows 开始菜单打开「拾言 → 拾言 · 允许发布」并确认。自动发送默认关闭。遇到平台验证时，任务会暂停，需手动恢复。

[中文使用说明](docs/使用说明.md) · [更新记录](CHANGELOG.md) · [源码归属](NOTICE.md) · [MIT 许可](LICENSE)

![拾言工作台演示，左侧设置关键词和回复模板，右侧预览效果](docs/界面预览.png)

## 适合做什么

| 想做的事 | 入口 | 结果 |
| --- | --- | --- |
| 找一组相关视频 | 视频评论 | 按关键词搜索和去重，为每条视频套用模板 |
| 挑出值得回应的问题 | 评论区回复 | 根据匹配词和排除词筛选，保留原评论供核对 |
| 根据视频细节起草 | AI 看视频 | 结合标题和抽取的关键帧写出候选文案 |
| 管理待审内容 | 待审草稿 | 编辑、导出 CSV，单条或批量永久删除 |

## 从源码运行

源码压缩包不含本机模型权重。使用 Windows 一键安装包的用户可以跳过本节。

准备 [Node.js](https://nodejs.org/) 和 npm，建议使用 Node.js 24 或 26。下载源码并解压，在含有 `package.json` 的文件夹打开终端。

```sh
npm ci --ignore-scripts
npm run studio
```

打开 [本地工作台](http://127.0.0.1:19423)，保留「演示模式」，点击「运行演示」。在任务详情里试着编辑和导出草稿。**演示无需抖音账号、模型或 API 密钥，也不会发布评论。**

## 开发与反馈

- `studio/` 包含网页界面、任务队列、模型调用和浏览器连接。`lib/`、`scripts/` 和 `cli.js` 保留上游命令行能力。`packaging/` 提供可选的 Windows 构建脚本。
- 执行 `npm test` 和 `npm run test:studio` 运行两套测试。提交改动前请阅读[贡献指南](CONTRIBUTING.md)和[安全说明](SECURITY.md)。
- 请仅在有权操作的账号上使用，遵守平台规则。外部模型会接收相关内容。不要上传本机配置、连接脚本、真实评论或账号截图。

## 来源与许可

拾言基于 [douyin-cli 的源码快照](https://github.com/CipherNoct/douyin-cli/tree/f9b73666ed1b24fcbbf208ed81b24acc3ff47688) 二次开发，保留原作者 **Yht20927** 的版权声明。新增中文工作台、本机改写、草稿管理和 Windows 打包工具。源码采用 [MIT 许可](LICENSE)，另见[第三方组件声明](THIRD_PARTY_NOTICES.md)。拾言与抖音官方无隶属关系。
