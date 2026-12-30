// Fork-only (FORK.md, "Phone alerts"): shows the Web Push alerts each server sends, and opens the
// thread on a tap. One registration per server (scope /push/<environmentId>/), so each server's
// key has its own subscription. No fetch handler: the app's loading is untouched.

// The app writes its words here in its own language (apps/web/src/pushAlerts/phoneAlerts.ts);
// these are the fallback.
const COPY_CACHE = "t3code-phone-alert-copy";
const COPY_URL = "/push/copy.json";
const ENGLISH = {
  answer: "Waiting for your answer",
  approval: "Waiting for your approval",
  failed: "The run failed",
  question: "Has a question for you",
  finished: "Finished",
  test: "Alerts reach this device.",
  fallback: "Tundra",
};

const readCopy = async () => {
  try {
    const cache = await caches.open(COPY_CACHE);
    const stored = await cache.match(COPY_URL);
    return stored ? { ...ENGLISH, ...(await stored.json()) } : ENGLISH;
  } catch {
    // No Cache Storage, or a copy that does not parse: the English words still make an alert.
    return ENGLISH;
  }
};

const threadPath = (data) =>
  typeof data?.environmentId === "string" && typeof data?.threadId === "string"
    ? `/${encodeURIComponent(data.environmentId)}/${encodeURIComponent(data.threadId)}`
    : "/";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

