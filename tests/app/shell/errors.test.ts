import { describe, expect, it, vi } from "vitest";
import Fastify from "fastify";

// `@xrpcode/core` is owned by the Connection module; the shell only needs the
// error classes, so a faithful stand-in keeps this test independent of it.
vi.mock("@xrpcode/core", () => {
  class RobotError extends Error {
    constructor(public code: string, message = code) {
      super(message);
    }
  }
  class RobotBusyError extends RobotError {
    constructor(m?: string) {
      super("busy", m);
    }
  }
  class RobotTimeoutError extends RobotError {
    constructor(m?: string) {
      super("timeout", m);
    }
  }
  return { RobotError, RobotBusyError, RobotTimeoutError, robotErrorToJson: (e: RobotError) => ({ code: e.code, message: e.message }) };
});

import { RobotBusyError, RobotError, RobotTimeoutError } from "@xrpcode/core";
import { HttpError, errorHandler } from "../../../app/src/errors";

async function statusFor(thrower: () => unknown) {
  const app = Fastify();
  app.setErrorHandler(errorHandler);
  app.get("/x", async () => {
    throw thrower();
  });
  app.post("/v", { schema: { body: { type: "object", required: ["a"] } } }, async () => ({}));
  const res = await app.inject({ method: "GET", url: "/x" });
  return { status: res.statusCode, body: res.json(), app };
}

describe("errorHandler", () => {
  it.each([
    ["busy", () => new (RobotBusyError as any)("b"), 409],
    ["not_found", () => new (RobotError as any)("not_found", "nf"), 404],
    ["timeout", () => new (RobotTimeoutError as any)("t"), 504],
    ["other robot error", () => new (RobotError as any)("protocol", "p"), 502],
    ["HttpError", () => new HttpError(412, "precondition", "nope"), 412],
  ])("maps %s", async (_n, make, status) => {
    const r = await statusFor(make);
    expect(r.status).toBe(status);
    expect(Object.keys(r.body).sort()).toEqual(["code", "message"]);
  });

  it("hides the message of unknown errors", async () => {
    const r = await statusFor(() => new Error("secret internals"));
    expect(r.status).toBe(500);
    expect(r.body).toEqual({ code: "internal", message: "Internal error" });
  });

  it("maps validation errors to 400 bad_request", async () => {
    const { app } = await statusFor(() => new Error("x"));
    const res = await app.inject({ method: "POST", url: "/v", payload: {} });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe("bad_request");
  });
});
