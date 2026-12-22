import { mount, View } from "nsh";
import { Agent } from "../components/Agent";
import { talk } from "../state";

// The agent's panel on its own, with every way a question can go wrong. The sample mailbox behind it has nothing to say.
setTimeout(() => talk.set({ busy: true, items: [
  { id: 1, kind: "user", text: "帮我把最近的账单归档" },
  { id: 2, kind: "did", tool: "retry", state: "done" },
  { id: 3, kind: "did", tool: "change_mail", state: "done", about: "账单", n: 12, lost: 2, undo: true },
  { id: 4, kind: "did", tool: "change_todos", state: "done", about: "三条待办", undone: true, left: 1 },
  { id: 5, kind: "plan", state: "done", undone: true, left: 2, n: 5, plan: { do: "archive", title: "旧账单", lines: [], items: [] } },
  { id: 6, kind: "wrong", code: "busy", text: "529: overloaded" },
  { id: 7, kind: "wrong", code: "long", text: "400: prompt is too long" },
  { id: 8, kind: "wrong", text: "404: no such model" },
  { id: 10, kind: "agent", text: "| 日期 | 邮件 |\n|---|---|\n| 周五 | [[836\\|房东的信]] |" },
  { id: 9, kind: "did", tool: "find_mail", state: "doing", at: "server" },
] }), 700);
mount(() => <View style={{ width: 360, height: 640 }}><Agent /></View>);
