/**
 * LLM providers, selected by LLM_PROVIDER. Server-side only: keys never reach the app (the APK holds only the API base URL).
 *   anthropic          Claude via the official SDK
 *   azure_openai       Azure OpenAI deployment (e.g. Central India region)
 *   openai_compatible  any /chat/completions endpoint, e.g. a self-hosted open model on vLLM in an Indian DC
 *   none (default)     no model: the deterministic rules engine answers everything
 */
import Anthropic from "@anthropic-ai/sdk";
import { parseJsonLoose, type Bytes, type LLM, type LlmOpts } from "@saathi/shared";
import { env } from "../env";

const TIMEOUT_MS = 20_000;


/* ---------------- Anthropic ---------------- */
class AnthropicLLM implements LLM {
  provider = "anthropic";
  region = env("LLM_REGION_NOTE", "Anthropic API (set LLM_REGION_NOTE for the hosting region)");
  private client = new Anthropic({ apiKey: env("ANTHROPIC_API_KEY") || undefined, timeout: TIMEOUT_MS, maxRetries: 1 });
  model(tier: "router" | "answer") {
    return tier === "router" ? env("ANTHROPIC_MODEL_ROUTER", "claude-opus-5-5") : env("ANTHROPIC_MODEL_ANSWER", "claude-opus-5-5");
  }
  private async call(content: Anthropic.Beta.BetaContentBlockParam[] | string, opts: LlmOpts = {}): Promise<string> {
    const tier = opts.tier || "answer";
    const res = await this.client.beta.messages.create(
      {
        model: this.model(tier),
        max_tokens: opts.maxTokens ?? 1024,
        // Low effort: these are short classification / extraction / 2–4 sentence tasks in a live demo.
        output_config: { effort: "low" },
        // Server-side refusal fallback, routed by refusal category.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        messages: [{ role: "user", content }],
      },
      opts.timeoutMs ? { timeout: opts.timeoutMs } : undefined,
    );
    if (res.stop_reason === "refusal") throw Object.assign(new Error("model refused"), { code: "refusal" });
    return res.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
      .map((b) => b.text)
      .join("")
      .trim();
  }
  async json<T>(prompt: string, opts?: LlmOpts) {
    return parseJsonLoose<T>(await this.call(prompt, { tier: "router", maxTokens: 400, ...opts }));
  }
  text(prompt: string, opts?: LlmOpts) {
    return this.call(prompt, { tier: "answer", maxTokens: 600, ...opts });
  }
  async vision<T>(prompt: string, image: Bytes, mime: string, opts: LlmOpts = {}) {
    const media = (["image/png", "image/jpeg", "image/gif", "image/webp"].includes(mime) ? mime : "image/jpeg") as
      | "image/png"
      | "image/jpeg"
      | "image/gif"
      | "image/webp";
    const out = await this.call(
      [
        { type: "image", source: { type: "base64", media_type: media, data: Buffer.from(image).toString("base64") } },
        { type: "text", text: prompt },
      ],
      { tier: "answer", maxTokens: 400, ...opts },
    );
    return parseJsonLoose<T>(out);
  }
}

/* ---------------- OpenAI-style chat completions (Azure OpenAI and compatible servers) ---------------- */
type ChatPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };

