export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
export type ObjectValue = Record<string, unknown>;
export interface ContentRef { digest: number[]; media_type: string; byte_length: number }
export interface Reference {
  source_revision_id: string;
  [field: string]: unknown;
}
export interface PresetBinding { alias: string; catalog_revision: string }
export type CueBinding =
  | { action: 'skip' | 'chime' }
  | { action: 'beep'; milliseconds: number; level: 'soft' | 'normal' }
  | { action: 'audio'; content: ContentRef };
export type Delivery = 'neutral' | 'clear' | 'warm' | 'lively';
export interface Pronunciation { text: string; spoken: string; language?: string; role?: string }
export interface Document {
  text: string;
  format: 'plain' | 'production_script';
  voice: string;
  voice_catalog_revision?: string | null;
  delivery?: Delivery | null;
  reference_voice?: Reference | null;
  language: string;
  speed_milli: number;
  options: { revision: string; roles: Record<string, PresetBinding>; reference_roles?: Record<string, Reference>; cues: Record<string, CueBinding> };
  pronunciation_rules?: Pronunciation[];
}
export interface Issue { line: number; code: string; text: string }
export interface ReadingBlock {
  kind: string;
  line: number;
  line_end: number;
  issues?: string[];
  role?: string;
  language?: string | null;
  delivery?: Delivery;
  text?: string;
  label?: string;
  count?: number;
  milliseconds?: number;
  gap_ms?: number;
  between_cue?: string;
  blocks?: ReadingBlock[];
}
export interface Analysis {
  ready: boolean;
  roles: string[];
  cues: string[];
  issues: Issue[];
  spoken_passages: number;
  readiness?: { syntax_valid: boolean; missing_roles: { name: string; line: number }[]; unresolved_cues: { name: string; line: number }[] };
  reading?: { source_text: string; production: string; blocks: ReadingBlock[] };
  pause_ms?: number;
  shared_voices?: string[];
}
export interface AudioContract {
  sample_rate_hz: number;
  channels: number;
  frame_count: number;
  origin: string;
}
export interface SegmentTiming { key: string; segment_id: string; start_frame: number; end_frame: number; text: string }
export interface Take {
  id: string;
  source_revision: string;
  document_digest: string;
  origin: string;
  contract: AudioContract;
  segment_assembly?: { timings: SegmentTiming[] };
}
export interface SegmentCandidate { id: string; duration_millis: number; frame_count?: number; sample_rate_hz?: number; accepted: boolean; source_revision: string }
export interface Segment {
  key: string;
  index: number;
  line: number;
  role?: string | null;
  language: string;
  text: string;
  spoken_text: string;
  accepted_id?: string | null;
  candidates: SegmentCandidate[];
}
export interface SegmentPlan {
  ready: boolean;
  adopted: boolean;
  can_assemble: boolean;
  all_accepted: boolean;
  document_digest: string;
  segments: Segment[];
  issues: Issue[];
}
export interface SourceRevision { id: string; document: Document; source_digest: string }
export type DubbingMode = 'overlay' | 'replace' | 'insert';
export type DubbingTakeKind = 'segment' | 'recording';
export interface DubbingLink {
  request_file: string;
  request_blake3: string;
  request: {
    schema: string;
    request_id: string;
    mode: DubbingMode;
    target: { project_id: string; revision: string; track_id: string; clip_id?: string | null; start_ms: number; end_ms: number };
    project_title?: string | null;
    text?: string | null;
    context?: string | null;
  };
}
export interface PublishedDubbing {
  result_file: string;
  result: { request_id: string; take_id: string; take_kind: DubbingTakeKind; duration_ms: number; frames: number; sample_rate_hz: number };
}
export interface DubbingStatus {
  state: 'pending' | 'sent' | 'applied' | 'cancelled';
  published?: PublishedDubbing | null;
}
export interface VoiceReference { id: string; name: string; reference: Reference; contract: AudioContract; origin: string }
export interface SoundItem {
  id: string; name: string; contract: AudioContract; origin: string;
  content?: ContentRef | null; metadata?: { category: string; authored_prompt: string; variation: number };
}
export interface VoiceDesign {
  id: string; contract: AudioContract;
  generation: {spec: { description: string; text: string; language: string }};
  accepted_reference?: string;
}
export interface Chapter {
  id: string; title: string; project_id: string; archived: boolean;
  status: string; total_segments: number; completed_segments: number;
  candidate_ids: string[]; audio_id?: string | null; shared_settings_current: boolean; interrupted_unknown?: boolean;
}
export interface Manifest {
  schema: string;
  id: string;
  title: string;
  version: number;
  draft: Document;
  sources: SourceRevision[];
  source_head?: string | null;
  candidates: Take[];
  audio: Take[];
  audio_head?: string | null;
  runs: { id: string; status: string; error?: string | null }[];
  voice_library?: VoiceReference[];
  voice_design_candidates?: VoiceDesign[];
  sound_library?: SoundItem[];
  chapters?: Chapter[];
  chapter_owner?: { project_id: string; chapter_id: string };
  dubbing?: DubbingLink | null;
}
export interface Snapshot {
  project: Manifest;
  path: string;
  analysis: Analysis;
  segment_plan: SegmentPlan;
  chapters: Chapter[];
  chapters_error?: string | null;
  parent_path?: string;
  parent_project?: Manifest;
  chapter?: Chapter;
  shared_settings_current?: boolean;
}
export interface Capabilities {
  voices: { key: string; alias: string; language: string }[];
  languages: string[];
  builtin_sounds: string[];
}
export interface Selection { from: number; to: number }
export interface Playback { file: string; peaks?: number[] }
export interface Cue { start_ms: number; end_ms: number; text: string }
export interface SubtitlePreview {
  track?: { source: string; revision_id?: string; alignment_revision?: string; cues: Cue[] } | null;
  track_error?: string | null;
  transcript?: string;
  language: string;
  duration_ms: number;
  candidates: { id: string; source: string }[];
  candidate_id?: string | null;
  subtitle_candidate_id?: string;
}
export type PreparedAction =
  | { kind: 'render' | 'assemble' }
  | { kind: 'render_segment'; segment_key: string; line: number }
  | { kind: 'export'; audio_id: string; format: 'wav' | 'srt' | 'vtt' };
