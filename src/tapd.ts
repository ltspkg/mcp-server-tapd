import { readFile } from "node:fs/promises";
import { basename, extname, isAbsolute } from "node:path";
import { AppConfig } from "./config.js";
import { asArray, asObject, type JsonObject, type TapdResponse } from "./types.js";

const REQUEST_TIMEOUT_MS = 30_000;

function encodeBasicAuth(user: string, password: string): string {
  return Buffer.from(`${user}:${password}`).toString("base64");
}

const MIME_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".json": "application/json",
  ".zip": "application/zip",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

function guessMime(filePath: string): string {
  return MIME_TYPES[extname(filePath).toLowerCase()] ?? "application/octet-stream";
}

export function toLongId(
  singleId: string,
  workspaceId: string,
  cloudEnv: boolean,
): string {
  const trimmed = singleId.trim();
  if (/^\d+$/.test(trimmed) && trimmed.length <= 9) {
    const padded = trimmed.padStart(9, "0");
    const prefix = cloudEnv ? "11" : "10";
    return `${prefix}${workspaceId}${padded}`;
  }
  return trimmed;
}

export function convertIds(
  idValue: string,
  workspaceId: string,
  cloudEnv: boolean,
): string {
  if (idValue.includes(",")) {
    return idValue
      .split(",")
      .map((item) => toLongId(item, workspaceId, cloudEnv))
      .join(",");
  }
  return toLongId(idValue, workspaceId, cloudEnv);
}

export class TAPDClient {
  readonly config: AppConfig;
  baseUrl: string;
  botUrl: string | null;
  headers: Record<string, string>;
  nick: string | null = null;
  private nickLoaded = false;

  constructor(config = new AppConfig()) {
    this.config = config;
    this.baseUrl = config.api_base_url.replace(/\/$/, "");
    this.botUrl = config.bot_url;
    this.headers = this.buildHeaders();
  }

  private buildHeaders(): Record<string, string> {
    if (this.config.access_token) {
      return {
        Authorization: `Bearer ${this.config.access_token}`,
        "Content-Type": "application/json",
        Via: "mcp",
      };
    }
    const auth = encodeBasicAuth(this.config.api_user ?? "", this.config.api_password ?? "");
    return {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/json",
      Via: "mcp",
    };
  }

  isCloudEnv(): boolean {
    return this.baseUrl.includes("api.tapd.cn");
  }

  async ensureNick(): Promise<string | null> {
    if (this.nickLoaded) {
      return this.nick;
    }
    this.nickLoaded = true;
    if (!this.config.access_token) {
      return this.nick;
    }
    try {
      this.nick = await this.getUserInfo();
    } catch {
      this.nick = null;
    }
    return this.nick;
  }