// The mark Android puts in its status bar, by the alert's kind. As data and not as files: Chrome
// fetches a badge when the alert comes, and shows its own bell for one it cannot reach. Android draws
// the alpha alone. Drawn from assets/fork/tundra-alert-*.svg (FORK.md, "Phone alerts").
const BADGES = {
  question:
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABgBAMAAAAQtmoLAAAAMFBMVEX///////////////////////////////////////////////////////////////9Or7hAAAAAD3RSTlMAESIzRFVmd4iZqrvM3e5GKvWZAAACLUlEQVR42u2YvU4CQRDH90SNGk1oSCQqudaOF1BJ7EyMUFvoG+gLGHgBA7E2kcLaaGGtdFoR8QGIARuba0Q8gV3v+2M/7maMjYnTcJm53+3u7M7ufyHk3xCWOzeY0uhjhX9/PeF1BzmLv7/MUq0WfX+qnQ6MsxFgkwHsOdKAAQEmYROLDGStAKjDgM+gR7I0SnpJ/T7NC6EHa55yp4K74QEFPnDp+nd4/4sHHHD+V7+vu1xg4Pkv4u5RkD6Nm0/T87dV2SOr3GR7bkM1P0TrxtPkueUddWwvHpMCTffbbjsLAKBku/YNemv/TqcDNBhsSxyfDDCDvI3FlMuAoeWYcR/L1mM1FRiEQ20Kq0AGvIf1cS3kVQUsYQB70FthgtO7ZA3VW3MDsRilgLl94q60oh3rpgOxjQsw0771ZftJAjDRnVAVDHScyCyDAtRt4AgMDJ1AnoEBZ0PJdOFAQ76DqgF7VawwBKCL21UykBWqMx3QGAYoB3UKBJ4IWUMBk0quiwIU9qcA9KDRaU2eOAO6NKj8UPQ/JVFA8mPXNmsTy4heU3GwuxUnCorgvCxIhUtdUelSccLY25Wq0hXyR2r6TwUWVMLdqySFSiTqoaTYQMpQot0hhS6ZS1eutbj4ziPFOv46wFfGEHbrCIFDJNAnOIAWkUCP4IDoIgABLYIDRlkk0CQ4wCRI4BgJfBAcQEtIoEdwAHhR+EAHd6nmChcA3CCv7V/Ye37t/6+O37Fvsg92X7Ch1McAAAAASUVORK5CYII=",
  approval:
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABgBAMAAAAQtmoLAAAAMFBMVEX///////////////////////////////////////////////////////////////9Or7hAAAAAD3RSTlMAESIzRFVmd4iZqrvM3e5GKvWZAAABxElEQVR42u2YvU4CQRRGl0VEIzE8gfIARil8ABJ7tbMTW0OhjZWFtFZaGTs6W6mwxPgCxhdwNdHSEI2ogOyxWBRmd+cv0WCxXwU39zCZmct3767jjEfpjcPTvaJxeqrSAvDP8oY/f85AXaNF3CY/6hUMgCNG9KHPX0DQlXYDLRHwddtYJaQHuwW0S8wFWf2TleVtL/h8owSCI+0UHcdx0rXgaFX5WeH0BzeyqwAWxYyAv1cANYDX4fcyQEdRFQCsDwMZAOT1MQXwPho5AKhKgVmAy9FIDuBOCqwBCBeVDm0qplB70YuRl+w10BZDZeBTCgA8i6F5AOWp1sVYTnWuEwDHYmwaoCQBMjGVkw1dpaBJgC19LAESYNyAW/GQqN+I+Qu5NRTqRolNlHqM922Fwvso64CQ/bgtHeAXouaglmgnS3rgRQB29MBbTDNUSnRpTw/0BaClB/yIb+v0y8DFvh3QjikWJVAd9GBjoPDd5U0BWSwBEuD/AaXB9GQM1B1nxgroFdymnQn0vb+2GR1gbZXWZmxt99YNxbplWTdFg7abj3k4sWjswZhjMzrohpPoQ29KPf7k4wasW1n6U8Pk3UCiob4A8MX9nWO7FcoAAAAASUVORK5CYII=",
  failed:
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABgBAMAAAAQtmoLAAAAMFBMVEX///////////////////////////////////////////////////////////////9Or7hAAAAAD3RSTlMAESIzRFVmd4iZqrvM3e5GKvWZAAAB+ElEQVR42u2XP04CQRSHlwUREY0XkHAC5QAm2FItN9AbSG8hN5DCXk+gdpaQ2PvnAiKWRkMiK6gITxDG3Zl5b+aNhYkJv45lPnb24+2+t543z9+lfPV05LJ+C8a55K9Pw3d22cDOFHjlrvc7U2BUYAJZmOWECQQCCJnAtQA+nRzxPeUjoM0CDiPgzUUqW2wWYuGILcWB0EUqU+wCSKlYgXUZuLUCBzLQt61PdGRgtGYBlkBJ3UXqJF0L0FCBAVPq4ylP7EpUdaIGb1hS69Hl91lSi56X5Ij9kTr5wBG7iQFdjtQ4YBCbAgyAbRLI4QAtdg8HeoxKlQBSbAZwAGo2qSrwQgBnFPBhk6oChNgcDTQtUjWgZ739FQAVmwEaQMVumIAHs1QdQMQmwQQgYnNmoEl1fwrQpoJEywwMVbGL8vNu3Nt8+UiV7rUz7xn5iNqBj0HdsnxR8G6SOs7FvnqkKAHLYM25QSoaWWzLDgwNUvFUaal42rRUPDGxPrJj5KqKBqmDgt8wiA2w7/RfCfEBRtwvKVpsWt+uVt7SzJjnAm19KjRuScyMPl5pWD0W8AGG0io6MFoXwxZdHQGwE2pPbUt62JRnSv93ZyjxgenYscoH7vVOYk4NHVXpiM4VuP0N2nxOn6AivXraE3s5Ld/Zlz87vf7O8+/zBc1R0bL0c5/3AAAAAElFTkSuQmCC",
  finished:
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABgBAMAAAAQtmoLAAAAMFBMVEX///////////////////////////////////////////////////////////////9Or7hAAAAAD3RSTlMAESIzRFVmd4iZqrvM3e5GKvWZAAACoUlEQVR42t1YTS9jURi+txgU427sfCUTW2QSO6nZEonLD8AvwC+gawtsLEU3k9jI2Fgjsx8ZOzbVIEgk9XVVjfZo77ntPR/ve849dGOeVR3v0/PxPu9XLeu/hf3tuxPdum/5DynhZmsqknnHBqnieFJvP5YlLHZ1Z18kAi6Vd7FXiIRrFWORALjC7ccJiN+YfTNBkITtY4cY4bUXJEwTFBeQ/ReiwCxAWFIRng1uTLEmEVbVhJzRDaBbzOgInuCDrI5Q5H3RSrTY5wibegL3svUkAgbNTsSfaSkK4YkJtGwUQjEMvSYSCWFYdKvM1of2gk+ZSFc4C2UT6kl1hR+hMItRvOBLqIchlxFXEBbKBm3BHyn9nfMWS8jopb1jsUfytMp7dbhozAeENEo44h+lEAQPLgYq0ER1gQZRgyYsY+EJXI2SaOB3imqKa2JsL1xJqaMnJWU4GkNfEft/sjJP/ZV2hPBXfpJbzo8lnGxLiWiCJdz5SwNsGZhmA0HKcPf+2gibSOqy/Jt3cad84Al51q00vOxDgDDAObayxRrko3v+0g+Mcl5AId/xz0qlQ7c48D83Ci99yzsu8FR5i4IDhtapII3Z6hZnFnsfQRpxscokKvmhH1YXI283+GKad+00mENYtVS2oP9okeTlSiEarFDeL4nQKyUBtlbKkVgA0owbEuaRtMa/tqeqex6UKqtbJGRCBkrGlW+JpbEgFzcPtuhEaoVcUDwpuYiPJJYsF2ufckhR9LCyl8Fc5CL5NokV9mfHXlUXdvEAhbSmdTBvTupM2x9dTym3rsYtnHGTqG9DHz/a6Oq6uJxps578+DhgPnCoRprz2gxNeA+RxAa5YcPBz7LmIPtLw+H1yqnleFzCKK/bn7Uf8c1/RHjHzxSfDW9rfyQsZjSfGgAAAABJRU5ErkJggg==",
  tundra:
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABgBAMAAAAQtmoLAAAAMFBMVEX///////////////////////////////////////////////////////////////9Or7hAAAAAD3RSTlMAESIzRFVmd4iZqrvM3e5GKvWZAAACyklEQVR42u2XT1ITQRTGO/9kSIJmbSmmyrVKlRt3yQ3MDeAGSXkBuYAFNwg3wCoPADuW4AWM4AGiIERM4Dndb/p/98xr13yrJPW+npl+v/7mhbEH/b+aw0RD9zjRsH2daJjdpdWvAUySDJsA50mGPYA/KfX1OQD0EwzreT3sJxjecMNVguGIG5YJXIAQnY4uGuh0bKOBTscMDWQ6HkGhHToXqHM6FygiHbW5NNz36Fyg9ulcoC5JhkNt+Eupb4ChLToXX5qnRDqQiyW245rMxVfG2jQ6kIv7/HxmNDqeC8NvjBoKHR+FYSKvtaBxcavOXSUd6/qsNUh0CC7uxLJ1Eh2Cix/4mUIH3sYof5b8y5xAR0fuTKcvW/i51PCelxzwU7dVxJloSVwcuFWP92AkOV9VcnGRfxhwJqbV2bFRPGUe9xPZdM5hKRec6GeiYWM0LCq42MVuHKjELKEjKxqV4W4OinO6W8bFSb84dMc6PuJ0HK4+iHbzO/vO2IvCcBvl4gTfg6941U/GnlRlR93oHvwqNrmaDvYUildiVxrK6Xg3l0UdaSijo/EJ1PtKp/IovvxM1iyKnBE6q1oeXyZrYLjLl8fNb0HpmyX7ZsY2D9em/hai47VVz3fGCP6LgGFqG/IYrlk36LUZHMmcidHRdg09mTMggyGQF6ZUzkToOHUNKmfCdLTcep0zYTo2PMOOvXEuHWPPoHNG6CY2X5hjg7mKQ0fm1Rs5o64YGpG0jJwJDE9T33BmjSkOHXW/3swZ1ck4F5gzj92HUhoEDJduc67c0dmRmTPgjNatQD3HzbnToTsi2bqxpj+bjnHIsPDaqeiozUIGK2dADwjM+z2UMzYdm0GDnTMWHXtBw8oZMPVoXQ/WOzlj0tEOG5ycMegYRAx2zhh0HEUMfT9KlsZfKl/DwFrDGBeBnFHDYONtRPkzvHR/owzvD2LsH+dQOZVcCQK6AAAAAElFTkSuQmCC",
};
const BADGE_OF_KIND = new Map([
  ["question", BADGES.question],
  ["answer", BADGES.question],
  ["approval", BADGES.approval],
  ["failed", BADGES.failed],
  ["finished", BADGES.finished],
]);

