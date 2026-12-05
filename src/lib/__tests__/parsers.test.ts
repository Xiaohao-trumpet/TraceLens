import { describe, expect, it } from "vitest";
import { estimateTokens, parseSystemReminders, parseThinkTags } from "../thinkParser";
import { detectRecordSchema } from "../schemaDetector";
import {
  collectSubtreePaths,
  computeExpandedPathsForDepth,
  flattenJsonTree,
  getPathBreadcrumbs,
  searchJsonTree,
} from "../jsonTreeFlattener";
import { decodeParquetBinaryStruct, extractGroundingOverlays } from "../mediaExtractor";
import { BUILTIN_THEMES, DEFAULT_THEME_ID, findThemeById } from "../themes";

describe("thinkParser", () => {
  it("extracts closed and unclosed think blocks", () => {
    const res = parseThinkTags("<think>step 1\nstep 2</think>\nFinal answer");
    expect(res.thinkingBlocks).toEqual(["step 1\nstep 2"]);
    expect(res.cleanContent).toBe("Final answer");

    const unclosed = parseThinkTags("Preface\n<thinking>still reasoning...");
    expect(unclosed.thinkingBlocks).toEqual(["still reasoning..."]);
    expect(unclosed.cleanContent).toBe("Preface");
  });

  it("estimates CJK and ASCII tokens reasonably", () => {
    expect(estimateTokens("hello world")).toBeGreaterThan(0);
    expect(estimateTokens("中文长文本测试推理过程")).toBeGreaterThan(5);
  });
});

describe("schemaDetector", () => {
  it("detects OpenAI multi-turn conversation with tool_calls and reasoning_content", () => {
    const rec = detectRecordSchema({
      id: "traj-1",
      reward: 0.95,
      status: "pass",
      messages: [
        { role: "user", content: "List files" },
        {
          role: "assistant",
          reasoning_content: "Need to run ls",
          content: "",
          tool_calls: [
            {
              id: "call_1",
              type: "function",
              function: { name: "bash", arguments: '{"command":"ls -la"}' },
            },
          ],
        },
        { role: "tool", tool_call_id: "call_1", name: "bash", content: "plan.md\nsrc/" },
      ],
    });

    expect(rec.kind).toBe("conversation");
    if (rec.kind === "conversation") {
      expect(rec.messages).toHaveLength(3);
      expect(rec.messages[1].thinkingBlocks).toEqual(["Need to run ls"]);
      expect(rec.messages[1].toolCalls[0].name).toBe("bash");
      expect(rec.messages[2].toolResults[0].content).toContain("plan.md");
      expect(rec.toolCallCount).toBe(1);
    }
  });

  it("detects ShareGPT and Parquet JSON-stringified messages", () => {
    const rec = detectRecordSchema({
      id: "pq-row",
      conversations: JSON.stringify([
        { from: "human", value: "Hi" },
        { from: "gpt", value: "<thought>ponder</thought>Hello!" },
      ]),
    });

    expect(rec.kind).toBe("conversation");
    if (rec.kind === "conversation") {
      expect(rec.messages[0].role).toBe("user");
      expect(rec.messages[1].role).toBe("assistant");
      expect(rec.messages[1].thinkingBlocks).toEqual(["ponder"]);
      expect(rec.messages[1].content).toBe("Hello!");
    }
  });

  it("detects DPO preference pairs", () => {
    const rec = detectRecordSchema({
      prompt: "Explain Rust ownership",
      chosen: "Ownership ensures memory safety without GC.",
      rejected: "I don't know.",
    });
    expect(rec.kind).toBe("dpo");
  });

  it("detects SFT single-turn records", () => {
    const rec = detectRecordSchema({
      instruction: "Translate to French",
      input: "Good morning",
      output: "<think>simple</think>Bonjour",
    });
    expect(rec.kind).toBe("sft");
    if (rec.kind === "sft") {
      expect(rec.outputThinking).toEqual(["simple"]);
      expect(rec.output).toBe("Bonjour");
    }
  });

  it("detects Claude Code events", () => {
    const rec = detectRecordSchema({
      type: "assistant",
      sessionId: "sess-123",
      message: {
        role: "assistant",
        model: "claude-sonnet",
        content: [
          { type: "thinking", thinking: "Inspecting Cargo.toml" },
          { type: "tool_use", id: "tu_1", name: "Read", input: { path: "Cargo.toml" } },
        ],
      },
    });
    expect(rec.kind).toBe("claude_code_event");
    if (rec.kind === "claude_code_event") {
      expect(rec.messages[0].thinkingBlocks).toEqual(["Inspecting Cargo.toml"]);
      expect(rec.messages[0].toolCalls[0].name).toBe("Read");
    }
  });

  it("falls back to generic JSON when no AI schema matches", () => {
    const rec = detectRecordSchema({ server: "prod-1", port: 8080, flags: [true, false] });
    expect(rec.kind).toBe("generic");
  });
});

