import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { emulateDevice } from "../../../test/touchDevice";
import { EnvironmentRow } from "./EnvironmentRow";

// Fork (Tundra on the phone): a machine's name is often one long word, its host's.
it("shows a machine's long name whole on a small phone", async () => {
  await using _device = await emulateDevice({ width: 360, height: 780 });
  const label = "a_machine_with_a_very_long_name_and_no_place_to_break_it";
  await using _screen = await render(
    <EnvironmentRow kind="laptop" label={label} subtitle="Connected">
      <button type="button">Pin</button>
    </EnvironmentRow>,
  );
  const name = page.getByText(label).element();
  expect(name.scrollWidth).toBeLessThanOrEqual(name.clientWidth);
  expect(name.getBoundingClientRect().right).toBeLessThanOrEqual(
    page.getByRole("button", { name: "Pin" }).element().getBoundingClientRect().left,
  );
});
