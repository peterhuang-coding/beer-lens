import { readFile, writeFile, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import type { BeerCandidate } from "../types.ts";
import { extractConstraints, mergeConstraints } from "../recommendation/constraints.ts";
import { parseMenuInput, hasNamedMenuItems } from "../recommendation/menu-input.ts";
import type { BeerDialogRequest, BeerDialogResponse } from "@/lib/beer-agent/dialog-types";
import { traceMemoryRead, traceMemoryWrite } from "./with-trace.ts";

// Simple in-process lock to prevent concurrent writes to the same file
const writeLocks = new Map<string, Promise<void>>();

function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = writeLocks.get(key) ?? Promise.resolve();
  const next = prev.then(fn, fn); // run fn even if prev rejected
  writeLocks.set(key, next.then(() => {}, () => {})); // clear lock when done (even on error)
  return next;
}

export type ShortTermMemory = {
  conversationId: string;
  userId: string;
  updatedAt: string;
  lastMenu?: {
    traceId: string;
    candidates: Array<BeerCandidate & { rating?: number | null; ratingsCount?: number | null }>;
    source: "ocr" | "text" | "manual";
    createdAt: string;
  };
  lastPicks?: {
    topPick?: { candidateId: string; label: string };
    safePick?: { candidateId: string; label: string };
    explorePick?: { candidateId: string; label: string };
    avoidOrCaution?: { candidateId: string; label: string };
  };
  activeBeer?: {
    candidateId?: string;
    displayName?: string;
    brewery?: string;
  };
  currentConstraints?: string[];
  webPair?: number[];
  webFocus?: number[];
  recentTurns: Array<{
    turnId: string;
    userText: string;
    assistantReply: string;
    intent: string;
    createdAt: string;
  }>;
};

function determineMenuSource(request: BeerDialogRequest): "ocr" | "text" | "manual" {
  return request.image ? "ocr" : "text";
}

/** Active menus belong to a user AND conversation; long-term profiles remain user scoped.
 * Hash full IDs so punctuation and long identifiers cannot collide after sanitizing.
 * Old user-only files are deliberately not read into new conversations.
 */
function resolveMemoryKey(canonicalUserId: string | undefined, conversationId: string): string {
  const identity = JSON.stringify([canonicalUserId || "anonymous", conversationId]);
  return `session_${createHash("sha256").update(identity).digest("hex")}`;
}

export async function readShortTermMemory(
  conversationId: string,
  canonicalUserId?: string,
): Promise<ShortTermMemory | null> {
  const key = resolveMemoryKey(canonicalUserId, conversationId);
  const filePath = path.join(
    process.cwd(),
    "data",
    "memory",
    "short-term",
    `${key}.json`,
  );
  try {
    const raw = await readFile(filePath, "utf8");
    const parsed = JSON.parse(raw) as ShortTermMemory;
    traceMemoryRead({
      kind: "short_term",
      key,
      found: true,
      last_menu_candidate_count: parsed.lastMenu?.candidates.length ?? 0,
      recent_turns: parsed.recentTurns?.length ?? 0,
    });
    return parsed;
  } catch {
    traceMemoryRead({ kind: "short_term", key, found: false });
    return null;
  }
}

/**
 * Update short-term memory after a dialog turn.
 * Uses an in-process lock to prevent concurrent read-modify-write races.
 */
