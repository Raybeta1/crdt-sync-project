import { useRef, useState } from 'react';
import { useDocumentSync } from './hooks/useDocumentSync';
import type { Block, BlockId, Op } from './types';
import './App.css';

const suggestions = [
  'Continue the thought',
  'Make it more concise',
  'Add a compelling conclusion',
];

function SparklesIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 2l1.25 4.15a6.7 6.7 0 004.6 4.6L22 12l-4.15 1.25a6.7 6.7 0 00-4.6 4.6L12 22l-1.25-4.15a6.7 6.7 0 00-4.6-4.6L2 12l4.15-1.25a6.7 6.7 0 004.6-4.6L12 2z" />
    </svg>
  );
}

function App() {
  const {
    isConnected,
    connectionState,
    documentState,
    documentInfo,
    onlineCount,
    sendOperation,
    requestAiEdit,
    aiStatus,
    error,
    clearError,
    pendingOperationCount,
  } = useDocumentSync();
  const [aiInstruction, setAiInstruction] = useState(
    'Continue this document with one useful paragraph.'
  );
  const [agentId] = useState(() => crypto.randomUUID());
  const sequence = useRef(0);
  const activeBlocks = documentState.blocks.filter((block) => !block.isDeleted);
  const fullText = activeBlocks.map((block) => block.text).join('');
  const characterCount = Array.from(fullText).length;
  const wordCount = fullText.trim() ? fullText.trim().split(/\s+/).length : 0;
  const isAiThinking = aiStatus === 'thinking';

  const handleType = (event: React.ChangeEvent<HTMLTextAreaElement>) => {
    const nextCharacters = Array.from(event.target.value);
    const currentCharacters = Array.from(fullText);
    let prefixLength = 0;

    while (
      prefixLength < currentCharacters.length &&
      prefixLength < nextCharacters.length &&
      currentCharacters[prefixLength] === nextCharacters[prefixLength]
    ) {
      prefixLength += 1;
    }

    let suffixLength = 0;

    while (
      suffixLength < currentCharacters.length - prefixLength &&
      suffixLength < nextCharacters.length - prefixLength &&
      currentCharacters[currentCharacters.length - 1 - suffixLength] ===
        nextCharacters[nextCharacters.length - 1 - suffixLength]
    ) {
      suffixLength += 1;
    }

    const removedCount = currentCharacters.length - prefixLength - suffixLength;
    const insertedCharacters = nextCharacters.slice(
      prefixLength,
      nextCharacters.length - suffixLength
    );

    for (const block of activeBlocks.slice(prefixLength, prefixLength + removedCount)) {
      sendOperation({
        type: 'delete',
        block: { ...block, isDeleted: true },
      });
    }

    let parentId: BlockId | null = activeBlocks[prefixLength - 1]?.id ?? null;

    for (const character of insertedCharacters) {
      const block: Block = {
        id: { agentId, seq: sequence.current++ },
        text: character,
        isDeleted: false,
        parentId,
      };
      const operation: Op = { type: 'insert', block };
      sendOperation(operation);
      parentId = block.id;
    }
  };

  const submitAiRequest = () => {
    if (aiInstruction.trim() && !isAiThinking) {
      requestAiEdit(aiInstruction.trim());
    }
  };

  const syncLabel = !isConnected
    ? connectionState === 'connecting'
      ? 'Connecting'
      : 'Editing offline'
    : pendingOperationCount > 0
      ? `Syncing ${pendingOperationCount}`
      : 'All changes synced';

  return (
    <main className="app-shell">
      <nav className="topbar" aria-label="Application navigation">
        <a className="brand" href="/" aria-label="SignalDraft home">
          <span className="brand-mark" aria-hidden="true">
            <span />
          </span>
          <span>SignalDraft</span>
        </a>
        <div className="nav-links" aria-label="Workspace sections">
          <a href="#editor">Editor</a>
          <a href="#collaborator">Collaborator</a>
          <a href="#preview">Preview</a>
        </div>
        <div className="topbar-actions">
          <span className={`connection-pill ${isConnected ? 'online' : ''}`}>
            <span className="status-dot" />
            {connectionState === 'connected' ? 'Live' : connectionState}
          </span>
          <span className="avatar" aria-label="Your anonymous collaborator">
            {agentId.slice(0, 2).toUpperCase()}
          </span>
        </div>
      </nav>

      <section className="hero-copy">
        <div>
          <span className="eyebrow"><span /> Multiplayer writing, reimagined</span>
          <h1>Ideas move faster when everyone is in sync.</h1>
          <p>
            A fast, focused writing space for people and AI. Every change converges,
            every collaborator stays current, and momentum never gets lost.
          </p>
        </div>
        <div className="presence" aria-label={`${onlineCount} collaborators online`}>
          <span className="presence-faces">
            <span>Y</span>
            {onlineCount > 1 && <span>+{onlineCount - 1}</span>}
          </span>
          <span><strong>{onlineCount}</strong> online now</span>
        </div>
      </section>

      {error && (
        <div className="error-banner" role="alert">
          <span>{error}</span>
          <button type="button" onClick={clearError} aria-label="Dismiss error">×</button>
        </div>
      )}

      <section className="workspace">
        <article className="editor-card" id="editor">
          <header className="card-header">
            <div>
              <span className="card-kicker">Shared document / Editor</span>
              <h2>{documentInfo?.title ?? 'Loading document…'}</h2>
            </div>
            <span className="sync-state" aria-live="polite">
              <span className={pendingOperationCount > 0 ? 'sync-spinner' : 'sync-check'}>
                {pendingOperationCount > 0 ? '' : '✓'}
              </span>
              {syncLabel}
            </span>
          </header>

          <textarea
            className="document-editor"
            value={fullText}
            onChange={handleType}
            placeholder="Start with an idea…"
            disabled={isAiThinking}
            spellCheck="true"
            aria-label="Collaborative document editor"
          />

          <footer className="editor-footer">
            <span>{wordCount} {wordCount === 1 ? 'word' : 'words'}</span>
            <span>{characterCount} characters</span>
            {!isConnected && <span className="offline-note">Changes will sync on reconnect</span>}
          </footer>
        </article>

        <aside className="side-panel">
          <section className="ai-card" id="collaborator">
            <div className="ai-heading">
              <span className="ai-icon"><SparklesIcon /></span>
              <div>
                <span className="card-kicker">Writing partner</span>
                <h2>Ask the collaborator</h2>
              </div>
            </div>
            <p className="ai-description">
              Give the AI a direction and its contribution will appear live for everyone.
            </p>
            <div className="suggestion-list" aria-label="AI prompt suggestions">
              {suggestions.map((suggestion) => (
                <button
                  type="button"
                  key={suggestion}
                  onClick={() => setAiInstruction(suggestion)}
                  disabled={isAiThinking}
                  aria-pressed={aiInstruction === suggestion}
                >
                  {suggestion}
                </button>
              ))}
            </div>
            <textarea
              className="ai-input"
              value={aiInstruction}
              onChange={(event) => setAiInstruction(event.target.value)}
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                  submitAiRequest();
                }
              }}
              disabled={!isConnected || isAiThinking}
              maxLength={2000}
              aria-label="Instruction for the AI collaborator"
            />
            <button
              className="ai-submit"
              type="button"
              onClick={submitAiRequest}
              disabled={!isConnected || isAiThinking || !aiInstruction.trim()}
            >
              <SparklesIcon />
              {isAiThinking ? 'Collaborator is writing…' : 'Add AI contribution'}
            </button>
            <div className="ai-input-meta">
              <span>Press Ctrl/⌘ + Enter to send</span>
              <span>{aiInstruction.length}/2000</span>
            </div>
          </section>

          <section className="preview-card" id="preview">
            <div className="preview-heading">
              <div>
                <span className="card-kicker">Rendered view</span>
                <h2>Live preview</h2>
              </div>
              <span className="live-indicator"><span /> Live</span>
            </div>
            <div className={`preview-content ${fullText ? '' : 'empty'}`}>
              {fullText || 'Your shared draft will appear here as you type.'}
            </div>
          </section>
        </aside>
      </section>

      <footer className="page-footer">
        <span>CRDT-powered · conflict-free by design</span>
        <span>Document {documentInfo?.id.slice(0, 8) ?? 'loading'}</span>
      </footer>
    </main>
  );
}

export default App;
