"""A fake OpenAI-compatible model server and a fake engine client, shared by the adapter tests."""

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

class FakeModel:
    """Answers each chat request with the next scripted step: a list of (tool, args), or a text reply."""

    def __init__(self, steps):
        self.steps = list(steps)
        self.requests: list[dict] = []
        model = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_args):
                pass

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["content-length"])))
                tools = [t["function"]["name"] for t in body.get("tools") or []]
                step = model.steps.pop(0) if "finish" in tools and model.steps else "OK"
                if "finish" in tools:
                    model.requests.append(body)
                message = {"role": "assistant", "content": step if isinstance(step, str) else None}
                if not isinstance(step, str):
                    message["tool_calls"] = [
                        {"id": f"call_{len(model.requests)}_{i}", "type": "function", "function": {"name": n, "arguments": json.dumps(a)}}
                        for i, (n, a) in enumerate(step)
                    ]
                reply = {
                    "id": "x",
                    "object": "chat.completion",
                    "created": 0,
                    "model": body.get("model", "fake"),
                    "choices": [{"index": 0, "message": message, "finish_reason": "stop" if isinstance(step, str) else "tool_calls"}],
                    "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
                }
                if body.get("stream"):
                    self.send_response(200)
                    self.send_header("content-type", "text/event-stream")
                    self.end_headers()
                    delta = {"role": "assistant", "content": message["content"] or ""}
                    chunks = [delta] + [{"tool_calls": [dict(c, index=i)]} for i, c in enumerate(message.get("tool_calls", []))]
                    for d in chunks:
                        self.wfile.write(f"data: {json.dumps({'id': 'x', 'object': 'chat.completion.chunk', 'created': 0, 'model': body.get("model", "fake"), 'choices': [{'index': 0, 'delta': d, 'finish_reason': None}]})}\n\n".encode())
                    end = {"id": "x", "object": "chat.completion.chunk", "created": 0, "model": body.get("model", "fake"), "choices": [{"index": 0, "delta": {}, "finish_reason": reply["choices"][0]["finish_reason"]}], "usage": reply["usage"]}
                    self.wfile.write(f"data: {json.dumps(end)}\n\ndata: [DONE]\n\n".encode())
                    return
                data = json.dumps(reply).encode()
                self.send_response(200)
                self.send_header("content-type", "application/json")
                self.send_header("content-length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.base_url = f"http://127.0.0.1:{self.server.server_address[1]}/v1"

    def close(self):
        self.server.shutdown()


class FakeClient:
    """Stands in for the engine: records tool calls and questions."""

    def __init__(self, answers=None, result_text="ok", new_input=None):
        self.calls: list[tuple[str, dict]] = []
        self.keys: list[str] = []
        self.questions: list[tuple[str, list]] = []
        self.answers = list(answers or [])
        self.result_text = result_text
        # Texts of new input that refuses the next finish(done) calls, one each (a mid-run engine).
        self.new_input = list(new_input or [])

    def call_tool(self, run_id, tool, input, key):
        self.calls.append((tool, input))
        self.keys.append(key)
        if tool == "finish" and input["outcome"] == "done" and self.new_input:
            text = self.new_input.pop(0)
            return {"status": "error", "code": "new_input", "message": "New input arrived.", "text": text}
        if tool == "finish":
            return {"status": "executed", "output": {"status": input["outcome"]}, "text": "done"}
        return {"status": "executed", "output": None, "text": self.result_text}

    def request_approval(self, run_id, question, options=None, **_kw):
        self.questions.append((question, options))
        return self.answers.pop(0) if self.answers else {"timed_out": True}


def package(tools=("reply_to_thread",), extra=()):
    body = {"type": "object", "properties": {"body": {"type": "string"}}}
    finish = {
        "type": "object",
        "properties": {"outcome": {"type": "string", "enum": ["done", "needs_input", "failed"]}, "summary": {"type": "string"}},
        "required": ["outcome", "summary"],
        "additionalProperties": False,
    }
    spec = lambda name: {"name": name, "description": f"Does {name}.", "inputSchema": finish if name == "finish" else body, "policy": "auto"}
    return {
        "run": {"id": "r_1", "interaction": "comment.mention", "about": "comment:c1"},
        "prompt": {"system": "ENGINE SYSTEM PROMPT", "user": "ENGINE USER MESSAGE"},
        "tools": [spec(t) for t in (*tools, "report_progress", "finish")] + list(extra),
        "inputs": [],
        "context": {},
        "instructions": "",
    }
