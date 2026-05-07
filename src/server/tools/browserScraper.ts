import puppeteer, { Browser, Page, HTTPRequest, HTTPResponse } from "puppeteer";

// ─────────────────────────────────────────────
// 常量
// ─────────────────────────────────────────────
const NAV_TIMEOUT = 30000;
const MAX_CONTENT_LENGTH = 5000;
const MAX_API_RESULTS = 20;

// ─────────────────────────────────────────────
// 全局浏览器实例（复用，避免反复启动）
// ─────────────────────────────────────────────
let _browser: Browser | null = null;
let _page: Page | null = null;

async function getBrowser(): Promise<Browser> {
  if (!_browser || !_browser.connected) {
    _browser = await puppeteer.launch({
      headless: false, // 有头模式，方便用户手动登录
      defaultViewport: { width: 1440, height: 900 },
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-blink-features=AutomationControlled",
      ],
    });
  }
  return _browser;
}

async function getPage(): Promise<Page> {
  const browser = await getBrowser();
  if (!_page || _page.isClosed()) {
    _page = await browser.newPage();
    // 伪装为正常浏览器
    await _page.setUserAgent(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36"
    );
    await _page.setExtraHTTPHeaders({ "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8" });
  }
  return _page;
}

// ─────────────────────────────────────────────
// 类型定义
// ─────────────────────────────────────────────
export interface CapturedApi {
  method: string;
  url: string;
  status: number;
  contentType: string;
  responseBody: string; // 截断后的响应体
}

export interface BrowserPageResult {
  url: string;
  title: string;
  bodyText: string;
  capturedApis: CapturedApi[];
  needsLogin: boolean;
  loginHint: string;
}

// ─────────────────────────────────────────────
// 判断是否是 API 请求
// ─────────────────────────────────────────────
function isApiRequest(url: string, contentType: string): boolean {
  // URL 路径特征
  if (/\/(api|v\d+|graphql|rest|ajax|rpc|data|service)\b/i.test(url)) return true;
  // 响应类型为 JSON
  if (contentType && contentType.includes("application/json")) return true;
  // 常见数据接口参数
  if (/[?&](action|method|cmd|op)=/i.test(url)) return true;
  return false;
}

// ─────────────────────────────────────────────
// 判断页面是否需要登录
// ─────────────────────────────────────────────
async function detectLogin(page: Page): Promise<{ needsLogin: boolean; hint: string }> {
  const loginSignals = await page.evaluate(() => {
    const text = document.body?.innerText || "";
    const html = document.body?.innerHTML || "";
    const url = window.location.href;

    const signals: string[] = [];
    // 检查常见登录相关文字
    if (/请登录|请先登录|login|sign\s*in|log\s*in/i.test(text)) signals.push("页面包含登录提示文字");
    // 检查登录表单
    if (document.querySelector('input[type="password"]')) signals.push("页面存在密码输入框");
    // 检查 URL 中是否有 login 关键字
    if (/login|signin|sso|passport|auth/i.test(url)) signals.push("URL 包含登录关键字");
    // 检查是否跳转到了登录页
    if (document.querySelector('form[action*="login"]') || document.querySelector('form[action*="signin"]'))
      signals.push("存在登录表单");

    return signals;
  });

  if (loginSignals.length > 0) {
    return {
      needsLogin: true,
      hint: `检测到需要登录（${loginSignals.join("；")}）。浏览器已打开该页面，请在浏览器中手动完成登录，登录完成后请告诉我"已登录"，我将继续抓取。`,
    };
  }
  return { needsLogin: false, hint: "" };
}

