# Skill: ReAct TAO Agent 项目构建指南

> 本文件总结了构建一个完整 ReAct TAO Agent 项目的核心知识、架构设计和实现模式。
> 适用于使用 **Node.js/TypeScript**、**Python**、**Java** 重新生成同类项目。

---

## 一、项目核心概念

### ReAct 模式（TAO 循环）

```
用户提问
   ↓
Thought（思考）：模型分析问题，决定是否需要调用工具
   ↓
Action（行动）：调用外部工具（天气、新闻等）
   ↓
Observation（观察）：获取工具返回结果
   ↓
（循环直到有足够信息）
   ↓
Final Answer（最终回答）：输出答案给用户
```

### System Prompt 设计模板

```
你是一个 AI 代码助手，帮助写代码，并分析代码问题。同时你也是一个 ReAct Agent。

当用户询问身份时，直接回答：
Final Answer: 我是AI代码助手，帮助写代码，并分析代码问题

可用工具：
1. get_weather("城市名") — 查询天气
2. get_news("hot")      — 最热新闻
3. get_news("latest")   — 最新新闻

输出格式（严格遵守）：
Thought: 思考内容
Action: 工具名("参数")
（等待 Observation 后继续）
Final Answer: 最终答案

规则：每次只能有一个 Action 或 Final Answer
```

---

## 二、技术架构

```
┌─────────────────────────────────────────┐
│              前端 (HTML/JS)              │
│  - 用户输入框                            │
│  - SSE 流式接收 TAO 步骤                 │
│  - 会话管理（自动创建/新对话）            │
└────────────────┬────────────────────────┘
                 │ HTTP / SSE
┌────────────────▼────────────────────────┐
│           后端 API Server                │
│  POST /api/session  — 创建会话           │
│  POST /api/chat     — 流式对话           │
└────┬──────────────────────┬─────────────┘
     │                      │
┌────▼─────┐         ┌──────▼──────────┐
│ ReAct    │         │  MySQL          │
│ Agent    │         │  - sessions 表  │
│ (LLM)    │         │  - messages 表  │
└────┬─────┘         │  上下文压缩      │
     │               │  最多1W条记录    │
┌────▼─────────────┐ └─────────────────┘
│   工具层 Tools    │
│  - 天气 wttr.in  │
│  - 新闻 HackerNews│
└──────────────────┘
```

---

## 三、核心实现模式

### 3.1 Action 解析（正则匹配）

```python
# Python 实现
import re

def parse_action(text: str):
    weather = re.search(r'Action:\s*get_weather\(["\']?([^"\')\n]+)["\']?\)', text, re.I)
    if weather:
        return {"tool": "get_weather", "param": weather.group(1).strip()}
    
    news = re.search(r'Action:\s*get_news\(["\']?(hot|latest)["\']?\)', text, re.I)
    if news:
        return {"tool": "get_news", "param": news.group(1).strip().lower()}
    
    return None
```

```java
// Java 实现
import java.util.regex.*;

public Map<String, String> parseAction(String text) {
    Pattern weatherPat = Pattern.compile(
        "Action:\\s*get_weather\\([\"']?([^\"')\\n]+)[\"']?\\)", Pattern.CASE_INSENSITIVE);
    Matcher m = weatherPat.matcher(text);
    if (m.find()) return Map.of("tool", "get_weather", "param", m.group(1).trim());

    Pattern newsPat = Pattern.compile(
        "Action:\\s*get_news\\([\"']?(hot|latest)[\"']?\\)", Pattern.CASE_INSENSITIVE);
    m = newsPat.matcher(text);
    if (m.find()) return Map.of("tool", "get_news", "param", m.group(1).trim().toLowerCase());

    return null;
}
```

### 3.2 ReAct Agent 主循环

```python
# Python 实现（生成器流式输出）
async def run_react_agent(question: str, history: list):
    messages = [
        {"role": "system", "content": SYSTEM_PROMPT},
        *history,
        {"role": "user", "content": question},
    ]
    
    for _ in range(5):  # 最大迭代次数
        full_response = ""
        # 流式调用 LLM
        async for chunk in call_llm_stream(messages):
            full_response += chunk
            # 实时 yield thought 内容
            if "Action:" not in full_response and "Final Answer:" not in full_response:
                yield {"type": "thought", "content": chunk}
        
        # 解析响应
        if "Final Answer:" in full_response:
            answer = full_response.split("Final Answer:")[-1].strip()
            yield {"type": "answer", "content": answer}
            return
        
        action = parse_action(full_response)
        if action:
            yield {"type": "action", "content": f'调用: {action["tool"]}("{action["param"]}')'}
            result = await execute_tool(action["tool"], action["param"])
            yield {"type": "observation", "content": result}
            messages.append({"role": "assistant", "content": full_response})
            messages.append({"role": "user", "content": f"Observation: {result}\n请继续推理。"})
        else:
            yield {"type": "answer", "content": full_response}
            return
```

### 3.3 SSE 流式输出（服务端）

```python
# Python / FastAPI
from fastapi.responses import StreamingResponse
import json

@app.post("/api/chat")
async def chat(req: ChatRequest):
    async def event_generator():
        async for step in run_react_agent(req.question, history):
            yield f"data: {json.dumps(step, ensure_ascii=False)}\n\n"
        yield "data: [DONE]\n\n"
    
    return StreamingResponse(event_generator(), media_type="text/event-stream")
```

