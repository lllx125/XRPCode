// Shared error -> HTTP mapping for every module's routes.
import type { FastifyReply, FastifyRequest } from "fastify";
import { RobotBusyError, RobotError, RobotTimeoutError, robotErrorToJson } from "@xrpcode/core";

/** Thrown by routes for non-robot errors, e.g. `new HttpError(404, "unknown_robot", "...")`. */
export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

/** Fastify error handler; the body is always `{code, message}`. */
export function errorHandler(err: unknown, request: FastifyRequest, reply: FastifyReply): void {
  if (err instanceof HttpError) {
    void reply.status(err.status).send({ code: err.code, message: err.message });
  } else if (err instanceof RobotError) {
    const status =
      err instanceof RobotBusyError ? 409 : err.code === "not_found" ? 404 : err instanceof RobotTimeoutError ? 504 : 502;
    void reply.status(status).send(robotErrorToJson(err));
  } else if ((err as { validation?: unknown } | null)?.validation) {
    void reply.status(400).send({ code: "bad_request", message: (err as Error).message });
  } else {
    // Unknown failure: log the stack, tell the client nothing internal.
    request.log.error({ err }, "unhandled error");
    void reply.status(500).send({ code: "internal", message: "Internal error" });
  }
}
