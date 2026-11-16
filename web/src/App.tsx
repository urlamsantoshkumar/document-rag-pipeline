import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ArrowDown, ArrowDownToLine, ArrowRight, ArrowUp, BookOpen, Check, CheckCheck, ChevronDown, ChevronRight, CircleHelp, Copy, Database, FileText, FolderOpen, Layers3, LoaderCircle, Menu, MessageSquare, Plus, Search, Settings2, ShieldCheck, Sparkles, Trash2, Upload, X, Zap, RotateCcw, PanelRightClose, ExternalLink, AlertCircle } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { api, bytes, modelName } from './api';
import type { Conversation, DocumentRecord, Message, Source, Status } from './api';

type View = 'workspace' | 'library' | 'history';
type Panel = { title: string; subtitle?: string; text: string; sources?: Source[] };
const suggestions = [
  { icon: Sparkles, title: 'Find the big picture', question: 'Summarize the main ideas and findings in these documents.' },
  { icon: Search, title: 'Connect the details', question: 'What are the most important concepts, and how do they relate?' },
  { icon: BookOpen, title: 'Make it simpler', question: 'Explain the main topic in plain language, using examples from the documents.' },
];

function Brand({ compact = false }: { compact?: boolean }) {
  return <div className={`brand ${compact ? 'compact' : ''}`}><div className="brand-mark"><span /><span /><span /></div>{!compact && <><span className="brand-word">lumen<span>®</span></span><span className="brand-tag">WORKSPACE</span></>}</div>;
}

function Modal({ children, title, onClose }: { children: ReactNode; title: string; onClose: () => void }) {
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const focusable = () => Array.from(container.current?.querySelectorAll<HTMLElement>('button:not([disabled]),a[href],input,textarea,[tabindex="0"]') || []);
    focusable()[0]?.focus();
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      if (event.key === 'Tab') {
        const list = focusable(); const first = list[0], last = list[list.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    };
    document.addEventListener('keydown', handler);
    return () => { document.removeEventListener('keydown', handler); previous?.focus(); };
  }, [onClose]);
  return <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}><div ref={container} role="dialog" aria-modal="true" aria-label={title} className="modal"><div className="modal-title"><h2>{title}</h2><button className="icon-button" aria-label="Close dialog" onClick={onClose}><X size={19} /></button></div>{children}</div></div>;
}

