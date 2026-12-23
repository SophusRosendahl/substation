"""The NeMo Agent Toolkit adapter against a fake OpenAI-compatible model: what the toolkit sends, and how runs end.

Run: uv run --extra nat python -m unittest discover -s tests
"""

import importlib.util
import json
import threading
import unittest

from fakes import FakeClient, FakeModel, package

from substation_client import STOPPED_SUMMARY, RunEnd

HAS_NAT = importlib.util.find_spec("nat") is not None

EDIT = {
    "name": "propose_edit",
    "description": "Proposes edits.",
    "policy": "propose",
    "inputSchema": {
        "type": "object",
        "properties": {
            "docId": {"type": "string", "pattern": "^[\\w-]+$", "description": "The document's id, from the context."},
            "edits": {
                "type": "array",
                "minItems": 1,
                "items": {"type": "object", "properties": {"find": {"type": "string", "minLength": 1}, "replace": {"type": "string"}}, "required": ["find", "replace"]},
            },
            "rationale": {"type": "string"},
        },
        "required": ["docId", "edits"],
        "additionalProperties": False,
    },
}


def run(steps, client=None, pkg=None, **kw):
    from substation_client.nat import run_with_nat

    model = FakeModel(steps)
    client = client or FakeClient()
    try:
        end = run_with_nat(pkg or package(), client, model="fake", base_url=model.base_url, api_key="x", log=lambda _l: None, **kw)
    finally:
        model.close()
    return end, client, model


@unittest.skipUnless(HAS_NAT, "The NeMo Agent Toolkit is not installed: uv run --extra nat ...")
class NatAdapterTest(unittest.TestCase):
    def test_idempotency_keys_are_the_models_tool_call_ids(self):
        _, client, _ = run([[("reply_to_thread", {"body": "Hi"})], [("finish", {"outcome": "done", "summary": "ok"})]])
        self.assertEqual(client.keys, ["call_1_0", "call_2_0"])

    def test_engine_prompt_as_is_and_only_the_package_tools(self):
        end, client, model = run([[("reply_to_thread", {"body": "Hi"})], [("finish", {"outcome": "done", "summary": "Replied."})]])
        self.assertIsNone(end, "the agent called finish")
        self.assertEqual(client.calls, [("reply_to_thread", {"body": "Hi"}), ("finish", {"outcome": "done", "summary": "Replied."})])
        first = model.requests[0]
        self.assertEqual([(m["role"], m["content"]) for m in first["messages"]], [("system", "ENGINE SYSTEM PROMPT"), ("user", "ENGINE USER MESSAGE")])
        self.assertEqual(sorted(t["function"]["name"] for t in first["tools"]), ["finish", "reply_to_thread", "report_progress"])
        self.assertEqual(len(model.requests), 2, "finish is return_direct: no model call after it")

    def test_nested_schemas_and_descriptions_reach_the_model_and_the_engine(self):
        args = {"docId": "contract", "edits": [{"find": "a", "replace": "b"}], "rationale": "why"}
        _, client, model = run([[("propose_edit", args)], [("finish", {"outcome": "done", "summary": "ok"})]], pkg=package(tools=(), extra=[EDIT]))
        self.assertEqual(client.calls[0], ("propose_edit", args))
        tool = next(t["function"] for t in model.requests[0]["tools"] if t["function"]["name"] == "propose_edit")
        self.assertEqual(tool["description"], "Proposes edits.")
        params = tool["parameters"]
        self.assertEqual(sorted(params["required"]), ["docId", "edits"])
        self.assertEqual(params["properties"]["docId"]["description"], "The document's id, from the context.")
        self.assertEqual(params["properties"]["docId"]["pattern"], "^[\\w-]+$")
        self.assertEqual(params["properties"]["edits"]["minItems"], 1)
        self.assertIn('"minLength": 1', json.dumps(params), "constraints of nested items are shown too")

    def test_constraints_are_shown_but_the_engine_validates(self):
        _, client, _ = run([[("propose_edit", {"docId": "not valid!", "edits": []})], [("finish", {"outcome": "done", "summary": "ok"})]], pkg=package(tools=(), extra=[EDIT]))
        self.assertEqual(client.calls[0], ("propose_edit", {"docId": "not valid!", "edits": []}), "the call reaches the engine, which words the error")

    def test_an_explicit_null_reaches_the_engine_and_a_left_out_field_stays_out(self):
        field = {
            "name": "set_field",
            "description": "Sets a field.",
            "policy": "auto",
            "inputSchema": {"type": "object", "properties": {"field": {"type": "string"}, "value": {"type": ["string", "null"]}, "source": {"type": "string"}}, "required": ["field", "value"]},
        }
        _, client, _ = run([[("set_field", {"field": "address", "value": None})], [("finish", {"outcome": "done", "summary": "ok"})]], pkg=package(tools=(), extra=[field]))
        self.assertEqual(client.calls[0], ("set_field", {"field": "address", "value": None}))

    def test_tool_results_are_the_engines_text(self):
        _, _, model = run([[("reply_to_thread", {"body": "Hi"})], [("finish", {"outcome": "done", "summary": "ok"})]], client=FakeClient(result_text="Reply posted."))
        tool_messages = [m for m in model.requests[1]["messages"] if m["role"] == "tool"]
        self.assertEqual([m["content"] for m in tool_messages], ["Reply posted."])

    def test_asking_ends_needs_input_like_pi(self):
        ask = {"name": "request_approval", "description": "Asks.", "policy": "auto", "inputSchema": {"type": "object", "properties": {"question": {"type": "string"}}, "required": ["question"]}}
        end, client, _ = run([[("request_approval", {"question": "Which cap?"})], "I asked."], pkg=package(extra=[ask]))
        self.assertIsNone(end, "the adapter ends the run itself")
        self.assertEqual(client.calls[0], ("request_approval", {"question": "Which cap?"}))
        self.assertEqual([(t, i["outcome"]) for t, i in client.calls[1:]], [("finish", "needs_input")])

    def test_stopping_without_finish_ends_done_with_the_last_text(self):
        end, client, _ = run(["All done here."])
        self.assertIsNone(end)
        self.assertEqual(client.calls, [("finish", {"outcome": "done", "summary": "All done here."})])

    def test_a_run_ended_elsewhere_stops_the_agent(self):
        class Ended(FakeClient):
            def call_tool(self, run_id, tool, input, key):
                self.calls.append((tool, input))
                return {"status": "error", "code": "run_ended", "text": "The run was cancelled."}

        end, client, model = run([[("reply_to_thread", {"body": "Hi"})], [("reply_to_thread", {"body": "again"})], "x"], client=Ended())
        self.assertIsNone(end)
        self.assertEqual(len(client.calls), 1)

    def test_a_stop_signal_ends_the_run_failed(self):
        stop = threading.Event()
        stop.set()
        end, client, _ = run([[("reply_to_thread", {"body": "Hi"})], "x"], stop=stop)
        self.assertIsNone(end)
        self.assertEqual(client.calls[-1], ("finish", {"outcome": "failed", "summary": STOPPED_SUMMARY}))


if __name__ == "__main__":
    unittest.main()
