import type { BuiltMenuContext } from "./menu-context.ts";
import { moneyLabel } from "../../beer-agent/recommendation/currency.ts";

// Only the listed cup price. Comparisons, budget changes, discounts and
// origin taproom questions must keep going through the purchase engine.
export function isSingleMenuPrice(text: string): boolean {
  return /^(?:这[款杯个]|它|[#＃]\s*\d+|(?:第\s*)?[一二两三四五六七八九十\d]+\s*[款号杯])\s*的?\s*(?:价格(?:是)?(?:多少)?|多少钱|卖多少|几块钱)[啊呢吗？?。!！\s]*$/.test(text.trim());
}

export function menuPrice(ctx: BuiltMenuContext, query: string): string {
  const ref = ctx.reference;
  const selected = ref.kind === "menu" && ref.beers.length === 1 ? ref.beers[0]
    : ref.kind === "active" && !/[#＃第\d]/.test(query) ? ref.beer : null;
  if (!selected) return "没能对应到唯一的酒款，请核对酒单上的编号。";
  const { menuIndex, displayName, price, volumeMl } = selected;
  const name = (menuIndex == null ? "" : "#" + menuIndex + " ") + displayName;
  if (price == null) return name + " 的菜单价格没有读清。";
  const unit = moneyLabel(selected);
  const details = volumeMl && volumeMl > 0
    ? ` / ${volumeMl}ml，约 ${(price * 100 / volumeMl).toFixed(2)}${unit}/100ml`
    : "，杯量不明，暂不折算单价";
  return `${name} 的酒单价是 ${price}${unit}${details}。`;
}
