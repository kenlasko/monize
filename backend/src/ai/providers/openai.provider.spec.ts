import { OpenAiProvider } from "./openai.provider";
import { PROVIDER_CALL_BUDGET_MS } from "./provider-call-budget";
import type { AiToolStreamChunk, AiMessage } from "./ai-provider.interface";

const mockCreate = jest.fn();
const mockResponsesCreate = jest.fn();
const mockListModels = jest.fn().mockResolvedValue({ data: [] });
const mockRetrieveModel = jest.fn();

jest.mock("openai", () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({
    chat: {
      completions: {
        create: mockCreate,
      },
    },
    responses: {
      create: mockResponsesCreate,
    },
    models: {
      list: mockListModels,
      retrieve: mockRetrieveModel,
    },
  })),
}));

describe("OpenAiProvider", () => {
  let provider: OpenAiProvider;

  beforeEach(() => {
    jest.clearAllMocks();
    provider = new OpenAiProvider("test-api-key", "gpt-4o");

    mockCreate.mockResolvedValue({
      choices: [
        {
          message: { content: "Hello from GPT", tool_calls: undefined },
          finish_reason: "stop",
        },
      ],
      usage: { prompt_tokens: 15, completion_tokens: 25 },
      model: "gpt-4o",
    });
  });

  describe("a large output limit", () => {
    const request = {
      systemPrompt: "sys",
      messages: [{ role: "user" as const, content: "hi" }],
    };

    // The SDK's own ten minutes per attempt, retried twice, would cut off a
    // long answer and still outlast the budget job leases are sized from.
    it.each([
      ["complete", () => provider.complete({ ...request, maxTokens: 64_000 })],
      [
        "completeWithTools",
        () => provider.completeWithTools({ ...request, maxTokens: 64_000 }, []),
      ],
    ])("runs %s under one abort at the call budget", async (_name, call) => {
      await call();
      expect(mockCreate).toHaveBeenCalledWith(
        expect.objectContaining({ max_tokens: 64_000 }),
        {
          timeout: PROVIDER_CALL_BUDGET_MS,
          signal: expect.any(AbortSignal),
        },
      );
    });

    it("bounds the assistant's stream the same way", async () => {
      mockCreate.mockResolvedValueOnce(
        (async function* () {
          yield { model: "m", choices: [{ delta: {}, finish_reason: "stop" }] };
        })(),
      );
      const chunks = provider.streamWithTools(
        { ...request, maxTokens: 64_000 },
        [],
      );
      for await (const chunk of chunks) expect(chunk.type).toBe("done");

      expect(mockCreate.mock.calls[0][1]).toEqual({
        timeout: PROVIDER_CALL_BUDGET_MS,
        signal: expect.any(AbortSignal),
      });
    });

    it("rejects a stream the abort cut off, and never reports it done", async () => {
      // How the SDK behaves: its loop ends quietly when the signal fires.
      const budget = new AbortController();
      const timeout = jest
        .spyOn(AbortSignal, "timeout")
        .mockReturnValue(budget.signal);
      mockCreate.mockResolvedValueOnce(
        (async function* () {
          yield { model: "m", choices: [{ delta: { content: "Half an" } }] };
          budget.abort();
        })(),
      );

      const seen: string[] = [];
      const consume = async () => {
        const chunks = provider.streamWithTools(
          { ...request, maxTokens: 64_000 },
          [],
        );
        for await (const chunk of chunks) seen.push(chunk.type);
      };

      try {
        await expect(consume()).rejects.toThrow(
          "openai response exceeded the provider call budget of 20 minutes",
        );
        expect(seen).toEqual(["text"]);
      } finally {
        timeout.mockRestore();
      }
    });

    it("leaves the SDK's timeout alone at the default budget", async () => {
      await provider.complete({ ...request, maxTokens: 4_096 });
      expect(mockCreate.mock.calls[0][1]).toBeUndefined();
    });
  });

  it("has correct provider properties", () => {
    expect(provider.name).toBe("openai");
    expect(provider.supportsStreaming).toBe(true);
    expect(provider.supportsToolUse).toBe(true);
  });

  it("maps images to image_url parts and degrades PDFs to a note", async () => {
    const messages: AiMessage[] = [
      {
        role: "user",
        content: [
          { type: "image", mediaType: "image/jpeg", data: "/9j/4AA" },
          {
            type: "document",
            mediaType: "application/pdf",
            data: "JVBER",
            filename: "b.pdf",
          },
          { type: "text", text: "hi" },
        ],
      },
    ];

    await provider.completeWithTools({ systemPrompt: "sys", messages }, []);

    // messages[0] is the system prompt; messages[1] is the user turn.
    const userContent = mockCreate.mock.calls[0][0].messages[1].content;
    expect(userContent[0]).toEqual({
      type: "image_url",
      image_url: { url: "data:image/jpeg;base64,/9j/4AA" },
    });
    expect(userContent[1].type).toBe("text");
    expect(userContent[1].text).toContain("cannot read PDF");
    expect(userContent[2]).toEqual({ type: "text", text: "hi" });
  });

  it("constructs the SDK client with the long-running fetch wrapper", () => {
    // Regression: the SDK uses Node fetch (undici) under the hood, which
    // defaults bodyTimeout to 5 minutes. The provider must inject the
    // long-running fetch wrapper so SDK calls inherit disabled timeouts.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const OpenAI = require("openai").default;
    const sdkOptions = OpenAI.mock.calls[OpenAI.mock.calls.length - 1][0];
    expect(typeof sdkOptions.fetch).toBe("function");
    expect(sdkOptions.fetch).not.toBe(global.fetch);
  });

  it("hands the SDK the egress-policy fetch the factory passes", () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const OpenAI = require("openai").default;
    const egressFetch = jest.fn() as unknown as typeof fetch;
    new OpenAiProvider(
      "sk-test",
      "gpt-4o",
      "https://api.example.test/v1",
      egressFetch,
    );
    expect(OpenAI).toHaveBeenLastCalledWith(
      expect.objectContaining({
        fetch: egressFetch,
        baseURL: "https://api.example.test/v1",
      }),
    );
  });

  describe("complete()", () => {
    it("returns formatted response", async () => {
      const result = await provider.complete({
        systemPrompt: "You are helpful.",
        messages: [{ role: "user", content: "Hello" }],
      });

      expect(result.content).toBe("Hello from GPT");
      expect(result.usage.inputTokens).toBe(15);
      expect(result.usage.outputTokens).toBe(25);
      expect(result.provider).toBe("openai");
      expect(result.model).toBe("gpt-4o");
    });
  });

  describe("stream()", () => {
    it("yields content deltas and a final done chunk", async () => {
      const streamChunks = [
        { choices: [{ delta: { content: "Hi" } }] },
        { choices: [{ delta: { content: " there" } }] },
        { choices: [{ delta: {} }] },
      ];

      mockCreate.mockResolvedValueOnce({
        [Symbol.asyncIterator]: () => {
          let idx = 0;
          return {
            next: () => {
              if (idx < streamChunks.length) {
                return Promise.resolve({
                  value: streamChunks[idx++],
                  done: false,
                });
              }
              return Promise.resolve({ value: undefined, done: true });
            },
          };
        },
      });

      const chunks: { content: string; done: boolean }[] = [];
      for await (const chunk of provider.stream({
        systemPrompt: "Be brief.",
        messages: [{ role: "user", content: "Hi" }],
      })) {
        chunks.push(chunk);
      }

      expect(chunks).toEqual([
        { content: "Hi", done: false },
        { content: " there", done: false },
        { content: "", done: true },
      ]);
    });
  });

  describe("completeWithTools()", () => {
    it("omits the tools field entirely when handed no tools", async () => {
      // OpenAI rejects `tools: []` outright ("Invalid 'tools': empty array"),
      // so the AI Assistant's tool-free synthesis pass would 400 rather than
      // answer if the field were sent empty.
      await provider.completeWithTools(
        {
          systemPrompt: "sys",
          messages: [{ role: "user", content: "summarize" }],
        },
        [],
      );

      const callArgs = mockCreate.mock.calls[0][0];
      expect(callArgs).not.toHaveProperty("tools");
    });

    it("sends the tools field when there are tools", async () => {
      await provider.completeWithTools(
        { systemPrompt: "sys", messages: [{ role: "user", content: "hi" }] },
        [
          {
            name: "get_account_balances",
            description: "balances",
            inputSchema: { type: "object", properties: {} },
          },
        ],
      );

      const callArgs = mockCreate.mock.calls[0][0];
      expect(callArgs.tools).toEqual([
        {
          type: "function",
          function: {
            name: "get_account_balances",
            description: "balances",
            parameters: { type: "object", properties: {} },
          },
        },
      ]);
    });

    it("returns tool calls from response", async () => {
      mockCreate.mockResolvedValueOnce({
        choices: [
          {
            message: {
              content: "Let me categorize.",
              tool_calls: [
                {
                  id: "call_cat_1",
                  type: "function",
                  function: {
                    name: "categorize",
                    arguments: '{"category":"food"}',
                  },
                },
              ],
            },
            finish_reason: "tool_calls",
          },
        ],
        usage: { prompt_tokens: 20, completion_tokens: 30 },
        model: "gpt-4o",
      });

      const result = await provider.completeWithTools(
        {
          systemPrompt: "Categorize.",
          messages: [{ role: "user", content: "Pizza" }],
        },
        [
          {
            name: "categorize",
            description: "Categorize a transaction",
            inputSchema: {
              type: "object",
              properties: { category: { type: "string" } },
            },
          },
        ],
      );

      expect(result.content).toBe("Let me categorize.");
      expect(result.toolCalls).toEqual([
        {
          id: expect.any(String),
          name: "categorize",
          input: { category: "food" },
        },
      ]);
      expect(result.usage.inputTokens).toBe(20);
      expect(result.usage.outputTokens).toBe(30);
      expect(result.stopReason).toBe("tool_use");
    });

    it("returns id from tool calls", async () => {
      mockCreate.mockResolvedValueOnce({
        choices: [
          {
            message: {
              content: "",
              tool_calls: [
                {
                  id: "call_abc123",
                  type: "function",
                  function: {
                    name: "get_balance",
                    arguments: "{}",
                  },
                },
              ],
            },
            finish_reason: "tool_calls",
          },
        ],
        usage: { prompt_tokens: 20, completion_tokens: 30 },
        model: "gpt-4o",
      });

      const result = await provider.completeWithTools(
        {
          systemPrompt: "test",
          messages: [{ role: "user", content: "balance?" }],
        },
        [
          {
            name: "get_balance",
            description: "Get balance",
            inputSchema: { type: "object", properties: {} },
          },
        ],
      );

      expect(result.toolCalls[0].id).toBe("call_abc123");
    });

    it("maps finish_reason to stopReason correctly", async () => {
      // stop -> end_turn
      mockCreate.mockResolvedValueOnce({
        choices: [
          {
            message: { content: "Done.", tool_calls: undefined },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
        model: "gpt-4o",
      });

      let result = await provider.completeWithTools(
        { systemPrompt: "test", messages: [{ role: "user", content: "hi" }] },
        [],
      );
      expect(result.stopReason).toBe("end_turn");

      // length -> max_tokens
      mockCreate.mockResolvedValueOnce({
        choices: [
          {
            message: { content: "Truncated...", tool_calls: undefined },
            finish_reason: "length",
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 1024 },
        model: "gpt-4o",
      });

      result = await provider.completeWithTools(
        {
          systemPrompt: "test",
          messages: [{ role: "user", content: "write a lot" }],
        },
        [],
      );
      expect(result.stopReason).toBe("max_tokens");
    });

    it("handles empty tool calls", async () => {
      mockCreate.mockResolvedValueOnce({
        choices: [
          {
            message: { content: "No tools needed.", tool_calls: undefined },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
        model: "gpt-4o",
      });

      const result = await provider.completeWithTools(
        {
          systemPrompt: "test",
          messages: [{ role: "user", content: "hello" }],
        },
        [],
      );

      expect(result.toolCalls).toEqual([]);
      expect(result.content).toBe("No tools needed.");
      expect(result.stopReason).toBe("end_turn");
    });

    it("handles multi-turn messages with tool results", async () => {
      mockCreate.mockResolvedValueOnce({
        choices: [
          {
            message: { content: "Based on the data...", tool_calls: undefined },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 50, completion_tokens: 30 },
        model: "gpt-4o",
      });

      await provider.completeWithTools(
        {
          systemPrompt: "You are helpful.",
          messages: [
            { role: "user", content: "My balance?" },
            {
              role: "assistant",
              content: "",
              toolCalls: [{ id: "call_1", name: "get_balance", input: {} }],
            },
            {
              role: "tool",
              toolCallId: "call_1",
              name: "get_balance",
              content: '{"balance": 5000}',
            },
          ],
        },
        [
          {
            name: "get_balance",
            description: "Get balance",
            inputSchema: { type: "object", properties: {} },
          },
        ],
      );

      // Verify the messages were correctly formatted for OpenAI
      const createCall = mockCreate.mock.calls[0][0];
      const messages = createCall.messages;

      // System + user + assistant with tool_calls + tool result
      expect(messages).toHaveLength(4);
      expect(messages[0].role).toBe("system");
      expect(messages[1].role).toBe("user");
      expect(messages[2].role).toBe("assistant");
      expect(messages[2].tool_calls).toHaveLength(1);
      expect(messages[2].tool_calls[0].id).toBe("call_1");
      expect(messages[2].tool_calls[0].function.name).toBe("get_balance");
      expect(messages[3].role).toBe("tool");
      expect(messages[3].tool_call_id).toBe("call_1");
      expect(messages[3].content).toBe('{"balance": 5000}');
    });
  });

  describe("streamWithTools()", () => {
    type Chunk = Record<string, unknown>;

    const mockStreamReturn = (chunks: Chunk[]) => {
      mockCreate.mockResolvedValueOnce({
        [Symbol.asyncIterator]: () => {
          let idx = 0;
          return {
            next: () => {
              if (idx < chunks.length) {
                return Promise.resolve({ value: chunks[idx++], done: false });
              }
              return Promise.resolve({ value: undefined, done: true });
            },
          };
        },
      });
    };

    const tools = [
      {
        name: "get_balance",
        description: "Get balance",
        inputSchema: { type: "object", properties: {} },
      },
    ];

    it("yields text deltas as text chunks then a done chunk with end_turn", async () => {
      mockStreamReturn([
        {
          model: "gpt-4o",
          choices: [{ delta: { content: "Your " }, finish_reason: null }],
        },
        {
          model: "gpt-4o",
          choices: [
            { delta: { content: "balance is $5,000." }, finish_reason: null },
          ],
        },
        { model: "gpt-4o", choices: [{ delta: {}, finish_reason: "stop" }] },
        {
          model: "gpt-4o",
          choices: [],
          usage: { prompt_tokens: 30, completion_tokens: 12 },
        },
      ]);

      const chunks: AiToolStreamChunk[] = [];
      for await (const chunk of provider.streamWithTools(
        {
          systemPrompt: "Be brief.",
          messages: [{ role: "user", content: "balance?" }],
        },
        tools,
      )) {
        chunks.push(chunk);
      }

      const textChunks = chunks.filter((c) => c.type === "text");
      expect(textChunks).toHaveLength(2);
      expect((textChunks[0] as { text: string }).text).toBe("Your ");
      expect((textChunks[1] as { text: string }).text).toBe(
        "balance is $5,000.",
      );

      const doneChunk = chunks[chunks.length - 1];
      expect(doneChunk.type).toBe("done");
      if (doneChunk.type === "done") {
        expect(doneChunk.content).toBe("Your balance is $5,000.");
        expect(doneChunk.toolCalls).toEqual([]);
        expect(doneChunk.stopReason).toBe("end_turn");
        expect(doneChunk.usage.inputTokens).toBe(30);
        expect(doneChunk.usage.outputTokens).toBe(12);
        expect(doneChunk.model).toBe("gpt-4o");
      }
    });

    it("accumulates incrementally streamed tool call args by index", async () => {
      // OpenAI streams tool call args as JSON deltas spread across chunks.
      mockStreamReturn([
        {
          model: "gpt-4o",
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: "call_abc",
                    function: { name: "get_balance", arguments: "" },
                  },
                ],
              },
              finish_reason: null,
            },
          ],
        },
        {
          model: "gpt-4o",
          choices: [
            {
              delta: {
                tool_calls: [{ index: 0, function: { arguments: '{"days":' } }],
              },
              finish_reason: null,
            },
          ],
        },
        {
          model: "gpt-4o",
          choices: [
            {
              delta: {
                tool_calls: [{ index: 0, function: { arguments: "30}" } }],
              },
              finish_reason: null,
            },
          ],
        },
        {
          model: "gpt-4o",
          choices: [{ delta: {}, finish_reason: "tool_calls" }],
        },
        {
          model: "gpt-4o",
          choices: [],
          usage: { prompt_tokens: 25, completion_tokens: 18 },
        },
      ]);

      const chunks: AiToolStreamChunk[] = [];
      for await (const chunk of provider.streamWithTools(
        {
          systemPrompt: "test",
          messages: [{ role: "user", content: "balance?" }],
        },
        tools,
      )) {
        chunks.push(chunk);
      }

      const doneChunk = chunks[chunks.length - 1];
      expect(doneChunk.type).toBe("done");
      if (doneChunk.type === "done") {
        expect(doneChunk.stopReason).toBe("tool_use");
        expect(doneChunk.toolCalls).toEqual([
          { id: "call_abc", name: "get_balance", input: { days: 30 } },
        ]);
      }
    });

    it("falls back to empty input on malformed tool call JSON", async () => {
      mockStreamReturn([
        {
          model: "gpt-4o",
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: "call_bad",
                    function: { name: "get_balance", arguments: "{not json" },
                  },
                ],
              },
              finish_reason: null,
            },
          ],
        },
        {
          model: "gpt-4o",
          choices: [{ delta: {}, finish_reason: "tool_calls" }],
        },
      ]);

      const chunks: AiToolStreamChunk[] = [];
      for await (const chunk of provider.streamWithTools(
        { systemPrompt: "test", messages: [{ role: "user", content: "hi" }] },
        tools,
      )) {
        chunks.push(chunk);
      }

      const doneChunk = chunks[chunks.length - 1];
      if (doneChunk.type === "done") {
        expect(doneChunk.toolCalls).toEqual([
          { id: "call_bad", name: "get_balance", input: {} },
        ]);
      }
    });

    it("maps finish_reason length to max_tokens", async () => {
      mockStreamReturn([
        {
          model: "gpt-4o",
          choices: [{ delta: { content: "Truncated" }, finish_reason: null }],
        },
        {
          model: "gpt-4o",
          choices: [{ delta: {}, finish_reason: "length" }],
        },
      ]);

      const chunks: AiToolStreamChunk[] = [];
      for await (const chunk of provider.streamWithTools(
        { systemPrompt: "test", messages: [{ role: "user", content: "hi" }] },
        tools,
      )) {
        chunks.push(chunk);
      }

      const doneChunk = chunks[chunks.length - 1];
      if (doneChunk.type === "done") {
        expect(doneChunk.stopReason).toBe("max_tokens");
        expect(doneChunk.content).toBe("Truncated");
      }
    });

    it("requests stream:true and passes tools in the body", async () => {
      mockStreamReturn([
        { model: "gpt-4o", choices: [{ delta: {}, finish_reason: "stop" }] },
      ]);

      const gen = provider.streamWithTools(
        { systemPrompt: "test", messages: [{ role: "user", content: "hi" }] },
        tools,
      );
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      for await (const _chunk of gen) {
        // consume
      }

      const callArg = mockCreate.mock.calls[0][0];
      expect(callArg.stream).toBe(true);
      expect(callArg.tools).toBeDefined();
      expect(callArg.tools[0].function.name).toBe("get_balance");
      expect(callArg.stream_options).toEqual({ include_usage: true });
    });
  });

  describe("isAvailable()", () => {
    it("returns true when API responds", async () => {
      const result = await provider.isAvailable();
      expect(result).toBe(true);
    });

    it("returns false when API throws", async () => {
      mockListModels.mockRejectedValueOnce(new Error("Unauthorized"));
      const result = await provider.isAvailable();
      expect(result).toBe(false);
    });
  });

  describe("verifyModel()", () => {
    it("returns ok when models.retrieve succeeds", async () => {
      mockRetrieveModel.mockResolvedValueOnce({ id: "gpt-4o" });
      const result = await provider.verifyModel();
      expect(result).toEqual({ ok: true, model: "gpt-4o" });
      expect(mockRetrieveModel).toHaveBeenCalledWith(
        "gpt-4o",
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });

    it("reports a not-found reason when retrieve returns 404", async () => {
      const err = Object.assign(new Error("not found"), { status: 404 });
      mockRetrieveModel.mockRejectedValueOnce(err);
      const result = await provider.verifyModel();
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.model).toBe("gpt-4o");
        expect(result.reason).toMatch(/not found/i);
      }
    });

    it("reports an auth-failure reason on 401", async () => {
      const err = Object.assign(new Error("Unauthorized"), { status: 401 });
      mockRetrieveModel.mockRejectedValueOnce(err);
      const result = await provider.verifyModel();
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.reason).toMatch(/authentication/i);
      }
    });

    it("reports an auth-failure reason on 403", async () => {
      const err = Object.assign(new Error("Forbidden"), { status: 403 });
      mockRetrieveModel.mockRejectedValueOnce(err);
      const result = await provider.verifyModel();
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.reason).toMatch(/authentication/i);
      }
    });

    it("falls back to a generic reason for other errors", async () => {
      mockRetrieveModel.mockRejectedValueOnce(
        new Error("connect ECONNREFUSED"),
      );
      const result = await provider.verifyModel();
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.reason).not.toContain("ECONNREFUSED");
        expect(result.reason).toMatch(/could not verify the configured model/i);
      }
    });

    it("falls back to String() for non-Error rejections", async () => {
      mockRetrieveModel.mockRejectedValueOnce("plain-string");
      const result = await provider.verifyModel();
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.reason).not.toContain("plain-string");
        expect(result.reason).toMatch(/could not verify the configured model/i);
      }
    });

    it("treats 403 status the same as 401", async () => {
      const err = Object.assign(new Error("forbidden"), { status: 403 });
      mockRetrieveModel.mockRejectedValueOnce(err);
      const result = await provider.verifyModel();
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.reason).toMatch(/authentication/i);
      }
    });
  });

  // ─── Branch coverage extras ─────────────────────────────────────────

  describe("complete() request shape branches", () => {
    it("sends temperature and JSON response_format when both set", async () => {
      mockCreate.mockResolvedValueOnce({
        choices: [{ message: { content: "ok" } }],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
        model: "gpt-4o",
      });
      await provider.complete({
        systemPrompt: "s",
        messages: [{ role: "user", content: "u" }],
        temperature: 0.5,
        responseFormat: "json",
      });
      const args = mockCreate.mock.calls[0][0];
      expect(args.temperature).toBe(0.5);
      expect(args.response_format).toEqual({ type: "json_object" });
    });

    it("falls back to defaults when no usage in response", async () => {
      mockCreate.mockResolvedValueOnce({
        choices: [{ message: {} }],
        model: "gpt-4o",
      });
      const r = await provider.complete({
        systemPrompt: "s",
        messages: [{ role: "user", content: "u" }],
      });
      expect(r.content).toBe("");
      expect(r.usage.inputTokens).toBe(0);
      expect(r.usage.outputTokens).toBe(0);
    });
  });

  describe("stream() temperature/json", () => {
    it("includes temperature and json response_format", async () => {
      mockCreate.mockResolvedValueOnce({
        [Symbol.asyncIterator]: () => ({
          next: () => Promise.resolve({ done: true, value: undefined }),
        }),
      });
      const collected: { content: string; done: boolean }[] = [];
      for await (const c of provider.stream({
        systemPrompt: "s",
        messages: [{ role: "user", content: "u" }],
        temperature: 0.5,
        responseFormat: "json",
      })) {
        collected.push(c);
      }
      const args = mockCreate.mock.calls[0][0];
      expect(args.temperature).toBe(0.5);
      expect(args.response_format).toEqual({ type: "json_object" });
    });
  });

  describe("toOpenAiMessages tool message branch", () => {
    it("relays tool messages with tool_call_id", async () => {
      mockCreate.mockResolvedValueOnce({
        choices: [
          {
            message: { content: "ok" },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
        model: "gpt-4o",
      });
      await provider.completeWithTools(
        {
          systemPrompt: "s",
          messages: [
            {
              role: "assistant",
              content: "thinking",
              toolCalls: [{ id: "t1", name: "n", input: { x: 1 } }],
            },
            { role: "tool", content: "result", toolCallId: "t1", name: "n" },
          ],
        },
        [
          {
            name: "n",
            description: "",
            inputSchema: { type: "object", properties: {} },
          },
        ],
      );
      const args = mockCreate.mock.calls[0][0];
      expect(
        args.messages.find((m: { role: string }) => m.role === "tool"),
      ).toBeTruthy();
    });

    it("uses simple assistant content path when no toolCalls", async () => {
      mockCreate.mockResolvedValueOnce({
        choices: [
          {
            message: { content: "ok" },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
        model: "gpt-4o",
      });
      await provider.completeWithTools(
        {
          systemPrompt: "s",
          messages: [{ role: "assistant", content: "I'm ready" }],
        },
        [
          {
            name: "n",
            description: "",
            inputSchema: { type: "object", properties: {} },
          },
        ],
      );
      const args = mockCreate.mock.calls[0][0];
      const a = args.messages.find(
        (m: { role: string }) => m.role === "assistant",
      );
      expect(a.content).toBe("I'm ready");
    });
  });

  describe("completeWithTools stop_reason mapping", () => {
    it("maps length to max_tokens", async () => {
      mockCreate.mockResolvedValueOnce({
        choices: [{ message: { content: "x" }, finish_reason: "length" }],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
        model: "gpt-4o",
      });
      const r = await provider.completeWithTools(
        { systemPrompt: "s", messages: [{ role: "user", content: "u" }] },
        [
          {
            name: "n",
            description: "",
            inputSchema: { type: "object", properties: {} },
          },
        ],
      );
      expect(r.stopReason).toBe("max_tokens");
    });

    it("falls back to end_turn for unknown finish_reason", async () => {
      mockCreate.mockResolvedValueOnce({
        choices: [{ message: { content: "x" }, finish_reason: "stop" }],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
        model: "gpt-4o",
      });
      const r = await provider.completeWithTools(
        { systemPrompt: "s", messages: [{ role: "user", content: "u" }] },
        [
          {
            name: "n",
            description: "",
            inputSchema: { type: "object", properties: {} },
          },
        ],
      );
      expect(r.stopReason).toBe("end_turn");
    });

    it("ignores tool_calls with non-function type", async () => {
      mockCreate.mockResolvedValueOnce({
        choices: [
          {
            message: {
              tool_calls: [
                {
                  id: "t1",
                  type: "other",
                  function: { name: "n", arguments: "{}" },
                },
              ],
            },
            finish_reason: "tool_calls",
          },
        ],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
        model: "gpt-4o",
      });
      const r = await provider.completeWithTools(
        { systemPrompt: "s", messages: [{ role: "user", content: "u" }] },
        [
          {
            name: "n",
            description: "",
            inputSchema: { type: "object", properties: {} },
          },
        ],
      );
      expect(r.toolCalls).toEqual([]);
    });

    it("returns empty input when arguments JSON parse fails", async () => {
      mockCreate.mockResolvedValueOnce({
        choices: [
          {
            message: {
              tool_calls: [
                {
                  id: "t1",
                  type: "function",
                  function: { name: "n", arguments: "not-json" },
                },
              ],
            },
            finish_reason: "tool_calls",
          },
        ],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
        model: "gpt-4o",
      });
      const r = await provider.completeWithTools(
        { systemPrompt: "s", messages: [{ role: "user", content: "u" }] },
        [
          {
            name: "n",
            description: "",
            inputSchema: { type: "object", properties: {} },
          },
        ],
      );
      expect(r.toolCalls[0].input).toEqual({});
    });
  });
});

describe("OpenAiProvider.completeWithWebSearch", () => {
  const request = {
    systemPrompt: "Find contact details.",
    messages: [{ role: "user" as const, content: 'Business name: "Acme"' }],
    temperature: 0,
    maxTokens: 600,
    responseFormat: "json" as const,
  };

  const searchedResponse = (overrides: Record<string, unknown> = {}) => ({
    output: [
      { type: "web_search_call", id: "ws_1", status: "completed" },
      {
        type: "message",
        id: "msg_1",
        role: "assistant",
        content: [
          { type: "output_text", text: '{"website":"https://acme.example"}' },
        ],
      },
    ],
    output_text: '{"website":"https://acme.example"}',
    usage: { input_tokens: 30, output_tokens: 9 },
    model: "gpt-5",
    ...overrides,
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("declares the capability", () => {
    expect(new OpenAiProvider("k", "gpt-5").supportsWebSearch).toBe(true);
  });

  it("calls the Responses API with the web_search tool, instructions and JSON output", async () => {
    mockResponsesCreate.mockResolvedValueOnce(searchedResponse());
    const provider = new OpenAiProvider("k", "gpt-5");

    const result = await provider.completeWithWebSearch(request, {
      maxUses: 3,
    });

    const body = mockResponsesCreate.mock.calls[0][0];
    expect(body.model).toBe("gpt-5");
    expect(body.tools).toEqual([{ type: "web_search" }]);
    expect(body.instructions).toContain("Find contact details.");
    expect(body.instructions).toContain("at most 3 times");
    expect(body.input).toEqual([
      { role: "user", content: 'Business name: "Acme"' },
    ]);
    expect(body.max_output_tokens).toBe(600);
    expect(body.temperature).toBe(0);
    expect(body.text).toEqual({ format: { type: "json_object" } });
    expect(mockCreate).not.toHaveBeenCalled();
    expect(result).toEqual({
      content: '{"website":"https://acme.example"}',
      usage: { inputTokens: 30, outputTokens: 9 },
      model: "gpt-5",
      provider: "openai",
      searched: true,
      searchCount: 1,
    });
  });

  it("passes allowed domains as a search filter", async () => {
    mockResponsesCreate.mockResolvedValueOnce(searchedResponse());
    const provider = new OpenAiProvider("k", "gpt-5");

    await provider.completeWithWebSearch(request, {
      maxUses: 1,
      allowedDomains: ["acme.example"],
    });

    expect(mockResponsesCreate.mock.calls[0][0].tools).toEqual([
      { type: "web_search", filters: { allowed_domains: ["acme.example"] } },
    ]);
  });

  it("reports searched=false when the model answered without searching", async () => {
    mockResponsesCreate.mockResolvedValueOnce(
      searchedResponse({
        output: [
          {
            type: "message",
            id: "msg_1",
            role: "assistant",
            content: [{ type: "output_text", text: "{}" }],
          },
        ],
        output_text: "{}",
      }),
    );
    const provider = new OpenAiProvider("k", "gpt-5");

    const result = await provider.completeWithWebSearch(request, {
      maxUses: 3,
    });

    expect(result).toMatchObject({ searched: false, searchCount: 0 });
  });

  it.each(["failed", "in_progress", "searching"] as const)(
    "reports searched=false when the only search call is %s",
    async (status) => {
      // An error result is not a result. Reported as searched, the payee
      // lookup stamps the answer ai-web-search, which skips the trust rule
      // that drops an unverified address and phone below high confidence.
      mockResponsesCreate.mockResolvedValueOnce(
        searchedResponse({
          output: [
            { type: "web_search_call", id: "ws_1", status },
            {
              type: "message",
              id: "msg_1",
              role: "assistant",
              content: [{ type: "output_text", text: "{}" }],
            },
          ],
          output_text: "{}",
        }),
      );
      const provider = new OpenAiProvider("k", "gpt-5");

      const result = await provider.completeWithWebSearch(request, {
        maxUses: 3,
      });

      expect(result).toMatchObject({ searched: false, searchCount: 0 });
    },
  );

  it("falls back to web_search_preview when the current tool type is rejected", async () => {
    const rejection = Object.assign(
      new Error(
        "Invalid value: 'web_search'. Supported values are: 'web_search_preview'",
      ),
      { status: 400 },
    );
    mockResponsesCreate
      .mockRejectedValueOnce(rejection)
      .mockResolvedValueOnce(searchedResponse());
    const provider = new OpenAiProvider("k", "gpt-4o");

    const result = await provider.completeWithWebSearch(request, {
      maxUses: 3,
    });

    expect(mockResponsesCreate).toHaveBeenCalledTimes(2);
    expect(mockResponsesCreate.mock.calls[1][0].tools).toEqual([
      { type: "web_search_preview" },
    ]);
    expect(result.searched).toBe(true);
  });

  it("degrades to a plain JSON completion when neither tool type is accepted", async () => {
    const rejection = Object.assign(new Error("web_search not supported"), {
      status: 400,
    });
    mockResponsesCreate
      .mockRejectedValueOnce(rejection)
      .mockRejectedValueOnce(rejection);
    mockCreate.mockResolvedValueOnce({
      choices: [{ message: { content: "{}" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 3, completion_tokens: 1 },
      model: "gpt-4o-mini",
    });
    const provider = new OpenAiProvider("k", "gpt-4o-mini");

    const result = await provider.completeWithWebSearch(request, {
      maxUses: 3,
    });

    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(mockCreate.mock.calls[0][0].response_format).toEqual({
      type: "json_object",
    });
    expect(result).toEqual({
      content: "{}",
      usage: { inputTokens: 3, outputTokens: 1 },
      model: "gpt-4o-mini",
      provider: "openai",
      searched: false,
      searchCount: 0,
    });
  });

  it("rethrows an error that is not a tool-type rejection", async () => {
    const rejection = Object.assign(new Error("Rate limited"), { status: 429 });
    mockResponsesCreate.mockRejectedValueOnce(rejection);
    const provider = new OpenAiProvider("k", "gpt-5");

    await expect(
      provider.completeWithWebSearch(request, { maxUses: 3 }),
    ).rejects.toBe(rejection);
    expect(mockResponsesCreate).toHaveBeenCalledTimes(1);
    expect(mockCreate).not.toHaveBeenCalled();
  });
});
