import { mount, Storage, View } from "nsh";
import { Reader } from "../components/Reader";
import { openId, todos } from "../state";

// A web mail with a manually added to-do.
setTimeout(async () => {
  await openId(4);
  const text = await Storage.getItem("taskText") ?? "对比另外三家店同款乳清蛋白粉的价格，算上运费和会员折扣，看看每公斤能省多少钱，再决定周末要不要下单。";
  const due = new Date();
  due.setDate(due.getDate() + 7 - due.getDay());
  due.setMinutes(due.getMinutes() - due.getTimezoneOffset());
  todos.update(() => [{ id: 900, text, due: due.toISOString().slice(0, 10), done: false, mail: 4, from: "MyProtein", account: null, at: null }]);
}, 700);
mount(() => <View class="flex-1 bg-background"><Reader /></View>);
