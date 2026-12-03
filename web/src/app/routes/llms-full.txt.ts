// `/llms-full.txt`: every docs page as one markdown document (prerendered).
import { docsLlms } from "@/docs/source";

export async function loader() {
  return (await docsLlms.serve("/llms-full.txt")) ?? new Response("Not found", { status: 404 });
}