class ChatCompletionsLLM implements LLM {
  constructor(
    public provider: string,
    private url: string,
    private headers: Record<string, string>,
    private modelName: string,
    public region: string,
    private sendModel: boolean,
  ) {}
  model() {
    return this.modelName;
  }
  private async call(content: string | ChatPart[], maxTokens: number, json: boolean, timeoutMs = TIMEOUT_MS): Promise<string> {
    const ctl = AbortSignal.timeout(timeoutMs);
    const body: Record<string, unknown> = {
      messages: [{ role: "user", content }],
      max_tokens: maxTokens,
      temperature: 0,
    };
    if (this.sendModel) body.model = this.modelName;
    if (json) body.response_format = { type: "json_object" };
    const r = await fetch(this.url, { method: "POST", headers: { "content-type": "application/json", ...this.headers }, body: JSON.stringify(body), signal: ctl });
    if (!r.ok) throw Object.assign(new Error(`${this.provider} HTTP ${r.status}`), { code: "http_" + r.status });
    const j = (await r.json()) as { choices?: { message?: { content?: string } }[] };
    return (j.choices?.[0]?.message?.content || "").trim();
  }
  async json<T>(prompt: string, opts?: LlmOpts) {
    return parseJsonLoose<T>(await this.call(prompt, opts?.maxTokens ?? 400, true, opts?.timeoutMs));
  }
  text(prompt: string, opts?: LlmOpts) {
    return this.call(prompt, opts?.maxTokens ?? 600, false, opts?.timeoutMs);
  }
  async vision<T>(prompt: string, image: Bytes, mime: string, opts: LlmOpts = {}) {
    const out = await this.call(
      [
        { type: "image_url", image_url: { url: `data:${mime};base64,${Buffer.from(image).toString("base64")}` } },
        { type: "text", text: prompt },
      ],
      opts.maxTokens ?? 400,
      true,
      opts.timeoutMs,
    );
    return parseJsonLoose<T>(out);
  }
}

const cache = new Map<string, LLM | null>();

/**
 * `scope = "financial"` lets the Financial Advisory extraction use its own provider
 * (`FINANCIAL_LLM_PROVIDER`, falling back to `LLM_PROVIDER`) without changing the app's
 * chat/rules-engine behaviour. Both scopes read the same provider credentials.
 */
export function getLLM(scope: "app" | "financial" = "app"): LLM | null {
  const p = (
    scope === "financial" ? env("FINANCIAL_LLM_PROVIDER") || env("LLM_PROVIDER", "none") : env("LLM_PROVIDER", "none")
  ).toLowerCase();
  const cacheKey = `${scope}:${p}`;
  if (cache.has(cacheKey)) return cache.get(cacheKey) ?? null;
  let llm: LLM | null = null;
  if (p === "anthropic" && env("ANTHROPIC_API_KEY")) {
    llm = new AnthropicLLM();
  } else if (p === "azure_openai" && env("AZURE_OPENAI_ENDPOINT") && env("AZURE_OPENAI_API_KEY") && env("AZURE_OPENAI_DEPLOYMENT")) {
    const url = `${env("AZURE_OPENAI_ENDPOINT").replace(/\/$/, "")}/openai/deployments/${env("AZURE_OPENAI_DEPLOYMENT")}/chat/completions?api-version=${env("AZURE_OPENAI_API_VERSION", "2024-10-21")}`;
    llm = new ChatCompletionsLLM("azure_openai", url, { "api-key": env("AZURE_OPENAI_API_KEY") }, env("AZURE_OPENAI_DEPLOYMENT"), env("LLM_REGION_NOTE", "Azure OpenAI (set LLM_REGION_NOTE, e.g. Central India)"), false);
  } else if (p === "openai_compatible" && env("OPENAI_COMPAT_BASE_URL") && env("OPENAI_COMPAT_MODEL")) {
    const url = `${env("OPENAI_COMPAT_BASE_URL").replace(/\/$/, "")}/chat/completions`;
    const headers: Record<string, string> = env("OPENAI_COMPAT_API_KEY") ? { authorization: `Bearer ${env("OPENAI_COMPAT_API_KEY")}` } : {};
    llm = new ChatCompletionsLLM("openai_compatible", url, headers, env("OPENAI_COMPAT_MODEL"), env("LLM_REGION_NOTE", "Self-hosted (set LLM_REGION_NOTE)"), true);
  }
  cache.set(cacheKey, llm);
  return llm;
}

/** For the system page: what was asked for vs what is actually active. */
export function llmStatus() {
  const requested = env("LLM_PROVIDER", "none").toLowerCase();
  const llm = getLLM();
  return {
    requested,
    active: llm ? llm.provider : "rules_engine",
    routerModel: llm ? llm.model("router") : "deterministic keyword router",
    answerModel: llm ? llm.model("answer") : "approved text, verbatim",
    region: llm ? llm.region : "Runs inside this application (no external call)",
    misconfigured: requested !== "none" && !llm,
  };
}
