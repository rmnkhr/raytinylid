import { toggleDictation } from "./dzyn";

export default async function Command() {
  await toggleDictation();
}
