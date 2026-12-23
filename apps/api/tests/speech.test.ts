import { afterEach, describe, expect, it, vi } from "vitest";

process.env.STT_PROVIDER = "openai_compatible_whisper";
process.env.WHISPER_BASE_URL = "http://whisper.test/v1";
process.env.WHISPER_API_KEY = "test-whisper-key";
process.env.WHISPER_MODEL = "whisper-large-v3";

import { getSTT } from "../src/providers/speech";

function reply(text: string): Response {
  return new Response(JSON.stringify({ text }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

describe("WhisperSTT", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("pins Hindi audio to hi so Whisper returns Devanagari", async () => {
    const fetchMock = vi.fn().mockResolvedValue(reply("मुझे लोन चाहिए"));
    vi.stubGlobal("fetch", fetchMock);
    const stt = getSTT();
    expect(stt?.provider).toBe("openai_compatible_whisper");
    const text = await stt!.transcribe(Buffer.from("audio"), "audio/m4a", "hi");
    expect(text).toBe("मुझे लोन चाहिए");
    const body = fetchMock.mock.calls[0][1].body as FormData;
    expect(body.get("language")).toBe("hi");
    expect(body.get("model")).toBe("whisper-large-v3");
  });

  it("drops Whisper silence hallucinations such as 'You'", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply("You")));
    const stt = getSTT();
    expect(await stt!.transcribe(Buffer.from("audio"), "audio/m4a", "en")).toBe("");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply("Thank you.")));
    expect(await stt!.transcribe(Buffer.from("audio"), "audio/m4a", "en")).toBe("");
  });

  it("retries with Hindi when auto-detect returns Urdu script", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(reply("مجھے لون چاہیے"))
      .mockResolvedValueOnce(reply("मुझे लोन चाहिए"));
    vi.stubGlobal("fetch", fetchMock);
    const stt = getSTT();
    const text = await stt!.transcribe(Buffer.from("audio"), "audio/m4a", "en");
    expect(text).toBe("मुझे लोन चाहिए");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect((fetchMock.mock.calls[0][1].body as FormData).get("language")).toBeNull();
    expect((fetchMock.mock.calls[1][1].body as FormData).get("language")).toBe("hi");
  });
});
