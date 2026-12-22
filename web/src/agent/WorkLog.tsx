// What the agent did in one turn (#179, modeled on WALI's work log): a foldable list of
// thoughts, tool calls, file changes, in-between texts and approval cards.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Brain, Check, ChevronRight, FilePen, Globe, Loader2, ShieldQuestion, Terminal, Wrench, X } from "lucide-react";
import { Link } from "react-router";
import type { AgentEvent, ApprovalDecision } from "@xrpcode/core";
import { useTranslation } from "@/site/i18n";
import { subpageHref } from "@/site/routes";
import { formatDuration, groupSteps, type ApprovalEvent, type ToolEvent, type Turn } from "./chat-state";
import { AgentMarkdown } from "./AgentMarkdown";

interface WorkLogProps {
  turn: Turn;
  slug: string;
  /** requestId -> decision. */
  resolved: Record<string, string>;
  onResolve(requestId: string, decision: ApprovalDecision): void;
  /** Thinking text that is streaming now ("" when none). */
  thinking: string;
}

export function WorkLog({ turn, slug, resolved, onResolve, thinking }: WorkLogProps) {
  const { t } = useTranslation();
  const { running, steps } = turn;
  const [open, setOpen] = useState(running);
  const wasRunning = useRef(running);
  const toggled = useRef(false);
  // Fold once when the turn ends, unless the user chose otherwise.
  useEffect(() => {
    if (wasRunning.current && !running && !toggled.current) setOpen(false);
    wasRunning.current = running;
  }, [running]);
  const now = useNow(running);

  if (steps.length === 0 && !thinking) return null;
  const end = running ? now : turn.endedAt;
  const time = turn.startedAt !== undefined && end !== undefined ? formatDuration(end - turn.startedAt) : null;
  const label = running
    ? time ? t("xrpcode.agent.workingFor", "Working for {{time}}", { time }) : t("xrpcode.agent.working", "Working")
    : time ? t("xrpcode.agent.workedFor", "Worked for {{time}}", { time }) : t("xrpcode.agent.worked", "Worked");
  // An answer the agent waits for must stay visible when the log is folded.
  const waiting = running ? steps.filter((e): e is ApprovalEvent => e.type === "approval_request" && !resolved[e.requestId]) : [];
  const approval = (e: ApprovalEvent) => <ApprovalCard key={e.requestId} e={e} decision={resolved[e.requestId]} active={running} onResolve={onResolve} />;

  return (
    <div className="text-sm">
      <button
        type="button"
        aria-expanded={open}
        className="flex items-center gap-1.5 rounded-md py-1 text-muted hover:text-fg"
        onClick={() => {
          toggled.current = true;
          setOpen(!open);
        }}
      >
        {running && <Loader2 size={14} aria-hidden="true" className="animate-spin text-brand" />}
        {label}
        <ChevronRight size={14} aria-hidden="true" className={`transition-transform ${open ? "rotate-90" : ""}`} />
      </button>
      {open ? (
        <div className="mt-1 space-y-1 border-l border-line pl-3">
          {groupSteps(steps).map((row, i) =>
            row.kind === "group" ? (
              <ToolGroup key={i} tools={row.tools} running={running} />
            ) : row.step.type === "approval_request" ? (
              approval(row.step)
            ) : (
              <Step key={i} e={row.step} slug={slug} running={running} />
            ),
          )}
          {thinking && (
            <Row icon={<Brain size={14} />} title={t("xrpcode.agent.thinking", "Thinking…")} status="running" startOpen>
              <p className="whitespace-pre-wrap break-words px-2 pb-1 text-muted">{thinking}</p>
            </Row>
          )}
        </div>
      ) : (
        waiting.length > 0 && <div className="mt-1 space-y-1">{waiting.map(approval)}</div>
      )}
    </div>
  );
}

/** The current time, updated every second while `active`. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

type StepStatus = "running" | "done" | "error" | null;

/** Providers use different words for the same states ("completed", "applied", "declined", ...). */
function stepStatus(status: string, turnRunning: boolean): StepStatus {
  if (/fail|error|declin/i.test(status)) return "error";
  if (/complet|done|success|applied/i.test(status)) return "done";
  return turnRunning ? "running" : null; // never finished: the turn was stopped
}

/** One line of the log; opens to show `children`. */
function Row({ icon, title, status, startOpen, children }: { icon: ReactNode; title: ReactNode; status: StepStatus; startOpen?: boolean; children?: ReactNode }) {
  return (
    <details open={startOpen} className="group/row">
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-md px-2 py-1 hover:bg-surface-2 [&::-webkit-details-marker]:hidden">
        <span aria-hidden="true" className="shrink-0 text-muted">{icon}</span>
        <span className="min-w-0 flex-1 truncate">{title}</span>
        <StatusMark status={status} />
      </summary>
      {children}
    </details>
  );
}

function StatusMark({ status }: { status: StepStatus }) {
  const { t } = useTranslation();
  if (status === "running") return <Loader2 size={14} role="img" aria-label={t("xrpcode.agent.stepRunning", "Running")} className="shrink-0 animate-spin text-brand" />;
  if (status === "done") return <Check size={14} role="img" aria-label={t("xrpcode.agent.stepDone", "Done")} className="shrink-0 text-success" />;
  if (status === "error") return <X size={14} role="img" aria-label={t("xrpcode.agent.stepFailed", "Failed")} className="shrink-0 text-danger" />;
  return null;
}

