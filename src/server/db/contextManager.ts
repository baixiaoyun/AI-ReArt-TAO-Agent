import { v4 as uuidv4 } from "uuid";
import OpenAI from "openai";
import pool from "./mysql";
import { QWEN_API_KEY, QWEN_BASE_URL, QWEN_MODEL } from "../config";

// 触发上下文压缩的消息条数阈值
const COMPRESS_THRESHOLD = 20;
// 压缩时保留最近的消息条数（不参与压缩）
const KEEP_RECENT = 6;
// 全表最大消息条数
const MAX_TABLE_RECORDS = 10000;

const client = new OpenAI({
  apiKey: QWEN_API_KEY,
  baseURL: QWEN_BASE_URL,
});

// ─────────────────────────────────────────────
// 会话管理
// ─────────────────────────────────────────────

/** 创建新会话，返回 session_id */
export async function createSession(): Promise<string> {
  const sessionId = uuidv4();
  await pool.execute(
    "INSERT INTO sessions (session_id) VALUES (?)",
    [sessionId]
  );
  // 每次创建会话时清理超限记录
  await cleanupOldRecords();
  return sessionId;
}

/** 判断会话是否存在 */
export async function sessionExists(sessionId: string): Promise<boolean> {
  const [rows]: any = await pool.execute(
    "SELECT id FROM sessions WHERE session_id = ? LIMIT 1",
    [sessionId]
  );
  return rows.length > 0;
}

// ─────────────────────────────────────────────
// 消息读写
// ─────────────────────────────────────────────

/** 追加一条消息到指定会话 */
export async function addMessage(
  sessionId: string,
  role: "user" | "assistant",
  content: string
): Promise<void> {
  await pool.execute(
    "INSERT INTO messages (session_id, role, content) VALUES (?, ?, ?)",
    [sessionId, role, content]
  );
  await pool.execute(
    "UPDATE sessions SET msg_count = msg_count + 1, updated_at = NOW() WHERE session_id = ?",
    [sessionId]
  );

  // 检查该会话消息数，超过阈值则压缩
  const [countRows]: any = await pool.execute(
    "SELECT COUNT(*) AS cnt FROM messages WHERE session_id = ?",
    [sessionId]
  );
  const count: number = countRows[0].cnt;
  if (count > COMPRESS_THRESHOLD) {
    await compressContext(sessionId, count);
  }
}

/**
 * 获取会话的完整上下文，供 LLM 使用
 * 结构：[system(摘要)?] + [最近 N 条消息]
 */
export async function getContextMessages(
  sessionId: string
): Promise<OpenAI.Chat.ChatCompletionMessageParam[]> {
  // 查询摘要
  const [sessionRows]: any = await pool.execute(
    "SELECT summary FROM sessions WHERE session_id = ?",
    [sessionId]
  );
  const summary: string | null = sessionRows[0]?.summary || null;

  // 查询最近消息
  const [msgRows]: any = await pool.execute(
    `SELECT role, content FROM messages
     WHERE session_id = ?
     ORDER BY created_at ASC`,
    [sessionId]
  );

  const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [];

  // 将摘要注入 system 消息
  if (summary) {
    messages.push({
      role: "system",
      content: `【历史对话摘要】\n${summary}`,
    });
  }

  // 追加近期消息
  for (const row of msgRows) {
    messages.push({ role: row.role, content: row.content });
  }

  return messages;
}

// ─────────────────────────────────────────────
// 上下文压缩
// ─────────────────────────────────────────────

/**
 * 压缩上下文：
 * 1. 取最旧的 (total - KEEP_RECENT) 条消息
 * 2. 用 LLM 生成摘要并合并到 session.summary
 * 3. 删除已压缩的消息
 */
async function compressContext(sessionId: string, total: number): Promise<void> {
  const toCompressCount = total - KEEP_RECENT;
  if (toCompressCount <= 0) return;

  // 取需要压缩的旧消息
  const [oldRows]: any = await pool.execute(
    `SELECT id, role, content FROM messages
     WHERE session_id = ?
     ORDER BY created_at ASC
     LIMIT ?`,
    [sessionId, toCompressCount]
  );
  if (oldRows.length === 0) return;

  // 拼接消息文本
  const dialogText = oldRows
    .map((m: any) => `${m.role === "user" ? "用户" : "助手"}: ${m.content}`)
    .join("\n");

  // 获取已有摘要
  const [sessionRows]: any = await pool.execute(
    "SELECT summary FROM sessions WHERE session_id = ?",
    [sessionId]
  );
  const existingSummary: string = sessionRows[0]?.summary || "";

  // 用 LLM 压缩
  let newSummary = existingSummary;
  try {
    const prompt = existingSummary
      ? `已有历史摘要：\n${existingSummary}\n\n新的对话内容：\n${dialogText}\n\n请将以上内容合并压缩成简洁摘要，保留关键信息、决策和结论，用中文回答，不超过500字。`
      : `请将以下对话压缩成简洁摘要，保留关键信息、决策和结论，用中文回答，不超过500字：\n${dialogText}`;

    const resp = await client.chat.completions.create({
      model: QWEN_MODEL,
      messages: [{ role: "user", content: prompt }],
      max_tokens: 600,
    });
    newSummary = resp.choices[0]?.message?.content || existingSummary;
  } catch (e) {
    console.warn("⚠️ 上下文压缩失败，跳过：", e);
    return;
  }

  // 更新摘要
  await pool.execute(
    "UPDATE sessions SET summary = ? WHERE session_id = ?",
    [newSummary, sessionId]
  );

  // 删除已压缩的消息
  const ids: number[] = oldRows.map((m: any) => m.id);
  await pool.execute(
    `DELETE FROM messages WHERE id IN (${ids.map(() => "?").join(",")})`,
    ids
  );

  console.log(`🗜️  会话 ${sessionId} 上下文已压缩，删除 ${ids.length} 条旧消息`);
}

// ─────────────────────────────────────────────
// 全表限额清理（最多保留 10000 条）
// ─────────────────────────────────────────────

async function cleanupOldRecords(): Promise<void> {
  try {
    const [countRows]: any = await pool.execute(
      "SELECT COUNT(*) AS cnt FROM messages"
    );
    const total: number = countRows[0].cnt;
    if (total <= MAX_TABLE_RECORDS) return;

    const deleteCount = total - MAX_TABLE_RECORDS;
    await pool.execute(
      `DELETE FROM messages
       WHERE id IN (
         SELECT id FROM (
           SELECT id FROM messages ORDER BY created_at ASC LIMIT ?
         ) AS t
       )`,
      [deleteCount]
    );
    console.log(`🧹 全表清理：删除最旧的 ${deleteCount} 条消息，保持总量 ≤ ${MAX_TABLE_RECORDS}`);
  } catch (e) {
    console.warn("⚠️ 全表清理失败：", e);
  }
}
