// The site's tools, read from its own MCP server. The same server is the connector users add in
// Claude or ChatGPT, so one tool catalog serves the in page AI mode and the provider apps. The client
// asks the server which protocol revision it serves: a server of the 2026-07-28 revision, such as a
// Mastra `MCPServer`, answers in it, and a server of the 2025 revisions gets the 2025 handshake.
// A request from the page carries the site's cookies, so a site whose login is a cookie needs no
// option. A site whose login is a token the page sends itself, such as `Authorization: Bearer`,
// passes `fetch`, which adds it to each request. A server that ended the session the client holds, as a
// restarted server does, gets a new one: the request it refused is sent once more in that session.

import { Client, SdkHttpError, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import type { ToolDefinition, ToolSource } from './types.ts';

// The fetch the client sends its requests with, called with the server's address and the request.
export type McpFetch = (url: string | URL, init?: RequestInit) => Promise<Response>;

export interface McpToolSourceOptions {
  fetch?: McpFetch;
}

// The status a server of the Streamable HTTP transport answers a request with when it no longer holds its session.
const SESSION_NOT_FOUND = 404;

// Whether the server refused the request for its session: the client held one, and the answer was 404.
function sessionEnded(client: Client, error: unknown): boolean {
  return error instanceof SdkHttpError && error.status === SESSION_NOT_FOUND && Boolean(client.transport?.sessionId);
}

interface TextContent {
  type: string;
  text?: string;
}

export class McpToolSource implements ToolSource {
  private readonly url: URL;
  private readonly clientName: string;
  private readonly fetch: McpFetch | undefined;
  private client: Promise<Client> | null = null;
  private definitions: Promise<ToolDefinition[]> | null = null;

  constructor(url: string | URL, clientName = 'aiconnect', options: McpToolSourceOptions = {}) {
    this.url = new URL(url, globalThis.location?.href);
    this.clientName = clientName;
    this.fetch = options.fetch;
  }

  // The connection and the catalog are kept once read. A failed attempt is forgotten, so the next
  // call asks the server again.
  private connected(): Promise<Client> {
    this.client ??= this.connect().catch((error: unknown) => {
      this.client = null;
      throw error;
    });
    return this.client;
  }

  private async connect(): Promise<Client> {
    const client = new Client({ name: this.clientName, version: '0.1.0' }, { versionNegotiation: { mode: 'auto' } });
    await client.connect(new StreamableHTTPClientTransport(this.url, { fetch: this.fetch }));
    return client;
  }

  // Runs a request on the connection. A request the server refused for its session drops that connection, as the
  // transport asks a client to start a new session then, and runs once more on a new one. The dropped connection
  // is left open: a request still running on it gets its own 404, and runs again on the new one.
  private async request<T>(send: (client: Client) => Promise<T>): Promise<T> {
    const current = this.connected();
    const client = await current;
    try {
      return await send(client);
    } catch (error) {
      if (!sessionEnded(client, error)) {
        throw error;
      }
      if (this.client === current) {
        this.client = null;
      }
      return send(await this.connected());
    }
  }

  listTools(): Promise<ToolDefinition[]> {
    this.definitions ??= this.readTools().catch((error: unknown) => {
      this.definitions = null;
      throw error;
    });
    return this.definitions;
  }

  private async readTools(): Promise<ToolDefinition[]> {
    const { tools } = await this.request((client) => client.listTools());
    return tools.map((tool) => ({
      name: tool.name,
      description: tool.description ?? '',
      inputSchema: tool.inputSchema,
    }));
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<string> {
    const result = await this.request((client) => client.callTool({ name, arguments: args }));
    const text = (result.content as TextContent[])
      .filter((part) => part.type === 'text')
      .map((part) => part.text)
      .join('\n');
    return result.isError ? `Tool error: ${text}` : text;
  }
}
