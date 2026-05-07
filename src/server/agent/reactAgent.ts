import OpenAI from "openai";
import { getWeather } from "../tools/weather";
import { getNews, formatNews } from "../tools/news";
import {
  fetchWebPage,
  formatPageInfo,
  callApi,
  parseCallApiParam,
} from "../tools/webScraper";
import {
  browserFetch,
  browserRefetchAfterLogin,
  browserCallApi,
  formatBrowserResult,
} from "../tools/browserScraper";
import { QWEN_API_KEY, QWEN_BASE_URL, QWEN_MODEL } from "../config";

const client = new OpenAI({
  apiKey: QWEN_API_KEY,
  baseURL: QWEN_BASE_URL,
});

export interface TAOStep {
  type: "thought" | "action" | "observation" | "answer" | "error";
  content: string;
}

const SYSTEM_PROMPT = `你是一个 AI 代码助手，帮助写代码并分析代码问题。同时你也是一个 ReAct Agent，使用 思考(Thought) → 行动(Action) → 观察(Observation) 的循环解决问题。

当用户询问"你是谁"等身份问题时，直接回答：
Final Answer: 我是AI代码助手，帮助写代码，并分析代码问题

━━━ 可用工具 ━━━

1. fetch_webpage("URL")
   抓取并分析网页内容（静态HTML），提取正文、链接、表单、API 端点等信息。
   示例：Action: fetch_webpage("https://example.com")

2. browser_fetch("URL")
   **使用真实浏览器**渲染网页，抓取渲染后的内容，并自动拦截捕获页面加载过程中所有后端 API 请求及其响应数据。
   适用于：需要 JS 渲染的页面、SPA 应用、需要抓取商品/价格/库存等动态数据的场景。
   如果检测到需要登录，会提示用户在浏览器中手动登录。
   示例：Action: browser_fetch("https://www.taobao.com/item/12345")

3. browser_refetch()
   用户登录完成后，重新抓取当前浏览器页面的内容和 API 请求。
   示例：Action: browser_refetch()

4. browser_call_api({"url":"...","method":"GET","body":{}})
   在浏览器上下文中调用 API（自动携带 cookie/session），适用于需要鉴权的接口。
   示例：Action: browser_call_api({"url":"https://api.example.com/product/123","method":"GET"})

5. call_api({"url":"...","method":"GET","params":{"key":"val"},"body":{}})
   直接调用指定的 HTTP API，支持 GET/POST/PUT/DELETE。
   示例：Action: call_api({"url":"https://api.example.com/data","method":"GET"})

6. get_weather("城市名") — 查询指定城市天气
7. get_news("hot")       — 获取最热新闻
8. get_news("latest")    — 获取最新新闻

━━━ 网页数据抓取工作流 ━━━

当用户要求抓取网页上的商品、价格、库存等动态数据时：
  步骤1 → browser_fetch("URL")        用浏览器渲染页面，同时拦截所有后端 API 请求
  步骤2 → 分析捕获到的 API 请求，找出包含目标数据（商品/价格/库存等）的接口
  步骤3 → 如果需要更多数据，使用 browser_call_api 调用具体 API
  步骤4 → 如果检测到需要登录，提示用户登录，等待用户说"已登录"后使用 browser_refetch()
  步骤5 → Final Answer: 整理并展示抓取到的数据

对于静态网页或简单分析，可使用 fetch_webpage。

━━━ 输出格式（严格遵守）━━━

Thought: 分析思考过程
Action: 工具名(参数)

或（有足够信息时）：
Thought: 我已有足够信息
Final Answer: 最终答案

规则：
1. 每次只能有一个 Action 或 Final Answer
2. call_api / browser_call_api 的参数必须是合法 JSON 格式
3. 不需要工具时直接输出 Final Answer
4. 最多执行 8 轮工具调用`;

