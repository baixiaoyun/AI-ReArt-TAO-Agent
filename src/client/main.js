const chatBox = document.getElementById("chatBox");
const questionInput = document.getElementById("questionInput");
const sendBtn = document.getElementById("sendBtn");
const sessionIdEl = document.getElementById("sessionIdDisplay");
const newSessionBtn = document.getElementById("newSessionBtn");

let currentSessionId = null;
let activeElements = {};

// ── 初始化：进入页面自动创建 session ──
async function initSession() {
  try {
    const resp = await fetch("/api/session", { method: "POST" });
    const data = await resp.json();
    if (data.sessionId) {
      currentSessionId = data.sessionId;
      sessionIdEl.textContent = "会话: " + data.sessionId.slice(0, 8) + "...";
      sessionIdEl.title = data.sessionId;
    }
  } catch (err) {
    sessionIdEl.textContent = "⚠️ 数据库未连接（仅当前对话有效）";
    sessionIdEl.style.color = "#f87171";
  }
}

// ── 新对话 ──
newSessionBtn.addEventListener("click", async () => {
  chatBox.innerHTML = `<div class="welcome">
    <p>👋 你好！我是 ReAct Agent，可以帮你查询天气或回答问题。</p>
    <p>试试问：<strong>今天北京天气怎么样？</strong></p>
  </div>`;
  activeElements = {};
  await initSession();
});

// ── Enter 发送 ──
questionInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) sendQuestion();
});

// ── 发送问题 ──
async function sendQuestion() {
  const question = questionInput.value.trim();
  if (!question || sendBtn.disabled) return;

  const welcome = chatBox.querySelector(".welcome");
  if (welcome) welcome.remove();

  questionInput.value = "";
  sendBtn.disabled = true;
  activeElements = {};

  // 用户气泡
  const group = document.createElement("div");
  group.className = "message-group";
  group.innerHTML = `<div class="user-bubble">${escapeHtml(question)}</div>`;
  chatBox.appendChild(group);

  const stepsContainer = document.createElement("div");
  stepsContainer.className = "message-group";
  chatBox.appendChild(stepsContainer);
  scrollToBottom();

  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question, sessionId: currentSessionId }),
    });

    if (!response.ok) {
      const err = await response.json();
      stepsContainer.innerHTML += `<div class="error-msg">❌ ${escapeHtml(err.error || "请求失败")}</div>`;
      return;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop();
      for (const line of lines) {
        if (!line.startsWith("data: ")) continue;
        const data = line.slice(6).trim();
        if (data === "[DONE]") break;
        try {
          const step = JSON.parse(data);
          handleStep(step, stepsContainer);
          scrollToBottom();
        } catch (e) {}
      }
    }
  } catch (err) {
    stepsContainer.innerHTML += `<div class="error-msg">❌ 请求失败: ${err.message}</div>`;
  } finally {
    document.querySelectorAll(".cursor").forEach((c) => c.remove());
    sendBtn.disabled = false;
    scrollToBottom();
  }
}

function handleStep(step, container) {
  const { type, content } = step;
  if (type === "thought") {
    if (!activeElements.thought) {
      activeElements.thought = createStepEl("thought", "💭 思考 (Thought)", "");
      container.appendChild(activeElements.thought.wrapper);
    }
    appendStreamText(activeElements.thought.contentEl, content);
  } else if (type === "action") {
    if (activeElements.thought) { removeCursor(activeElements.thought.contentEl); activeElements.thought = null; }
    const el = createStepEl("action", "⚡ 行动 (Action)", content);
    container.appendChild(el.wrapper);
  } else if (type === "observation") {
    const el = createStepEl("observation", "🔍 观察 (Observation)", content);
    container.appendChild(el.wrapper);
    activeElements.thought = null;
  } else if (type === "answer") {
    if (activeElements.thought) { removeCursor(activeElements.thought.contentEl); activeElements.thought = null; }
    if (!activeElements.answer) {
      activeElements.answer = createStepEl("answer", "✅ 最终答案", "");
      container.appendChild(activeElements.answer.wrapper);
    }
    appendStreamText(activeElements.answer.contentEl, content);
  } else if (type === "error") {
    container.innerHTML += `<div class="error-msg">❌ ${escapeHtml(content)}</div>`;
  }
}

function createStepEl(type, label, content) {
  const icons = { thought: "💭", action: "⚡", observation: "🔍", answer: "✅" };
  const wrapper = document.createElement("div");
  wrapper.className = `tao-step step-${type}`;
  const iconDiv = document.createElement("div");
  iconDiv.className = "step-icon";
  iconDiv.textContent = icons[type];
  const card = document.createElement("div");
  card.className = "step-card";
  const labelDiv = document.createElement("div");
  labelDiv.className = "step-label";
  labelDiv.textContent = label;
  const contentEl = document.createElement("div");
  contentEl.className = "step-content";
  if (content) {
    contentEl.textContent = content;
  } else {
    const cursor = document.createElement("span");
    cursor.className = "cursor";
    contentEl.appendChild(cursor);
  }
  card.appendChild(labelDiv);
  card.appendChild(contentEl);
  wrapper.appendChild(iconDiv);
  wrapper.appendChild(card);
  return { wrapper, contentEl };
}

function appendStreamText(el, text) {
  const cursor = el.querySelector(".cursor");
  if (cursor) cursor.remove();
  el.appendChild(document.createTextNode(text));
  const newCursor = document.createElement("span");
  newCursor.className = "cursor";
  el.appendChild(newCursor);
}
function removeCursor(el) { const c = el.querySelector(".cursor"); if (c) c.remove(); }
function scrollToBottom() { chatBox.scrollTop = chatBox.scrollHeight; }
function escapeHtml(str) {
  return str.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
}

// 启动
initSession();