const PRE = "m-1 max-h-72 overflow-auto rounded-lg border border-line bg-surface-2 p-2 font-mono text-xs";

function Step({ e, slug, running }: { e: AgentEvent; slug: string; running: boolean }) {
  const { t } = useTranslation();
  switch (e.type) {
    case "assistant":
      return <div className="px-2 py-1"><AgentMarkdown text={e.text} /></div>;
    case "reasoning":
      return (
        <Row icon={<Brain size={14} />} title={t("xrpcode.agent.thought", "Thought")} status={null}>
          <div className="px-2 pb-1 text-muted"><AgentMarkdown text={e.text} /></div>
        </Row>
      );
    case "tool":
      return <ToolRow e={e} running={running} />;
    case "file_change":
      return (
        <Row
          icon={<FilePen size={14} />}
          title={
            <Link className="font-mono text-brand underline underline-offset-2" to={`${subpageHref(slug, "code")}?open=${encodeURIComponent(e.path)}`}>
              {e.path}
            </Link>
          }
          status={stepStatus(e.status, running)}
        >
          <pre className={PRE}>{e.diff}</pre>
        </Row>
      );
    default:
      return null;
  }
}

function ToolRow({ e, running }: { e: ToolEvent; running: boolean }) {
  const input = inputText(e.input);
  const Icon = /bash|shell|command|exec/i.test(e.name) ? Terminal : /web|browse|fetch/i.test(e.name) ? Globe : Wrench;
  return (
    <Row
      icon={<Icon size={14} />}
      title={
        <>
          <span className="font-medium">{toolName(e.name)}</span> <span className="font-mono text-xs text-muted">{oneLine(e.input)}</span>
        </>
      }
      status={stepStatus(e.status, running)}
    >
      {input && <pre className={PRE}>{input}</pre>}
      {e.output && <pre className={PRE}>{e.output}</pre>}
    </Row>
  );
}

function ToolGroup({ tools, running }: { tools: ToolEvent[]; running: boolean }) {
  const { t } = useTranslation();
  const states = tools.map((e) => stepStatus(e.status, running));
  const status = states.includes("running") ? "running" : states.includes("error") ? "error" : (states[states.length - 1] ?? null);
  return (
    <Row icon={<Wrench size={14} />} title={t("xrpcode.agent.usedTools", "Used {{count}} tools", { count: tools.length })} status={status}>
      <div className="ml-3 border-l border-line pl-2">
        {tools.map((e) => (
          <ToolRow key={e.id} e={e} running={running} />
        ))}
      </div>
    </Row>
  );
}

/** Claude names MCP tools `mcp__xrpcode__drive_robot`; the prefix means nothing to students. */
const toolName = (name: string) => name.replace(/^mcp__[^_]+__/, "") || "tool";

function inputText(input: unknown): string {
  if (input === undefined || input === null) return "";
  return typeof input === "string" ? input : JSON.stringify(input, null, 2);
}

/** The input in a few words: the command or path when there is one. */
function oneLine(input: unknown): string {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const main = o.command ?? o.path ?? o.file_path ?? o.query ?? o.pattern;
  const text = typeof main === "string" ? main : typeof input === "string" ? input : Object.keys(o).length > 0 ? JSON.stringify(input) : "";
  return text.replace(/\s+/g, " ").slice(0, 120);
}

function ApprovalCard({ e, decision, active, onResolve }: { e: ApprovalEvent; decision?: string; active: boolean; onResolve(id: string, d: ApprovalDecision): void }) {
  const { t } = useTranslation();
  return (
    <div className="card space-y-2 border-warning bg-warning-soft p-3">
      <div className="flex items-center gap-2 font-semibold text-fg">
        <ShieldQuestion size={16} aria-hidden="true" className="text-warning" />
        {e.summary}
      </div>
      {e.detail && <pre className="overflow-x-auto rounded-lg bg-surface p-2 font-mono text-xs text-fg">{e.detail}</pre>}
      {decision ? (
        <div className="flex items-center gap-1.5 text-sm text-muted">
          {decision === "decline" ? <X size={14} aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
          {decision === "decline" ? t("xrpcode.agent.declined", "Declined") : t("xrpcode.agent.allowed", "Allowed")}
        </div>
      ) : active ? (
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-primary btn-sm" onClick={() => onResolve(e.requestId, "accept")}>
            {t("xrpcode.agent.allow", "Allow")}
          </button>
          <button className="btn btn-secondary btn-sm" onClick={() => onResolve(e.requestId, "accept_for_chat")}>
            {t("xrpcode.agent.allowChat", "Allow for this chat")}
          </button>
          <button className="btn btn-ghost btn-sm" onClick={() => onResolve(e.requestId, "decline")}>
            {t("xrpcode.agent.decline", "Decline")}
          </button>
        </div>
      ) : (
        <div className="text-sm text-muted">{t("xrpcode.agent.notAnswered", "Not answered")}</div>
      )}
    </div>
  );
}
