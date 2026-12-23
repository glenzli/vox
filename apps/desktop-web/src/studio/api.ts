import { invoke, isTauri, convertFileSrc } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open, save } from '@tauri-apps/plugin-dialog';
import type { Analysis, AssistantProvider, Capabilities, Conversation, Document, ModelCatalog, Playback, PreparedAction, QuotaSnapshot, Selection, Snapshot } from './types';

export const desktop = isTauri();
export function request<T = Snapshot>(action: string, fields: Record<string, unknown> = {}) {
  return invoke<T>('vox_request', { request: { ...fields, action } });
}
export const capabilities = () => request<Capabilities>('capabilities');
export const probeRuntime = () => invoke<{ ready: boolean; error?: string }>('vox_probe');
export const analyze = (document: Document) => invoke<Analysis>('analyze_draft', { document });
export const launchProject = () => invoke<string | null>('launch_project');
export const onOpenProject = (callback: () => void) => listen('vox-open-project', callback);
export const launchDubbingRequest = () => invoke<string | null>('launch_dubbing_request');
export const onOpenDubbing = (callback: () => void) => listen('vox-open-dubbing', callback);
export const claimDubbingRequest = (requestFile: string) => invoke<[string,string]>('claim_dubbing_request',{requestFile});
export const models = (provider: AssistantProvider, executable: string | null) => invoke<ModelCatalog>('assistant_models', { provider, executable });
export const quota = (provider:AssistantProvider,executable:string|null) => invoke<QuotaSnapshot>('assistant_quota',{provider,executable});
export const history = (snapshot: Snapshot) => invoke<Conversation>('assistant_history', { path: snapshot.path, projectId: snapshot.project.id });
export const newConversation = (snapshot: Snapshot) => invoke<Conversation>('assistant_new', { path: snapshot.path, projectId: snapshot.project.id });
export const chat = (snapshot: Snapshot, options: {
  requestId: string; provider: AssistantProvider; executable: string | null; model: string; effort: string; message: string;
  scope: 'script' | 'selection'; selection: Selection | null; selectedAudio: string | null;
}) => invoke<Conversation>('assistant_chat', { request: {
  path: snapshot.path, projectId: snapshot.project.id, version: snapshot.project.version, ...options,
} });
export const cancelChat = (requestId: string) => invoke('assistant_cancel', { requestId });
export const resolveProposal = (snapshot: Snapshot, exchangeId: string, apply: boolean) =>
  invoke<{ history: Conversation; action: PreparedAction | null; version: number }>('assistant_resolve',
    { path: snapshot.path, projectId: snapshot.project.id, exchangeId, apply });
export interface Progress { completed?: number; total?: number; chapter_id?: string; status?: string; request_id?: string }
export interface ChatProgress { requestId: string; phase: string; state?: string; tool?: string; status?: string }
export const onProgress = (callback: (progress: Progress) => void) => listen<Progress>('vox-progress', event => callback(event.payload));
export const onChatProgress = (callback: (progress: ChatProgress) => void) => listen<ChatProgress>('assistant-progress', event => callback(event.payload));

export async function chooseProject() {
  // macOS registers .vox directories as file packages. Its file picker can
  // select those packages directly; other platforms use a directory picker.
  const mac = navigator.platform.startsWith('Mac');
  const selected = await open({ directory: !mac, multiple: false, title: 'Open Vox project',
    ...(mac?{filters:[{name:'Vox project',extensions:['vox'] }]}:{}) });
  return typeof selected === 'string' ? selected : null;
}
export async function chooseNewProject(title: string) {
  const safe = title.trim().replace(/[/:\\]/g, '-') || 'Untitled';
  const selected = await save({ defaultPath: safe + '.vox', filters: [{ name: 'Vox project', extensions: ['vox'] }] });
  return selected ? (selected.endsWith('.vox') ? selected : selected + '.vox') : null;
}
export async function chooseFiles(extensions: string[], multiple = false) {
  const value = await open({ multiple, directory: false, filters: [{ name: extensions.join(' / ').toUpperCase(), extensions }] });
  return Array.isArray(value) ? value : value ? [value] : [];
}
export async function chooseCli(title: string) {
  const selected=await open({title,directory:false,multiple:false});
  return typeof selected==='string'?selected:null;
}
export async function chooseExport(name: string, extension: string) {
  const path = await save({ defaultPath: name.replace(/[/:\\]/g, '-') + '.' + extension,
    filters: [{ name: extension.toUpperCase(), extensions: [extension] }] });
  return path ? (path.toLowerCase().endsWith('.' + extension) ? path : path + '.' + extension) : null;
}
export async function choosePackage(name: string) {
  // Core creates a new no-clobber directory. A save dialog supplies an
  // unused destination name, not a directory already created by the picker.
  return await save({ defaultPath: name.replace(/[/:\\]/g, '-') });
}
export const wavUrl = (file: string) => convertFileSrc(file);
export const editorExecutable = () => readLocal<string|null>('wave.executable',null);
export const prepareEcho = () => invoke<string>('prepare_echo');
export const launchEcho = (source: string) => invoke<void>('launch_echo', { source, executable:editorExecutable(),legacyExecutable:readLocal<string|null>('echo.executable',null) });
export const launchEchoClip = (resultFile: string) => invoke<void>('launch_echo_clip', { resultFile, executable:editorExecutable() });
export const stageRecording = (bytes:Uint8Array) => invoke<Playback>('stage_recording',bytes);
export const releaseRecording = (file:string) => invoke<void>('release_recording',{file});
export function reason(error: unknown) { return error instanceof Error ? error.message : String(error); }

export function readLocal<T>(key: string, fallback: T): T {
  try { const value = localStorage.getItem('vox.' + key); return value ? JSON.parse(value) as T : fallback; }
  catch { return fallback; }
}
export function writeLocal(key: string, value: unknown) {
  try { localStorage.setItem('vox.' + key, JSON.stringify(value)); } catch { /* UI preference only */ }
}