describe("jsonTreeFlattener", () => {
  it("computes depth expansion and exact JSONPaths", () => {
    const sample = {
      id: 1,
      messages: [
        { role: "user", content: "hi" },
        { role: "assistant", "special-key": true },
      ],
    };
    const expanded = computeExpandedPathsForDepth(sample, 2);
    const nodes = flattenJsonTree(sample, expanded);
    expect(nodes.some((n) => n.path === "$.messages[0]")).toBe(true);
    const expandedDeep = computeExpandedPathsForDepth(sample, 4);
    const deepNodes = flattenJsonTree(sample, expandedDeep);
    expect(deepNodes.some((n) => n.path === '$.messages[1]["special-key"]')).toBe(true);
  });
});

describe("multimodal mediaExtractor & schemaDetector", () => {
  it("decodes HuggingFace Parquet hex-encoded PNG binary struct", () => {
    const media = decodeParquetBinaryStruct(
      { bytes: "89504e470d0a1a0a0000000d", path: "frame_01.png" },
      "pq-0"
    );
    expect(media).not.toBeNull();
    expect(media?.kind).toBe("image");
    expect(media?.sourceType).toBe("data_uri");
    expect(media?.mimeType).toBe("image/png");
    expect(media?.src.startsWith("data:image/png;base64,")).toBe(true);
    expect(media?.label).toBe("frame_01.png");
  });

  it("extracts OpenAI image_url, Anthropic tool_result screenshots, and links GUI overlays across turns", () => {
    const rec = detectRecordSchema({
      id: "gui-rollout-1",
      reward: 1.0,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "Click the Submit button" },
            { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
          ],
        },
        {
          role: "assistant",
          content: [
            { type: "thinking", thinking: "Submit is at (480, 320)" },
            {
              type: "tool_use",
              id: "tu_1",
              name: "computer",
              input: { action: "click", coordinate: [480, 320] },
            },
          ],
        },
        {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: "tu_1",
              content: [
                {
                  type: "image",
                  source: { type: "base64", media_type: "image/png", data: "BBBB" },
                },
                { type: "text", text: "Clicked (480, 320)" },
              ],
            },
          ],
        },
        {
          role: "assistant",
          content: "Now drag slider <point>120 200</point> inside <box>(100,150),(300,250)</box>",
        },
      ],
    });

    expect(rec.kind).toBe("conversation");
    if (rec.kind === "conversation") {
      expect(rec.allMedia).toHaveLength(2);
      // Turn 1's click(480, 320) should link onto Turn 0's image
      expect(rec.messages[0].media).toHaveLength(1);
      expect(rec.messages[0].media[0].overlays).toHaveLength(1);
      expect(rec.messages[0].media[0].overlays[0].kind).toBe("point");
      expect(rec.messages[0].media[0].overlays[0].coords).toEqual([480, 320]);
      // Turn 3's <point> and <box> should link onto Turn 2's tool_result image
      expect(rec.messages[2].media).toHaveLength(1);
      expect(rec.messages[2].media[0].overlays).toHaveLength(2);
    }
  });

  it("distributes LLaVA top-level images matching <image> tags", () => {
    const rec = detectRecordSchema({
      id: "llava-1",
      images: ["assets/chart1.png", "assets/chart2.png"],
      conversations: [
        { from: "human", value: "Compare <image> with <image>" },
        { from: "gpt", value: "The second chart shows higher throughput." },
      ],
    });

    expect(rec.kind).toBe("conversation");
    if (rec.kind === "conversation") {
      expect(rec.messages[0].media).toHaveLength(2);
      expect(rec.messages[0].media[0].sourceType).toBe("local_path");
      expect(rec.messages[0].media[1].rawRef).toBe("assets/chart2.png");
    }
  });

  it("extracts drag overlays from tool_calls", () => {
    const ovs = extractGroundingOverlays("", [
      {
        name: "computer",
        arguments: { action: "drag", start_coordinate: [100, 200], end_coordinate: [400, 200] },
      },
    ]);
    expect(ovs).toHaveLength(1);
    expect(ovs[0].kind).toBe("drag");
    expect(ovs[0].coords).toEqual([100, 200, 400, 200]);
  });
});

