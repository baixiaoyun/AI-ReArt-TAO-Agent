import express from "express";
import cors from "cors";
import path from "path";
import { setChatRoutes } from "./routes/chat";
import { initDB } from "./db/init";
import { SERVER_PORT } from "./config";

const app = express();
const PORT = SERVER_PORT;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "../client")));

setChatRoutes(app);

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "../client/index.html"));
});

// 先初始化数据库，再启动服务
initDB()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`🚀 Server running at http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error("❌ 数据库连接失败，请检查 MySQL 配置:", err.message);
    console.error("👉 请确保 MySQL 已启动，并配置正确的 DB_HOST / DB_USER / DB_PASSWORD / DB_NAME 环境变量");
    process.exit(1);
  });
