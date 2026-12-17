// Workspace routes through `fastify.inject` / `injectWS` with real folders and a FakeRobot.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import websocket from "@fastify/websocket";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { FakeRobot } from "../../core/connection/fake-robot";
import { errorHandler } from "../../../app/src/errors";
import { workspaceRoutes } from "../../../app/src/workspace/api";
import { WorkspaceManager } from "../../../app/src/workspace/manager";
import { FakeConnections, makeRobot, sleep, tempDir } from "./_helpers";

const ID = "bd545c596a4d500a";
let app: FastifyInstance;
let opened: string[];

async function setup(withPicker = false) {
  const root = await tempDir();
  const conns = new FakeConnections();
  conns.robots = [{ id: ID, name: "alpha", shortId: "d500a" }];
  const robot = await makeRobot({ "/start.py": "print(1)\n" });
  conns.sessions.set(ID, robot.session);
  const manager = new WorkspaceManager(conns, root, await tempDir());
  opened = [];
  app = Fastify();
  await app.register(websocket);
  app.setErrorHandler(errorHandler);
  app.addContentTypeParser("application/octet-stream", { parseAs: "buffer" }, (_r, body, done) => done(null, body));
  await app.register(
    workspaceRoutes(manager, { openPath: async (p) => void opened.push(p), pickFolder: withPicker ? async () => "/picked" : undefined }),
    { prefix: "/api/workspace" },
  );
  return { root, robot, manager };
}

afterEach(async () => {
  await app.close();
});

const url = (p = "") => `/api/workspace/${ID}${p}`;

describe("workspace routes", () => {
  it("returns the documented shapes", async () => {
    const { root, manager } = await setup();
    const info = await app.inject({ url: url() });
    expect(info.json()).toEqual({ path: join(root, "alpha-d500a"), syncRoot: ".", isDefault: true, robotConnected: true, sharedWith: [] });

    const put = await app.inject({ method: "PUT", url: url("/file?path=lib/a.py"), headers: { "content-type": "application/octet-stream" }, payload: Buffer.from("abc") });
    expect(put.statusCode).toBe(204);
    expect((await app.inject({ url: url("/file?path=lib/a.py") })).body).toBe("abc");
    expect((await app.inject({ url: url("/files?path=lib") })).json()).toEqual([{ name: "a.py", type: "file", size: 3 }]);

    expect((await app.inject({ method: "POST", url: url("/mkdir"), payload: { path: "d" } })).statusCode).toBe(204);
    expect((await app.inject({ method: "POST", url: url("/rename"), payload: { src: "lib/a.py", dst: "d/b.py" } })).statusCode).toBe(204);

    const status = (await app.inject({ url: url("/status?refresh=1") })).json();
    expect(status).toEqual(
      expect.arrayContaining([
        { path: "start.py", state: "robot_only", localSize: null, robotSize: 9 },
        { path: "d/b.py", state: "local_only", localSize: 3, robotSize: null },
      ]),
    );
    expect((await app.inject({ method: "POST", url: url("/pull"), payload: {} })).json()).toEqual({ done: ["start.py"], conflicts: [], errors: {} });
    expect((await app.inject({ method: "POST", url: url("/upload"), payload: { paths: ["d/b.py"] } })).json()).toEqual({ done: ["d/b.py"], conflicts: [], errors: {} });
    expect((await app.inject({ method: "DELETE", url: url("/file?path=d") })).statusCode).toBe(204);
    expect((await app.inject({ method: "POST", url: url("/open-folder") })).statusCode).toBe(204);
    expect(opened).toEqual([join(root, "alpha-d500a")]);
    manager.close();
  });

  it("pick-folder, link and delete-on-robot", async () => {
    const { manager } = await setup(true);
    expect((await app.inject({ method: "POST", url: "/api/workspace/pick-folder" })).json()).toEqual({ path: "/picked" });
    const repo = await tempDir();
    const linked = await app.inject({ method: "POST", url: url("/link"), payload: { path: repo, syncRoot: "robot", create: false } });
    expect(linked.json()).toMatchObject({ path: repo, syncRoot: "robot", isDefault: false });
    expect((await app.inject({ method: "POST", url: url("/link"), payload: { path: join(repo, "nope") } })).statusCode).toBe(404);
    const del = await app.inject({ method: "POST", url: url("/delete-on-robot"), payload: { paths: ["start.py"] } });
    expect(del.json()).toEqual({ done: ["start.py"], conflicts: [], errors: {} });
    manager.close();
  });

  it("pick-folder without a picker is 501", async () => {
    const { manager } = await setup();
    expect((await app.inject({ method: "POST", url: "/api/workspace/pick-folder" })).statusCode).toBe(501);
    manager.close();
  });

  it("maps errors: busy 409, unknown robot 404, bad path 400", async () => {
    const { robot, manager } = await setup();
    robot.fake.setProgram("/loop.py", FakeRobot.programLoop({ intervalMs: 10 }));
    const run = robot.session.run("/loop.py", () => undefined);
    await sleep(100);
    expect((await app.inject({ url: url("/status?refresh=1") })).statusCode).toBe(409);
    await robot.session.stop();
    await run;

    const unknown = await app.inject({ url: "/api/workspace/nope/status" });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().code).toBe("unknown_robot");
    const bad = await app.inject({ url: url("/file?path=../x") });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().code).toBe("invalid_path");
    manager.close();
  });

  it("git routes: status of a non-repo, input validation (#157)", async () => {
    const { manager } = await setup();
    expect((await app.inject({ url: url("/git") })).json()).toEqual({ isRepo: false, branch: null, remote: null, ahead: 0, behind: 0, dirty: false });
    expect((await app.inject({ method: "POST", url: url("/git/push"), payload: { message: "" } })).statusCode).toBe(400);
    // #172: identity is validated; pull and clone routes are gone.
    const bad = await app.inject({ method: "POST", url: "/api/workspace/git/identity", payload: { name: "", email: "x" } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().code).toBe("invalid_identity");
    expect((await app.inject({ method: "POST", url: url("/git/pull") })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: "/api/workspace/git/clone", payload: {} })).statusCode).toBe(404);
    manager.close();
  });

  it("a WebSocket client receives a changed event after a file is written to disk", async () => {
    const { root, manager } = await setup();
    await app.ready();
    const ws = await app.injectWS(url("/events"));
    const messages: unknown[] = [];
    ws.on("message", (d: Buffer) => messages.push(JSON.parse(d.toString())));
    await sleep(300); // the handler resolves the workspace before it starts watching
    await writeFile(join(root, "alpha-d500a", "agent.py"), "1");
    await sleep(800);
    expect(messages).toEqual([{ type: "changed", paths: ["agent.py"] }]);
    ws.terminate();
    manager.close();
  });
});
