import { describe, expect, it } from 'vitest';
import { EditroomMCPServer, MCPContentBlock } from '../electron/mcpServer';
import { MediaAsset, createDefaultProject } from '../src/shared/types';
import {
  addClipFromAsset,
  addSolidClip,
  overwrittenClips,
} from '../src/shared/timelineOps';

describe('Upstream 2026-12-21: overwrite reports and audio track placement', () => {
  it('reports a clip trimmed, split or removed by placing on top of it', () => {
    let proj = createDefaultProject('Overwrite');
    proj.width = 320;
    proj.height = 180;
    proj.fps = 30;
    const v1 = proj.videoTracks[0].id;
    const base = addSolidClip(proj, { r: 1, g: 0, b: 0, a: 1 }, { start: 0, duration: 6, trackID: v1 });
    proj = base.project;

    const trim = addSolidClip(proj, { r: 0, g: 1, b: 0, a: 1 }, { start: 0, duration: 3, trackID: v1 });
    let report = overwrittenClips(proj, trim.project, [trim.clip.id]);
    expect(report).toHaveLength(1);
    expect(report[0].id).toBe(base.clip.id);
    expect(report[0].change).toBe('trimmed');
    expect(report[0].track).toBe('V1');
    expect(report[0].was).toEqual({ start: 0, end: 6 });
    expect(report[0].now).toEqual([{ start: 3, end: 6 }]);

    const split = addSolidClip(proj, { r: 0, g: 1, b: 0, a: 1 }, { start: 2, duration: 2, trackID: v1 });
    report = overwrittenClips(proj, split.project, [split.clip.id]);
    expect(report).toHaveLength(1);
    expect(report[0].change).toBe('split');
    expect(report[0].now).toEqual([
      { start: 0, end: 2 },
      { start: 4, end: 6 },
    ]);

    const gone = addSolidClip(proj, { r: 0, g: 1, b: 0, a: 1 }, { start: 0, duration: 6, trackID: v1 });
    report = overwrittenClips(proj, gone.project, [gone.clip.id]);
    expect(report).toHaveLength(1);
    expect(report[0].change).toBe('removed');
    expect(report[0].now).toBeUndefined();
  });

  it('puts a video sound on a new audio track rather than overwriting a busy one', () => {
    let proj = createDefaultProject('BusyAudio');
    proj.width = 320;
    proj.height = 180;
    proj.fps = 30;
    const music: MediaAsset = {
      id: 'music', name: 'music.mp3', kind: 'audio', path: 'music.mp3', duration: 10,
      width: 0, height: 0, fps: 0, hasAudio: true,
    };
    const video: MediaAsset = {
      id: 'vid', name: 'vid.mp4', kind: 'video', path: 'vid.mp4', duration: 5,
      width: 320, height: 180, fps: 30, hasAudio: true,
    };
    proj.assets = [music, video];
    const a1 = proj.audioTracks[0].id;
    const a2 = proj.audioTracks[1].id;
    proj = addClipFromAsset(proj, music, { start: 0, duration: 5, trackID: a1 }).project;
    proj = addClipFromAsset(proj, music, { start: 0, duration: 5, trackID: a2 }).project;
    expect(proj.audioTracks).toHaveLength(2);
    expect(proj.clips.filter((c) => c.kind === 'audio')).toHaveLength(2);

    const before = proj;
    const res = addClipFromAsset(proj, video, { start: 0, duration: 2 });
    expect(res.project.audioTracks).toHaveLength(3);
    const audioClips = res.project.clips.filter((c) => c.kind === 'audio');
    expect(audioClips).toHaveLength(3);
    const linked = audioClips.find((c) => c.trackID !== a1 && c.trackID !== a2);
    expect(linked).toBeDefined();
    expect(before.clips.filter((c) => c.kind === 'audio').every((c) => res.project.clips.some((n) => n.id === c.id))).toBe(true);
    expect(overwrittenClips(before, res.project, res.added.map((c) => c.id))).toHaveLength(0);
  });
});

describe('Upstream 2026-12-21: MCP tab place tracking', () => {
  it('refuses edits after the person switches tabs, notes it on get_project, then follows', async () => {
    let active: { instanceId: string; title: string; path: string | null } = {
      instanceId: 'p1', title: 'Wedding', path: 'C:\Film\Wedding.editroom.json',
    };
    const calls: string[] = [];
    const srv = new EditroomMCPServer(async (name): Promise<MCPContentBlock[]> => {
      calls.push(name);
      if (name === '__mcp_active_place') return [{ type: 'text', text: JSON.stringify(active) }];
      if (name === 'get_project') return [{ type: 'text', text: JSON.stringify({ name: active.title }) }];
      if (name === 'add_title') return [{ type: 'text', text: JSON.stringify({ ok: true }) }];
      if (name === 'list_looks') return [{ type: 'text', text: '[]' }];
      if (name === 'new_project') {
        active = { instanceId: 'p3', title: 'Fresh', path: null };
        return [{ type: 'text', text: JSON.stringify({ name: active.title }) }];
      }
      throw new Error(`Unknown tool: ${name}`);
    });
    const port = await srv.start(0);
    try {
      const endpoint = `http://127.0.0.1:${port}/mcp`;
      const call = async (name: string, args: Record<string, any> = {}): Promise<any> => {
        const r = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args },
          }),
        });
        return r.json();
      };

      expect((await call('get_project')).result.isError).toBe(false);
      active = { instanceId: 'p2', title: 'Holiday', path: null };

      const refused = await call('add_title', { text: 'Oops' });
      expect(refused.result.isError).toBe(true);
      const refusal = refused.result.content[0].text as string;
      expect(refusal).toContain('Holiday');
      expect(refusal).toContain('Wedding');
      expect(refusal).toContain("wasn't run");
      expect(calls.filter((c) => c === 'add_title')).toHaveLength(0);

      const looks = await call('list_looks');
      expect(looks.result.isError).toBe(false);

      const noted = await call('get_project');
      expect(noted.result.isError).toBe(false);
      expect(noted.result.content).toHaveLength(2);
      expect(noted.result.content[1].text).toContain("isn't the project you were working in");
      expect(noted.result.content[1].text).toContain('Holiday');

      const allowed = await call('add_title', { text: 'Now fine' });
      expect(allowed.result.isError).toBe(false);
      expect(calls.filter((c) => c === 'add_title')).toHaveLength(1);

      const fresh = await call('new_project');
      expect(fresh.result.isError).toBe(false);
      const editFresh = await call('add_title', { text: 'Fresh title' });
      expect(editFresh.result.isError).toBe(false);
      expect(calls.filter((c) => c === 'add_title')).toHaveLength(2);
    } finally {
      await srv.stop();
    }
  });
});
