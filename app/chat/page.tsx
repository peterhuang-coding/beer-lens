import sample from "../../docs/test-results/2026-12-10-untappd-coverage/current-menu-candidates.json";
import ChatBox from "./_components/ChatBox";
import ExamplesPanel from "./_components/ExamplesPanel";
import Nav from "../_components/Nav";

export const dynamic = "force-dynamic";

export default function ChatPage() {
  const localMenu = process.env.BEER_WEB_MENU_LOCAL_ONLY === "1";
  const missingText = process.env.BEER_TEXT_PROVIDER === "coding-plan" && !process.env.CODING_PLAN_API_KEY?.trim();
  // Feed transcribed fields through the ordinary chat path, never the expected answers.
  const demo = sample.candidates.map(r =>
    `#${r.menuIndex}. ${r.displayName} | ${r.brewery} | ${r.style} ${r.abv}% ${r.volumeMl}ml ¥${r.price}`
  ).join("\n");
  return (
    <main className="chat-main">
      <Nav active="chat" rightLabel={missingText ? (localMenu ? "本机识别 · 通用问答未配置" : "通用问答未配置") : `LLM · ${process.env.LLM_MODEL || "LLM_MODEL 未设置"}`} />

      <style>{`
        .chat-main { background:#0f1115; color:#e8eaf0; min-height:100vh;
          font:14px/1.55 -apple-system, BlinkMacSystemFont, "SF Pro", "PingFang SC", sans-serif; }
        .chat-main * { box-sizing:border-box; }
        .chat-header { padding:28px 40px 18px; border-bottom:1px solid #2a2f3a; }
        .chat-header h1 { margin:0 0 6px; font-size:22px; font-weight:600; }
        .chat-meta { color:#9aa3b2; font-size:12px; }
        .chat-meta code { background:#171a21; padding:1px 6px; border-radius:4px; color:#f5a524; }
        .chat-content { padding:24px 40px 60px; max-width:1280px; margin:0 auto; display:grid; grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr); gap:24px; align-items:start; }
        @media (max-width: 900px) { .chat-content { grid-template-columns: 1fr; } }
        .chat-main-col { display:flex; flex-direction:column; gap:14px; min-width:0; }
        .chat-legend { background:#171a21; border:1px solid #2a2f3a; border-radius:8px; padding:14px 16px; color:#9aa3b2; font-size:12px; }
        .chat-legend code { background:#0f1115; padding:1px 6px; border-radius:4px; color:#f5a524; }
        .chat-legend b { color:#e8eaf0; }
        .chat-side-col { position:sticky; top:14px; max-height: calc(100vh - 28px); min-width:0; }
      `}</style>

      <header className="chat-header">
        <h1>💬 Beer Lens Chat</h1>
        <div className="chat-meta">
          {localMenu ? "本机识别酒单，按编号追问酒厂、度数、口味和价格。酒花与评分仅引用已核实的资料。" : "POST /api/chat · SSE stream"}
        </div>
      </header>

      <div className="chat-content">
        <div className="chat-main-col">
          <div className="chat-legend">
            <b>📷 拍张酒单</b>,或者说一句「推荐一款不苦的 IPA」——我帮你挑今天该喝的那杯。
            没喝过的酒我会直说「数据不足」,不编分。
          </div>
          <ChatBox demo={demo} />
        </div>
        <div className="chat-side-col">
          <ExamplesPanel />
        </div>
      </div>
    </main>
  );
}