import { useRef, useState } from 'react';
import { useDocumentSync } from './hooks/useDocumentSync';
import type { BlockId, Op } from './types';
import './App.css';

function App() {
  const {
    isConnected,
    documentState,
    sendOperation,
    requestAiEdit,
    aiStatus,
    aiError,
  } = useDocumentSync();

  const [aiInstruction, setAiInstruction] =
    useState(
      'Continue this document with one useful paragraph.'
    );

  const agentId = useRef(
    crypto.randomUUID()
  );

  const sequence = useRef(0);

  const activeBlocks =
    documentState.blocks.filter(
      (block) => !block.isDeleted
    );

  const fullText = activeBlocks
    .map((block) => block.text)
    .join('');

  const handleType = (
    event: React.ChangeEvent<HTMLTextAreaElement>
  ) => {
    const newText = event.target.value;

    // Insertion or paste at the end
    if (
      newText.length > fullText.length &&
      newText.startsWith(fullText)
    ) {
      const insertedText = newText.slice(
        fullText.length
      );

      let parentId: BlockId | null =
        activeBlocks.at(-1)?.id ?? null;

      for (const character of insertedText) {
        const block = {
          id: {
            agentId: agentId.current,
            seq: sequence.current++,
          },
          text: character,
          isDeleted: false,
          parentId,
        };

        const operation: Op = {
          type: 'insert',
          block,
        };

        sendOperation(operation);
        parentId = block.id;
      }

      return;
    }

    // Backspace from the end
    if (
      newText.length < fullText.length &&
      fullText.startsWith(newText)
    ) {
      const deleteCount =
        fullText.length - newText.length;

      const blocksToDelete = activeBlocks
        .slice(-deleteCount)
        .reverse();

      for (const block of blocksToDelete) {
        sendOperation({
          type: 'delete',
          block: {
            ...block,
            isDeleted: true,
          },
        });
      }
    }
  };

  const isAiThinking =
    aiStatus === 'thinking';

  return (
    <div
      style={{
        padding: '2rem',
        fontFamily: 'sans-serif',
      }}
    >
      <h1>Real-Time CRDT Editor</h1>

      <div
        style={{
          marginBottom: '1rem',
          fontWeight: 'bold',
        }}
      >
        Status:{' '}
        {isConnected
          ? '🟢 Connected'
          : '🔴 Disconnected'}
      </div>

      <div
        style={{
          display: 'flex',
          gap: '2rem',
        }}
      >
        <textarea
          value={fullText}
          onChange={handleType}
          placeholder="Start typing here..."
          disabled={
            !isConnected || isAiThinking
          }
          style={{
            width: '300px',
            height: '200px',
            padding: '1rem',
          }}
        />

        <div
          style={{
            width: '300px',
            height: '200px',
            padding: '1rem',
            border: '1px solid #ccc',
            backgroundColor: '#f9f9f9',
            color: '#333',
            overflowWrap: 'anywhere',
            whiteSpace: 'pre-wrap',
            overflowY: 'auto',
          }}
        >
          <strong>
            Live Document State:
          </strong>

          <p>
            {fullText ||
              'Document is empty'}
          </p>
        </div>
      </div>

      <div
        style={{
          marginTop: '2rem',
          maxWidth: '650px',
        }}
      >
        <h2>AI Collaborator</h2>

        <input
          type="text"
          value={aiInstruction}
          onChange={(event) =>
            setAiInstruction(
              event.target.value
            )
          }
          disabled={
            !isConnected || isAiThinking
          }
          style={{
            width: '70%',
            padding: '0.75rem',
          }}
        />

        <button
          onClick={() =>
            requestAiEdit(aiInstruction)
          }
          disabled={
            !isConnected ||
            isAiThinking ||
            !aiInstruction.trim()
          }
          style={{
            marginLeft: '0.5rem',
            padding: '0.75rem 1rem',
            cursor: isAiThinking
              ? 'wait'
              : 'pointer',
          }}
        >
          {isAiThinking
            ? 'AI is writing...'
            : 'Ask AI to Collaborate'}
        </button>

        {aiError && (
          <p style={{ color: '#ff6b6b' }}>
            {aiError}
          </p>
        )}
      </div>
    </div>
  );
}

export default App;