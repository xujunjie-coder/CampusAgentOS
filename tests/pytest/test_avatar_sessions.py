from unittest.mock import patch

from app.controllers import chat
from conftest import ApiCase


class TestAvatarSessions(ApiCase):
    def setUp(self):
        super().setUp()
        self.login()

    def test_archived_session_returns_recoverable_code_without_generating(self):
        with patch.object(chat.MessageRepository, "is_archived", return_value=True), \
                patch.object(chat, "stream_answer") as generate:
            response = self.post_json("/api/chat", {
                "message": "你好", "session_id": "avatar3d",
            })
        assert response.code == 409
        assert self._json(response)["code"] == "session_archived"
        generate.assert_not_called()