export async function updateShortTermMemory(
  request: BeerDialogRequest,
  response: BeerDialogResponse,
  // Web knowledge turns can move the focus without fabricating a new pick.
  focus?: { traceId: string; candidateId: string },
  web?: { plan: import("../../web-v2/planner.ts").Plan | null; pair?: number[] },
): Promise<void> {
  const dirPath = path.join(process.cwd(), "data", "memory", "short-term");
  await mkdir(dirPath, { recursive: true });

  const key = resolveMemoryKey(request.userId, request.conversationId);
  const filePath = path.join(dirPath, `${key}.json`);

  // ── Lock: read + modify + write within the lock to prevent races ──
  await withLock(filePath, async () => {
    // Read existing memory or create new (inside lock!)
    let memory: ShortTermMemory;
    try {
      const raw = await readFile(filePath, "utf8");
      memory = JSON.parse(raw) as ShortTermMemory;
    } catch {
      memory = {
        conversationId: request.conversationId,
        userId: request.userId,
        updatedAt: new Date().toISOString(),
        recentTurns: [],
      };
    }

  // Always update timestamp
  memory.updatedAt = new Date().toISOString();

  const lastUserText = request.messages.at(-1)?.content ?? "";
  const parsedInput = parseMenuInput(lastUserText);
  // The skill knows when it reused the snapshot. A taste sentence containing
  // a style or volume may also parse as a named beer / single offer.
  const newMenu = !!request.image || (response.intentResult.intent !== "follow_up_filter" &&
    (parsedInput.isMenu || (response.intentResult.intent === "menu_recommend" && hasNamedMenuItems(parsedInput.items))));
  // V2 requires positive evidence for replacement. In particular a question
  // that contains a style or a price cannot replace the last good menu.
  if (web?.plan?.trace && web.plan.trace !== memory.lastMenu?.traceId) return;
  const acceptedNewMenu = (web
    ? !!request.image || web.plan?.id==="menu_recommend" ||
      (!memory.lastMenu && newMenu && response.intentResult.intent==="menu_recommend")
    : newMenu) && response.candidates.length > 0;
  // A follow-up may intentionally return one focused candidate. Never use that
  // response subset, or a failed extraction, to replace the authoritative menu snapshot.
  const replaceMenu = acceptedNewMenu;
  if (replaceMenu) {
    delete memory.webPair;
    delete memory.webFocus;
    memory.lastMenu = {
      traceId: response.traceId,
      candidates: response.candidates.map((c) => ({
        ...c,
        rating: c.untappdScore ?? null,
        ratingsCount: c.untappdRatingCount ?? null,
        sourceRiskFlags: c.sourceRiskFlags ?? c.riskFlags ?? [],
      })),
      source: determineMenuSource(request),
      createdAt: new Date().toISOString(),
    };

  }

  if (response.candidates.length > 0) {
    memory.lastPicks = {
      topPick: {
        candidateId: response.picks.topPick.candidateId,
        label: response.picks.topPick.label,
      },
      safePick: {
        candidateId: response.picks.safePick.candidateId,
        label: response.picks.safePick.label,
      },
      explorePick: {
        candidateId: response.picks.explorePick.candidateId,
        label: response.picks.explorePick.label,
      },
      avoidOrCaution: {
        candidateId: response.picks.avoidOrCaution.candidateId,
        label: response.picks.avoidOrCaution.label,
      },
    };
  }

  if (acceptedNewMenu || response.candidates.length > 0) delete memory.activeBeer;

  // ── Update activeBeer from picks (use topPick as the active beer) ──
  if (memory.lastPicks?.topPick?.candidateId) {
    const topCandidate = response.candidates.find(
      (c) => c.candidateId === memory.lastPicks!.topPick!.candidateId,
    );
    if (topCandidate) {
      memory.activeBeer = {
        candidateId: topCandidate.candidateId,
        displayName: topCandidate.displayName,
        brewery: topCandidate.brewery,
      };
    }
  }

  if (response.intentResult.intent === "beer_knowledge") {
    // A question about a style is not a preference. Only apply the focus
    // to the same menu that the skill saw before acquiring this write lock.
    if (focus && memory.lastMenu?.traceId === focus.traceId) {
      const matches = memory.lastMenu.candidates.filter(c => c.candidateId === focus.candidateId);
      if (matches.length === 1) {
        const { candidateId, displayName, brewery } = matches[0];
        memory.activeBeer = { candidateId, displayName, brewery };
      }
    }
  } else if (web?.plan?.turn) {
    if (web.pair) {
      const { patchConstraints }=await import("../../web-v2/respond.ts");
      memory.currentConstraints=patchConstraints(memory.currentConstraints??[],web.plan.turn);
    }
  } else if (!newMenu || acceptedNewMenu) {
    const newConstraints = extractConstraints(acceptedNewMenu && !request.image && hasNamedMenuItems(parsedInput.items) ? parsedInput.requestText : lastUserText);
    memory.currentConstraints = mergeConstraints(acceptedNewMenu ? [] : memory.currentConstraints ?? [], newConstraints);
  }

  if (web) {
    if (acceptedNewMenu && web.plan?.id==="menu_recommend") memory.currentConstraints=[];
    if (web.pair) memory.webPair=web.pair;
    if (response.candidates.length && (acceptedNewMenu || web.pair)) {
      memory.webFocus=[];
      if (!web.pair) memory.webPair=[memory.lastPicks?.topPick,memory.lastPicks?.safePick]
        .map(p=>response.candidates.find(c=>c.candidateId===p?.candidateId)?.menuIndex)
        .filter((n):n is number=>n!=null);
    }
    if (focus && memory.lastMenu?.traceId===focus.traceId) {
      const n=memory.lastMenu.candidates.find(c=>c.candidateId===focus.candidateId)?.menuIndex;
      if (n) memory.webFocus=[...(memory.webFocus??[]).filter(v=>v!==n),n].slice(-2);
    }
  }
  // ── Append to recentTurns ──
  memory.recentTurns.push({
    turnId: response.turnId || request.turnId,
    userText: lastUserText,
    assistantReply: response.reply,
    intent: response.intentResult.intent,
    createdAt: new Date().toISOString(),
  });

  // Keep only the most recent 20 turns
  if (memory.recentTurns.length > 20) {
    memory.recentTurns = memory.recentTurns.slice(-20);
  }

  // ── Write back (inside the lock — no nested lock needed) ──
  const writeStartedAt = Date.now();
  const bytes = JSON.stringify(memory, null, 2).length + 1;
  try {
    await writeFile(filePath, JSON.stringify(memory, null, 2) + "\n", "utf8");
    traceMemoryWrite({
      kind: "short_term",
      key: resolveMemoryKey(request.userId, request.conversationId),
      write_size_bytes: bytes,
      candidates_written: memory.lastMenu?.candidates.length ?? 0,
    });
  } catch (err) {
    traceMemoryWrite({
      kind: "short_term",
      key: resolveMemoryKey(request.userId, request.conversationId),
      error: String((err as Error).message ?? err).slice(0, 200),
    }, false);
    throw err;
  }
  }); // end withLock
}

/** A newly supplied menu invalidates the active one even if its analysis fails. */
export async function clearShortTermMenu(conversationId: string, userId: string): Promise<void> {
  const filePath = path.join(process.cwd(), 'data/memory/short-term', `${resolveMemoryKey(userId,conversationId)}.json`);
  await withLock(filePath, async()=>{
    let memory:ShortTermMemory;
    try { memory=JSON.parse(await readFile(filePath,'utf8')); } catch(err) {
      if ((err as NodeJS.ErrnoException).code==='ENOENT') return;
      throw err;
    }
    delete memory.lastMenu; delete memory.lastPicks; delete memory.activeBeer;
    delete memory.webPair; delete memory.webFocus;
    memory.currentConstraints=[];memory.updatedAt=new Date().toISOString();
    await writeFile(filePath,JSON.stringify(memory,null,2)+'\n','utf8');
  });
}

/** 仅重置指定用户、指定会话的短期状态，不删除长期口味记录。 */
export async function clearShortTermMemory(conversationId: string, userId: string): Promise<void> {
  const filePath = path.join(process.cwd(), "data", "memory", "short-term", `${resolveMemoryKey(userId, conversationId)}.json`);
  await withLock(filePath, () => rm(filePath, { force: true }));
}
