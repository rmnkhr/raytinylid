import { showLanguage, toggle } from "./session";

export default async function Command() {
  await toggle(showLanguage);
}
