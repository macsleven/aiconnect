// The site's tools, published to the browser's own agent through WebMCP, a W3C Community Group draft in which a page
// registers tools with `document.modelContext` (https://webmachinelearning.github.io/webmcp/). The same `ToolSource`
// that serves the visitor's model in the page, such as `McpToolSource`, serves the browser's agent: each tool's
// `execute` calls the source. A browser without WebMCP gets nothing registered.
//
// A registration ends when the signal given with it aborts, which is how the draft unregisters a tool, so one
// controller holds every tool registered here. A tool the browser refuses, as one whose name another script
// registered first, is left out and reported in the console; the others stay registered.

import { inlineData } from './chatContent.ts';
import { isToolError } from './toolError.ts';
import type { JsonSchema, ToolResultPart, ToolSource } from './types.ts';

/** A tool as WebMCP's `registerTool` takes it. */
export interface WebMcpTool {
  name: string;
  description: string;
  inputSchema: JsonSchema;
  execute(input: Record<string, unknown>, options?: { signal?: AbortSignal }): Promise<WebMcpResult>;
}

/** A tool's result, in the shape of an MCP tool result, which the draft's examples return. */
export interface WebMcpResult {
  content: ({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string })[];
  isError?: boolean;
}

/** The part of the browser's `modelContext` this module uses. */
export interface ModelContextLike {
  registerTool(tool: WebMcpTool, options?: { signal?: AbortSignal }): Promise<unknown> | unknown;
}

export interface WebMcpOptions {
  // The browser's `modelContext`. Read from the page when it is not given.
  modelContext?: ModelContextLike | null;
  // Aborts the reading of the catalog.
  signal?: AbortSignal;
}

/** Unregisters every tool the call registered. Calling it again does nothing. */
export type UnregisterWebMcpTools = () => void;

const NOTHING: UnregisterWebMcpTools = () => {};

function hasRegisterTool(value: unknown): value is ModelContextLike {
  return typeof value === 'object' && value !== null
    && typeof (value as Partial<ModelContextLike>).registerTool === 'function';
}

/**
 * The browser's `modelContext`: `document.modelContext`, as the draft names it, then `navigator.modelContext`, where
 * Chrome placed it before version 150. Null in a browser that has neither, and outside a browser.
 */
export function browserModelContext(): ModelContextLike | null {
  const fromDocument = (globalThis.document as { modelContext?: unknown } | undefined)?.modelContext;
  if (hasRegisterTool(fromDocument)) {
    return fromDocument;
  }
  const fromNavigator = (globalThis.navigator as { modelContext?: unknown } | undefined)?.modelContext;
  return hasRegisterTool(fromNavigator) ? fromNavigator : null;
}

function resultPart(part: ToolResultPart): WebMcpResult['content'][number] {
  if (part.type === 'text') {
    return { type: 'text', text: part.text };
  }
  const image = inlineData(part.url);
  return image ? { type: 'image', data: image.data, mimeType: image.mediaType } : { type: 'text', text: part.url };
}

// The source's result as the browser's agent reads it. A failed tool, which the source writes as a tool error
// (toolError.ts), is marked as one, as an MCP server marks it.
function webMcpResult(result: string | ToolResultPart[]): WebMcpResult {
  if (typeof result === 'string') {
    return { content: [{ type: 'text', text: result }], ...(isToolError(result) ? { isError: true } : {}) };
  }
  return { content: result.map(resultPart) };
}

/**
 * Registers the tools of `source` with the browser's agent, and gives the function that unregisters them. A
 * browser without WebMCP registers nothing, and the function does nothing. A tool's call reaches `source.callTool`
 * with the arguments the agent gives; a call that throws rejects, and the browser tells its agent the tool failed.
 */
export async function registerWebMcpTools(
  source: ToolSource, options: WebMcpOptions = {},
): Promise<UnregisterWebMcpTools> {
  const modelContext = options.modelContext === undefined ? browserModelContext() : options.modelContext;
  if (!modelContext) {
    return NOTHING;
  }
  const tools = await source.listTools({ signal: options.signal });
  const registration = new AbortController();
  const { signal } = registration;
  await Promise.all(tools.map(async ({ name, description, inputSchema }) => {
    const tool: WebMcpTool = {
      name,
      description,
      inputSchema,
      execute: async (input, call) => webMcpResult(
        await source.callTool(name, input ?? {}, { signal: call?.signal, images: true }),
      ),
    };
    try {
      await modelContext.registerTool(tool, { signal });
    } catch (error) {
      console.warn(`WebMCP did not register the tool ${name}:`, error);
    }
  }));
  return () => registration.abort();
}
