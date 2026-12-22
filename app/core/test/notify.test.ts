import { expect, test } from "bun:test";
import { group, type Told } from "../../notify";

test("each new mail is told of by name, a pile as one", () => {
  const told: Told[] = [];
  let at = 100_000;
  const tell = group((n) => told.push(n), (e) => (e === "a" ? "学校" : ""), (n) => `${n} 封`, () => "无主题", () => at);
  const mail = (id: number, account = "a") => ({ id, account, from: `P${id % 6}`, subject: id === 2 ? "" : "Hi", snippet: "text" });
  tell([mail(1), mail(2, "b")]);
  expect(told).toEqual([{ id: "mail:1", title: "P1 · 学校", subtitle: "Hi", body: "text", avatar: undefined }, { id: "mail:2", title: "P2", subtitle: "无主题", body: "text", avatar: undefined }]);
  tell([mail(3), mail(4)]);
  tell([mail(9)]);
  expect(told.slice(2)).toEqual([{ id: "many", title: "4 封", subtitle: "", body: "P1, P2, P3, P4" }, { id: "many", title: "5 封", subtitle: "", body: "P1, P2, P3, P4" }]);
  at += 60_000;
  tell([mail(5)]);
  expect(told.at(-1)!.id).toBe("mail:5");
});
