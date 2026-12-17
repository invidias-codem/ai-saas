export {};

const mockVerify = jest.fn();
const mockStore = jest.fn(async (_uid: string, input: object) => ({ ...input, id: "memory" }));
const mockRetrieve = jest.fn(async () => []);
const mockUpdate = jest.fn();
const mockExtract = jest.fn(async () => ({ facts: [{}] }));
const mockFacts = jest.fn();
const mockCleanup = jest.fn();
const mockSlack = jest.fn();
const mockZapier = jest.fn();
const mockDb = {
  collection: jest.fn().mockReturnThis(),
  doc: jest.fn().mockReturnThis(),
  set: jest.fn(),
  get: jest.fn(async () => ({ docs: [] })),
};

jest.mock("firebase-functions", () => ({
  https: { onRequest: (handler: unknown) => handler },
  logger: { debug: jest.fn(), warn: jest.fn() },
}));
jest.mock("firebase-admin", () => ({
  auth: () => ({ verifyIdToken: mockVerify }),
  firestore: () => mockDb,
}));
jest.mock("../src/ragMemoryService", () => ({
  storeUserMemory: mockStore, retrieveRelevantMemories: mockRetrieve,
}));
jest.mock("../src/userInitializer", () => ({ updateUserContext: mockUpdate }));
jest.mock("../src/factExtractor", () => ({
  extractFactsFromConversation: mockExtract, storeExtractedFacts: mockFacts,
  cleanupExpiredFacts: mockCleanup,
}));
jest.mock("../src/slackIntegration", () => ({ sendSlackNotification: mockSlack }));
jest.mock("../src/zapierIntegration", () => ({ triggerZapierWebhook: mockZapier }));

const { captureConversationMemory, retrieveMemories, getMemoryStats } =
  require("../src/conversationCapture") as typeof import("../src/conversationCapture");
const handlers = { captureConversationMemory, retrieveMemories, getMemoryStats };
type Handler = typeof captureConversationMemory;

beforeEach(() => {
  jest.clearAllMocks();
  mockVerify.mockReset().mockResolvedValue({ uid: "verified" });
});

async function invoke(handler: Handler, authorization?: string, method = "POST", fields: Record<string, unknown> = {}) {
  const req = {
    method, headers: { authorization },
    body: { userId: "body-id", summary: "fixture", featureType: "conversation", query: "fixture", ...fields },
  };
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  await handler(req as unknown as Parameters<Handler>[0], res as unknown as Parameters<Handler>[1]);
  return res;
}

function expectNoEffects() {
  for (const effect of [mockStore, mockRetrieve, mockUpdate, mockExtract, mockFacts,
    mockCleanup, mockSlack, mockZapier, mockDb.collection]) {
    expect(effect).not.toHaveBeenCalled();
  }
}

describe.each(Object.entries(handlers))("%s", (_, handler) => {
  it("rejects other methods before authentication", async () => {
    const res = await invoke(handler, "Bearer fixture", "GET");
    expect(res.status).toHaveBeenCalledWith(405);
    expect(mockVerify).not.toHaveBeenCalled();
    expectNoEffects();
  });

  it.each([undefined, "Basic fixture", "Bearer ", "Bearer one two", "Bearer one,two"])(
    "rejects malformed or absent credentials (%s)", async (header) => {
      const res = await invoke(handler, header);
      expect(res.status).toHaveBeenCalledWith(401);
      expect(mockVerify).not.toHaveBeenCalled();
      expectNoEffects();
    }
  );

  it("fails closed on a Firebase rejection", async () => {
    mockVerify.mockRejectedValueOnce(new Error("private verifier detail"));
    const res = await invoke(handler, "Bearer fixture");
    expect(mockVerify).toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(401);
    expect(JSON.stringify(res.json.mock.calls)).not.toContain("private verifier detail");
    expectNoEffects();
  });

  it("rejects an unusable verified identity", async () => {
    mockVerify.mockResolvedValueOnce({ uid: " " });
    const res = await invoke(handler, "Bearer fixture");
    expect(res.status).toHaveBeenCalledWith(401);
    expectNoEffects();
  });

  it("uses only the verified identity for all account operations", async () => {
    const res = await invoke(handler, "Bearer fixture");
    expect(res.status).toHaveBeenCalledWith(200);
    if (handler === captureConversationMemory) {
      expect(mockStore).toHaveBeenCalledWith("verified", expect.objectContaining({ userId: "verified" }));
      for (const effect of [mockUpdate, mockFacts, mockCleanup, mockSlack, mockZapier]) {
        expect(effect.mock.calls.map(([uid]) => uid)).toEqual(["verified"]);
      }
      expect(mockDb.set).toHaveBeenCalledWith(expect.objectContaining({ userId: "verified" }));
    } else if (handler === retrieveMemories) {
      expect(mockRetrieve).toHaveBeenCalledWith("verified", "fixture", "conversation", 5);
    } else {
      expect(mockDb.get).toHaveBeenCalledTimes(1);
    }
    if (handler !== retrieveMemories) {
      expect(mockDb.doc).toHaveBeenNthCalledWith(1, "verified");
    }
    expect(mockVerify).toHaveBeenCalledTimes(1);
  });

  it("requires Firebase to check revocation and disabled accounts", async () => {
    await invoke(handler, "Bearer fixture");
    expect(mockVerify).toHaveBeenCalledWith("fixture", true);
  });
});


it.each([
  { featureType: "" }, { summary: "" }, { summary: {} },
  { tokensUsed: -1 }, { messages: [{ role: "user" }] },
])("rejects invalid capture fields after authentication (%j)", async (fields) => {
  const res = await invoke(captureConversationMemory, "Bearer fixture", "POST", fields);
  expect(mockVerify).toHaveBeenCalledWith("fixture", true);
  expect(res.status).toHaveBeenCalledWith(400);
  expectNoEffects();
});

it.each([{ query: "" }, { query: {} }, { limit: -1 }])(
  "rejects invalid retrieval fields after authentication (%j)", async (fields) => {
    const res = await invoke(retrieveMemories, "Bearer fixture", "POST", fields);
    expect(mockVerify).toHaveBeenCalledWith("fixture", true);
    expect(res.status).toHaveBeenCalledWith(400);
    expectNoEffects();
  }
);
