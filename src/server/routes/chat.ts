import { Router, Request, Response, Express } from "express";
import { runReActAgent } from "../agent/reactAgent";
import {
  createSession,
  sessionExists,
  addMessage,
  getContextMessages,
} from "../db/contextManager";

const router = Router();

// ── POST /api/session ── 创建新会话
router.post("/session", async (req: Request, res: Response) => {
  try {
    const sessionId = await createSession();
    res.json({ sessionId });
  } catch (err: any) {
    res.status(500).json({ error: "创建会话失败: " + err.message });
  }
});

// ── POST /api/chat ── 对话（SSE 流式）
router.post("/chat", async (req: Request, res: Response) => {
  const { question, sessionId } = req.body;

  if (!question) {
    res.status(400).json({ error: "question is required" });
    return;
  }
  if (!sessionId) {
    res.status(400).json({ error: "sessionId is required" });
    return;
  }

  // 验证 session 是否存在
  const exists = await sessionExists(sessionId);
  if (!exists) {
    res.status(404).json({ error: "会话不存在，请刷新页面重新开始" });
    return;
  }

  // SSE 响应头
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.flushHeaders();

  try {
    // 加载该会话的历史上下文
    const historyMessages = await getContextMessages(sessionId);

    // 保存用户消息
    await addMessage(sessionId, "user", question);

    // 运行 Agent，收集完整回答
    let fullAnswer = "";

    for await (const step of runReActAgent(question, historyMessages)) {
      res.write(`data: ${JSON.stringify(step)}\n\n`);
      if (step.type === "answer") {
        fullAnswer += step.content;
      }
    }

    // 保存助手回答
    if (fullAnswer) {
      await addMessage(sessionId, "assistant", fullAnswer);
    }

    res.write("data: [DONE]\n\n");
  } catch (err: any) {
    res.write(
      `data: ${JSON.stringify({ type: "error", content: err.message })}\n\n`
    );
  } finally {
    res.end();
  }
});

export const setChatRoutes = (app: Express) => {
  app.use("/api", router);
};
