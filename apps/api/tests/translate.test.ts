import { afterEach, describe, expect, it, vi } from "vitest";

function completion(text: string): Response {
  return new Response(JSON.stringify({ choices: [{ message: { content: text } }] }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

describe("translation provider", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("falls back to the configured financial-scope LLM when the app LLM is off", async () => {
    process.env.LLM_PROVIDER = "none";
    process.env.FINANCIAL_LLM_PROVIDER = "openai_compatible";
    process.env.OPENAI_COMPAT_BASE_URL = "http://llm.test/v1";
    process.env.OPENAI_COMPAT_API_KEY = "test-key";
    process.env.OPENAI_COMPAT_MODEL = "test-model";
    vi.resetModules();
    const fetchMock = vi.fn().mockResolvedValue(completion("आपका आवेदन मिल गया है।"));
    vi.stubGlobal("fetch", fetchMock);
    const { translate } = await import("../src/server/translate");
    expect(await translate("We received your application.", "hi")).toBe("आपका आवेदन मिल गया है।");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("http://llm.test/v1/chat/completions");
  });

  it("returns null instead of guessing when no translation provider is configured", async () => {
    process.env.LLM_PROVIDER = "none";
    process.env.FINANCIAL_LLM_PROVIDER = "none";
    vi.resetModules();
    const { translate } = await import("../src/server/translate");
    expect(await translate("We received your application.", "hi")).toBeNull();
  });
});
