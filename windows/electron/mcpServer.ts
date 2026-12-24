import http from 'node:http';
import { AddressInfo } from 'node:net';

export const DEFAULT_MCP_PORT = 47920;

export interface MCPToolDefinition {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, any>;
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    openWorldHint?: boolean;
  };
}

export interface MCPContentBlock {
  type: 'text' | 'image';
  text?: string;
  data?: string;
  mimeType?: string;
}

export interface MCPClientInfo {
  id: string;
  name: string;
  lastSeen: number;
}

const num = (description: string) => ({ type: 'number', description });
const str = (description: string) => ({ type: 'string', description });
const bool = (description: string) => ({ type: 'boolean', description });

function def(
  name: string,
  title: string,
  description: string,
  properties: Record<string, any> = {},
  required: string[] = [],
  readOnlyHint = false
): MCPToolDefinition {
  return {
    name,
    title,
    description,
    inputSchema: { type: 'object', properties, required },
    annotations: { readOnlyHint, destructiveHint: false, openWorldHint: false },
  };
}

export const MCP_INSTRUCTIONS =
  'Editroom is a video editor. Times are in seconds. Video tracks are V1, V2, ... (V1 is bottom; higher tracks cover lower ones) and audio tracks are A1, A2, .... ' +
  'A video with sound is placed as a linked pair: moving, trimming or deleting either moves both. Placing, moving or trimming over another clip on the same track overwrites what is underneath. ' +
  'Start with get_project and list_media; list_fonts lists available title fonts (system + imported); analyze_media finds a song\'s beats/BPM; tag_media labels what is visible in every clip (then search_media(shows=...) finds clips by content); set_effects adds film grain and Photoshop-style blend modes; set_eq applies a 3-band clip EQ; even_audio_levels normalizes clip loudness; remove_range takes a stretch of time out of the whole sequence; insert_gap opens room on every track; trim_clip with ripple moves everything after the clip to stay in sync; separate_vocals runs Demucs to split vocals/accompaniment; look_at_media shows frames of a clip; get_frame shows the rendered cut; search_media searches notes, content tags and transcripts. ' +
  'new_project, open_project and save_project (with a path) start, open and save projects, each in its own tab; the other tools always work on the tab in front, and are refused if the person has changed tabs since your last call. Each edit creates one undo step and can be undone with history.';

