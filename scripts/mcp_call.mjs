// Minimal MCP-over-HTTP client for manual checks / tests.
// Usage: node scripts/mcp_call.mjs <tool> ['{"json":"args"}'] [--port 47920]
const args = process.argv.slice(2);
const port = args.includes('--port') ? Number(args[args.indexOf('--port') + 1]) : 47920;
const positional = args.filter((a, i) => a !== '--port' && args[i - 1] !== '--port');
const tool = positional[0];
const toolArgs = positional[1] ? JSON.parse(positional[1]) : {};
if (!tool) {
  console.error('usage: node scripts/mcp_call.mjs <tool> [json-args]');
  process.exit(1);
}

const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: toolArgs } }),
});
const json = await res.json();
if (json.error) {
  console.error('RPC error', JSON.stringify(json.error));
  process.exit(1);
}
const r = json.result;
if (r?.isError) {
  console.error('TOOL ERROR:', (r.content || []).map((c) => c.text || '').join('\n'));
  process.exit(1);
}
for (const block of r?.content || []) {
  if (block.type === 'text') console.log(block.text);
  else console.log(`[${block.type} block: ${(block.data || '').length} base64 chars]`);
}