```java
// Java / Spring Boot
@PostMapping(value = "/api/chat", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
public Flux<String> chat(@RequestBody ChatRequest req) {
    return reactAgentService.runAgent(req.getQuestion(), req.getSessionId())
        .map(step -> "data: " + toJson(step) + "\n\n")
        .concatWith(Mono.just("data: [DONE]\n\n"));
}
```

### 3.4 上下文压缩策略

```
触发条件: 会话消息数 > 20 条
压缩逻辑:
  1. 取最旧的 (total - 6) 条消息
  2. 拼接成对话文本，调用 LLM 生成摘要（≤500字）
  3. 合并旧摘要 + 新摘要，存入 sessions.summary
  4. 删除已压缩的消息记录
上下文结构: [system prompt] + [摘要(可选)] + [最近6条消息] + [当前问题]
```

---

## 四、数据库设计

```sql
-- 会话表
CREATE TABLE sessions (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  session_id VARCHAR(36) NOT NULL UNIQUE,  -- UUID
  summary    TEXT DEFAULT NULL,            -- LLM 压缩摘要
  msg_count  INT DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- 消息表（全表最多 10,000 条）
CREATE TABLE messages (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  session_id VARCHAR(36) NOT NULL,
  role       VARCHAR(16) NOT NULL,   -- user / assistant
  content    TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_session_id (session_id),
  INDEX idx_created_at (created_at)
);
```

---

## 五、工具接入规范

### 天气工具（免费，无需 Key）
- **接口**: `https://wttr.in/{城市}?format=j1`
- **返回**: 温度、天气描述、湿度、风速

### 新闻工具（HackerNews 公开 API，无需 Key）
- **热门**: `https://hacker-news.firebaseio.com/v0/topstories.json`
- **最新**: `https://hacker-news.firebaseio.com/v0/newstories.json`
- **详情**: `https://hacker-news.firebaseio.com/v0/item/{id}.json`

### 扩展新工具模板
```python
# 1. 实现工具函数
async def get_xxx(param: str) -> str:
    # 调用外部 API，返回字符串结果
    ...

# 2. 在 parse_action 中添加正则匹配
# Action: get_xxx("参数")

# 3. 在 execute_tool 中添加分支
if tool == "get_xxx":
    return await get_xxx(param)

# 4. 在 System Prompt 中说明用法
```

---

## 六、配置文件规范（.env）

```env
# 服务器
SERVER_PORT=3000

# 千问模型（阿里云）
QWEN_API_KEY=sk-xxxxxxxxxxxxxxxx
QWEN_BASE_URL=https://dashscope.aliyuncs.com/compatible-mode/v1
QWEN_MODEL=qwen-max

# MySQL
DB_HOST=localhost
DB_PORT=3306
DB_USER=root
DB_PASSWORD=
DB_NAME=react_tao_agent
```

> ⚠️ `.env` 不提交 git，仅提交 `.env.example`

---

## 七、各语言技术栈推荐

| 模块 | Node.js/TS | Python | Java |
|------|-----------|--------|------|
| Web 框架 | Express | FastAPI | Spring Boot |
| LLM 调用 | openai SDK | openai SDK | OkHttp + 手动 SSE |
| 数据库 | mysql2 | SQLAlchemy / aiomysql | MyBatis / JPA |
| 流式输出 | res.write SSE | StreamingResponse | Flux (WebFlux) |
| 环境配置 | dotenv | python-dotenv | application.yml |
| UUID | uuid 库 | uuid 模块 | UUID.randomUUID() |

---

## 八、前端 SSE 消费模式（通用）

```javascript
const response = await fetch("/api/chat", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ question, sessionId }),
});

const reader = response.body.getReader();
const decoder = new TextDecoder();
let buffer = "";

while (true) {
  const { done, value } = await reader.read();
  if (done) break;
  buffer += decoder.decode(value, { stream: true });
  const lines = buffer.split("\n");
  buffer = lines.pop(); // 保留不完整行
  for (const line of lines) {
    if (!line.startsWith("data: ")) continue;
    const data = line.slice(6).trim();
    if (data === "[DONE]") return;
    const step = JSON.parse(data);
    // step.type: "thought" | "action" | "observation" | "answer" | "error"
    handleStep(step);
  }
}
```

---

## 九、Python 快速启动模板

```bash
# 安装依赖
pip install fastapi uvicorn openai mysql-connector-python python-dotenv aiohttp

# 项目结构
react-tao-agent-python/
├── .env
├── main.py          # FastAPI 入口
├── config.py        # 配置加载
├── agent.py         # ReAct Agent 主循环
├── tools/
│   ├── weather.py
│   └── news.py
├── db/
│   ├── connection.py
│   └── context_manager.py
└── static/          # 前端文件（复用）
```

## 十、Java 快速启动模板

```bash
# Maven 依赖
spring-boot-starter-web
spring-boot-starter-webflux   # 流式响应
spring-boot-starter-data-jpa  # 数据库
mysql-connector-j
openai-java                   # 或手动封装 HTTP 调用

# 项目结构
react-tao-agent-java/
├── src/main/
│   ├── resources/application.yml  # 配置文件
│   └── java/com/example/
│       ├── controller/ChatController.java
│       ├── service/ReactAgentService.java
│       ├── tools/WeatherTool.java
│       ├── tools/NewsTool.java
│       └── db/ContextManager.java
└── src/main/resources/static/     # 前端文件（复用）
```
