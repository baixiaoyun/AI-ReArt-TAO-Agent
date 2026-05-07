import axios from "axios";

export interface NewsItem {
  title: string;
  source: string;
  url: string;
  publishedAt: string;
}

export interface NewsResult {
  type: "hot" | "latest";
  items: NewsItem[];
}

export async function getNews(type: "hot" | "latest" = "hot"): Promise<NewsResult> {
  try {
    const endpoint = type === "hot"
      ? "https://hacker-news.firebaseio.com/v0/topstories.json"
      : "https://hacker-news.firebaseio.com/v0/newstories.json";

    const idsRes = await axios.get<number[]>(endpoint, { timeout: 8000 });
    const ids = idsRes.data.slice(0, 5);

    const items: NewsItem[] = await Promise.all(
      ids.map(async (id) => {
        const itemRes = await axios.get(
          `https://hacker-news.firebaseio.com/v0/item/${id}.json`,
          { timeout: 6000 }
        );
        const d = itemRes.data;
        return {
          title: d.title || "无标题",
          source: d.by || "未知来源",
          url: d.url || `https://news.ycombinator.com/item?id=${id}`,
          publishedAt: d.time
            ? new Date(d.time * 1000).toLocaleString("zh-CN")
            : "未知时间",
        };
      })
    );

    return { type, items };
  } catch (error) {
    return {
      type,
      items: [{ title: "获取新闻失败，请检查网络连接", source: "系统", url: "", publishedAt: new Date().toLocaleString("zh-CN") }],
    };
  }
}

export function formatNews(result: NewsResult): string {
  const label = result.type === "hot" ? "最热新闻" : "最新新闻";
  const lines = result.items.map(
    (item, i) =>
      `${i + 1}. ${item.title} | 来源: ${item.source} | 时间: ${item.publishedAt}${item.url ? " | " + item.url : ""}`
  );
  return `${label}:\n${lines.join("\n")}`;
}
