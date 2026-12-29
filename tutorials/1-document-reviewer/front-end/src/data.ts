/** How the page talks to the app's own server. */
export interface Contract {
  title: string;
  sections: { id: string; text: string }[];
  comments: { author: string; text: string }[];
}

export async function loadContract(): Promise<Contract> {
  const answer = await fetch("/api/contract");
  return answer.json();
}

export async function saveComment(text: string) {
  await fetch("/api/comments", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
}
