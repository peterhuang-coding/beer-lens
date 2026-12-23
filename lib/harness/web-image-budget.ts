import { createDeadlineSignal, firstReplyAgentBudgetMs } from '../beer-agent/turn-deadline.ts';
import type { InvokeResult } from './router.ts';
import type { SkillContext } from './types.ts';

/** Includes routing time. Leave room for the response stream and rendering. */
export async function runWebMenuImage(
  context: SkillContext, receivedAt: number, parent: AbortSignal,
  invoke: (ctx: SkillContext) => Promise<InvokeResult>,
): Promise<InvokeResult> {
  const deadline = receivedAt + Math.min(54_000, firstReplyAgentBudgetMs());
  const { signal, dispose } = createDeadlineSignal(deadline, parent);
  const timeout: InvokeResult = {
    ok: false, skill: 'menu_recommend', error: 'image_timeout',
    message: '这次酒单识别超时，没能确认新酒款。请单独拍清酒单区域，或粘贴酒名、价格和容量，例如「West Coast IPA 85元 425ml」。',
  };
  try {
    if (signal.aborted) return timeout;
    const stop = new Promise<InvokeResult>(resolve => {
      signal.addEventListener('abort', () => resolve(timeout), { once: true });
    });
    const work = invoke({ ...context, signal, onProgress: event => {
      if (!signal.aborted) context.onProgress?.(event);
    }});
    return await Promise.race([stop, work]);
  } finally {
    dispose();
  }
}
