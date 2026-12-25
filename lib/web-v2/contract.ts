// No IO. Shared schema in the new web trial.
export type Turn = {
  action: "recommend" | "compare" | "difference" | "source" | "other";
  ids: number[]; // explicit menu numbers only
  budget?: number | null; // RMB, absent keeps, null clears
  ipa?: boolean; // false clears
  soft?: boolean; // true dislikes bitterness
  crisp?: boolean;
};
export type Row = {
  menuIndex: number;
  displayName: string;
  style: string;
  price: number | null;
  volumeMl: number | null;
  abv?: number;
  currency?: string;
};
export type Pref = { budget?: number; ipa?: boolean; soft?: boolean; crisp?: boolean };
export type Advice = { reply: string; picks: number[] }; // menuIndex, first=top, no match=[]
