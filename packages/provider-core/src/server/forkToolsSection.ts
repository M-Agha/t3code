/**
 * Fork (T3 Code (Fork) tools): what the fork's own tools are for, in one section an upgrade
 * keeps whole (FORK.md, "T3 Code (Fork) tools"). Its test holds it under 1,000 bytes.
 */
export const T3_CODE_FORK_TOOLS_SECTION = `### T3 Code (Fork) tools

- Pins: for content the user must find later, pass \`pin: true\` to \`send_to_user\`. To pin a message already sent, find its \`itemId\` with \`t3_thread_read\` (send_to_user messages are in \`view: "activity"\`), then call \`t3_message_pin\`. Pin only what matters; only the user unpins.
- Questions: in a main thread, ask a choice only the user can make with \`t3_question\` \`ask\`, not in your reply. Keep working; read answers with \`list\`.
- Links: \`t3_message_pin\` returns \`messageLink\`, which opens the thread scrolled to that message, and \`link\`, the thread's. Write \`messageLink\` only to point at one message; otherwise the thread link.`;
