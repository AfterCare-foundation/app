// Knows when a system question (camera, notifications, the "icon changed" alert) is on the screen.
// The app asked it, so the user has not left. Plain TypeScript so it can be tested in Node.

let open = 0;

export function systemPromptOpen(): boolean {
  return open > 0;
}

/**
 * Runs `ask`, which shows a system question, and counts it as open until it is answered.
 * `settleMs` keeps it open a little longer for a question that appears only after `ask` returned.
 */
export async function duringSystemPrompt<T>(ask: () => Promise<T>, settleMs = 0): Promise<T> {
  open += 1;
  const close = (): void => {
    open -= 1;
  };
  try {
    return await ask();
  } finally {
    if (settleMs > 0) {
      setTimeout(close, settleMs);
    } else {
      close();
    }
  }
}
