import { useRef } from 'react';
import { useDocumentSync } from './hooks/useDocumentSync';
import type { BlockId, Op } from './types';
import './App.css';

function App() {
  const { isConnected, documentState, sendOperation } =
    useDocumentSync();

  const agentId = useRef(crypto.randomUUID());
  const sequence = useRef(0);

  const activeBlocks = documentState.blocks.filter(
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
      const insertedText = newText.slice(fullText.length);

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
      const deleteCount = fullText.length - newText.length;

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

  return (
    <div style={{ padding: '2rem', fontFamily: 'sans-serif' }}>
      <h1>Real-Time CRDT Editor</h1>

      <div style={{ marginBottom: '1rem', fontWeight: 'bold' }}>
        Status: {isConnected ? '🟢 Connected' : '🔴 Disconnected'}
      </div>

      <div style={{ display: 'flex', gap: '2rem' }}>
        <textarea
          value={fullText}
          onChange={handleType}
          placeholder="Start typing here..."
          disabled={!isConnected}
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
          }}
        >
          <strong>Live Document State:</strong>
          <p>{fullText || 'Document is empty'}</p>
        </div>
      </div>
    </div>
  );
}

export default App;