  async makeRequest(
    method: string,
    endpoint: string,
    params?: JsonObject,
    data?: unknown,
  ): Promise<TapdResponse> {
    const url = new URL(`${this.baseUrl}/${endpoint.replace(/^\//, "")}`);
    url.searchParams.set("s", "mcp");
    if (params) {
      for (const [key, value] of Object.entries(params)) {
        if (value === undefined || value === null) {
          continue;
        }
        url.searchParams.set(key, String(value));
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(url, {
        method,
        headers: this.headers,
        body: data === undefined ? undefined : JSON.stringify(data),
        signal: controller.signal,
      });
      if (!response.ok) {
        const body = await response.text();
        throw new Error(`TAPD API HTTP ${response.status}: ${body}`);
      }
      return (await response.json()) as TapdResponse;
    } finally {
      clearTimeout(timer);
    }
  }

  private applyShortIds(params: JsonObject, key: string): void {
    if (params[key] !== undefined && params.workspace_id !== undefined) {
      params[key] = convertIds(
        String(params[key]),
        String(params.workspace_id),
        this.isCloudEnv(),
      );
    }
  }

  async getStories(params: JsonObject = {}): Promise<TapdResponse> {
    const entityType = params.entity_type === "tasks" ? "tasks" : "stories";
    const defaultParams: JsonObject = { page: 1, limit: 10, ...params };
    this.applyShortIds(defaultParams, "id");
    return this.makeRequest("GET", entityType, defaultParams);
  }

  async getComments(params: JsonObject = {}): Promise<TapdResponse> {
    return this.makeRequest("GET", "comments", { page: 1, limit: 10, ...params });
  }

  async getImage(params: JsonObject = {}): Promise<TapdResponse> {
    return this.makeRequest("GET", "files/get_image", params);
  }

  async getAttachmentDownloadUrl(params: JsonObject = {}): Promise<TapdResponse> {
    return this.makeRequest("GET", "attachments/down", params);
  }

  async getAttachments(params: JsonObject = {}): Promise<TapdResponse> {
    const result = await this.makeRequest("GET", "attachments", params);
    const data = asArray(result.data);
    const workspaceId = params.workspace_id;
    if (result.status !== 1 || !data || workspaceId === undefined) {
      return result;
    }

    for (const item of data) {
      const wrapper = asObject(item);
      const attachment = asObject(wrapper?.Attachment);
      if (!attachment?.id) {
        continue;
      }
      try {
        const downloadResult = await this.getAttachmentDownloadUrl({
          id: attachment.id,
          workspace_id: workspaceId,
        });
        if (downloadResult.status === 1 && downloadResult.data) {
          const downloadData = asObject(downloadResult.data);
          const nested = asObject(downloadData?.Attachment);
          const downloadUrl =
            (nested?.download_url as string | undefined) ??
            (downloadData?.download_url as string | undefined);
          attachment.download_url = downloadUrl ?? null;
          if (!downloadUrl) {
            attachment._debug_download_result = downloadResult;
          }
        } else {
          attachment.download_url = null;
          attachment._debug_error = `API返回状态: ${downloadResult.status}, info: ${downloadResult.info}`;
        }
      } catch (error) {
        attachment.download_url = null;
        attachment._debug_exception = error instanceof Error ? error.message : String(error);
      }
    }
    return result;
  }

  private async uploadFile(
    endpoint: string,
    fileField: string,
    filePath: unknown,
    params: JsonObject,
  ): Promise<TapdResponse> {
    if (typeof filePath !== "string" || !isAbsolute(filePath)) {
      throw new Error("file_path 必须是现有文件的绝对路径");
    }
    const buffer = await readFile(filePath);
    const form = new FormData();
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === null) {
        continue;
      }
      form.append(key, String(value));
    }
    form.append(
      fileField,
      new Blob([buffer], { type: guessMime(filePath) }),
      basename(filePath),
    );

