import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import type { AppConfig } from "./config.js";
import { maybeMarkdownToHtml } from "./markdown.js";
import type { TAPDClient } from "./tapd.js";
import { asArray, asObject, dumps, textResult, type JsonObject, type ToolResult } from "./types.js";

const workspaceIdSchema = z.coerce.number().describe("项目ID（必填）");
const optionsSchema = z.record(z.string(), z.unknown()).optional().describe("可选参数字典");

function optionsOf(options: Record<string, unknown> | undefined): JsonObject {
  return { ...(options ?? {}) };
}

async function fallbackProjects(client: TAPDClient): Promise<ToolResult> {
  const nick = process.env.CURRENT_USER_NICK;
  const ret = await client.getUserParticipantProjects({ nick });
  return textResult(ret);
}

async function resolveNamedFilter(
  items: unknown,
  key: string,
  emptyMessage: string,
  multiPrefix: string,
): Promise<{ id?: unknown; message?: string }> {
  const list = asArray(items);
  if (!list) {
    return { message: emptyMessage };
  }
  if (list.length === 0) {
    return { message: emptyMessage };
  }
  if (list.length === 1) {
    const nested = asObject(asObject(list[0])?.[key]);
    return { id: nested?.id };
  }
  const names = list.map((item) => {
    const nested = asObject(asObject(item)?.[key]);
    return `${nested?.id}:${nested?.name}`;
  });
  return { message: `${multiPrefix}${names.join(", ")}` };
}

function applyMarkdownFields(data: JsonObject, fields: string[]): void {
  for (const field of fields) {
    if (field in data) {
      data[field] = maybeMarkdownToHtml(data[field]);
    }
  }
}

