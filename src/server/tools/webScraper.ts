import axios from "axios";
import * as cheerio from "cheerio";

// 请求超时（ms）
const TIMEOUT = 12000;

// 每次抓取最多保留的正文字符数（避免内容过长塞满 token）
const MAX_CONTENT_LENGTH = 3000;

// ─────────────────────────────────────────────
// 类型定义
// ─────────────────────────────────────────────

export interface PageInfo {
  url: string;
  title: string;
  description: string;
  bodyText: string;       // 提取后的纯文本正文
  links: LinkItem[];      // 页面内链接
  apiEndpoints: ApiEndpoint[]; // 发现的 API 端点
  forms: FormInfo[];      // 页面表单信息
}

export interface LinkItem {
  text: string;
  href: string;
}

export interface ApiEndpoint {
  method: string;   // GET / POST / PUT / DELETE
  url: string;
  description: string;
}

export interface FormInfo {
  action: string;
  method: string;
  fields: string[];
}

export interface ApiCallResult {
  status: number;
  data: string;
}

// ─────────────────────────────────────────────
// 工具一：抓取并分析网页内容
// ─────────────────────────────────────────────

export async function fetchWebPage(url: string): Promise<PageInfo> {
  // 补全协议头
  if (!/^https?:\/\//i.test(url)) {
    url = "https://" + url;
  }

  const response = await axios.get(url, {
    timeout: TIMEOUT,
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36",
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
    },
    maxRedirects: 5,
  });

  const html: string = response.data;
  const $ = cheerio.load(html);
  const baseUrl = new URL(url).origin;

  // 提取标题
  const title =
    $("title").first().text().trim() ||
    $("h1").first().text().trim() ||
    "无标题";

  // 提取 meta description
  const description =
    $('meta[name="description"]').attr("content")?.trim() ||
    $('meta[property="og:description"]').attr("content")?.trim() ||
    "";

  // 提取正文（去除脚本/样式/导航等噪音）
  $("script, style, nav, footer, header, iframe, noscript, svg").remove();
  const rawText = $("body").text().replace(/\s+/g, " ").trim();
  const bodyText =
    rawText.length > MAX_CONTENT_LENGTH
      ? rawText.slice(0, MAX_CONTENT_LENGTH) + "...[内容已截断]"
      : rawText;

  // 提取页面链接（最多 20 条）
  const links: LinkItem[] = [];
  $("a[href]").each((_, el) => {
    const href = $(el).attr("href") || "";
    const text = $(el).text().trim().slice(0, 60);
    if (!href || href.startsWith("#") || href.startsWith("javascript:")) return;
    const fullHref = href.startsWith("http") ? href : baseUrl + href;
    if (text && links.length < 20) {
      links.push({ text, href: fullHref });
    }
  });

  // 提取表单信息
  const forms: FormInfo[] = [];
  $("form").each((_, el) => {
    const action = $(el).attr("action") || "";
    const method = ($(el).attr("method") || "GET").toUpperCase();
    const fields: string[] = [];
    $(el)
      .find("input, select, textarea")
      .each((_, field) => {
        const name = $(field).attr("name") || $(field).attr("id") || "";
        const type = $(field).attr("type") || $(field).prop("tagName") || "";
        if (name) fields.push(`${name}(${type})`);
      });
    forms.push({
      action: action.startsWith("http") ? action : baseUrl + action,
      method,
      fields,
    });
  });

  // 从 HTML/JS 中发现潜在 API 端点（正则扫描）
  const apiEndpoints = discoverApiEndpoints(html, baseUrl);

  return { url, title, description, bodyText, links, apiEndpoints, forms };
}