export const MCP_TOOL_DEFINITIONS: MCPToolDefinition[] = [
  def('get_project', 'Get project', 'The sequence (size, fps, length), tracks, markers, in/out, captions, and every clip.', {}, [], true),
  def('list_media', 'List media', 'Everything in the media library: id, name, kind, duration, size, fps, notes, beats BPM, and transcript status.', {}, [], true),
  def('list_looks', 'List looks', 'The built-in color looks for set_grade.', {}, [], true),
  def('list_fonts', 'List fonts', 'Font families available for titles: installed system fonts and imported custom fonts (family + name).', {}, [], true),
  def('import_media', 'Import media', 'Adds files to the media library.', {
    paths: { type: 'array', items: { type: 'string' }, description: 'Absolute Windows file paths.' },
  }, ['paths']),
  def('analyze_media', 'Analyze media', 'Analyzes an audio or video file for BPM, beats, and bar starts.', {
    asset_id: str('A library item id.'),
  }, ['asset_id'], true),
  def('get_transcript', 'Get transcript', 'Returns the speech transcript of an asset with sentence and word timestamps.', {
    asset_id: str('A library item id.'),
    words: bool('Include word-level timestamps (default false).'),
  }, ['asset_id'], true),
  def('look_at_media', 'Look at media', 'Returns a contact sheet JPEG of frames from a video or photo.', {
    asset_id: str('A library item id.'),
    frames: { type: 'integer', description: 'Number of frames (default 6, max 12).' },
    times: { type: 'array', items: { type: 'number' }, description: 'Specific timestamps in seconds (max 12).' },
  }, ['asset_id'], true),
  def('note_media', 'Note media', 'Saves descriptive notes on a library item for future reference.', {
    asset_id: str('A library item id.'),
    notes: str('Short description of the clip contents and best moments.'),
  }, ['asset_id', 'notes']),
  def('tag_media', 'Tag media contents', 'Looks at frames of each video/image asset and stores bilingual content keywords (people, objects, scene, mood) so search_media(shows=...) can find clips by what is visible. Uses the configured vision endpoint (local llama-server by default).', {
    asset_ids: { type: 'array', items: { type: 'string' }, description: 'Library item ids to tag (default: every video/image asset that has no tags yet).' },
    force: bool('Re-tag assets that already have content tags (default false).'),
    frames: { type: 'integer', description: 'Contact-sheet tiles per asset (1..8, default 4).' },
  }),
  def('get_frame', 'Get frame', 'Renders and returns a PNG frame of the timeline at a given time (default: playhead).', {
    time: num('Timeline time in seconds.'),
  }, [], true),
  def('search_media', 'Search media', 'Searches library items by notes/name or spoken transcript text.', {
    shows: str('Keyword to match against name or notes.'),
    said: str('Spoken phrase to match in transcripts.'),
  }, [], true),
  def('add_clip', 'Add clip', "Places a library item onto the timeline. A video with sound brings its audio, linked, on an audio track that's free there (a new one if none is). What's underneath on that track is overwritten; the result lists any clips that were.", {
    asset_id: str('A library item id.'),
    start: num('Timeline start in seconds (default: end of track).'),
    track: str('V1, V2... or A1, A2...'),
    source_start: num('Start offset in source file (default 0).'),
    duration: num('Duration in seconds.'),
  }, ['asset_id']),
  def('add_title', 'Add title', "Adds a text title clip. What's underneath on that track is overwritten; the result lists any clips that were.", {
    text: str('Title words.'),
    start: num('Timeline start (default 0).'),
    duration: num('Duration in seconds (default 3).'),
    track: str('Target video track (default: free track above V1).'),
    font: str('Font family name (system or imported; see list_fonts, default Segoe UI).'),
    italic: bool('Italic style (default false).'),
  }, ['text']),
  def('add_solid', 'Add solid', "Adds a solid color clip. What's underneath on that track is overwritten; the result lists any clips that were.", {
    color: str('Hex color like #000000.'),
    start: num('Timeline start (default 0).'),
    duration: num('Duration in seconds (default 3).'),
    track: str('Target video track.'),
  }),
  def('move_clip', 'Move clip', "Moves a clip (and its linked partner) in time and/or to another track of the same kind. What's underneath on that track is overwritten; the result lists any clips that were.", {
    clip_id: str('Clip id.'),
    start: num('New start in seconds.'),
    track: str('Optional target track (V1, A1...).'),
  }, ['clip_id', 'start']),
  def('trim_clip', 'Trim clip', "Moves a clip start and/or end edge on the timeline. An edge pulled out over another clip overwrites it; the result lists any clips that were. With ripple, every track moves instead of being overwritten: a longer clip pushes everything after it later, a shorter one closes the gap, and all tracks stay in sync.", {
    clip_id: str('Clip id.'),
    start: num('New start edge in seconds.'),
    end: num('New end edge in seconds.'),
    ripple: bool('Move everything after the clip on every unlocked track by as much (default false). Pulling start earlier keeps the clip where it starts and adds the time after it. Clips already playing at that point, like music, are not cut when it gets longer.'),
  }, ['clip_id']),
  def('split_clip', 'Split clip', 'Splits a clip (and linked partner) at timeline time.', {
    clip_id: str('Clip id.'),
    at: num('Timeline time in seconds inside the clip.'),
  }, ['clip_id', 'at']),
  def('delete_clips', 'Delete clips', 'Deletes clips and linked partners, optionally ripple-closing gaps.', {
    clip_ids: { type: 'array', items: { type: 'string' }, description: 'Clip ids to delete.' },
    ripple: bool('Close left-behind gaps (default false).'),
  }, ['clip_ids']),
  def('remove_range', 'Remove a stretch of time', 'Takes [start, end) out of the sequence and closes the gap on every unlocked track (or only the named tracks). Clips crossing boundaries are trimmed/split; everything after shifts left to stay in sync.', {
    start: num('Where the stretch starts, in seconds (>= 0).'),
    end: num('Where it ends, in seconds (> start + 1 frame).'),
    tracks: { type: 'array', items: { type: 'string' }, description: 'Only these tracks (V1, A1...). Default: every unlocked track.' },
  }, ['start', 'end']),
  def('insert_gap', 'Insert a gap', 'Opens empty time at a point on every track (or only the tracks given), the reverse of remove_range: everything after it moves later together and stays in sync. Clips crossing the point are cut there; the result lists them. To make one clip longer, use trim_clip with ripple.', {
    at: num('Where the gap starts, in seconds.'),
    duration: num('How long it is, in seconds.'),
    tracks: { type: 'array', items: { type: 'string' }, description: 'Only these tracks (V1, A1...). Default: every unlocked track.' },
  }, ['at', 'duration']),
  def('duplicate_clip', 'Duplicate clip', "Duplicates a clip (and linked partner). What's underneath on that track is overwritten; the result lists any clips that were.", {
    clip_id: str('Clip id.'),
    start: num('Optional target start time.'),
  }, ['clip_id']),
  def('detach_audio', 'Detach audio', 'Unlinks a video clip from its audio clip.', {
    clip_id: str('Clip id.'),
  }, ['clip_id']),
  def('freeze_frame', 'Freeze frame', 'Toggles freeze frame on a video clip.', {
    clip_id: str('Clip id.'),
  }, ['clip_id']),
  def('reverse_clip', 'Reverse clip', 'Reverses playback on one clip (or several, with linked audio); as_group also mirrors their order in time.', {
    clip_id: str('Clip id (single clip). Omit when passing clip_ids.'),
    clip_ids: { type: 'array', items: { type: 'string' }, description: 'Several clip ids to reverse together.' },
    as_group: bool('Also reverse clip order across the selection (Reverse as Group; needs several clips).'),
  }, []),
  def('set_speed', 'Set speed', 'Sets constant playback speed (0.05..100).', {
    clip_id: str('Clip id.'),
    speed: num('Speed multiplier (1 is normal, 0.5 slow-mo, 2 timelapse).'),
  }, ['clip_id', 'speed']),
  def('set_speed_ramp', 'Set speed ramp', 'Applies or removes a smooth speed ramp on a clip.', {
    clip_id: str('Clip id.'),
    speed: num('Target speed from `from` to `to`.'),
    from: num('Source seconds where speed reaches target.'),
    to: num('Source seconds where speed eases back.'),
    ease: num('Ease duration in seconds (default 0.4).'),
    around: num('Surrounding speed (default 1).'),
    remove: bool('Remove existing speed ramp.'),
  }, ['clip_id']),
  def('set_grade', 'Set color grade', 'Sets built-in look, .cube LUT path, exposure, contrast, saturation, temperature, tint, or tonal levels.', {
    clip_ids: { type: 'array', items: { type: 'string' } },
    look: str('Built-in look name from list_looks, .cube path, or "none".'),
    look_intensity: num('0..1'),
    exposure: num('-2..2'),
    contrast: num('-50..50'),
    saturation: num('-100..100'),
    temperature: num('-50..50'),
    tint: num('-50..50'),
    shadows_level: num('-100..100'),
    midtones_level: num('-100..100'),
    highlights_level: num('-100..100'),
    enabled: bool('Enable or bypass grade.'),
  }, ['clip_ids']),
  def('set_effects', 'Set grain / blend effects', 'Adds or updates film Grain and Blend mode on visual clips (video, image, solid). Omit keys you do not want to change; pass {remove:true} to take an effect off.', {
    clip_id: str('Clip id (single clip). Omit when passing clip_ids.'),
    clip_ids: { type: 'array', items: { type: 'string' }, description: 'Several visual clip ids (applies in one go).' },
    grain: {
      type: 'object',
      description: 'Film grain (video/photos/solids): remove, on, amount (0..100, default 45), size (0..100, default 30), roughness (0..100, default 10), chroma (0..100, default 10; 0 = black & white grain).',
    },
    blend: {
      type: 'object',
      description: 'Photoshop-style blend with the tracks under this clip: remove, on, mode (normal, darken, multiply, color_burn, linear_burn, lighten, screen, color_dodge, add, overlay, soft_light, hard_light, difference, exclusion, hue, saturation, color, luminosity; default screen), opacity (0..100, default 100). Put the clip on a track above what it blends with.',
    },
  }, []),
  def('set_audio', 'Set audio & fades', 'Sets clip gain dB and fade in/out durations.', {
    clip_id: str('Clip id.'),
    gain_db: num('-60..12 dB'),
    fade_in: num('Fade in seconds.'),
    fade_out: num('Fade out seconds.'),
  }, ['clip_id']),
  def('set_eq', 'Set clip equalizer', 'Applies a 3-band EQ to an audio clip: presets clearerVoice / backgroundMusic, or custom low/mid/high gains in dB (-15..15). Bands: low shelf 110 Hz, peak 1 kHz, high shelf 8 kHz. Same bands are applied in preview and export.', {
    clip_id: str('Audio clip id.'),
    preset: { type: 'string', enum: ['clearerVoice', 'backgroundMusic', 'custom', 'none'] },
    low: num('Low band gain dB (-15..15).'),
    mid: num('Mid band gain dB (-15..15).'),
    high: num('High band gain dB (-15..15).'),
    enabled: bool('Bypass/enable the EQ without losing settings.'),
  }, ['clip_id']),
  def('even_audio_levels', 'Even out audio levels', 'Measures each audio clip (EBU R128 loudness) and raises/lowers its gain so all clips land on the same target loudness.', {
    clip_ids: { type: 'array', items: { type: 'string' }, description: 'Audio clip ids (default: every audio clip).' },
    target_lufs: num('Target integrated loudness in LUFS (default -16).'),
    apply: bool('false = measure and report only, do not change gain (default true).'),
  }),
  def('separate_vocals', 'Separate vocals (Demucs)', 'Runs Demucs (--two-stems vocals) on a library item: imports a vocals-only file and an accompaniment file as new library items (then add_clip them as needed).', {
    asset_id: str('Library item id (audio or video with sound).'),
    model: { type: 'string', description: 'Demucs model name (default htdemucs).' },
  }, ['asset_id']),
  def('set_transition', 'Set transition', 'Sets incoming transition on a clip.', {
    clip_id: str('Later clip id.'),
    kind: { type: 'string', enum: ['dissolve', 'dipToBlack', 'wipe', 'none'] },
    duration: num('Duration in seconds (default 0.5).'),
  }, ['clip_id', 'kind']),
  def('set_transform', 'Set transform', 'Sets scale and X/Y position offset.', {
    clip_id: str('Clip id.'),
    scale: num('Scale factor (1 = fit).'),
    x: num('Horizontal offset fraction (-5..5).'),
    y: num('Vertical offset fraction (-5..5).'),
    reset: bool('Reset transform to identity.'),
  }, ['clip_id']),
  def('set_title_style', 'Set title style', 'Updates text, font, size, color, position, bold/italic, outline or shadow of a title clip.', {
    clip_id: str('Title clip id.'),
    text: str('New title words.'),
    font: str('Font family name (system or imported; see list_fonts).'),
    size: num('Font size relative to 1080p.'),
    color: str('Hex color like #FFFFFF.'),
    x: num('0..1 horizontal position.'),
    y: num('0..1 vertical position.'),
    bold: bool('Bold weight.'),
    italic: bool('Italic style.'),
    outline_on: bool('Enable/disable text outline.'),
    outline_color: str('Outline hex color like #000000.'),
    outline_width: num('Outline width relative to 1080p (1..24).'),
    shadow_on: bool('Enable/disable text shadow.'),
    shadow_color: str('Shadow hex color like #000000.'),
    shadow_opacity: num('Shadow opacity 0..1.'),
    shadow_blur: num('Shadow blur radius relative to 1080p.'),
    shadow_distance: num('Shadow distance relative to 1080p.'),
    shadow_angle: num('Shadow direction in degrees clockwise from straight up (90 = right, 180 = down).'),
    tracking: num('Extra space between letters, as a percentage of the font size (-50..100).'),
  }, ['clip_id']),
  def('set_solid_color', 'Set solid color', 'Changes a solid clip color.', {
    clip_id: str('Solid clip id.'),
    color: str('Hex color like #000000.'),
  }, ['clip_id', 'color']),
  def('set_captions', 'Set captions', 'Generates or configures speech captions from transcribed audio clips.', {
    clip_ids: { type: 'array', items: { type: 'string' }, description: 'Target clips (omit for all transcribed clips).' },
    remove: bool('Clear captions.'),
    size: num('Font size 28..140.'),
    position: num('Vertical position 0.1..0.95.'),
    highlight: bool('Highlight active spoken word.'),
    hidden: bool('Hide or show captions.'),
  }),
  def('add_track', 'Add track', 'Adds a new video or audio track.', {
    kind: { type: 'string', enum: ['video', 'audio'] },
  }, ['kind']),
  def('set_track', 'Set track', 'Updates track name, hidden, muted, solo, locked, or gain_db.', {
    track: str('Track name (V1, A1...).'),
    name: str('New display name for the track (empty restores V1/A1...).'),
    hidden: bool('Hide video track.'),
    muted: bool('Mute audio track.'),
    solo: bool('Solo audio track.'),
    locked: bool('Lock track.'),
    gain_db: num('Track gain -60..12 dB.'),
  }, ['track']),
  def('set_sequence', 'Set sequence', 'Sets sequence width, height, and fps.', {
    width: { type: 'integer' },
    height: { type: 'integer' },
    fps: num('Frame rate (24, 25, 30, 60...).'),
  }),
  def('set_marker', 'Set marker', 'Adds or edits a timeline marker.', {
    marker_id: str('Optional existing marker id to edit.'),
    time: num('Timeline time in seconds.'),
    name: str('Marker label.'),
    color: { type: 'string', enum: ['yellow', 'red', 'blue', 'green', 'purple'] },
  }),
  def('delete_markers', 'Delete markers', 'Deletes markers by id or all.', {
    marker_ids: { type: 'array', items: { type: 'string' } },
    all: bool('Delete all markers.'),
  }),
  def('set_in_out', 'Set In / Out', 'Sets or clears In and Out range points.', {
    in: num('In point in seconds.'),
    out: num('Out point in seconds.'),
    clear: bool('Clear In/Out points.'),
  }),
  def('playback', 'Playback', 'Play, pause, or seek playhead.', {
    action: { type: 'string', enum: ['play', 'pause', 'seek'] },
    time: num('Target seconds for seek.'),
  }, ['action']),
  def('history', 'Undo / Redo', 'Undoes or redoes the last edit.', {
    action: { type: 'string', enum: ['undo', 'redo'] },
  }, ['action']),
  def('new_project', 'New project', "Starts an empty project, in a tab of its own (or the tab in front, if that's empty). What was open stays open in its tab. Every tool then works on the new one. Give a path to save it there straight away.", {
    path: str('Where to save it, like C:\\Videos\\My Film.editroom.json. The folder has to exist, and there can\'t be a file there already. Without one it\'s Untitled until it\'s saved.'),
  }),
  def('open_project', 'Open project', "Opens an Editroom project file (.editroom.json) in a tab, or brings its tab to the front if it's open already, and answers once it's ready to edit. What was open stays open in its tab. Every tool then works on this one. Says which of its media can't be found.", {
    path: str("The project file's path."),
  }, ['path']),
  def('save_project', 'Save project', "Saves the project to its file. With a path, saves it there and carries on in that file, as Save As does; a project that's never been saved needs one.", {
    path: str('Where to save it, like C:\\Videos\\My Film.editroom.json (default: the file it\'s in). The folder has to exist.'),
    overwrite: bool('Replace another project already at that path. Only if the person asked for it (default false).'),
  }),
  def('export', 'Export video', 'Exports the current timeline to an MP4 file via FFmpeg.', {
    output_path: str('Target .mp4 file path.'),
    width: { type: 'integer', description: 'Output width (optional).' },
    height: { type: 'integer', description: 'Output height (optional).' },
    loudness_target: num('Target LUFS (e.g. -14 for YouTube, -16 for podcasts).'),
    use_in_out: bool('Export only In/Out range.'),
  }, ['output_path']),
];

