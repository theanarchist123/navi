import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it } from "vitest";
import { AppRoutes } from "../src/app/App";
import { useSession } from "../src/stores/session";
import type { AuthSession } from "@opshub/contracts";

const open = () => render(<MemoryRouter initialEntries={["/"]}><AppRoutes /></MemoryRouter>);

describe("landing page", () => {
  beforeEach(() => useSession.setState({ status: "anonymous", session: null }));

  it("is the front page for someone who is not signed in", async () => {
    open();
    expect(await screen.findByRole("heading", { level: 1, name: "Know where everything is." }, { timeout: 20000 })).toBeInTheDocument();
    for (const link of screen.getAllByRole("link", { name: "Sign in" })) expect(link).toHaveAttribute("href", "/login");
  });

  it("is also the front page for a signed-in user, with a way into their sites", async () => {
    useSession.setState({ status: "authenticated", session: {} as AuthSession });
    open();
    expect(await screen.findByRole("heading", { level: 1 }, { timeout: 20000 })).toHaveTextContent("Know where everything is.");
    for (const link of screen.getAllByRole("link", { name: "Open your sites" })) expect(link).toHaveAttribute("href", "/sites");
    expect(screen.queryByRole("link", { name: "Sign in" })).not.toBeInTheDocument();
  });

  it("tells the whole story as plain text when the browser has no 3D", async () => {
    open();
    for (const name of ["Someone needs it.", "Someone else says yes.", "It leaves the shelf once.", "If it breaks, it gets a job.", "You still know where it is."]) {
      expect(await screen.findByRole("heading", { name })).toBeInTheDocument();
    }
  });
});
