import pool from "./mysql";

/**
 * 初始化数据库表结构
 * - sessions: 存储会话信息和压缩后的摘要
 * - messages: 存储每条对话消息，最多保留 10000 条
 */
export async function initDB(): Promise<void> {
  const conn = await pool.getConnection();
  try {
    // 创建 sessions 表
    await conn.execute(`
      CREATE TABLE IF NOT EXISTS sessions (
        id          INT AUTO_INCREMENT PRIMARY KEY,
        session_id  VARCHAR(36)  NOT NULL UNIQUE COMMENT '会话唯一ID',
        summary     TEXT         DEFAULT NULL   COMMENT '历史消息压缩摘要',
        msg_count   INT          DEFAULT 0      COMMENT '消息总数',
        created_at  DATETIME     DEFAULT CURRENT_TIMESTAMP,
        updated_at  DATETIME     DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_session_id (session_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='对话会话表';
    `);

    // 创建 messages 表
    await conn.execute(`
      CREATE TABLE IF NOT EXISTS messages (
        id          INT AUTO_INCREMENT PRIMARY KEY,
        session_id  VARCHAR(36)  NOT NULL          COMMENT '所属会话ID',
        `role`        VARCHAR(16)  NOT NULL          COMMENT 'user / assistant / system',
        content     TEXT         NOT NULL          COMMENT '消息内容',
        created_at  DATETIME     DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_session_id (session_id),
        INDEX idx_created_at (created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='对话消息表';
    `);

    console.log("✅ 数据库表初始化完成");
  } catch (err: any) {
    console.error("❌ 数据库初始化失败:", err.message);
    throw err;
  } finally {
    conn.release();
  }
}