export type MCPToolExecutor = (
  name: string,
  args: Record<string, any>,
  clientName: string,
  clientKey?: string
) => Promise<MCPContentBlock[]>;

export function handleHandshakeMessage(req: Record<string, any>): Record<string, any> | null {
  const id = req.id;
  const method = req.method;
  const params = (req.params ?? {}) as Record<string, any>;

  const ok = (result: Record<string, any>) => ({ jsonrpc: '2.0', id: id ?? null, result });

  switch (method) {
    case 'initialize': {
      const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : '2025-03-26';
      return ok({
        protocolVersion: requested,
        capabilities: { tools: {} },
        serverInfo: { name: 'Editroom', version: '1.0.0' },
        instructions: MCP_INSTRUCTIONS,
      });
    }
    case 'notifications/initialized':
      return {};
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({ tools: MCP_TOOL_DEFINITIONS });
    case 'resources/list':
      return ok({ resources: [] });
    case 'resources/templates/list':
      return ok({ resourceTemplates: [] });
    case 'prompts/list':
      return ok({ prompts: [] });
    default:
      return null;
  }
}

interface MCPPlace {
  instanceId: string;
  title: string;
  path: string | null;
}

/** Tools that choose/confirm the project an agent works in, and read-only tools safe in any tab. */
const PLACE_SETTLES = new Set(['get_project', 'new_project', 'open_project']);
const PLACE_OPENS = new Set(['new_project', 'open_project']);
const PLACE_ANYWHERE = new Set([...PLACE_SETTLES, 'list_looks']);

