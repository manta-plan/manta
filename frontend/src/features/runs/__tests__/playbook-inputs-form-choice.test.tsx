// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { FormSelect } from "../../../components/form-select";
import type { InputSpec, RunInputs } from "../../../utils/playbookTypes";
import { PlaybookInputsForm } from "../components/playbook-inputs-form";

type SelectProps = Parameters<typeof FormSelect>[0];

const select = vi.hoisted(() => ({ props: null as SelectProps | null }));

vi.mock("../../../components/form-select", () => ({
  FormSelect: (props: SelectProps) => {
    select.props = props;
    return null;
  },
}));

const solver: InputSpec = {
  type: "choice",
  description: null,
  required: false,
  options: ["highs", "gurobi"],
  default: "highs",
};

/** The props the solver input passes to its select, and what it reports on a change. */
function renderSolver() {
  const changes: RunInputs[] = [];
  renderToString(
    <PlaybookInputsForm
      idPrefix="run"
      issues={new Map()}
      onChange={(next) => changes.push(next)}
      record={null}
      specs={{ solver }}
      value={{}}
    />,
  );
  if (select.props === null) throw new Error("the choice input renders no select");
  return { props: select.props, changes };
}

describe("PlaybookInputsForm choice input", () => {
  it("shows the solver highs as HiGHS, and keeps highs as its value", () => {
    expect(renderSolver().props.options).toEqual([
      { label: "HiGHS", value: "highs" },
      { label: "gurobi", value: "gurobi" },
    ]);
  });

  it("still sends highs when HiGHS is picked", () => {
    const { props, changes } = renderSolver();
    props.onValueChange("highs");
    expect(changes, "the display name never reaches the run's inputs").toEqual([
      { solver: "highs" },
    ]);
  });
});
