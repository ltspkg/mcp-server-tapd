# 贡献指南

感谢关注 `@ltspkgs/mcp-server-tapd`。欢迎提交 issue 和 pull request。

## 开发环境

- Node.js >= 20
- npm

```bash
git clone https://github.com/ltspkg/mcp-server-tapd.git
cd mcp-server-tapd
npm install
npm test
npm run build
```

本地调试 MCP：

```bash
npx @modelcontextprotocol/inspector npx tsx src/index.ts
```

需要配置 `TAPD_ACCESS_TOKEN`，或 `TAPD_API_USER` / `TAPD_API_PASSWORD`。可参考 `.env.example`。

## 提交规范

1. 从 `main` 新建分支。
2. 保持改动聚焦：功能、修复、测试或文档分开提交更好。
3. 新增或修改工具时，同步更新：
   - `src/tools.ts`
   - `src/tool-names.ts`
   - 对应测试
   - `README.md` 中的工具列表
4. 提交前执行 `npm run typecheck && npm test && npm run build`。
5. Pull Request 说明变更原因和验证方式。
6. 需要发新版时，先提升 `package.json` 版本号并更新 `CHANGELOG.md`，合并到 `main` 后由 GitHub Actions 自动发布到 npm。

## 测试约定

- 单元测试放在 `tests/`，使用 Node.js 内置 test runner。
- 不依赖真实 TAPD 账号；HTTP 调用使用 mock。
- stdio 集成测试会启动本地 MCP 进程，stdout 只能输出 JSON-RPC。

## 行为对齐

本项目对齐 [TAPD 官方 Python MCP Server](https://cnb.cool/tapd.cn/skills/mcp-server-tapd) 的工具名、参数和主要返回结构。调整工具语义前，请先确认不会破坏现有 MCP 客户端提示词。
