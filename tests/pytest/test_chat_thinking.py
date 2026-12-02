"""Thinking is opt-in, survives history/archive, and never persists temporary turns."""
import json
from unittest.mock import AsyncMock, patch

from agentica.run.response import RunResponse
from tornado.testing import gen_test

from app.controllers import chat
from app.models.db import get_connection, _translate_column
from app.models.message import MessageRepository
from app.models.stats import MessageArchiveRepository
from app.services import agent_service
from conftest import ApiCase, ADMIN_USER


class TestChatThinking(ApiCase):
    def setUp(self):
        super().setUp()
        self.login()

    def test_boolean_validation(self):
        for value in ("true", 1, None, [], {}):
            assert self.post_json("/api/chat", {"message": "你好", "thinking": value}).code == 400

    def test_opt_in_sse_history_archive_restore_and_context_separation(self):
        seen = []

        async def reply(*args, **kwargs):
            seen.append(kwargs)
            yield {"type": "thinking", "enabled": True}
            yield {"type": "reasoning", "text": "核对资料。"}
            yield {"type": "reasoning", "text": "<script>sample</script>"}
            yield {"type": "delta", "text": "正式回答"}
            yield {"type": "done", "answer": "正式回答"}

        session = "thinking-history"
        with patch.object(chat, "stream_answer", reply):
            response = self.post_json("/api/chat", {"message": "你好", "session_id": session, "thinking": True})
        assert seen[0]["thinking"] is True
        assert response.body.count(b"event: reasoning") == 2
        history = json.loads(self.get_json("/api/history?session_id=" + session).body)
        assert history[0]["thinking_requested"] == 0 and not history[0]["reasoning_content"]
        answer = history[1]
        assert answer["content"] == "正式回答"
        assert answer["reasoning_content"] == "核对资料。<script>sample</script>"
        assert answer["thinking_requested"] == 1
        assert MessageRepository.list_recent("another-user", session_id=session) == []
        assert MessageRepository.change_session(ADMIN_USER, session, "archive") == 2
        archived = json.loads(self.get_json("/api/history?session_id=" + session + "&archived=1").body)
        assert archived[1]["reasoning_content"] == answer["reasoning_content"]
        assert MessageRepository.change_session(ADMIN_USER, session, "restore") == 2
        with patch.object(chat, "stream_answer", reply):
            response = self.post_json("/api/chat", {"message": "继续", "session_id": session})
        assert b"event: reasoning" not in response.body
        assert "reasoning_content" not in seen[-1]["history"][1]
        assert not MessageRepository.list_recent(ADMIN_USER, session_id=session)[-1]["reasoning_content"]

    def test_interrupted_reasoning_is_saved_but_temporary_and_presentation_are_not(self):
        async def reply(*args, **kwargs):
            yield {"type": "reasoning", "text": "已核对部分资料"}
            raise RuntimeError("interrupted")

        with patch.object(chat, "stream_answer", reply):
            response = self.post_json("/api/chat", {"message": "继续", "session_id": "thinking-fail", "thinking": True})
        assert b"event: error" in response.body
        row = MessageRepository.list_recent(ADMIN_USER, session_id="thinking-fail")[-1]
        assert row["is_partial"] and row["reasoning_content"] == "已核对部分资料"
        with patch.object(chat, "stream_answer", reply), patch.object(MessageRepository, "save_turn") as save:
            self.post_json("/api/chat", {"message": "继续", "session_id": "thinking-temp", "thinking": True, "temporary": True})
        save.assert_not_called()
        with patch.object(chat, "stream_answer", reply):
            response = self.post_json("/api/chat", {"message": "继续", "session_id": "thinking-voice", "thinking": True, "presentation": True})
        assert b"event: reasoning" not in response.body
        assert not MessageRepository.list_recent(ADMIN_USER, session_id="thinking-voice")[-1]["thinking_requested"]

    def test_automatic_archive_keeps_reasoning_and_mysql_column_is_unbounded(self):
        MessageRepository.save_turn(ADMIN_USER, "thinking-auto", "你好", "回答", 0, "",
                                    thinking_requested=True, reasoning_content="摘要" * 300)
        with get_connection() as conn:
            conn.execute("UPDATE messages SET created_at = '2000-01-01 00:00:00' WHERE session_id = ?", ("thinking-auto",))
        MessageArchiveRepository.archive_before(90)
        rows = MessageRepository.list_recent(ADMIN_USER, session_id="thinking-auto", archived=True)
        assert rows[-1]["reasoning_content"] == "摘要" * 300
        assert rows[-1]["thinking_requested"] == 1
        assert _translate_column("reasoning_content MEDIUMTEXT") == "`reasoning_content` MEDIUMTEXT"

    def test_provider_parameters_follow_switch_only_for_supported_models(self):
        for supported, thinking in ((True, True), (True, False), (False, True), (False, False)):
            with patch.object(agent_service, "_model_conf", return_value={
                    "id": "test", "api_key": "test", "base_url": "https://example.com/v1",
                    "supports_thinking": supported}), \
                    patch.object(agent_service.DigitalEmployeeRepository, "get_default", return_value=None), \
                    patch.object(agent_service.DigitalEmployeeRepository, "get_first_enabled", return_value=None), \
                    patch.object(agent_service, "Agent") as constructor:
                agent_service.build_agent("thinking-test", isolated=True, thinking=thinking)
            assert constructor.call_args.kwargs["model"].extra_body == (
                {"enable_thinking": thinking, "chat_template_kwargs": {"enable_thinking": thinking}} if supported else None)

    @gen_test
    async def test_stream_filters_reasoning_and_reports_unsupported_engine(self):
        class FakeAgent:
            async def run_stream(self, *args, **kwargs):
                yield RunResponse(reasoning_content="摘要一")
                yield RunResponse(reasoning_content="摘要二")
                yield RunResponse(content="回答")

        for supported, thinking in ((True, True), (True, False), (False, True)):
            with patch.object(agent_service, "chat_engine", return_value={"thinking": supported}), \
                    patch.object(agent_service, "build_agent", return_value=FakeAgent()) as build, \
                    patch.object(agent_service, "material_index", return_value=[]), \
                    patch.object(agent_service, "listing_reply", return_value=None), \
                    patch.object(agent_service, "_retrieve_course_first", new_callable=AsyncMock, return_value=([], [])):
                events = [e async for e in agent_service.stream_answer("你好", "test", history=[], thinking=thinking)]
            assert build.call_args.kwargs["thinking"] == (supported and thinking)
            assert [e["text"] for e in events if e["type"] == "reasoning"] == (["摘要一", "摘要二"] if supported and thinking else [])
            if thinking and not supported:
                assert events[0]["type"] == "thinking" and events[0]["enabled"] is False
            assert events[-1] == {"type": "done", "answer": "回答"}