describe("PJdata real trajectory features", () => {
  it("extracts <system-reminder>, nested model/harness badges, tools, and loss mask", () => {
    const rem = parseSystemReminders("<system-reminder>\nSkill list...\n</system-reminder>\n\nSolve the Kaggle task.");
    expect(rem.reminders).toEqual(["Skill list..."]);
    expect(rem.cleanContent).toBe("Solve the Kaggle task.");

    const rec = detectRecordSchema({
      id: "camel--uber__epoch0",
      schema_version: "v0.4.20",
      project: "agent-coding-terminal",
      tools: [
        { type: "function", function: { name: "Bash", description: "Run shell" } },
        { type: "function", function: { name: "Read", description: "Read file" } },
      ],
      metadata: {
        format: "agent_image_text_messages",
        model: { model_name: "deepseek/deepseek-v4.1-flash-1017" },
        harness: { harness_name: "claude_code" },
      },
      messages: [
        { role: "system", content: [{ type: "text", text: "You are Claude Code." }] },
        {
          role: "user",
          content: [
            { type: "text", text: "<system-reminder>Skills info</system-reminder>" },
            { type: "text", text: "Explore `/data/uber_drives.csv`." },
          ],
        },
        {
          role: "assistant",
          loss: 1,
          reasoning_content: "Let's inspect /data",
          content: "Exploring now.",
        },
      ],
    });

    expect(rec.kind).toBe("conversation");
    if (rec.kind === "conversation") {
      expect(rec.tools).toHaveLength(2);
      expect(rec.tools?.[0].name).toBe("Bash");
      expect(rec.badges.some((b) => b.key === "model" && b.value === "deepseek-v4.1-flash-1017")).toBe(true);
      expect(rec.badges.some((b) => b.key === "harness" && b.value === "claude_code")).toBe(true);
      expect(rec.messages[1].systemReminders).toEqual(["Skills info"]);
      expect(rec.messages[1].content).toBe("Explore `/data/uber_drives.csv`.");
      expect(rec.messages[2].loss).toBe(1);
    }
  });

  it("detects AgentCompass ACTF_v1.0 multi-attempt trajectories, metrics, findings, and verifier output", () => {
    const sampleActf = {
      task_id: "data-anonymization_Software",
      category: "Software",
      correct: false,
      attempts: {
        "1": {
          status: "failed",
          score: 0,
          correct: false,
          meta: { model_name: "zai/glm-5.3-flash" },
          analysis_result: {
            loop_detector: {
              is_badcase: true,
              score: 0.9,
              summary: "Repeatedly edited config without re-running pytest",
            },
            clean_check: {
              is_badcase: false,
              score: 0.0,
            },
          },
          extra: {
            eval_raw_data: {
              testcase_output: "FAILED tests/test_anon.py::test_pii - AssertionError",
            },
          },
          trajectory: {
            schema_version: "ACTF_v1.0",
            steps: [
              {
                step_id: 1,
                system_prompt: "You are a terminal benchmark agent.",
                user_content: "Anonymize PII in data.csv.",
                tools: [{ name: "bash", description: "Run shell command" }],
                assistant_content: {
                  reasoning_content: "Check workspace layout first",
                  content: "Inspecting files.",
                  tool_calls: [
                    {
                      id: "tc_1",
                      type: "function",
                      function: { name: "bash", arguments: '{"command":"ls -la"}' },
                    },
                  ],
                },
                metric: {
                  prompt_tokens: 320,
                  completion_tokens: 45,
                  llm_infer_ms: 820,
                  env_action_ms: 115,
                  stop_reason: "tool_calls",
                },
                observation: [
                  {
                    tool_call_id: "tc_1",
                    name: "bash",
                    content: "data.csv\ntests/",
                  },
                ],
              },
              {
                step_id: 2,
                system_prompt: "You are a terminal benchmark agent.",
                user_content: "",
                assistant_content: { content: "", tool_calls: [] },
              },
            ],
          },
        },
        "2": {
          status: "completed",
          score: 1,
          correct: true,
          trajectory: {
            schema_version: "ACTF_v1.0",
            steps: [
              {
                step_id: 1,
                user_content: "Retry anonymization.",
                assistant_content: { content: "All PII masked cleanly." },
              },
            ],
          },
        },
      },
    };

    const rec1 = detectRecordSchema(sampleActf, "1");
    expect(rec1.kind).toBe("conversation");
    if (rec1.kind === "conversation") {
      expect(rec1.sourceFormat).toBe("actf");
      expect(rec1.attemptKeys).toEqual(["1", "2"]);
      expect(rec1.tools?.map((t) => t.name)).toEqual(["bash"]);
      expect(rec1.verifierOutput).toContain("FAILED tests/test_anon.py::test_pii");
      expect(rec1.analysisFindings).toEqual([
        {
          analyzer: "loop_detector",
          score: 0.9,
          summary: "Repeatedly edited config without re-running pytest",
        },
      ]);
      // system + user + assistant + observation (empty step 2 heartbeat skipped)
      expect(rec1.messages).toHaveLength(4);
      expect(rec1.messages[2].thinkingBlocks).toEqual(["Check workspace layout first"]);
      expect(rec1.messages[2].metric?.llmInferMs).toBe(820);
      expect(rec1.messages[2].metric?.stopReason).toBe("tool_calls");
      expect(rec1.messages[3].toolResults[0].content).toContain("data.csv");
    }

    const rec2 = detectRecordSchema(sampleActf, "2");
    expect(rec2.kind).toBe("conversation");
    if (rec2.kind === "conversation") {
      expect(rec2.messages.some((m) => m.content.includes("All PII masked cleanly."))).toBe(true);
    }
  });
});