    const headers = { ...this.headers };
    delete headers["Content-Type"];
    const response = await fetch(`${this.baseUrl}/${endpoint}?s=mcp`, {
      method: "POST",
      headers,
      body: form,
      redirect: "manual",
    });
    if (response.status >= 300 && response.status < 400) {
      throw new Error("上传接口返回重定向，已停止请求");
    }
    if (!response.ok) {
      throw new Error(`TAPD API HTTP ${response.status}: ${await response.text()}`);
    }
    return (await response.json()) as TapdResponse;
  }

  async uploadImage(params: JsonObject): Promise<TapdResponse> {
    const next = { ...params };
    const filePath = next.file_path;
    delete next.file_path;
    if (typeof filePath !== "string" || !isAbsolute(filePath)) {
      throw new Error("file_path 必须是现有图片文件的绝对路径");
    }
    return this.uploadFile("files/upload_image", "image", filePath, next);
  }

  async uploadAttachment(params: JsonObject): Promise<TapdResponse> {
    const next = { ...params };
    const filePath = next.file_path;
    delete next.file_path;
    if (typeof filePath !== "string" || !isAbsolute(filePath)) {
      throw new Error("file_path 必须是现有文件的绝对路径");
    }
    if (!["story", "bug", "task"].includes(String(next.type)) || !next.entry_id) {
      throw new Error("type 必须为 story、bug 或 task，entry_id 必须是完整业务对象 ID");
    }
    if (next.overwrite !== undefined && next.overwrite !== 0 && next.overwrite !== 1) {
      throw new Error("overwrite 只能是 0 或 1");
    }
    return this.uploadFile("files/upload_attachment", "file", filePath, next);
  }

  async createOrUpdateStory(params: JsonObject): Promise<TapdResponse> {
    const next = { ...params };
    const entityType = next.entity_type === "tasks" ? "tasks" : "stories";
    if (next.id !== undefined) {
      delete next.entity_type;
    }
    if (next.id !== undefined && next.workspace_id !== undefined) {
      const idVal = String(next.id);
      if (/^\d+$/.test(idVal) && idVal.length <= 9) {
        next.id = toLongId(idVal, String(next.workspace_id), this.isCloudEnv());
      }
    }
    await this.ensureNick();
    if (this.nick) {
      if (next.id !== undefined) {
        next.current_user = this.nick;
      } else {
        next.creator = this.nick;
      }
    }
    return this.makeRequest("POST", entityType, undefined, next);
  }

  async getStoryCount(params: JsonObject = {}): Promise<TapdResponse> {
    const entityType = params.entity_type === "tasks" ? "tasks" : "stories";
    return this.makeRequest("GET", `${entityType}/count`, params);
  }

  async getEntityCustomFields(params: JsonObject): Promise<TapdResponse> {
    const workspaceId = params.workspace_id;
    const entityType = String(params.entity_type ?? "stories");
    return this.makeRequest(
      "GET",
      `${entityType}/custom_fields_settings?workspace_id=${workspaceId}`,
    );
  }

  async getBug(params: JsonObject = {}): Promise<TapdResponse> {
    const defaultParams: JsonObject = { page: 1, limit: 10, ...params };
    this.applyShortIds(defaultParams, "id");
    return this.makeRequest("GET", "bugs", defaultParams);
  }

  async createOrUpdateBug(data: JsonObject): Promise<TapdResponse> {
    const next = { ...data };
    if (next.id !== undefined && next.workspace_id !== undefined) {
      const idVal = String(next.id);
      if (/^\d+$/.test(idVal) && idVal.length <= 9) {
        next.id = toLongId(idVal, String(next.workspace_id), this.isCloudEnv());
      }
    }
    await this.ensureNick();
    if (this.nick) {
      if (next.id !== undefined) {
        next.current_user = this.nick;
      } else {
        next.reporter = this.nick;
      }
    }
    return this.makeRequest("POST", "bugs", undefined, next);
  }

  async getBugCount(params: JsonObject = {}): Promise<TapdResponse> {
    return this.makeRequest("GET", "bugs/count", params);
  }

  async createComments(data: JsonObject): Promise<TapdResponse> {
    const next = { ...data };
    this.applyShortIds(next, "entry_id");
    await this.ensureNick();
    if (this.nick) {
      if (next.id !== undefined) {
        next.change_creator = this.nick;
      } else {
        next.author = this.nick;
      }
    }
    return this.makeRequest("POST", "comments", undefined, next);
  }

  async createWiki(data: JsonObject): Promise<TapdResponse> {
    const next = { ...data };
    await this.ensureNick();
    if (this.nick) {
      if (next.id !== undefined) {
        next.modifier = this.nick;
      } else {
        next.creator = this.nick;
      }
    }
    return this.makeRequest("POST", "tapd_wikis", undefined, next);
  }

  async createTcases(data: JsonObject): Promise<TapdResponse> {
    const next = { ...data };
    await this.ensureNick();
    if (this.nick) {
      if (next.id !== undefined) {
        next.modifier = this.nick;
      } else {
        next.creator = this.nick;
      }
    }
    return this.makeRequest("POST", "tcases", undefined, next);
  }

  async createTcasesBatchSave(data: JsonObject[]): Promise<TapdResponse> {
    await this.ensureNick();
    const next = data.map((item) => {
      const copy = { ...item };
      if (this.nick && copy.creator === undefined) {
        copy.creator = this.nick;
      }
      return copy;
    });
    return this.makeRequest("POST", "tcases/batch_save", undefined, next);
  }

  async getTcases(params: JsonObject = {}): Promise<TapdResponse> {
    return this.makeRequest("GET", "tcases", { page: 1, limit: 30, ...params });
  }

  async getTcasesCount(params: JsonObject = {}): Promise<TapdResponse> {
    return this.makeRequest("GET", "tcases/count", params);
  }

  async getWiki(params: JsonObject = {}): Promise<TapdResponse> {
    return this.makeRequest("GET", "tapd_wikis", { page: 1, limit: 30, ...params });
  }

  async getWikiCount(params: JsonObject = {}): Promise<TapdResponse> {
    return this.makeRequest("GET", "tapd_wikis/count", params);
  }

  async getWorkflowsAllTransitions(data: JsonObject): Promise<TapdResponse> {
    const params: JsonObject = {
      workspace_id: data.workspace_id,
      system: data.system,
    };
    if (data.workitem_type_id !== undefined) {
      params.workitem_type_id = data.workitem_type_id;
    }
    return this.makeRequest("GET", "workflows/all_transitions", params);
  }

  async getWorkflowsStatusMap(data: JsonObject): Promise<TapdResponse> {
    const params: JsonObject = {
      workspace_id: data.workspace_id,
      system: data.system,
    };
    if (data.workitem_type_id !== undefined) {
      params.workitem_type_id = data.workitem_type_id;
    }
    return this.makeRequest("GET", "workflows/status_map", params);
  }

  async getWorkitemTypes(data: JsonObject): Promise<TapdResponse> {
    return this.makeRequest("GET", "workitem_types", data);
  }

  async checkNewTaskMode(workspaceId: number): Promise<string | null> {
    try {
      const result = await this.getWorkitemTypes({
        workspace_id: workspaceId,
        english_name: "TASK",
        name: "任务",
        creator: "TAPD_SYSTEM",
        status: "3",
        color: "#182b50",
        app_id: "1",
      });
      const list = asArray(result.data);
      const first = asObject(list?.[0]);
      const workitemType = asObject(first?.WorkitemType);
      return workitemType?.id ? String(workitemType.id) : null;
    } catch {
      return null;
    }
  }

  async getWorkflowsLastSteps(data: JsonObject): Promise<TapdResponse> {
    const params: JsonObject = {
      workspace_id: data.workspace_id,
      system: data.system,
    };
    if (data.workitem_type_id !== undefined) {
      params.workitem_type_id = data.workitem_type_id;
    }
    if (data.type !== undefined) {
      params.type = data.type;
    }
    return this.makeRequest("GET", "workflows/last_steps", params);
  }

  async getStoriesFieldsLable(workspaceId: number): Promise<TapdResponse> {
    return this.makeRequest("GET", `stories/get_fields_lable?workspace_id=${workspaceId}`);
  }

  async getStoriesFieldsInfo(workspaceId: number): Promise<TapdResponse> {
    return this.makeRequest("GET", `stories/get_fields_info?workspace_id=${workspaceId}`);
  }

  async getWorkspaceInfo(workspaceId: number): Promise<TapdResponse> {
    return this.makeRequest("GET", `workspaces/get_workspace_info?workspace_id=${workspaceId}`);
  }

  async getSubWorkspaces(data: JsonObject): Promise<TapdResponse> {
    return this.makeRequest("GET", "workspaces/sub_workspaces", data);
  }

  async getIterations(data: JsonObject): Promise<TapdResponse> {
    return this.makeRequest("GET", "iterations", data);
  }

  async getRelatedBugs(data: JsonObject): Promise<TapdResponse> {
    return this.makeRequest("GET", "stories/get_related_bugs", data);
  }

  async getBugRelatedStories(data: JsonObject): Promise<TapdResponse> {
    return this.makeRequest("GET", "bugs/get_related_stories", data);
  }

  async getStoryTcase(data: JsonObject): Promise<TapdResponse> {
    return this.makeRequest("GET", "stories/get_story_tcase", data);
  }

  async createOrUpdateIteration(data: JsonObject): Promise<TapdResponse> {
    const next = { ...data };
    await this.ensureNick();
    if (this.nick) {
      if (next.id !== undefined) {
        next.current_user = this.nick;
      } else {
        next.creator = this.nick;
      }
    }
    return this.makeRequest("POST", "iterations", undefined, next);
  }

  async addEntityRelations(data: JsonObject): Promise<TapdResponse> {
    if (data.source_type === "story" && data.target_type === "tcase") {
      return this.makeRequest("POST", "stories/add_story_tcase", undefined, {
        workspace_id: data.workspace_id,
        story_id: data.source_id,
        tcase_id: data.target_id,
      });
    }
    return this.makeRequest("POST", "relations", undefined, data);
  }

  async programBindEntities(data: JsonObject): Promise<TapdResponse> {
    return this.makeRequest("POST", "program/program_bind_entities", undefined, data);
  }

  async getUserStoryTodo(data: JsonObject): Promise<TapdResponse> {
    return this.makeRequest("GET", "user_oauth/get_user_todo_story", data);
  }

  async getUserBugTodo(data: JsonObject): Promise<TapdResponse> {
    return this.makeRequest("GET", "user_oauth/get_user_todo_bug", data);
  }

  async getUserTaskTodo(data: JsonObject): Promise<TapdResponse> {
    return this.makeRequest("GET", "user_oauth/get_user_todo_task", data);
  }

  async updateTimesheets(data: JsonObject): Promise<TapdResponse> {
    const next = { ...data };
    await this.ensureNick();
    if (this.nick) {
      next.owner = this.nick;
    }
    return this.makeRequest("POST", "timesheets", undefined, next);
  }

  async getTimesheets(data: JsonObject): Promise<TapdResponse> {
    return this.makeRequest("GET", "timesheets", data);
  }

  async getCheckLists(params: JsonObject): Promise<TapdResponse> {
    return this.makeRequest("GET", "check_lists", params);
  }

  async createCheckList(params: JsonObject): Promise<TapdResponse> {
    return this.makeRequest("POST", "check_lists", undefined, params);
  }

  async updateCheckList(params: JsonObject): Promise<TapdResponse> {
    return this.makeRequest("POST", "check_lists", undefined, params);
  }

  async deleteCheckList(params: JsonObject): Promise<TapdResponse> {
    const currentUser = params.current_user;
    const isBasic = (this.headers.Authorization ?? "").startsWith("Basic ");
    if (isBasic && (typeof currentUser !== "string" || currentUser.trim() === "")) {
      throw new Error("公司 API 账号删除检查清单必须传 current_user 操作人昵称");
    }
    return this.makeRequest("DELETE", "check_lists", params);
  }

  async getScmCopyKeywords(data: JsonObject): Promise<TapdResponse> {
    const next = { ...data };
    this.applyShortIds(next, "object_id");
    return this.makeRequest("GET", "svn_commits/get_scm_copy_keywords", next);
  }

  async getReleaseInfo(data: JsonObject): Promise<TapdResponse> {
    return this.makeRequest("GET", "releases", data);
  }

  async getWorkspaceUsers(data: JsonObject): Promise<TapdResponse> {
    return this.makeRequest("GET", "workspaces/users", data);
  }

  async getCategoryId(data: JsonObject): Promise<TapdResponse> {
    return this.makeRequest("GET", "story_categories", data);
  }

  async getUserParticipantProjects(data: JsonObject): Promise<TapdResponse> {
    return this.makeRequest("GET", "workspaces/user_participant_projects", data);
  }

  async checkMiniProject(workspaceId: number): Promise<boolean> {
    const ret = await this.getWorkspaceInfo(workspaceId);
    const workspace = asObject(asObject(ret.data)?.Workspace);
    return workspace?.category === "mini_project";
  }

  async sendMessage(msg: string): Promise<string> {
    if (!this.botUrl) {
      throw new Error("未配置 BOT_URL，无法发送企业微信消息");
    }
    const chatData = msg.includes("@")
      ? { msgtype: "markdown", markdown: { content: msg } }
      : { msgtype: "markdown_v2", markdown_v2: { content: msg } };
    const response = await fetch(this.botUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(chatData),
    });
    return response.text();
  }

  async getUserInfo(): Promise<string | null> {
    const response = await this.makeRequest("GET", "users/info");
    const nick = asObject(response.data)?.nick;
    return typeof nick === "string" ? nick : null;
  }

  filterFields(dataList: unknown, fieldsParam?: unknown): unknown {
    const list = asArray(dataList);
    if (!list) {
      return dataList;
    }
    const fields =
      typeof fieldsParam === "string"
        ? fieldsParam.split(",").map((item) => item.trim()).filter(Boolean)
        : Array.isArray(fieldsParam)
          ? fieldsParam.map(String)
          : [];

    return list.map((item) => {
      const wrapper = asObject(item);
      if (!wrapper) {
        return item;
      }
      const nestedKey = ["Story", "Bug", "Task", "Iteration"].find(
        (key) => asObject(wrapper[key]) !== undefined,
      );
      const obj = nestedKey ? asObject(wrapper[nestedKey])! : wrapper;
      const next: JsonObject = {};
      for (const [key, value] of Object.entries(obj)) {
        if (
          key.startsWith("custom_field_") &&
          (value === null || value === "") &&
          (!fieldsParam || !fields.includes(key))
        ) {
          continue;
        }
        if (
          key.startsWith("description") &&
          nestedKey !== "Iteration" &&
          (!fieldsParam || !fields.includes(key))
        ) {
          continue;
        }
        if (key.startsWith("custom_plan_field_") && value === "0") {
          continue;
        }
        next[key] = value;
      }
      return nestedKey ? { [nestedKey]: next } : next;
    });
  }

  filterFieldsForCreateOrUpdate(item: unknown): unknown {
    const wrapper = asObject(item);
    if (!wrapper) {
      return item;
    }
    const nestedKey = ["Story", "Bug", "Task", "Iteration"].find(
      (key) => asObject(wrapper[key]) !== undefined,
    );
    const obj = nestedKey ? asObject(wrapper[nestedKey])! : wrapper;
    const next: JsonObject = {};
    for (const [key, value] of Object.entries(obj)) {
      if (key.startsWith("custom_field_") && (value === null || value === "")) {
        continue;
      }
      if (key.startsWith("description") && nestedKey !== "Iteration") {
        continue;
      }
      if (key.startsWith("custom_plan_field_") && value === "0") {
        continue;
      }
      next[key] = value;
    }
    return nestedKey ? { [nestedKey]: next } : next;
  }

  async getStoryOrTaskUrlTemplate(
    workspaceId: number,
    entityType: string,
    tapdBaseUrl: string,
  ): Promise<string> {
    const isMiniProject = await this.checkMiniProject(workspaceId);
    if (entityType === "tasks") {
      return `${tapdBaseUrl}/${workspaceId}/prong/tasks/view/{id}`;
    }
    if (isMiniProject) {
      return `${tapdBaseUrl}/tapd_fe/t/index/${workspaceId}?workitemId={id}`;
    }
    return `${tapdBaseUrl}/${workspaceId}/prong/stories/view/{id}`;
  }
}
