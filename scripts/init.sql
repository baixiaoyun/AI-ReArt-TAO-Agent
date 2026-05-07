-- ============================================================
-- ReAct TAO Agent 数据库初始化脚本
-- 数据库: react_tao_agent
-- ============================================================

-- 创建数据库（如不存在）
CREATE DATABASE IF NOT EXISTS `react_tao_agent`
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE `react_tao_agent`;

-- ------------------------------------------------------------
-- 1. sessions 表 —— 存储会话信息与历史压缩摘要
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `sessions` (
  `id`         INT          NOT NULL AUTO_INCREMENT        COMMENT '自增主键',
  `session_id` VARCHAR(36)  NOT NULL                       COMMENT '会话唯一 UUID',
  `summary`    TEXT         DEFAULT NULL                   COMMENT '历史消息压缩摘要（由 LLM 生成）',
  `msg_count`  INT          NOT NULL DEFAULT 0             COMMENT '该会话累计消息数',
  `created_at` DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE  KEY `uk_session_id` (`session_id`),
  INDEX       `idx_created_at` (`created_at`)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci
  COMMENT='对话会话表';

-- ------------------------------------------------------------
-- 2. messages 表 —— 存储每轮对话消息，全表最多保留 10,000 条
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `messages` (
  `id`         INT          NOT NULL AUTO_INCREMENT        COMMENT '自增主键',
  `session_id` VARCHAR(36)  NOT NULL                       COMMENT '所属会话 UUID',
  `role`       VARCHAR(16)  NOT NULL                       COMMENT '角色: user / assistant',
  `content`    TEXT         NOT NULL                       COMMENT '消息内容',
  `created_at` DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  INDEX `idx_session_id` (`session_id`),
  INDEX `idx_created_at` (`created_at`)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci
  COMMENT='对话消息表（全表最多保留 10000 条）';
