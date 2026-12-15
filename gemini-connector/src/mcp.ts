import type { Env } from "./session";

/** Minimal MCP server over Streamable HTTP (JSON responses only, no SSE). */

export type Content =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string };

export interface ToolResult {
  content: Content[];
  isError?: boolean;
}

export interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: Record<string, boolean>;
}

export interface Server {
  info: { name: string; title: string; version: string };
  instructions: string;
  tools: Tool[];
  call(name: string, args: Record<string, unknown>, env: Env, origin: string): Promise<ToolResult>;
}

interface RpcMessage {
  jsonrpc: "2.0";
  id?: string | number | null;
  method?: string;
  params?: any;
}

const SUPPORTED_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

const rpcResult = (id: RpcMessage["id"], result: unknown) => ({ jsonrpc: "2.0", id, result });
const rpcError = (id: RpcMessage["id"], code: number, message: string) => ({
  jsonrpc: "2.0",
  id,
  error: { code, message },
});
export const errorResult = (text: string): ToolResult => ({ isError: true, content: [{ type: "text", text }] });
export const textResult = (text: string): ToolResult => ({ content: [{ type: "text", text }] });

export async function handleMcp(req: Request, env: Env, server: Server): Promise<Response> {
  if (req.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405, headers: { Allow: "POST" } });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json(rpcError(null, -32700, "Parse error"), { status: 400 });
  }
  const batch = Array.isArray(body);
  const messages = (batch ? body : [body]) as RpcMessage[];
  const responses = [];
  for (const msg of messages) {
    if (msg?.id === undefined || msg.id === null || !msg.method) continue; // notification
    responses.push(await dispatch(msg, env, server, new URL(req.url).origin));
  }
  if (responses.length === 0) return new Response(null, { status: 202 });
  return Response.json(batch ? responses : responses[0]);
}

async function dispatch(msg: RpcMessage, env: Env, server: Server, origin: string) {
  switch (msg.method) {
    case "initialize": {
      const requested = msg.params?.protocolVersion;
      return rpcResult(msg.id, {
        protocolVersion: SUPPORTED_VERSIONS.includes(requested) ? requested : SUPPORTED_VERSIONS[1],
        capabilities: { tools: { listChanged: false } },
        serverInfo: server.info,
        instructions: server.instructions,
      });
    }
    case "ping":
      return rpcResult(msg.id, {});
    case "tools/list":
      return rpcResult(msg.id, {
        tools: server.tools.map((t) => ({
          name: t.name,
          title: t.title,
          description: t.description,
          inputSchema: t.inputSchema,
          annotations: { title: t.title, readOnlyHint: true, destructiveHint: false, openWorldHint: true, ...t.annotations },
        })),
      });
    case "tools/call": {
      const name = msg.params?.name;
      if (!server.tools.some((t) => t.name === name)) return rpcResult(msg.id, errorResult(`Unbekanntes Tool: ${name}`));
      try {
        return rpcResult(msg.id, await server.call(name, msg.params?.arguments ?? {}, env, origin));
      } catch (e) {
        return rpcResult(msg.id, errorResult(`Fehler: ${(e as Error).message}`));
      }
    }
    default:
      return rpcError(msg.id, -32601, `Method not found: ${msg.method}`);
  }
}