// 从页面 HTML/JS 扫描潜在 API 路径
function discoverApiEndpoints(html: string, baseUrl: string): ApiEndpoint[] {
  const endpoints: ApiEndpoint[] = [];
  const seen = new Set<string>();

  // 匹配常见 API 路径模式
  const patterns = [
    /["'`](\/api\/[^\s"'`?#]{2,60})["'`]/g,
    /["'`](\/v\d+\/[^\s"'`?#]{2,60})["'`]/g,
    /fetch\(["'`]([^"'`]+)["'`]/g,
    /axios\.[a-z]+\(["'`]([^"'`]+)["'`]/g,
    /url:\s*["'`]([^"'`]+)["'`]/g,
    /endpoint['":\s]+["'`]([^"'`]+)["'`]/gi,
  ];

  for (const pattern of patterns) {
    let match: RegExpExecArray | null;
    const re = new RegExp(pattern.source, pattern.flags);
    while ((match = re.exec(html)) !== null) {
      let path = match[1];
      if (!path || path.length < 2) continue;
      if (path.startsWith("/")) path = baseUrl + path;
      if (!path.startsWith("http")) continue;
      if (seen.has(path)) continue;
      seen.add(path);
      endpoints.push({ method: "GET", url: path, description: "发现的 API 端点" });
      if (endpoints.length >= 10) break;
    }
    if (endpoints.length >= 10) break;
  }

  return endpoints;
}

// 格式化页面信息为供 LLM 阅读的文本
export function formatPageInfo(info: PageInfo): string {
  const lines: string[] = [
    `【网页标题】${info.title}`,
    `【URL】${info.url}`,
  ];

  if (info.description) {
    lines.push(`【描述】${info.description}`);
  }

  lines.push(`\n【页面正文】\n${info.bodyText}`);

  if (info.apiEndpoints.length > 0) {
    lines.push(`\n【发现的 API 端点】`);
    info.apiEndpoints.forEach((ep) => {
      lines.push(`  ${ep.method} ${ep.url}`);
    });
  }

  if (info.forms.length > 0) {
    lines.push(`\n【页面表单】`);
    info.forms.forEach((f) => {
      lines.push(`  ${f.method} ${f.action} | 字段: ${f.fields.join(", ")}`);
    });
  }

  if (info.links.length > 0) {
    lines.push(`\n【页面链接（前${info.links.length}条）】`);
    info.links.slice(0, 10).forEach((l) => {
      lines.push(`  ${l.text} → ${l.href}`);
    });
  }

  return lines.join("\n");
}

// ─────────────────────────────────────────────
// 工具二：调用指定 API
// ─────────────────────────────────────────────

export interface CallApiParams {
  url: string;
  method: "GET" | "POST" | "PUT" | "DELETE" | "PATCH";
  headers?: Record<string, string>;
  params?: Record<string, string>;   // query 参数（GET）
  body?: Record<string, unknown>;    // 请求体（POST/PUT）
}

export async function callApi(p: CallApiParams): Promise<ApiCallResult> {
  const method = p.method.toUpperCase();
  let url = p.url;
  if (!/^https?:\/\//i.test(url)) url = "https://" + url;

  const response = await axios({
    method,
    url,
    params: p.params,
    data: p.body,
    headers: {
      "User-Agent": "ReAct-TAO-Agent/1.0",
      Accept: "application/json, text/plain, */*",
      ...(p.headers || {}),
    },
    timeout: TIMEOUT,
    validateStatus: () => true, // 不抛 HTTP 错误
  });

  // 序列化响应，截断超长内容
  let data: string;
  if (typeof response.data === "string") {
    data = response.data.slice(0, MAX_CONTENT_LENGTH);
  } else {
    data = JSON.stringify(response.data, null, 2).slice(0, MAX_CONTENT_LENGTH);
  }

  return { status: response.status, data };
}

// 解析 call_api 的 JSON 参数字符串
export function parseCallApiParam(paramStr: string): CallApiParams | null {
  try {
    // 兼容单引号 → 双引号
    const normalized = paramStr.replace(/'/g, '"');
    const parsed = JSON.parse(normalized);
    if (!parsed.url || !parsed.method) return null;
    return parsed as CallApiParams;
  } catch {
    // 如果只是一个 URL 字符串，默认 GET
    const urlMatch = paramStr.match(/https?:\/\/[^\s"']+/);
    if (urlMatch) return { url: urlMatch[0], method: "GET" };
    return null;
  }
}
