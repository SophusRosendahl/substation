"""The Python client against a fake engine: retries and the work loop. Standard library only; runs with either extra.

Run: uv run --extra hermes python -m unittest discover -s tests
"""

import json
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from substation_client import Client


class FakeEngine:
    """Answers each request with the next (status, body) in `replies`, recording paths and bodies."""

    def __init__(self, replies):
        self.replies = list(replies)
        self.requests: list[tuple[str, str, dict]] = []
        engine = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_args):
                pass

            def _reply(self):
                length = int(self.headers.get("content-length") or 0)
                body = json.loads(self.rfile.read(length) or b"null") if length else None
                engine.requests.append((self.command, self.path, body))
                status, reply = engine.replies.pop(0) if engine.replies else (200, None)
                data = json.dumps(reply).encode()
                self.send_response(status)
                self.send_header("content-type", "application/json")
                self.send_header("x-substation", "1")
                self.send_header("content-length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            do_POST = _reply
            do_GET = _reply

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}/substation"

    def close(self):
        self.server.shutdown()


class ClientTest(unittest.TestCase):
    def test_a_tool_call_retries_a_moments_outage_with_the_same_key(self):
        engine = FakeEngine([(503, {"error": "closed"}), (503, {"error": "closed"}), (200, {"status": "executed", "output": None, "text": "ok"})])
        self.addCleanup(engine.close)
        result = Client(harness="t", url=engine.url).call_tool("r1", "reply", {"body": "hi"}, "call_1")
        self.assertEqual(result["status"], "executed")
        self.assertEqual([body["idempotencyKey"] for _, _, body in engine.requests], ["call_1"] * 3)

    def test_other_errors_are_not_retried(self):
        engine = FakeEngine([(400, {"error": "bad input"})])
        self.addCleanup(engine.close)
        with self.assertRaisesRegex(RuntimeError, "HTTP 400: bad input"):
            Client(harness="t", url=engine.url).call_tool("r1", "reply", {}, "call_1")
        self.assertEqual(len(engine.requests), 1)

    def test_request_approval_sends_what_it_is_given(self):
        answered = {"id": "a1", "status": "answered", "answer": {"choice": "Yes", "by": {"kind": "human", "id": "u1"}}}
        engine = FakeEngine([(200, answered)])
        self.addCleanup(engine.close)
        outcome = Client(harness="t", url=engine.url).request_approval("r1", "Go?", options=["Yes", "No"], target="task:t1")
        self.assertEqual(outcome["answer"]["choice"], "Yes")
        self.assertEqual(engine.requests[0][2], {"question": "Go?", "options": ["Yes", "No"], "target": "task:t1"})


class WorkLoopTest(unittest.TestCase):
    def test_the_work_loop_sends_heartbeats_while_the_handler_works_and_then_ends_the_run(self):
        import threading as _t
        import time

        from substation_client import RunEnd, work_loop

        pkg = {"run": {"id": "r1", "interaction": "mention"}}
        engine = FakeEngine([(200, pkg)])
        self.addCleanup(engine.close)
        stop = _t.Event()

        beats = lambda: [path for _, path, _ in engine.requests].count("/substation/runs/r1/heartbeat")

        def handler(_pkg, _stop):
            # Work until three heartbeats have gone out, not for a fixed time: each one is an HTTP call, slow on CI.
            deadline = time.monotonic() + 5
            while beats() < 3 and time.monotonic() < deadline:
                time.sleep(0.02)
            stop.set()
            return RunEnd("done", "Thought for a while.")

        work_loop(Client(harness="t", url=engine.url), handler, stop=stop, log=lambda _l: None, heartbeat_s=0.1)
        paths = [path for _, path, _ in engine.requests]
        self.assertGreaterEqual(paths.count("/substation/runs/r1/heartbeat"), 3, paths)
        self.assertEqual(paths[-1], "/substation/runs/r1/tools/finish")


if __name__ == "__main__":
    unittest.main()
