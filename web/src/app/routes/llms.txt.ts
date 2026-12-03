// `/llms.txt`: markdown index of every docs page (prerendered to a static file).
import { docsLlms } from "@/docs/source";

export async function loader() {
  return (await docsLlms.serve("/llms.txt")) ?? new Response("Not found", { status: 404 });
}
