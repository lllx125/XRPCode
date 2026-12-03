// `/llms.mdx/<docs path>.md`: one page as plain markdown (prerendered). Public URLs
// `/docs/<page>.md` are rewritten to this route by web/vercel.json.
import { docsLlms } from "@/docs/source";
import type { Route } from "./+types/llms.mdx";

export async function loader({ params }: Route.LoaderArgs) {
  return (await docsLlms.serve("/" + params["*"])) ?? new Response("Not found", { status: 404 });
}
