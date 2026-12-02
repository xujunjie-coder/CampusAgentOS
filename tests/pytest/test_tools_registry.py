import json
from unittest.mock import patch

from app.controllers import console
from conftest import ApiCase


class TestToolsRegistry(ApiCase):
    def test_registry_binding_counts_and_new_knowledge_tool(self):
        self.login()
        employees = [
            {"id": 1, "name": "助理一", "enabled": 1, "tools": '["task", "campus_knowledge", "campus_knowledge"]'},
            {"id": 2, "name": "助理二", "enabled": 0, "tools": ["campus_knowledge", "weather"]},
            {"id": 3, "name": "未绑定助理", "enabled": 1, "tools": '[]'},
        ]
        with patch.object(console.DigitalEmployeeRepository, 'get_all', return_value=employees):
            response = self.get_json('/api/admin/tools')
        assert response.code == 200
        data = json.loads(response.body)
        by_id = {tool['id']: tool for tool in data['tools']}
        assert data['total_tools'] == len(by_id) == len(data['tools'])
        assert {'campus_knowledge', 'task', 'campus_directory'} <= by_id.keys()
        assert by_id['campus_knowledge']['name'] == '校园知识库检索'
        assert by_id['campus_knowledge']['bound_count'] == 2
        assert [person['id'] for person in by_id['campus_knowledge']['bound']] == [1, 2]
        assert by_id['task']['name'] == '子智能体委派'
        assert '委派' in by_id['task']['desc']
        assert by_id['campus_directory']['bound_count'] == 0
        assert data['bound_total'] == sum(tool['bound_count'] for tool in data['tools']) == 4
        assert '未绑定助理' not in str(by_id['campus_knowledge']['bound'])

    def test_tools_require_login_and_page_has_new_controls(self):
        assert self.get_json('/api/admin/tools').code in (302, 401)
        self.login()
        page = self.fetch('/admin/tools')
        assert page.code == 200
        assert b'id="toolKind"' in page.body and b'id="toolBinding"' in page.body
        assert b'kpiTools' not in page.body
        assert b'TOOL_REGISTRY' not in page.body
