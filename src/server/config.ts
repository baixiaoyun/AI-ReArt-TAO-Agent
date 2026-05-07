import dotenv from "dotenv";
import path from "path";

// 加载项目根目录下的 .env 文件
dotenv.config({ path: path.resolve(__dirname, "../../.env") });

// ── 服务器配置 ────────────────────────────────
export const SERVER_PORT = parseInt(process.env.SERVER_PORT || "3000", 10);

// ── 千问模型配置 ──────────────────────────────
export const QWEN_API_KEY  = process.env.QWEN_API_KEY  || "";
export const QWEN_BASE_URL = process.env.QWEN_BASE_URL || "https://dashscope.aliyuncs.com/compatible-mode/v1";
export const QWEN_MODEL    = process.env.QWEN_MODEL    || "qwen-max";

// ── MySQL 数据库配置 ───────────────────────────
export const DB_CONFIG = {
  host:             process.env.DB_HOST     || "localhost",
  port:             parseInt(process.env.DB_PORT || "3306", 10),
  user:             process.env.DB_USER     || "root",
  password:         process.env.DB_PASSWORD || "",
  database:         process.env.DB_NAME     || "react_tao_agent",
  waitForConnections: true,
  connectionLimit:  10,
  queueLimit:       0,
  timezone:         "+08:00",
};

// 启动时校验必要配置
if (!QWEN_API_KEY) {
  console.error("❌ 缺少配置: QWEN_API_KEY，请检查 .env 文件");
  process.exit(1);
}