describe("themes", () => {
  it("provides Claude Desktop light default and One Dark Pro, plus custom theme lookup", () => {
    expect(DEFAULT_THEME_ID).toBe("claude-desktop");
    expect(BUILTIN_THEMES.some((t) => t.id === "claude-desktop" && t.mode === "light")).toBe(true);
    expect(BUILTIN_THEMES.some((t) => t.id === "one-dark-pro" && t.mode === "dark")).toBe(true);

    const custom = [
      {
        ...BUILTIN_THEMES[0],
        id: "catppuccin-latte",
        name: "Catppuccin Latte",
        builtIn: false,
      },
    ];
    expect(findThemeById("catppuccin-latte", custom).name).toBe("Catppuccin Latte");
    expect(findThemeById("missing-theme", custom).id).toBe(DEFAULT_THEME_ID);
  });
});

describe("Dadroit JSON Tree & Harbor/Fallback Parsers", () => {
  it("supports searchJsonTree across collapsed subtrees, collectSubtreePaths, getPathBreadcrumbs, and isArrayItem", () => {
    const sample = {
      session_id: "sess-1",
      nested: {
        deep: {
          secret_token: "find_me_here",
        },
      },
      items: ["alpha", { title: "beta" }],
    };

    const expanded1 = computeExpandedPathsForDepth(sample, 1);
    const flat1 = flattenJsonTree(sample, expanded1);
    const itemsArr = flat1.find((n) => n.path === "$.items");
    expect(itemsArr?.kind).toBe("array");
    expect(itemsArr?.isArrayItem).toBe(false);

    const searchRes = searchJsonTree(sample, "find_me_here");
    expect(searchRes.matchedPaths).toEqual(["$.nested.deep.secret_token"]);
    expect(searchRes.ancestorPaths.has("$")).toBe(true);
    expect(searchRes.ancestorPaths.has("$.nested")).toBe(true);
    expect(searchRes.ancestorPaths.has("$.nested.deep")).toBe(true);

    const sub = collectSubtreePaths(sample, "$.items", 99);
    expect(sub.has("$.items")).toBe(true);
    expect(sub.has("$.items[1]")).toBe(true);

    const flatAll = flattenJsonTree(sample, new Set(["$", "$.items", "$.items[1]"]));
    const arrElem0 = flatAll.find((n) => n.path === "$.items[0]");
    expect(arrElem0?.isArrayItem).toBe(true);
    expect(arrElem0?.parentPath).toBe("$.items");

    const crumbs = getPathBreadcrumbs('$.items[1]["special-key"]');
    expect(crumbs.map((c) => c.label)).toEqual(["$", "items", "[1]", "special-key"]);
  });

  it("detects Harbor proxy_traces_epoch0.json and guards against empty conversation turns", () => {
    const proxyRec = detectRecordSchema({
      epoch: 0,
      total_turns: 18,
      turns: [
        {
          turn_number: 18,
          model: "gpt-6.2-astra",
          conversation_messages: [
            { role: "system", content: "You are a video agent." },
            { role: "user", content: "Render second cut." },
            { role: "assistant", content: "Rendering frame sequence." },
          ],
          tools: [{ name: "bash", description: "Run shell" }],
        },
      ],
    });
    expect(proxyRec.kind).toBe("conversation");
    if (proxyRec.kind === "conversation") {
      expect(proxyRec.messages).toHaveLength(3);
      expect(proxyRec.badges.some((b) => b.key === "model" && b.value === "gpt-6.2-astra")).toBe(
        true
      );
      expect(proxyRec.tools?.[0].name).toBe("bash");
    }

    const emptyTurnRec = detectRecordSchema({
      turns: [{ unknown_metric: 123, ok: true }],
    });
    expect(emptyTurnRec.kind).toBe("generic");
  });
});
