/** How the page talks to the app's own server. */
export interface Message {
  author: string;
  text: string;
}

export async function loadMessages(): Promise<Message[]> {
  const answer = await fetch("/api/messages");
  return answer.json();
}

export async function saveMessage(text: string) {
  await fetch("/api/messages", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
}
