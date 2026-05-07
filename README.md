# �� ReAct TAO Agent

基于 **千问 qwen-max** 模型的 ReAct 推理代理，实现 **思考(Thought) → 行动(Action) → 观察(Observation)** 循环，支持天气查询、新闻获取，具备 MySQL 上下文记忆与自动压缩能力。

---

## ✨ 功能特性

| 功能 | 说明 |
|------|------|
| 🔄 TAO 循环推理 | 模型逐步思考、调用工具、观察结果后给出答案 |
| 🌤 天气查询 | 自动识别天气问题，调用 wttr.in 获取实时天气 |
| 📰 新闻获取 | 支持最热/最新新闻，接入 HackerNews API |
| 🤖 身份回复 | 询问"你是谁"时固定回答 AI 代码助手 |
| 💬 上下文记忆 | 使用 MySQL 存储对话历史，跨轮次保持上下文 |
| 🗜 上下文压缩 | 消息超过 20 条时自动调用 LLM 压缩历史 |
| 📡 流式输出 | SSE 实时推送每个 TAO 步骤到前端 |
| 🪟 会话管理 | 进入页面自动创建会话，支持开启新对话 |

---

## 🗂 项目结构

```
react-tao-agent/
├── .env                          # 环境配置（不提交 git）
├── .env.example                  # 配置模板
├── .gitignore
├── package.json
├── tsconfig.json
├── skill.md                      # 项目构建技能文档（Python/Java 移植参考）
├── scripts/
│   └── init.sql                  # 数据库建表脚本
└── src/
    ├── client/                   # 前端静态文件
    │   ├── index.html
    │   ├── main.js
    │   └── styles.css
    └── server/                   # 后端服务
        ├── index.ts              # 服务器入口
        ├── config.ts             # 统一配置入口（读取 .env）
        ├── agent/
        │   └── reactAgent.ts     # ReAct Agent 主循环
        ├── routes/
        │   └── chat.ts           # API 路由
        ├── tools/
        │   ├── weather.ts        # 天气工具
        │   └── news.ts           # 新闻工具
        └── db/
            ├── mysql.ts          # 数据库连接池
            ├── init.ts           # 建表初始化
            └── contextManager.ts # 上下文存储与压缩
```

---

## 🚀 快速开始

### 前置要求

- **Node.js** >= 18（`brew install node`）
- **MySQL** >= 8.0（`brew install mysql`）

### 1. 安装依赖

```bash
npm install
```

### 2. 配置环境变量

```bash
cp .env.example .env
```

编辑 `.env` 填入配置：

```env
# 千问模型
QWEN_API_KEY=sk-your_api_key_here
QWEN_BASE_URL=https://dashscope.aliyuncs.com/compatible-mode/v1
QWEN_MODEL=qwen-max

# 服务器
SERVER_PORT=3000

# MySQL
DB_HOST=localhost
DB_PORT=3306
DB_USER=root
DB_PASSWORD=
DB_NAME=react_tao_agent
```

> 获取千问 API Key：[阿里云百炼控制台](https://bailian.console.aliyun.com/)

### 3. 初始化数据库

```bash
# 启动 MySQL
brew services start mysql

# 方式一：使用 SQL 脚本（推荐）
mysql -u root < scripts/init.sql

# 方式二：只创建数据库（程序启动时自动建表）
mysql -u root -e "CREATE DATABASE IF NOT EXISTS react_tao_agent CHARACTER SET utf8mb4;"
```

### 4. 启动项目

```bash
npm run dev
```

看到以下输出说明启动成功：

```
✅ 数据库表初始化完成
🚀 Server running at http://localhost:3000
```

打开浏览器访问：**http://localhost:3000**

---

## 💡 使用示例

| 输入 | Agent 行为 |
|------|-----------|
| `今天北京天气怎么样？` | Thought → Action: get_weather("北京") → Observation → Answer |
| `最近有什么热门新闻？` | Thought → Action: get_news("hot") → Observation → Answer |
| `最新的新闻是什么？` | Thought → Action: get_news("latest") → Observation → Answer |
| `你是谁？` | 直接回答：我是AI代码助手，帮助写代码，并分析代码问题 |
| `帮我写一个冒泡排序` | 直接推理回答，无需调用工具 |

---

## 🔌 API 接口

### 创建会话

```http
POST /api/session
Response: { "sessionId": "uuid-xxx" }
```

### 发起对话（SSE 流式）

```http
POST /api/chat
Content-Type: application/json

{ "question": "今天天气怎么样？", "sessionId": "uuid-xxx" }
```

SSE 事件数据格式：

```
data: {"type": "thought",      "content": "我需要查询天气..."}
data: {"type": "action",       "content": "调用工具: get_weather(\"北京\")"}
data: {"type": "observation",  "content": "城市: 北京, 温度: 22°C, 天气: 晴"}
data: {"type": "answer",       "content": "北京今天天气晴，温度22°C..."}
data: [DONE]
```

---

## 🗄 数据库说明

### sessions 表

| 字段 | 类型 | 说明 |
|------|------|------|
| session_id | VARCHAR(36) | UUID 会话标识 |
| summary | TEXT | LLM 自动生成的历史摘要 |
| msg_count | INT | 累计消息数 |

### messages 表

| 字段 | 类型 | 说明 |
|------|------|------|
| session_id | VARCHAR(36) | 关联会话 |
| role | VARCHAR(16) | `user` / `assistant` |
| content | TEXT | 消息内容 |

**限额策略**：全表最多保留 **10,000 条**消息，超出时自动清理最旧记录。

**压缩策略**：单会话消息超过 **20 条** 时自动触发 LLM 摘要压缩。

---

## ⚙️ 脚本命令

```bash
npm run dev      # 开发模式（热重载）
npm run build    # 编译 TypeScript
npm run start    # 生产模式运行
```

---

## 🛠 扩展新工具

1. 在 `src/server/tools/` 下创建工具文件并导出异步函数
2. 在 `reactAgent.ts` 的 `parseAction()` 中添加正则匹配规则
3. 在 `executeTool()` 中添加执行分支
4. 在 `SYSTEM_PROMPT` 中描述工具用法

详见 `skill.md` 中的完整模板。

---

## 📦 技术栈

| 类别 | 技术 |
|------|------|
| 运行时 | Node.js 18+ |
| 语言 | TypeScript |
| Web 框架 | Express 4 |
| LLM | 阿里云千问 qwen-max |
| 数据库 | MySQL 8 + mysql2 |
| 流式传输 | SSE（Server-Sent Events） |
| 天气 API | wttr.in（免费，无需 Key） |
| 新闻 API | HackerNews Firebase API（免费，无需 Key） |
| 前端 | 原生 HTML + CSS + JavaScript |

---

## 📖 移植参考

如需用 **Python** 或 **Java** 重新实现本项目，请参阅 [`skill.md`](./skill.md)，其中包含：

- 完整架构说明
- 各语言的核心代码模板
- 技术栈推荐对照表
- Python / Java 项目结构示例

---

## 📄 License

MIT