export default function App() {
  const [view, setView] = useState<View>('workspace');
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [status, setStatus] = useState<Status | null>(null);
  const [loading, setLoading] = useState(true);
  const [active, setActive] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [question, setQuestion] = useState('');
  const [pending, setPending] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [search, setSearch] = useState('');
  const [historySearch, setHistorySearch] = useState('');
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const [settings, setSettings] = useState(false);
  const [help, setHelp] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [removing, setRemoving] = useState<{ type: 'document' | 'conversation'; id: string; name: string } | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [copied, setCopied] = useState<number | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const cloud = status?.provider === 'cloudflare';
  const maxUploadMb = status?.max_upload_mb || 25;
  const ready = documents.filter(d => d.status === 'ready');
  const indexing = documents.filter(d => d.status === 'queued' || d.status === 'processing');
  const effectiveIds = active?.document_ids || selected;
  const scoped = effectiveIds.length ? ready.filter(d => effectiveIds.includes(d.id)) : ready;
  const filtered = documents.filter(d => d.name.toLowerCase().includes(search.toLowerCase()));

  const refresh = useCallback(async () => {
    const [docs, chats] = await Promise.all([api<DocumentRecord[]>('/documents'), api<Conversation[]>('/conversations')]);
    setDocuments(docs); setConversations(chats);
  }, []);
  const refreshStatus = useCallback(() => api<Status>('/status').then(setStatus).catch(() => setStatus(null)), []);
  useEffect(() => { refresh().catch(e => setNotice({ text: e.message, error: true })).finally(() => setLoading(false)); refreshStatus(); }, [refresh, refreshStatus]);
  useEffect(() => { const timer = setInterval(() => { refresh().catch(() => {}); }, indexing.length ? 1800 : 10000); return () => clearInterval(timer); }, [refresh, indexing.length]);
  useEffect(() => { const timer = setInterval(refreshStatus, 20000); return () => clearInterval(timer); }, [refreshStatus]);
  useEffect(() => { if (!notice) return; const timer = setTimeout(() => setNotice(null), notice.error ? 12000 : 5000); return () => clearTimeout(timer); }, [notice]);
  useEffect(() => { bottom.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, [messages, pending]);
  useEffect(() => { const handler = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key === 'k') { e.preventDefault(); setView('workspace'); composer.current?.focus(); } }; window.addEventListener('keydown', handler); return () => window.removeEventListener('keydown', handler); }, []);

  const newChat = () => { if (busy) return; setActive(null); setMessages([]); setQuestion(''); setPending(''); setView('workspace'); setMobileMenu(false); setPanel(null); };
  async function openConversation(c: Conversation) {
    if (busy) return;
    try { const result = await api<Conversation>(`/conversations/${c.id}`); setActive(result); setMessages(result.messages || []); setSelected(result.document_ids); setView('workspace'); setMobileMenu(false); setPanel(null); }
    catch (e) { setNotice({ text: (e as Error).message, error: true }); }
  }
  async function upload(files: FileList | File[]) {
    if (uploading) return;
    setUploading(true); let count = 0; const errors: string[] = [];
    try {
      for (const file of Array.from(files)) {
        if (file.size > maxUploadMb * 1024 * 1024) { errors.push(`${file.name}: exceeds ${maxUploadMb} MB.`); continue; }
        const form = new FormData(); form.append('file', file);
        try { await api('/documents', { method: 'POST', body: form }); count++; await refresh(); }
        catch (e) { errors.push(`${file.name}: ${(e as Error).message}`); }
      }
      setNotice(errors.length ? { text: errors.join(' '), error: true } : { text: `${count} document${count === 1 ? '' : 's'} added. Indexing will continue in the background.` });
    } finally { setUploading(false); if (input.current) input.current.value = ''; }
  }
  async function ask(value = question) {
    const text = value.trim(); if (!text || busy || !scoped.length) return;
    setBusy(true); setQuestion(''); setPending(text); setView('workspace');
    try {
      let current = active;
      if (!current) { current = await api<Conversation>('/conversations', { method: 'POST', body: JSON.stringify({ document_ids: selected }) }); setActive(current); }
      const result = await api<{ messages: Message[]; title: string }>(`/conversations/${current.id}/messages`, { method: 'POST', body: JSON.stringify({ question: text }) });
      setMessages(old => [...old, ...result.messages]); setActive({ ...current, title: result.title });
      await refresh().catch(() => {});
    } catch (e) { setQuestion(text); setNotice({ text: (e as Error).message, error: true }); }
    finally { setBusy(false); setPending(''); }
  }
  async function retry(doc: DocumentRecord) { try { await api(`/documents/${doc.id}/retry`, { method: 'POST' }); await refresh(); setNotice({ text: 'Document queued for indexing.' }); } catch (e) { setNotice({ text: (e as Error).message, error: true }); } }
  async function preview(doc: DocumentRecord) { try { const result = await api<{ text: string; partial: boolean }>(`/documents/${doc.id}/preview`); setPanel({ title: doc.name, subtitle: result.partial ? 'Preview · first six excerpts' : 'Extracted document text', text: result.text || 'Text will appear here after indexing.' }); } catch (e) { setNotice({ text: (e as Error).message, error: true }); } }
  async function confirmRemove() {
    if (!removing) return; setDeleteBusy(true);
    try {
      await api(`/${removing.type === 'document' ? 'documents' : 'conversations'}/${removing.id}`, { method: 'DELETE' });
      if (removing.type === 'document') setSelected(old => old.filter(id => id !== removing.id));
      else if (active?.id === removing.id) newChat();
      await refresh(); setNotice({ text: `${removing.type === 'document' ? 'Document' : 'Conversation'} removed.` }); setRemoving(null);
    } catch (e) { setNotice({ text: (e as Error).message, error: true }); }
    finally { setDeleteBusy(false); }
  }
  function exportChat() {
    const content = `# ${active?.title || 'Conversation'}\n\n` + messages.map(m => `## ${m.role === 'user' ? 'You' : 'Lumen'}\n\n${m.content}\n\n${m.sources?.length ? 'Sources:\n' + m.sources.map((s, i) => `${i + 1}. ${s.name}, excerpt ${s.position + 1}`).join('\n') + '\n' : ''}`).join('\n');
    const url = URL.createObjectURL(new Blob([content], { type: 'text/markdown;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = 'lumen-conversation.md'; a.click(); URL.revokeObjectURL(url);
  }
  async function copy(message: Message) { try { await navigator.clipboard.writeText(message.content); setCopied(message.id); setTimeout(() => setCopied(null), 1800); } catch { setNotice({ text: 'Copy is unavailable. Select the answer text to copy it.', error: true }); } }
  function toggleScope(id: string) { if (active || busy) return; setSelected(old => old.includes(id) ? old.filter(v => v !== id) : [...old, id]); }
  const closeSettings = useCallback(() => setSettings(false), []);
  const closeHelp = useCallback(() => setHelp(false), []);
  const closeRemove = useCallback(() => { if (!deleteBusy) setRemoving(null); }, [deleteBusy]);

  return <div className="app-shell">
    {mobileMenu && <button className="sidebar-scrim" aria-label="Close navigation" onClick={() => setMobileMenu(false)} />}
    <aside className={`sidebar ${mobileMenu ? 'is-open' : ''}`}>
      <Brand />
      <button className="new-chat" onClick={newChat} disabled={busy}><Plus size={18} /> New conversation <span>↗</span></button>
      <div className="nav-label">YOUR SPACE</div>
      <nav aria-label="Main navigation">
        <button className={view === 'workspace' ? 'nav-item active' : 'nav-item'} onClick={() => { setView('workspace'); setMobileMenu(false); }}><MessageSquare size={18} /> Workspace <span className="nav-dot" /></button>
        <button className={view === 'library' ? 'nav-item active' : 'nav-item'} onClick={() => { setView('library'); setMobileMenu(false); }}><FolderOpen size={18} /> Document library <span className="nav-count">{documents.length}</span></button>
        <button className={view === 'history' ? 'nav-item active' : 'nav-item'} onClick={() => { setView('history'); setMobileMenu(false); }}><Layers3 size={18} /> Conversations <span className="nav-count">{conversations.length}</span></button>
      </nav>
      <div className="recent-heading"><span className="nav-label">RECENT CONVERSATIONS</span><button aria-label="View all conversations" className="tiny-button" onClick={() => setView('history')}><ArrowRight size={14} /></button></div>
      <div className="recent-list">{conversations.slice(0, 5).map(c => <button disabled={busy} className={`recent-item ${active?.id === c.id ? 'selected' : ''}`} key={c.id} onClick={() => openConversation(c)}><MessageSquare size={14} /><span>{c.title}</span></button>)}{!conversations.length && <p className="sidebar-empty">Good questions start here.<br />Your conversations will be saved.</p>}</div>
      <div className="sidebar-bottom">
        <div className="local-card"><div className="local-card-head"><span className={`status-light ${status?.online ? 'online' : ''}`} /><span>{cloud ? 'Powered by cloud Llama' : status?.provider === 'openai' ? 'OpenAI configured' : 'Powered by local AI'}</span><Zap size={14} /></div><strong>{modelName(status?.chat_model)}</strong><p>{cloud ? 'Cloud inference · daily free limits' : status?.provider === 'openai' ? 'API usage is billed by your provider.' : 'Your ideas stay on your machine.'}</p><button onClick={() => { setSettings(true); refreshStatus(); }}>Model details <ArrowRight size={13} /></button></div>
        <button className="sidebar-help" onClick={() => setHelp(true)}><CircleHelp size={17} /> A quick guide <ArrowUp size={13} /></button>
        <div className="profile"><div className="avatar">Y</div><div><strong>Your workspace</strong><span>{status?.public_mode ? 'Personal · Cloud edition' : 'Personal · Local edition'}</span></div><button aria-label="Workspace settings" onClick={() => { setSettings(true); refreshStatus(); }}><Settings2 size={17} /></button></div>
      </div>
    </aside>

    <main className="main-shell">
      <header className="topbar"><div className="breadcrumbs"><button className="icon-button mobile-only" aria-label="Open navigation" onClick={() => setMobileMenu(true)}><Menu size={20} /></button><span>Personal workspace</span><ChevronRight size={14} /><strong>{view === 'library' ? 'Document library' : view === 'history' ? 'Conversations' : 'Research desk'}</strong></div><div className="topbar-right"><span className="privacy-label"><ShieldCheck size={14} />{cloud ? 'Cloud Llama workspace' : status?.provider === 'openai' ? 'OpenAI mode' : 'Local-first workspace'}</span><button className="icon-button" aria-label="Open settings" onClick={() => setSettings(true)}><Settings2 size={18} /></button></div></header>
      <div className="page-content">
        <section className="page-heading"><div><div className="eyebrow"><span /> YOUR KNOWLEDGE, CONNECTED</div><h1>{view === 'library' ? 'A home for your knowledge.' : view === 'history' ? 'Pick up where you left off.' : <>Less searching.<br className="mobile-break" /> More <em>understanding.</em></>}</h1><p>{view === 'library' ? 'Upload once. Ask better questions, as often as you like.' : view === 'history' ? 'Every question, answer, and source. Right where you left them.' : 'Bring your documents. Find the answers that matter.'}</p></div><button className="button primary upload-main" onClick={() => input.current?.click()} disabled={uploading}><Plus size={18} />{uploading ? 'Uploading…' : 'Add documents'}</button></section>

        <section className="stats-strip" aria-label="Workspace statistics"><div><div className="stat-icon sage"><FileText size={18} /></div><span><strong>{documents.length.toString().padStart(2, '0')}</strong><small>Documents</small></span></div><div><div className="stat-icon sand"><Layers3 size={18} /></div><span><strong>{ready.reduce((n, d) => n + d.chunks, 0).toLocaleString()}</strong><small>Indexed excerpts</small></span></div><div><div className="stat-icon lilac"><MessageSquare size={18} /></div><span><strong>{conversations.length.toString().padStart(2, '0')}</strong><small>Conversations</small></span></div><div className="model-stat"><span className={`status-light ${status?.online ? 'online' : ''}`} /><span><strong>{status?.online ? 'Ready when you are' : 'Model not connected'}</strong><small>{status?.online ? `${modelName(status.chat_model)} · ${status.provider === 'ollama' ? 'Running locally' : 'API connected'}` : status?.detail || 'Checking model connection…'}</small></span></div></section>

        {!status?.online && !loading && <div className="connection-banner"><AlertCircle size={18} /><span>{status?.detail || 'Cannot reach the backend. Check that the server is running.'}</span><button onClick={refreshStatus}>Check again <RotateCcw size={13} /></button></div>}

        {view === 'workspace' && <div className="workspace-grid">
          <section className="chat-card">
            <div className="card-header"><div><span className="live-dot" /><h2>{active ? active.title : 'Ask your documents'}</h2></div><div className="card-actions">{messages.length > 0 && <button className="icon-button" aria-label="Export conversation as Markdown" onClick={exportChat}><ArrowDownToLine size={17} /></button>}<span className="small-badge">{scoped.length} source{scoped.length !== 1 ? 's' : ''}</span></div></div>
            <div className={`chat-scroll ${!messages.length && !pending ? 'is-empty' : ''}`}>
              {!messages.length && !pending && <div className="chat-welcome"><div className="welcome-illustration" aria-hidden="true"><div className="orbit orbit-one" /><div className="orbit orbit-two" /><div className="mini-document back"><div /><div /><div /></div><div className="mini-document front"><FileText size={24} /><div /><div /><div /></div><span className="sparkle-bubble"><Sparkles size={21} /></span><span className="orbit-dot" /></div><span className="overline">A CONVERSATION WITH YOUR KNOWLEDGE</span><h2>Your next insight<br />starts with a question.</h2><p>{ready.length ? 'Ask across your library. Every answer comes with the excerpts that informed it.' : 'Add a document to turn pages of information into clear, grounded answers.'}</p><div className="suggestion-grid">{suggestions.map(s => <button key={s.title} disabled={!scoped.length || busy} onClick={() => ask(s.question)}><s.icon size={17} /><span>{s.title}</span><ArrowUp size={14} /></button>)}</div></div>}
              {messages.map(m => <div className={`message ${m.role}`} key={m.id}><div className="message-avatar">{m.role === 'user' ? 'Y' : <Brand compact />}</div><div className="message-body"><div className="message-heading"><strong>{m.role === 'user' ? 'You' : 'Lumen'}</strong>{m.role === 'assistant' && <span>Grounded in your documents</span>}</div><div className="markdown"><ReactMarkdown remarkPlugins={[remarkGfm]}>{m.content}</ReactMarkdown></div>{m.sources?.length > 0 && <div className="source-list"><div className="source-label"><BookOpen size={12} /> SOURCES CONSULTED</div>{m.sources.map((s, i) => <button key={`${s.document_id}-${s.position}`} className="source-chip" onClick={() => setPanel({ title: s.name, subtitle: `Source ${i + 1} · Excerpt ${s.position + 1}`, text: s.text, sources: m.sources })}><span>{i + 1}</span><FileText size={12} /><span>{s.name}</span><ChevronRight size={12} /></button>)}</div>}{m.role === 'assistant' && <button className="copy-answer" onClick={() => copy(m)}>{copied === m.id ? <Check size={13} /> : <Copy size={13} />}{copied === m.id ? 'Copied' : 'Copy answer'}</button>}</div></div>)}
              {pending && <><div className="message user"><div className="message-avatar">Y</div><div className="message-body"><div className="message-heading"><strong>You</strong></div><p>{pending}</p></div></div><div className="thinking" role="status"><Brand compact /><div><span className="thinking-dots"><i /><i /><i /></span><p>Finding the right passages and connecting the details…</p></div></div></>}
              <div ref={bottom} />
            </div>
            <div className="composer-area"><form className="composer" onSubmit={e => { e.preventDefault(); ask(); }}><textarea ref={composer} aria-label="Ask a question about your documents" value={question} maxLength={4000} onChange={e => setQuestion(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); ask(); } }} placeholder={scoped.length ? 'What would you like to understand?' : 'Add a document to start the conversation…'} disabled={busy} rows={2} /><div className="composer-toolbar"><span><Layers3 size={13} />{effectiveIds.length ? `${scoped.length} selected documents` : 'Your entire library'}<ChevronDown size={12} /></span><button className="send-button" aria-label="Send question" type="submit" disabled={busy || !question.trim() || !scoped.length}>{busy ? <LoaderCircle className="spin" size={19} /> : <ArrowUp size={19} />}</button></div></form><div className="composer-note"><span><ShieldCheck size={11} />{cloud ? 'Processed by Cloudflare AI' : status?.provider === 'openai' ? 'Processed with OpenAI' : 'Processed with your local model'}</span><span>Check important details against the original.</span></div></div>
          </section>

          <aside className="library-panel"><div className="card-header"><div><h2>Your library</h2><span className="count-bubble">{documents.length}</span></div><button className="tiny-button" aria-label="View document library" onClick={() => setView('library')}><ExternalLink size={15} /></button></div><div className="library-panel-body"><div className={`dropzone ${dragging ? 'dragging' : ''}`} onDragOver={e => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={e => { e.preventDefault(); setDragging(false); upload(e.dataTransfer.files); }}><button onClick={() => input.current?.click()} disabled={uploading}><span className="upload-icon">{uploading ? <LoaderCircle className="spin" size={20} /> : <Upload size={20} />}</span><strong>{uploading ? 'Adding your documents…' : 'Drop your documents here'}</strong><span>or <b>browse files</b></span><small>PDF, DOCX, TXT, MD · up to {maxUploadMb} MB</small></button></div><div className="library-controls"><span>{indexing.length ? `${indexing.length} indexing` : 'AVAILABLE SOURCES'}</span>{selected.length > 0 && !active && <button onClick={() => setSelected([])}>Use all</button>}</div>{active && <div className="scope-note">Sources are saved with this chat. <button disabled={busy} onClick={newChat}>Start a new one</button> to change them.</div>}
              {loading && <div className="loading-state"><LoaderCircle className="spin" size={20} /> Loading library…</div>}
              {!loading && !documents.length && <div className="library-empty"><FolderOpen size={28} /><p>A blank page.<br />A world of possibilities.</p><span>Your documents will appear here.</span></div>}
              <div className="compact-documents">{documents.slice(0, 8).map(doc => <div className={`compact-document ${effectiveIds.includes(doc.id) ? 'selected' : ''}`} key={doc.id}><div className={`file-icon ${doc.suffix.slice(1)}`}><FileText size={18} /><small>{doc.suffix.slice(1).toUpperCase()}</small></div><div className="compact-document-info"><button onClick={() => preview(doc)} title={doc.name}>{doc.name}</button><div className={`doc-state ${doc.status}`}>{doc.status === 'ready' ? <><span />{doc.chunks} excerpts · {bytes(doc.size)}</> : doc.status === 'failed' ? <button onClick={() => retry(doc)}><RotateCcw size={11} /> Retry indexing</button> : <><LoaderCircle className="spin" size={11} />{doc.status === 'queued' ? 'Queued' : `Indexing ${doc.progress}%`}</>}</div>{doc.status === 'processing' && <div className="progress-track"><i style={{ width: `${doc.progress}%` }} /></div>}{doc.status === 'failed' && <p className="inline-error">{doc.error}</p>}</div>{doc.status === 'ready' && <input type="checkbox" aria-label={`Use ${doc.name} in a new conversation`} checked={effectiveIds.includes(doc.id)} disabled={!!active || busy} onChange={() => toggleScope(doc.id)} />}</div>)}</div>
              {documents.length > 8 && <button className="text-link" onClick={() => setView('library')}>View all {documents.length} documents <ArrowRight size={14} /></button>}
              <div className="library-tip"><span className="tip-icon"><Sparkles size={15} /></span><div><strong>A little tip</strong><p>Select specific documents to focus your next conversation. Leave them unchecked to search the entire library.</p></div></div>
            </div><div className="library-footer"><Database size={13} /><span>{bytes(documents.reduce((n, d) => n + d.size, 0))} of documents stored</span><ShieldCheck size={13} /></div></aside>
        </div>}

        {view === 'library' && <section className="table-card"><div className="table-toolbar"><div><h2>All documents <span>{documents.length}</span></h2><p>Your files, organized and ready for conversation.</p></div><label className="search-field"><Search size={16} /><input placeholder="Find a document…" aria-label="Search documents" value={search} onChange={e => setSearch(e.target.value)} /></label></div><div className="table-scroll"><table><thead><tr><th>DOCUMENT</th><th>STATUS</th><th>EXCERPTS</th><th>ADDED</th><th><span className="sr-only">Actions</span></th></tr></thead><tbody>{filtered.map(doc => <tr key={doc.id}><td><button className="file-cell" onClick={() => preview(doc)}><span className={`file-icon ${doc.suffix.slice(1)}`}><FileText size={19} /></span><span><strong>{doc.name}</strong><small>{doc.suffix.slice(1).toUpperCase()} · {bytes(doc.size)}</small></span></button></td><td><span className={`state-pill ${doc.status}`}>{doc.status === 'ready' ? <CheckCheck size={12} /> : doc.status === 'failed' ? <AlertCircle size={12} /> : <LoaderCircle className="spin" size={12} />}{doc.status === 'ready' ? 'Ready to chat' : doc.status === 'processing' ? `${doc.progress}% indexed` : doc.status === 'failed' ? 'Needs attention' : 'Queued'}</span>{doc.error && <p className="table-error">{doc.error}</p>}</td><td>{doc.chunks || '—'}</td><td>{new Date(doc.created_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</td><td><div className="row-actions">{doc.status === 'ready' && <button className="button subtle" disabled={busy} onClick={() => { newChat(); setSelected([doc.id]); }}>Chat <ArrowRight size={13} /></button>}{doc.status === 'failed' && <button className="icon-button" aria-label={`Retry ${doc.name}`} onClick={() => retry(doc)}><RotateCcw size={16} /></button>}<button className="icon-button danger" disabled={['queued', 'processing'].includes(doc.status) || busy} aria-label={`Remove ${doc.name}`} onClick={() => setRemoving({ type: 'document', id: doc.id, name: doc.name })}><Trash2 size={16} /></button></div></td></tr>)}</tbody></table></div>{!filtered.length && <div className="large-empty"><FolderOpen size={34} /><h3>{search ? 'No matching documents' : 'Make room for your next idea.'}</h3><p>{search ? 'Try a different filename.' : 'Add your first document to start building your knowledge library.'}</p>{!search && <button className="button primary" onClick={() => input.current?.click()}><Plus size={16} /> Add documents</button>}</div>}</section>}

        {view === 'history' && <section className="table-card"><div className="table-toolbar"><div><h2>Saved conversations</h2><p>Continue exploring or export your notes.</p></div><label className="search-field"><Search size={16} /><input aria-label="Search conversations" placeholder="Find a conversation…" value={historySearch} onChange={e => setHistorySearch(e.target.value)} /></label></div><div className="conversation-list">{conversations.filter(c => c.title.toLowerCase().includes(historySearch.toLowerCase())).map(c => <div className="conversation-row" key={c.id}><button onClick={() => openConversation(c)} disabled={busy}><span className="conversation-icon"><MessageSquare size={20} /></span><span><strong>{c.title}</strong><small>{c.document_ids.length ? `${c.document_ids.length} selected sources` : 'Entire library'} · {c.updated_at ? new Date(c.updated_at).toLocaleDateString() : 'Today'}</small></span><ArrowRight size={17} /></button><button className="icon-button danger" disabled={busy} aria-label={`Delete conversation ${c.title}`} onClick={() => setRemoving({ type: 'conversation', id: c.id, name: c.title })}><Trash2 size={16} /></button></div>)}</div>{!conversations.filter(c => c.title.toLowerCase().includes(historySearch.toLowerCase())).length && <div className="large-empty"><MessageSquare size={34} /><h3>{historySearch ? 'No matching conversations' : 'Curiosity starts a conversation.'}</h3><p>{historySearch ? 'Try a different search.' : 'Your chats are saved automatically. Ask your first question to begin.'}</p><button className="button primary" onClick={newChat}>Go to workspace <ArrowRight size={16} /></button></div>}</section>}
        <footer className="page-footer"><span>LUMEN <i> / </i> DOCUMENT INTELLIGENCE</span><span className="creator-credit">Built by <a href="https://github.com/urlamsantoshkumar" target="_blank" rel="noopener noreferrer">Santosh Kumar Urlam <ExternalLink size={13} aria-hidden="true" /></a></span></footer>
      </div>
    </main>
    <input ref={input} type="file" multiple accept=".pdf,.docx,.txt,.md" onChange={e => e.target.files && upload(e.target.files)} className="sr-only" aria-label="Upload documents" />
    {notice && <div className={`toast ${notice.error ? 'error' : ''}`} role={notice.error ? 'alert' : 'status'}>{notice.error ? <AlertCircle size={18} /> : <Check size={18} />}<span>{notice.text}</span><button aria-label="Dismiss notification" onClick={() => setNotice(null)}><X size={16} /></button></div>}
    {panel && <div className="drawer-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) setPanel(null); }}><aside className="source-drawer" aria-label="Source excerpt"><div className="drawer-header"><span><BookOpen size={17} /> SOURCE EXPLORER</span><button className="icon-button" aria-label="Close source explorer" onClick={() => setPanel(null)}><PanelRightClose size={19} /></button></div><div className="drawer-content"><span className="file-icon"><FileText size={26} /></span><h2>{panel.title}</h2><div className="drawer-subtitle">{panel.subtitle}</div><div className="evidence-note"><ShieldCheck size={15} />Original extracted text, so you can check the answer.</div><div className="excerpt-text">{panel.text}</div>{panel.sources && <><h3>Other excerpts in this answer</h3>{panel.sources.map((s, i) => <button className="other-source" key={`${s.document_id}-${s.position}`} onClick={() => setPanel({ ...panel, title: s.name, subtitle: `Source ${i + 1} · Excerpt ${s.position + 1}`, text: s.text })}><span>{i + 1}</span><span>{s.name}<small>Excerpt {s.position + 1}</small></span><ChevronRight size={15} /></button>)}</>}</div></aside></div>}
    {settings && <Modal title="Workspace settings" onClose={closeSettings}><p className="modal-intro">Your model connection and storage, at a glance.</p><div className="settings-status"><span className={`status-light ${status?.online ? 'online' : ''}`} /><strong>{status?.online ? (status.provider === 'ollama' ? 'Your model is connected' : 'Cloud credentials configured') : 'Connection needs attention'}</strong><button className="icon-button" aria-label="Refresh model status" onClick={refreshStatus}><RotateCcw size={16} /></button></div><dl className="settings-list"><div><dt>Provider</dt><dd>{cloud ? 'Cloudflare Workers AI' : status?.provider === 'openai' ? 'OpenAI' : 'Ollama · local inference'}</dd></div><div><dt>Chat model</dt><dd>{status?.chat_model || '—'}</dd></div><div><dt>Embedding model</dt><dd>{status?.embedding_model || '—'}</dd></div><div><dt>Database</dt><dd>{status?.database || '—'} · persistent</dd></div><div><dt>File size limit</dt><dd>{maxUploadMb} MB per document</dd></div></dl><div className="settings-note"><ShieldCheck size={18} /><p>{cloud ? 'Document text and questions are processed by Cloudflare Workers AI. Hosted files and chats are stored in your cloud database. Daily free limits apply.' : status?.provider === 'openai' ? 'Your document excerpts and questions are sent to OpenAI. API usage is billed separately.' : 'With a local Ollama server, your document processing stays on this computer. No API key is needed.'}</p></div><p className="settings-footnote">Model settings are configured in the server environment. Restart the server after changes; reindex documents when changing the embedding model.</p><button className="button primary full-width" onClick={closeSettings}>Back to workspace</button></Modal>}
    {help && <Modal title="Meet your research companion." onClose={closeHelp}><p className="modal-intro">Three small steps from information to insight.</p><div className="guide-step"><span>01</span><div><h3>Bring your documents</h3><p>Upload PDFs, Word files, Markdown, or text. Lumen extracts the text and indexes it in the background.</p></div></div><div className="guide-step"><span>02</span><div><h3>Follow your curiosity</h3><p>Ask a specific question. Select documents to narrow the scope, or explore your entire library.</p></div></div><div className="guide-step"><span>03</span><div><h3>Go back to the source</h3><p>Open a source chip beneath any answer to inspect the original excerpt. Export conversations as Markdown.</p></div></div><div className="settings-note"><BookOpen size={18} /><p>Scanned PDFs need OCR before uploading. Complex equations and tables may lose formatting during extraction.</p></div><button className="button primary full-width" onClick={closeHelp}>Let’s explore <ArrowRight size={16} /></button></Modal>}
    {removing && <Modal title={`Remove ${removing.type}?`} onClose={closeRemove}><p className="modal-intro">{removing.name}</p><p className="delete-explanation">{removing.type === 'document' ? 'This removes the uploaded file and its index. Existing conversations keep their saved answers and excerpts. You can upload the file again.' : 'This removes the saved conversation and all its messages. Export any notes you want to keep first.'}</p><div className="modal-buttons"><button className="button secondary" onClick={closeRemove} disabled={deleteBusy}>Keep it</button><button className="button delete-button" onClick={confirmRemove} disabled={deleteBusy}>{deleteBusy ? <LoaderCircle className="spin" size={16} /> : <Trash2 size={16} />}Remove {removing.type}</button></div></Modal>}
  </div>;
}
