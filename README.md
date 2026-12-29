# @ltspkgs/mcp-server-tapd

TAPD MCP Server 的 TypeScript / Node.js 实现，可通过 `npx` 接入 Cursor、Claude Desktop 等 MCP 客户端。

TAPD 是腾讯敏捷研发管理平台。本服务把需求、缺陷、任务、迭代、评论、测试用例、Wiki、工时、发布计划等能力暴露为 MCP 工具。

本仓库是 [TAPD 官方 Python MCP Server](https://cnb.cool/tapd.cn/skills/mcp-server-tapd) 的 Node.js 移植版，便于发布到 [npmjs.org](https://www.npmjs.com/) 后用 `npx` 启动。

## 系统要求

- Node.js >= 20
- TAPD Access Token（推荐）或 TAPD API 账号密码

## 快速开始

### 参数

认证二选一即可，不必同时填写令牌和 API 账号密码。

| 变量 | 是否必填 | 说明 |
| --- | --- | --- |
| `TAPD_ACCESS_TOKEN` | 推荐必填 | 个人令牌。填了它就不用再填 API 账号密码 |
| `TAPD_API_USER` | 兼容方案必填 | API 账号。仅在未使用个人令牌时填写 |
| `TAPD_API_PASSWORD` | 兼容方案必填 | API 密钥。仅在未使用个人令牌时填写 |
| `TAPD_API_BASE_URL` | 选填 | 默认 `https://api.tapd.cn` |
| `TAPD_BASE_URL` | 选填 | 默认 `https://www.tapd.cn` |
| `BOT_URL` | 选填 | 仅在需要发企业微信群消息时填写 |
| `CURRENT_USER_NICK` | 选填 | 当前用户昵称。使用个人令牌时通常可自动获取 |

### 获取 TAPD Access Token（推荐）

在 [我的设置 - 个人访问令牌](https://www.tapd.cn/personal_settings/index?tab=personal_token) 创建个人访问令牌。令牌只显示一次，请妥善保存。

### 获取 API 账号密码（兼容）

登录 TAPD 后进入公司管理 - API 账号管理，复制 API 账号和 API 密钥。

## IDE 配置

### Cursor / Claude Desktop / CodeBuddy

发布到 npm 后，可直接用 `npx` 启动。下面两个示例只需选一个。

**推荐：只填个人令牌**

把 `your-personal-access-token` 换成你在 TAPD 创建的个人访问令牌。其他环境变量都可以不写。

```json
{
  "mcpServers": {
    "mcp-server-tapd": {
      "command": "npx",
      "args": ["-y", "@ltspkgs/mcp-server-tapd"],
      "env": {
        "TAPD_ACCESS_TOKEN": "your-personal-access-token"
      }
    }
  }
}
```

**兼容：只填 API 账号密码**

没有个人令牌时，改用公司 API 账号。这时不要再填 `TAPD_ACCESS_TOKEN`。

```json
{
  "mcpServers": {
    "mcp-server-tapd": {
      "command": "npx",
      "args": ["-y", "@ltspkgs/mcp-server-tapd"],
      "env": {
        "TAPD_API_USER": "your-api-user",
        "TAPD_API_PASSWORD": "your-api-password"
      }
    }
  }
}
```

如果还要发送企业微信群消息，再额外加上：

```json
"BOT_URL": "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=your-bot-key"
```

本地开发：

```bash
npm install
npm run build
```

```json
{
  "mcpServers": {
    "mcp-server-tapd": {
      "command": "node",
      "args": ["/absolute/path/to/mcp-server-tapd/dist/index.js"],
      "env": {
        "TAPD_ACCESS_TOKEN": "your-personal-access-token"
      }
    }
  }
}
```

### Streamable HTTP

```bash
npx -y @ltspkgs/mcp-server-tapd --mode=streamable-http --host=0.0.0.0 --port=8000 --access-token=YOUR_TOKEN
```

然后在 MCP 客户端中连接：

```json
{
  "mcpServers": {
    "tapd_mcp_http": {
      "url": "http://localhost:8000/mcp"
    }
  }
}
```

## 发布到 npm

推送到 `main` 后，GitHub Actions 会自动测试并发布到 [npm registry](https://www.npmjs.com/)。如果当前 `package.json` 版本已经发布过，会跳过，避免重复发布失败。

首次启用前需要完成下面任一认证方式。

**方式 A：仓库 Secret（首次发布更简单）**

1. 在 npm 创建 Automation Token，并确认账号有 `@ltspkgs` 权限。
2. 打开 GitHub 仓库 `Settings -> Secrets and variables -> Actions`，新增 secret：`NPM_TOKEN`。
3. 之后每次把版本号改高并推送到 `main`，就会自动发布。

**方式 B：Trusted Publishing（推荐，无需长期 token）**

1. 先至少成功发布过一次，或在 npm 包设置里预先配置 Trusted Publisher。
2. 在 npm 包页面添加 GitHub Actions trusted publisher：
   - Organization or user: `ltspkg`
   - Repository: `mcp-server-tapd`
   - Workflow filename: `publish.yml`
3. 工作流已开启 `id-token: write`，配置完成后可不依赖 `NPM_TOKEN`。

本地手动发布：

```bash
npm login
npm publish --access public
```

作用域包 `@ltspkgs/mcp-server-tapd` 需要对应 npm 组织权限。

## 工具列表

当前提供 47 个 MCP 工具，名称与官方 Python 实现保持一致：

- 项目与成员：`get_user_participant_projects`、`get_workspace_info`、`get_sub_workspaces`、`get_workspace_users`
- 需求 / 任务：`get_stories_or_tasks`、`get_story_or_task_count`、`create_story_or_task`、`update_story_or_task`、`get_stories_fields_lable`、`get_stories_fields_info`、`get_entity_custom_fields`
- 缺陷：`get_bug`、`get_bug_count`、`create_bug`、`update_bug`
- 评论 / 附件 / 图片：`get_comments`、`create_comments`、`update_comments`、`get_entity_attachments`、`upload_attachment`、`get_image`、`upload_image`
- 工作流：`get_workflows_all_transitions`、`get_workflows_status_map`、`get_workflows_last_steps`、`get_workitem_types`
- 迭代 / 发布 / 关联：`get_iterations`、`create_iteration`、`update_iteration`、`get_release_info`、`get_related_bugs`、`get_entity_relations`、`entity_relations`、`program_bind_entities`
- 测试 / Wiki / 待办 / 工时：`get_tcases`、`create_or_update_tcases`、`create_tcases_batch`、`get_wiki`、`create_wiki`、`update_wiki`、`get_todo`、`get_timesheets`、`add_timesheets`、`update_timesheets`
- 其他：`check_list`、`get_commit_msg`、`send_qiwei_message`

## 开发

```bash
npm install
npm run typecheck
npm test
npm run build
npx @modelcontextprotocol/inspector node ./dist/index.js
```

测试不依赖真实 TAPD 账号，HTTP 请求使用本地 mock。更多约定见 [CONTRIBUTING.md](./CONTRIBUTING.md)。

## 相关项目

- 官方 Python 实现：[tapd.cn/skills/mcp-server-tapd](https://cnb.cool/tapd.cn/skills/mcp-server-tapd)
- 变更记录：[CHANGELOG.md](./CHANGELOG.md)

## License

MIT
