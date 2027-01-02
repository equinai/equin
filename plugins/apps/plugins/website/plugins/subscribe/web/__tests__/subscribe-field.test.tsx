import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import {
  fakeFetchEndpoint,
  withTransport,
} from "@plugins/infra/plugins/endpoints/web/testing";
import type { SubscribeResponse } from "@plugins/apps/plugins/deploy/plugins/site-subscribers/plugins/intake/core";
import { SubscribeField } from "../components/subscribe-field";

const track = vi.hoisted(() => vi.fn());
vi.mock(
  "@plugins/apps/plugins/deploy/plugins/analytics/plugins/collect/web",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    track,
  }),
);

/** A fake endpoint whose one answer the test releases when it wants. */
function pendingAnswer() {
  let release: (r: SubscribeResponse) => void = () => {};
  const fake = fakeFetchEndpoint(
    () =>
      new Promise<SubscribeResponse>((resolve) => {
        release = resolve;
      }),
  );
  return { fake, release: (r: SubscribeResponse) => release(r) };
}

const field = () =>
  screen.getByRole<HTMLInputElement>("textbox", { name: /your email/i });
const subscribeButton = () =>
  screen.getByRole<HTMLButtonElement>("button", { name: "Subscribe" });

afterEach(cleanup);

describe("SubscribeField", () => {
  it("offers Subscribe only for a valid address, pends, thanks the address, and Use another address brings the empty field back", async () => {
    const { fake, release } = pendingAnswer();
    render(<SubscribeField source="footer" />, {
      wrapper: withTransport(fake),
    });

    expect(subscribeButton().disabled).toBe(true);
    fireEvent.change(field(), { target: { value: "ada@" } });
    expect(subscribeButton().disabled).toBe(true);
    fireEvent.change(field(), { target: { value: " ada@example.com " } });
    expect(subscribeButton().disabled).toBe(false);

    fireEvent.click(subscribeButton());
    // Pending: the button is busy while the request is in flight, and a second
    // click sends nothing.
    expect(subscribeButton().getAttribute("data-loading")).toBe("true");
    fireEvent.click(subscribeButton());
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]!.route).toBe("POST /api/site-subscribers");
    expect(fake.calls[0]!.body).toMatchObject({
      email: "ada@example.com",
      source: "footer",
      honeypot: "",
    });

    await act(async () => release({ kind: "subscribed" }));
    expect(screen.getByRole("status").textContent).toContain(
      "Thanks for subscribing, ada@example.com!",
    );
    expect(track).toHaveBeenCalledWith("footer_subscribe");
    expect(screen.queryByRole("textbox", { name: /your email/i })).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Use another address" }),
    );
    expect(field().value).toBe("");
    expect(document.activeElement).toBe(field());
    expect(subscribeButton().disabled).toBe(true);
  });

  it("says a rate limit inline and keeps the typed address", async () => {
    const fake = fakeFetchEndpoint(() => ({
      kind: "rate-limited",
      retryAfterS: 420,
    }));
    render(<SubscribeField source="home" />, { wrapper: withTransport(fake) });
    fireEvent.change(field(), { target: { value: "ada@example.com" } });
    await act(async () => {
      fireEvent.click(subscribeButton());
    });
    expect(screen.getByRole("alert").textContent).toContain("7 minutes");
    expect(field().value).toBe("ada@example.com");
  });
});
