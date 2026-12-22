/** Continues the text before the caret, or `null`. The app shows it in gray and inserts it only when the user presses Tab. */
export type Predict = (before: string) => Promise<string | null>;

// Stand-in until a model of the user's own is connected: a few common phrases.
const phrases = [
  "Thanks for letting me know.",
  "Thank you for the update.",
  "Could you please send me the details?",
  "I would like to renew the lease.",
  "I will get back to you by Friday.",
  "Looking forward to hearing from you.",
  "Best regards,",
  "谢谢告知，我会准时参加。",
  "我这边没有问题，周五前回复你。",
  "麻烦把详细资料发给我一份。",
];

export const predict: Predict = async (before) => {
  const sentence = before.split(/(?<=[.!?。！？])\s*/).pop() ?? "";
  const cjk = /[\u4e00-\u9fff]/.test(sentence);
  if (sentence.length < (cjk ? 2 : 4)) return null;
  const hit = phrases.find((p) => p.length > sentence.length && p.toLowerCase().startsWith(sentence.toLowerCase()));
  return hit ? hit.slice(sentence.length) : null;
};
