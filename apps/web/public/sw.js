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
    "data:image/png;base64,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",
  approval:
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAYAAADimHc4AAAABmJLR0QA/wD/AP+gvaeTAAAFTElEQVR4nO2dT2wVRRzHPz9L1YhVkQumoC0l0osXiJIYIwlRiRIFvWiiN096EOXgxUQj8UBivHg1GowejAaJ/AlqUONBTaMxRg9yUEFBlJgYKCAphff1sNtYSfs6M/vmzdu38zm97s5v57e/7+zszOzMFDKZJmOpHXBF0iJgHFgNrASWAovL02eBv4AjwCHgkJldTOBmfyFpqaQnJe2VdErunJS0R9ITkq5PfR+1Q9Ktkt6TNOUR9PmYkvSupLWp76vnkTQu6UAHgj4f+yWtTn2fPYekQUkvqTMlfiGmJG1X8U7JSLpJ0lddCPylfCHpxtT3nxRJayWdSBD8Gf6UtCZ1HJIg6U5JkwmDP8MpSXekikOSfoCkW4DPgSUp8p+DSWC9mX3X7Yy7LoCkZcC3wA0B5j8Dn5X2h4GT5fHrgFFgDbCBoqPmy3FgjZmdCLCtB5IGJH3iWUWcl7RT0m0e+ayT9GZp68PHki6LGYOkSNrmGZAPJa2qkN/NZVB92NrJe+4ZJA3L/aV7XtJWSZWrSEkm6RlJ0455n5IUUj32NpLecAzAOUmbIuR/f3ltF17rdP5JUdHZcqmPpyVtjujHFkkXHPyYkrQilh9dR9IrjiXvuS748oKjLy/H9qUrSFqkose5EBPqQgtERUvsGwd/jksaiO1PdCRtdCxx67ro0+2OPt0d25dutHnvcUhz0MwmontSYmZfAp86JO0LATY4pEnR6nDJ08X3SkQdipA0CPwDtBt7nwKWmNm5mL5ciqTFwN/A5W2STQNXmdmFWH7EfgLGaB98gIluBx/AzM4CXy+QbJCwcSVnYgsw4pDmh8g+tON7hzQjMR2ILcA1Dml+i+xDO351SHNtTAdiC3C1Q5rTkX2omrfLPQQTWwCXD98pJ1C5vFwHYzrQv2PfNSELkJgsQGKyAInJAiQmC5CYLEBisgCJyQIkJguQmCxAYrIAienoFzEVCx42A5soxtFHgCs6mUcCpihWXx4B9gEfmNnRTl28IwJIGgaeBx4H6j+Voz0tYBfwrJkdqXqxTsy93AK8ReRx8x7kNPCYme2pcpFK7wAVM4l30bzgAwwBuyU9VeUiwU9AWfJ3kV/kLeDB0CchSABJy4EfaWbJn4vTwLiZHfc1DC2928nBn80Q8GKIofcTUDY1f6H/Wzu+XARGzOyYj1HIE7CFHPy5GKDoA3kRIsC9ATZN4T5fgxABghfNNYAxX4MQAZYF2DSFYV+DkJewfG2ahJl5xbTpnajk1HXPHAEfAQfLv+8CNlKjPfBmqGMVNA08Ymbvzz4o6SHgHSLP5VyIJlRBOy4NPkB5bEcCfypRxydgpZkdnuuEpFGKXnoyfJ+AOgowYGatuU6oWGecdL/Qvq+C5gv+Qud6ldoJ0G9kARKTBUhMFiAxWYDEZAESkwVITBYgMVmAxGQBEpMFSEztBJB0Zci5XqV2AgDt9pB23l+6V6ijAHP++5Hy2PYE/lSijgKsp5gWPjJzoPy9uzxXK+r4QWaGFvBT+XsVPVKYmvBFrKfp+y9i/UaIAGc67kX/MOlrECKA9yqQBtGVFTJJp330ON6xCRFgf4BNU9jnaxDSClpB8S+k8iqZ/3MBGI2+RKlcpr/T164BvO4bfAhfpjpMsUx1KMS+D5mkWKb6h69hUD/AzH4HHibxNMAeoUWxZYF38KFCR8zMDgDbSgeaSgt42sz2hl6gE5t1PAC8TfOqo0ngUTPzbvnMpvJQRLlHwhjwKm6bYdedFsXuMONVgw+d37BpOf9t2DQKLKf+WxqcAY5RdLL2A3tCWjuZTCaTyWQymdn8C55R+UFWg7JqAAAAAElFTkSuQmCC",
  failed:
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAYAAADimHc4AAAABmJLR0QA/wD/AP+gvaeTAAAF/UlEQVR4nO2cXagUZRjHf492LE0iDoZUYqGpWGKCpIKhJzpR3qV0oV7YBxVBdFESSCAEfVFZdFGXBl51I9lFRGmUhYVJppElaQVCZYWp9KHlyfPvYnbKs2d2zs7OO+87674/WFhmZp/nmefd/+y8s/8ZiEQikUgkEolEvGOhCyiCJANuBe4AbgCuaKz6EdgDbAW2m5nCVHgeI2mxpH0am88kLQpd73mFpPslDbXR/JQhSfeGrvu8QNJaScMFmp8yLGlN6Pq7GknTJf3eQfNT/pQ0I/R+dC2StpVofsrrofejK5E04KD5KYOh96erkDRO0qcOB2CfpHGh96trkHSPw+an3B16v7Ko3URM0mTgEHC549A/A7PN7DfHcUtRR1luwH3zAaYCj1YQtxS1UoCkacDXwKSKUpwG5prZkYriF6ZuCniO6poPMBF4usL43YukJepsxluUYUk3ht7fWiHJJO3y0PyU3UqurAanLoegNcBSj/kWA6s95mtJ8G+BpInAQeAqz6m/B+aY2SnPeUdQBwWsx3/zAaYBDwfIO4KgCpA0lWTSdUmgEv4gmZwdDZQ/uAKeIVzzASYDTwbMH04BkhYAewn/JRgGFpnZ3hDJQ+7884Hzp4wDNoVKHkQBklYCZf8oOQrsbLwfoPz1o5Vm9kbJGPVH0gRJh0pOpJ6S1HdOzL7GsjJ8K+nCkL3xgqT1JRu1JSf2lpKxH/HZC+9I6pf0a8kmzc+JP79k7BOSpvjsiVckvVKyQdI5h56M+H0O4r/ssyfefoQlzQU+B1o2sB3MLLdmSWVtiWeBBWZ2oGSctvB5GvgiJZvvifHAS76SeRkASSuA23zkcsTNkrzUW/khSNJ4YD8wz0U8D4eglIPA9WY25CheJj4U8ACOmu+ZucB9VSepVAGSLgUOA85O7TwqAOA4MMvMjjuMOYKqFbARh80PQD/wWJUJKlOAElfyV4DT6b1nBQCcAeaZ2WHHcYFqFfACjpsfiAnAs1UFr0QBkgaA96uIHUABKbeY2buugzofACUu5D3AQtexIegA7AcWmtmwy6BVHILuoqLmB2YBcKfroE4VoOqczf8RUAFQgcPatQKqcjbXBecOa2cKUPXOZiC4AsCxw9qlAqp2NtcFpw5rJwqQtAT42FW8PGqgAAABy8xsV9lApRWgxGW8iRr4TD1iwCY5cFi7OAT5djbXBScO61IjqDDO5vGtJkONSeBZj7WUdliXVUAIZ3NePt+1lHZYdzwASpzNIe46zLvfN8S9wBsk+Z/7SHrVgQWkE85IWpVRz6rGuhBs7rSPHf0GKLyzWcA7QHp1cpDkSVqhzsQ6dlh3OgA7SHY68j87zeymoh8q/A1W4myOzR/NgKTbi36okAIkTQAOALOKJuoRvgOuNbO/2/1AUQU8RGx+HjOAB4t8oG0FSOonsZj0Fyyq1zhJYmU51s7GRRTwBLH57XAp8Hi7G7elADlyNjtmGPim8f4a6nG/WUrbDut2i66bs/lNYKaZzTGzOcDMxrK60LbDekwFKHE2v1W2Iod8AAya2T/nLpR0AcnEbHmQqrJZYWZv520w1p8bTp3NjlhuZh9mrZC0jGSA6sKYDuuxDkF1dDbv6XBdCMZ0WLdUgCpwNjtiopn9lbVC0kUkf5rXiVyHdZ4C6upsznsyeh2fmp7rsM5UgCpyNjuim36EU1o6rFspYCP1bD4kDd4m6ep0QeP9NurZfEgc1huyVoxSgKRJwDES/0udqfNELItTwBQzG/EblVX0UurffEhqn9141b35kJjWljQvzCp8dvW19Cyjeps1AL1gLwzFxc0LsgbghIdCepWTzQuyBuBLD4X0Kl80L8g6C+oDfgAu81FRD/ELcGXz/GWUAhoXjjr2uURasrm5+dB6JtxPMhOeWnVVPcJPwHVZ14Myz58bG64DKn1QRY8wBKwrfDHOzLYDa4HMK4+RtjgNrDazHa02yJ1BmtlWEh/8J44L6wV2A4vNLPfxnEVsKYMkNyQsBaYTJ2zNnAKOAB8Br5nZe4HriUQikUgkEolEIpFIpIb8C//ljAbVSxEhAAAAAElFTkSuQmCC",
  finished:
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAYAAADimHc4AAAABmJLR0QA/wD/AP+gvaeTAAAIlklEQVR4nO2df4xdRRXHP4etJVi6oKIWf2wLKDUoYNpgBVZDseAPFCNaf4NKIlErLST+QKsI0RA2QSkUMFVjUkRTCkRoU4yJgQgRlVCkGFNbXUBtWkwp2x+7BW13v/4x17TZvfe9mXvnvnvfj0/yspv3Zs6cd86bmXtnzpwLPXr06NGjW7GqFQhF0nRgBvCy5C/AGDACjJnZf6vSLQ+1dYCk2cBZwCnAyclrLnBUk6r7ga3JawuwGXjEzP5Rnrb5qY0DJB0DXACcCywETozcxDDwYPLaYGZ7IstvPyT1SVok6XZJo2odL0paL2mxpJdUbYeWI+lYScslPdtCo2exQ9I35XpgZyPpOEnXSHq+UpOns1fSTZJmVW2n6EiaJmmZpD2VmtiPUbkfyfSq7RYFSYOSnqzWprnYJOnsqu2XG0lHSlopaaJaOxZiQtIKldgbSrkMlbuGvxNYUIb8Cngc+KiZDccWfERsgZIuAp6kc4wPMA/YKOmDsQVHdYCkJcBdQH9MuTXhGOAeSV+MKTSaAyR9Hbglpswa0gfcJun6WAKjzAGSVgJfjiGrjbjZzJYVFVL41yrpu3Sf8QGWSvpOUSGFekAyHt5WVIk2Z5mZ3Zy3cm4HJFc7d9HZY74P48BFZrYuT+VcDpB0ErARd2XQA3YD88zs6dCKwb9eSUfibrJ6xj/EscCdee6Y8wwfNwDzc9TrdM4AhkIrBQ1BkgaBh0LrdRETwKCZ/d63grchJU0DHgNOz6FYN/Fn3Hxw0KdwyBC0jJ7xfTgV+JJvYa8eIOlVwN+BmTmV6jb2Aiea2a5mBX17wBX0jB9CP27EaErTHiC3Wf0M7lKrUzkI3AHcC/wbFxLzaeC9BWTuAeaY2e5Cmkn6Viu3oCpgl6QzM777ZySNF5B9VTP7NuwBclc+24BX53Nf7fkPcJ6ZPZxVQNIQ8LWc8ncAA42uiJrNAe+hc40v4LONjJ9wA269Jw/HA4saFWjmgItzNtwOLDezNc0KmdlOXFhjXhraMHMIkpt8d9A8GLYd+bGZXeZbWNIWXHBwHl4Ajs+KRW3UAy6gM43/awJulCS9EjipQHtH4YbyVBo54NwCjdaVTcBi32WChK/g9oKLsDDrg0ZD0FPACQUbrhPbgDPNbJtvBUnvB+6j+KbT38wsdQhLdYCkAaCWBxpysg94p5k94VtB0jzgt8DRkXSYbWb/nPxmlmcHIzVaB8aBTwUa/7W4X34s44M77TOFLAe8KWLDVbPUzNb7FpbUD9wPvC6yHqk27XQHXGdm3lEbcqdl7gZOK0GXuWlvZjkgtXCbsRb4dmCdHwHnlaALZNg0axIeA15akiKt4GHgfDN70beCpKuBa8tTiVEzm7KkP8UBclEP3orXkGHc5eZO3wqSPg78gvL3uqeb2YHD35iWUqisjZdh4I/J/wsodneZxU7g3YHGPwdYTWsCDY7GHShvqNCcAuvfaYzIHQe1w9qw5L2RiO3sl/T2EGtIOkWtPTA44KPUqREbPCAp9fo3aet0Sc9FaGdc0ocDjT9L0tMR2g7hLZP1KDuu8w4zeyTrQzPbBLwLaLp53YSvmtk9voUlzQDWAXMKtluYNAfsiyj/3mYFIjjhVjP7gW9hSX24CfeMnO0VYe/kN8p2gNdkWMAJ6/GMPjiMG4ELA+vEYopt0xwwGrHBOb4FczhhI/AJM/PeLpR0BXC5b/kS8LOt4iXOuD9UQ/lNzM8oMKWApA+pWIRDUaYMP42UfSJiw5dEdsKIpDcHylsgaSzid8rDxjTdsq6CtoQarQE/lfTJkAqHDUfPTfroAG5H6y++siSdgFtarnppJdWmrXBAH3B7Tics4pATBHzezH7jK0PSy3FLy3UIrQlywObIjcdwwrVmttq3rtxplbXUZ2n9r94lJQ2UNA4ekPSRUM0TfULOMpikn5f0HfIStsEjabgkRQ4qsCeEIul7Jemel8whvdFSxIMl2AZyDke+SLoUWF6G7AI8kPVBIwdkVopAKU6QtBD4YUyZkcj8MTeKC+oHnqXc6LiDuLvZu4sKknQabiesbpla9gOzzCx1iSezB5jZXtyKYZlMA9YU7QmSXoNbF6qb8QF+mWV8aL4c/bPIyqRRaDiSNBPYADTf7KiGhjb0OaDxL6AVqRyDh6NEv3UUO0pUJttxBzQyFwwb9oAkiHVlbK0yyDMcraC+xgeXUyjv4Q6HpH7F3btthtd9gqSrWqhTHnbLIxtv0y3JZDK+1dNfMegDVktanFVAzkHXtU6lXKyIliBcLuVwq7PejksaknTcJD2GVO26vg8jcguBTQlZX7kS8N57jcg47pQ+wBsofliiFVxuZrf4FAxxQB8uWcdb82rVJTwOvM138vUOS0kELsGty/dIZwJYEnLlExQXlMT45E5Q1wXcaGZ/CKkQHA8pF0P/EBAUBtgFPAq8I/QhQnmT9s3GjXVeM30XMALMb0nSPoDkiUSXkv8IfycxDlycx/hQIDbUzO7DTcrdjIAvmNmGvAIKBeea2SrgmiIy2pyrzewnRQTESt59E7A0hqw2YoWZXVlUSJTw9CSLeNPkRB3EUAzjQ+RjOZI+hztpmHb0qRMYx91orYolMPq5KEkX4s5cdVqOueeBS4pMuGmU9RCfAWANkJqLrQ15DPiYmT0VW3ApR5SSpBTn4Has2nntaAL4PnBWGcZvCZLmS3q0onX5IvxJGdkU2w5JR0i6TG6bru7slnvsYjvsO4Qh6RVyz2ncVamJ09kj6Xp57mS1NXIb/d+QtL1Skzu2y23wd19qZrmhaVDSKkn7Wmj0FyStlfQBVfxA59o8iCH5Bb6PQ480f2PkJrbigmQfAH7VKFywldTGAZOR9HrgbNwJl7nJ62RgRpOqY7jjQFuTv5uB34Uk62sltXVAFnLhiDNxd9r/z+k2inuS0b7AlJQ9evTo0aNHZfwPLFqWN87Ot2gAAAAASUVORK5CYII=",
  tundra:
    "data:image/png;base64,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",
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
