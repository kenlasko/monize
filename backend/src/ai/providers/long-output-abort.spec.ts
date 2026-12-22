import { AnthropicProvider } from "./anthropic.provider";
import type { AiProvider } from "./ai-provider.interface";
import { OpenAiCompatibleProvider } from "./openai-compatible.provider";
import { OpenAiProvider } from "./openai.provider";

/**
 * Against the real SDKs, over a fetch that sends the start of an answer and then
 * stalls. What an SDK does when its signal fires mid-stream is its own business
 * -- OpenAI's ends the loop without an error -- so a mocked SDK proves nothing
 * about whether a cut-off answer passes for a finished one.
 */
const sse = (event: string, data: unknown) =>
  `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

const OPENAI_START = `data: ${JSON.stringify({
  id: "c",
  object: "chat.completion.chunk",
  created: 1,
  model: "m",
  choices: [{ index: 0, delta: { content: "Half an" }, finish_reason: null }],
})}\n\n`;

const ANTHROPIC_START =
  sse("message_start", {
    type: "message_start",
    message: {
      id: "m",
      type: "message",
      role: "assistant",
      model: "m",
      content: [],
      stop_reason: null,
      usage: { input_tokens: 1, output_tokens: 0 },
    },
  }) +
  sse("content_block_start", {
    type: "content_block_start",
    index: 0,
    content_block: { type: "text", text: "" },
  }) +
  sse("content_block_delta", {
    type: "content_block_delta",
    index: 0,
    delta: { type: "text_delta", text: "Half an" },
  });

/** Sends `start`, then nothing more until the request is aborted. */
const stallingFetch = (start: string): typeof fetch =>
  jest.fn(async (_url: unknown, init?: RequestInit) => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(start));
        init?.signal?.addEventListener("abort", () =>
          controller.error(new DOMException("Aborted", "AbortError")),
        );
      },
    });
    return new Response(body, {
      headers: { "content-type": "text/event-stream" },
    });
  }) as unknown as typeof fetch;

describe("a long answer that outlasts the provider call budget", () => {
  let budget: AbortController;

  beforeEach(() => {
    budget = new AbortController();
    jest.spyOn(AbortSignal, "timeout").mockReturnValue(budget.signal);
  });
  afterEach(() => jest.restoreAllMocks());

  const providers: [string, () => AiProvider][] = [
    [
      "openai",
      () =>
        new OpenAiProvider("k", "m", undefined, stallingFetch(OPENAI_START)),
    ],
    [
      "openai-compatible",
      () =>
        new OpenAiCompatibleProvider(
          "k",
          "http://localhost:1/v1",
          "m",
          stallingFetch(OPENAI_START),
        ),
    ],
    [
      "anthropic",
      () => new AnthropicProvider("k", "m", stallingFetch(ANTHROPIC_START)),
    ],
  ];

  it.each(providers)(
    "fails on %s instead of passing the partial text off as the answer",
    async (_name, create) => {
      const seen: string[] = [];
      const consume = async () => {
        const chunks = create().streamWithTools!(
          {
            systemPrompt: "s",
            messages: [{ role: "user", content: "hi" }],
            maxTokens: 64_000,
          },
          [],
        );
        for await (const chunk of chunks) {
          seen.push(chunk.type);
          budget.abort();
        }
      };

      await expect(consume()).rejects.toThrow();
      expect(seen).toEqual(["text"]);
    },
  );
});
