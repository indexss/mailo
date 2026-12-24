import { expect, test } from "bun:test";
import { shownOf } from "../../todo";
import type { Todo } from "../types";

test("a mail shows its open to-do, and keeps to the one that was ticked there", () => {
  const one = (id: number, done: boolean, mail: number | null = 7): Todo => ({ id, text: `t${id}`, due: null, done, mail, from: null, account: null, at: null });
  // As the core hands them out: the open ones first, then the newest.
  expect(shownOf([one(3, false), one(9, true), one(8, false, 1)], 7, null)?.id).toBe(3);
  expect(shownOf([one(9, true), one(3, true)], 7, 3)?.id).toBe(3);
  expect(shownOf([one(9, true), one(3, true)], 7, null)?.id).toBe(9);
  // One open again goes before what was ticked last; one that is gone holds no place.
  expect(shownOf([one(9, false), one(3, true)], 7, 3)?.id).toBe(9);
  expect(shownOf([one(9, true)], 7, 3)?.id).toBe(9);
  expect(shownOf([one(3, true, 1)], 7, 3)).toBeUndefined();
});