function placeRefusal(prev: MCPPlace, front: MCPPlace, tool: string): string {
  const back = prev.path
    ? `open_project with ${prev.path} goes back to “${prev.title}”`
    : `to go back to “${prev.title}”, which isn't saved, the person has to pick its tab`;
  return (
    `“${front.title}” is in front in Editroom now, not “${prev.title}”, the project you were working in, so ${tool} wasn't run and nothing changed. ` +
    `Ask the person before switching projects, since they may be using this one. Then: ${back}, or get_project to work on “${front.title}” instead.`
  );
}

export class EditroomMCPServer {
  private server: http.Server | null = null;
  private clients = new Map<string, MCPClientInfo>();
  private places = new Map<string, MCPPlace>();
  private queue: Promise<void> = Promise.resolve();
  private listeningPort: number | null = null;

  constructor(
    private executor: MCPToolExecutor,
    private onStatusChange?: (status: { running: boolean; port: number | null; clients: MCPClientInfo[] }) => void
  ) {}

  get port(): number | null {
    return this.listeningPort;
  }

  get running(): boolean {
    return this.server !== null && this.listeningPort !== null;
  }

  getConnectedClients(): MCPClientInfo[] {
    return Array.from(this.clients.values());
  }

  async start(preferredPort = DEFAULT_MCP_PORT): Promise<number> {
    if (this.server) return this.listeningPort ?? preferredPort;

    const tryListen = (portToTry: number) =>
      new Promise<number>((resolve, reject) => {
        const srv = http.createServer((req, res) => void this.handleHttp(req, res));
        srv.once('error', (err: NodeJS.ErrnoException) => {
          srv.close();
          reject(err);
        });
        srv.listen(portToTry, '127.0.0.1', () => {
          this.server = srv;
          const addr = srv.address() as AddressInfo | null;
          this.listeningPort = addr?.port ?? portToTry;
          this.notify();
          resolve(this.listeningPort);
        });
      });

    try {
      return await tryListen(preferredPort);
    } catch (err: any) {
      if (preferredPort !== 0 && err?.code === 'EADDRINUSE') {
        return await tryListen(0);
      }
      throw err;
    }
  }

