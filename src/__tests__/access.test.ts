import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { PgDialect } from "drizzle-orm/pg-core";
import { GET as ingest } from "@/app/api/cron/ingest/route";
import { GET as detail } from "@/app/api/articles/[id]/route";

const { upsertSource, findFirst } = vi.hoisted(() => ({
  upsertSource: vi.fn(),
  findFirst: vi.fn(),
}));

vi.mock("@/db", () => ({ db: { query: { articles: { findFirst } } } }));
vi.mock("@/lib/ingestion", () => ({
  DEFAULT_SOURCES: [{ url: "https://example.invalid/feed" }],
  upsertSource,
  fetchAllSources: async () => ({ articles: [], errors: [] }),
  storeRawArticles: async () => 0,
}));
vi.mock("@/lib/pipeline", () => ({ scoreUnprocessedArticles: async () => [] }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("ingestion authorization", () => {
  it.each([
    [undefined, undefined],
    ["", undefined],
    [" ", undefined],
    ["expected", undefined],
    ["expected", "Bearer incorrect"],
  ])("refuses missing configuration or invalid credentials (%#)", async (secret, header) => {
    vi.stubEnv("CRON_SECRET", secret);
    const response = await ingest(new NextRequest("https://example.invalid/api/cron/ingest", {
      headers: header ? { authorization: header } : {},
    }));
    expect(response.status).toBe(401);
    expect(upsertSource).not.toHaveBeenCalled();
  });

  it("allows the configured scheduler", async () => {
    vi.stubEnv("CRON_SECRET", "expected");
    const response = await ingest(new NextRequest("https://example.invalid/api/cron/ingest", {
      headers: { authorization: "Bearer expected" },
    }));
    expect(response.status).toBe(200);
    expect(upsertSource).toHaveBeenCalledOnce();
  });
});

describe("public article detail", () => {
  it.each(["example", "12345678-1234-4123-8123-123456789012"])(
    "applies the published filter for %s",
    async (id) => {
      const request = new NextRequest("https://example.invalid/api/articles/" + id);
      const params = Promise.resolve({ id });
      const response = await detail(request, { params });
      expect(response.status).toBe(404);
      const { sql, params: values } = new PgDialect().sqlToQuery(findFirst.mock.calls[0][0].where);
      expect(sql).toMatch(/"status" = \$1 and /);
      expect(values).toEqual(id === "example" ? ["published", id] : ["published", id, id]);
      findFirst.mockResolvedValueOnce({ id, articleCategories: [], articleTickers: [] });
      expect((await detail(request, { params })).status).toBe(200);
    },
  );
});