export interface Proposal {
  projectId: string; baseVersion: number; baseDigest: string;
  before: Document; document: Document; action?: PreparedAction | null; analysis: Analysis;
}
export interface Exchange {
  id: string; user: string; target: string; provider?: AssistantProvider; model: string; effort: string;
  reply?: string | null; error?: string | null; status: string;
  proposal?: Proposal | null; session?: string | null; turnId?: string | null;
  tools: string[];
}
export interface Conversation { schema: string; projectId: string; conversationId: string; exchanges: Exchange[] }
export interface Model {
  model: string; displayName: string; hidden: boolean; isDefault: boolean; defaultReasoningEffort: string;
  supportedReasoningEfforts: { reasoningEffort: string; description?: string }[];
}
export type AssistantProvider = 'codex' | 'agy';
export interface ModelCatalog { executable: string; version: string; models: Model[] }
export interface QuotaWindow { group:string; label:string; remainingPercent:number|null; remainingCount:number|null; limitCount:number|null; resetAt:number|null; windowMinutes:number|null }
export interface QuotaSnapshot { provider:AssistantProvider; windows:QuotaWindow[]; observedAt:number }
export function sameDocument(a: Document, b: Document) {
  // Documents come from the same typed Rust JSON owner. Compare fields
  // structurally because optional maps may be serialized in another order.
  const normalized = (value: unknown): unknown => Array.isArray(value) ? value.map(normalized)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b))
        .map(([key, v]) => [key, normalized(v)]))
      : value;
  return JSON.stringify(normalized(a)) === JSON.stringify(normalized(b));
}
// Batch generation inherits all settings from the collection, while each
// chapter owns its authored text and format (the core settings_digest boundary).
export function chapterSettingsMatch(parent:Document,chapter:Document) {
  return sameDocument({...parent,text:'',format:'plain'},{...chapter,text:'',format:'plain'});
}
export function duration(contract: AudioContract) {
  return contract.frame_count / contract.sample_rate_hz;
}
export function clock(seconds: number, exact = false) {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
  const ms = Math.round(seconds * 1000);
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor(ms / 60_000) % 60;
  const s = Math.floor(ms / 1000) % 60;
  const two = (v: number) => String(v).padStart(2, '0');
  return (h || exact ? two(h) + ':' + two(m) : String(m)) + ':' + two(s) + (exact ? '.' + String(ms % 1000).padStart(3, '0') : '');
}
export function allTakes(project: Manifest): Take[] { return [...project.audio, ...project.candidates].reverse(); }
export const CATALOG_REVISION = 'infer.speech.voice-aliases@20260922.1';
