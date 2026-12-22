// Rendered docs page, `/docs/*` (specs/doc.md -> Rendered pages). Follows the fumadocs
// `react-router-spa` template: the loader runs at prerender time, the MDX body loads lazily.
import { useFumadocsLoader } from "fumadocs-core/source/client";
import { DocsLayout } from "fumadocs-ui/layouts/docs";
import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
  MarkdownCopyButton,
  ViewOptionsPopover,
} from "fumadocs-ui/layouts/docs/page";
import { Suspense, use, useEffect, useState } from "react";
import { Link } from "react-router";
import { baseOptions, GITHUB_URL } from "@/docs/layout.shared";
import { useDocsAgent } from "@/docs/docs-agent";
import { getMDXComponents } from "@/docs/mdx";
import { docsLinkHref } from "@/docs/links";
import defaultMdxComponents from "fumadocs-ui/mdx";
import type { ComponentProps } from "react";
import { pageFilePath, source } from "@/docs/source";
import { reloadForMissingPage } from "@/docs/stale";
import type { Route } from "./+types/docs";

export async function loader({ params }: Route.LoaderArgs) {
  const slugs = (params["*"] ?? "").split("/").filter(Boolean);
  const page = source.getPage(slugs);
  if (!page) throw new Response("Not found", { status: 404 });
  // Compile the MDX now so the prerendered HTML contains the body.
  await page.data.load();

  const file = pageFilePath(page);
  return {
    path: page.path,
    title: page.data.title,
    description: page.data.description ?? "",
    markdownUrl: `${page.url}.md`,
    // Null for the generated index (it has no file on GitHub).
    githubUrl: file ? `${GITHUB_URL}/blob/main/docs/${file}` : null,
    pageTree: await source.serializePageTree(source.getPageTree()),
  };
}

export function meta({ loaderData: data }: Route.MetaArgs) {
  if (!data) return [{ title: "Not found - XRPCode" }];
  return [
    { title: `${data.title} - XRPCode` },
    ...(data.description ? [{ name: "description", content: data.description }] : []),
  ];
}

export default function DocsRoute({ loaderData }: Route.ComponentProps) {
  const { pageTree, ...data } = useFumadocsLoader(loaderData);
  const agent = useDocsAgent();
  const options = baseOptions();
  return (
    <DocsLayout {...options} nav={{ ...options.nav, children: agent.button }} aiChat={agent.aiChat} tree={pageTree}>
      {/* The MDX body is loaded lazily in the browser: until it arrives, a hydrating
          prerendered page keeps its server HTML (React retains it under Suspense). */}
      <Suspense fallback={null}>
        <DocsContent {...data} />
      </Suspense>
    </DocsLayout>
  );
}

function DocsContent({ path, title, description, markdownUrl, githubUrl }: {
  path: string;
  title: string;
  description: string;
  markdownUrl: string;
  githubUrl: string | null;
}) {
  // `load()` is memoized per page; it is already resolved when prerendering.
  const page = source.getPages().find((p) => p.path === path);
  // A tab running an older deploy may not have this page in its bundle (issue #48).
  if (!page) return <StaleDocsPage path={path} />;
  const { toc, body: Body } = use(page.data.load());
  return (
    <DocsPage toc={toc}>
      <DocsTitle>{title}</DocsTitle>
      {description && <DocsDescription>{description}</DocsDescription>}
      <div className="flex flex-row items-center gap-2 border-b pb-6">
        <MarkdownCopyButton markdownUrl={markdownUrl} />
        <ViewOptionsPopover markdownUrl={markdownUrl} githubUrl={githubUrl ?? undefined} />
      </div>
      <DocsBody>
        <Body
          components={getMDXComponents({
            // Relative `.md` links -> page URLs, resolved from this page's file (issue #63).
            a: ({ href, ...props }: ComponentProps<"a">) => {
              const DefaultLink = defaultMdxComponents.a as (p: ComponentProps<"a">) => React.ReactNode;
              return <DefaultLink href={href && docsLinkHref(href, (h) => source.resolveHref(h, page))} {...props} />;
            },
          })}
        />
      </DocsBody>
    </DocsPage>
  );
}

/** Shown when the page is missing from this tab's bundle: reload once to get the new deploy. */
function StaleDocsPage({ path }: { path: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!reloadForMissingPage(path)) setFailed(true);
  }, [path]);
  return (
    <DocsPage>
      <DocsBody>
        {failed ? (
          <p>
            This page could not be loaded. <Link to="/docs">Back to the docs</Link>
          </p>
        ) : (
          <p>Loading the latest docs…</p>
        )}
      </DocsBody>
    </DocsPage>
  );
}