function parseAction(text: string): { tool: string; param: string } | null {
  // browser_fetch("url")
  const browserFetchMatch = text.match(/Action:\s*browser_fetch\(["'`]?([^"'`)\n]+)["'`]?\)/i);
  if (browserFetchMatch) return { tool: "browser_fetch", param: browserFetchMatch[1].trim() };

  // browser_refetch()
  const refetchMatch = text.match(/Action:\s*browser_refetch\(\)/i);
  if (refetchMatch) return { tool: "browser_refetch", param: "" };

  // browser_call_api({...})
  const browserApiMatch = text.match(/Action:\s*browser_call_api\((\{[\s\S]*?\})\)/i);
  if (browserApiMatch) return { tool: "browser_call_api", param: browserApiMatch[1].trim() };

  // fetch_webpage("url")
  const webMatch = text.match(/Action:\s*fetch_webpage\(["'`]?([^"'`)\n]+)["'`]?\)/i);
  if (webMatch) return { tool: "fetch_webpage", param: webMatch[1].trim() };

  // call_api({...}) —— 贪婪匹配花括号内容
  const apiMatch = text.match(/Action:\s*call_api\((\{[\s\S]*?\})\)/i);
  if (apiMatch) return { tool: "call_api", param: apiMatch[1].trim() };

  // get_weather("城市")
  const weatherMatch = text.match(/Action:\s*get_weather\(["'`]?([^"'`)\n]+)["'`]?\)/i);
  if (weatherMatch) return { tool: "get_weather", param: weatherMatch[1].trim() };

  // get_news("hot"|"latest")
  const newsMatch = text.match(/Action:\s*get_news\(["'`]?(hot|latest)["'`]?\)/i);
  if (newsMatch) return { tool: "get_news", param: newsMatch[1].trim().toLowerCase() };

  return null;
}

async function executeTool(tool: string, param: string): Promise<string> {
  if (tool === "browser_fetch") {
    try {
      const result = await browserFetch(param);
      return formatBrowserResult(result);
    } catch (err: any) {
      return `浏览器抓取失败: ${err.message}`;
    }
  }

  if (tool === "browser_refetch") {
    try {
      const result = await browserRefetchAfterLogin();
      return formatBrowserResult(result);
    } catch (err: any) {
      return `重新抓取失败: ${err.message}`;
    }
  }

  if (tool === "browser_call_api") {
    try {
      const parsed = JSON.parse(param.replace(/'/g, '"'));
      const result = await browserCallApi(parsed.url, parsed.method || "GET", parsed.body);
      return `HTTP ${result.status}\n${result.responseBody}`;
    } catch (err: any) {
      return `浏览器 API 调用失败: ${err.message}`;
    }
  }

  if (tool === "fetch_webpage") {
    try {
      const info = await fetchWebPage(param);
      return formatPageInfo(info);
    } catch (err: any) {
      return `抓取网页失败: ${err.message}`;
    }
  }

  if (tool === "call_api") {
    try {
      const apiParams = parseCallApiParam(param);
      if (!apiParams) return "call_api 参数解析失败，请确保使用合法 JSON 格式";
      const result = await callApi(apiParams);
      return `HTTP ${result.status}\n${result.data}`;
    } catch (err: any) {
      return `API 调用失败: ${err.message}`;
    }
  }

  if (tool === "get_weather") {
    const r = await getWeather(param);
    return `城市: ${r.city}, 温度: ${r.temperature}, 天气: ${r.weather}, 湿度: ${r.humidity}, 风速: ${r.wind}`;
  }

  if (tool === "get_news") {
    const type = param === "latest" ? "latest" : "hot";
    return formatNews(await getNews(type));
  }

  return `未知工具: ${tool}`;
}

export async function* runReActAgent(
  userQuestion: string,
  historyMessages: OpenAI.Chat.ChatCompletionMessageParam[] = []
): AsyncGenerator<TAOStep> {
  // 构建消息：system prompt + 历史上下文 + 本次问题
  const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [
    { role: "system", content: SYSTEM_PROMPT },
    ...historyMessages,
    { role: "user", content: userQuestion },
  ];

  const MAX_ITERATIONS = 8;

  for (let i = 0; i < MAX_ITERATIONS; i++) {
    const stream = await client.chat.completions.create({
      model: "qwen-max",
      messages,
      stream: true,
      max_tokens: 2000,
    });

    let fullResponse = "";
    let thoughtYielded = false;
    let thoughtBuf = "";
    let reachedAction = false;

    for await (const chunk of stream) {
      const delta = chunk.choices[0]?.delta?.content || "";
      fullResponse += delta;
      thoughtBuf += delta;

      // 流式输出 Thought 内容
      if (!reachedAction) {
        if (thoughtBuf.includes("Action:") || thoughtBuf.includes("Final Answer:")) {
          reachedAction = true;
        } else if (thoughtBuf.includes("Thought:") && delta) {
          thoughtYielded = true;
          yield { type: "thought", content: delta };
        }
      }
    }

    // 解析完整响应
    const hasFinalAnswer = /Final Answer:/i.test(fullResponse);
    const actionMatch = parseAction(fullResponse);

    // 提取 Final Answer 文本
    if (hasFinalAnswer) {
      const finalText = fullResponse.replace(/[\s\S]*Final Answer:/i, "").trim();
      yield { type: "answer", content: finalText };
      return;
    }

    // 执行 Action
    if (actionMatch) {
      yield { type: "action", content: `调用工具: ${actionMatch.tool}("${actionMatch.param}")` };
      const observation = await executeTool(actionMatch.tool, actionMatch.param);
      yield { type: "observation", content: observation };

      messages.push({ role: "assistant", content: fullResponse });
      messages.push({
        role: "user",
        content: `Observation: ${observation}\n请根据观察结果继续推理并给出 Final Answer。`,
      });
    } else {
      // 没有 action 也没有 final answer，直接输出
      yield { type: "answer", content: fullResponse };
      return;
    }
  }

  yield { type: "answer", content: "已达到最大迭代次数。" };
}
