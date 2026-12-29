// Fork (Message links): the fork's cases of MarkdownThreadLink.browser.test.tsx.
import { RegistryContext } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { RouterContextProvider, useRouter } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { expect, it, vi } from "vite-plus/test";

import { environmentCatalog } from "../../connection/catalog";
import { orchestrationEnvironment } from "../../state/orchestration";
import { peerLinkEnvironment } from "../../state/peerLinks";
import { environmentPresentations } from "../../state/presentation";
import { environmentThreadShells } from "../../state/threads";
import { makeThreadFixture } from "../../test-fixtures";
import { act, render } from "../../../test/render";
import { takeUses } from "../../forkUse";
import { linkedThreadTimelineKey } from "../../linkedThreadSurface";
import { selectThreadRightPanelState, useRightPanelStore } from "../../rightPanelStore";
import { useThreadPopoutStore } from "../../threadPopoutStore";
import { MarkdownThreadLink } from "./MarkdownThreadLink";
import { usePinnedJumpStore } from "./pinnedJumpStore";

const HERE = scopeThreadRef(EnvironmentId.make("environment"), ThreadId.make("here"));
const panel = () => selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, HERE);

/**
 * A page connected to "environment" and "remote", with no thread shell loaded. The test writes a
 * server's two answers: `reply`, the threads' titles, and `names`, the machines it links to.
 */
function setup() {
  const environmentId = EnvironmentId.make("environment");
  const saved = [environmentId, EnvironmentId.make("remote")];
  const reply = Atom.make<
    AsyncResult.AsyncResult<Record<string, { title: string; projectId: ProjectId | null }>>
  >(AsyncResult.initial());
  const names = Atom.make<
    AsyncResult.AsyncResult<{ links: Array<{ environmentId: EnvironmentId; label: string }> }>
  >(AsyncResult.initial()).pipe(Atom.keepAlive);
  const catalog = Atom.make({
    isReady: true,
    entries: new Map(saved.map((id) => [id, { target: { label: id } } as never])),
  });
  const serverConfigs = Atom.make(
    new Map([[environmentId, { environment: { capabilities: { peerLinks: true } } } as never]]),
  );
  const connected = Atom.make("connected" as const);
  const notSaved = Atom.make(undefined);
  const spies = [
    vi.spyOn(orchestrationEnvironment, "threadLinkMetadata").mockReturnValue(reply),
    vi.spyOn(peerLinkEnvironment, "names").mockReturnValue(names),
    vi.spyOn(environmentCatalog, "catalogValueAtom", "get").mockReturnValue(catalog),
    vi.spyOn(environmentPresentations, "serverConfigsAtom", "get").mockReturnValue(serverConfigs),
    vi
      .spyOn(environmentPresentations, "connectionPhaseAtom")
      .mockImplementation((id) => (saved.includes(id) ? connected : notSaved)),
  ];
  const registry = AtomRegistry.make();
  useRightPanelStore.setState({ byThreadKey: {} });
  return {
    reply,
    names,
    registry,
    environmentId,
    [Symbol.dispose]: () => {
      registry.dispose();
      for (const spy of spies) spy.mockRestore();
    },
  };
}

// Fork (Message links): FORK.md, "Message links".
it("opens a message link at its message, on this machine and through a link", async () => {
  using page = setup();
  const { reply, names, registry, environmentId } = page;
  await using screen = await render(
    <RegistryContext value={registry}>
      <MarkdownThreadLink
        environmentId={environmentId}
        threadRef={HERE}
        link={{ environmentId, threadId: ThreadId.make("older-thread"), messageId: "m1" }}
        label={null}
      />
    </RegistryContext>,
  );
  await act(() =>
    registry.set(
      reply,
      AsyncResult.success({ "older-thread": { title: "Older essay", projectId: null } }),
    ),
  );
  // The thread route reads `message` and starts the jump (routes/_chat.$environmentId.$threadId.tsx).
  await expect
    .element(screen.getByRole("link", { name: "Thread, Older essay" }))
    .toHaveAttribute("href", "/environment/older-thread?message=m1");

  await act(() =>
    registry.set(
      names,
      AsyncResult.success({
        links: [{ environmentId: EnvironmentId.make("linked-vm"), label: "fs-17" }],
      }),
    ),
  );
  const there = {
    environmentId: EnvironmentId.make("linked-vm"),
    threadId: ThreadId.make("there"),
  };
  await screen.rerender(
    <RegistryContext value={registry}>
      <MarkdownThreadLink
        environmentId={environmentId}
        threadRef={HERE}
        link={{ ...there, messageId: "item-7" }}
        label={null}
      />
    </RegistryContext>,
  );
  await screen.getByRole("button", { name: "Thread, Thread on fs-17" }).click();
  expect(usePinnedJumpStore.getState().jump).toMatchObject({
    threadKey: linkedThreadTimelineKey({ viaEnvironmentId: environmentId, ...there }),
    messageId: "item-7",
  });
  expect(panel().surfaces).toHaveLength(1);
});

