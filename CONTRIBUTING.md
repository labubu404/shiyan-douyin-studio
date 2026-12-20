# 参与拾言开发

从本仓库新建分支。使用 Node.js 22.12 以上版本，在项目根目录执行以下命令。

~~~sh
npm ci --ignore-scripts
npm test
npm run test:studio
~~~

工作台测试使用模拟账号。新增用例请使用虚构数据，不要请求真实账号或发布评论。文档源文件是 docs/使用说明.md。需要重新生成 HTML 和 Windows 图标时，在装有 mistune 3 和 PyMuPDF 的 Python 环境运行 python packaging/render.py。

提交前检查 git diff --cached。不要提交本机生成的连接脚本、登录信息、密钥、日志、导出和原始响应。PR 请说明动机、变更、验证结果与兼容性。引入新依赖时请同步更新锁文件和第三方声明。

[可选工作流模板](docs/test-workflow.yml)可由仓库维护者审阅后放入 .github/workflows/test.yml。模板使用只读仓库权限。Windows 安装包属于单独的构建流程，需要自行准备 packaging/build.py 校验的运行时、模型及源码压缩包。
