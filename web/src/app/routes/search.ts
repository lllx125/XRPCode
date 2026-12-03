// `/api/search`: the static Orama index that the docs search box downloads once and
// searches in the browser (prerendered).
import { createFromSource } from "fumadocs-core/search/server";
import { source } from "@/docs/source";

const server = createFromSource(source, { language: "english" });

export async function loader() {
  return server.staticGET();
}
