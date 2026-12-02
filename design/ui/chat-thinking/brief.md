# 对话大厅深度思考

日期：2026-12-02。用户反馈原有思考过程消失，要求在输入框处添加可点击的深度思考功能，开启后显示过程。

## 当前证据

app/services/agent_service.py 的 build_agent 对 isolated 且 supports_thinking 的模型强制发送 enable_thinking=false（同时关闭 chat_template_kwargs.enable_thinking）。控制层普通会话总是提供 history，stream_answer 因此使用 isolated=True。现有 SSE reasoning 事件和前端 appendReasoning 仍保留，但执行过程默认折叠。MessageRepository.save_turn 及 history 回放仅保存/展示回答正文，不保存推理事件。因此本轮无思考内容与刷新后无过程存在不同原因；尚未进行真实模型调用验证。

## 方案 v01

沿用现有白蓝界面，不改导航或聊天整体结构。输入区数字助理选择器右侧加紧凑按钮“深度思考”，使用 aria-pressed 显示开/关，选中为浅蓝底、深蓝文字及勾选状态。默认关闭；发送时捕获本轮选择，生成中禁用开关以免误认为能改变正在运行的请求。按钮开启后对支持思考的引擎实际下发启用参数，关闭时延用普通模式。不支持的模型给明确反馈，不伪造模型过程。临时聊天同样可用；数字人播报保持原有行为。

答复上方用原有过程区升级为可访问的折叠结构，开关开启时自动展开思考内容，结束后仍可折叠。思考区域使用轻边框和辅助字号，正文为主要阅读焦点；执行进度和来源保持独立。只显示上游公开返回的 reasoning/思考摘要和真实工具进度，不从答案反推或生成伪造推理。若模型未返回，显示“本次未返回思考内容”，不永久停留“正在思考”。图中思考文案为示例。

## 实现范围与约束

预计修改聊天模板/样式/JS、请求字段校验和 agent 构建参数，新增本轮开关与流式显示测试。历史过程未持久化需要在实现时补齐普通会话存储、回放和归档一致性；临时会话不得因该功能持久化。现存未提交的其他工作必须保留。无模型密钥/原始数据库内容进入设计文件。

共享 tokens：accent #003087、soft #eef3fb、text #0f172a、secondary #64748b、border #e5eaf2、surface #fff。系统中文无衬线，按钮12–13px、正文14px、思考内容13px、间距8/12/16px。坚持降低密度、清晰焦点、层级留白、精简装饰、视觉一致和避免堆砌。

设计确认前不修改目标前后端实现。当前设计阶段，待展示输入区/思考区 v01 后确认。

## 图片记录

使用内置 image_gen，以 outputs/collaboration-ui/desktop.png 为现有风格参考，生成 chat-thinking-desktop-v01.png。提示词核心：保持白蓝聊天布局，在输入区校园助手右侧添加浅蓝选中的深度思考按钮，在正文上方展示轻量可折叠思考区，示例摘要不代表真实模型返回或事实核验结果。图片已检查：按钮、摘要、正文与主导航完整，中文可辨，未叠加额外说明卡片。等待用户确认该版本并开始实现。

## 已实现与验证（2026-12-02）

用户回复“可以”确认 v01 后完成实现。输入区新增 aria-pressed 开关，默认关闭，仅影响下一次发送；生成、切换会话与查看归档时禁用。开启后发 thinking=true；仅对配置 thinking 支持的模型启用 enable_thinking 与 chat_template_kwargs.enable_thinking，普通聊天保持关闭。使用单独原生 details 展示上游返回内容，默认展开且可键盘折叠；不支持、无返回、中断分别有明确状态。内容通过 textContent 渲染。

messages/message_archives 增量补齐 thinking_requested 与 reasoning_content；后者使用可空 MEDIUMTEXT 兼容 SQLite/MySQL 并避免 255 字截断。普通会话完成及中断时保存已收到的思考内容；刷新、手动归档/恢复、定时归档均保留。思考内容不混入回答、不进入后续模型历史上下文。临时聊天不落库；数字人播报不启用思考展示。历史未曾保存的过程无法追溯补回。

验证结果：tests/pytest/test_chat_thinking.py、test_temporary_chat.py、test_chat_collaboration.py、test_avatar_presentation.py、test_07_chat_assistant.py 共 34 项通过；test_10_chat_export_pdf.py 4 项通过。旧协同页面测试断言仍期待已被此前移除的手动协同指南，本次更新为已有自动协同行为与新输入区控件。tests/test_chat_thinking_ui.py 通过，覆盖请求开关、生成中锁定、展开/键盘折叠、纯文本安全、刷新回放、不支持/无内容/错误、临时会话及 390/320px 无横向溢出。已有 test_chat_collaboration_ui.py、test_temporary_picker_layout.py 也通过。node --check 与 git diff --check 通过。

截图来自实际模板/CSS/JS 与模拟 SSE/历史接口，用于布局和交互验收，示例文字不是外部模型的实测输出。未调用外部模型验证，未运行真实 MySQL 实例；MySQL 列映射通过定向检查。127.0.0.1:10086 当前无服务，下次应用启动 make_app/init_db 会幂等补列。没有启动/部署服务，也未改写真实业务数据库。

实际截图路径：D:/projects/CampusAgentOS/outputs/chat-thinking-ui/desktop.png、mobile-390.png、mobile-320.png。
