import Groq from 'groq-sdk';

export async function generateCollaboratorText(
  documentText: string,
  instruction: string
): Promise<string> {
  const apiKey = process.env.GROQ_API_KEY;

  if (!apiKey) {
    throw new Error(
      'The AI collaborator is not configured. Add GROQ_API_KEY to the server environment.'
    );
  }

  const groq = new Groq({ apiKey });
  const completion =
    await groq.chat.completions.create({
      model: 'openai/gpt-oss-20b',

      messages: [
        {
          role: 'user',
          content: `
You are an AI collaborator inside a shared document editor.

Write a short contribution that naturally continues the existing document.

Rules:
- Follow the provided instruction.
- Return only the text that should be appended.
- Do not explain your actions.
- Do not include headings such as "AI response".
- Keep the contribution under 100 words.

Current document:
${documentText.slice(-12000)}

Instruction:
${instruction}
          `.trim(),
        },
      ],

      reasoning_effort: 'low',
      reasoning_format: 'hidden',
      temperature: 0.6,
      top_p: 0.95,
      max_completion_tokens: 512,
    });

  const text =
    completion.choices[0]?.message?.content;

  return text?.trim() ?? '';
}
