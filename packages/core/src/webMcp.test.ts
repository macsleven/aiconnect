import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toolError } from './toolError.ts';
import { browserModelContext, registerWebMcpTools } from './webMcp.ts';
import type { ModelContextLike, WebMcpTool } from './webMcp.ts';
import type { ToolSource } from './types.ts';

// A browser's `modelContext` as the WebMCP draft describes it: a tool stays registered until the signal given with
// it aborts, and a name already registered is refused.
function fakeModelContext() {
  const tools = new Map<string, WebMcpTool>();
  const context: ModelContextLike & { tools: Map<string, WebMcpTool> } = {
    tools,
    registerTool: async (tool, options) => {
      if (tools.has(tool.name)) {
        throw new DOMException(`${tool.name} is already registered`, 'InvalidStateError');
      }
      tools.set(tool.name, tool);
      options?.signal?.addEventListener('abort', () => tools.delete(tool.name), { once: true });
    },
  };
  return context;
}

const calls: { name: string; args: Record<string, unknown>; signal?: AbortSignal; images?: boolean }[] = [];

const source: ToolSource = {
  listTools: async () => [
    { name: 'search', description: 'Search the catalog', inputSchema: { type: 'object' } },
    { name: 'cover', description: 'A book\'s cover', inputSchema: { type: 'object' } },
    { name: 'order', description: 'Place an order', inputSchema: { type: 'object' } },
  ],
  callTool: async (name, args, options) => {
    calls.push({ name, args, signal: options?.signal, images: options?.images });
    if (name === 'cover') {
      return [{ type: 'text', text: 'Piranesi' }, { type: 'image', url: 'data:image/png;base64,iVBORw0K' }];
    }
    if (name === 'order') {
      throw new Error('The shop is closed');
    }
    return `[{"title":"Piranesi"}] for ${JSON.stringify(args)}`;
  },
};

// Sets the global `document` and `navigator` for one test, as often as it needs, and puts Node's own back after it.
function globalsFor(context: { after: (fn: () => void) => void }) {
  const names = ['document', 'navigator'] as const;
  const before = names.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
  context.after(() => names.forEach((name, at) => {
    if (before[at]) {
      Object.defineProperty(globalThis, name, before[at]);
    } else {
      delete (globalThis as Record<string, unknown>)[name];
    }
  }));
  return (globals: { document?: object; navigator?: object }) => {
    for (const name of names) {
      Object.defineProperty(globalThis, name, { value: globals[name], configurable: true, writable: true });
    }
  };
}

test('the modelContext is read from document, then from navigator, as Chrome placed it before version 150', (t) => {
  const onDocument = fakeModelContext();
  const onNavigator = fakeModelContext();
  const setGlobals = globalsFor(t);
  setGlobals({ document: { modelContext: onDocument }, navigator: { modelContext: onNavigator } });
  assert.equal(browserModelContext(), onDocument);
  setGlobals({ document: {}, navigator: { modelContext: onNavigator } });
  assert.equal(browserModelContext(), onNavigator);
  setGlobals({ document: { modelContext: {} }, navigator: {} });
  assert.equal(browserModelContext(), null);
});

test('the tools are registered with document.modelContext, with their name, description and schema', async (t) => {
  const browser = fakeModelContext();
  globalsFor(t)({ document: { modelContext: browser }, navigator: {} });
  await registerWebMcpTools(source);
  assert.deepEqual([...browser.tools.keys()], ['search', 'cover', 'order']);
  const { name, description, inputSchema } = browser.tools.get('search')!;
  assert.deepEqual({ name, description, inputSchema }, {
    name: 'search', description: 'Search the catalog', inputSchema: { type: 'object' },
  });
});

test('the tools are registered with navigator.modelContext when document has none', async (t) => {
  const browser = fakeModelContext();
  globalsFor(t)({ document: {}, navigator: { modelContext: browser } });
  await registerWebMcpTools(source);
  assert.equal(browser.tools.size, 3);
});

test('a browser without WebMCP registers nothing and does not read the catalog', async (t) => {
  const setGlobals = globalsFor(t);
  setGlobals({ document: {}, navigator: {} });
  let listed = 0;
  const unregister = await registerWebMcpTools({ ...source, listTools: async () => { listed += 1; return []; } });
  assert.equal(listed, 0);
  unregister();
  setGlobals({ document: undefined, navigator: undefined });
  assert.equal(browserModelContext(), null);
});

test('a call reaches the source with its arguments and signal, and answers in the MCP result shape', async () => {
  const browser = fakeModelContext();
  await registerWebMcpTools(source, { modelContext: browser });
  const signal = new AbortController().signal;
  calls.length = 0;
  assert.deepEqual(await browser.tools.get('search')!.execute({ q: 'calm' }, { signal }), {
    content: [{ type: 'text', text: '[{"title":"Piranesi"}] for {"q":"calm"}' }],
  });
  assert.deepEqual(calls, [{ name: 'search', args: { q: 'calm' }, signal, images: true }]);
  assert.deepEqual(await browser.tools.get('cover')!.execute({}), {
    content: [{ type: 'text', text: 'Piranesi' }, { type: 'image', data: 'iVBORw0K', mimeType: 'image/png' }],
  });
});

test('a failing call rejects, and a tool error the source answers is marked as one', async () => {
  const browser = fakeModelContext();
  const failing: ToolSource = { ...source, callTool: async () => toolError('No such order') };
  await registerWebMcpTools(source, { modelContext: browser });
  await assert.rejects(browser.tools.get('order')!.execute({}), /The shop is closed/);
  const other = fakeModelContext();
  await registerWebMcpTools(failing, { modelContext: other });
  assert.deepEqual(await other.tools.get('order')!.execute({}), {
    content: [{ type: 'text', text: 'Tool error: No such order' }], isError: true,
  });
});

test('the function it gives unregisters every tool it registered, and only those', async () => {
  const browser = fakeModelContext();
  await browser.registerTool({
    name: 'theirs', description: 'Another script\'s tool', inputSchema: {}, execute: async () => ({ content: [] }),
  });
  const unregister = await registerWebMcpTools(source, { modelContext: browser });
  assert.equal(browser.tools.size, 4);
  unregister();
  assert.deepEqual([...browser.tools.keys()], ['theirs']);
  unregister();
  assert.deepEqual([...browser.tools.keys()], ['theirs']);
});

test('a tool the browser refuses is reported and left out, and the others stay registered', async (t) => {
  const warned = t.mock.method(console, 'warn', () => {});
  const browser = fakeModelContext();
  await browser.registerTool({
    name: 'search', description: 'Another script\'s search', inputSchema: {}, execute: async () => ({ content: [] }),
  });
  const unregister = await registerWebMcpTools(source, { modelContext: browser });
  assert.equal(warned.mock.callCount(), 1);
  assert.match(String(warned.mock.calls[0].arguments[0]), /search/);
  assert.equal(browser.tools.get('search')!.description, 'Another script\'s search');
  unregister();
  assert.deepEqual([...browser.tools.keys()], ['search']);
});

test('a catalog that cannot be read rejects, and registers nothing', async () => {
  const browser = fakeModelContext();
  const unreadable: ToolSource = { ...source, listTools: async () => { throw new Error('MCP server down'); } };
  await assert.rejects(registerWebMcpTools(unreadable, { modelContext: browser }), /MCP server down/);
  assert.equal(browser.tools.size, 0);
});
