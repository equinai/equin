import { safeFetch, SsrfError } from "@plugins/infra/plugins/safe-fetch/server";
import { UnsubscribeRefusedError } from "../../server";

/** RFC 8058's POST: the one body it defines, nothing else sent (no cookies, no credentials). */
export async function oneClickPost(url: string): Promise<number> {
  let res: Response;
  try {
    res = await safeFetch(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "List-Unsubscribe=One-Click",
      timeoutMs: 30_000,
    });
  } catch (err) {
    // A target this machine may not call never becomes one: no retry.
    if (err instanceof SsrfError)
      throw new UnsubscribeRefusedError(
        `The sender's unsubscribe address may not be called: ${err.message}`,
      );
    throw err;
  }
  // Its body says nothing we act on; read it so the connection is freed.
  await res.arrayBuffer();
  return res.status;
}
