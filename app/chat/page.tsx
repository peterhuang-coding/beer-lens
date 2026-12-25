import sample from "../../docs/test-results/2026-12-10-untappd-coverage/current-menu-candidates.json";
import ChatBox from "./_components/ChatBox";
import ExamplesPanel from "./_components/ExamplesPanel";
import Nav from "../_components/Nav";

export const dynamic = "force-dynamic";

export default function ChatPage() {
  const v2 = process.env.BEER_WEB_V2 === "1";
  const localMenu = process.env.BEER_WEB_MENU_LOCAL_ONLY === "1";
  const missingText = process.env.BEER_TEXT_PROVIDER === "coding-plan" && !process.env.CODING_PLAN_API_KEY?.trim();
  // Feed transcribed fields through the ordinary chat path, never the expected answers.
  const demo = sample.candidates.map(r =>
    `#${r.menuIndex}. ${r.displayName} | ${r.brewery} | ${r.style} ${r.abv}% ${r.volumeMl}ml ¥${r.price}`
  ).join("\n");
  return (
    <main className={v2 ? "chat-main web-v2" : "chat-main"}>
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
        @media (max-width: 760px) {
          .web-v2 .top-nav { padding:10px 14px; gap:4px; flex-wrap:wrap; }
          .web-v2 .top-nav .nav-spacer { display:none; }
          .web-v2 .top-nav .nav-head:last-of-type { order:-1; margin-left:auto; }
          .web-v2 .top-nav .nav-head:first-of-type { order:-2; }
          .web-v2 .top-nav::before { content:""; flex-basis:100%; }
          .web-v2 .top-nav a { padding:4px; font-size:12px; }
          .web-v2 .chat-header, .web-v2 .chat-content { padding:16px 12px; }
          .web-v2 .chat-content { grid-template-columns:minmax(0,1fr); overflow-wrap:anywhere; }
        }
        .chat-main-col { display:flex; flex-direction:column; gap:14px; min-width:0; }
        .chat-legend { background:#171a21; border:1px solid #2a2f3a; border-radius:8px; padding:14px 16px; color:#9aa3b2; font-size:12px; }
        .chat-legend code { background:#0f1115; padding:1px 6px; border-radius:4px; color:#f5a524; }
        .chat-legend b { color:#e8eaf0; }
        .chat-side-col { position:sticky; top:14px; max-height: calc(100vh - 28px); min-width:0; }
      `}</style>

      <header className="chat-header">
        <h1>{v2 ? "Beer Lens · 试酒师 V2" : "💬 Beer Lens Chat"}</h1>
        <div className="chat-meta">
          {v2 ? "点「实拍酒单」，试试“3号和6号只选一杯，我怕苦”，再问“多花五块值吗？”也可载入 14 款文字酒单，问“8号用什么酒花？”" : localMenu ? "本机识别酒单，按编号追问酒厂、度数、口味和价格。酒花与评分仅引用已核实的资料。" : "POST /api/chat · SSE stream"}
        </div>
      </header>

      <div className="chat-content">
        <div className="chat-main-col">
          <div className="chat-legend">
            <b>📷 拍张酒单</b>,或者说一句「推荐一款不苦的 IPA」——我帮你挑今天该喝的那杯。
            没喝过的酒我会直说「数据不足」,不编分。
          </div>
          <ChatBox demo={demo} v2={v2} />
        </div>
        <div className="chat-side-col">
          <ExamplesPanel />
        </div>
      </div>
    </main>
  );
}