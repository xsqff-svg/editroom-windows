// Editroom MCP server smoke test (Node 18+; no deps)
// Usage: node scripts/mcp_smoke.mjs [port]
const port = Number(process.argv[2] || 47920);
const url = `http://127.0.0.1:${port}/mcp`;

async function rpc(method, params, id = 1) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  });
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

try {
  const init = await rpc('initialize', { protocolVersion: '2025-03-26', clientInfo: { name: 'editroom-smoke' } });
  const tools = await rpc('tools/list', {}, 2);
  const list = tools?.result?.tools ?? [];
  console.log(`server: ${init?.result?.serverInfo?.name} v${init?.result?.serverInfo?.version}`);
  console.log(`tools:  ${list.length}`);
  console.log(list.map((t) => t.name).join(', '));
  if (!init?.result?.serverInfo || list.length < 41) {
    console.error('smoke FAILED: server up but incomplete');
    process.exit(1);
  }
  console.log('smoke OK');
} catch (e) {
  console.error(`smoke FAILED: cannot reach ${url} (is the Editroom app running?) — ${e.message}`);
  process.exit(2);
}
