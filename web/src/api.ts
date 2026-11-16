export type DocumentRecord = { id: string; name: string; suffix: string; size: number; status: 'queued' | 'processing' | 'ready' | 'failed'; progress: number; words: number; chunks: number; error: string; created_at: string };
export type Source = { document_id: string; name: string; position: number; text: string; score: number };
export type Message = { id: number; role: 'user' | 'assistant'; content: string; sources: Source[]; created_at: string };
export type Conversation = { id: string; title: string; document_ids: string[]; updated_at?: string; messages?: Message[] };
export type Status = { provider: string; chat_model: string; embedding_model: string; database: string; max_upload_mb: number; online: boolean; detail: string; public_mode: boolean };

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api${path}`, { ...options, headers: { ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }), ...options.headers } });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(typeof body.detail === 'string' ? body.detail : `Request failed (${response.status}). Please try again.`);
  }
  return response.json();
}

export function bytes(size: number) { return size >= 1048576 ? `${(size / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(size / 1024))} KB`; }
export function modelName(value?: string) { return value?.replace(/^@cf\/meta\//, '').replace(/^llama-?/, 'Llama ').replace(/:latest$/, '').replace(/-instruct.*$/, '').replace(/-/g, ' ') || 'Connecting…'; }
