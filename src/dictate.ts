import { dictate, toggle } from "./session";

export default async function Command() {
  await toggle(dictate);
}