// Fork (Message links): a side chat opens as a tab beside its parent, so the chip starts the jump.
it("opens a message link to a side chat in its parent's tab, at its message", async () => {
  using page = setup();
  const { registry, environmentId } = page;
  const sideChat = scopeThreadRef(EnvironmentId.make("remote"), ThreadId.make("older-thread"));
  const shell = Atom.make(
    makeThreadFixture({
      environmentId: sideChat.environmentId,
      id: sideChat.threadId,
      title: "Remote thread",
      lineage: {
        rootThreadId: ThreadId.make("parent-thread"),
        parentThreadId: ThreadId.make("parent-thread"),
        relationshipToParent: null,
        sideChat: true,
      },
    }),
  );
  // The chip reads the quiet shell and, at the click, the full one.
  using _quiet = vi.spyOn(environmentThreadShells, "quietThreadShellAtom").mockReturnValue(shell);
  using _full = vi.spyOn(environmentThreadShells, "threadShellAtom").mockReturnValue(shell);
  usePinnedJumpStore.setState({ jump: null });
  await using screen = await render(
    <RegistryContext value={registry}>
      <MarkdownThreadLink
        environmentId={environmentId}
        link={{ ...sideChat, messageId: "m9" }}
        label={null}
      />
    </RegistryContext>,
  );
  await screen.getByRole("link", { name: "Thread, Remote thread" }).click();
  await vi.waitFor(() =>
    expect(screen.router?.state.location.pathname).toBe("/remote/parent-thread"),
  );
  expect(usePinnedJumpStore.getState().jump).toMatchObject({
    threadKey: scopedThreadKey(sideChat),
    messageId: "m9",
  });
});

// Fork (Message links): a pop-out's router only raises the window of a popped-out thread and runs
// no route (ThreadPopoutHost.tsx's createPopoutRouter), so `?message=` never reaches a route.
function PopoutRouter(props: { readonly children: ReactNode }) {
  const router = useRouter();
  const [popout] = useState((): typeof router =>
    Object.create(router, { navigate: { value: () => Promise.resolve() } }),
  );
  return <RouterContextProvider router={popout}>{props.children}</RouterContextProvider>;
}

it("opens a message link to a popped-out thread at its message, from its window", async () => {
  using page = setup();
  const { reply, registry, environmentId } = page;
  const target = scopeThreadRef(environmentId, ThreadId.make("older-thread"));
  // isThreadPoppedOut reads only the key; the window parts are never touched here.
  useThreadPopoutStore.setState({
    popouts: [{ key: scopedThreadKey(target), threadRef: target } as never],
  });
  using _popouts = { [Symbol.dispose]: () => useThreadPopoutStore.setState({ popouts: [] }) };
  usePinnedJumpStore.setState({ jump: null });
  await using screen = await render(
    <RegistryContext value={registry}>
      <PopoutRouter>
        <MarkdownThreadLink
          environmentId={environmentId}
          threadRef={HERE}
          link={{ ...target, messageId: "m1" }}
          label={null}
        />
      </PopoutRouter>
    </RegistryContext>,
  );
  await act(() =>
    registry.set(
      reply,
      AsyncResult.success({ "older-thread": { title: "Older essay", projectId: null } }),
    ),
  );
  takeUses();
  await screen.getByRole("link", { name: "Thread, Older essay" }).click();
  expect(usePinnedJumpStore.getState().jump).toMatchObject({
    threadKey: scopedThreadKey(target),
    messageId: "m1",
  });
  // Fork (use counter).
  expect(takeUses()).toEqual([{ feature: "message-link", count: 1 }]);
});