  async stop(): Promise<void> {
    if (!this.server) return;
    await new Promise<void>((resolve) => {
      this.server?.close(() => resolve());
    });
    this.server = null;
    this.listeningPort = null;
    this.notify();
  }

  private notify(): void {
    this.onStatusChange?.({
      running: this.running,
      port: this.listeningPort,
      clients: this.getConnectedClients(),
    });
  }

  private async handleHttp(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Mcp-Session-Id');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS, DELETE');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = req.url?.split('?')[0] ?? '/';
    if (url !== '/mcp') {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found' }));
      return;
    }

    if (req.method === 'DELETE') {
      const sid = req.headers['mcp-session-id'] as string | undefined;
      if (sid) {
        this.clients.delete(sid);
        this.places.delete(sid);
        this.notify();
      }
      res.writeHead(200);
      res.end();
      return;
    }

    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Method not allowed' }));
      return;
    }

    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const bodyText = Buffer.concat(chunks).toString('utf8');

    let payload: any;
    try {
      payload = JSON.parse(bodyText);
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }));
      return;
    }

    if (payload?.method === 'notifications/initialized') {
      res.writeHead(202);
      res.end();
      return;
    }

    const reply = await this.dispatchRpc(payload, req.headers['mcp-session-id'] as string | undefined);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(reply));
  }

  async dispatchRpc(req: Record<string, any>, sessionId?: string): Promise<Record<string, any>> {
    if (req.method === 'initialize') {
      const clientName = req.params?.clientInfo?.name || 'AI Agent';
      const cid = sessionId || clientName;
      this.clients.set(cid, { id: cid, name: clientName, lastSeen: Date.now() });
      this.notify();
    }

    const handshake = handleHandshakeMessage(req);
    if (handshake) return handshake;

    const id = req.id ?? null;
    if (req.method !== 'tools/call') {
      return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } };
    }

    const params = (req.params ?? {}) as Record<string, any>;
    const toolName = String(params.name ?? '');
    const args = (params.arguments ?? {}) as Record<string, any>;
    const clientName = (sessionId && this.clients.get(sessionId)?.name) || 'AI Agent';
    const clientKey = sessionId || clientName;

    const readPlace = async (): Promise<MCPPlace | null> => {
      try {
        const cs = await this.executor('__mcp_active_place', {}, clientName, clientKey);
        const txt = cs?.find((c) => c.type === 'text')?.text;
        if (!txt) return null;
        const j = JSON.parse(txt);
        if (j && typeof j.instanceId === 'string') {
          return { instanceId: j.instanceId, title: String(j.title ?? 'Untitled'), path: j.path ?? null };
        }
      } catch {
        // Executors without place support (e.g. unit-test mocks) simply skip tab tracking.
      }
      return null;
    };

    const run = async (): Promise<Record<string, any>> => {
      try {
        const front = await readPlace();
        const prev = this.places.get(clientKey) ?? null;
        const moved = Boolean(prev && front && prev.instanceId !== front.instanceId);
        if (prev && moved && front && !PLACE_ANYWHERE.has(toolName)) {
          throw new Error(placeRefusal(prev, front, toolName));
        }
        const content = await this.executor(toolName, args, clientName, clientKey);
        if (front && (!prev || !moved || PLACE_SETTLES.has(toolName))) {
          let now = front;
          if (PLACE_OPENS.has(toolName) || toolName === 'save_project') now = (await readPlace()) ?? front;
          this.places.set(clientKey, now);
        }
        const out = [...content];
        if (prev && moved && front && toolName === 'get_project') {
          out.push({
            type: 'text',
            text: `Note: this isn't the project you were working in (“${prev.title}”). “${front.title}” is in front now. Unless the person has said to work on this one, check with them before changing it.`,
          });
        }
        return { jsonrpc: '2.0', id, result: { content: out, isError: false } };
      } catch (err: any) {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: err?.message || String(err) }],
            isError: true,
          },
        };
      }
    };

    // Serialize tool calls sequentially to keep timeline mutations deterministic
    const resultPromise = this.queue.then(run, run);
    this.queue = resultPromise.then(() => undefined, () => undefined);
    return resultPromise;
  }
}
