// A delivered answer (a turn of origin result) as a reply card shows it.
// AgentBus writes the result into the turn's prompt (framework
// queue/asked.go ResultPrompt): a header line, then "Agent:", "Turn: <id>,
// <state>", "Session:", maybe "Error:" and "Changed files:", then "Its final
// reply:" and the reply in a fenced block. The card reads the parts it needs
// from there and drops the header prose; the structured facts (who, which
// ask, which thread) come from the turn's origin.
import { Turn } from '../types';

export interface DeliveredResult {
  // The work turn's state as the result names it ("finished", "failed
  // (refused)").
  state?: string;
  error?: string;
  // The final reply, without its fence.
  reply?: string;
}

// True when the turn is a delivered answer with the 0.6.14 fields: it names
// the ask it replies to. Older records keep today's look.
export function isReplyCard(t: Pick<Turn, 'origin'>): boolean {
  return t.origin?.kind === 'result' && !!t.origin.replyTo;
}

export function deliveredResult(prompt: string): DeliveredResult {
  const out: DeliveredResult = {};
  const lines = prompt.split('\n');
  for (const line of lines) {
    const turn = /^Turn: \S+, (.+)$/.exec(line);
    if (turn && out.state === undefined) out.state = turn[1].trim();
    const err = /^Error: (.+)$/.exec(line);
    if (err && out.error === undefined) out.error = err[1].trim();
    if (line.startsWith('Its final reply:')) break;
  }
  const at = lines.findIndex((l) => l.startsWith('Its final reply:'));
  if (at >= 0) {
    // The fence opens on the first line of backticks after the marker and
    // closes on the next line that is the same fence.
    let i = at + 1;
    while (i < lines.length && lines[i].trim() === '') i++;
    const fence = /^(`{3,})[^`]*$/.exec(lines[i] ?? '');
    if (fence) {
      const body: string[] = [];
      for (i = i + 1; i < lines.length && lines[i] !== fence[1]; i++) body.push(lines[i]);
      out.reply = body.join('\n');
    } else {
      out.reply = lines.slice(i).join('\n').trim() || undefined;
    }
  }
  return out;
}
