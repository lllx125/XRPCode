// Rendered preview of a `.md` tab (specs/coding-panel.md -> "MarkdownPreview.tsx", issue #159).
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

/** Same markdown typography as Agent's ChatView (no typography plugin). */
const MD =
  "max-w-none break-words leading-relaxed text-fg [&_a]:text-brand [&_a]:underline [&_a]:underline-offset-2 " +
  "[&_h1]:mb-2 [&_h1]:mt-4 [&_h1]:text-xl [&_h1]:font-semibold [&_h2]:mb-2 [&_h2]:mt-4 [&_h2]:text-lg [&_h2]:font-semibold " +
  "[&_h3]:mb-1 [&_h3]:mt-3 [&_h3]:font-semibold [&_p]:my-2 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-6 " +
  "[&_li]:my-1 [&_blockquote]:border-l-2 [&_blockquote]:border-line [&_blockquote]:pl-3 [&_blockquote]:text-muted " +
  "[&_:not(pre)>code]:rounded-md [&_:not(pre)>code]:bg-surface-2 [&_:not(pre)>code]:px-1.5 [&_:not(pre)>code]:py-0.5 [&_:not(pre)>code]:font-mono [&_:not(pre)>code]:text-[0.85em] " +
  "[&_pre]:my-3 [&_pre]:overflow-x-auto [&_pre]:rounded-xl [&_pre]:border [&_pre]:border-line [&_pre]:bg-surface-2 [&_pre]:p-3 [&_pre]:font-mono [&_pre]:text-sm " +
  "[&_table]:my-3 [&_table]:w-full [&_table]:text-sm [&_th]:border [&_th]:border-line [&_th]:bg-surface-2 [&_th]:px-2 [&_th]:py-1 [&_td]:border [&_td]:border-line [&_td]:px-2 [&_td]:py-1";

/** A relative image `src` cannot be loaded (robot files are not URLs). */
const isRemote = (src: string) => /^(https?:|data:)/i.test(src);

export function MarkdownPreview({ text, fontSize }: { text: string; fontSize: number }) {
  return (
    <div aria-label="Markdown preview" className={`h-full overflow-auto p-4 ${MD}`} style={{ fontSize }}>
      <Markdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noreferrer" />,
          img: ({ node: _node, src, alt }) =>
            typeof src === "string" && isRemote(src) ? (
              <img src={src} alt={alt} className="max-w-full" />
            ) : (
              <em className="text-muted">{alt}</em>
            ),
        }}
      >
        {text}
      </Markdown>
    </div>
  );
}

export default MarkdownPreview;
