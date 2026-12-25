"use client";

/**
 * Client-side chat box. Owns message state + SSE fetch loop.
 *
 * The browser sends `POST /api/chat` with `{message}`, parses the
 * `text/event-stream` response, and:
 *   - appends `delta.text` chunks to the most recent assistant bubble
 *   - renders `result.candidates` as beer cards (labelImage + brewery + score)
 *   - keeps the photo on the original message and folds unselected rows
 *
 * State is intentionally local — v1 has no conversation history, no
 * persistence, no auth. The chat reloads on every page navigation.
 */

import { useEffect, useRef, useState } from "react";
import { compressImage } from "@/lib/image/compress";
import { selectVisibleCards } from "./visible-cards";

type Attachment = {
  dataUrl: string;
  name: string;
  type: string;
};

type Message = {
  id: string;
  role: "user" | "assistant";
  text: string;
  attachment?: Attachment;
  thinking?: string[];
};

// 会话 ID:同一浏览器标签页内保持稳定,多轮追问(「第2款呢」)才有上下文
function getConvId(): string {
  try {
    const k = "beerlens-conv-id";
    let id = sessionStorage.getItem(k);
    if (!id) {
      id = `conv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      sessionStorage.setItem(k, id);
    }
    return id;
  } catch {
    return `conv_${Date.now().toString(36)}`;
  }
}

type Meta = { skill_id: string; reason?: string; params?: Record<string, unknown> };

type BeerCard = {
  candidateId: string;
  menuIndex?: number;
  price?: number | null;
  volumeMl?: number | null;
  currency?: string | null;
  displayName: string;
  brewery?: string;
  style?: string;
  abv?: number | null;
  ratingCheckedAt?: string | null;
  untappdScore?: number | null;
  untappdRatingCount?: number | null;
  untappdUrl?: string | null;
  labelImage?: string | null;
  worthScore?: number;
  fitScore?: number;
  reason?: string;
};

type Picks = {
  topPick?: { candidateId?: string; label?: string; reason?: string };
  safePick?: { candidateId?: string; label?: string; reason?: string };
  explorePick?: { candidateId?: string; label?: string; reason?: string };
  avoidOrCaution?: { candidateId?: string; label?: string; reason?: string };
};

type ResultPayload = {
  skill_id?: string;
  reply?: string;
  candidates?: BeerCard[];
  picks?: Picks;
  profileSummary?: string;
};

const QUICK_PROMPTS = [
  "推荐一款 Stout",
  "我想喝点不苦的拉格",
  "推荐一款 NEIPA",
  "什么是 NEIPA?",
  "8 号用什么酒花？",
  "这款评分多少？",
];

// Use the same local upload flow for both readable and low-resolution boards.
const QUICK_IMAGES: Array<{ id: string; path: string; label: string; defaultQuery: string }> = [
  { id: "tap-list", path: "/images/tap-list.jpg", label: "实拍酒单", defaultQuery: "看看这张图" },
  { id: "menu-el-nido", path: "/test-assets/menu-el-nido.png", label: "低清酒单（测试拒识）", defaultQuery: "这酒单帮我挑一杯 IPA,不要太苦" },
  { id: "can-monkish-la-love", path: "/test-assets/can-monkish-la-love.png", label: "LA LOVE 罐", defaultQuery: "这瓶是什么酒?" },
  { id: "marketing-lunch-dinner", path: "/test-assets/marketing-lunch-dinner.png", label: "Lunch + Dinner 营销卡", defaultQuery: "Lunch 和 Dinner 哪个适合我?我不爱苦" },
];

function MenuAnswer({ text }: { text: string }) {
  const index = text.indexOf("\n整单解读（共 ");
  if (index < 0) return <div className="text">{text}</div>;
  return <>
    <div className="text">{text.slice(0, index)}</div>
    <details className="full-menu">
      <summary>逐款查看风味、价格和资料来源</summary>
      <div className="text">{text.slice(index + 1)}</div>
    </details>
  </>;
}

export default function ChatBox({ demo, v2 }: { demo?: string; v2?: boolean }) {
  const [messages, setMessages] = useState<Message[]>([
    {
      id: "welcome",
      role: "assistant",
      text: "你好,我是 Beer Lens 🍺。挑个话题开始,或者直接打字。也可以 📷 拍照或粘贴酒单图。",
    },
  ]);
  const [input, setInput] = useState("");
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const [busy, setBusy] = useState(false);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [status, setStatus] = useState<"idle" | "routing" | "streaming" | "error">("idle");
  const [progress, setProgress] = useState<string>("");
  const [results, setResults] = useState<Record<string, ResultPayload>>({});
  const [dragOver, setDragOver] = useState(false);
  const [quickOpen, setQuickOpen] = useState<boolean>(true);
  const [hoveredQuery, setHoveredQuery] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Auto-scroll on new content.
  useEffect(() => {
    if (!boxRef.current) return;
    boxRef.current.scrollTop = boxRef.current.scrollHeight;
  }, [messages, results]);

  // Read a File object into {dataUrl, name, type} for embedding in the request.
  async function readFileAsAttachment(file: File): Promise<Attachment | null> {
    if (!file.type.startsWith("image/")) return null;
    if (file.size > 8 * 1024 * 1024) return null;
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
    return { dataUrl, name: file.name || "type", type: file.type };
  }

  // Handle a file picked from the input, drag-drop, or clipboard paste.
  async function attachFiles(files: FileList | File[] | null | undefined) {
    if (!files || busy) return;
    const list = Array.from(files);
    for (const f of list) {
      const a = await readFileAsAttachment(f);
      if (!a) continue;
      // Auto-compress large user uploads so the vision API gets a manageable
      // payload (especially when the user screenshots a hi-res menu).
      try {
        const compressed = await compressImage(a.dataUrl, { maxDim: 2400 });
        if (compressed.compressed) {
          console.info(`[chat] compressed ${a.name}: ${(compressed.originalBytes/1024).toFixed(0)}KB → ${(compressed.compressedBytes/1024).toFixed(0)}KB`);
          setAttachment({ dataUrl: compressed.dataUrl, name: a.name, type: "image/jpeg" });
          return;
        }
      } catch (err) {
        console.warn(`[chat] compress failed for ${a.name}, sending original:`, err);
      }
      setAttachment(a);
      return; // only one attachment at a time for now
    }
  }

  // One-click image case — fetch the static asset, attach it, then send
  // the case's defaultQuery. Mirrors the /debug Tester button row.
  async function sendImageCase(img: typeof QUICK_IMAGES[number]) {
    if (busy) return;
    try {
      const resp = await fetch(img.path);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const blob = await resp.blob();
      let dataUrl = await new Promise<string>((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(fr.result as string);
        fr.onerror = () => reject(fr.error);
        fr.readAsDataURL(blob);
      });
      // Auto-compress large test images (menu-el-nido is ~1.5MB).
      const compressed = await compressImage(dataUrl, { maxDim: 2400 }).catch(() => null);
      if (compressed?.compressed) {
        console.info(`[chat] compressed ${img.id}: ${(compressed.originalBytes/1024).toFixed(0)}KB → ${(compressed.compressedBytes/1024).toFixed(0)}KB @ q${compressed.quality.toFixed(2)}`);
        dataUrl = compressed.dataUrl;
      }
      const attachment: Attachment = {
        dataUrl,
        name: img.path.split("/").pop() ?? img.label,
        type: compressed?.compressed ? "image/jpeg" : (blob.type || "image/png"),
      };
      // Pass the attachment directly into send() to avoid the closure
      // race where setAttachment() hasn't flushed yet.
      await send(img.defaultQuery, attachment);
    } catch (err) {
      setStatus("error");
      setMessages((prev) => [
        ...prev,
        {
          id: `e_${Date.now()}`,
          role: "assistant",
          text: `⚠️ 无法加载测试图片 ${img.path}: ${String((err as Error).message ?? err)}`,
        },
      ]);
    }
  }

  async function send(text: string, overrideAttachment?: Attachment) {
    const trimmed = text.trim();
    const effectiveAttachment = overrideAttachment ?? attachment;
    if ((!trimmed && !effectiveAttachment) || busy) return;
    setBusy(true);
    setStatus("routing");
    setMeta(null);
    const userMsg: Message = {
      id: `u_${Date.now()}`,
      role: "user",
      text: trimmed,
      attachment: effectiveAttachment ?? undefined,
    };
    const assistantId = `a_${Date.now()}`;
    setMessages((prev) => [...prev, userMsg, { id: assistantId, role: "assistant", text: "" }]);
    setInput("");
    const attached = effectiveAttachment;
    if (!overrideAttachment) setAttachment(null);

    try {
      const resp = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: trimmed || (attached ? "看看这张图" : ""),
          imageDataUrl: attached?.dataUrl,
          imageName: attached?.name,
          imageType: attached?.type,
          conversationId: getConvId(),
        }),
      });
      if (!resp.ok || !resp.body) {
        setStatus("error");
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? { ...m, text: `⚠️ 请求失败:HTTP ${resp.status}(${resp.statusText || "无响应"}),请稍后重试` }
              : m,
          ),
        );
        return;
      }
      setStatus("streaming");
      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const records = buf.split("\n\n");
        buf = records.pop() ?? "";
        for (const rec of records) {
          const evt = parseSSERecord(rec);
          if (!evt) continue;
          if (evt.event === "meta" && evt.data) {
            setMeta(evt.data as Meta);
          } else if (evt.event === "delta" && evt.data) {
            const chunk = (evt.data as { text?: string }).text ?? "";
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, text: m.text + chunk } : m)),
            );
          } else if (evt.event === "result" && evt.data) {
            setResults((prev) => ({ ...prev, [assistantId]: evt.data as ResultPayload }));
          } else if (evt.event === "error" && evt.data) {
            const failure = evt.data as { code?: string; message?: string };
            const errText = `⚠️ ${failure.message ?? "请求失败"}${failure.code ? " · " + failure.code : ""}`;
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, text: m.text + errText } : m)),
            );
            setStatus("error");
          } else if (evt.event === "progress" && evt.data) {
            setProgress((evt.data as { text?: string }).text ?? "");
          } else if (evt.event === "thinking" && evt.data) {
            const steps = (evt.data as { steps?: string[] }).steps ?? [];
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, thinking: steps } : m)),
            );
          } else if (evt.event === "done") {
            setStatus("idle");
            setProgress("");
          }
        }
      }
    } catch (err) {
      setStatus("error");
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? { ...m, text: `${m.text}\n[网络错误: ${String((err as Error).message ?? err)}]` }
            : m,
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className={`chat-shell ${dragOver ? "drag-over" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={async (e) => {
        e.preventDefault();
        setDragOver(false);
        await attachFiles(e.dataTransfer?.files);
      }}
    >
      <div className="chat-meta">
        <span className={`status status-${status}`}>
          {status === "idle" ? "就绪" : status === "routing" ? "路由中…" : status === "streaming" ? "生成中…" : "错误"}
        </span>
        {progress ? <span className="progress-hint">{progress}</span> : null}
        {meta ? (
          <span className="route">
            skill: <code>{meta.skill_id}</code>
            {meta.reason ? <> · {meta.reason}</> : null}
          </span>
        ) : (
          <span className="route muted">待路由</span>
        )}
      </div>

      <div
        className="chat-box"
        ref={boxRef}
        onPaste={async (e) => {
          const items = e.clipboardData?.items;
          if (!items) return;
          for (const it of Array.from(items)) {
            if (it.kind === "file" && it.type.startsWith("image/")) {
              const file = it.getAsFile();
              if (file) await attachFiles([file]);
              e.preventDefault();
              break;
            }
          }
        }}
      >
        {messages.map((m) => (
          <div key={m.id} className={`bubble ${m.role}`}>
            <div className="role">{m.role === "user" ? "你" : "Beer Lens"}</div>
            {v2 && m.role === "assistant" && m.text
              ? <MenuAnswer text={m.text} />
              : <div className="text">{m.text || (m.role === "assistant" ? "…" : "")}</div>}
            {m.attachment ? (
              <div className="attach-preview">
                <img src={m.attachment.dataUrl} alt={m.attachment.name} />
                <span className="attach-cap">📷 {m.attachment.name}</span>
              </div>
            ) : null}
            {m.role === "assistant" && results[m.id] ? (
              <BeerResultView result={results[m.id]} />
            ) : null}
            {m.thinking && m.thinking.length > 0 ? (
              <details className="thinking">
                <summary>🔍 思考过程</summary>
                <ol>
                  {m.thinking.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ol>
              </details>
            ) : null}
          </div>
        ))}
      </div>

      <div className="quick-panel">
        <button
          type="button"
          className="quick-toggle"
          onClick={() => setQuickOpen((v) => !v)}
          disabled={busy}
        >
          {quickOpen ? "▼" : "▶"} 快捷 ({QUICK_PROMPTS.length} 条文字 · {QUICK_IMAGES.length} 张图)
        </button>
        {quickOpen ? (
          <>
            <div className="quick-row">
              {demo && <button type="button" disabled={busy || !!attachment}
                title="发送 12 月 8 日的 14 款酒单文字，替换当前酒单。可追问「8 号用什么酒花？」"
                onClick={() => send(demo)}>载入 14 款示例酒单（文字）</button>}
              {QUICK_PROMPTS.map((p) => (
                <button key={p} disabled={busy} onClick={() => send(p)}>
                  {p}
                </button>
              ))}
            </div>
            <div className="quick-imgs">
              <span className="quick-imgs-label">📷 回归 case:</span>
              {QUICK_IMAGES.map((img) => (
                <button
                  key={img.id}
                  disabled={busy}
                  title={`${img.label} · ${img.defaultQuery}`}
                  onClick={() => sendImageCase(img)}
                  onMouseEnter={() => setHoveredQuery(img.defaultQuery)}
                  onMouseLeave={() => setHoveredQuery(null)}
                  className="quick-img-btn"
                >
                  <img src={img.path} alt={img.label} />
                  <span>{img.label}</span>
                </button>
              ))}
            </div>
            {hoveredQuery ? (
              <div className="quick-tooltip">💬 {hoveredQuery}</div>
            ) : null}
          </>
        ) : null}
      </div>

      {v2 && messages.length > 1 && !attachment && (
        <div className="quick-row choices-v2" aria-label="接着问这张酒单">
          {["怕苦，帮我挑一杯", "这两杯的差价和单位价", "预算降到八十，只要 IPA", "不限 IPA 了，清爽一点", "你推荐的这杯用了什么酒花？"].map(q =>
            <button type="button" key={q} disabled={busy} onClick={() => send(q)}>{q}</button>)}
        </div>
      )}
      {attachment ? (
        <div className="attach-strip">
          <img src={attachment.dataUrl} alt={attachment.name} />
          <div className="attach-meta">
            <strong>📎 {attachment.name}</strong>
            <small>{Math.round(attachment.dataUrl.length * 0.75 / 1024)} KB · {attachment.type}</small>
          </div>
          <button type="button" onClick={() => setAttachment(null)} disabled={busy}>
            移除
          </button>
        </div>
      ) : null}

      <form
        className="chat-input"
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          style={{ display: "none" }}
          onChange={(e) => {
            const files = Array.from(e.currentTarget.files ?? []);
            e.currentTarget.value = ""; // Picking the same photo again must trigger change.
            void attachFiles(files);
          }}
        />
        <button
          type="button"
          className="attach-btn"
          onClick={() => fileInputRef.current?.click()}
          disabled={busy}
          title="选择图片 / 拖拽 / 粘贴"
        >
          📎
        </button>
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
          rows={2}
          placeholder={attachment ? "加一句描述再发送…" : "粘贴酒单或说点什么吧… (Enter 发送 · Shift+Enter 换行)"}
          disabled={busy}
        />
        <button type="submit" disabled={busy || (!input.trim() && !attachment)}>
          {busy ? "等待…" : "发送"}
        </button>
      </form>

      <style jsx>{`
        .chat-shell { display:flex; flex-direction:column; gap:12px; height: 70vh; position:relative; }
        .chat-shell.drag-over::after { content:"📷 拖到这里附加图片"; position:absolute; inset:0; background:rgba(76,179,255,0.18); border:2px dashed #4cb3ff; border-radius:12px; display:flex; align-items:center; justify-content:center; font-weight:600; color:#4cb3ff; pointer-events:none; z-index:10; }
        .chat-meta { display:flex; gap:12px; align-items:center; font-size:12px; color:#9aa3b2; }
        .progress-hint { font-style:italic; color:#9aa3b2; }
        .route { margin-left:auto; white-space:nowrap; }
        .status { padding:2px 8px; border-radius:999px; font-weight:600; letter-spacing:0.4px; text-transform:uppercase; }
        .status-idle { background:#1e3a8a; color:#bfdbfe; }
        .status-routing, .status-streaming { background:#166534; color:#d1fae5; }
        .status-error { background:#7f1d1d; color:#fee2e2; }
        .route code { background:#171a21; padding:1px 6px; border-radius:4px; color:#f5a524; }
        .route.muted { color:#6b7280; font-style:italic; }
        .chat-box { flex:1; overflow-y:auto; background:#0f1115; border:1px solid #2a2f3a; border-radius:8px; padding:14px; display:flex; flex-direction:column; gap:10px; }
        .bubble { padding:10px 12px; border-radius:8px; max-width:92%; white-space:pre-wrap; line-height:1.55; }
        .thinking { margin-top:6px; font-size:11px; color:#9aa3b2; white-space:normal; }
        .thinking summary { cursor:pointer; color:#4cb3ff; user-select:none; }
        .thinking ol { margin:4px 0 0; padding-left:18px; line-height:1.7; }
        .bubble.user { align-self:flex-end; background:#1e3a8a; color:#dbeafe; }
        .bubble.assistant { align-self:flex-start; background:#1f232c; color:#e8eaf0; border:1px solid #2a2f3a; }
        .bubble .role { font-size:10px; text-transform:uppercase; color:#9aa3b2; margin-bottom:4px; letter-spacing:0.5px; font-weight:600; }
        .attach-preview { margin-bottom:6px; border-radius:6px; overflow:hidden; border:1px solid rgba(255,255,255,0.12); max-width:280px; }
        .attach-preview img { display:block; width:100%; height:auto; }
        .attach-preview .attach-cap { display:block; padding:2px 8px; background:rgba(15,17,21,0.6); color:#bfdbfe; font-size:10px; }
        .attach-strip { display:flex; gap:10px; align-items:center; background:#171a21; border:1px solid #2a2f3a; border-radius:8px; padding:6px 8px; }
        .attach-strip img { width:48px; height:48px; object-fit:cover; border-radius:4px; }
        .attach-strip .attach-meta { flex:1; display:flex; flex-direction:column; min-width:0; }
        .attach-strip strong { color:#e8eaf0; font-size:12px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
        .attach-strip small { color:#9aa3b2; font-size:10px; }
        .attach-strip button { background:#374151; color:#e8eaf0; border:none; border-radius:4px; padding:4px 10px; font-size:11px; cursor:pointer; }
        .quick-panel { display:flex; flex-direction:column; gap:6px; }
        .quick-panel { position:relative; display:flex; flex-direction:column; gap:6px; background:#171a21; border:1px solid #2a2f3a; border-radius:8px; padding:8px 10px; }
        .quick-toggle { align-self:flex-start; background:transparent; color:#9aa3b2; border:1px solid #2a2f3a; border-radius:6px; padding:3px 10px; font-size:11px; cursor:pointer; }
        .quick-toggle:hover:not(:disabled) { background:#1f232c; color:#e8eaf0; }
        .quick-toggle:disabled { opacity:0.5; cursor:not-allowed; }
        .quick-row { display:flex; gap:6px; flex-wrap:wrap; }
        .quick-row button { background:#171a21; color:#9aa3b2; border:1px solid #2a2f3a; border-radius:6px; padding:4px 10px; font-size:11px; cursor:pointer; }
        .quick-row button:hover:not(:disabled) { background:#1f232c; color:#e8eaf0; }
        .full-menu summary { cursor:pointer; color:#a1cfec; margin:10px 0; }
        .full-menu .text { overflow-wrap:anywhere; }
        .choices-v2 button { color:#e4d2ad; font-size:13px; padding:6px 10px; border-radius:14px; }
        .quick-row button:disabled { opacity:0.5; cursor:not-allowed; }
        .quick-imgs { display:flex; gap:8px; flex-wrap:wrap; align-items:center; padding:6px 0; border-top:1px dashed #2a2f3a; border-bottom:1px dashed #2a2f3a; }
        .quick-imgs-label { font-size:10px; color:#9aa3b2; text-transform:uppercase; letter-spacing:0.6px; font-weight:600; }
        .quick-img-btn { display:flex; align-items:center; gap:6px; background:#171a21; color:#9aa3b2; border:1px solid #2a2f3a; border-radius:6px; padding:3px 8px 3px 3px; font-size:10px; cursor:pointer; }
        .quick-img-btn:hover:not(:disabled) { background:#1f232c; color:#e8eaf0; border-color:#4cb3ff; }
        .quick-img-btn:disabled { opacity:0.5; cursor:not-allowed; }
        .quick-img-btn img { width:40px; height:30px; object-fit:cover; border-radius:3px; }
        .quick-tooltip { position:absolute; top:100%; left:0; margin-top:6px; z-index:10; background:#171a21; color:#bfdbfe; border:1px solid #2a2f3a; border-radius:6px; padding:6px 10px; font-size:11px; line-height:1.4; max-width:480px; box-shadow:0 4px 12px #000a; }
        .chat-input { display:flex; gap:8px; }
        .chat-input .attach-btn { background:#171a21; color:#e8eaf0; border:1px solid #2a2f3a; border-radius:8px; padding:0 12px; font-size:16px; cursor:pointer; }
        .chat-input .attach-btn:hover:not(:disabled) { background:#1f232c; }
        .chat-input .attach-btn:disabled { opacity:0.5; cursor:not-allowed; }
        .chat-input textarea { flex:1; min-height:44px; max-height:140px; resize:vertical; background:#0f1115; color:#e8eaf0; border:1px solid #2a2f3a; border-radius:8px; padding:10px 12px; font:inherit; font-size:13px; line-height:1.45; outline:none; }
        .chat-input textarea:focus { border-color:#4cb3ff; }
        .chat-input button[type="submit"] { background:#4cb3ff; color:#0f1115; border:none; border-radius:8px; padding:0 16px; font-weight:600; cursor:pointer; }
        .chat-input button[type="submit"]:disabled { background:#374151; color:#9aa3b2; cursor:not-allowed; }
      `}</style>
    </div>
  );
}

// ── Beer result rendering ─────────────────────────────────────────────────

function BeerResultView({ result }: { result: ResultPayload }) {
  const candidates = result.candidates ?? [];
  const picks = result.picks ?? {};
  const curatedCards =
    result.skill_id === "menu_recommend" || result.skill_id === "follow_up_filter"
      ? selectVisibleCards(candidates, picks)
      : null;
  const recommendedCandidates = curatedCards?.recommended ?? candidates;
  const otherCandidates = curatedCards?.others ?? [];

  return (
    <div className="beer-result">
      {!curatedCards && Object.keys(picks).length > 0 ? (
        <div className="picks">
          {(["topPick", "safePick", "explorePick", "avoidOrCaution"] as const).map((k) => {
            const p = picks[k];
            if (!p || !p.label) return null;
            const cls = k === "avoidOrCaution" ? "avoid" : k === "safePick" ? "safe" : k === "explorePick" ? "explore" : "top";
            return (
              <span key={k} className={`pick pick-${cls}`}>
                <b>{p.label}</b>
                {p.reason ? <small>{p.reason}</small> : null}
              </span>
            );
          })}
        </div>
      ) : null}

      {recommendedCandidates.length > 0 ? (
        <div className="cards recommendation-cards">
          {recommendedCandidates.map((c) => (
            <BeerCardView key={c.candidateId || c.displayName} c={c} />
          ))}
        </div>
      ) : null}

      {otherCandidates.length > 0 ? (
        <details className="other-menu">
          <summary>其他酒单条目（{otherCandidates.length} 条，非推荐）</summary>
          <div className="cards other-menu-cards">
            {otherCandidates.map((c, index) => (
              <BeerCardView key={`${c.candidateId || c.displayName}-${index}`} c={c} />
            ))}
          </div>
        </details>
      ) : null}

      {!curatedCards && candidates.length === 0 ? (
        <div className="no-data">
          <small>本次查询没有匹配的本地啤酒数据</small>
        </div>
      ) : null}

      <style jsx>{`
        .beer-result { display:flex; flex-direction:column; gap:8px; margin-top:8px; }
        .picks { display:flex; gap:4px; flex-wrap:wrap; }
        .pick { font-size:10px; padding:3px 8px; border-radius:999px; display:inline-flex; align-items:center; gap:4px; }
        .pick b { font-weight:700; }
        .pick small { opacity:0.85; }
        .pick-top { background:#166534; color:#d1fae5; }
        .pick-safe { background:#1e3a8a; color:#bfdbfe; }
        .pick-explore { background:#7c2d12; color:#fed7aa; }
        .pick-avoid { background:#7f1d1d; color:#fee2e2; }
        .cards { display:grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap:8px; }
        .other-menu { margin-top:2px; padding-top:6px; border-top:1px solid #2a2f3a; color:#9aa3b2; font-size:11px; white-space:normal; }
        .other-menu summary { cursor:pointer; user-select:none; }
        .other-menu summary:hover { color:#bfdbfe; }
        .other-menu summary:focus-visible { outline:2px solid #4cb3ff; outline-offset:3px; border-radius:3px; }
        .other-menu .cards { margin-top:8px; }
        .no-data { color:#9aa3b2; font-size:11px; padding:6px 0; }
      `}</style>
    </div>
  );
}

function BeerCardView({ c }: { c: BeerCard }) {
  return (
    <a
      className="bcard"
      href={c.untappdUrl || undefined}
      target={c.untappdUrl ? "_blank" : undefined}
      rel="noreferrer"
    >
      {c.labelImage ? (
        <div className="bcard-img">
          <img src={c.labelImage} alt={c.displayName} loading="lazy" />
        </div>
      ) : null}
      <div className="bcard-body">
        <div className="bcard-name" title={c.displayName}>{c.menuIndex ? `#${c.menuIndex} ` : ""}{c.displayName}</div>
        <div className="bcard-brew">{c.brewery ?? ""}</div>
        <div className="bcard-meta">
          {c.price && c.price > 0 && c.currency === "CNY" ? <strong>¥{c.price}</strong> : null}
          {c.volumeMl && c.volumeMl > 0 ? <span>{c.volumeMl}ml</span> : null}
          {c.style ? <span>{c.style}</span> : null}
          {c.abv ? <span className="abv">ABV {c.abv}%</span> : null}
        </div>
        {typeof c.untappdScore === "number" && c.untappdScore > 0 ? (
          <div className="bcard-score">⭐ {c.untappdScore.toFixed(2)}
            {c.ratingCheckedAt ? <small> · {c.ratingCheckedAt.slice(0,10)}</small> : null}
            {c.untappdRatingCount ? <small> · {c.untappdRatingCount.toLocaleString()}</small> : null}
          </div>
        ) : null}
      </div>
      <style jsx>{`
        .bcard { background:#0f1115; border:1px solid #2a2f3a; border-radius:6px; overflow:hidden;
          text-decoration:none; color:inherit; display:flex; flex-direction:column;
          transition: border-color .12s, transform .12s; }
        .bcard:hover { border-color:#4cb3ff; }
        .bcard-img { width:100%; aspect-ratio: 1/1; background:#171a21; display:flex; align-items:center; justify-content:center; overflow:hidden; }
        .bcard-img img { width:100%; height:100%; object-fit:cover; }
        .bcard-body { padding:6px 8px; display:flex; flex-direction:column; gap:2px; min-width:0; }
        .bcard-name { font-size:13px; font-weight:600; color:#e8eaf0; line-height:1.25;
          overflow:hidden; text-overflow:ellipsis; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; }
        .bcard-brew { font-size:11px; color:#9aa3b2; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
        .bcard-meta { font-size:11px; color:#9aa3b2; display:flex; gap:6px; flex-wrap:wrap; }
        .bcard-meta .abv { color:#f5a524; }
        .bcard-score { font-size:10px; color:#f5a524; margin-top:2px; font-weight:600; }
        .bcard-score small { color:#9aa3b2; font-weight:400; }
      `}</style>
    </a>
  );
}

interface ParsedSSE {
  event: string;
  data: unknown;
}

function parseSSERecord(record: string): ParsedSSE | null {
  let event = "message";
  const dataLines: string[] = [];
  for (const line of record.split("\n")) {
    if (!line || line.startsWith(":")) continue;
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const field = line.slice(0, colon);
    const value = line.slice(colon + 1).replace(/^ /, "");
    if (field === "event") event = value;
    else if (field === "data") dataLines.push(value);
  }
  if (dataLines.length === 0) return null;
  try {
    return { event, data: JSON.parse(dataLines.join("\n")) };
  } catch {
    return null;
  }
}