export function registerTools(server: McpServer, client: TAPDClient, config: AppConfig): void {
  const tapdBaseUrl = config.tapd_base_url;

  server.registerTool(
    "get_user_participant_projects",
    {
      description:
        "获取用户参与的项目列表。nick 非必填，如果传入则使用传入参数，否则使用当前用户 nick，最后使用环境变量 CURRENT_USER_NICK。如果用户进行 TAPD 操作时没有指定 workspace_id，可以调用这个工具获取。category 为 organization 代表公司，获取参与项目时应过滤掉。",
      inputSchema: z.object({
        nick: z.string().optional().describe("用户昵称，非必填"),
      }),
    },
    async ({ nick }) => {
      await client.ensureNick();
      const resolved =
        nick?.trim() || client.nick || process.env.CURRENT_USER_NICK?.trim() || "";
      if (!resolved) {
        return textResult({
          status: 0,
          message: "用户昵称不能为空，请提供nick参数或设置CURRENT_USER_NICK环境变量",
          data: [],
        });
      }
      try {
        const ret = await client.getUserParticipantProjects({ nick: resolved });
        return textResult(ret);
      } catch (error) {
        return textResult({
          status: 0,
          message: `获取用户参与项目失败: ${error instanceof Error ? error.message : String(error)}`,
          data: [],
        });
      }
    },
  );

  server.registerTool(
    "get_stories_or_tasks",
    {
      description: `获取 TAPD 需求或任务。如果没有 limit 参数，则需要同时调用 get_story_or_task_count 获取数量。
使用自定义字段(custom_field_*)前必须先调用 get_entity_custom_fields 获取字段配置。
options 支持 entity_type(stories/tasks)、id、name、v_status、status、description、category_name、category_id、priority_label、iteration_id、iteration_name、workitem_type_id、workitem_type_name、owner、fields、limit、page 等。
任务状态只有 open/progressing/done。`,
      inputSchema: z.object({
        workspace_id: workspaceIdSchema,
        options: optionsSchema,
      }),
    },
    async ({ workspace_id, options }) => {
      if (!workspace_id) {
        return fallbackProjects(client);
      }
      const opts = optionsOf(options);
      if (!opts.entity_type) {
        opts.entity_type = "stories";
      }
      if (opts.category_name) {
        const categoryResult = await client.getCategoryId({
          workspace_id,
          name: opts.category_name,
        });
        const resolved = await resolveNamedFilter(
          categoryResult.data,
          "Category",
          "没有找到需求分类，请检查需求分类是否存在",
          "有多个分类，请选择：",
        );
        if (resolved.message) {
          return textResult(resolved.message);
        }
        opts.category_id = resolved.id;
        delete opts.category_name;
      }
      if (opts.iteration_name) {
        const iterationResult = await client.getIterations({
          workspace_id,
          name: opts.iteration_name,
        });
        const resolved = await resolveNamedFilter(
          iterationResult.data,
          "Iteration",
          "没有找到迭代，请检查迭代是否存在",
          "有多个迭代，请选择：",
        );
        if (resolved.message) {
          return textResult(resolved.message);
        }
        opts.iteration_id = resolved.id;
        delete opts.iteration_name;
      }
      if (opts.workitem_type_name) {
        const typeResult = await client.getWorkitemTypes({
          workspace_id,
          name: opts.workitem_type_name,
        });
        const resolved = await resolveNamedFilter(
          typeResult.data,
          "WorkitemType",
          "没有找到需求类别，请检查需求类别是否存在",
          "有多个需求类别，请选择：",
        );
        if (resolved.message) {
          return textResult(resolved.message);
        }
        opts.workitem_type_id = resolved.id;
        delete opts.workitem_type_name;
      }

      const condition: JsonObject = { workspace_id, ...opts };
      const ret = await client.getStories(condition);
      const countRet = await client.getStoryCount(condition);
      const fieldsParam = opts.fields;
      if (Array.isArray(ret.data)) {
        ret.data = client.filterFields(ret.data, fieldsParam);
      }
      const entityType = String(opts.entity_type);
      const urlTemplate = await client.getStoryOrTaskUrlTemplate(
        workspace_id,
        entityType,
        tapdBaseUrl,
      );
      return textResult({
        url_template: urlTemplate,
        data: ret.data ?? ret,
        count: countRet,
      });
    },
  );

  server.registerTool(
    "get_image",
    {
      description:
        "根据 TAPD 需求/缺陷/任务中图片的地址获取单个图片下载链接。每次只能请求一张图片，下载链接默认有效时间 300s。options.image_path 必填。",
      inputSchema: z.object({
        workspace_id: workspaceIdSchema,
        options: optionsSchema,
      }),
    },
    async ({ workspace_id, options }) => {
      const params: JsonObject = { workspace_id, ...optionsOf(options) };
      if (!("image_path" in params)) {
        return textResult("获取图片的下载接口中image_path 为必填参数");
      }
      return textResult(await client.getImage(params));
    },
  );

  server.registerTool(
    "upload_image",
    {
      description:
        "上传图片到 TAPD，获取用于嵌入 HTML 的 img 标签，不自动修改业务对象。options.file_path 必须是 MCP 服务进程可读取的图片绝对路径。成功时 data.image_src 是图片路径，data.html_code 是 img 标签。",
      inputSchema: z.object({
        workspace_id: workspaceIdSchema,
        options: optionsSchema,
      }),
    },
    async ({ workspace_id, options }) => {
      const params = { ...optionsOf(options), workspace_id };
      return textResult(await client.uploadImage(params));
    },
  );

  server.registerTool(
    "get_entity_attachments",
    {
      description:
        "获取需求/缺陷/任务的附件信息，包括下载链接，下载链接默认有效时间 300s。options.entry_id 与 options.type(story/bug) 必填。",
      inputSchema: z.object({
        workspace_id: workspaceIdSchema,
        options: optionsSchema,
      }),
    },
    async ({ workspace_id, options }) => {
      return textResult(
        await client.getAttachments({ workspace_id, ...optionsOf(options) }),
      );
    },
  );

  server.registerTool(
    "upload_attachment",
    {
      description:
        "上传一个附件，并在同一次请求中关联需求、缺陷或任务。options.file_path 为绝对路径，type 为 story/bug/task，entry_id 为完整业务对象 ID。",
      inputSchema: z.object({
        workspace_id: workspaceIdSchema,
        options: optionsSchema,
      }),
    },
    async ({ workspace_id, options }) => {
      return textResult(
        await client.uploadAttachment({ ...optionsOf(options), workspace_id }),
      );
    },
  );

  server.registerTool(
    "get_entity_custom_fields",
    {
      description:
        "获取 TAPD 需求或任务或迭代或测试用例的自定义字段配置。options.entity_type 为 stories/tasks/iterations/tcases/bugs。",
      inputSchema: z.object({
        workspace_id: workspaceIdSchema,
        options: optionsSchema,
      }),
    },
    async ({ workspace_id, options }) => {
      if (!workspace_id) {
        return fallbackProjects(client);
      }
      return textResult(
        await client.getEntityCustomFields({ workspace_id, ...optionsOf(options) }),
      );
    },
  );

  server.registerTool(
    "get_story_or_task_count",
    {
      description: "获取 TAPD 需求或者任务的数量。options.entity_type 为 stories 或 tasks。",
      inputSchema: z.object({
        workspace_id: workspaceIdSchema,
        options: optionsSchema,
      }),
    },
    async ({ workspace_id, options }) => {
      if (!workspace_id) {
        return fallbackProjects(client);
      }
      return textResult(
        await client.getStoryCount({ workspace_id, ...optionsOf(options) }),
      );
    },
  );

  server.registerTool(
    "update_story_or_task",
    {
      description:
        "更新 TAPD 需求或任务。任务状态只有 open/progressing/done。流转需求状态前先调用 get_workflows_all_transitions。options.id 必填。",
      inputSchema: z.object({
        workspace_id: workspaceIdSchema,
        options: optionsSchema,
      }),
    },
    async ({ workspace_id, options }) => {
      if (!workspace_id) {
        return fallbackProjects(client);
      }
      const opts = optionsOf(options);
      if (!opts.entity_type) {
        opts.entity_type = "stories";
      }
      let isNewTaskMode = false;
      if (opts.entity_type === "tasks") {
        const typeId = await client.checkNewTaskMode(workspace_id);
        if (typeId) {
          isNewTaskMode = true;
          opts.entity_type = "stories";
          opts.workitem_type_id = typeId;
        }
      }
      const payload: JsonObject = { workspace_id, ...opts };
      applyMarkdownFields(payload, ["description"]);
      const updated = await client.createOrUpdateStory(payload);
      updated.data = client.filterFieldsForCreateOrUpdate(updated.data);
      const urlTemplate = isNewTaskMode
        ? `${tapdBaseUrl}/${workspace_id}/prong/stories/view/{id}`
        : await client.getStoryOrTaskUrlTemplate(
            workspace_id,
            String(opts.entity_type),
            tapdBaseUrl,
          );
      return textResult({
        url_template: urlTemplate,
        data: dumps(updated),
      });
    },
  );

  server.registerTool(
    "create_story_or_task",
    {
      description:
        "创建 TAPD 需求或任务。name 为标题。options.entity_type 为 stories 或 tasks，还可传 description、owner、iteration_id、iteration_name、category_name、workitem_type_name、custom_field_* 等。",
      inputSchema: z.object({
        workspace_id: workspaceIdSchema,
        name: z.string().describe("需求或任务的标题（必填）"),
        options: optionsSchema,
      }),
    },
    async ({ workspace_id, name, options }) => {
      if (!workspace_id) {
        return fallbackProjects(client);
      }
      const data: JsonObject = { workspace_id, name };
      const userNick = process.env.CURRENT_USER_NICK;
      if (userNick) {
        data.creator = userNick;
      }
      const opts = optionsOf(options);
      if (!opts.entity_type) {
        opts.entity_type = "stories";
      }
      let isNewTaskMode = false;
      if (opts.entity_type === "tasks") {
        const typeId = await client.checkNewTaskMode(workspace_id);
        if (typeId) {
          isNewTaskMode = true;
          opts.entity_type = "stories";
          opts.workitem_type_id = typeId;
        }
      }
      if (opts.category_name) {
        const categoryResult = await client.getCategoryId({
          workspace_id,
          name: opts.category_name,
        });
        const resolved = await resolveNamedFilter(
          categoryResult.data,
          "Category",
          "没有找到需求分类，请检查需求分类是否存在",
          "有多个分类，请选择：",
        );
        if (resolved.message) {
          return textResult(resolved.message);
        }
        opts.category_id = resolved.id;
        delete opts.category_name;
      }
      if (opts.iteration_name) {
        const iterationResult = await client.getIterations({
          workspace_id,
          name: opts.iteration_name,
        });
        const resolved = await resolveNamedFilter(
          iterationResult.data,
          "Iteration",
          "没有找到迭代，请检查迭代是否存在",
          "有多个迭代，请选择：",
        );
        if (resolved.message) {
          return textResult(resolved.message);
        }
        opts.iteration_id = resolved.id;
        delete opts.iteration_name;
      }
      if (opts.workitem_type_name) {
        const typeResult = await client.getWorkitemTypes({
          workspace_id,
          name: opts.workitem_type_name,
        });
        const resolved = await resolveNamedFilter(
          typeResult.data,
          "WorkitemType",
          "没有找到需求类别，请检查需求类别是否存在",
          "有多个需求类别，请选择：",
        );
        if (resolved.message) {
          return textResult(resolved.message);
        }
        opts.workitem_type_id = resolved.id;
        delete opts.workitem_type_name;
      }
      Object.assign(data, opts);
      applyMarkdownFields(data, ["description"]);
      const created = await client.createOrUpdateStory(data);
      created.data = client.filterFieldsForCreateOrUpdate(created.data);
      const urlTemplate = isNewTaskMode
        ? `${tapdBaseUrl}/${workspace_id}/prong/stories/view/{id}`
        : await client.getStoryOrTaskUrlTemplate(
            workspace_id,
            String(opts.entity_type),
            tapdBaseUrl,
          );
      return textResult({
        url_template: urlTemplate,
        data: dumps(created),
      });
    },
  );

  server.registerTool(
    "get_bug",
    {
      description:
        "获取 TAPD 缺陷。使用 custom_field_* 前必须先调用 get_entity_custom_fields。options 支持 id、title、status、priority_label、severity、fields、limit、page 等。缺陷链接格式为 {tapd_base_url}/{workspace_id}/bugtrace/bugs/view/{id}。",
      inputSchema: z.object({
        workspace_id: workspaceIdSchema,
        options: optionsSchema,
      }),
    },
    async ({ workspace_id, options }) => {
      if (!workspace_id) {
        return fallbackProjects(client);
      }
      const condition: JsonObject = { workspace_id, ...optionsOf(options) };
      const ret = await client.getBug(condition);
      const countRet = await client.getBugCount(condition);
      if (Array.isArray(ret.data)) {
        ret.data = client.filterFields(ret.data, options?.fields);
      }
      return textResult({
        base_url: tapdBaseUrl,
        data: ret.data ?? ret,
        count: countRet,
      });
    },
  );

  server.registerTool(
    "get_bug_count",
    {
      description: "获取 TAPD 缺陷数量。",
      inputSchema: z.object({
        workspace_id: workspaceIdSchema,
        options: optionsSchema,
      }),
    },
    async ({ workspace_id, options }) => {
      if (!workspace_id) {
        return fallbackProjects(client);
      }
      return textResult(await client.getBugCount({ workspace_id, ...optionsOf(options) }));
    },
  );

  server.registerTool(
    "update_bug",
    {
      description: "更新 TAPD 缺陷。options.id 必填，可传 title、description、v_status、status、priority_label、severity 等。",
      inputSchema: z.object({
        workspace_id: workspaceIdSchema,
        options: optionsSchema,
      }),
    },
    async ({ workspace_id, options }) => {
      if (!workspace_id) {
        return fallbackProjects(client);
      }
      const payload: JsonObject = { workspace_id, ...optionsOf(options) };
      applyMarkdownFields(payload, ["description"]);
      const userNick = process.env.CURRENT_USER_NICK;
      if (!payload.lastmodify && userNick) {
        payload.lastmodify = userNick;
      }
      const updated = await client.createOrUpdateBug(payload);
      updated.data = client.filterFieldsForCreateOrUpdate(updated.data);
      return textResult({
        base_url: tapdBaseUrl,
        data: dumps(updated),
      });
    },
  );

  server.registerTool(
    "create_bug",
    {
      description:
        "创建 TAPD 缺陷。title 必填。options 可传 priority_label、current_owner、description、severity、iteration_id、custom_field_* 等。",
      inputSchema: z.object({
        workspace_id: workspaceIdSchema,
        title: z.string().describe("缺陷标题（必填）"),
        options: optionsSchema,
      }),
    },
    async ({ workspace_id, title, options }) => {
      if (!workspace_id) {
        return fallbackProjects(client);
      }
      const payload: JsonObject = { workspace_id, title, ...optionsOf(options) };
      applyMarkdownFields(payload, ["description"]);
      const userNick = process.env.CURRENT_USER_NICK;
      if (!payload.reporter && userNick) {
        payload.reporter = userNick;
      }
      const ret = await client.createOrUpdateBug(payload);
      ret.data = client.filterFieldsForCreateOrUpdate(ret.data);
      const bugId = asObject(asObject(ret.data)?.Bug)?.id;
      return textResult({
        url: `${tapdBaseUrl}/${workspace_id}/bugtrace/bugs/view/${bugId}`,
        data: dumps(ret),
      });
    },
  );

  server.registerTool(
    "create_comments",
    {
      description:
        "添加评论。options 需包含 entry_id、entry_type(bug/bug_remark/stories/tasks)、author、description。",
      inputSchema: z.object({
        workspace_id: workspaceIdSchema,
        options: optionsSchema,
      }),
    },
    async ({ workspace_id, options }) => {
      if (!workspace_id) {
        return fallbackProjects(client);
      }
      const data: JsonObject = { workspace_id, ...optionsOf(options) };
      applyMarkdownFields(data, ["description"]);
      return textResult(await client.createComments(data));
    },
  );

  server.registerTool(
    "update_comments",
    {
      description: "更新评论。options 需包含 id、description、change_creator。",
      inputSchema: z.object({
        workspace_id: workspaceIdSchema,
        options: optionsSchema,
      }),
    },
    async ({ workspace_id, options }) => {
      if (!workspace_id) {
        return fallbackProjects(client);
      }
      const data: JsonObject = { workspace_id, ...optionsOf(options) };
      applyMarkdownFields(data, ["description"]);
      return textResult(await client.createComments(data));
    },
  );

  server.registerTool(
    "get_comments",
    {
      description:
        "获取符合查询条件的所有评论，默认一页 30 条。options 支持 id、entry_type、entry_id、author、limit、page、order、fields。",
      inputSchema: z.object({
        workspace_id: workspaceIdSchema,
        options: optionsSchema,
      }),
    },
    async ({ workspace_id, options }) => {
      if (!workspace_id) {
        return fallbackProjects(client);
      }
      return textResult(await client.getComments({ workspace_id, ...optionsOf(options) }));
    },
  );

  const simpleWorkspaceTools: Array<{
    name: string;
    description: string;
    run: (workspaceId: number, options: JsonObject) => Promise<unknown>;
  }> = [
    {
      name: "get_workflows_all_transitions",
      description:
        "获取项目下的工作流流转细则。options.system 取 bug 或 story，options.workitem_type_id 为需求类别 ID。",
      run: (workspaceId, options) =>
        client.getWorkflowsAllTransitions({ workspace_id: workspaceId, ...options }),
    },
    {
      name: "get_workflows_status_map",
      description:
        "获取工作流状态中英文名对应关系。options.system 取 bug 或 story，options.workitem_type_id 为需求类别 ID。",
      run: (workspaceId, options) =>
        client.getWorkflowsStatusMap({ workspace_id: workspaceId, ...options }),
    },
    {
      name: "get_workitem_types",
      description: "获取符合查询条件的所有需求类别，默认一页 30 条。",
      run: (workspaceId, options) =>
        client.getWorkitemTypes({ workspace_id: workspaceId, ...options }),
    },
    {
      name: "get_workflows_last_steps",
      description:
        "获取工作流结束状态。options.system 取 bug 或 story，可选 workitem_type_id 与 type。",
      run: (workspaceId, options) =>
        client.getWorkflowsLastSteps({ workspace_id: workspaceId, ...options }),
    },
    {
      name: "get_iterations",
      description:
        "获取符合查询条件的所有迭代。使用 custom_field_* 前必须先调用 get_entity_custom_fields。",
      run: async (workspaceId, options) => {
        const ret = await client.getIterations({ workspace_id: workspaceId, ...options });
        if (Array.isArray(ret.data)) {
          ret.data = client.filterFields(ret.data, options.fields);
        }
        return ret;
      },
    },
    {
      name: "update_iteration",
      description: "更新迭代。options.id 与 options.current_user 必填。",
      run: (workspaceId, options) =>
        client.createOrUpdateIteration({ workspace_id: workspaceId, ...options }),
    },
    {
      name: "get_related_bugs",
      description: "获取需求关联的缺陷 ID。options.story_id 必填，支持多 ID。",
      run: (workspaceId, options) =>
        client.getRelatedBugs({ workspace_id: workspaceId, ...options }),
    },
    {
      name: "entity_relations",
      description:
        "创建关联关系，包括需求与缺陷、需求与测试用例。options 需包含 source_type、target_type、source_id、target_id。",
      run: (workspaceId, options) =>
        client.addEntityRelations({ workspace_id: workspaceId, ...options }),
    },
    {
      name: "get_timesheets",
      description: "获取花费工时，默认一页 30 条。",
      run: (workspaceId, options) =>
        client.getTimesheets({ workspace_id: workspaceId, ...options }),
    },
    {
      name: "update_timesheets",
      description: "更新花费工时，每次只允许更新一条。options.timespent 必填。",
      run: (workspaceId, options) =>
        client.updateTimesheets({ workspace_id: workspaceId, ...options }),
    },
    {
      name: "get_commit_msg",
      description:
        "获取需求/缺陷/任务的源码提交关键字。options.object_id 与 options.type(story/task/bug) 必填。",
      run: (workspaceId, options) =>
        client.getScmCopyKeywords({ workspace_id: workspaceId, ...options }),
    },
    {
      name: "get_release_info",
      description: "获取发布计划信息，默认返回 30 条。",
      run: (workspaceId, options) =>
        client.getReleaseInfo({ workspace_id: workspaceId, ...options }),
    },
  ];

  for (const tool of simpleWorkspaceTools) {
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        inputSchema: z.object({
          workspace_id: workspaceIdSchema,
          options: optionsSchema,
        }),
      },
      async ({ workspace_id, options }) => {
        if (!workspace_id) {
          return fallbackProjects(client);
        }
        return textResult(await tool.run(workspace_id, optionsOf(options)));
      },
    );
  }

  server.registerTool(
    "get_stories_fields_lable",
    {
      description: "获取需求所有字段的中英文。",
      inputSchema: z.object({ workspace_id: workspaceIdSchema }),
    },
    async ({ workspace_id }) => {
      if (!workspace_id) {
        return fallbackProjects(client);
      }
      return textResult(await client.getStoriesFieldsLable(workspace_id));
    },
  );

  server.registerTool(
    "get_stories_fields_info",
    {
      description: "获取需求所有字段及候选值。",
      inputSchema: z.object({ workspace_id: workspaceIdSchema }),
    },
    async ({ workspace_id }) => {
      if (!workspace_id) {
        return fallbackProjects(client);
      }
      return textResult(await client.getStoriesFieldsInfo(workspace_id));
    },
  );

  server.registerTool(
    "get_workspace_info",
    {
      description: "根据项目 ID 获取项目信息。",
      inputSchema: z.object({ workspace_id: workspaceIdSchema }),
    },
    async ({ workspace_id }) => {
      if (!workspace_id) {
        return fallbackProjects(client);
      }
      return textResult(await client.getWorkspaceInfo(workspace_id));
    },
  );

  server.registerTool(
    "get_sub_workspaces",
    {
      description: "获取父项目下的所有子项目信息，无分页。",
      inputSchema: z.object({
        workspace_id: workspaceIdSchema,
        template_id: z.coerce.number().optional().describe("项目模板ID（可选）"),
      }),
    },
    async ({ workspace_id, template_id }) => {
      if (!workspace_id) {
        return fallbackProjects(client);
      }
      const data: JsonObject = { workspace_id };
      if (template_id !== undefined) {
        data.template_id = template_id;
      }
      return textResult(await client.getSubWorkspaces(data));
    },
  );

  server.registerTool(
    "create_iteration",
    {
      description:
        "创建迭代。options 需包含 name、startdate、enddate、creator。迭代链接格式为 {tapd_base_url}/{workspace_id}/prong/iterations/card_view/{id}。",
      inputSchema: z.object({
        workspace_id: workspaceIdSchema,
        options: optionsSchema,
      }),
    },
    async ({ workspace_id, options }) => {
      if (!workspace_id) {
        return fallbackProjects(client);
      }
      const ret = await client.createOrUpdateIteration({
        workspace_id,
        ...optionsOf(options),
      });
      const iterationId = asObject(asObject(ret.data)?.Iteration)?.id;
      return textResult({
        url: `${tapdBaseUrl}/${workspace_id}/prong/iterations/card_view/${iterationId}`,
        data: dumps(ret),
      });
    },
  );

  server.registerTool(
    "get_entity_relations",
    {
      description:
        "获取关联关系。options.relation_type 必填，取值为 bug_story 或 story_tcase。bug_story 时需 bug_id，story_tcase 时需 story_id。",
      inputSchema: z.object({
        workspace_id: workspaceIdSchema,
        options: optionsSchema,
      }),
    },
    async ({ workspace_id, options }) => {
      if (!workspace_id) {
        return fallbackProjects(client);
      }
      const data: JsonObject = { workspace_id, ...optionsOf(options) };
      const relationType = data.relation_type;
      delete data.relation_type;
      if (relationType === "bug_story") {
        return textResult(await client.getBugRelatedStories(data));
      }
      if (relationType === "story_tcase") {
        return textResult(await client.getStoryTcase(data));
      }
      return textResult({ error: "relation_type 必填，取值为 bug_story 或 story_tcase" });
    },
  );

  server.registerTool(
    "program_bind_entities",
    {
      description:
        "项目集批量关联/取消关联业务对象（需求/缺陷）。action 为 bind/unbind，entity_type 为 story/bug，entity_ids 为逗号分隔 ID。",
      inputSchema: z.object({
        workspace_id: workspaceIdSchema.describe("项目集 ID（必填）"),
        action: z.string().describe("bind 或 unbind"),
        entity_type: z.string().describe("story 或 bug"),
        entity_ids: z.string().describe("多个 id 使用英文逗号分隔"),
      }),
    },
    async ({ workspace_id, action, entity_type, entity_ids }) => {
      if (!workspace_id) {
        return fallbackProjects(client);
      }
      if (action !== "bind" && action !== "unbind") {
        return textResult({ status: 0, message: "action 参数无效，可选值为 bind 或 unbind" });
      }
      if (entity_type !== "story" && entity_type !== "bug") {
        return textResult({
          status: 0,
          message: "entity_type 参数无效，可选值为 story 或 bug",
        });
      }
      return textResult(
        await client.programBindEntities({
          workspace_id,
          action,
          entity_type,
          entity_ids,
        }),
      );
    },
  );

  server.registerTool(
    "create_or_update_tcases",
    {
      description:
        "新建或更新测试用例。options 可传 id、name、category_id、status、precondition、steps、expectation、type、priority、creator、custom_field_*。",
      inputSchema: z.object({
        workspace_id: workspaceIdSchema,
        options: optionsSchema,
      }),
    },
    async ({ workspace_id, options }) => {
      if (!workspace_id) {
        return fallbackProjects(client);
      }
      const data: JsonObject = { workspace_id, ...optionsOf(options) };
      applyMarkdownFields(data, ["precondition", "steps", "expectation"]);
      return textResult(await client.createTcases(data));
    },
  );

  server.registerTool(
    "create_tcases_batch",
    {
      description: "批量新建测试用例。options.tcases 为用例列表，每次最多 200 条。",
      inputSchema: z.object({
        workspace_id: workspaceIdSchema,
        options: optionsSchema,
      }),
    },
    async ({ workspace_id, options }) => {
      if (!workspace_id) {
        return fallbackProjects(client);
      }
      const tcases = Array.isArray(options?.tcases) ? [...(options.tcases as JsonObject[])] : [];
      if (tcases.length === 0) {
        return textResult({ status: 0, info: "tcases list is empty" });
      }
      if (tcases.length > 200) {
        return textResult({ status: 0, info: "每次新增最大为两百" });
      }
      for (const tcase of tcases) {
        if (tcase.workspace_id === undefined) {
          tcase.workspace_id = workspace_id;
        }
        applyMarkdownFields(tcase, ["precondition", "steps", "expectation"]);
      }
      return textResult(await client.createTcasesBatchSave(tcases));
    },
  );

  server.registerTool(
    "get_tcases",
    {
      description: "获取测试用例，默认一页 30 条，最大 200。",
      inputSchema: z.object({
        workspace_id: workspaceIdSchema,
        options: optionsSchema,
      }),
    },
    async ({ workspace_id, options }) => {
      if (!workspace_id) {
        return fallbackProjects(client);
      }
      const condition: JsonObject = { workspace_id, ...optionsOf(options) };
      const ret = await client.getTcases(condition);
      const countRet = await client.getTcasesCount(condition);
      return textResult({
        base_url: tapdBaseUrl,
        data: dumps(ret),
        count: dumps(countRet),
      });
    },
  );

  server.registerTool(
    "create_wiki",
    {
      description: "新建 Wiki。options 需包含 name、creator，可传 markdown_description、note、parent_wiki_id。",
      inputSchema: z.object({
        workspace_id: workspaceIdSchema,
        options: optionsSchema,
      }),
    },
    async ({ workspace_id, options }) => {
      if (!workspace_id) {
        return fallbackProjects(client);
      }
      const created = await client.createWiki({ workspace_id, ...optionsOf(options) });
      return textResult({
        base_url: tapdBaseUrl,
        data: dumps(created),
      });
    },
  );

  server.registerTool(
    "update_wiki",
    {
      description: "更新 TAPD wiki。options.id 必填。",
      inputSchema: z.object({
        workspace_id: workspaceIdSchema,
        options: optionsSchema,
      }),
    },
    async ({ workspace_id, options }) => {
      if (!workspace_id) {
        return fallbackProjects(client);
      }
      const updated = await client.createWiki({ workspace_id, ...optionsOf(options) });
      return textResult({
        base_url: tapdBaseUrl,
        data: dumps(updated),
      });
    },
  );

  server.registerTool(
    "get_wiki",
    {
      description: "获取 Wiki，默认一页 30 条。",
      inputSchema: z.object({
        workspace_id: workspaceIdSchema,
        options: optionsSchema,
      }),
    },
    async ({ workspace_id, options }) => {
      if (!workspace_id) {
        return fallbackProjects(client);
      }
      const condition: JsonObject = { workspace_id, ...optionsOf(options) };
      const ret = await client.getWiki(condition);
      const countRet = await client.getWikiCount(condition);
      return textResult({
        base_url: tapdBaseUrl,
        data: dumps(ret),
        count: dumps(countRet),
      });
    },
  );

  server.registerTool(
    "get_todo",
    {
      description: "获取用户的待办。entity_type 为 story、bug 或 task。",
      inputSchema: z.object({
        workspace_id: workspaceIdSchema,
        entity_type: z.string().describe("story、bug 或 task"),
        limit: z.coerce.number().optional().default(10),
        page: z.coerce.number().optional().default(1),
      }),
    },
    async ({ workspace_id, entity_type, limit, page }) => {
      const data: JsonObject = { workspace_id, limit, page };
      if (entity_type === "story") {
        data.fields = "id,name,workspace_id,creator,status,priority";
        return textResult(await client.getUserStoryTodo(data));
      }
      if (entity_type === "bug") {
        data.fields = "id,title,project_id,reporter,status,priority";
        return textResult(await client.getUserBugTodo(data));
      }
      if (entity_type === "task") {
        data.fields = "id,name,workspace_id,creator,status,priority";
        return textResult(await client.getUserTaskTodo(data));
      }
      throw new Error("entity_type is not supported");
    },
  );

  server.registerTool(
    "add_timesheets",
    {
      description:
        "填写花费工时。options 需包含 entity_type、entity_id、timespent。若当天已有记录请改用 update_timesheets。",
      inputSchema: z.object({
        workspace_id: workspaceIdSchema,
        options: optionsSchema,
      }),
    },
    async ({ workspace_id, options }) => {
      if (!workspace_id) {
        return fallbackProjects(client);
      }
      const data: JsonObject = { workspace_id, ...optionsOf(options) };
      const userNick = process.env.CURRENT_USER_NICK;
      if (!data.owner && userNick) {
        data.owner = userNick;
      } else if (!data.owner) {
        throw new Error("owner is required");
      }
      return textResult(await client.updateTimesheets(data));
    },
  );

  server.registerTool(
    "check_list",
    {
      description:
        "查询、创建、更新或删除需求/缺陷的检查清单。options.action 必填，取值为 get/create/update/delete。",
      inputSchema: z.object({
        workspace_id: workspaceIdSchema,
        options: optionsSchema,
      }),
    },
    async ({ workspace_id, options }) => {
      if (!Number.isInteger(workspace_id) || workspace_id <= 0) {
        throw new Error("workspace_id 必须为正整数");
      }
      if (!options || typeof options !== "object") {
        throw new Error("options 必须为包含 action 的参数字典");
      }
      const params = optionsOf(options);
      const action = params.action;
      delete params.action;
      if (action !== "get" && action !== "create" && action !== "update" && action !== "delete") {
        throw new Error("options.action 必填，只能是 get、create、update 或 delete");
      }
      params.workspace_id = workspace_id;
      if (action === "get") {
        for (const [key, fallback] of [
          ["limit", 30],
          ["page", 1],
        ] as const) {
          const value = params[key] ?? fallback;
          if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
            throw new Error(`${key} 必须为正整数`);
          }
          if (key === "limit" && value > 200) {
            throw new Error("limit 不能超过 200");
          }
          params[key] = value;
        }
      } else if (action === "create") {
        if (typeof params.name !== "string" || params.name.trim() === "") {
          throw new Error("name 为必填，不能为空");
        }
        if (params.relate_entity_type !== "story" && params.relate_entity_type !== "bug") {
          throw new Error("relate_entity_type 只能是 story 或 bug");
        }
        const entityId = String(params.relate_entity_id ?? "");
        if (!/^\d+$/.test(entityId) || /^0+$/.test(entityId)) {
          throw new Error("relate_entity_id 必须为单个完整业务对象 ID");
        }
        if ("id" in params) {
          throw new Error("创建检查清单不能传 id；修改已有记录请使用 action=update");
        }
      } else {
        const checkListId = String(params.id ?? "");
        if (!/^\d+$/.test(checkListId) || /^0+$/.test(checkListId)) {
          throw new Error("id 必须为单个完整检查清单 ID");
        }
        if (action === "update" && params.status !== undefined && params.status !== "open" && params.status !== "done") {
          throw new Error("status 只能是 open 或 done");
        }
      }
      if (action === "get") {
        return textResult(await client.getCheckLists(params));
      }
      if (action === "create") {
        return textResult(await client.createCheckList(params));
      }
      if (action === "update") {
        return textResult(await client.updateCheckList(params));
      }
      return textResult(await client.deleteCheckList(params));
    },
  );

  server.registerTool(
    "get_workspace_users",
    {
      description:
        "获取项目成员列表。options.user 支持多昵称过滤，options.fields 可选 user,user_id,role_id,name,email,real_join_time。",
      inputSchema: z.object({
        workspace_id: workspaceIdSchema,
        options: optionsSchema,
      }),
    },
    async ({ workspace_id, options }) => {
      if (!workspace_id) {
        return fallbackProjects(client);
      }
      const data: JsonObject = { workspace_id, ...optionsOf(options) };
      if (!data.fields) {
        data.fields = "user";
      }
      const ret = await client.getWorkspaceUsers(data);
      if (ret.status === 1 && Array.isArray(ret.data)) {
        const users = ret.data
          .map((item) => asObject(asObject(item)?.UserWorkspace)?.user)
          .filter((user): user is string => typeof user === "string" && user.length > 0);
        return textResult(users);
      }
      return textResult(ret);
    },
  );

  server.registerTool(
    "send_qiwei_message",
    {
      description: "发送 Markdown 信息到企业微信群。需要配置 BOT_URL。",
      inputSchema: z.object({
        msg: z.string().describe("推送的企业微信信息，Markdown 格式（必填）"),
      }),
    },
    async ({ msg }) => {
      return textResult(await client.sendMessage(msg));
    },
  );
}
