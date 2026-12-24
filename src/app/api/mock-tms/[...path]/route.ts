import { createMockTms, type MockTms } from "@/mock-tms/server";

// Mounts the TMS sandbox replica at /api/mock-tms/v1/... for demos and local runs.
// Off unless ENABLE_MOCK_TMS=true. State is per server instance (a module singleton), which is
// fine for a demo; it is not shared across serverless instances.
let mock: MockTms | null = null;

function getMock(): MockTms {
  if (!mock) {
    const chaosOn = process.env.MOCK_TMS_CHAOS === "true";
    mock = createMockTms({
      rngSeed: Number(process.env.MOCK_TMS_SEED ?? 42),
      errorRate: chaosOn ? 0.07 : 0,
      lostResponseRate: chaosOn ? 0.1 : 0,
      // A serverless handler cannot drop a socket, so a lost response is a 500/502/504.
      lostResponseModes: ["error500", "drop", "hang"],
    });
  }
  return mock;
}

async function handler(req: Request, { params }: { params: Promise<{ path: string[] }> }): Promise<Response> {
  if (process.env.ENABLE_MOCK_TMS !== "true") {
    return Response.json({ error: { code: "NOT_FOUND", message: "Not found" } }, { status: 404 });
  }
  const { path } = await params;
  return getMock().handle(req, "/" + path.map(encodeURIComponent).join("/"));
}

export const GET = handler;
export const POST = handler;