// ─────────────────────────────────────────────
// 核心工具：浏览器渲染抓取 + API 拦截
// ─────────────────────────────────────────────
export async function browserFetch(url: string): Promise<BrowserPageResult> {
  if (!/^https?:\/\//i.test(url)) url = "https://" + url;

  const page = await getPage();
  const capturedApis: CapturedApi[] = [];

  // 监听网络响应，捕获 API 调用
  const responseHandler = async (response: HTTPResponse) => {
    try {
      const reqUrl = response.url();
      const contentType = response.headers()["content-type"] || "";
      const status = response.status();
      const method = response.request().method();

      // 过滤：只保留 API 请求（跳过静态资源）
      if (
        /\.(js|css|png|jpg|jpeg|gif|svg|ico|woff|woff2|ttf|eot|map)(\?|$)/i.test(reqUrl)
      )
        return;

      if (isApiRequest(reqUrl, contentType) && capturedApis.length < MAX_API_RESULTS) {
        let body = "";
        try {
          const buf = await response.buffer();
          body = buf.toString("utf-8").slice(0, MAX_CONTENT_LENGTH);
        } catch {
          body = "[无法读取响应体]";
        }
        capturedApis.push({ method, url: reqUrl, status, contentType, responseBody: body });
      }
    } catch {
      // 忽略已断开的请求
    }
  };

  page.on("response", responseHandler);

  try {
    await page.goto(url, { waitUntil: "networkidle2", timeout: NAV_TIMEOUT });
    // 等待额外 2 秒让懒加载/AJAX 完成
    await page.evaluate(() => new Promise((r) => setTimeout(r, 2000)));
  } catch (err: any) {
    // 即使超时，也尝试提取已有内容
    console.warn(`页面加载警告: ${err.message}`);
  }

  // 提取渲染后内容
  const title = await page.title();
  const bodyText = await page.evaluate(() => {
    // 移除脚本/样式噪音
    document.querySelectorAll("script, style, noscript, svg, iframe").forEach((el) => el.remove());
    return (document.body?.innerText || "").replace(/\s+/g, " ").trim();
  });

  // 检测是否需要登录
  const loginCheck = await detectLogin(page);

  page.off("response", responseHandler);

  return {
    url,
    title,
    bodyText: bodyText.length > MAX_CONTENT_LENGTH ? bodyText.slice(0, MAX_CONTENT_LENGTH) + "...[内容已截断]" : bodyText,
    capturedApis,
    needsLogin: loginCheck.needsLogin,
    loginHint: loginCheck.hint,
  };
}

// ─────────────────────────────────────────────
// 用户登录完成后，重新抓取当前页面
// ─────────────────────────────────────────────
export async function browserRefetchAfterLogin(): Promise<BrowserPageResult> {
  const page = await getPage();
  const currentUrl = page.url();
  // 清空之前的监听，重新抓取
  return browserFetch(currentUrl);
}

// ─────────────────────────────────────────────
// 调用已捕获的 API（用浏览器的 cookie/session）
// ─────────────────────────────────────────────
export async function browserCallApi(apiUrl: string, method: string = "GET", body?: object): Promise<CapturedApi> {
  const page = await getPage();

  const result = await page.evaluate(
    async (apiUrl: string, method: string, body?: object) => {
      const options: RequestInit = {
        method,
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        credentials: "include", // 携带 cookie
      };
      if (body && method !== "GET") {
        options.body = JSON.stringify(body);
      }
      const resp = await fetch(apiUrl, options);
      const text = await resp.text();
      return {
        status: resp.status,
        contentType: resp.headers.get("content-type") || "",
        responseBody: text,
      };
    },
    apiUrl,
    method,
    body
  );

  return {
    method,
    url: apiUrl,
    status: result.status,
    contentType: result.contentType,
    responseBody: result.responseBody.slice(0, MAX_CONTENT_LENGTH),
  };
}

// ─────────────────────────────────────────────
// 关闭浏览器
// ─────────────────────────────────────────────
export async function closeBrowser(): Promise<void> {
  if (_browser) {
    await _browser.close();
    _browser = null;
    _page = null;
  }
}

// ─────────────────────────────────────────────
// 格式化输出
// ─────────────────────────────────────────────
export function formatBrowserResult(result: BrowserPageResult): string {
  const lines: string[] = [
    `【网页标题】${result.title}`,
    `【URL】${result.url}`,
  ];

  if (result.needsLogin) {
    lines.push(`\n⚠️ 【需要登录】${result.loginHint}`);
    return lines.join("\n");
  }

  lines.push(`\n【渲染后页面正文】\n${result.bodyText}`);

  if (result.capturedApis.length > 0) {
    lines.push(`\n【捕获到的后端 API 请求（共 ${result.capturedApis.length} 个）】`);
    result.capturedApis.forEach((api, i) => {
      lines.push(`\n--- API #${i + 1} ---`);
      lines.push(`  请求: ${api.method} ${api.url}`);
      lines.push(`  状态: ${api.status}`);
      lines.push(`  类型: ${api.contentType}`);
      // 对于 JSON 响应，尝试简化展示
      if (api.contentType.includes("json")) {
        try {
          const parsed = JSON.parse(api.responseBody);
          lines.push(`  响应: ${JSON.stringify(parsed, null, 2).slice(0, 1500)}`);
        } catch {
          lines.push(`  响应: ${api.responseBody.slice(0, 1500)}`);
        }
      } else {
        lines.push(`  响应: ${api.responseBody.slice(0, 500)}`);
      }
    });
  } else {
    lines.push(`\n【未捕获到 API 请求】`);
  }

  return lines.join("\n");
}
