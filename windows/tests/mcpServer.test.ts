import { describe, expect, it } from 'vitest';
import { EditroomMCPServer } from '../electron/mcpServer';
import { createDefaultProject } from '../src/shared/types';
import { addTitleClip } from '../src/shared/timelineOps';

describe('EditroomMCPServer', () => {
  it('handles initialize, tools/list, and tools/call over HTTP JSON-RPC', async () => {
    let project = createDefaultProject('MCPTest');

    const srv = new EditroomMCPServer(async (name, args) => {
      if (name === 'get_project') {
        return [{ type: 'text', text: JSON.stringify({ name: project.name, clips: project.clips.length }) }];
      }
      if (name === 'add_title') {
        const res = addTitleClip(project, String(args.text || 'Hello'), { start: 0, duration: 2 });
        project = res.project;
        return [{ type: 'text', text: JSON.stringify({ id: res.clip.id }) }];
      }
      throw new Error(`Unknown tool: ${name}`);
    });

    const port = await srv.start(0);
    try {
      const endpoint = `http://127.0.0.1:${port}/mcp`;

      const initRes = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: { protocolVersion: '2025-03-26', clientInfo: { name: 'VitestClient' } },
        }),
      });
      const initJson: any = await initRes.json();
      expect(initJson.result.serverInfo.name).toBe('Editroom');

      const listRes = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
      });
      const listJson: any = await listRes.json();
      expect(listJson.result.tools.length).toBe(50);
      const toolNames = listJson.result.tools.map((t: any) => t.name);
      expect(toolNames).toEqual(expect.arrayContaining(['new_project', 'open_project', 'save_project', 'insert_gap']));

      const callRes = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'add_title', arguments: { text: 'MCP Works' } },
        }),
      });
      const callJson: any = await callRes.json();
      expect(callJson.result.isError).toBe(false);
      expect(project.clips).toHaveLength(1);
      expect(project.clips[0].text.string).toBe('MCP Works');
    } finally {
      await srv.stop();
    }
  });
});