self.addEventListener("push", (event) => {
  // Every push shows something: Safari revokes a subscription whose pushes show nothing.
  event.waitUntil(
    (async () => {
      const copy = await readCopy();
      let data = null;
      try {
        data = event.data ? event.data.json() : null;
      } catch {
        // Unreadable: the generic alert below still shows, so the browser counts no silent push.
        data = null;
      }
      const word = (data && copy[data.kind]) || copy.fallback;
      const more = Number.isInteger(data?.more) && data.more > 0 ? ` (+${data.more})` : "";
      // The question's own words take the place of "Has a question for you". A server older than
      // `question` sends only its label and key words.
      let body = word;
      if (data?.detail) {
        body = data.question
          ? `${data.detail}${more}: ${data.question}`
          : `${word}: ${data.detail}${more}`;
      }
      const tag = typeof data?.tag === "string" ? data.tag : "tundra";
      await self.registration.showNotification(data?.title || copy.fallback, {
        body,
        tag,
        // The same tag replaces an alert in silence; a second wait on a thread must sound again.
        renotify: true,
        icon: "/icon-192x192.png",
        badge: BADGE_OF_KIND.get(data?.kind) ?? BADGES.tundra,
        data: {
          kind: data?.kind,
          waitsOn: data?.waitsOn,
          environmentId: data?.environmentId,
          threadId: data?.threadId,
        },
      });
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const data = event.notification.data;
      // Tundra's windows may sit outside this registration's scope, so uncontrolled ones count.
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const target = windows.find((client) => client.focused) ?? windows[0];
      if (target === undefined) {
        await self.clients.openWindow(threadPath(data));
        return;
      }
      // Client.postMessage has no target origin (it reaches only that window); its second
      // argument is the transfer list.
      const message = {
        type: "t3code:phone-alert-open",
        environmentId: data?.environmentId,
        threadId: data?.threadId,
      };
      target.postMessage(message, []);
      try {
        await target.focus();
      } catch {
        // Focus needs the tap's activation; the message has already opened the thread.
      }
    })(),
  );
});
